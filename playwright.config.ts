import { defineConfig, devices } from '@playwright/test';
import { DEV, DEV_PORT, NOWHERE, ORIGIN, PORT } from './tests/e2e/support/address.ts';

// End-to-end tests: the build in dist/, in a real browser, beside the page as it was before
// step 2. Build first (`npm run e2e` does). Nothing here talks to chess.com: every request
// for it is answered on this machine from the fixtures (tests/e2e/support/site.ts).

// Chromium is what a development machine has. CI installs Firefox and WebKit as well and
// runs the smoke tests in them. E2E_ALL_BROWSERS=1 does the same on a machine that has them.
const everyBrowser = !!process.env.CI || !!process.env.E2E_ALL_BROWSERS;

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
    launchOptions: { proxy: { server: NOWHERE, bypass: 'localhost,127.0.0.1' } },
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
      testIgnore: /screenshots\.spec\.ts$/,
      use: { ...devices['Desktop Chrome'] },
    },
    {
      // Writes the pictures in tests/screenshots/ that the pull request shows. It runs
      // Stockfish itself eighteen times, so it waits for the comparisons to finish: the one
      // that puts the old page's Stockfish beside the new page's needs the processor to itself.
      name: 'screenshots',
      testMatch: /screenshots\.spec\.ts$/,
      dependencies: ['chromium'],
      use: { ...devices['Desktop Chrome'] },
    },
    ...(everyBrowser
      ? [
          { name: 'firefox', testMatch: /smoke\.spec\.ts$/, use: { ...devices['Desktop Firefox'] } },
          { name: 'webkit', testMatch: /smoke\.spec\.ts$/, use: { ...devices['Desktop Safari'] } },
        ]
      : []),
  ],
});
