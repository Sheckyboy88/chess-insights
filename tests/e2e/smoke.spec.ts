// The few things that must work in every browser. CI runs this file in Firefox and WebKit as
// well as in Chromium; everything else runs in Chromium alone.

import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { networkInterfaces } from 'node:os';
import {
  expect,
  lose,
  NEW,
  note,
  openReport,
  PARTS,
  reportDone,
  runEngine,
  test,
  USERS,
} from './support/site.ts';

test('a request the stand-ins do not answer never leaves the browser', async ({ browser }, info) => {
  // Which browser this run is in. A machine can hold another build than CI downloads, and a
  // test that fails in one place only is easier to understand with both written down.
  note(info, 'browser', `${browser.browserType().name()} ${browser.version()}`);
  // The browsers are started with a proxy where nothing listens (playwright.config.ts). This
  // test asks for a server on this machine by an address that is not "localhost". Without
  // that proxy the request would arrive. With it, the request fails and the server hears nothing.
  const address = Object.values(networkInterfaces())
    .flat()
    .find((a) => a && !a.internal && a.family === 'IPv4')?.address;
  test.skip(!address, 'This machine has no address but its own loopback, so there is nothing to ask.');
  let heard = 0;
  const server = createServer((_req, res) => {
    heard++;
    res.writeHead(200, { 'access-control-allow-origin': '*' }).end('reached');
  });
  await new Promise<void>((r) => server.listen(0, '0.0.0.0', r));
  const context = await browser.newContext();
  try {
    const page = await context.newPage();
    // The site itself is reached: requests for this machine by name do not go through the proxy.
    await page.goto(NEW);
    await expect(page.locator('h1')).toHaveText("Every game you've played, as one long game.");
    const url = `http://${address}:${(server.address() as AddressInfo).port}/`;
    const failed = page.waitForEvent('requestfailed', (r) => r.url() === url);
    const outcome = await page.evaluate(
      (u) =>
        fetch(u).then(
          () => 'answered',
          () => 'failed',
        ),
      url,
    );
    expect(outcome).toBe('failed');
    expect(heard).toBe(0);
    const why = (await failed).failure()?.errorText ?? '';
    note(info, 'refused', why);
    if (browser.browserType().name() === 'chromium') expect(why).toBe('net::ERR_PROXY_CONNECTION_FAILED');
  } finally {
    await context.close();
    server.close();
  }
});

test('the home page opens with its own fonts and nothing in the console', async ({ visitor }) => {
  const { page, net } = await visitor();
  await page.goto(NEW);
  await expect(page.locator('h1')).toHaveText("Every game you've played, as one long game.");
  // The page has finished loading, and its script was there in time to take it: a browser
  // that ran the script too late would be told here that the page did not finish loading.
  await expect(page.locator('#status')).toBeHidden();
  await expect(page.locator('#go button')).toHaveText('Analyze games');
  // A username is looked up on the site chosen beside it, and a PGN file can be read instead.
  await expect(page.locator('#site option')).toHaveText(['chess.com', 'Lichess']);
  await expect(page.locator('#pgn')).toBeAttached();
  await expect(page.locator('.note.legal')).toContainText('Not affiliated with Chess.com or Lichess.');
  await expect(page.locator('footer')).toContainText(
    'One Long Game is not affiliated with or endorsed by Chess.com or Lichess.',
  );
  // The name beside the logo, and the logo as the page's icon.
  await expect(page.locator('#hero .brand')).toHaveText('One Long Game');
  await expect(page.locator('#hero .brand svg.logo')).toBeVisible();
  expect(await page.locator('link[rel="icon"]').getAttribute('href')).toMatch(/^data:image\/svg\+xml,/);
  // The picture in the hero is laid down, and its light comes up once the last square is in.
  await expect(page.locator('#hero .art')).toHaveClass('art on lit', { timeout: 10_000 });
  await page.evaluate(() => document.fonts.ready);
  expect(
    await page.evaluate(() => [
      document.fonts.check('16px Inter'),
      document.fonts.check('700 40px "Space Grotesk"'),
    ]),
  ).toEqual([true, true]);
  expect(net.console.filter((l) => /^(error|warning):/.test(l))).toEqual([]);
  expect(net.fonts).toEqual([]);
  expect(net.api.log).toEqual([]);
  expect(net.lichess.requests).toEqual([]);
  await expect(page.locator('#status')).toBeHidden();
});

