import { defineConfig } from 'vitest/config';

// Unit and characterisation tests run in Node. Anything that needs a browser is a Playwright test.
export default defineConfig({
  test: {
    include: ['tests/unit/**/*.test.ts', 'tests/characterisation/**/*.test.ts'],
    environment: 'node',
    testTimeout: 60_000,
  },
});
