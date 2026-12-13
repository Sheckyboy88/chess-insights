import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    'dist/',
    'node_modules/',
    'test-results/',
    'playwright-report/',
    // Today's page, frozen, and the engine build: not ours to lint.
    'index.html',
    'engine/',
    // Generated data.
    'src/fixtures/pool.data.ts',
  ]),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: { projectService: true, tsconfigRootDir: import.meta.dirname },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always'],
      'no-console': ['error', { allow: ['info', 'warn', 'error'] }],
    },
  },
  {
    // Browser code: no Node globals, and no clock or randomness in the analysis or the fixtures.
    files: ['src/**/*.ts'],
    languageOptions: { globals: { ...globals.browser, ...globals.worker } },
  },
  {
    files: ['src/core/**/*.ts', 'src/fixtures/**/*.ts'],
    rules: {
      'no-restricted-globals': [
        'error',
        { name: 'document', message: 'The analysis and the fixtures must not touch the DOM.' },
        { name: 'window', message: 'The analysis and the fixtures must not touch the DOM.' },
        { name: 'fetch', message: 'The analysis and the fixtures must not use the network.' },
        { name: 'localStorage', message: 'The analysis and the fixtures must not use storage.' },
        { name: 'indexedDB', message: 'The analysis and the fixtures must not use storage.' },
      ],
      'no-restricted-properties': [
        'error',
        { object: 'Math', property: 'random', message: 'Use the seeded generator, so results repeat.' },
        { object: 'Date', property: 'now', message: 'Take the time as an argument, so results repeat.' },
      ],
    },
  },
  {
    files: ['tests/**/*.ts', 'tools/**/*.ts', '*.config.ts', '*.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
);
