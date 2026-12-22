// What `npm run build` wrote into dist/: the files GitHub Pages will serve.
// These tests read the build. They fail with a plain message when there is none.

import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';
import { gzipSync } from 'node:zlib';
import { JSDOM } from 'jsdom';
import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { PAYMENTS } from '../../src/config/payments.ts';
import { fillPage } from '../../tools/page.ts';
import { sha256 } from '../support/legacy.ts';

const ROOT = fileURLToPath(new URL('../../', import.meta.url));
const DIST = ROOT + 'dist/';
if (!existsSync(DIST + 'index.html'))
  throw new Error('There is no build to test. Run `npm run build` first.');

const read = (path: string): string => readFileSync(DIST + path, 'utf8');
const source = (path: string): string => readFileSync(ROOT + path, 'utf8');
const gzip = (path: string): number => gzipSync(readFileSync(DIST + path), { level: 9 }).length;
const files = readdirSync(DIST, { recursive: true, withFileTypes: true })
  .filter((e) => e.isFile())
  .map((e) => relative(DIST, join(e.parentPath, e.name)).split(sep).join('/'))
  .sort();
/** The one built file whose name starts and ends like this, hash aside. */
const asset = (stem: string, ext: string): string => {
  const found = files.filter((f) => new RegExp(`^assets/${stem}-[A-Za-z0-9_-]{8}\\.${ext}$`).test(f));
  if (found.length !== 1) throw new Error(`Expected one assets/${stem}-*.${ext}, found ${found.length}.`);
  return found[0];
};
const MAIN = asset('index', 'js');
const LOADER = asset('loader\\.worker', 'js');
const SAMPLE = asset('sample\\.worker', 'js');
const STYLES = asset('index', 'css');
/** The career section's script and stylesheet, fetched when the first report is drawn. */
const CAREER = asset('career', 'js');
/** The career section's worker, which it starts: it works out the records and writes the section. */
const CAREER_WORKER = asset('career\\.worker', 'js');
const SCRIPTS = [MAIN, LOADER, SAMPLE, CAREER, CAREER_WORKER];
const html = read('index.html');
const doc = new JSDOM(html).window.document;
const boot = doc.querySelector('body script:not([src])')?.textContent ?? '';

describe('the files', () => {
  it('are the page, its styles, five scripts, the fonts, the engine, the licences and a version stamp', () => {
    expect(files.filter((f) => !f.endsWith('.woff2'))).toEqual(
      [
        MAIN,
        STYLES,
        LOADER,
        SAMPLE,
        CAREER,
        CAREER_WORKER,
        'engine/Copying.txt',
        'engine/README.md',
        'engine/stockfish-18-lite-single.js',
        'engine/stockfish-18-lite-single.wasm',
        'index.html',
        'licenses/Inter-OFL.txt',
        'licenses/SpaceGrotesk-OFL.txt',
        'version.json',
      ].sort(),
    );
    expect(files.filter((f) => f.endsWith('.woff2'))).toHaveLength(10);
  });

  it('include the engine as the old site served it, byte for byte, with its licence', () => {
    // The hashes of the two files at commit 086c8f4.
    expect(sha256(readFileSync(DIST + 'engine/stockfish-18-lite-single.js'))).toBe(
      '5243fd9b276cab7dfe3ad1d43ab9ead73568fac76468c614242977a210c4a391',
    );
    expect(sha256(readFileSync(DIST + 'engine/stockfish-18-lite-single.wasm'))).toBe(
      'a8fbc05ec6920b56d7485826dcb02c5ffd2826bcbf751cf973046f237a9096f1',
    );
    expect(read('engine/Copying.txt')).toContain('GNU GENERAL PUBLIC LICENSE');
    expect(read('engine/README.md')).toContain('https://github.com/nmrugg/stockfish.js');
  });

  it('include the fonts unchanged', () => {
    for (const f of files.filter((x) => x.endsWith('.woff2'))) {
      const name = f.replace(/^assets\/(.+)-[A-Za-z0-9_-]{8}\.woff2$/, '$1.woff2');
      expect(sha256(readFileSync(DIST + f)), f).toBe(sha256(readFileSync(`${ROOT}src/fonts/${name}`)));
    }
  });

  it('say which commit they were built from', () => {
    const version = JSON.parse(read('version.json')) as { commit: string };
    expect(Object.keys(version)).toEqual(['commit']);
    expect(version.commit).toMatch(/^[0-9a-f]{40}$/);
  });

  it('have no source map and nothing left over from development', () => {
    expect(files.filter((f) => f.endsWith('.map'))).toEqual([]);
    for (const f of [...SCRIPTS, 'index.html']) {
      // __vitePreload is not development code: see the test of how the page fetches the career section.
      const text = f === MAIN ? read(f).replace(/__vitePreload/g, '') : read(f);
      expect(text, f).not.toMatch(
        /sourceMappingURL|mock-api|mock-lichess|mock-polar|localhost:8000|import\.meta\.env|__vite/,
      );
    }
  });
});

