// The two sites a source of games asks, as a browser reaches them: the stand-ins for chess.com and
// Lichess (src/fixtures/mock-api.ts, src/fixtures/mock-lichess.ts) behind a fetch, answers that
// take a while on a clock the test owns, and the site's own polite client in front. Every request
// is written down: when it went, when all of its answer had arrived or been let go, and how it
// asked. Lichess's export arrives as a stream, in pieces, and a dropped connection cuts it off as a
// browser's would. Nothing here reaches a network.

import type { Profile } from '../../src/core/types.ts';
import {
  CHESS_COM_POLICY,
  createClient,
  leaseTurn,
  LICHESS_POLICY,
  makeSleep,
  type Answer,
  type Client,
  type ClientDeps,
  type Fetch,
  type FetchInit,
  type Turn,
  type Waiting,
} from '../../src/data/client.ts';
import type { Feed, SourceEnv } from '../../src/data/source.ts';
import { memoryStore, type MonthEntry, type Store } from '../../src/data/store.ts';
import type { MockResponse } from '../../src/fixtures/mock-api.ts';
import type { LichessReply, LichessRequest } from '../../src/fixtures/mock-lichess.ts';
import { FIXTURE_NOW } from '../../src/fixtures/standard.ts';
import { VirtualClock } from './clock.ts';

/** chess.com's public API, which the stand-in answers for. */
export const CHESS_COM = 'https://api.chess.com/pub';
/** Lichess, which the other stand-in answers for. */
export const LICHESS_SITE = 'https://lichess.org';

/** One request, as the stand-ins saw it. */
export interface Request {
  url: string;
  method: FetchInit['method'];
  cache: FetchInit['cache'];
  headers: Record<string, string>;
  /** When it was sent, on the test's clock. */
  at: number;
  /** When all of its answer had arrived, or the answer was let go. Unset while it is still open. */
  done?: number;
  /** The status it was answered with. 0: the connection dropped before an answer. */
  status?: number;
  /** For Lichess's export: how many games a second Lichess would send it at. */
  pace?: number;
}

export interface StandInOptions {
  /** The visitor's clock when the test begins, in ms. Noon on 13 December 2026 unless given. */
  now?: number;
  /** What answers for chess.com: a path such as "/pub/player/name" in, an answer out. */
  chessCom?: (path: string) => MockResponse | 'network';
  /** What answers for Lichess. */
  lichess?: (req: LichessRequest) => LichessReply | 'network';
  /** How long an answer takes to begin arriving, in ms. 100 unless given. */
  latency?: number;
  /** How a streamed body is cut into pieces: so many bytes, or one line a piece. The whole body at once unless given. */
  piece?: number | 'line';
  /** The time between two pieces of a stream, in ms. None unless given. */
  every?: number;
  /** Answers with no stream, as a browser without one gives them: only `text()`. */
  noStream?: boolean;
  /** What the client's probe of the page's own server says, after a request that had no answer. No probe unless given. */
  probe?: ClientDeps['probe'];
}

export interface StandIns {
  clock: VirtualClock;
  /** Every request, in the order it was sent. */
  requests: Request[];
  /** The most requests that were open at one moment: sent, and their answer not all arrived or let go. */
  most: number;
  /** Every wait the client asked for, in ms. */
  waits: number[];
  fetch: Fetch;
  sleep: ClientDeps['sleep'];
  /** The site's own client, with each site's policy, on this fetch and this clock. */
  client: Client;
  /** What a source is given: this client and clock, and a store (in memory unless one is given). */
  env(store?: Store): SourceEnv;
}

const stopped = (): DOMException => new DOMException('The operation was aborted.', 'AbortError');

/** A body in pieces: every `piece` bytes, or at the end of each line. */
function piecesOf(bytes: Uint8Array, piece: number | 'line'): Uint8Array[] {
  const out: Uint8Array[] = [];
  if (piece === 'line') {
    let from = 0;
    for (let i = 0; i < bytes.length; i++)
      if (bytes[i] === 10) {
        out.push(bytes.subarray(from, i + 1));
        from = i + 1;
      }
    if (from < bytes.length) out.push(bytes.subarray(from));
  } else for (let i = 0; i < bytes.length; i += piece) out.push(bytes.subarray(i, i + piece));
  return out;
}

