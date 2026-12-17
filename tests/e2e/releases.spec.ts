// One browser, two releases of the site. A visitor who came before step 3 has months in the old
// page's database ("chess-insights") and names in its recent list ("ci-users"). Step 3 keeps its
// games in a database of its own ("chess-insights-2") and its list under another name
// ("ci-careers"), and leaves the old page's alone (docs/DATA.md, "The database"). So the page as
// it was before step 2, which the workflow can publish again if a release has to be undone,
// still finds its own months and names as it left them, and each page reads only its own.
//
// The new page reads the old list once, while it has none of its own, to begin its list with.
//
// A release that finds its database upgraded by a newer one cannot open it, keeps nothing, and
// says so under the report.

import type { Page } from '@playwright/test';
import { DB_VERSION } from '../../src/data/store.ts';
import {
  DB,
  expect,
  NEW,
  newerRelease,
  OLD,
  openReport,
  storedFor,
  storeEntries,
  storedMonths,
  test,
  USERS,
} from './support/site.ts';

const U = USERS[300];
/** The part of a report that step 3 did not change: the filters, and the headline, the tiles and the cards. */
const report = async (page: Page): Promise<string[]> => [
  await page.locator('#filters').innerHTML(),
  await page.locator('#body').innerHTML(),
];
const monthsAsked = (log: string[], from: number): string[] =>
  log.slice(from).filter((p) => /\/games\/\d{4}\/\d\d$/.test(p));
/** The twelve months of the 300-game fixture, newest first. */
const ALL_MONTHS = Array.from(
  { length: 12 },
  (_, i) => `/pub/player/${U}/games/2026/${String(12 - i).padStart(2, '0')}`,
);

test("the new page leaves the old page's months alone, and downloads its own", async ({ visitor }) => {
  const { page, net } = await visitor();
  await openReport(page, OLD, U);
  const before = await report(page);
  // Eleven finished months. December 2026 is the month the visit is in, and the old page never stored it.
  const oldMonths = await storedFor(page, U, 11, DB.before);
  const oldEntries = await storeEntries(page, DB.before, 'months');
  const asked = net.api.log.length;

  await openReport(page, NEW, U);
  // The new page does not read the old database: it asked for every month, newest first.
  expect(monthsAsked(net.api.log, asked)).toEqual(ALL_MONTHS);
  expect(await report(page)).toEqual(before);
  // It keeps all twelve, the month in progress marked as not finished, in its own database.
  await storedFor(page, `chess.com:${U}`, 12);
  // The old database is as the old page left it, every key and every value.
  expect(await storedMonths(page, DB.before)).toEqual(oldMonths);
  expect(await storeEntries(page, DB.before, 'months')).toEqual(oldEntries);
});

test("the old page, published again, reads its own months and never the new page's", async ({ visitor }) => {
  const { page, net } = await visitor();
  // The visitor comes first after step 3. The old page has no database here yet.
  await openReport(page, NEW, U);
  const before = await report(page);
  const newEntries = await storeEntries(page, DB.now, 'months');
  expect(newEntries).toHaveLength(12);
  let asked = net.api.log.length;

  // A release is undone: the old page downloads everything, because nothing it can read is there.
  await openReport(page, OLD, U);
  expect(monthsAsked(net.api.log, asked).sort()).toEqual([...ALL_MONTHS].sort());
  expect(await report(page)).toEqual(before);
  await storedFor(page, U, 11, DB.before);
  // It wrote only to its own database.
  expect(await storeEntries(page, DB.now, 'months')).toEqual(newEntries);

  // Step 3 is published again: the new page reads its own months, and asks only for the month in progress.
  asked = net.api.log.length;
  await openReport(page, NEW, U);
  expect(monthsAsked(net.api.log, asked)).toEqual([`/pub/player/${U}/games/2026/12`]);
  expect(await report(page)).toEqual(before);
});

