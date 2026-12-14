import { defineConfig, devices } from '@playwright/test';

// The check of the live site after a deploy. CI runs it from a GitHub runner, which can reach
// the site (a cloud session cannot). It opens the home page and the sample report and
// nothing else. The sample asks chess.com for nothing, so this check never sends chess.com a
// request from a cloud machine, and it refuses any request that is not for the site itself.
//
//   LIVE_URL=https://sheckyboy88.github.io/chess-insights/ npx playwright test --config playwright.live.config.ts
//
// See tests/live/live.spec.ts for what else it can be told.

export default defineConfig({
  testDir: 'tests/live',
  outputDir: 'test-results-live',
  // The site is on the other side of a network. One dropped connection is not a broken deploy.
  // The tests run in order as one group (tests/live/live.spec.ts), and a retry starts the
  // group again from its first test.
  retries: 2,
  workers: 1,
  // Longer than the longest wait in any one test. The workflow gives the whole check 24 minutes.
  timeout: 420_000,
  expect: { timeout: 30_000 },
  reporter: process.env.CI ? [['list'], ['github']] : [['list']],
  // A picture of the page as it was when a test failed goes into test-results-live/, which
  // the workflow keeps.
  use: { ...devices['Desktop Chrome'], trace: 'off', screenshot: 'only-on-failure' },
});