export function standIns(o: StandInOptions = {}): StandIns {
  const clock = new VirtualClock(o.now ?? FIXTURE_NOW);
  const latency = o.latency ?? 100;
  const requests: Request[] = [];
  let open = 0;
  const waits: number[] = [];
  const timed = makeSleep({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });
  const sleep: ClientDeps['sleep'] = (ms, signal) => {
    waits.push(ms);
    return timed(ms, signal);
  };

  /** A streamed body, which ends as the answer did: whole, cut off, or stopped by the signal. */
  function stream(r: Request, text: string, cut: boolean, signal: AbortSignal): ReadableStream<Uint8Array> {
    const pieces = piecesOf(new TextEncoder().encode(text), o.piece ?? Infinity);
    let next = 0;
    let over = false;
    let control: ReadableStreamDefaultController<Uint8Array> | undefined;
    const end = (how: () => void): void => {
      if (over) return;
      over = true;
      signal.removeEventListener('abort', abort);
      how();
      land(r);
    };
    const abort = (): void => end(() => control?.error(stopped()));
    return new ReadableStream<Uint8Array>(
      {
        start(c) {
          control = c;
          if (signal.aborted) abort();
          else signal.addEventListener('abort', abort);
        },
        pull(c) {
          return new Promise<void>((res) => {
            const give = (): void => {
              if (over) return res();
              if (next < pieces.length) c.enqueue(pieces[next++]);
              else end(() => (cut ? c.error(new TypeError('network error')) : c.close()));
              res();
            };
            if (o.every) clock.setTimeout(give, o.every);
            else give();
          });
        },
        cancel() {
          end(() => undefined);
        },
      },
      { highWaterMark: 0 },
    );
  }

  function land(r: Request): void {
    if (r.done !== undefined) return;
    r.done = clock.time;
    open--;
  }

  /** What the site answers, worked out at the moment it is asked. */
  function answer(url: string, init: FetchInit, r: Request): (() => Answer) | 'network' {
    if (url.startsWith(CHESS_COM + '/') && o.chessCom) {
      const m = o.chessCom(new URL(url).pathname);
      if (m === 'network') return m;
      return () => {
        r.status = m.status;
        land(r);
        return {
          ok: m.status >= 200 && m.status < 300,
          status: m.status,
          headers: { get: (name) => m.headers[name.toLowerCase()] ?? null },
          text: () => Promise.resolve(m.body),
          body: null,
        };
      };
    }
    if (url.startsWith(LICHESS_SITE + '/') && o.lichess) {
      const m = o.lichess({ method: init.method, url, headers: { ...init.headers }, body: init.body });
      if (m === 'network') return m;
      if (m.gamesPerSecond !== undefined) r.pace = m.gamesPerSecond;
      return () => {
        const ok = m.status >= 200 && m.status < 300;
        r.status = m.status;
        // An answer that is no stream of games is all there at once. A stream is open until its end.
        const streamed = ok && /ndjson/i.test(init.headers.Accept ?? '');
        if (!streamed) land(r);
        return {
          ok,
          status: m.status,
          headers: { get: (name) => m.headers[name.toLowerCase()] ?? null },
          text: () => {
            land(r);
            return m.cut ? Promise.reject(new TypeError('network error')) : Promise.resolve(m.body);
          },
          body: o.noStream ? null : stream(r, m.body, !!m.cut, init.signal),
        };
      };
    }
    return 'network';
  }

  const fetch: Fetch = (url, init) => {
    const r: Request = {
      url,
      method: init.method,
      cache: init.cache,
      headers: { ...init.headers },
      at: clock.time,
    };
    requests.push(r);
    open++;
    s.most = Math.max(s.most, open);
    if (init.signal.aborted) {
      land(r);
      return Promise.reject(stopped());
    }
    const a = answer(url, init, r);
    return new Promise<Answer>((res, rej) => {
      const stop = (): void => {
        clock.clearTimeout(id);
        land(r);
        rej(stopped());
      };
      const id = clock.setTimeout(() => {
        init.signal.removeEventListener('abort', stop);
        if (a === 'network') {
          r.status = 0;
          land(r);
          rej(new TypeError('Failed to fetch'));
        } else res(a());
      }, latency);
      init.signal.addEventListener('abort', stop);
    });
  };

  const client = createClient({
    fetch,
    sleep,
    policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
    probe: o.probe,
  });
  const s: StandIns = {
    clock,
    requests,
    most: 0,
    waits,
    fetch,
    sleep,
    client,
    env: (store = memoryStore()) => ({ client, store, now: clock.now, sleep }),
  };
  return s;
}

/**
 * A tab of the browser: a client of its own, on the stand-ins' network and clock, that takes turns
 * with the other tabs through the store's lease, as the loader worker's client does. The lease's
 * own waits are not among the stand-ins' `waits`.
 */
export function tab(s: StandIns, store: Store, name: string): Client {
  const quiet = makeSleep({ setTimeout: s.clock.setTimeout, clearTimeout: s.clock.clearTimeout });
  return createClient({
    fetch: s.fetch,
    sleep: s.sleep,
    policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
    turn: leaseTurn(store, name, s.clock.now, quiet),
  });
}

