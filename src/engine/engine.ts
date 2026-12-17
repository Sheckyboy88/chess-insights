// Stockfish in a Web Worker, spoken to in UCI.
// The engine files sit beside the page in engine/. Nothing is fetched from anywhere else.

import { infoScore, whiteView } from '../core/engine-math.ts';

/** The part of a Worker the engine uses. */
export interface EngineWorker {
  postMessage(line: string): void;
  terminate(): void;
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: { preventDefault?: () => void }) => void) | null;
}

export interface EngineDeps {
  /** Start the engine's worker. */
  make: () => EngineWorker;
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

/** The engine file, relative to the page. */
export const ENGINE_FILE = 'engine/stockfish-18-lite-single.js';

/**
 * How long the engine may take to load: 7 MB on a slow connection takes a while.
 * The page used to give its own copy 45 seconds and then a copy on a CDN 90 more.
 * The CDN is gone, and the site's own copy now gets the whole 135 seconds.
 */
export const ENGINE_LOAD_MS = 135000;

/** Said when the engine's worker fails after it has loaded, to what it was asked and will not answer. */
export const ENGINE_CRASHED = 'The engine crashed in this browser.';

export interface Engine {
  /** True once the engine has loaded. */
  readonly loaded: boolean;
  /** Load the engine if it is not loaded yet. A failed load can be tried again. */
  load(): Promise<void>;
  newGame(): void;
  /** Evaluate the position after these moves: White-view centipawns, within 10,000 either way. */
  evalPos(uci: readonly string[], depth: number): Promise<number>;
}

export function createEngine(deps: EngineDeps): Engine {
  let w: EngineWorker | null = null;
  let ready: Promise<void> | null = null;
  let cb: ((line: string) => void) | null = null;
  /** Fails the position being evaluated, when the worker will not answer it. */
  let lost: ((e: Error) => void) | null = null;

  /**
   * The loaded engine's worker has failed. What it was asked fails, and the worker is stopped and
   * forgotten, so that the next load starts another.
   */
  const crashed = (worker: EngineWorker): void => {
    // A worker this engine has already given up on.
    if (w !== worker) return;
    w = null;
    ready = null;
    cb = null;
    try {
      worker.terminate();
    } catch {
      // It is already gone.
    }
    const fail = lost;
    lost = null;
    fail?.(new Error(ENGINE_CRASHED));
  };

  /** The loaded engine's worker, or the error that says it has gone. */
  const live = (): EngineWorker => {
    if (!w) throw new Error(ENGINE_CRASHED);
    return w;
  };

  const start = (ms: number): Promise<void> =>
    new Promise((res, rej) => {
      let worker: EngineWorker;
      try {
        worker = deps.make();
      } catch (e) {
        // Whatever the browser threw is what the page reports.
        // eslint-disable-next-line @typescript-eslint/prefer-promise-reject-errors
        rej(e);
        return;
      }
      const fail = (msg: string): void => {
        deps.clearTimeout(t);
        cb = null;
        try {
          worker.terminate();
        } catch {
          // It is already gone.
        }
        rej(new Error(msg));
      };
      const t = deps.setTimeout(() => fail('The engine took too long to load.'), ms);
      worker.onmessage = (e) => {
        if (cb) cb(String(e.data));
      };
      worker.onerror = (ev) => {
        if (ev?.preventDefault) ev.preventDefault();
        fail('The engine could not start in this browser.');
      };
      cb = (line) => {
        if (line === 'uciok') worker.postMessage('isready');
        else if (line === 'readyok') {
          deps.clearTimeout(t);
          cb = null;
          w = worker;
          // From here on an error of the worker is a crash: it will answer nothing more.
          worker.onerror = (ev) => {
            if (ev?.preventDefault) ev.preventDefault();
            crashed(worker);
          };
          res();
        }
      };
      worker.postMessage('uci');
    });

  return {
    get loaded() {
      return w !== null;
    },
    load() {
      if (ready) return ready;
      ready = start(ENGINE_LOAD_MS);
      ready.catch(() => {
        ready = null;
      });
      return ready;
    },
    newGame() {
      live().postMessage('ucinewgame');
    },
    evalPos(uci, depth) {
      return new Promise((res, rej) => {
        const worker = live();
        let score = 0;
        lost = rej;
        cb = (line) => {
          const s = infoScore(line);
          if (s !== undefined) score = s;
          else if (line.startsWith('bestmove')) {
            cb = null;
            lost = null;
            res(whiteView(score, uci.length));
          }
        };
        worker.postMessage(`position startpos${uci.length ? ' moves ' + uci.join(' ') : ''}`);
        worker.postMessage(`go depth ${depth} movetime 400`);
      });
    },
  };
}