describe('the page', () => {
  it('is the page in the repository with its blanks filled in', () => {
    const body = (text: string): string => {
      const d = new JSDOM(text).window.document;
      for (const s of d.querySelectorAll('script')) s.remove();
      return d.body.innerHTML.trim();
    };
    expect(body(html)).toBe(body(fillPage(source('index.html'), '')));
    expect(html).not.toMatch(/%[A-Z_]+%/);
  });

  it('loads one stylesheet and one script, both its own, by addresses that work wherever the site lives', () => {
    const loaded = [
      ...doc.querySelectorAll('link[rel="stylesheet"], script[src], link[rel="modulepreload"]'),
    ].map((el) => `${el.tagName.toLowerCase()} ${el.getAttribute('href') ?? el.getAttribute('src') ?? ''}`);
    expect(loaded.sort()).toEqual([`link ./${STYLES}`, `script ./${MAIN}`]);
    expect(doc.querySelector('script[src]')!.getAttribute('type')).toBe('module');
    // Nothing else that a browser would fetch, apart from the icon, which is written into the page.
    const others = [...doc.querySelectorAll('[src], link[href]')]
      .map((el) => el.getAttribute('href') ?? el.getAttribute('src') ?? '')
      .filter((a) => !a.startsWith('./assets/'));
    expect(others).toHaveLength(1);
    expect(others[0]).toMatch(/^data:image\/svg\+xml,/);
  });

  it('tells the browser to send no referrer, before it asks for anything', () => {
    const said = [...doc.querySelectorAll('meta[name="referrer"]')];
    expect(said.map((m) => [m.parentElement!.tagName, m.getAttribute('content')])).toEqual([
      ['HEAD', 'no-referrer'],
    ]);
    const tags = [...doc.head.children];
    const asks = tags.findIndex((el) => el.matches('link[href]:not([href^="data:"]), script[src]'));
    expect(asks).toBeGreaterThan(-1);
    expect(tags.indexOf(said[0])).toBeLessThan(asks);
  });

  it('carries the few lines that paint a link in its loading state before the script arrives', () => {
    expect(doc.querySelectorAll('script:not([src])')).toHaveLength(1);
    // A few lines: what they paint, and what they hold of the page until the script takes it
    // (the form, the recent names and "Cancel"). They were under 3,000 characters when they
    // held the form alone, and under 3,500 with the recent names and "Cancel". Step 3 has them
    // read a career of several accounts on two sites and files, and the recent list of careers.
    expect(boot.length).toBeGreaterThan(500);
    expect(boot.length).toBeLessThan(6000);
    expect(boot).toContain('Looking up');
    expect(boot).toContain('Building the sample report');
    expect(boot).toContain('ci-careers');
    expect(boot).toContain('ci-users');
    // What they say when the script never comes, and when a lookup is stopped before it comes.
    expect(boot).toContain("This page didn't finish loading.");
    expect(boot).toContain('Stopped.');
    // It reads the address and the list of names, and asks nobody for anything.
    expect(boot).not.toMatch(/fetch|XMLHttpRequest|import|Worker|indexedDB|setItem/);
  });
});

