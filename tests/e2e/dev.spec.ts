// Development mode, in a real browser: `npm run dev` serves the fixtures in place of
// chess.com and Lichess, and the page asks this machine for everything. Later steps are built
// in this mode, so it is checked like the rest.

import { readFileSync } from 'node:fs';
import { test as base, expect, type Page, type Request } from '@playwright/test';
import { activationOf, MOCK_KEY, MOCK_KEY_2 } from '../../src/fixtures/mock-polar.ts';
import { FIXTURES } from '../../src/fixtures/standard.ts';
import { DEV } from './support/address.ts';
import { DB, putStored, storeEntries } from './support/site.ts';

interface Seen {
  /** Every address asked for on the development server, without its origin. */
  here: string[];
  /** Every address asked for anywhere else. Each was refused. */
  elsewhere: string[];
  /** Console errors and errors nothing caught. */
  errors: string[];
}

const test = base.extend<{ seen: Seen }>({
  seen: async ({ context }, use) => {
    const seen: Seen = { here: [], elsewhere: [], errors: [] };
    const origin = new URL(DEV).origin;
    await context.route('**/*', async (route) => {
      const url = new URL(route.request().url());
      if (url.origin === origin) {
        seen.here.push(url.pathname + url.search);
        await route.continue();
      } else if (url.protocol === 'data:' || url.protocol === 'blob:') {
        await route.continue();
      } else {
        seen.elsewhere.push(url.href);
        await route.abort('blockedbyclient');
      }
    });
    context.on('weberror', (e) => seen.errors.push(String(e.error())));
    context.on('console', (m) => {
      if (m.type() === 'error') seen.errors.push(m.text());
    });
    await use(seen);
    expect(seen.elsewhere, 'requests for somewhere other than this machine').toEqual([]);
  },
});

const mock = (seen: Seen): string[] => seen.here.filter((p) => p.startsWith('/mock-api/'));
const mockLichess = (seen: Seen): string[] => seen.here.filter((p) => p.startsWith('/mock-lichess/'));
/** What was asked of the stand-in for Polar, without its own address. */
const polar = (seen: Seen): string[] =>
  seen.here.filter((p) => p.startsWith('/mock-polar/')).map((p) => p.slice('/mock-polar'.length));
/** The career section, once its picture is drawn to the last square. */
const careerOn = (page: Page): Promise<void> =>
  expect(page.locator('#cr-c')).toHaveAttribute('data-drawn', '1', { timeout: 30_000 });
/** The report, once every game is in: the line above it, which says how far loading has got, has gone. */
const reportOn = async (page: Page): Promise<void> => {
  await expect(page.locator('#report')).toBeVisible({ timeout: 90_000 });
  await expect(page.locator('#strip')).toBeHidden({ timeout: 90_000 });
};

test('a fixture loads from the mock API on this machine, the engine checks it, and nothing asks for chess.com', async ({
  page,
  seen,
}) => {
  test.setTimeout(300_000);
  const user = FIXTURES[300].user;
  await page.goto(`${DEV}?u=${user}`);
  await reportOn(page);
  await expect(page.locator('#who h2')).toHaveText(user);
  await expect(page.locator('#who p')).toContainText('300 games from Jan 2026 to Dec 2026');
  await expect(page.locator('#body .card')).toHaveCount(8);
  // The profile, the list of months and the twelve months, each asked for once, newest first.
  const asked = mock(seen).map((p) => p.replace(`/mock-api/pub/player/${user}`, ''));
  expect(asked).toEqual([
    '',
    '/games/archives',
    ...Array.from({ length: 12 }, (_, i) => `/games/2026/${String(12 - i).padStart(2, '0')}`),
  ]);

  // The engine is served from public/engine/, and the moves of the losses from what the browser
  // keeps: nothing more is asked of the mock.
  const before = mock(seen).length;
  await page.locator('#eng-n').selectOption('5');
  await page.locator('#eng-go').click();
  await expect(page.locator('#eng .eng-games')).toBeVisible({ timeout: 240_000 });
  await expect(page.locator('#eng .eg')).toHaveCount(5);
  expect(seen.here).toContain('/engine/stockfish-18-lite-single.js');
  expect(mock(seen).slice(before)).toEqual([]);
  expect(seen.errors).toEqual([]);
});

