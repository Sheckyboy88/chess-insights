// Development mode, in a real browser: `npm run dev` serves the fixtures in place of
// chess.com, and the page asks this machine for everything. Later steps are built in this
// mode, so it is checked like the rest.

import { test as base, expect, type Page } from '@playwright/test';
import { FIXTURES } from '../../src/fixtures/standard.ts';
import { DEV } from './support/address.ts';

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
const reportOn = async (page: Page): Promise<void> => {
  await expect(page.locator('#report')).toBeVisible({ timeout: 90_000 });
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
  // The profile, the list of months and the twelve months, each asked for once.
  const asked = mock(seen).map((p) => p.replace(`/mock-api/pub/player/${user}`, ''));
  expect(asked.slice(0, 2)).toEqual(['', '/games/archives']);
  expect(asked.slice(2).sort()).toEqual(
    Array.from({ length: 12 }, (_, i) => `/games/2026/${String(i + 1).padStart(2, '0')}`),
  );

  // The engine is served from public/engine/, and the moves of the losses come from the mock too.
  const before = mock(seen).length;
  await page.locator('#eng-n').selectOption('5');
  await page.locator('#eng-go').click();
  await expect(page.locator('#eng .eng-games')).toBeVisible({ timeout: 240_000 });
  await expect(page.locator('#eng .eg')).toHaveCount(5);
  expect(seen.here).toContain('/engine/stockfish-18-lite-single.js');
  const again = mock(seen).slice(before);
  expect(again.length).toBeGreaterThan(0);
  for (const path of again)
    expect(path).toMatch(new RegExp(`^/mock-api/pub/player/${user}/games/2026/\\d\\d$`));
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

test('a month whose address is on another machine is refused before any request is made', async ({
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
  // The page tries a month five times, a little longer apart each time, before it gives it up.
  await reportOn(page);
  await expect(page.locator('.warn')).toContainText(
    "Couldn't load 1 month (2026/05), so those games are missing.",
  );
  // Eleven months came from the mock. The twelfth was asked of nobody: the worker refused it
  // itself, so not even an attempt reached the browser's network, where this test would have
  // seen it and stopped it.
  expect(mock(seen).filter((p) => /\/games\/2026\/\d\d$/.test(p))).toHaveLength(11);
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
