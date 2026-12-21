import js from '@eslint/js';
import { defineConfig, globalIgnores } from 'eslint/config';
import globals from 'globals';
import tseslint from 'typescript-eslint';

export default defineConfig(
  globalIgnores([
    'dist/',
    'node_modules/',
    'test-results/',
    'test-results-live/',
    'test-results-cloudflare/',
    'playwright-report/',
    // The frozen page and the engine build: not ours to lint.
    'tests/legacy/',
    'public/',
    // Generated data.
    'src/fixtures/pool.data.ts',
    // Scratch work, never committed.
    '.scratch/',
    // What `wrangler dev` keeps while it serves the build.
    '.wrangler/',
  ]),
  js.configs.recommended,
  tseslint.configs.recommendedTypeChecked,
  tseslint.configs.stylisticTypeChecked,
  {
    languageOptions: {
      parserOptions: {
        projectService: { allowDefaultProject: ['eslint.config.js'] },
        tsconfigRootDir: import.meta.dirname,
      },
    },
    rules: {
      '@typescript-eslint/consistent-type-imports': 'error',
      '@typescript-eslint/no-unused-vars': ['error', { argsIgnorePattern: '^_', varsIgnorePattern: '^_' }],
      eqeqeq: ['error', 'always', { null: 'ignore' }],
      // The analysis is a port of code that uses ||, and || and ?? differ on 0, '' and NaN.
      // Which one a line uses is a decision about behaviour, so the linter does not choose.
      '@typescript-eslint/prefer-nullish-coalescing': 'off',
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
    // Ported line for line from the page as it was (tests/legacy/index.html), and compared with
    // it by the characterisation tests. Rules that only ask for an expression to be written
    // another way are off here: on values the types do not describe, such as a field missing
    // from an archive, /^x/.test(s) and s.startsWith('x') do not behave the same.
    files: ['src/core/**/*.ts', 'src/ui/**/*.ts'],
    rules: {
      '@typescript-eslint/prefer-optional-chain': 'off',
      '@typescript-eslint/prefer-string-starts-ends-with': 'off',
      '@typescript-eslint/prefer-includes': 'off',
      '@typescript-eslint/prefer-regexp-exec': 'off',
    },
  },
  {
    files: ['tests/**/*.ts', 'tools/**/*.ts', '*.config.ts', '*.config.js'],
    languageOptions: { globals: { ...globals.node } },
  },
  {
    // In a browser test a picture is taken inside capture(), which takes it again, once, if the
    // browser answers that it had none to give (tests/e2e/support/retake.ts). What the rule can
    // see is where `.screenshot(` is written: it does not follow a function to where it is
    // called, so a taking that is written elsewhere and handed to capture() needs a comment
    // that says so. Playwright's own comparisons take their pictures out of capture()'s reach,
    // and keep reference pictures in the repository, which tests/README.md rules out.
    files: ['tests/e2e/**/*.ts'],
    rules: {
      'no-restricted-syntax': [
        'error',
        {
          selector:
            'CallExpression[callee.property.name="screenshot"]:not(CallExpression[callee.name="capture"] *)',
          message:
            'Take the picture inside capture(page, () => ...), so that it is taken again if the browser had none to give.',
        },
        {
          selector: 'CallExpression[callee.property.name=/^(toHaveScreenshot|toMatchSnapshot)$/]',
          message:
            'Compare pictures with expectSamePicture, taken inside capture(page, () => ...). No reference pictures are kept in the repository.',
        },
      ],
    },
  },
);
