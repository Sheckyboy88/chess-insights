// The parts of a browser that jsdom does not have, made for tests: a network that answers
// from the mock API after a set delay, an engine that speaks UCI and always says the same
// thing about the same position, a profile that keeps storage between visits, and the few
// measurements a page asks the browser for. Everything runs on the test's own clock.

import { IDBFactory as FDBFactory, IDBKeyRange as FDBKeyRange } from 'fake-indexeddb';
import type { DOMWindow } from 'jsdom';
import type { Answer, FetchInit } from '../../src/data/client.ts';
import type { MockApi, MockResponse } from '../../src/fixtures/mock-api.ts';
import { hashSeed } from '../../src/fixtures/prng.ts';
import { answerOf } from '../../src/fixtures/sample.ts';
import type { VirtualClock } from './clock.ts';

// ---------- what a browser keeps between visits ----------

export interface Trouble {
  /** blocked: touching localStorage throws, as it does where storage is refused. full: reading works and writing throws. */
  localStorage?: 'blocked' | 'full';
  /** No IndexedDB, IndexedDB that throws when opened, or a database that fails to open. */
  indexedDB?: 'missing' | 'throws' | 'fails';
}

export interface Profile {
  idb: IDBFactory;
  /** localStorage, as the last visit left it. */
  storage: Map<string, string>;
  trouble: Trouble;
  /**
   * Called once, the next time a page opens its database, from inside that call. Reading the
   * cache takes no time on a test's clock, and this is how a test does something while a page
   * is in the middle of it.
   */
  onOpen?: () => void;
}

export const newProfile = (storage: Record<string, string> = {}, trouble: Trouble = {}): Profile => ({
  idb: new FDBFactory(),
  storage: new Map(Object.entries(storage)),
  trouble,
});

/** The two IndexedDB globals as this browser has them. Throws where a real browser's would. */
export function idbGlobals(p: Profile): { indexedDB: IDBFactory; IDBKeyRange: typeof IDBKeyRange } {
  if (p.trouble.indexedDB === 'missing') throw new ReferenceError('indexedDB is not defined');
  if (p.trouble.indexedDB === 'throws')
    return {
      indexedDB: {
        open: () => {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      } as unknown as IDBFactory,
      IDBKeyRange: FDBKeyRange,
    };
  if (p.trouble.indexedDB === 'fails')
    return {
      indexedDB: {
        open: () => {
          const rq: { onerror?: (e: { preventDefault(): void }) => void } = {};
          // The page sets its handlers right after open() returns. Fail once it has, with the
          // error event a browser sends, which a handler may cancel.
          queueMicrotask(() => rq.onerror?.({ preventDefault: () => undefined }));
          return rq;
        },
      } as unknown as IDBFactory,
      IDBKeyRange: FDBKeyRange,
    };
  return {
    // The pages use `open` and nothing else of it.
    indexedDB: {
      open: (name: string, version?: number) => {
        const rq = p.idb.open(name, version);
        const then = p.onOpen;
        p.onOpen = undefined;
        then?.();
        return rq;
      },
    } as unknown as IDBFactory,
    IDBKeyRange: FDBKeyRange,
  };
}

// The database the page from before step 3 cached its months in. The page as it is keeps its own,
// "chess-insights-2" (src/data/store.ts), and never opens this one.
const DB = 'chess-insights';
const STORE = 'months';
const done = <T>(rq: IDBRequest<T>): Promise<T> =>
  new Promise((res, rej) => {
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error ?? new Error('The database request failed.'));
  });

/** Every month the page from before step 3 cached in a profile: key and value, in key order. Empty when it has stored nothing. */
export async function dumpCache(p: Profile): Promise<[string, unknown][]> {
  const all = await p.idb.databases();
  if (!all.some((d) => d.name === DB)) return [];
  const db = await done(p.idb.open(DB));
  try {
    if (!db.objectStoreNames.contains(STORE)) return [];
    const st = db.transaction(STORE).objectStore(STORE);
    const [keys, values] = await Promise.all([
      done(st.getAllKeys()),
      done(st.getAll() as IDBRequest<unknown[]>),
    ]);
    return keys.map((k, i) => [typeof k === 'string' ? k : JSON.stringify(k), values[i]]);
  } finally {
    db.close();
  }
}

