// Start-up: connect the page to its workers and hand over to the app.

import { ENGINE_FILE, createEngine, type EngineWorker } from './engine/engine.ts';
import type { FromWorker, ToWorker } from './data/protocol.ts';
import { startApp, type Connect } from './ui/app.ts';

const connect =
  (make: () => Worker): Connect =>
  (listen) => {
    const w = make();
    w.onmessage = (e: MessageEvent<FromWorker>) => listen(e.data);
    return (m: ToWorker) => w.postMessage(m);
  };

// The development server serves a worker as the modules it is written in, and only a module
// worker can import those. The build bundles each worker into one classic script, which every
// browser the site supports can run, and drops the development branch below.
const loaderWorker = (): Worker =>
  import.meta.env.DEV
    ? new Worker(new URL('./worker/loader.worker.ts', import.meta.url), { type: 'module' })
    : new Worker(new URL('./worker/loader.worker.ts', import.meta.url));
const sampleWorker = (): Worker =>
  import.meta.env.DEV
    ? new Worker(new URL('./worker/sample.worker.ts', import.meta.url), { type: 'module' })
    : new Worker(new URL('./worker/sample.worker.ts', import.meta.url));

startApp({
  doc: document,
  location,
  history,
  storage: () => localStorage,
  clipboard: () => navigator.clipboard,
  now: () => Date.now(),
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  onResize: (fn) => new ResizeObserver(fn).observe(document.body),
  log: (line) => console.info(line),
  // Started with the page, not on the first lookup: a tab left open across a release
  // would otherwise ask for a worker file that is no longer there.
  loader: connect(loaderWorker),
  sampleLoader: connect(sampleWorker),
  engine: createEngine({
    make: () => new Worker(new URL(ENGINE_FILE, location.href)) as unknown as EngineWorker,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as number),
  }),
});