/**
 * A stylesheet as written, less each comment that begins a line and ends one, so that none is
 * inside a string or an address: what the build takes out (`stylesheetWithoutComments` in
 * vite.config.ts). A comment with anything else on its line is shipped, which the tests below
 * refuse: give it a line of its own. The stylesheet is read here a line at a time, and not as the
 * build reads it.
 */
function lessComments(written: string): { kept: string; comments: number } {
  const lines = written.split(/(?<=\n)/);
  const kept: string[] = [];
  let comments = 0;
  for (let i = 0; i < lines.length; i++) {
    let end = i;
    while (lines[i].startsWith('/*') && end < lines.length && !lines[end].includes('*/')) end++;
    if (lines[i].startsWith('/*') && end < lines.length && lines[end].endsWith('*/\n')) {
      const first = lines.slice(i, end + 1).join('');
      if (first.indexOf('*/') === first.length - 3) {
        comments++;
        i = end;
        continue;
      }
    }
    kept.push(lines[i]);
  }
  return { kept: kept.join(''), comments };
}

describe('the stylesheet', () => {
  it('is the fonts and then the stylesheet as written, less its comments, with only the font addresses changed', () => {
    const built = read(STYLES).replace(
      /url\(\.\/([a-z-]+)-[A-Za-z0-9_-]{8}\.woff2\)/g,
      'url(./fonts/$1.woff2)',
    );
    const { kept, comments } = lessComments(
      source('src/fonts.css') + source('src/styles.css').replace('@import "./fonts.css";\n', ''),
    );
    expect(comments).toBeGreaterThan(30);
    expect(built).toBe(kept);
    expect(built).not.toContain('/*');
  });

  it('of the career section is in its script as written, less its comments', () => {
    // The section's script brings its stylesheet as text (`career.css?inline`), which the build
    // takes the comments out of in the same way (`inlineStylesheetWithoutComments`).
    const { kept, comments } = lessComments(source('src/ui/career/career.css'));
    expect(comments).toBeGreaterThan(10);
    // It holds nothing a template literal would have to write differently.
    expect(kept).not.toMatch(/[\\`]|\$\{/);
    expect(read(CAREER)).toContain(`\`${kept}\``);
    expect(read(CAREER)).not.toContain('/*');
  });

  it('names fonts that are in the build', () => {
    const named = [...read(STYLES).matchAll(/url\(\.\/([^)]+)\)/g)].map((m) => `assets/${m[1]}`);
    expect(named).toHaveLength(27);
    for (const f of named) expect(files, f).toContain(f);
  });
});