/**
 * Put months into the cache of the page from before step 3, in a profile, before a visit, as an
 * earlier visit or another version of the site might have left them. `version` is the
 * database's version, which that page expects to be 1. `store` is the name of the store the
 * months go in, which it expects to be "months".
 */
export async function seedCache(
  p: Profile,
  entries: readonly (readonly [string, unknown])[],
  { version = 1, store = STORE }: { version?: number; store?: string } = {},
): Promise<void> {
  const rq = p.idb.open(DB, version);
  rq.onupgradeneeded = () => rq.result.createObjectStore(store);
  const db = await done(rq);
  const tx = db.transaction(store, 'readwrite');
  const finished = new Promise<void>((res, rej) => {
    tx.oncomplete = () => res();
    tx.onerror = () => rej(tx.error ?? new Error('The cache could not be seeded.'));
  });
  for (const [k, v] of entries) tx.objectStore(store).put(v, k);
  await finished;
  db.close();
}

// ---------- the network ----------

export interface NetOptions {
  mock: MockApi;
  /** Milliseconds before an answer arrives. The default is 20 to 80, fixed by the address and the attempt. */
  latency?: (url: string, attempt: number) => number;
  /** Answer in place of the mock. `attempt` counts requests for the same address, from 1. */
  respond?: (path: string, attempt: number) => MockResponse | 'network' | undefined;
}

/** As much of a fetch Response as the page from before step 2 reads. */
export interface OldResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** What the site's own server answers, when it is asked whether the connection works. */
const OWN_ANSWER: MockResponse = { status: 200, headers: {}, body: '' };

/**
 * The network one page sees. The page from before step 2 calls `fetch`; the page as it is
 * calls `clientFetch`, through its own client (src/data/client.ts). Both are answered by the
 * same logic: the mock, the visit's own answers in its place, the same delays, and a request
 * that is stopped is stopped at once.
 */
export class Network {
  /** Every request, with the moment it was made. */
  readonly log: { at: number; url: string }[] = [];
  /** How many requests have been made and neither answered nor stopped. */
  inFlight = 0;
  private attempts = new Map<string, number>();
  private clock: VirtualClock;
  private o: NetOptions;
  private api: string;
  private own: string | undefined;

  /**
   * `own` is the site's own address. A request there is answered with an empty page, unless the
   * visit's `respond` says otherwise for its path: a visit that answers every path with a dropped
   * connection has no connection at all, to the site's own server included.
   */
  constructor(clock: VirtualClock, o: NetOptions, api: string, own?: string) {
    this.clock = clock;
    this.o = o;
    this.api = api;
    this.own = own;
  }

  /** One request. Any address outside the API and the site's own fails, as a blocked request would. */
  private request<T>(
    url: string,
    signal: AbortSignal | null | undefined,
    read: (r: MockResponse) => T,
  ): Promise<T> {
    this.log.push({ at: this.clock.time, url });
    const attempt = (this.attempts.get(url) ?? 0) + 1;
    this.attempts.set(url, attempt);
    return new Promise((res, rej) => {
      const aborted = (): DOMException => new DOMException('The operation was aborted.', 'AbortError');
      if (signal?.aborted) {
        rej(aborted());
        return;
      }
      this.inFlight++;
      let answer: MockResponse | 'network' = 'network';
      if (url.startsWith(this.api + '/')) {
        const path = new URL(url).pathname;
        answer = this.o.respond?.(path, attempt) ?? this.o.mock(path);
      } else if (this.own && url.startsWith(this.own))
        answer = this.o.respond?.(new URL(url).pathname, attempt) ?? OWN_ANSWER;
      const ms = this.o.latency?.(url, attempt) ?? 20 + (hashSeed(`${url}#${attempt}`) % 61);
      const onAbort = (): void => {
        this.clock.clearTimeout(timer);
        this.inFlight--;
        rej(aborted());
      };
      const timer = this.clock.setTimeout(() => {
        signal?.removeEventListener('abort', onAbort);
        this.inFlight--;
        if (answer === 'network') rej(new TypeError('Failed to fetch'));
        else res(read(answer));
      }, ms);
      signal?.addEventListener('abort', onAbort, { once: true });
    });
  }

