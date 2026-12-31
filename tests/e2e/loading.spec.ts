// How the games get in, in the build, in a real browser: stopped and resumed, a page reloaded
// half way, two tabs at once, a site that says to slow down, refuses, or stops answering, and a
// second visit. The rules are in docs/DATA.md: one request at a time to a site, from every tab
// together; newest month first; a finished month asked for once and kept; the month in progress
// asked for again on every visit; trouble that waiting cannot mend ends the download at once and
// pauses the site, until the visitor presses "Try now".

import type { Page } from '@playwright/test';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import {
  DB,
  expect,
  HOSTS,
  NEW,
  note,
  openReport,
  PARTS,
  putStored,
  reportDone,
  storedFor,
  storeEntries,
  stripText,
  test,
  USERS,
  type Net,
} from './support/site.ts';

const MONTH = /\/games\/(\d{4}\/\d\d)$/;
/** The months asked for, as "YYYY/MM", in order, from the `from`th request on (`net.sent`). */
const monthsAsked = (net: Net, from = 0): string[] =>
  net.sent
    .slice(from)
    .map((s) => MONTH.exec(s.path)?.[1])
    .filter((m): m is string => !!m);
/** The months a page's database holds as finished, for an account. */
const finishedMonths = async (page: Page, user: string): Promise<string[]> =>
  (await storeEntries(page, DB.now, 'months'))
    .filter(([k, v]) => k.startsWith(`chess.com:${user}|`) && (v as { done?: boolean }).done === true)
    .map(([k]) => k.slice(k.indexOf('|') + 1));
/** The months asked for more than once. */
const twice = (months: string[]): string[] =>
  [...new Set(months.filter((m, i) => months.indexOf(m) !== i))].sort();

/**
 * Hold the answer for one month until the test lets it go. The months after it, older ones, are
 * not asked for meanwhile, because the page asks for one at a time.
 */
function holdMonth(net: Net, ym: string): { asked: () => boolean; release: () => void } {
  let release = (): void => undefined;
  const held = new Promise<void>((r) => (release = r));
  net.before = (path) => (path.endsWith(`/games/${ym}`) ? held : undefined);
  return {
    asked: () => net.sent.some((s) => s.path.endsWith(`/games/${ym}`)),
    release: () => {
      net.before = null;
      release();
    },
  };
}

const BIG = USERS[20000];

test('"Cancel" part-way through 20,000 games and then "Resume": no finished month is asked for twice, and every game gets in', async ({
  visitor,
}) => {
  test.setTimeout(240_000);
  const { page, net } = await visitor();
  const hold = holdMonth(net, '2020/01');
  await page.goto(`${NEW}?u=${BIG}`);
  await expect.poll(hold.asked, { timeout: 60_000 }).toBe(true);
  // The report of what is in so far is on the screen while the rest loads.
  await expect(page.locator('#report')).toBeVisible();
  await expect(page.locator('#strip-cancel')).toBeVisible();
  await page.locator('#strip-cancel').click();
  await expect(page.locator('#strip-title')).toHaveText('Stopped');
  await expect(page.locator('#strip-resume')).toBeVisible();
  await expect(page.locator('#strip-resume')).toBeFocused();
  hold.release();
  // Every month from December 2026 back to February 2020 is in, and all but December are
  // finished. January 2020 was on its way.
  const stopped = net.sent.length;
  const kept = await finishedMonths(page, BIG);
  expect(kept).toHaveLength(82);
  expect(kept).not.toContain('2026/12');
  await expect(page.locator('#strip-line')).toHaveText(
    '83 of 194 months are in: the report covers 2020 to 2026.',
  );
  await expect(page.locator('#report .warn')).toContainText(
    /\b111 months of \S+ on chess\.com haven't loaded, so their games are missing\./,
  );
  // Nothing more is asked while it is stopped.
  await page.waitForTimeout(1500);
  expect(net.sent.length).toBe(stopped);

  await page.locator('#strip-resume').click();
  await reportDone(page, 180_000);
  await expect(page.locator('#who p')).toContainText('20,000 games from Nov 2010 to Dec 2026');
  const after = monthsAsked(net, stopped);
  // The profile and the list of months are asked again, and then what is missing: the month in
  // progress, the month that was on its way, and every month before it. No finished month.
  expect(after.filter((m) => kept.includes(m))).toEqual([]);
  expect(after.slice(0, 2)).toEqual(['2026/12', '2020/01']);
  expect(new Set([...kept, ...after]).size).toBe(194);
  expect(twice(monthsAsked(net))).toEqual(['2020/01', '2026/12']);
  expect(net.most[HOSTS.chessCom]).toBe(1);
});

