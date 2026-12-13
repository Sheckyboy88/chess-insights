// What is checked on the live site after every deploy.
//
//   LIVE_URL        where the site is. Required.
//   EXPECT_COMMIT   the commit the live site must be the build of. The check waits for it,
//                   because a deploy takes a moment to reach every visitor.
//   EXPECT_FILES    the build that was tested, as `sha256sum` prints it: one line per file,
//                   paths relative to the build's folder. Every one must be live, byte for byte.
//
// Nothing here asks chess.com for anything, and no request for any host but the site's own
// is let through.

import { createHash } from 'node:crypto';
import { test, expect, type Page } from '@playwright/test';

const LIVE = (process.env.LIVE_URL ?? '').replace(/\/?$/, '/');
const COMMIT = process.env.EXPECT_COMMIT ?? '';
const FILES = (process.env.EXPECT_FILES ?? '')
  .split('\n')
  .map((line) => /^([0-9a-f]{64})\s+\*?(?:\.\/)?(.+)$/.exec(line.trim()))
  .filter((m) => m !== null)
  .map((m) => ({ hash: m[1], path: m[2] }));

test.beforeAll(() => {
  expect(LIVE, 'LIVE_URL must be the address of the site').toMatch(/^https?:\/\/.+\/$/);
});

/** An address that no cache has seen, so that the answer is today's. */
const fresh = (path: string): string =>
  `${LIVE}${path}?check=${Date.now()}-${Math.round(Math.random() * 1e9)}`;

/** Refuse every request that is not for the site, and keep a list of them. */
async function fence(page: Page): Promise<string[]> {
  const refused: string[] = [];
  const origin = new URL(LIVE).origin;
  await page.context().route(
    (url) => url.origin !== origin && url.protocol !== 'data:' && url.protocol !== 'blob:',
    async (route) => {
      refused.push(route.request().url());
      await route.abort('blockedbyclient');
    },
  );
  return refused;
}

test('the live site is the build of the expected commit', async ({ request }) => {
  test.skip(!COMMIT, 'EXPECT_COMMIT is not set.');
  // A new deploy can take a few minutes to replace the old one everywhere.
  await expect
    .poll(
      async () => {
        const r = await request.get(fresh('version.json'), { failOnStatusCode: false });
        if (!r.ok()) return `HTTP ${r.status()}`;
        return ((await r.json()) as { commit?: string }).commit ?? 'no commit in version.json';
      },
      { timeout: 360_000, intervals: [2_000, 5_000, 10_000] },
    )
    .toBe(COMMIT);
});

test('every file of the build that was tested is live, byte for byte', async ({ request }) => {
  test.skip(FILES.length === 0, 'EXPECT_FILES is not set.');
  expect(FILES.map((f) => f.path)).toContain('index.html');
  const wrong: string[] = [];
  for (const { path, hash } of FILES) {
    const r = await request.get(fresh(path), { failOnStatusCode: false });
    const got = r.ok()
      ? createHash('sha256')
          .update(await r.body())
          .digest('hex')
      : `HTTP ${r.status()}`;
    if (got !== hash) wrong.push(`${path}: expected ${hash}, live is ${got}`);
  }
  expect(wrong).toEqual([]);
});

test('the home page opens, says it is independent, and asks no other host for anything', async ({ page }) => {
  const refused = await fence(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  await page.goto(LIVE);
  await expect(page.locator('h1')).toHaveText("Find out what's really costing you games");
  await expect(page.locator('#go button')).toHaveText('Analyze games');
  await expect(page.locator('.note.legal')).toContainText('Not affiliated with Chess.com.');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px Inter'))).toBe(true);
  expect(errors).toEqual([]);
  expect(refused).toEqual([]);
});

test('the sample report opens and Stockfish checks five of its losses', async ({ page }) => {
  const refused = await fence(page);
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  await page.goto(LIVE);
  await page.locator('.note.sample a').click();
  await expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#who h2')).toHaveText('Sample Player');
  await expect(page.locator('#sample-note')).toContainText('This is a sample report.');
  await expect(page.locator('#body .card')).toHaveCount(8);
  await page.locator('#eng-n').selectOption('5');
  await page.locator('#eng-go').click();
  await expect(page.locator('#eng .eg')).toHaveCount(5, { timeout: 300_000 });
  expect(errors).toEqual([]);
  // No request for chess.com or for anyone else was even attempted.
  expect(refused).toEqual([]);
});