  /** A stand-in for fetch, for the page from before step 2. */
  fetch = (input: unknown, init?: { signal?: AbortSignal | null }): Promise<OldResponse> =>
    this.request(String(input), init?.signal, ({ status, body }) => ({
      ok: status >= 200 && status < 300,
      status,
      json: () => new Promise((r) => r(JSON.parse(body) as unknown)),
    }));

  /** The same, as the client of the page as it is asks for it. */
  clientFetch = (url: string, init: FetchInit): Promise<Answer> => this.request(url, init.signal, answerOf);

  /**
   * Ask an address and say whether anything answered, whatever the status: how the worker of the
   * page as it is asks the site's own server whether the connection works (src/worker/loader.worker.ts).
   */
  reaches = (url: string): Promise<boolean> => this.request(url, undefined, () => true).catch(() => false);
}

// ---------- the engine ----------

/**
 * ok: every worker answers. silent: none ever does. error: each fails as it starts.
 * throws: a worker cannot even be made. first-fails: the first worker fails and later ones answer.
 * crashes: each starts, and fails when it is asked to search a position.
 */
export type EngineMode = 'ok' | 'silent' | 'error' | 'throws' | 'first-fails' | 'crashes';

export interface FakeWorker {
  onmessage: ((e: { data: unknown }) => void) | null;
  onerror: ((e: { preventDefault?: () => void }) => void) | null;
  postMessage(line: string): void;
  terminate(): void;
}

/**
 * What the fake engine says about a position: a fixed, made-up score from the side to move's
 * view. Most games swing wildly, so they are full of "blunders". One game in five is calm and
 * has none. Now and then the score is a mate.
 */
export function fakeScore(position: string): string {
  const moves = position.includes(' moves ') ? position.split(' moves ')[1].split(' ') : [];
  const calm = hashSeed('game:' + moves.slice(0, 6).join(' ')) % 5 === 0;
  const h = hashSeed(position);
  if (calm) return `cp ${15 + (h % 20)}`;
  if (h % 23 === 0) return `mate ${(h % 2 ? 1 : -1) * (1 + (h % 7))}`;
  return `cp ${(h % 1201) - 600}`;
}

export class EngineRoom {
  /** The address every worker was started from. */
  readonly started: string[] = [];
  /** Every line sent to any worker. */
  readonly heard: string[] = [];
  /** How many answers the engine still has to give, to a worker alive or not: it is working while this is more than 0. */
  owed = 0;
  stopped = 0;
  private clock: VirtualClock;
  /** How the next worker started behaves. A test may change it between two starts. */
  mode: EngineMode;

  constructor(clock: VirtualClock, mode: EngineMode) {
    this.clock = clock;
    this.mode = mode;
  }

  make = (address: unknown): FakeWorker => {
    if (this.mode === 'throws') throw new DOMException('The operation is insecure.', 'SecurityError');
    const mode = this.mode === 'first-fails' ? (this.started.length ? 'ok' : 'error') : this.mode;
    this.started.push(String(address));
    const { heard } = this;
    let position = 'position startpos';
    let alive = true;
    const later = (fn: () => void, ms: number): void => {
      this.owed++;
      this.clock.setTimeout(() => {
        this.owed--;
        fn();
      }, ms);
    };
    const say = (lines: string[], ms: number): void => {
      later(() => {
        if (alive) for (const l of lines) worker.onmessage?.({ data: l });
      }, ms);
    };
    const worker: FakeWorker = {
      onmessage: null,
      onerror: null,
      postMessage: (line) => {
        heard.push(line);
        if (mode === 'silent') return;
        if (mode === 'error') {
          if (line === 'uci')
            later(() => {
              if (alive) worker.onerror?.({ preventDefault: () => undefined });
            }, 10);
          return;
        }
        if (line === 'uci')
          say(['Stockfish 18 lite (fake)', 'id name Fake', 'option name Hash', 'uciok'], 30);
        else if (line === 'isready') say(['readyok'], 5);
        else if (line.startsWith('position')) position = line;
        else if (line.startsWith('go') && mode === 'crashes')
          later(() => {
            if (alive) worker.onerror?.({ preventDefault: () => undefined });
          }, 3);
        else if (line.startsWith('go')) {
          const score = fakeScore(position);
          say(
            [
              'info string a line with no score in it',
              `info depth 1 seldepth 1 multipv 1 score cp ${hashSeed('first:' + position) % 90} nodes 20 pv e2e4`,
              'info depth 6 currmove e2e4 currmovenumber 1',
              `info depth 12 seldepth 17 multipv 1 score ${score} nodes 9000 nps 900000 pv e2e4 e7e5`,
              'bestmove e2e4 ponder e7e5',
            ],
            3,
          );
        }
      },
      terminate: () => {
        alive = false;
        this.stopped++;
      },
    };
    return worker;
  };
}