test('a page reloaded part-way through carries on at once, and no finished month is asked for twice', async ({
  visitor,
}, info) => {
  test.setTimeout(240_000);
  const { page, net } = await visitor();
  const hold = holdMonth(net, '2020/01');
  await page.goto(`${NEW}?u=${BIG}`);
  await expect.poll(hold.asked, { timeout: 60_000 }).toBe(true);
  const kept = await finishedMonths(page, BIG);
  expect(kept).toHaveLength(82);
  const before = net.sent.length;
  net.before = null;
  const reloaded = Date.now();
  await page.reload({ waitUntil: 'commit' });
  hold.release();
  // The report of what the browser holds is drawn before anything is asked.
  await expect(page.locator('#report')).toBeVisible({ timeout: 10_000 });
  const drawn = Date.now() - reloaded;
  await expect.poll(() => net.sent.length > before, { timeout: 10_000 }).toBe(true);
  // The page that went away held the turn to ask chess.com. It said so as it went, so the new
  // page did not wait out the turn, which lasts 15 seconds.
  const first = net.sent[before].at - reloaded;
  note(
    info,
    'reload',
    `the report was drawn ${drawn} ms after the reload, and chess.com was asked ${first} ms after it`,
  );
  expect(first).toBeLessThan(5000);
  await reportDone(page, 180_000);
  await expect(page.locator('#who p')).toContainText('20,000 games from Nov 2010 to Dec 2026');
  const after = net.sent
    .slice(before)
    .map((s) => MONTH.exec(s.path)?.[1])
    .filter((m): m is string => !!m);
  expect(after.filter((m) => kept.includes(m))).toEqual([]);
  expect(new Set([...kept, ...after]).size).toBe(194);
  expect(twice(monthsAsked(net))).toEqual(['2020/01', '2026/12']);
});

test('two tabs loading at once ask chess.com one request at a time between them', async ({ visitor }) => {
  test.setTimeout(240_000);
  const { context, page, net } = await visitor();
  // Every answer takes a moment, so that two requests sent together would be seen together.
  net.latency = 20;
  const other = await context.newPage();
  await Promise.all([page.goto(`${NEW}?u=${USERS[300]}`), other.goto(`${NEW}?u=${USERS[3000]}`)]);
  await Promise.all([reportDone(page, 180_000), reportDone(other, 180_000)]);
  await expect(page.locator('#who h2')).toHaveText(USERS[300]);
  await expect(other.locator('#who h2')).toHaveText(USERS[3000]);
  expect(net.api.log).toHaveLength(14 + 53);
  expect(net.most[HOSTS.chessCom]).toBe(1);
});

test('a page that goes for good names its worker as gone, and a page the browser keeps to come back to does not', async ({
  visitor,
}) => {
  // Playwright starts Chromium with its back-forward cache switched off, so no page here is ever
  // kept. The page is sent the event the browser sends when it keeps a page, and when it does not:
  // `pagehide`, with `persisted` saying which (src/main.ts). Other tabs free the turn of a worker
  // named under "ci-gone" at once, so a page that is only kept, and may come back to a turn it
  // still holds, must not be named there (src/ui/app.ts, and the decision of 17 December).
  const { page } = await visitor();
  await page.goto(NEW);
  const hide = (persisted: boolean): Promise<string | null> =>
    page.evaluate((p) => {
      window.dispatchEvent(new PageTransitionEvent('pagehide', { persisted: p }));
      return localStorage.getItem('ci-gone');
    }, persisted);
  // The page knows its worker once the worker has said it is ready, so it is asked until it can
  // name one: a page that goes for good names its own worker, and only that one.
  await expect
    .poll(async () => (JSON.parse((await hide(false)) ?? '[]') as { t: string }[]).map((g) => g.t), {
      timeout: 15_000,
    })
    .toHaveLength(1);
  await page.evaluate(() => localStorage.removeItem('ci-gone'));
  // The same page, with the same worker, kept to come back to: nothing is written.
  expect(await hide(true)).toBeNull();
  expect(await hide(true)).toBeNull();
  // And it can still go for good afterwards.
  expect(JSON.parse((await hide(false)) ?? '[]')).toHaveLength(1);
});

