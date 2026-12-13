import { defineConfig } from 'vitest/config';

// Tests of what `npm run build` wrote into dist/. Run them after a build: `npm run test:build`.
export default defineConfig({
  test: {
    include: ['tests/build/**/*.test.ts'],
    environment: 'node',
  },
});
