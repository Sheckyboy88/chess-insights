// A PGN file, in the build, in a real browser: read in the browser and kept there, with nothing
// asked of any server. The file here is the 300-game fixture's games as chess.com would export
// them, so its report can be held to the report of the account it was written from.

import type { Page } from '@playwright/test';
import { pgnFile } from './support/pgn.ts';
import {
  expect,
  LICHESS_USERS,
  NEW,
  openReport,
  reportDone,
  storedMonths,
  test,
  USERS,
} from './support/site.ts';

const U = USERS[300];

/** Every address a page asks for, from the moment this is called. */
const requests = (page: Page): string[] => {
  const asked: string[] = [];
  page.context().on('request', (r) => asked.push(r.url()));
  return asked;
};

/** The part of a report that is about the games: the filters, and the headline, the tiles and the cards. */
const report = async (page: Page): Promise<string[]> => [
  await page.locator('#filters').innerHTML(),
  await page.locator('#body').innerHTML(),
];

test('a PGN file is read in the browser, and gives the report of the account it was written from', async ({
  visitor,
}) => {
  const file = pgnFile(U);
  const account = await visitor();
  await openReport(account.page, NEW, U);

  const { page, net } = await visitor();
  const asked = requests(page);
  await page.goto(NEW);
  await page.locator('#pgn').setInputFiles(file);
  await reportDone(page, 60_000);
  // The player is the one in every game, named as the file spells the name.
  await expect(page.locator('#who h2')).toHaveText('Synthetic-Player-300-Games');
  await expect(page.locator('#who')).toContainText(file.name);
  expect(await report(page)).toEqual(await report(account.page));
  // Nothing was asked of chess.com, of Lichess or of anyone else: every request was for the site's own files.
  expect(net.sent).toEqual([]);
  expect(net.refused).toEqual([]);
  for (const url of asked) expect(url.startsWith(NEW) || url.startsWith('data:')).toBe(true);

  // The file's games are kept in this browser, and its report has an address of its own that
  // opens it again from there.
  expect(page.url()).toMatch(/\?p=/);
  expect((await storedMonths(page)).some((k) => k.startsWith('file:'))).toBe(true);
  await page.reload();
  await reportDone(page, 60_000);
  expect(await report(page)).toEqual(await report(account.page));
  expect(net.sent).toEqual([]);
});

test('a PGN file added to a Lichess report joins its games to the report', async ({ visitor }) => {
  const file = pgnFile(U);
  const { page, net } = await visitor();
  await page.goto(`${NEW}?l=${LICHESS_USERS[800]}`);
  await reportDone(page, 60_000);
  const before = net.sent.length;
  await page.locator('#add-open').click();
  await page.locator('#add-pgn').setInputFiles(file);
  await expect(page).toHaveURL(new RegExp(`\\?l=${LICHESS_USERS[800]}&p=`));
  await reportDone(page, 60_000);
  await expect(page.locator('#who')).toContainText(file.name);
  await expect(page.locator('.kpi b').first()).toHaveText('1,100');
  // Lichess was not asked again: the account was brought up to date a moment ago in this tab.
  expect(net.sent.slice(before)).toEqual([]);
});
