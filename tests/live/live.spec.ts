// What is checked on the live site after every deploy.
//
//   LIVE_URL        where the site is. Required.
//   EXPECT_COMMIT   the commit the live site must be the build of. The check waits for it,
//                   because a deploy takes a moment to reach every visitor.
//   EXPECT_FILES    the build that was tested, as `sha256sum` prints it: one line per file,
//                   paths relative to the build's folder. Every one must be live, byte for byte.
//
// On CI the last two are required as well: a check that was not told what to expect has
// checked nothing, and must not pass. Run by hand without them, it checks only that the site
// opens and works.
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
const ON_CI = !!process.env.CI;

// In order, and the rest are not run once one has failed: if the new build is not live,
// whatever the later tests saw would be the build before it.
test.describe.configure({ mode: 'serial' });

test.beforeAll(() => {
  expect(LIVE, 'LIVE_URL must be the address of the site').toMatch(/^https?:\/\/.+\/$/);
  if (!ON_CI) return;
  expect(COMMIT, 'On CI, EXPECT_COMMIT must be the commit that was deployed').toMatch(/^[0-9a-f]{40}$/);
  expect(
    FILES.map((f) => f.path),
    'On CI, EXPECT_FILES must list the build that was tested',
  ).toContain('index.html');
});

const sha256 = (body: Buffer): string => createHash('sha256').update(body).digest('hex');

/**
 * An address that no cache has seen, so that the answer is today's. `rest` is what follows
 * the site's own address: a file, or the part of a page's address after the question mark.
 */
const fresh = (rest = ''): string =>
  `${LIVE}${rest}${rest.includes('?') ? '&' : '?'}check=${Date.now()}-${Math.round(Math.random() * 1e9)}`;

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

/** Everything a page says went wrong: errors nothing caught, and error lines in its console. */
function troubles(page: Page): string[] {
  const errors: string[] = [];
  page.on('pageerror', (e) => errors.push(String(e)));
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text());
  });
  return errors;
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
    const got = r.ok() ? sha256(await r.body()) : `HTTP ${r.status()}`;
    if (got !== hash) wrong.push(`${path}: expected ${hash}, live is ${got}`);
  }
  expect(wrong).toEqual([]);
});

test('the address visitors use serves the new page, and not a copy kept from before', async ({ request }) => {
  const home = FILES.find((f) => f.path === 'index.html');
  test.skip(!home, 'EXPECT_FILES is not set.');
  // The tests above asked for addresses no cache had seen. Visitors ask for this one, and a
  // cache between them and the site may hold the page of the deploy before for a while.
  await expect
    .poll(
      async () => {
        const r = await request.get(LIVE, { failOnStatusCode: false });
        return r.ok() ? sha256(await r.body()) : `HTTP ${r.status()}`;
      },
      { timeout: 300_000, intervals: [2_000, 5_000, 10_000] },
    )
    .toBe(home!.hash);
});

test('an address that names no file is not found, and is not the page', async ({ request }) => {
  // The page's scripts are named relative to its address, so the page served at any other path
  // would look for them in the wrong place. GitHub Pages answers such an address with 404, and
  // so does Cloudflare, as wrangler.jsonc sets it ("not_found_handling").
  const r = await request.get(fresh('no-such-file'), { failOnStatusCode: false, maxRedirects: 0 });
  expect(r.status()).toBe(404);
  const home = FILES.find((f) => f.path === 'index.html');
  if (home) expect(sha256(await r.body())).not.toBe(home.hash);
});

test('the home page opens, says it is independent, and asks no other host for anything', async ({ page }) => {
  const refused = await fence(page);
  const errors = troubles(page);
  await page.goto(fresh());
  await expect(page.locator('h1')).toHaveText("Every game you've played, as one long game.");
  await expect(page.locator('#go button')).toHaveText('Analyze games');
  await expect(page.locator('.note.legal')).toContainText('Not affiliated with Chess.com or Lichess.');
  await expect(page.locator('.note.sample a')).toHaveAttribute('href', '?sample');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px Inter'))).toBe(true);

  // The app's script arrived and took the form over, or the page would say that it did not
  // finish loading. And the worker that loads accounts, which is started with the page, has
  // run to its last line, where it sets the function that hears the page. Nothing here asks
  // it to load anyone: that would be a request for chess.com.
  await expect(page.locator('#status')).toBeHidden();
  const loader = (): ReturnType<Page['workers']>[number] | undefined =>
    page.workers().find((w) => /\/assets\/loader\.worker-[^/]*\.js$/.test(new URL(w.url()).pathname));
  await expect.poll(() => loader()?.url() ?? 'no worker yet').toContain(new URL(LIVE).origin);
  expect(await loader()!.evaluate(() => typeof self.onmessage)).toBe('function');

  expect(errors).toEqual([]);
  expect(refused).toEqual([]);
});

test('the sample report opens and Stockfish checks five of its losses', async ({ page }) => {
  const refused = await fence(page);
  const errors = troubles(page);
  await page.goto(fresh('?sample'));
  await expect(page.locator('#report')).toBeVisible({ timeout: 120_000 });
  await expect(page.locator('#who h2')).toHaveText('Sample Player');
  await expect(page.locator('#sample-note')).toContainText('This is a sample report.');
  await expect(page.locator('#body .card')).toHaveCount(8);
  await page.locator('#eng-n').selectOption('5');
  await page.locator('#eng-go').click();
  await expect(page.locator('#eng .eg')).toHaveCount(5, { timeout: 240_000 });
  expect(errors).toEqual([]);
  // No request for chess.com or for anyone else was even attempted.
  expect(refused).toEqual([]);
});