describe('what the scripts can reach', () => {
  const calls = (path: string, what: RegExp): number => (read(path).match(what) ?? []).length;
  /** A call to the browser's own fetch, not to a function of that name on something else. */
  const FETCH = /(?<![.\w$])fetch\(/g;

  it('only the worker that loads real accounts can use the network, and it asks in one place', () => {
    expect(calls(MAIN, FETCH)).toBe(0);
    expect(calls(SAMPLE, FETCH)).toBe(0);
    expect(calls(CAREER, FETCH)).toBe(0);
    expect(calls(CAREER_WORKER, FETCH)).toBe(0);
    expect(calls(LOADER, FETCH)).toBe(1);
    expect(boot.match(FETCH)).toBeNull();
    for (const f of SCRIPTS)
      expect(read(f), f).not.toMatch(
        /XMLHttpRequest|WebSocket|sendBeacon|EventSource|importScripts|\.src\s*=/,
      );
  });

  it('only that worker touches the cache, and only the page touches the list of names', () => {
    expect(calls(LOADER, /indexedDB/g)).toBeGreaterThan(0);
    expect(calls(MAIN, /indexedDB/g)).toBe(0);
    expect(calls(SAMPLE, /indexedDB|localStorage/g)).toBe(0);
    expect(calls(LOADER, /localStorage/g)).toBe(0);
    // The career section keeps nothing: an unlocked preview lasts until the page is reloaded. A
    // build that sells the pass keeps its key in localStorage (the next test).
    for (const f of [CAREER, CAREER_WORKER])
      expect(calls(f, /indexedDB|localStorage|sessionStorage|document\.cookie/g), f).toBe(0);
  });

  it('while payments are off, none of them holds the code that sells the pass', () => {
    // A build sells only once src/config/payments.ts names a payment service, and until then it
    // leaves the selling code out (VITE_SELLS in vite.config.ts): nothing that asks Polar about a
    // key, keeps one, or names the stand-in for Polar. Turning payments on changes this test, and
    // the two above, on purpose: the section then asks Polar and keeps a key in localStorage.
    expect(PAYMENTS.provider).toBe('none');
    for (const f of [...SCRIPTS, STYLES, 'index.html']) {
      expect(read(f), f).not.toMatch(/polar|license-keys/i);
      expect(read(f), f).not.toMatch(/ci-pass|SYNTHETIC-PASS|cr-buy"[^>]*href/);
      // Nor the offer's terms of sale, which only a build that sells shows (src/ui/career/offer.ts).
      expect(read(f), f).not.toMatch(/Terms of sale|refund|opened another report/i);
    }
    // The copy of a report to keep is for everyone, payments on or off.
    expect(read(CAREER)).toContain('Download this report');
  });

  it('the page starts workers and the engine from files of the site only', () => {
    const started = [...read(MAIN).matchAll(/new Worker\(/g)];
    expect(started).toHaveLength(3);
    expect(read(MAIN)).toContain(LOADER.replace('assets/', ''));
    expect(read(MAIN)).toContain(SAMPLE.replace('assets/', ''));
    expect(read(MAIN)).toContain('engine/stockfish-18-lite-single.js');
    expect(read(MAIN)).not.toMatch(/createObjectURL|Blob\(/);
    // The career section starts one worker, its own, from its file on the site, and that worker
    // starts nothing.
    expect([...read(CAREER).matchAll(/new Worker\(/g)]).toHaveLength(1);
    expect(read(CAREER)).toContain(CAREER_WORKER.replace('assets/', ''));
    expect(read(CAREER_WORKER)).not.toMatch(/new Worker\(|createObjectURL|Blob\(/);
    // The section makes one address of its own: the copy of the report a visitor downloads, an
    // HTML file handed to a link that downloads it (`saveFile` in src/ui/career/keep.ts).
    const blobs = [...read(CAREER).matchAll(/createObjectURL\(/g)];
    expect(blobs).toHaveLength(1);
    const made = read(CAREER).slice(blobs[0].index, blobs[0].index + 240);
    expect(made).toContain('Blob([html],{type:`text/html;charset=utf-8`})');
    expect(made).toMatch(/\.download=name\b/);
  });

  it('the page fetches one more script of its own, the career section, and nothing ahead of it', () => {
    // Vite wraps every import() in a helper that can fetch a stylesheet or a shared script
    // first. The section brings its stylesheet inside its script, and shares only the page's own
    // script, which is already there, so the helper is given nothing to fetch first.
    const imports = [...read(MAIN).matchAll(/import\(/g)];
    expect(imports).toHaveLength(1);
    expect(read(MAIN)).toContain(
      `__vitePreload(()=>import(\`./${CAREER.replace('assets/', '')}\`),[],import.meta.url)`,
    );
    // Given nothing to fetch, the helper only imports, so the build gives it one line that
    // does only that (vite.config.ts). Vite's own helper is about 1 KB compressed.
    expect(read(MAIN).match(/__vitePreload=/g)).toEqual(['__vitePreload=']);
    expect(read(MAIN)).toContain('__vitePreload=load=>load()');
    expect(read(MAIN)).not.toMatch(/modulepreload|relList|preloadError|csp-nonce/);
    // The section's script asks for the page's script and for nothing else.
    const asks = [...read(CAREER).matchAll(/(?:\bfrom|\bimport)\s*\(?\s*["'`]([^"'`]+)["'`]/g)].map(
      (m) => m[1],
    );
    expect(asks).toEqual([`./${MAIN.replace('assets/', '')}`]);
    expect(read(CAREER)).not.toMatch(/\bimport\(/);
  });

  it('the addresses written in them are chess.com and Lichess, and example addresses inside the sample', () => {
    const hosts = (path: string): string[] =>
      [...new Set([...read(path).matchAll(/https?:\\?\/\\?\/([A-Za-z0-9.-]+)/g)].map((m) => m[1]))].sort();
    // The page links a game to chess.com, and sends a visitor who signs in with Lichess there.
    expect(hosts(MAIN)).toEqual(['lichess.org', 'www']);
    expect(read(MAIN)).toContain(String.raw`https:\/\/www\.chess\.com\/`);
    expect(read(MAIN)).toContain('https://lichess.org`');
    // The worker asks the two sites' APIs. "www" and "lichess" begin the two patterns it holds a
    // profile's address to before it links it, and "images" the one it holds a player's picture to
    // before it shows it: chess.com's image host.
    expect(hosts(LOADER)).toEqual(['api.chess.com', 'images', 'lichess', 'lichess.org', 'www']);
    expect(read(LOADER)).toContain(String.raw`/^https:\/\/lichess\.org\//`);
    expect(read(LOADER)).toContain(String.raw`/^https:\/\/images\.chesscomfiles\.com\//`);
    // The sample has the same code, and writes addresses into its made-up archive. It has no way
    // to ask for them.
    expect(hosts(SAMPLE)).toEqual([
      'api.chess.com',
      'images',
      'images.chesscomfiles.com',
      'lichess',
      'lichess.org',
      'localhost',
      'www',
      'www.chess.com',
    ]);
    expect(hosts(STYLES)).toEqual([]);
    // The career section writes no address of its own. Its worker links a game only when the
    // game's address is on chess.com or Lichess.
    expect(hosts(CAREER)).toEqual([]);
    expect(hosts(CAREER_WORKER)).toEqual([]);
    expect(read(CAREER_WORKER)).toContain(String.raw`/^https:\/\/(?:www\.chess\.com|lichess\.org)\//`);
  });
});

describe('the browsers the scripts run in', () => {
  // The old page ran wherever ResizeObserver and AbortController exist: Chrome 66, Firefox 69,
  // Safari 13.1.
  // The compiler holds the source to the ES2018 library (tsconfig.app.json). These tests
  // hold the built scripts to ES2018 syntax, and to regular expressions those browsers read.
  // One thing newer is allowed: import() in a module, which fetches the career section. Those
  // browsers run it (Chrome 63, Firefox 67, Safari 11.1). A worker could not before Firefox 114
  // and Safari 15, and the workers are classic scripts, so it stays refused in those.
  const K = ts.SyntaxKind;
  const tooNew = (path: string, code: string, module: boolean): string[] => {
    const found: string[] = [];
    const file = ts.createSourceFile(path, code, ts.ScriptTarget.Latest, true, ts.ScriptKind.JS);
    const at = (n: ts.Node): string =>
      code.slice(n.getStart(file), n.getStart(file) + 60).replace(/\s+/g, ' ');
    const visit = (n: ts.Node): void => {
      if (n.kind === K.QuestionDotToken) found.push(`optional chaining: ${at(n.parent)}`);
      else if (
        n.kind === K.QuestionQuestionToken ||
        n.kind === K.QuestionQuestionEqualsToken ||
        n.kind === K.BarBarEqualsToken ||
        n.kind === K.AmpersandAmpersandEqualsToken
      )
        found.push(`a newer operator: ${at(n.parent)}`);
      else if (n.kind === K.BigIntLiteral) found.push(`a BigInt: ${at(n)}`);
      else if (n.kind === K.PrivateIdentifier) found.push(`a private name: ${at(n)}`);
      else if (n.kind === K.ClassStaticBlockDeclaration || n.kind === K.PropertyDeclaration)
        found.push(`a class field: ${at(n)}`);
      else if (ts.isCatchClause(n) && !n.variableDeclaration) found.push(`a catch with no name: ${at(n)}`);
      else if (ts.isNumericLiteral(n) && n.getText(file).includes('_'))
        found.push(`a number with separators: ${at(n)}`);
      else if (ts.isCallExpression(n) && n.expression.kind === K.ImportKeyword && !module)
        found.push(`import() in a classic script: ${at(n)}`);
      else if (ts.isMetaProperty(n) && !module) found.push(`import.meta in a classic script: ${at(n)}`);
      else if (ts.isAwaitExpression(n)) {
        let p: ts.Node | undefined = n.parent;
        while (p && !ts.isFunctionLike(p)) p = p.parent;
        if (!p) found.push(`await outside a function: ${at(n)}`);
      } else if (n.kind === K.RegularExpressionLiteral) {
        const text = n.getText(file);
        const flags = text.slice(text.lastIndexOf('/') + 1);
        // Look-behind needs Safari 16.4. Named groups, \p{} and the s flag need Firefox 78.
        if (/\(\?<[=!]/.test(text)) found.push(`look-behind: ${text}`);
        if (/\(\?<[A-Za-z]/.test(text)) found.push(`a named group: ${text}`);
        if (/\\[pP]\{/.test(text)) found.push(`a Unicode property: ${text}`);
        if (/[sdv]/.test(flags)) found.push(`a newer flag: ${text}`);
      }
      ts.forEachChild(n, visit);
    };
    visit(file);
    const errors = (file as unknown as { parseDiagnostics: ts.Diagnostic[] }).parseDiagnostics;
    if (errors.length)
      found.push(`it does not parse: ${ts.flattenDiagnosticMessageText(errors[0].messageText, ' ')}`);
    return found;
  };

  it('finds what it is looking for', () => {
    const sample = `class A { #x = 1; static { } y = 2 }
      const a = b?.c ?? d; a ||= 1; a &&= 2; a ??= 3; const big = 10n; const n = 1_000;
      try { f() } catch { }
      const r = [/(?<=a)b/, /(?<name>a)/, /\\p{L}/u, /a/s];
      import('x'); import.meta.url; await g();`;
    const found = tooNew('sample.js', sample, false);
    for (const what of [
      'optional chaining',
      'a newer operator',
      'a BigInt',
      'a private name',
      'a class field',
      'a catch with no name',
      'a number with separators',
      'import() in a classic script',
      'import.meta in a classic script',
      'await outside a function',
      'look-behind',
      'a named group',
      'a Unicode property',
      'a newer flag',
    ])
      expect(
        found.some((f) => f.startsWith(what)),
        what,
      ).toBe(true);
    expect(
      tooNew(
        'fine.js',
        'const {a, ...rest} = {...x}; async function f() { for await (const y of z) y; }',
        false,
      ),
    ).toEqual([]);
    expect(tooNew('module.js', "import.meta.url; import('./x.js');", true)).toEqual([]);
  });

  it.each([
    [MAIN, true],
    [LOADER, false],
    [SAMPLE, false],
    [CAREER, true],
    [CAREER_WORKER, false],
  ])('%s uses nothing newer than ES2018, apart from import() in a module', (path, module) => {
    expect(tooNew(path, read(path), module)).toEqual([]);
  });

  it('the lines written into the page use nothing newer either', () => {
    expect(tooNew('boot.js', boot, false)).toEqual([]);
  });

  it('the workers are classic scripts, because module workers need Safari 15 and Firefox 114', () => {
    for (const f of [LOADER, SAMPLE, CAREER_WORKER]) {
      expect(read(f).trimStart().startsWith('(function(){'), f).toBe(true);
      expect(read(f), f).not.toMatch(/^\s*(import|export)\s/m);
    }
    for (const f of [MAIN, CAREER]) expect(read(f), f).not.toMatch(/type:\s*["'`]module["'`]/);
  });

  it('they call no browser function newer than those browsers', () => {
    // The compiler cannot hold the source to an old DOM, so these are looked for by name.
    // Step 3 reads streams, files and hashes: the ways of doing that which those browsers lack
    // are here too (a stream read by `for await` is not found by name: see lines() in lichess.ts).
    const newer =
      /\b(structuredClone|queueMicrotask|requestIdleCallback|replaceChildren|AbortSignal\.(timeout|any)|globalThis|BroadcastChannel|navigator\.locks|scheduler\.|TextDecoderStream|TextEncoderStream|CompressionStream|DecompressionStream|randomUUID|toggleAttribute|indexedDB\.databases|requestSubmit|showOpenFilePicker)\b/;
    for (const f of SCRIPTS) expect(newer.exec(read(f))?.[0] ?? null, f).toBeNull();
    expect(newer.exec(boot)).toBeNull();
  });
});

describe('the weight of a first visit', () => {
  // The old page was one file of 26,036 bytes compressed. Until step 3 the page, its styles,
  // its script and the loading worker came to under 32 KB. Step 3 moved the analysis into the
  // worker, so that the page is never held up while a report is worked out, and gave the
  // worker the rules of chess (a game's moves and final position are read from its PGN), the
  // store, Lichess and PGN files. So the weight is held in two parts: what draws the page, and
  // the worker the page starts at once and needs for the first report. The new look of
  // 21 December 2026 (the logo and the icon, the theme in light and dark, the motion, and the
  // picture in the hero, about 1 KB of the script on its own) took what draws the page from
  // 25,825 bytes to 27,912, and a first visit from 64,776 to 66,863.
  const parts = (): Record<string, number> => ({
    page: gzip('index.html'),
    styles: gzip(STYLES),
    script: gzip(MAIN),
  });

  it('what draws the page, its styles and its script, is under 29 KB compressed, where the old page was 26 KB', () => {
    const total = Object.values(parts()).reduce((a, b) => a + b, 0);
    expect(total, JSON.stringify(parts())).toBeLessThan(29_000);
    expect(total).toBeGreaterThan(15_000);
  });

  it('with the worker that loads games and writes the report, it is under 68 KB compressed', () => {
    const all = { ...parts(), worker: gzip(LOADER) };
    const total = Object.values(all).reduce((a, b) => a + b, 0);
    expect(total, JSON.stringify(all)).toBeLessThan(68_000);
    expect(total).toBeGreaterThan(40_000);
    // The page starts that worker as it opens, so that it is there when a name is submitted.
    expect(read(MAIN)).toContain('loader.worker');
  });

  it('the sample report costs one more file, fetched only when it is asked for: under 250 KB compressed', () => {
    expect(gzip(SAMPLE)).toBeLessThan(250_000);
    // The page does not fetch it up front.
    expect(html).not.toContain(SAMPLE);
  });

  // The new charts of 21 December 2026 (the river of games by time class, every rating, and the
  // clock of when a player plays) are written by the section's worker, which took it from 11,451
  // bytes to 16,855, past the 12.5 KB it had been held to. The page's side of them, the notes
  // that answer the pointer and the keyboard and the charts' styles, took the script from 14,844
  // to 18,272.
  it('the career section costs two more files, fetched when the first report is drawn: under 20 KB and 17.5 KB compressed', () => {
    expect(gzip(CAREER)).toBeLessThan(20_000);
    expect(gzip(CAREER_WORKER)).toBeLessThan(17_500);
    // The page fetches neither up front, and the section's script fetches its worker.
    expect(html).not.toContain(CAREER.replace('assets/', ''));
    expect(html).not.toContain(CAREER_WORKER.replace('assets/', ''));
    expect(read(MAIN)).not.toContain(CAREER_WORKER.replace('assets/', ''));
  });

  it('the two fonts a visitor reading English needs are 71 KB, as they were from Google', () => {
    const latin = files.filter((f) => /assets\/(inter|space-grotesk)-latin-[A-Za-z0-9_-]{8}\.woff2/.test(f));
    expect(latin).toHaveLength(2);
    const bytes = latin.reduce((a, f) => a + readFileSync(DIST + f).length, 0);
    expect(bytes).toBe(48368 + 22288);
  });
});
