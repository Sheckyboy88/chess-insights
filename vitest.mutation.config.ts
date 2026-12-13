import { writeFileSync } from 'node:fs';
import { defineConfig, mergeConfig } from 'vitest/config';
import type { Mutant } from './tools/mutation-audit.ts';
import base from './vitest.config.ts';

// The tests, with one deliberate mistake swapped into one source file as it is loaded.
// tools/mutation-audit.ts runs this once per mistake and says what it is in MUTANT.
// With no MUTANT the code runs as it is.

const mutant = process.env.MUTANT ? (JSON.parse(process.env.MUTANT) as Mutant) : null;

export default mergeConfig(
  base,
  defineConfig({
    // Vitest keeps transformed modules on disk and reuses them between runs. Here every run
    // must transform the source again, or the mutant would never be swapped in.
    test: { fsModuleCache: false },
    plugins: [
      {
        name: 'chess-insights:mutant',
        enforce: 'pre',
        transform(code, id) {
          const path = id.split('?')[0].replace(/\\/g, '/');
          if (!mutant || !path.endsWith('/' + mutant.file)) return null;
          if (code.slice(mutant.start, mutant.end) !== mutant.from)
            throw new Error(`The mutant does not fit ${mutant.file}: the file has changed.`);
          // Say that the file was loaded: a mutant in a file no test loads cannot be caught.
          if (process.env.MUTANT_MARKER) writeFileSync(process.env.MUTANT_MARKER, mutant.file);
          return { code: code.slice(0, mutant.start) + mutant.to + code.slice(mutant.end), map: null };
        },
      },
    ],
  }),
);
