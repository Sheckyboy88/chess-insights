import { defineConfig } from 'vitest/config';

// Unit and characterisation tests run in Node. Anything that needs a browser is a Playwright test.
export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/characterisation/**/*.test.ts'],
    environment: 'node',
    // Some tests build a 20,000-game career or replay the whole pool of games.
    testTimeout: 120_000,
    hookTimeout: 120_000,
  },
});