test('a name the mock does not know is not found, in the words the site uses for chess.com', async ({
  page,
  seen,
}) => {
  await page.goto(`${DEV}?u=nobody-by-this-name`);
  await expect(page.locator('#status .err')).toHaveText(
    'Couldn\'t load games. There\'s no chess.com player called "nobody-by-this-name". Check the spelling and try again.',
  );
  expect(mock(seen)).toEqual(['/mock-api/pub/player/nobody-by-this-name']);
});

test("a month is asked for at the mock's own address, whatever the list of months names", async ({
  page,
  seen,
}) => {
  const user = FIXTURES[300].user;
  // The mock's own list of archives, with May's address changed to the one chess.com would give.
  await page.context().route('**/mock-api/pub/player/*/games/archives', async (route) => {
    const response = await route.fetch();
    const list = (await response.json()) as { archives: string[] };
    await route.fulfill({
      response,
      json: {
        archives: list.archives.map((a) =>
          a.endsWith('/2026/05') ? `https://api.chess.com/pub/player/${user}/games/2026/05` : a,
        ),
      },
    });
  });
  await page.goto(`${DEV}?u=${user}`);
  await reportOn(page);
  // Before step 3 the page asked for each month at the address the list gave it, and refused
  // one on another machine. The new page reads only which months the list names, and asks for
  // each at the account's own address (src/data/chesscom.ts): all twelve came from the mock,
  // and nothing was asked of chess.com.
  expect(mock(seen).filter((p) => /\/games\/2026\/\d\d$/.test(p))).toHaveLength(12);
  expect(mock(seen)).toContain(`/mock-api/pub/player/${user}/games/2026/05`);
  await expect(page.locator('#report')).not.toContainText("Couldn't load");
  expect(seen.elsewhere).toEqual([]);
});

test('the sample report is built without asking even the mock API', async ({ page, seen }) => {
  await page.goto(DEV);
  await page.getByRole('link', { name: 'See a sample report' }).click();
  await reportOn(page);
  await expect(page.locator('#who h2')).toHaveText('Sample Player');
  await expect(page.locator('#sample-note')).toBeVisible();
  expect(mock(seen)).toEqual([]);
  expect(seen.errors).toEqual([]);
});

/**
 * Keep a month in the browser as the month in progress is kept: open, so that the next visit asks
 * for it again. In development the worker that loads games reads the machine's own clock, which a
 * test can set only by routing the worker's script, and from 3 January 2027 that clock has
 * December 2026, the fixtures' last month, finished: the first visit then keeps it as finished, and
 * a second visit asks for no month. Until then the month is open already, and this changes nothing.
 */
async function keepOpen(page: Page, key: string): Promise<void> {
  const kept = new Map(await storeEntries(page, DB.now, 'months')).get(key);
  expect(kept, `the browser keeps ${key}`).toBeTruthy();
  await putStored(page, 'months', key, { ...(kept as object), done: false });
}