test("the name stands level with the logo's board, and the logo is whole, on the home page and above a report, from a wide screen to a phone", async ({
  visitor,
}) => {
  const { page } = await visitor();
  for (const width of [1440, 768, 390])
    for (const address of [NEW, `${NEW}?sample`]) {
      await page.setViewportSize({ width, height: 900 });
      await page.goto(address);
      await expect(page.locator('#hero')).toHaveClass(address === NEW ? 'hero' : 'hero compact');
      const boxes = (): Promise<DOMRect[]> =>
        page.evaluate(() =>
          ['#hero', '.brand .logo', '.brand span', '#site'].map((s) =>
            document.querySelector(s)!.getBoundingClientRect(),
          ),
        );
      const middle = (box: DOMRect): number => box.top + box.height / 2;
      const [hero, logo, name, form] = await boxes();
      const where = `${address} at ${width}`;
      // The hero cuts off what reaches past it, and the ring of the keyboard's focus reaches 5
      // pixels past the logo.
      expect(logo.top - hero.top, where).toBeGreaterThanOrEqual(5);
      // The board is the lower 32 of the logo's 48 pixels. The name is beside it, and close.
      expect(Math.abs(middle(name) - (logo.bottom - 16)), where).toBeLessThanOrEqual(1);
      expect(name.left - logo.right, where).toBeGreaterThanOrEqual(0);
      expect(name.left - logo.right, where).toBeLessThanOrEqual(8);
      // Above a report the name and the form are on one line, where both fit on it.
      if (address !== NEW && width > 700)
        expect(Math.abs(middle(name) - middle(form)), where).toBeLessThanOrEqual(2);
      // A visitor can have the browser make the text alone larger. Twice as large, the name may
      // take two lines, and is level with the board still.
      await page.addStyleTag({ content: '.brand{font-size:42px!important;line-height:64px!important}' });
      const [, board, large] = await boxes();
      expect(Math.abs(middle(large) - (board.bottom - 16)), `${where}, large text`).toBeLessThanOrEqual(1);
    }
});

test('the sample report opens and Stockfish checks five of its losses', async ({ visitor }, info) => {
  test.setTimeout(420_000);
  const { page, net } = await visitor();
  await page.goto(NEW);
  await page.locator('.note.sample a').click();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText('Sample Player');
  await expect(page.locator('#body .card')).toHaveCount(8);
  const started = Date.now();
  await runEngine(page, 5, 360_000);
  note(info, 'engine', `five losses checked in ${Date.now() - started} ms`);
  await expect(page.locator('#eng .eg')).toHaveCount(5);
  expect(net.api.log).toEqual([]);
  expect(net.lichess.requests).toEqual([]);
  expect(net.console.filter((l) => l.startsWith('error:'))).toEqual([]);
});

test('a username opens its report, and a second visit reads the games the browser kept', async ({
  visitor,
}, info) => {
  const { page, net } = await visitor();
  const user = USERS[300];
  await page.goto(NEW);
  await page.locator('#user').fill(user);
  await page.locator('#go button').click();
  await reportDone(page, 120_000);
  await expect(page.locator('#who p')).toContainText('300 games from Jan 2026 to Dec 2026');
  expect(page.url()).toBe(`${NEW}?u=${user}`);
  // The career section comes in a script of its own, and draws its picture on a canvas.
  await expect(page.locator('#cr-h')).toHaveText('300 games, Jan 2026 to Dec 2026');
  await expect(page.locator('#cr-c')).toHaveAttribute('data-drawn', '1', { timeout: 30_000 });
  const painted = await page.locator('#cr-c').evaluate((c: HTMLCanvasElement) => {
    const { data } = c.getContext('2d')!.getImageData(0, 0, c.width, c.height);
    let n = 0;
    for (let i = 3; i < data.length; i += 4) if (data[i] === 255) n++;
    return n;
  });
  expect(painted).toBeGreaterThan(300 * 16);
  // The profile, the list of months and twelve months.
  expect(net.api.log).toHaveLength(14);

  await openReport(page, NEW, user);
  const again = net.api.log.slice(14).filter((p) => /\/games\/\d{4}\/\d\d$/.test(p));
  note(info, 'kept', `${again.length} of 12 months downloaded again on the second visit`);
  // A browser may refuse its database to a private window. The site then downloads everything
  // again, which is what the old page did too. Chromium does not refuse.
  if (page.context().browser()?.browserType().name() === 'chromium')
    expect(again).toEqual([`/pub/player/${user}/games/2026/12`]);
  else expect([1, 12]).toContain(again.length);
  expect(net.console.filter((l) => l.startsWith('error:'))).toEqual([]);
});

// The page is a page, a stylesheet, a script and two workers, and any of them can fail to
// arrive. How a browser says that a script or a worker did is its own business, so these two
// run in every browser. The rest of what happens then is in tests/e2e/parts.spec.ts.

test('a worker that does not arrive is said to be missing, and "Try again" asks for it again', async ({
  visitor,
}) => {
  const { page, context, net } = await visitor();
  const lost = await lose(context, PARTS.loader, 1);
  await page.goto(`${NEW}?u=${USERS[300]}`);
  await expect(page.locator('#status .err')).toHaveText(
    "Couldn't load games. Part of this page didn't download. Try again, or reload the page.",
  );
  expect(lost.asked).toBe(1);
  expect(net.api.log).toEqual([]);
  await page.locator('#retry').click();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText(USERS[300]);
  expect(lost.asked).toBe(2);
});

test('a script that does not arrive is said to be missing, and the link there loads the page again', async ({
  visitor,
}) => {
  const { page, context, net } = await visitor();
  const lost = await lose(context, PARTS.script, 1);
  await page.goto(`${NEW}?u=${USERS[300]}`);
  await expect(page.locator('#status')).toHaveText(
    "This page didn't finish loading. Part of it didn't download. Reload the page to try again.",
  );
  await expect(page.locator('#report')).toBeHidden();
  expect(lost.asked).toBe(1);
  expect(net.api.log).toEqual([]);
  await page.locator('#status a').click();
  await reportDone(page, 120_000);
  await expect(page.locator('#who h2')).toHaveText(USERS[300]);
  expect(page.url()).toBe(`${NEW}?u=${USERS[300]}`);
  expect(lost.asked).toBe(2);
});
