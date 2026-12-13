// The server the end-to-end tests run against. It serves two things from one origin:
//
//   /chess-insights/   the build in dist/, under the path GitHub Pages serves it at
//   /before/           the page as it was before step 2 (tests/legacy/index.html), with
//                      the engine beside it, as the old site had it
//
// One origin, so that the two pages share a browser's storage, as two releases of the site
// do. Nothing here is used by the site itself.
//
//   node tools/static-server.ts [port]

import { createReadStream, existsSync, statSync } from 'node:fs';
import { createServer } from 'node:http';
import { extname, join, normalize, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = fileURLToPath(new URL('../', import.meta.url));
const PORT = Number(process.argv[2] ?? process.env.PORT ?? 4173);

/** Where each address prefix is read from. The first that matches wins. */
const MOUNTS: [string, string][] = [
  ['/chess-insights/', join(ROOT, 'dist')],
  ['/before/engine/', join(ROOT, 'public', 'engine')],
  ['/before/', join(ROOT, 'tests', 'legacy')],
];

const TYPES: Record<string, string> = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.wasm': 'application/wasm',
  '.woff2': 'font/woff2',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/markdown; charset=utf-8',
  '.png': 'image/png',
  '.svg': 'image/svg+xml',
};

/** The file an address names, or null when it names none. */
function resolve(pathname: string): string | null {
  for (const [prefix, dir] of MOUNTS) {
    if (!pathname.startsWith(prefix)) continue;
    const rest = decodeURIComponent(pathname.slice(prefix.length)) || 'index.html';
    const file = normalize(join(dir, rest.endsWith('/') ? rest + 'index.html' : rest));
    // Never outside the folder the prefix stands for.
    if (file !== dir && !file.startsWith(dir + sep)) return null;
    return existsSync(file) && statSync(file).isFile() ? file : null;
  }
  return null;
}

if (!existsSync(join(ROOT, 'dist', 'index.html'))) {
  console.error('There is no build in dist/. Run `npm run build` first.');
  process.exit(1);
}

const server = createServer((req, res) => {
  const { pathname } = new URL(req.url ?? '/', 'http://localhost');
  // GitHub Pages sends a folder asked for without its slash to the folder.
  if (pathname === '/chess-insights' || pathname === '/before') {
    res.writeHead(301, { location: pathname + '/' }).end();
    return;
  }
  const file = req.method === 'GET' || req.method === 'HEAD' ? resolve(pathname) : null;
  if (!file) {
    res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' }).end('Not found\n');
    return;
  }
  res.writeHead(200, {
    'content-type': TYPES[extname(file)] ?? 'application/octet-stream',
    'content-length': statSync(file).size,
    // Every run reads the files afresh.
    'cache-control': 'no-store',
  });
  if (req.method === 'HEAD') res.end();
  else createReadStream(file).pipe(res);
});

server.listen(PORT, '127.0.0.1', () => {
  console.info(`Serving the build at http://localhost:${PORT}/chess-insights/ and the old page at /before/`);
});
