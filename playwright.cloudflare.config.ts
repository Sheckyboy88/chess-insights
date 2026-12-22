import { createHash } from 'node:crypto';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { defineConfig } from '@playwright/test';
import live from './playwright.live.config.ts';

// The check of the live site (tests/live/live.spec.ts), run on this machine against the build
// in dist/ as Cloudflare serves it: by wrangler's own server, which runs Cloudflare's rules for
// static files with the settings in wrangler.jsonc, at the root of an address. GitHub Pages
// serves the same build under /chess-insights/, where every other browser test opens it.
//
//   npm run build && npm run test:cloudflare
//
// It expects the commit in dist/version.json and every file in dist/, byte for byte. CI names
// them itself (EXPECT_COMMIT and EXPECT_FILES), from the build it tested.
//
// Nothing here sends anyone anything. The server runs on this machine, and the settings below stop
// wrangler sending its usage and its errors, fetching the data Cloudflare would attach to a
// request (a placeholder stands in), and printing its banner, which asks npm for wrangler's newest
// version. Behind a proxy that wrote down every request, a run asked nothing of anyone, where
// wrangler without these settings asked four hosts (tests/README.md names them).

const PORT = 8788;
const DIST = join(import.meta.dirname, 'dist');

if (!existsSync(join(DIST, 'index.html')))
  throw new Error('There is no build in dist/. Run `npm run build` first.');

/** Every file in the build, as `sha256sum` lists it, which is how CI hands the build on. */
function listBuild(dir = DIST): string[] {
  return readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return listBuild(path);
    const hash = createHash('sha256').update(readFileSync(path)).digest('hex');
    return [`${hash}  ./${relative(DIST, path).split(sep).join('/')}`];
  });
}

// The spec reads these as it loads, in the processes Playwright starts after reading this file.
process.env.LIVE_URL = `http://127.0.0.1:${PORT}/`;
process.env.EXPECT_COMMIT ||= (
  JSON.parse(readFileSync(join(DIST, 'version.json'), 'utf8')) as { commit: string }
).commit;
process.env.EXPECT_FILES ||= listBuild().sort().join('\n');

export default defineConfig({
  ...live,
  outputDir: 'test-results-cloudflare',
  // A server on this machine has no network to drop a request, so a test that fails has failed.
  retries: 0,
  webServer: {
    command: `npx wrangler dev --ip 127.0.0.1 --port ${PORT} --log-level warn --show-interactive-dev-session=false`,
    url: `http://127.0.0.1:${PORT}/version.json`,
    reuseExistingServer: false,
    timeout: 60_000,
    env: {
      WRANGLER_SEND_METRICS: 'false',
      WRANGLER_SEND_ERROR_REPORTS: 'false',
      CLOUDFLARE_CF_FETCH_ENABLED: 'false',
      WRANGLER_HIDE_BANNER: 'true',
    },
    stdout: 'ignore',
    stderr: 'pipe',
  },
});
