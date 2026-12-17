// The sample report: one click from the home page, built in the browser from the
// 3,000-game fixture. It asks no server for anything and keeps nothing.

import type { Page } from '@playwright/test';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import {
  databases,
  DB,
  expect,
  NEW,
  note,
  openReport,
  reportDone,
  runEngine,
  storedMonths,
  test,
  USERS,
} from './support/site.ts';

/** The sample report, once it has been built: it is drawn as its months are written, as a real one is as they arrive. */
const sampleShown = async (page: Page): Promise<void> => {
  await reportDone(page, 60_000);
  await expect(page.locator('#sample-note')).toBeVisible();
};
/** Every address a page asks for, from the moment this is called. */
const requests = (page: Page): string[] => {
  const asked: string[] = [];
  page.context().on('request', (r) => asked.push(r.url()));
  return asked;
};

test('is one click from the home page', async ({ visitor }, info) => {
  const { page, net } = await visitor();
  const asked = requests(page);
  await page.goto(NEW);
  const link = page.locator('.note.sample a');
  await expect(link).toHaveText('See a sample report');
  await expect(page.locator('.note.sample')).toHaveText(
    'See a sample report, built from 3,000 synthetic games.',
  );
  const started = Date.now();
  await link.click();
  await sampleShown(page);
  note(info, 'sample', `on screen ${Date.now() - started} ms after the click`);

  expect(page.url()).toBe(`${NEW}?sample`);
  await expect(page.locator('#who h2')).toHaveText('Sample Player');
  await expect(page.locator('#who p')).toContainText('3,000 games from May 2022 to Dec 2026');
  await expect(page.locator('#sample-note')).toHaveText(
    "This is a sample report. Its 3,000 games are synthetic: a generator wrote them, and there is no real player or opponent behind any of them. They are analyzed exactly as a real account's games would be. Enter a chess.com or Lichess username above to see your own.",
  );
  await expect(page.locator('#body .card')).toHaveCount(8);
  // A sample player has no profile on chess.com to link to.
  await expect(page.locator('#who a')).toHaveCount(0);

  // Nothing was asked of chess.com or of anyone else: every request was for the site's own files.
  expect(net.api.log).toEqual([]);
  expect(asked.length).toBeGreaterThan(3);
  for (const url of asked) expect(url.startsWith(NEW) || url.startsWith('data:')).toBe(true);
  // And nothing was kept: no report in the recent list, no month in the browser's database, and
  // no database of the old page's. The one thing in localStorage is the home page's note, as it
  // went, that its worker had gone and holds no turn to ask a site ("ci-gone", src/ui/app.ts).
  expect(await page.evaluate(() => Object.keys(localStorage))).toEqual(['ci-gone']);
  expect(await storedMonths(page)).toEqual([]);
  expect(await databases(page)).not.toContain(DB.before);
  await expect(page.locator('#recent')).toBeEmpty();
});

test('is the 3,000-game fixture, analyzed as an account is', async ({ visitor }) => {
  const sample = await visitor();
  const account = await visitor();
  await sample.page.goto(`${NEW}?sample`);
  await sampleShown(sample.page);
  await openReport(account.page, NEW, USERS[3000]);
  // On the day the fixture ends, the sample's games are the fixture's games, so every
  // number, bar and sentence below the names is the same.
  const body = (page: Page): Promise<string> => page.locator('#body').innerHTML();
  expect(await body(sample.page)).toBe(await body(account.page));
  expect(await sample.page.locator('#filters').innerHTML()).toBe(
    await account.page.locator('#filters').innerHTML(),
  );
});