test('a second visit asks again for the month in progress, the browser revalidates it with If-None-Match and takes a 304, and the report is the same', async ({
  context,
}) => {
  // Nothing is routed in this browser profile, not even to watch (this test does not take `seen`):
  // Playwright's routing turns the browser's cache off, and with it what this test is about.
  // Development's own fence keeps the page on this machine (src/worker/sites.ts), and so does the
  // proxy where nothing listens (playwright.config.ts). The test checks at the end that nothing was
  // asked of another machine.
  const asked: Request[] = [];
  context.on('request', (r) => asked.push(r));
  const user = FIXTURES[300].user;
  const fromMock = (from: number): Request[] =>
    asked.slice(from).filter((r) => new URL(r.url()).pathname.startsWith('/mock-api/'));

  const first = await context.newPage();
  await first.goto(`${DEV}?u=${user}`);
  await reportOn(first);
  const visit = fromMock(0);
  expect(visit).toHaveLength(14);
  // Each request is made with `cache: 'no-cache'`, which the browser marks, as the Fetch standard
  // says, with Cache-Control: max-age=0. It holds nothing yet, so each is an ordinary request,
  // answered 200 with an ETag.
  const etags = new Map<string, string>();
  for (const r of visit) {
    const sent = await r.allHeaders();
    expect(sent['cache-control'], r.url()).toBe('max-age=0');
    expect(sent['if-none-match'], r.url()).toBeUndefined();
    const answer = (await r.response())!;
    expect(answer.status(), r.url()).toBe(200);
    etags.set(r.url(), (await answer.allHeaders()).etag);
  }
  await keepOpen(first, `chess.com:${user}|2026/12`);

  // A second visit, in a new tab of the same browser: a tab that brought an account up to date in
  // the last five minutes does not ask again. The browser's own record of what went over the
  // network, from Chromium's DevTools protocol, has the status that came back. Playwright, like the
  // page, is handed what the browser makes of a 304: the copy it kept, with status 200.
  const second = await context.newPage();
  const cdp = await context.newCDPSession(second);
  const wire = new Map<string, { inm?: string; status?: number }>();
  const exchange = (id: string): { inm?: string; status?: number } =>
    wire.get(id) ?? wire.set(id, {}).get(id)!;
  cdp.on('Network.requestWillBeSentExtraInfo', (e) => {
    exchange(e.requestId).inm = Object.entries(e.headers).find(
      ([name]) => name.toLowerCase() === 'if-none-match',
    )?.[1];
  });
  cdp.on('Network.responseReceivedExtraInfo', (e) => {
    exchange(e.requestId).status = e.statusCode;
  });
  await cdp.send('Network.enable');
  const before = asked.length;
  await second.goto(`${DEV}?u=${user}`);
  await reportOn(second);
  const again = fromMock(before);
  expect(again.map((r) => new URL(r.url()).pathname)).toEqual([
    `/mock-api/pub/player/${user}`,
    `/mock-api/pub/player/${user}/games/archives`,
    `/mock-api/pub/player/${user}/games/2026/12`,
  ]);
  for (const r of again) {
    const etag = etags.get(r.url())!;
    // The page set no header of its own, so nothing asked chess.com's leave first. The browser
    // added the ETag it had been given.
    expect(r.headers()['if-none-match'], r.url()).toBeUndefined();
    const sent = await r.allHeaders();
    expect(sent['cache-control'], r.url()).toBe('max-age=0');
    expect(sent['if-none-match'], r.url()).toBe(etag);
    // Answered 304, with no body: the body the page read is the copy the browser kept.
    await expect
      .poll(() => [...wire.values()].filter((x) => x.inm === etag).map((x) => x.status), { message: r.url() })
      .toEqual([304]);
    expect((await r.sizes()).responseBodySize, r.url()).toBe(0);
    expect((await r.response())!.status(), r.url()).toBe(200);
  }
  await expect(second.locator('#who p')).toContainText('300 games from Jan 2026 to Dec 2026');
  // The career section is worked out once every game is in, and drawn a moment after the report.
  for (const p of [first, second])
    await expect(p.locator('#cr-c')).toHaveAttribute('data-drawn', '1', { timeout: 30_000 });
  expect(await second.locator('#report').innerText()).toBe(await first.locator('#report').innerText());

  const here = new URL(DEV).origin;
  const elsewhere = asked
    .map((r) => r.url())
    .filter((u) => !/^(data|blob):/.test(u) && new URL(u).origin !== here);
  expect(elsewhere, 'requests for somewhere other than this machine').toEqual([]);
});

test('a Lichess stream cut off half way through a game is picked up where it stopped', async ({
  page,
  seen,
}) => {
  test.setTimeout(180_000);
  // The development server sends a Lichess export a game at a time, at Lichess's pace, and for
  // this account drops the connection half way through the 151st game of its first export since
  // the server started (src/fixtures/dev-server.ts). The browser sees a stream that stops in the
  // middle of a line with a network error, as it would from Lichess.
  const user = 'synthetic-lichess-stream-cut';
  await page.goto(`${DEV}?l=${user}`);
  await reportOn(page);
  // The name as the account's profile spells it.
  await expect(page.locator('#who h2')).toHaveText('Synthetic-Lichess-Stream-Cut');
  await expect(page.locator('#who p')).toContainText('300 games from Jan 2026 to Dec 2026');
  const exports = mockLichess(seen).filter((p) => p.startsWith(`/mock-lichess/api/games/user/${user}?`));
  expect(exports).toHaveLength(2);
  // The first asked for everything. The second, a second later, for what is older than the
  // last month that was whole when the stream stopped.
  expect(new URL(exports[0], DEV).searchParams.has('until')).toBe(false);
  expect(new URL(exports[1], DEV).searchParams.has('until')).toBe(true);
  expect(seen.errors).toEqual([]);
});