/**
 * A turn for a test's own `turn`, as a tab gets one with no other tab about: never lost, nobody
 * waiting for it, and nothing to wait for before a request. `give` is told when it is given back.
 */
export function plainTurn(give: () => void = () => undefined): Turn {
  let given = false;
  return {
    quiet: () => undefined,
    lost: new AbortController().signal,
    wanted: false,
    ensure: () => Promise.resolve(),
    give: () => {
      if (given) return;
      given = true;
      give();
    },
  };
}

/** What a source told the career, kept in the order it was told. */
export interface Told extends Feed {
  /** Everything, in words: "profile", "plan 12", "month 2026/12", "part 2026/11", "failed 2026/09", "waiting slow-down 2000 1", "waiting over", "signed out". */
  log: string[];
  profiles: Profile[];
  plans: string[][];
  /** Each month as it was last told, whole or in part. */
  months: Map<string, MonthEntry>;
  /** The months in the order they were told whole. */
  order: string[];
  /** The months told in part, while more of their games were on their way, in the order they were told. */
  parts: string[];
  /** The months it could not load, in the order it said so. */
  failures: string[];
  /** Every wait it was told of, in order. */
  waits: Waiting[];
}

/**
 * A career that writes down what it is told. `onMonth` is called after a month is written down,
 * whole or, when `part` is true, in part.
 */
export function told(onMonth?: (ym: string, m: MonthEntry, part: boolean) => void): Told {
  const t: Told = {
    log: [],
    profiles: [],
    plans: [],
    months: new Map(),
    order: [],
    parts: [],
    failures: [],
    waits: [],
    profile: (p) => {
      t.log.push('profile');
      t.profiles.push(p);
    },
    plan: (months) => {
      t.log.push(`plan ${months.length}`);
      t.plans.push([...months]);
    },
    month: (ym: string, m: MonthEntry, part?: boolean) => {
      t.log.push(`${part ? 'part' : 'month'} ${ym}`);
      t.months.set(ym, m);
      (part ? t.parts : t.order).push(ym);
      onMonth?.(ym, m, !!part);
    },
    failed: (ym) => {
      t.log.push(`failed ${ym}`);
      t.failures.push(ym);
    },
    waiting: (w) => {
      t.log.push(w ? `waiting ${w.trouble} ${w.ms} ${w.attempt}` : 'waiting over');
      if (w) t.waits.push(w);
    },
    signedOut: () => {
      t.log.push('signed out');
    },
  };
  return t;
}

/** How a promise ended, on the test's clock. */
export interface Ended<T> {
  done: boolean;
  /** When it ended. */
  at?: number;
  value?: T;
  error?: unknown;
}

/** Watch a promise, caught at once, so that a failure waits for the test to read it. */
export function watch<T>(p: Promise<T>, clock: VirtualClock): Ended<T> {
  const w: Ended<T> = { done: false };
  void p.then(
    (value) => Object.assign(w, { done: true, at: clock.time, value }),
    (error: unknown) => Object.assign(w, { done: true, at: clock.time, error }),
  );
  return w;
}

/** Run the test's clock until nothing is left waiting, and say how the promise ended. */
export async function ended<T>(clock: VirtualClock, p: Promise<T>): Promise<Ended<T>> {
  const w = watch(p, clock);
  await clock.runAll();
  return w;
}

/** Whether an error is the AbortError a stopped request or wait ends with. */
export const isStop = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

/** A store that writes down every call to `put` and `putAccount`, and can be made to refuse them. Once it has refused a month, it says that it keeps nothing, as a store does. */
export function watchedStore(
  inner: Store = memoryStore(),
  refuse: { put?: boolean; putAccount?: boolean } = {},
): Store & { puts: string[] } {
  const puts: string[] = [];
  let refused = false;
  const full = (): Promise<void> =>
    Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError'));
  return {
    puts,
    get kept() {
      return inner.kept && !refused;
    },
    months: (a, yms) => inner.months(a, yms),
    details: (a, yms) => inner.details(a, yms),
    account: (a) => inner.account(a),
    drop: (a) => inner.drop(a),
    get: (k) => inner.get(k),
    set: (k, v) => inner.set(k, v),
    lease: (site, tab, now, until) => inner.lease(site, tab, now, until),
    release: (site, tab) => inner.release(site, tab),
    quiet: (site, now, until) => inner.quiet(site, now, until),
    put: (account, ym, m, d, part) => {
      puts.push(`${account}|${ym}`);
      if (!refuse.put) return inner.put(account, ym, m, d, part);
      refused = true;
      return full();
    },
    putAccount: (account, a) => {
      puts.push(account);
      return refuse.putAccount ? full() : inner.putAccount(account, a);
    },
  };
}
