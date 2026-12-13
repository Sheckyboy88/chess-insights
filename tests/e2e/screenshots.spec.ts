// The pictures the pull request shows, in tests/screenshots/: every page before step 2 and
// after it, at 1440 pixels wide, at 390 pixels wide and in the dark. `npm run screenshots`
// writes them again. They are a record for people to look at. What holds the two pages to
// the same pixels is tests/e2e/parity.spec.ts, which compares them on every run.

import { mkdirSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import type { Page } from '@playwright/test';
import { expect, NEW, OLD, runEngine, settled, test, USERS, type Look } from './support/site.ts';

const DIR = fileURLToPath(new URL('../screenshots/', import.meta.url));
mkdirSync(DIR, { recursive: true });

/** What each look is called in a file name. */
const NAMES: Record<Look, string> = { desktop: '1440', phone: '390', dark: 'dark' };
const SITES = { before: OLD, after: NEW } as const;

async function save(page: Page, name: string): Promise<void> {
  await settled(page);
  await page.screenshot({ path: `${DIR}${name}.png`, fullPage: true, animations: 'disabled' });
}
const reportShown = (page: Page): Promise<void> =>
  expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
/** A phone's screen has two device pixels to each CSS pixel or more. The other pictures are one to one. */
const scale = (look: Look): number => (look === 'phone' ? 2 : 1);

for (const look of Object.keys(NAMES) as Look[]) {
  for (const when of ['before', 'after'] as const) {
    test(`home, ${NAMES[look]}, ${when}`, async ({ visitor }) => {
      const { page } = await visitor({ look, scale: scale(look) });
      await page.goto(SITES[when]);
      await save(page, `home-${NAMES[look]}-${when}`);
    });

    test(`report, ${NAMES[look]}, ${when}`, async ({ visitor }) => {
      const { page } = await visitor({ look, scale: scale(look) });
      await page.goto(`${SITES[when]}?u=${USERS[3000]}`);
      await reportShown(page);
      await save(page, `report-${NAMES[look]}-${when}`);
    });
  }

  test(`sample, ${NAMES[look]}`, async ({ visitor }) => {
    const { page } = await visitor({ look, scale: scale(look) });
    await page.goto(NEW);
    await page.locator('.note.sample a').click();
    await reportShown(page);
    await save(page, `sample-${NAMES[look]}-after`);
  });
}

for (const when of ['before', 'after'] as const) {
  test(`engine check, 1440, ${when}`, async ({ visitor }) => {
    test.setTimeout(300_000);
    const { page } = await visitor();
    await page.goto(`${SITES[when]}?u=${USERS[3000]}`);
    await reportShown(page);
    await runEngine(page, 5);
    await settled(page);
    await page
      .locator('#c-eng')
      .screenshot({ path: `${DIR}engine-1440-${when}.png`, animations: 'disabled' });
  });
}