// Payments are off, and a build holds none of the code that sells a report (tests/build/). In
// development `pass=polar` sells through the stand-in for Polar on the development server
// (src/fixtures/mock-polar.ts), so the whole way through is tried before it is turned on.
test.describe('a report, sold through the stand-in for Polar', () => {
  const user = FIXTURES[300].user;
  const report = `${DEV}?u=${user}&pass=polar`;

  test('the offer opens the checkout in a tab of its own, its key unlocks the career, and the browser keeps it', async ({
    page,
    context,
    seen,
  }) => {
    test.setTimeout(180_000);
    await page.goto(report);
    await reportOn(page);
    await careerOn(page);
    await expect(page.locator('.cr-full.cr-locked')).toBeVisible();
    const offer = page.locator('a#cr-buy');
    // The stand-in's price is a placeholder.
    await expect(offer).toHaveText('Unlock this report, $X');
    await expect(offer).toHaveAttribute('href', '/mock-polar/checkout');
    await expect(offer).toHaveAttribute('target', '_blank');
    await expect(page.locator('.cr-locked .cr-pass-note')).toHaveText([
      `One report: ${user} on chess.com, in this browser. Pay once through Polar, paste the key it gives you here, and download a copy to keep. Add any other accounts of yours first: a key doesn't open a report with an account added.`,
      "This site reads the games chess.com and Lichess share in public. Either can change or stop that at any time, and this site could then stop working. You're buying this report as it stands today, not updates. Refunds within 14 days of paying.",
    ]);
    await expect(page.locator('.cr-plain')).toBeVisible();
    // The terms of sale open from their name, by keyboard too.
    const terms = page.locator('details.cr-terms');
    await expect(terms.locator('li').first()).toBeHidden();
    await terms.locator('summary').focus();
    await page.keyboard.press('Enter');
    await expect(terms.locator('li')).toHaveCount(6);
    await expect(terms.locator('li').nth(4)).toHaveText(
      'Refunds. Ask within 14 days of paying, at refunds@example.com. After that there are no refunds, except where the law gives you one.',
    );
    await expect(terms.locator('a[href="mailto:refunds@example.com"]')).toBeVisible();
    // The checkout opens in a new tab, and the box for a key takes the offer's place.
    const [checkout] = await Promise.all([context.waitForEvent('page'), offer.click()]);
    await expect(checkout.locator('#key')).toHaveText(MOCK_KEY);
    await checkout.close();
    await expect(page.locator('#cr-key-in')).toBeFocused();
    await expect(page.locator('#cr-key-in')).toHaveValue('');
    await expect(page.locator('#cr-key .cr-pass-note')).toHaveText(
      `The key opens ${user} on chess.com in this browser. It's sent to Polar to be checked, and kept here.`,
    );
    await page.locator('#cr-key-in').fill(MOCK_KEY);
    await page.keyboard.press('Enter');
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    await expect(page.locator('#cr-full-h')).toBeFocused();
    await expect(page.locator('.cr-kept')).toHaveText('Unlocked with your key, which this browser keeps.');
    await expect(page.locator('.cr-wall .cr-rec')).toHaveCount(12);
    expect(polar(seen)).toEqual(['/checkout', '/v1/customer-portal/license-keys/activate']);
    const kept = JSON.parse(
      (await page.evaluate(() => localStorage.getItem('ci-pass'))) ?? 'null',
    ) as unknown;
    expect(kept).toMatchObject({
      v: 2,
      keys: [{ key: MOCK_KEY, activation: activationOf(MOCK_KEY), accounts: [`chess.com:${user}`] }],
    });
    // The copy to keep holds the full career, and nothing of the lock or of how it was unlocked.
    await expect(page.locator('.cr-full > .cr-kept + #cr-keep')).toBeVisible();
    const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#cr-dl').click()]);
    const file = readFileSync(await download.path(), 'utf8');
    // The stylesheet comes whole, so only the body is read for what was left out.
    const body = file.slice(file.indexOf('<body'));
    expect((body.match(/<li class="cr-rec"/g) ?? []).length).toBe(15);
    expect(body).not.toMatch(/cr-kept|cr-locked|cr-buy|cr-key|Polar/);
    // Loaded again, the career is open at once, and Polar is asked nothing for a day.
    await page.reload();
    await reportOn(page);
    await careerOn(page);
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    await expect(page.locator('.cr-kept')).toBeVisible();
    expect(polar(seen)).toHaveLength(2);
    expect(seen.errors).toEqual([]);
  });

  test('a key opens the report it was bought on, and another player’s report needs a key of its own', async ({
    page,
    seen,
  }) => {
    test.setTimeout(240_000);
    await page.goto(report);
    await reportOn(page);
    await careerOn(page);
    await page.locator('#cr-have').click();
    await page.locator('#cr-key-in').fill(MOCK_KEY);
    await page.keyboard.press('Enter');
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    // Another player's report is locked, and its offer names that player.
    const other = FIXTURES[3000].user;
    await page.goto(`${DEV}?u=${other}&pass=polar`);
    await reportOn(page);
    await careerOn(page);
    await expect(page.locator('.cr-full.cr-locked')).toBeVisible();
    await expect(page.locator('.cr-locked .cr-pass-note').first()).toContainText(
      `One report: ${other} on chess.com`,
    );
    // The first player's key is refused here without asking Polar, and names its report.
    await page.locator('#cr-have').click();
    await page.locator('#cr-key-in').fill(MOCK_KEY);
    await page.keyboard.press('Enter');
    await expect(page.locator('#cr-key-msg')).toHaveText(
      `This key opened another report: ${user} on chess.com. A key opens only the report it was bought for.`,
    );
    expect(polar(seen)).toEqual(['/v1/customer-portal/license-keys/activate']);
    await page.locator('#cr-key-in').fill(MOCK_KEY_2);
    await page.keyboard.press('Enter');
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    // Each report opens with its own key.
    await page.goto(report);
    await reportOn(page);
    await careerOn(page);
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    expect(polar(seen)).toEqual([
      '/v1/customer-portal/license-keys/activate',
      '/v1/customer-portal/license-keys/activate',
    ]);
    expect(seen.errors).toEqual([]);
  });

  test('a key Polar refuses is said in the box, and a key it no longer accepts, checked a day later, locks the career again', async ({
    page,
    seen,
  }) => {
    test.setTimeout(180_000);
    // A key this browser kept two days ago, since refunded.
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    await page.goto(DEV);
    await page.evaluate(
      ([key, activation, account]) =>
        localStorage.setItem(
          'ci-pass',
          JSON.stringify({
            v: 2,
            keys: [{ key, activation, accounts: [account], checked: Date.now() - 2 * 86_400_000 }],
          }),
        ),
      [refunded, activationOf(refunded), `chess.com:${user}`],
    );
    await page.goto(report);
    await reportOn(page);
    await expect(page.locator('#cr-key-msg')).toHaveText(
      'Polar no longer accepts the key this browser kept for this report, so its full career is locked again. It may have been refunded, or this browser freed at Polar.',
    );
    await expect(page.locator('.cr-full.cr-locked')).toBeVisible();
    await careerOn(page);
    expect(await page.evaluate(() => localStorage.getItem('ci-pass'))).toBeNull();
    expect(polar(seen)).toEqual(['/v1/customer-portal/license-keys/validate']);
    // A key in use in as many browsers as it allows is refused, and nothing is kept.
    await page.locator('#cr-key-in').fill('SYNTHETIC-PASS-FULL');
    await page.keyboard.press('Enter');
    await expect(page.locator('#cr-key-msg')).toHaveText(
      "Polar won't unlock with this key. It may already be in use, in this browser or another, or have been refunded or disabled. A browser can be freed in Polar's customer portal.",
    );
    await expect(page.locator('#cr-key-in')).toBeFocused();
    await expect(page.locator('.cr-full.cr-locked')).toBeVisible();
    expect(await page.evaluate(() => localStorage.getItem('ci-pass'))).toBeNull();
    expect(polar(seen)).toEqual([
      '/v1/customer-portal/license-keys/validate',
      '/v1/customer-portal/license-keys/activate',
    ]);
    // Chromium writes every answer that is not ok into the console, and these two are the only ones.
    expect(seen.errors).toEqual([
      'Failed to load resource: the server responded with a status of 404 (Not Found)',
      'Failed to load resource: the server responded with a status of 403 (Forbidden)',
    ]);
  });
});
