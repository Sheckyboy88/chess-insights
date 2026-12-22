import { execSync } from 'node:child_process';
import { build, defineConfig, type Plugin } from 'vite';
import { PAYMENTS } from './src/config/payments.ts';
import type * as DevServer from './src/fixtures/dev-server.ts';
import type * as MockPolar from './src/fixtures/mock-polar.ts';
import { apiBase, lichessBase, MOCK_API, MOCK_LICHESS, MOCK_POLAR } from './tools/dev-api.ts';
import { fillPage } from './tools/page.ts';

/**
 * Fills in the page: the name (held in src/config/site.ts and nowhere else), the logo and the
 * icon (src/ui/logo.ts), and the few lines of script that run before the first paint
 * (src/boot.ts, built here from the same modules the app uses, so the two cannot drift apart).
 */
function page(): Plugin {
  let boot: Promise<string> | undefined;
  const buildBoot = async (): Promise<string> => {
    const out = await build({
      configFile: false,
      logLevel: 'warn',
      publicDir: false,
      build: {
        write: false,
        target: TARGET,
        modulePreload: false,
        rolldownOptions: { input: 'src/boot.ts', output: { format: 'iife', minify: MINIFY } },
      },
    });
    const first = Array.isArray(out) ? out[0] : out;
    if (!('output' in first)) throw new Error('The boot script did not build.');
    const code = first.output[0].code.trim();
    // It goes inside a <script> element, so it must not contain anything that would end one.
    if (/<\/script|<!--/i.test(code)) throw new Error('The boot script cannot be inlined safely.');
    return code;
  };
  return {
    name: 'chess-insights:page',
    transformIndexHtml: {
      order: 'pre',
      async handler(html) {
        return fillPage(html, await (boot ??= buildBoot()));
      },
    },
  };
}

/**
 * Ships the stylesheet without its comments, and with nothing else changed: it is not minified
 * (`cssMinify` below says why). What draws the page is held under 29 KB compressed
 * (tests/build/dist.test.ts), and the comments were about 200 bytes of it. A comment is taken out
 * only where it begins a line and its line ends with it, so nothing inside a string or an address
 * can be, and its body holds no end of a comment, so a comment with a rule after it on its line is
 * left whole, rule and all. A test of the build checks that no comment is left, and that the rest
 * is the stylesheet as written.
 */
function stylesheetWithoutComments(): Plugin {
  return {
    name: 'chess-insights:stylesheet-comments',
    apply: 'build',
    enforce: 'post',
    generateBundle(_, bundle) {
      for (const file of Object.values(bundle))
        if (file.type === 'asset' && file.fileName.endsWith('.css'))
          file.source = withoutComments(
            typeof file.source === 'string' ? file.source : new TextDecoder().decode(file.source),
          );
    },
  };
}

/** A stylesheet less every comment that begins a line and ends it: see `stylesheetWithoutComments`. */
const withoutComments = (css: string): string => css.replace(/^\/\*(?:[^*]|\*(?!\/))*\*\/\n/gm, '');

/**
 * The career section's stylesheet, which its script brings as text (`career.css?inline`), less its
 * comments in the same way, before Vite makes it a string of the script. They were about 840 bytes
 * of the script compressed. A test of the build checks the string as it checks the stylesheet.
 */
function inlineStylesheetWithoutComments(): Plugin {
  return {
    name: 'chess-insights:inline-stylesheet-comments',
    apply: 'build',
    enforce: 'pre',
    transform(code, id) {
      return id.endsWith('.css?inline') ? { code: withoutComments(code), map: null } : null;
    },
  };
}

/**
 * Writes version.json beside the page: which commit this build is. The live checks after a deploy
 * wait for it. GitHub Actions and Cloudflare's builds each say which commit they build, and git
 * says it anywhere else.
 */
function versionStamp(): Plugin {
  return {
    name: 'chess-insights:version',
    apply: 'build',
    generateBundle() {
      let commit = process.env.GITHUB_SHA || process.env.WORKERS_CI_COMMIT_SHA || '';
      if (!commit) {
        try {
          commit = execSync('git rev-parse HEAD', { encoding: 'utf8' }).trim();
        } catch {
          commit = 'unknown';
        }
      }
      this.emitFile({ type: 'asset', fileName: 'version.json', source: JSON.stringify({ commit }) + '\n' });
    },
  };
}

