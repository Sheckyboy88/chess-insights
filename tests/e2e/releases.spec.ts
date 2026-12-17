// One browser, two releases of the site. A visitor who came before step 2 has months in
// their browser's cache and names in their recent list. The new page must read both, and
// write both in a form the old page still reads, in case a release is ever rolled back.

import type { Page } from '@playwright/test';
import { reading } from './support/compare.ts';
import { cachedMonths, expect, NEW, OLD, openReport, storedFor, test, USERS } from './support/site.ts';

const U = USERS[300];
/**
 * The part of a page that is the report. The career section is left out, with the white space
 * before it: only the new page has it (tests/README.md, "Deliberate differences").
 */
const report = (page: Page): Promise<string> =>
  page.locator('#report').evaluate((el) => {
    const copy = el.cloneNode(true) as HTMLElement;
    const career = copy.querySelector('#career');
    const before = career?.previousSibling;
    if (before?.nodeType === Node.TEXT_NODE && !before.textContent?.trim()) before.remove();
    career?.remove();
    return copy.innerHTML;
  });
const monthsAsked = (log: string[], from: number): string[] =>
  log.slice(from).filter((p) => /\/games\/\d{4}\/\d\d$/.test(p));
test('months the old page stored are read by the new page, and the report is the same', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  await openReport(page, OLD, U);
  const before = await report(page);
  // Eleven finished months. December 2026 is the month the visit is in, and is never stored.
  const stored = await storedFor(page, U, 11);
  expect(stored).not.toContain(`${U}|2026/12`);
  const asked = net.api.log.length;

  await openReport(page, NEW, U);
  // Only the month in progress was downloaded again.
  expect(monthsAsked(net.api.log, asked)).toEqual([`/pub/player/${U}/games/2026/12`]);
  expect(await report(page)).toBe(before);
  expect(await cachedMonths(page)).toEqual(stored);
  expect((await reading(page)).recent).toBe(JSON.stringify([U]));
});

test('months the new page stored are read by the old page, and the report is the same', async ({
  visitor,
}) => {
  const { page, net } = await visitor();
  await openReport(page, NEW, U);
  const before = await report(page);
  const stored = await storedFor(page, U, 11);
  const asked = net.api.log.length;

  await openReport(page, OLD, U);
  expect(monthsAsked(net.api.log, asked)).toEqual([`/pub/player/${U}/games/2026/12`]);
  expect(await report(page)).toBe(before);
  expect(await cachedMonths(page)).toEqual(stored);
});

test('the recent list passes between the releases, and a name that drops off it takes its months along', async ({
  visitor,
}) => {
  const { page } = await visitor();
  const names = [
    U,
    'synthetic-rate-limited-once',
    'synthetic-connection-drops',
    'synthetic-awkward-archive-1',
  ];
  const recent = async (): Promise<string[]> =>
    JSON.parse((await page.evaluate(() => localStorage.getItem('ci-users'))) ?? '[]') as string[];
  const stored = async (name: string): Promise<number> =>
    (await cachedMonths(page)).filter((k) => k.startsWith(`${name}|`)).length;

  // Two names through the old page, two through the new one.
  await openReport(page, OLD, names[0]);
  await storedFor(page, U, 11);
  await openReport(page, OLD, names[1]);
  await openReport(page, NEW, names[2]);
  await openReport(page, NEW, names[3]);
  expect(await recent()).toEqual([...names].reverse());
  // Both pages offer all four under the form, newest first.
  for (const site of [OLD, NEW]) {
    await page.goto(site);
    await expect(page.locator('#recent button')).toHaveText([...names].reverse());
  }

  // The list holds eight names. Here the visitor has looked up seven others since the first
  // one, which is now last. One more name through the new page pushes it off the list, and
  // the months stored for it are deleted, as the old page deleted them.
  const others = Array.from({ length: 7 }, (_, i) => `synthetic-other-name-${i + 1}`);
  await page.evaluate((list) => localStorage.setItem('ci-users', JSON.stringify(list)), [...others, U]);
  await openReport(page, NEW, USERS[3000]);
  expect(await recent()).toEqual([USERS[3000], ...others]);
  await expect.poll(() => stored(U)).toBe(0);
  // The months of the name that was just looked up are there.
  await storedFor(page, USERS[3000], 50);
});