test('months that answer 429 once are asked again after the wait chess.com is given, one at a time', async ({
  visitor,
}, info) => {
  test.setTimeout(180_000);
  const { page, net } = await visitor();
  const user = 'synthetic-rate-limited-once';
  await page.goto(`${NEW}?u=${user}`);
  await expect
    .poll(() => stripText(page), { timeout: 30_000 })
    .toContain('chess.com asked this browser to slow down. Asking again in 2 seconds.');
  await reportDone(page, 120_000);
  await expect(page.locator('#who p')).toContainText('300 games from Jan 2026 to Dec 2026');
  const months = net.sent.filter((s) => MONTH.test(s.path));
  // Each month twice: the 429, then the answer, two seconds or more later.
  expect(months).toHaveLength(24);
  const gaps: number[] = [];
  for (let i = 0; i < months.length; i += 2) {
    expect(months[i + 1].path).toBe(months[i].path);
    gaps.push(months[i + 1].at - months[i].at);
  }
  note(info, 'waits', `${Math.min(...gaps)} to ${Math.max(...gaps)} ms`);
  expect(Math.min(...gaps)).toBeGreaterThanOrEqual(1950);
  expect(net.most[HOSTS.chessCom]).toBe(1);
});

const BLOCKED =
  'chess.com has stopped serving this browser for now · Nothing has loaded yet. · chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.';

test('chess.com\'s block ends the download at once, pauses chess.com for every account and every reload, and "Try now" asks at once', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  await page.goto(`${NEW}?u=synthetic-archives-refused`);
  await expect.poll(() => stripText(page), { timeout: 30_000 }).toBe(BLOCKED);
  // The profile, the list of months and the first month, and then nothing.
  expect(net.api.log).toEqual([
    '/pub/player/synthetic-archives-refused',
    '/pub/player/synthetic-archives-refused/games/archives',
    '/pub/player/synthetic-archives-refused/games/2026/12',
  ]);
  await expect(page.locator('#strip-try')).toBeVisible();
  await expect(page.locator('#status')).toBeHidden();

  // Another account: chess.com is not asked, and the page says why.
  await page.locator('#user').fill(USERS[300]);
  await page.locator('#go button').click();
  await expect.poll(() => stripText(page)).toBe(BLOCKED);
  // A reload remembers the pause too.
  await page.reload();
  await expect.poll(() => stripText(page)).toBe(BLOCKED);
  expect(net.api.log).toHaveLength(3);

  // "Try now" is the visitor's way past the pause.
  await page.locator('#strip-try').click();
  await reportDone(page);
  await expect(page.locator('#who h2')).toHaveText(USERS[300]);
  expect(net.api.log).toHaveLength(3 + 14);
});

test('two months in a row that do not load end the download, and say so', async ({ visitor }) => {
  test.setTimeout(120_000);
  const { page, net } = await visitor();
  // November and October 2026 answer 500 every time.
  net.fail = (path) => (/\/games\/2026\/1[01]$/.test(path) ? 500 : undefined);
  await page.goto(`${NEW}?u=${USERS[300]}`);
  await expect
    .poll(() => stripText(page), { timeout: 60_000 })
    .toBe(
      'chess.com stopped answering · 1 of 12 months is in: the report covers 2026. · Two months in a row failed to load. Try again in a few minutes.',
    );
  await expect(page.locator('#strip-try')).toBeVisible();
  // Each was asked four times, a second, two and four seconds apart, and nothing older was asked.
  expect(monthsAsked(net)).toEqual([
    '2026/12',
    ...Array<string>(4).fill('2026/11'),
    ...Array<string>(4).fill('2026/10'),
  ]);
  await expect(page.locator('#report .warn')).toContainText(
    "Couldn't load 2 months (2026/10, 2026/11), so those games are missing.",
  );
});

