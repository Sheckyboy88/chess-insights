// Start-up: connect the page to its workers and hand over to the app.

import { ENGINE_FILE, createEngine, type EngineWorker } from './engine/engine.ts';
import { LICHESS } from './data/accounts.ts';
import { startApp } from './ui/app.ts';
import { drawHeroArt } from './ui/hero-art.ts';
import { onResize } from './ui/resize.ts';
import { connect, type WorkerLike } from './worker/connect.ts';

// The development server serves a worker as the modules it is written in, and only a module
// worker can import those. The build bundles each worker into one classic script, which every
// browser the site supports can run, and drops the development branch below.
const loaderWorker = (): WorkerLike =>
  import.meta.env.DEV
    ? (new Worker(new URL('./worker/loader.worker.ts', import.meta.url), { type: 'module' }) as WorkerLike)
    : (new Worker(new URL('./worker/loader.worker.ts', import.meta.url)) as WorkerLike);
const sampleWorker = (): WorkerLike =>
  import.meta.env.DEV
    ? (new Worker(new URL('./worker/sample.worker.ts', import.meta.url), { type: 'module' }) as WorkerLike)
    : (new Worker(new URL('./worker/sample.worker.ts', import.meta.url)) as WorkerLike);

startApp({
  doc: document,
  location,
  history,
  storage: () => localStorage,
  session: () => sessionStorage,
  clipboard: () => navigator.clipboard,
  crypto: () => crypto,
  navigate: (url) => location.assign(url),
  // Signing in with Lichess goes to Lichess itself, or in development to the stand-in.
  lichess: import.meta.env.VITE_LICHESS_BASE || LICHESS,
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  onResize: (fn) => onResize(window, fn),
  log: (line) => console.info(line),
  // Started with the page, not on the first lookup: a tab left open across a release
  // would otherwise ask for a worker file that is no longer there.
  loader: connect(loaderWorker),
  sampleLoader: connect(sampleWorker),
  // Fetched with the first report of the first lookup. It brings its own stylesheet.
  career: () => import('./ui/career/career.ts'),
  onHide: (fn) => window.addEventListener('pagehide', (e: PageTransitionEvent) => fn(e.persisted)),
  onStorage: (fn) => window.addEventListener('storage', (e: StorageEvent) => fn(e.key)),
  engine: createEngine({
    make: () => new Worker(new URL(ENGINE_FILE, location.href)) as unknown as EngineWorker,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as number),
  }),
});

// The picture in the hero, on the home page only: a lookup folds the hero away before this runs.
const art = document.getElementById('hero-art') as HTMLCanvasElement | null;
if (art && !document.getElementById('hero')?.classList.contains('compact')) drawHeroArt(art, window);