test("the new page begins its recent list from the old page's, and leaves the old list as it was", async ({
  visitor,
}) => {
  const { page } = await visitor();
  const names = [
    U,
    'synthetic-rate-limited-once',
    'synthetic-connection-drops',
    'synthetic-awkward-archive-1',
  ];
  const list = (key: string): Promise<unknown> =>
    page.evaluate((k) => JSON.parse(localStorage.getItem(k) ?? 'null') as unknown, key);

  // Two names through the old page, two through the new one.
  await openReport(page, OLD, names[0]);
  await storedFor(page, U, 11, DB.before);
  await openReport(page, OLD, names[1]);
  expect(await list('ci-users')).toEqual([names[1], names[0]]);
  expect(await list('ci-careers')).toBeNull();
  await openReport(page, NEW, names[2]);
  await openReport(page, NEW, names[3]);
  // The new list began with the old one, and keeps each report by the address that opens it.
  expect(await list('ci-careers')).toEqual(
    [...names].reverse().map((name) => ({ q: `u=${name}`, label: name })),
  );
  // The old list is as the old page left it.
  expect(await list('ci-users')).toEqual([names[1], names[0]]);
  // Each page offers its own list under the form, newest first.
  await page.goto(NEW);
  await expect(page.locator('#recent button')).toHaveText([...names].reverse());
  await page.goto(OLD);
  await expect(page.locator('#recent button')).toHaveText([names[1], names[0]]);
});

test('a name that drops off the new list takes its months out of the new database only', async ({
  visitor,
}) => {
  test.setTimeout(180_000);
  const { page } = await visitor();
  // The visitor looked the name up before step 3, and again after it: both databases hold its months.
  await openReport(page, OLD, U);
  await storedFor(page, U, 11, DB.before);
  await openReport(page, NEW, U);
  await storedFor(page, `chess.com:${U}`, 12);

  // The new list holds eight reports. Here the visitor has opened seven others since this one,
  // which is now last. One more report pushes it off the list, and the new page deletes its
  // months, as the old page deleted a name's months when it dropped off the old list.
  const others = Array.from({ length: 7 }, (_, i) => `synthetic-other-name-${i + 1}`);
  await page.evaluate(
    (names) =>
      localStorage.setItem(
        'ci-careers',
        JSON.stringify(names.map((name) => ({ q: `u=${name}`, label: name }))),
      ),
    [...others, U],
  );
  await openReport(page, NEW, USERS[3000]);
  expect(
    await page.evaluate(() =>
      (JSON.parse(localStorage.getItem('ci-careers') ?? '[]') as { q: string }[]).map((r) => r.q),
    ),
  ).toEqual([`u=${USERS[3000]}`, ...others.map((name) => `u=${name}`)]);
  await expect
    .poll(async () => (await storedMonths(page)).filter((k) => k.startsWith(`chess.com:${U}|`)))
    .toEqual([]);
  // The months of the report just opened are there, all 51.
  await storedFor(page, `chess.com:${USERS[3000]}`, 51);
  // The old database still holds the name's eleven months, for the old page.
  await storedFor(page, U, 11, DB.before);
});

// A newer release that has upgraded the database leaves this one nothing to keep games in: the
// worker that loads games keeps them in memory, and the page says so under the report, since
// the footer says the games looked up are kept in the browser.
const NOT_KEPT = "This browser isn't keeping these games, so the next visit downloads them again.";

test('a page that cannot open its database, which a newer release has upgraded, says under the report that this browser is not keeping the games, and the next visit downloads every month again', async ({
  visitor,
}) => {
  const { page, context, net } = await visitor();
  await newerRelease(context);
  await openReport(page, NEW, U);
  await expect(page.locator('#not-kept')).toHaveText(NOT_KEPT);
  await expect(page.locator('#not-kept')).toBeVisible();
  await expect(page.locator('.kpi b').first()).toHaveText('300');
  // The database is as the newer release left it, at its version, with nothing of this release's in it.
  expect(await page.evaluate(() => indexedDB.databases())).toEqual([
    { name: DB.now, version: DB_VERSION + 1 },
  ]);
  expect(await storedMonths(page)).toEqual([]);
  // The next visit downloads every month again, and says so again.
  const asked = net.api.log.length;
  await openReport(page, NEW, U);
  expect(monthsAsked(net.api.log, asked)).toEqual(ALL_MONTHS);
  await expect(page.locator('#not-kept')).toHaveText(NOT_KEPT);
});

test('an ordinary visit keeps the games, says nothing of keeping them, and the next visit asks only for the month in progress', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  await openReport(page, NEW, U);
  await storedFor(page, `chess.com:${U}`, 12);
  await expect(page.locator('#not-kept')).toHaveCount(0);
  const asked = net.api.log.length;
  await openReport(page, NEW, U);
  expect(monthsAsked(net.api.log, asked)).toEqual([`/pub/player/${U}/games/2026/12`]);
  await expect(page.locator('#not-kept')).toHaveCount(0);
});