/**
 * The development server answers for api.chess.com from the fixtures, at /mock-api.
 * chess.com refuses game archives to cloud machines, and this repository's rule is not to
 * work around that, so development never needs the real API.
 */
function mockApiServer(): Plugin {
  return {
    name: 'chess-insights:mock-api',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use('/mock-api', (req, res) => {
        void (async () => {
          const { devMockApi } = (await server.ssrLoadModule(
            '/src/fixtures/dev-server.ts',
          )) as typeof DevServer;
          const origin = `http://${req.headers.host ?? 'localhost'}`;
          const r = devMockApi(`${origin}${MOCK_API}`)(
            `/mock-api${req.url ?? '/'}`,
            req.headers['if-none-match'],
          );
          if (r === 'network') {
            // The mock says the connection drops. Drop it.
            req.socket.destroy();
            return;
          }
          res.statusCode = r.status;
          for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
          res.end(r.body);
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });
    },
  };
}

/**
 * The development server answers for lichess.org from the fixtures, at /mock-lichess: profiles,
 * the export of games as a stream, and the steps of signing in. A stream is sent at the pace Lichess
 * would send it, a game at a time, so that development shows what a visitor waits for. The
 * accounts are listed in src/fixtures/dev-server.ts.
 */
function mockLichessServer(): Plugin {
  return {
    name: 'chess-insights:mock-lichess',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(MOCK_LICHESS, (req, res) => {
        void (async () => {
          const { devMockLichess } = (await server.ssrLoadModule(
            '/src/fixtures/dev-server.ts',
          )) as typeof DevServer;
          const origin = `http://${req.headers.host ?? 'localhost'}`;
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const headers: Record<string, string> = {};
          for (const [k, v] of Object.entries(req.headers)) if (typeof v === 'string') headers[k] = v;
          const method = (req.method ?? 'GET') as 'GET' | 'POST' | 'DELETE';
          if (method !== 'GET' && method !== 'POST' && method !== 'DELETE') {
            // A preflight: Lichess answers it, and so does this, for any header the page sends.
            res.statusCode = 204;
            res.setHeader('access-control-allow-origin', '*');
            res.setHeader('access-control-allow-headers', 'authorization, content-type');
            res.setHeader('access-control-allow-methods', 'GET, POST, DELETE');
            res.end();
            return;
          }
          const r = devMockLichess(`${origin}${MOCK_LICHESS}`)({
            method,
            url: `${origin}${MOCK_LICHESS}${req.url ?? '/'}`,
            headers,
            body: Buffer.concat(chunks).toString('utf8'),
          });
          if (r === 'network') {
            req.socket.destroy();
            return;
          }
          res.statusCode = r.status;
          for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
          if (!r.gamesPerSecond) {
            if (r.cut) res.write(r.body, () => req.socket.destroy());
            else res.end(r.body);
            return;
          }
          // One game a line, at the pace Lichess sends them.
          const games = r.body.split(/(?<=\n)/);
          const every = 1000 / r.gamesPerSecond;
          for (const game of games) {
            if (res.destroyed) return;
            res.write(game);
            await new Promise((done) => setTimeout(done, every));
          }
          if (r.cut) req.socket.destroy();
          else res.end();
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });
    },
  };
}

/**
 * The development server answers for Polar's API from src/fixtures/mock-polar.ts, at /mock-polar:
 * activating and checking a pass key, and a page in place of Polar's checkout. A report opened
 * with `pass=polar` in development sells the pass through it.
 */
function mockPolarServer(): Plugin {
  return {
    name: 'chess-insights:mock-polar',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use(MOCK_POLAR, (req, res) => {
        void (async () => {
          const { mockPolar } = (await server.ssrLoadModule(
            '/src/fixtures/mock-polar.ts',
          )) as typeof MockPolar;
          const chunks: Buffer[] = [];
          for await (const c of req) chunks.push(c as Buffer);
          const r = mockPolar({
            method: req.method ?? 'GET',
            path: (req.url ?? '/').split('?')[0],
            body: Buffer.concat(chunks).toString('utf8'),
          });
          if (r === 'network') {
            req.socket.destroy();
            return;
          }
          res.statusCode = r.status;
          for (const [k, v] of Object.entries(r.headers)) res.setHeader(k, v);
          res.end(r.body);
        })().catch((e: unknown) => {
          res.statusCode = 500;
          res.end(String(e));
        });
      });
    },
  };
}

/**
 * Vite wraps every import() in a helper, `__vitePreload`, that first fetches the stylesheets and
 * shared scripts the imported file needs. The career section needs neither: it carries its
 * stylesheet inside its script and shares only the page's own script, which is already there.
 * Given nothing to fetch, the helper only imports, and its 3 KB (about 1 KB compressed) would be
 * part of every first visit. So the build gives it one line that only imports. Vite's own
 * helper is a module with this name, and a plugin that runs before Vite's may answer for it.
 * `tests/build/dist.test.ts` checks that the list of files to fetch first is still empty,
 * which is what makes one line enough, and that the line is what the page carries.
 */
function importWithoutHelper(): Plugin {
  const HELPER = '\0vite/preload-helper.js';
  return {
    name: 'chess-insights:import-without-helper',
    apply: 'build',
    enforce: 'pre',
    resolveId: (id) => (id === HELPER ? id : null),
    load: (id) => (id === HELPER ? 'export const __vitePreload = (load) => load();' : null),
  };
}

/**
 * The browsers the old page ran in. It needs ResizeObserver (Chrome 64, Firefox 69,
 * Safari 13.1), AbortController (Chrome 66) and object spread, which gives these versions.
 * Vite's default would raise that floor.
 */
const TARGET = ['es2018', 'chrome66', 'edge79', 'firefox69', 'safari13.1'];

/**
 * The scripts are made smaller but their names are kept. Where the page shows the browser's
 * own words for an error nobody expected (a worker that cannot start, say), they can name a
 * variable, and step 2 kept the old page's words that way. Keeping the names costs about 2 KB
 * compressed on a first visit, and makes a stack trace readable.
 */
const MINIFY = { compress: true, mangle: false };

export default defineConfig(({ command }) => ({
  // GitHub Pages serves the site under /chess-insights/ and Cloudflare at the root of its address.
  // Relative addresses make one build work in both places, and anywhere else.
  base: './',
  publicDir: 'public',
  plugins: [
    importWithoutHelper(),
    page(),
    stylesheetWithoutComments(),
    inlineStylesheetWithoutComments(),
    versionStamp(),
    mockApiServer(),
    mockLichessServer(),
    mockPolarServer(),
  ],
  define: {
    // `npm run dev` talks to the mock API. LIVE_API=1 points it at chess.com, for use on a personal machine only.
    'import.meta.env.VITE_API_BASE': JSON.stringify(apiBase(command, process.env.LIVE_API)),
    // And to the stand-in for Lichess, under the same rule.
    'import.meta.env.VITE_LICHESS_BASE': JSON.stringify(lichessBase(command, process.env.LIVE_API)),
    // Whether the build can sell the pass. While payments are off (src/config/payments.ts), a
    // release build holds none of the code that sells: it is cut out behind this. Development
    // keeps it, so that `pass=polar` can sell through the stand-in for Polar.
    'import.meta.env.VITE_SELLS': JSON.stringify(command === 'serve' || PAYMENTS.provider !== 'none'),
  },
  build: {
    outDir: 'dist',
    target: TARGET,
    // Vite's CSS minifier rewrites (max-width:820px) into range syntax, which Safari before 16.4
    // ignores. The stylesheet ships as written, less its comments (`stylesheetWithoutComments`),
    // and a test checks it against the page it came from.
    cssMinify: false,
    // Fonts stay files: inlined, the Latin fonts alone would add 90 KB to the stylesheet.
    assetsInlineLimit: 0,
    modulePreload: { polyfill: false },
    rolldownOptions: { output: { minify: MINIFY } },
  },
  // Classic workers: module workers would cut off Safari before 15 and Firefox before 114.
  worker: { format: 'iife' as const, rolldownOptions: { output: { minify: MINIFY } } },
  server: { port: 8000, strictPort: true },
  preview: { port: 8000, strictPort: true },
}));
