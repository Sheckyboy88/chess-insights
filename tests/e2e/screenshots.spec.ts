// The pictures the pull request shows, in tests/screenshots/: the home page and the report of
// each of the three fixtures, before step 2 and after it, at 1440 pixels wide, at 390 pixels
// wide and in the dark, each report with its engine card after a check of five losses. Then
// what is new since and has no picture from before: from step 2, the sample report, and what
// the page says when a part of it does not arrive; from step 3, a report while its months
// arrive, a report of a chess.com account and a Lichess account together, the same report while
// Lichess's games load with the offer to sign in, the form that adds an account, a Lichess account
// that was told to slow down, the report of a PGN file, the home page with Lichess chosen, and a
// report in a browser that keeps nothing; a report while the page waits out chess.com's limit on
// months; and the career section, on its own, as every report has
// it, in the preview of the lock, unlocked for a career on two sites, for a career with months
// missing, and when its script does not arrive; and a report sold through the stand-in for Polar,
// in development, since a build sells nothing while payments are off: the offer, its terms of
// sale, a key refused, the career unlocked, and the copy of it the buyer downloads, opened from
// the disk. `npm run screenshots` writes them again.
// They are a record for people to look at. Until the new look of 21 December 2026, the two pages
// were held to the same pixels by tests/e2e/parity.spec.ts. Now the pictures from before show
// the page as it was, beside the page as it is.

import { mkdirSync, rmSync } from 'node:fs';
import { fileURLToPath, pathToFileURL } from 'node:url';
import type { Page } from '@playwright/test';
import { MOCK_KEY } from '../../src/fixtures/mock-polar.ts';
import { pgnFile } from './support/pgn.ts';
import {
  capture,
  DEV,
  expect,
  LICHESS_USERS,
  LOOKS,
  lose,
  NEW,
  newerRelease,
  OLD,
  PARTS,
  reportDone,
  runEngine,
  settled,
  stripText,
  test,
  USERS,
  type Look,
} from './support/site.ts';

const DIR = fileURLToPath(new URL('../screenshots/', import.meta.url));
mkdirSync(DIR, { recursive: true });

// No picture depends on another, so a machine with several workers takes several at once.
// `npm run screenshots` takes them one at a time: the engine is given 400 ms for each
// position, and with the processor to itself it gives the same answer before and after.
test.describe.configure({ mode: 'parallel' });

/** What each look is called in a file name. */
const NAMES: Record<Look, string> = { desktop: '1440', phone: '390', dark: 'dark' };
const SITES = { before: OLD, after: NEW } as const;
const SIZES = [300, 3000, 20000] as const;

async function save(page: Page, name: string): Promise<void> {
  await capture(page, async () => {
    await settled(page);
    return page.screenshot({ path: `${DIR}${name}.png`, fullPage: true, animations: 'disabled' });
  });
}
/** The report once every game is in: on the old page, once it is there at all. */
const reportShown = (page: Page): Promise<void> => reportDone(page, 120_000);
/** The career picture fills in over 0.65 s once the report is there. A picture waits for its last square. */
const careerDrawn = (page: Page): Promise<void> =>
  expect(page.locator('#cr-c')).toHaveAttribute('data-drawn', '1', { timeout: 30_000 });
/** The picture in the new home page's hero is laid down over 2.2 s. A picture waits for its last square, and the light. */
const heroDrawn = (page: Page): Promise<void> =>
  expect(page.locator('#hero .art')).toHaveClass('art on lit', { timeout: 30_000 });

/**
 * The career section alone, cut from a picture of the whole page taken from the top, where the
 * row of filters, which stays in view as the page scrolls, is in its own place above it. Unless
 * the section says it has no picture (`pictured` false), it waits for the picture's last square.
 */
async function section(page: Page, name: string, pictured = true): Promise<void> {
  if (pictured) await careerDrawn(page);
  // No focus ring on whatever was pressed last.
  await page.evaluate(() => (document.activeElement as HTMLElement | null)?.blur());
  await capture(page, async () => {
    await page.evaluate(() => window.scrollTo(0, 0));
    await settled(page);
    const box = (await page.locator('#career').boundingBox())!;
    const width = page.viewportSize()!.width;
    return page.screenshot({
      path: `${DIR}${name}.png`,
      fullPage: true,
      clip: { x: 0, y: Math.max(0, box.y - 16), width, height: box.height + 32 },
      animations: 'disabled',
    });
  });
}
/** A phone's screen has two device pixels to each CSS pixel or more. The other pictures are one to one. */
const scale = (look: Look): number => (look === 'phone' ? 2 : 1);