// Seen on 31 December 2026 (docs/DATA.md): once a browser has asked for about 75 months in a
// short time, chess.com answers every month 429 for about a minute, without the CORS headers its
// other answers carry, so that the page sees no answer at all.
test("chess.com's limit on months, which the page sees as no answer: the month is asked for again a minute later, and every game gets in", async ({
  visitor,
}, info) => {
  test.setTimeout(180_000);
  const { context, page, net } = await visitor();
  const heads: number[] = [];
  context.on('request', (r) => {
    if (r.method() === 'HEAD') heads.push(Date.now());
  });
  // From the fourth month asked for, September 2026, chess.com refuses every month for a minute.
  let asked = 0;
  let from = 0;
  net.fail = (path) => {
    if (!MONTH.test(path)) return undefined;
    if (++asked === 4) from = Date.now();
    return from && Date.now() - from < 60_000 ? 'limit' : undefined;
  };
  await page.goto(`${NEW}?u=${USERS[300]}`);
  await expect
    .poll(() => stripText(page), { timeout: 30_000 })
    .toContain(
      "chess.com didn't answer. It stops answering for about a minute once a browser has asked for many months in a short time, which may be why. Asking again in a minute.",
    );
  // The three months that are in are drawn meanwhile, and nothing is said to be missing.
  expect(await stripText(page)).toContain('3 of 12 months');
  await expect(page.locator('#report')).toBeVisible();
  await reportDone(page, 150_000);
  await expect(page.locator('#who p')).toContainText('300 games from Jan 2026 to Dec 2026');
  // The note under the headline names the fixture's variants, and no month missing.
  await expect(page.locator('#report .warn')).toHaveText('9 variant games (like Chess960) are left out.');
  // September four times, 1, 2 and 4 seconds apart, all refused, then the site's own server once,
  // which answered, then September once more, a minute after the fourth, and then the rest.
  expect(monthsAsked(net)).toEqual([
    '2026/12',
    '2026/11',
    '2026/10',
    ...Array<string>(5).fill('2026/09'),
    '2026/08',
    '2026/07',
    '2026/06',
    '2026/05',
    '2026/04',
    '2026/03',
    '2026/02',
    '2026/01',
  ]);
  const september = net.sent.filter((s) => s.path.endsWith('/games/2026/09'));
  expect(heads).toHaveLength(1);
  expect(heads[0]).toBeGreaterThanOrEqual(september[3].at);
  expect(september[4].at - september[3].at).toBeGreaterThanOrEqual(60_000);
  note(info, 'wait', `${september[4].at - september[3].at} ms from the fourth request to the fifth`);
  expect(net.most[HOSTS.chessCom]).toBe(1);
  // Nothing is paused.
  expect(await pausesKept(page)).toEqual([]);
});

/** An account the stand-in for chess.com never answers: every request is cut off (src/fixtures/dev-server.ts). */
const SILENT = 'synthetic-never-answers';
/** The pauses the browser keeps (src/data/breaker.ts): each site's, as [key, value] pairs. */
const pausesKept = async (page: Page): Promise<[string, unknown][]> =>
  (await storeEntries(page, DB.now, 'state')).filter(([key]) => key.startsWith('breaker|'));
/** The address the page's worker that loads games was started from. */
const loaderOf = (page: Page): string | undefined =>
  page
    .workers()
    .map((w) => w.url())
    .find((url) => PARTS.loader.test(url));

