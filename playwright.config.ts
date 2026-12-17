import { defineConfig, devices } from '@playwright/test';
import { DEV, DEV_PORT, NOWHERE, ORIGIN, PORT } from './tests/e2e/support/address.ts';

// End-to-end tests: the build in dist/, in a real browser, beside the page as it was before
// step 2. Build first (`npm run e2e` does). Nothing here talks to chess.com: every request
// for it is answered on this machine from the fixtures (tests/e2e/support/site.ts).

// Chromium is what a development machine has. CI installs Firefox and WebKit as well and
// runs the smoke tests in them. E2E_ALL_BROWSERS=1 does the same on a machine that has them.
const everyBrowser = !!process.env.CI || !!process.env.E2E_ALL_BROWSERS;

// A proxy address where nothing listens, so that a request that slipped past the stand-ins
// would fail on this machine. tests/e2e/smoke.spec.ts proves it is in force in each browser.
const launch = { proxy: { server: NOWHERE, bypass: 'localhost,127.0.0.1' } };

// The Chromium the tests run in is the one Playwright finds for its own version, and a machine
// may keep another build in that place. A cloud session does: on 14 December 2026 it ran
// Chromium 158 where CI downloads Chromium 153 for the same Playwright. E2E_CHROMIUM names the
// browser to run instead, for a run that has to be in the build CI uses:
//   E2E_CHROMIUM=/path/to/chrome-headless-shell npm run e2e
// The first test of tests/e2e/smoke.spec.ts writes down which browser a run was in.
const chromium = {
  ...devices['Desktop Chrome'],
  ...(process.env.E2E_CHROMIUM
    ? { launchOptions: { ...launch, executablePath: process.env.E2E_CHROMIUM } }
    : {}),
};

export default defineConfig({
  testDir: 'tests/e2e',
  outputDir: 'test-results',
  // A test that passes on a second try is a test that fails sometimes. Show it.
  retries: 0,
  forbidOnly: !!process.env.CI,
  // The largest fixture is 74 MB of JSON in every worker that serves it.
  workers: process.env.CI ? 2 : 3,
  timeout: 120_000,
  expect: { timeout: 20_000 },
  reporter: process.env.CI ? [['list'], ['github'], ['html', { open: 'never' }]] : [['list']],
  use: {
    baseURL: ORIGIN,
    trace: 'off',
    launchOptions: launch,
  },
  webServer: [
    {
      command: `node tools/static-server.ts ${PORT}`,
      url: `${ORIGIN}/chess-insights/version.json`,
      reuseExistingServer: !process.env.CI,
      stdout: 'ignore',
      stderr: 'pipe',
    },
    {
      // The development server, as `npm run dev` starts it, on a port of its own.
      command: `npx vite --host 127.0.0.1 --port ${DEV_PORT} --strictPort`,
      url: DEV,
      // Whatever the shell says, this server answers from the fixtures.
      env: { LIVE_API: '' },
      reuseExistingServer: !process.env.CI,
      stdout: 'ignore',
      stderr: 'pipe',
    },
  ],
  projects: [
    {
      name: 'chromium',
      testIgnore: /(screenshots|speed)\.spec\.ts$/,
      use: chromium,
    },
    {
      // The speed tests time the page's thread, on a processor slowed four times among them, so
      // they run on their own once the other tests have finished: run beside them, they timed
      // the machine as much as the page (a test that runs Stockfish takes a processor whole).
      name: 'speed',
      testMatch: /speed\.spec\.ts$/,
      dependencies: ['chromium'],
      use: chromium,
    },
    {
      // Writes the pictures in tests/screenshots/ that the pull request shows. It runs
      // Stockfish itself eighteen times, so it waits for the comparisons and the speed tests to
      // finish: the comparison that puts the old page's Stockfish beside the new page's needs the
      // processor to itself, and so do the speed tests.
      name: 'screenshots',
      testMatch: /screenshots\.spec\.ts$/,
      dependencies: ['speed'],
      use: chromium,
    },
    ...(everyBrowser
      ? [
          { name: 'firefox', testMatch: /smoke\.spec\.ts$/, use: { ...devices['Desktop Firefox'] } },
          { name: 'webkit', testMatch: /smoke\.spec\.ts$/, use: { ...devices['Desktop Safari'] } },
        ]
      : []),
  ],
});