for (const look of Object.keys(NAMES) as Look[]) {
  for (const when of ['before', 'after'] as const) {
    test(`home, ${NAMES[look]}, ${when}`, async ({ visitor }) => {
      const { page } = await visitor({ look, scale: scale(look) });
      await page.goto(SITES[when]);
      if (when === 'after') await heroDrawn(page);
      await save(page, `home-${NAMES[look]}-${when}`);
    });

    // Each fixture: the report as it first appears, and then the engine card once Stockfish
    // itself has been through five losses.
    for (const size of SIZES) {
      test(`report and engine check, ${size} games, ${NAMES[look]}, ${when}`, async ({ visitor }) => {
        test.setTimeout(420_000);
        const { page } = await visitor({ look, scale: scale(look) });
        await page.goto(`${SITES[when]}?u=${USERS[size]}`);
        await reportShown(page);
        if (when === 'after') await careerDrawn(page);
        await save(page, `report-${size}-${NAMES[look]}-${when}`);
        await runEngine(page, 5);
        await capture(page, async () => {
          await settled(page);
          return page
            .locator('#c-eng')
            .screenshot({ path: `${DIR}engine-${size}-${NAMES[look]}-${when}.png`, animations: 'disabled' });
        });
      });
    }
  }

  // New in step 2, so there is no picture from before: the sample report, and what the page
  // says when a part of it does not arrive.
  test(`sample, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(NEW);
    await page.locator('.note.sample a').click();
    await reportShown(page);
    await careerDrawn(page);
    await save(page, `sample-${NAMES[look]}-after`);
  });

  test(`career section, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(`${NEW}?sample`);
    await reportShown(page);
    await section(page, `career-free-${NAMES[look]}`);
  });

  test(`career section, preview of the lock, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(`${NEW}?sample&pass=preview`);
    await reportShown(page);
    await section(page, `career-locked-${NAMES[look]}`);
    await page.locator('#cr-buy').click();
    await expect(page.locator('#cr-key-in')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    await section(page, `career-open-${NAMES[look]}`);
  });

  // The pass sold through Polar, as development sells it through the stand-in. The development
  // server is on this machine, so the visitor is a browser profile of its own and not one of
  // `visitor`'s, which answer for the build's origin. Anything asked of another machine is
  // refused and written down, and the test then fails, as in the other tests.
  test(`career section, sold through the stand-in for Polar, ${NAMES[look]}`, async ({ browser }) => {
    const context = await browser.newContext({ ...LOOKS[look], deviceScaleFactor: scale(look) });
    const here = new URL(DEV).origin;
    const elsewhere: string[] = [];
    await context.route(
      (url) => url.origin !== here && url.protocol !== 'data:' && url.protocol !== 'blob:',
      async (route) => {
        elsewhere.push(route.request().url());
        await route.abort('blockedbyclient');
      },
    );
    try {
      const page = await context.newPage();
      await page.goto(`${DEV}?u=${USERS[300]}&pass=polar`);
      await reportShown(page);
      await expect(page.locator('a#cr-buy')).toBeVisible();
      await section(page, `career-polar-offer-${NAMES[look]}`);
      await page.locator('details.cr-terms summary').click();
      await expect(page.locator('details.cr-terms li').first()).toBeVisible();
      await section(page, `career-polar-terms-${NAMES[look]}`);
      await page.locator('#cr-have').click();
      await page.locator('#cr-key-in').fill('SYNTHETIC-PASS-FULL');
      await page.keyboard.press('Enter');
      await expect(page.locator('#cr-key-msg')).toContainText("Polar won't unlock with this key.");
      await section(page, `career-polar-refused-${NAMES[look]}`);
      await page.locator('#cr-key-in').fill(MOCK_KEY);
      await page.keyboard.press('Enter');
      await expect(page.locator('.cr-kept')).toBeVisible();
      await section(page, `career-polar-open-${NAMES[look]}`);
      // The copy the buyer downloads, opened from the disk with no connection.
      const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#cr-dl').click()]);
      const file = `${DIR}keep-file-${NAMES[look]}.html`;
      await download.saveAs(file);
      const reader = await browser.newContext({
        ...LOOKS[look],
        deviceScaleFactor: scale(look),
        offline: true,
      });
      try {
        const copy = await reader.newPage();
        await copy.goto(pathToFileURL(file).href);
        await expect(copy.locator('.cr-pic-box img')).toBeVisible();
        await save(copy, `keep-file-${NAMES[look]}`);
      } finally {
        await reader.close();
        rmSync(file);
      }
    } finally {
      await context.close();
    }
    expect(elsewhere, 'requests for somewhere other than this machine').toEqual([]);
  });

  // A career on two sites, unlocked: the records that compare ratings name their site.
  test(`career section of a chess.com and a Lichess account, unlocked in the preview, ${NAMES[look]}`, async ({
    visitor,
  }) => {
    test.setTimeout(180_000);
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(`${NEW}?u=${USERS[300]}&l=${LICHESS_USERS[800]}&pass=preview`);
    await reportShown(page);
    await careerDrawn(page);
    await page.locator('#cr-buy').click();
    await expect(page.locator('#cr-key-in')).toBeFocused();
    await page.keyboard.press('Enter');
    await expect(page.locator('.cr-full:not(.cr-locked)')).toBeVisible();
    await section(page, `career-two-sites-open-${NAMES[look]}`);
  });

  // The section is drawn only from a whole career, and says what is missing in its place.
  test(`career section of a career with months missing, ${NAMES[look]}`, async ({ visitor }) => {
    // Two months fail every time: the page asks four times, with waits of 7 seconds in all.
    test.setTimeout(120_000);
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(`${NEW}?u=synthetic-two-months-fail`);
    await reportShown(page);
    await expect(page.locator('#career .cr-sub')).toContainText("2 months haven't loaded");
    await section(page, `career-months-missing-${NAMES[look]}`, false);
  });

  test(`career section whose script does not arrive, ${NAMES[look]}`, async ({ visitor }) => {
    const { page, context } = await visitor({ look, scale: scale(look) });
    await lose(context, PARTS.career, 1000);
    await page.goto(`${NEW}?u=${USERS[300]}`);
    await reportShown(page);
    await expect(page.locator('#career .err')).toContainText("Part of this page didn't download");
    await section(page, `career-missing-${NAMES[look]}`, false);
  });

  test(`the worker that loads games does not arrive, ${NAMES[look]}`, async ({ visitor }) => {
    const { page, context } = await visitor({ look, scale: scale(look) });
    await lose(context, PARTS.loader, 1);
    await page.goto(`${NEW}?u=${USERS[300]}`);
    await expect(page.locator('#status .err')).toContainText("Couldn't load games.");
    await save(page, `part-missing-${NAMES[look]}-after`);
  });

  // New in step 3.
  test(`a report while its months arrive, ${NAMES[look]}`, async ({ visitor }) => {
    const { page, net } = await visitor({ look, scale: scale(look) });
    // June 2024 is held back, and the page asks for one month at a time, so the picture is of
    // the thirty months from July 2024 to December 2026, whenever it is taken.
    let release = (): void => undefined;
    const held = new Promise<void>((r) => (release = r));
    net.before = (path) => (path.endsWith('/games/2024/06') ? held : undefined);
    await page.goto(`${NEW}?u=${USERS[3000]}`);
    await expect.poll(() => stripText(page), { timeout: 60_000 }).toContain('30 of 51 months');
    // The report is drawn again at most every two seconds: wait for the drawing of all thirty.
    const games = /([\d,]+) games/.exec(await page.locator('#strip-line').innerText())![1];
    await expect(page.locator('.kpi b').first()).toHaveText(games, { timeout: 10_000 });
    await save(page, `loading-${NAMES[look]}-after`);
    release();
  });

  // New with the wait for chess.com's limit on months, 31 December 2026.
  test(`a report while chess.com's limit on months is waited out, ${NAMES[look]}`, async ({ visitor }) => {
    const { page, net } = await visitor({ look, scale: scale(look) });
    // June 2024 is refused as chess.com refuses months for about a minute once a browser has asked
    // for many, so the picture is of the thirty months from July 2024 to December 2026, while the
    // page waits the minute before it asks again.
    net.fail = (path) => (path.endsWith('/games/2024/06') ? 'limit' : undefined);
    await page.goto(`${NEW}?u=${USERS[3000]}`);
    await expect
      .poll(() => stripText(page), { timeout: 60_000 })
      .toContain("chess.com didn't answer. It stops answering for about a minute");
    // The report is drawn again at most every two seconds: wait for the drawing of all thirty.
    const games = /([\d,]+) games/.exec(await page.locator('#strip-line').innerText())![1];
    await expect(page.locator('.kpi b').first()).toHaveText(games, { timeout: 10_000 });
    await save(page, `limit-wait-${NAMES[look]}-after`);
  });

  test(`a chess.com account and a Lichess account in one report, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(`${NEW}?u=${USERS[300]}&l=${LICHESS_USERS[800]}`);
    await reportShown(page);
    await careerDrawn(page);
    await save(page, `career-${NAMES[look]}-after`);
  });

  test(`the offer to sign in with Lichess while its games load, ${NAMES[look]}`, async ({ visitor }) => {
    const { page, net } = await visitor({ look, scale: scale(look) });
    // Lichess's games are held back, so the picture is of the chess.com account's report, drawn
    // while games arrive, with the line above it waiting for Lichess and offering the sign-in
    // that makes Lichess send a player's own games faster.
    let release = (): void => undefined;
    const held = new Promise<void>((r) => (release = r));
    net.before = (path) => (path.startsWith('/api/games/user/') ? held : undefined);
    await page.goto(`${NEW}?u=${USERS[300]}&l=${LICHESS_USERS[800]}`);
    await expect(page.locator('#strip-sign')).toBeVisible({ timeout: 60_000 });
    // The report is drawn again at most every two seconds: wait for the drawing of all 300 games.
    await expect(page.locator('.kpi b').first()).toHaveText('300', { timeout: 60_000 });
    await save(page, `lichess-sign-in-${NAMES[look]}-after`);
    release();
  });

  test(`the form that adds an account, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(`${NEW}?u=${USERS[300]}`);
    await reportShown(page);
    await page.locator('#add-open').click();
    await expect(page.locator('#add-user')).toBeFocused();
    await careerDrawn(page);
    await save(page, `add-account-${NAMES[look]}-after`);
  });

  test(`the report of a PGN file, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(NEW);
    await page.locator('#pgn').setInputFiles(pgnFile(USERS[300]));
    await reportShown(page);
    await careerDrawn(page);
    await save(page, `pgn-${NAMES[look]}-after`);
  });

  test(`a report in a browser that keeps nothing, ${NAMES[look]}`, async ({ visitor }) => {
    const { page, context } = await visitor({ look, scale: scale(look) });
    // A newer release has the database, so this one keeps the games in memory, and says so.
    await newerRelease(context);
    await page.goto(`${NEW}?u=${USERS[300]}`);
    await reportShown(page);
    await expect(page.locator('#not-kept')).toBeVisible();
    await careerDrawn(page);
    await save(page, `not-kept-${NAMES[look]}-after`);
  });

  test(`home with Lichess chosen, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(NEW);
    await page.locator('#site').selectOption('lichess');
    await expect(page.locator('#user')).toHaveAttribute('placeholder', 'Lichess username');
    await heroDrawn(page);
    await save(page, `home-lichess-${NAMES[look]}-after`);
  });

  test(`the script does not arrive, ${NAMES[look]}`, async ({ visitor }) => {
    const { page, context } = await visitor({ look, scale: scale(look) });
    await lose(context, PARTS.script, 9);
    await page.goto(NEW);
    await page.locator('#user').fill(USERS[300]);
    await page.locator('#user').press('Enter');
    await expect(page.locator('#status')).toContainText("This page didn't finish loading.");
    await expect(page.locator('#hero')).toHaveClass(/compact/);
    await save(page, `page-unfinished-${NAMES[look]}-after`);
  });
}

// Lichess asks a client that has been told to slow down to wait a minute before it asks again.
// The three looks wait out that minute together, each in a browser profile of its own.
test('a Lichess account that was told to slow down, at every look', async ({ visitor }) => {
  test.setTimeout(240_000);
  const looks = Object.keys(NAMES) as Look[];
  const pages = await Promise.all(looks.map((look) => visitor({ look, scale: scale(look) })));
  await Promise.all(pages.map(({ page }) => page.goto(`${NEW}?l=${LICHESS_USERS.rateLimited}`)));
  for (const [i, { page }] of pages.entries()) {
    await expect
      .poll(() => stripText(page), { timeout: 120_000 })
      .toContain('It went on answering 429, too many requests, after every wait.');
    await save(page, `lichess-slow-down-${NAMES[looks[i]]}-after`);
  }
});