test("chess.com never answering, while this site's own server does: the worker asks its own address, says chess.com stopped answering, and pauses chess.com alone, for 5 minutes", async ({
  visitor,
}) => {
  const started = Date.now();
  const { context, page, net } = await visitor();
  const heads: { url: string; at: number }[] = [];
  context.on('request', (r) => {
    if (r.method() === 'HEAD') heads.push({ url: r.url(), at: Date.now() });
  });
  await page.goto(`${NEW}?u=${SILENT}`);
  await expect
    .poll(() => stripText(page), { timeout: 30_000 })
    .toContain("chess.com didn't answer. Asking again in 4 seconds.");
  await expect
    .poll(() => stripText(page), { timeout: 30_000 })
    .toBe('chess.com stopped answering · Nothing has loaded yet. · Try again in a few minutes.');
  await expect(page.locator('#strip-try')).toBeVisible();
  // The profile, four times, a second, two and four seconds apart, and nothing after it.
  expect(net.api.log).toEqual(Array<string>(4).fill(`/pub/player/${SILENT}`));
  // Then, once, the site's own server, at the address the worker came from: it answered, so the
  // browser is online and the silence is chess.com's.
  expect(heads.map((h) => h.url)).toEqual([loaderOf(page)]);
  expect(heads[0].at).toBeGreaterThanOrEqual(net.sent[3].at);
  // chess.com is paused for every tab, as after any other trouble with the profile, for 5 minutes
  // from the moment the download ended, by the visitor's clock. Lichess is not paused.
  const kept = await pausesKept(page);
  expect(kept.map(([key]) => key)).toEqual(['breaker|chess.com']);
  const pause = (kept[0][1] as { v: { until: number; why: string } }).v;
  expect(pause.why).toBe('no-answer');
  const ended = pause.until - 5 * 60 * 1000 - FIXTURE_NOW;
  expect(ended).toBeGreaterThanOrEqual(1000 + 2000 + 4000);
  expect(ended).toBeLessThanOrEqual(Date.now() - started);
});

test("nothing answering, this site's own server included: the line says the browser seems to be offline, and nothing is paused", async ({
  visitor,
}) => {
  const { context, page, net } = await visitor();
  // The site's own server does not answer the worker either: the one request it is asked, the
  // worker's own address with HEAD, fails as it would with the connection gone. The worker's
  // script still arrives.
  const heads: string[] = [];
  await context.route(PARTS.loader, async (route) => {
    if (route.request().method() !== 'HEAD') return route.fallback();
    heads.push(route.request().url());
    await route.abort('internetdisconnected');
  });
  await page.goto(`${NEW}?u=${SILENT}`);
  await expect
    .poll(() => stripText(page), { timeout: 30_000 })
    .toBe('This browser seems to be offline · Nothing has loaded yet. · Try again once it is back online.');
  await expect(page.locator('#strip-try')).toBeVisible();
  expect(net.api.log).toEqual(Array<string>(4).fill(`/pub/player/${SILENT}`));
  expect(heads).toEqual([loaderOf(page)]);
  // No fault of chess.com's, and no pause for any site.
  expect(await pausesKept(page)).toEqual([]);
});

test('a second visit asks for the month in progress again, and reads the finished months from the browser', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  await openReport(page, NEW, USERS[300]);
  await storedFor(page, `chess.com:${USERS[300]}`, 12);
  const first = net.sent.length;
  await openReport(page, NEW, USERS[300]);
  const again = net.sent.slice(first);
  expect(again.map((s) => s.path)).toEqual([
    `/pub/player/${USERS[300]}`,
    `/pub/player/${USERS[300]}/games/archives`,
    `/pub/player/${USERS[300]}/games/2026/12`,
  ]);
  // The page asks for the month in progress with the browser's cache told to check with
  // chess.com first (`cache: 'no-cache'`). The routes that answer for chess.com here turn the
  // browser's cache off, so the If-None-Match and the 304 are seen by a test with nothing routed,
  // in development (tests/e2e/dev.spec.ts), and the cache mode by the client's unit tests
  // (tests/unit/data/client.test.ts).

  // A finished month the browser holds in a form this page did not write is asked for again.
  await putStored(page, 'months', `chess.com:${USERS[300]}|2026/03`, { f: 1, g: 'not a list' });
  const third = net.sent.length;
  await openReport(page, NEW, USERS[300]);
  expect(monthsAsked(net, third)).toEqual(['2026/12', '2026/03']);
});