test('always ends in the week before the visit', async ({ visitor }) => {
  // Two hundred and three days after the fixture's own present.
  const now = FIXTURE_NOW + 203 * 86400 * 1000;
  const { page } = await visitor({ now });
  await page.goto(`${NEW}?sample`);
  await sampleShown(page);
  await expect(page.locator('#who p')).toContainText(/3,000 games from (Nov|Dec) 2022 to (Jun|Jul) 2027/);
  // So "the last three months" is never empty, however long after the fixture was written.
  await page.locator('#f-per').selectOption('3m');
  // The report is drawn again by the worker: wait for it, and not only for the old one to still be there.
  const count = page.locator('#body .kpi b').first();
  await expect(count).not.toHaveText('3,000');
  await expect(page.locator('#body')).not.toContainText('No games match these filters.');
  const games = Number((await count.innerText()).replace(/,/g, ''));
  expect(games).toBeGreaterThan(0);
  expect(games).toBeLessThan(3000);
});

test('with the clock of the day it is run on', async ({ visitor }) => {
  const { page } = await visitor({ now: 'real' });
  await page.goto(`${NEW}?sample`);
  await sampleShown(page);
  const last = new Date(Date.now() - 4 * 86400 * 1000);
  // The last game ended in the last seven days, so in this month or the one before.
  const months = [last, new Date(Date.now() - 8 * 86400 * 1000), new Date()].map((d) =>
    d.toLocaleDateString('en-US', { month: 'short', year: 'numeric', timeZone: 'UTC' }),
  );
  const text = await page.locator('#who p').innerText();
  expect(months.some((m) => text.includes(`to ${m}`))).toBe(true);
});

test('Stockfish checks five of its losses without asking chess.com for the moves', async ({
  visitor,
}, info) => {
  test.setTimeout(300_000);
  const { page, net } = await visitor();
  const asked = requests(page);
  await page.goto(`${NEW}?sample`);
  await sampleShown(page);
  const started = Date.now();
  await runEngine(page, 5);
  note(info, 'engine', `five losses checked in ${Date.now() - started} ms`);
  await expect(page.locator('#eng .eg')).toHaveCount(5);
  await expect(page.locator('#eng .facts li').first()).toHaveText(
    /^\d+\.\d\s*blunders per game \(\d+ in 5 losses\)$/,
  );
  // The games link nowhere: there is no game on chess.com behind any of them.
  await expect(page.locator('#eng .eg a')).toHaveCount(0);
  expect(net.api.log).toEqual([]);
  for (const url of asked) expect(url.startsWith(NEW) || url.startsWith('data:')).toBe(true);
  expect(asked.some((u) => u.endsWith('/engine/stockfish-18-lite-single.wasm'))).toBe(true);
});

test('gives way to a real report, and a link to it opens it again', async ({ visitor }) => {
  const { page, net } = await visitor();
  await page.goto(`${NEW}?sample`);
  await sampleShown(page);
  // The button copies the sample's own address, not a player's.
  await page.locator('#user').fill(USERS[300]);
  await page.locator('#go button').click();
  await expect(page.locator('#who h2')).toHaveText(USERS[300]);
  await reportDone(page);
  await expect(page.locator('#sample-note')).toHaveCount(0);
  expect(page.url()).toBe(`${NEW}?u=${USERS[300]}`);
  expect(net.api.log[0]).toBe(`/pub/player/${USERS[300]}`);
  // The line that offers the sample is for the home page. Once a lookup has started it is
  // hidden with the rest of the small print there, so a report looks as it did before step 2.
  await expect(page.locator('.note.sample')).toBeHidden();
  // The sample's own address opens it again.
  await page.goto(`${NEW}?sample`);
  await sampleShown(page);
  await expect(page.locator('#who h2')).toHaveText('Sample Player');
  await expect(page.locator('.note.sample')).toBeHidden();
  // The real player was remembered, by the address that opens the report. The sample was not.
  expect(await page.evaluate(() => localStorage.getItem('ci-careers'))).toBe(
    JSON.stringify([{ q: `u=${USERS[300]}`, label: USERS[300] }]),
  );
  expect(await page.evaluate(() => localStorage.getItem('ci-users'))).toBeNull();
});