// ---------- what a page asks the browser to measure, and what it writes ----------

export interface Screen {
  /** Width of the page body, in CSS pixels. */
  body: number;
  /** Width of the rating chart's box. 0 is what a browser reports before layout. */
  chart: number;
}

export interface Write {
  at: number;
  /** The element written to, by id. "svg" for the rating chart. */
  where: string;
  html: string;
}

const WATCHED = new Set(['status', 'who', 'filters', 'body', 'recent', 'eng']);

/**
 * Record every write to the parts of the page that change, and answer the two measurements
 * the page takes. Works the same on the old page's window and the new one's.
 */
export function instrument(window: DOMWindow, clock: VirtualClock, screen: Screen, writes: Write[]): void {
  const proto = window.Element.prototype;
  const inner = Object.getOwnPropertyDescriptor(proto, 'innerHTML')!;
  Object.defineProperty(proto, 'innerHTML', {
    configurable: true,
    enumerable: inner.enumerable,
    get(this: Element): string {
      return inner.get!.call(this) as string;
    },
    set(this: Element, v: unknown) {
      const where = WATCHED.has(this.id) ? this.id : this.tagName.toLowerCase() === 'svg' ? 'svg' : '';
      if (where) writes.push({ at: clock.time, where, html: String(v) });
      inner.set!.call(this, v);
    },
  });
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get(this: HTMLElement) {
      return this === this.ownerDocument.body ? screen.body : this.id === 'rchart' ? screen.chart : 0;
    },
  });
  proto.getBoundingClientRect = function (this: Element) {
    const chart = this.tagName.toLowerCase() === 'svg';
    const width = chart ? screen.chart || 600 : 0;
    const height = chart ? Number(this.getAttribute('height')) || 0 : 0;
    const left = chart ? 24 : 0;
    const top = chart ? 300 : 0;
    const rect = { x: left, y: top, left, top, width, height, right: left + width, bottom: top + height };
    return { ...rect, toJSON: () => rect };
  };
}

/** Give a window the profile's localStorage, or a localStorage that cannot be touched. */
export function openStorage(window: DOMWindow, p: Profile): void {
  if (p.trouble.localStorage === 'blocked') {
    Object.defineProperty(window, 'localStorage', {
      configurable: true,
      get() {
        throw new window.DOMException('The operation is insecure.', 'SecurityError');
      },
    });
    return;
  }
  for (const [k, v] of p.storage) window.localStorage.setItem(k, v);
  if (p.trouble.localStorage === 'full')
    window.Storage.prototype.setItem = () => {
      throw new window.DOMException('The quota has been exceeded.', 'QuotaExceededError');
    };
}

/** Write a window's localStorage back to the profile, as closing the tab would leave it. */
export function closeStorage(window: DOMWindow, p: Profile): void {
  if (p.trouble.localStorage === 'blocked') return;
  p.storage.clear();
  for (let i = 0; i < window.localStorage.length; i++) {
    const k = window.localStorage.key(i)!;
    p.storage.set(k, window.localStorage.getItem(k)!);
  }
}

export type ClipboardMode = 'ok' | 'refuses' | 'missing';

/** navigator.clipboard as the visit has it. What the page copies is added to `copied`. */
export function openClipboard(window: DOMWindow, mode: ClipboardMode, copied: string[]): void {
  if (mode === 'missing') return;
  Object.defineProperty(window.navigator, 'clipboard', {
    configurable: true,
    value: {
      writeText: (text: unknown) => {
        copied.push(String(text));
        return mode === 'ok'
          ? Promise.resolve()
          : Promise.reject(new DOMException('Write permission denied.', 'NotAllowedError'));
      },
    },
  });
}
