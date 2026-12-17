import { execSync } from 'node:child_process';
import { build, defineConfig, type Plugin } from 'vite';
import type * as DevServer from './src/fixtures/dev-server.ts';
import { apiBase, MOCK_API } from './tools/dev-api.ts';
import { fillPage } from './tools/page.ts';

/**
 * Fills in the page: the name (held in src/config/site.ts and nowhere else), the hero board,
 * and the few lines of script that run before the first paint (src/boot.ts, built here
 * from the same modules the app uses, so the two cannot drift apart).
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

/** Writes version.json beside the page: which commit this build is. The live check after a deploy waits for it. */
function versionStamp(): Plugin {
  return {
    name: 'chess-insights:version',
    apply: 'build',
    generateBundle() {
      let commit = process.env.GITHUB_SHA ?? '';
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
 * The scripts are made smaller but their names are kept. Where the old page showed the
 * browser's own error text (a list of archives that is not a list, say), that text names a
 * variable, and the same text is still shown. Renaming would change it. Keeping the names
 * costs about 2 KB compressed on a first visit, and makes a stack trace readable.
 */
const MINIFY = { compress: true, mangle: false };

export default defineConfig(({ command }) => ({
  // The site lives under /chess-insights/ on GitHub Pages, and may move: relative addresses work anywhere.
  base: './',
  publicDir: 'public',
  plugins: [importWithoutHelper(), page(), versionStamp(), mockApiServer()],
  define: {
    // `npm run dev` talks to the mock API. LIVE_API=1 points it at chess.com, for use on a personal machine only.
    'import.meta.env.VITE_API_BASE': JSON.stringify(apiBase(command, process.env.LIVE_API)),
  },
  build: {
    outDir: 'dist',
    target: TARGET,
    // Vite's CSS minifier rewrites (max-width:820px) into range syntax, which Safari before 16.4
    // ignores. The stylesheet ships as written, and a test checks it against the page it came from.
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
