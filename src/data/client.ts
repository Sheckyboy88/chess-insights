// Every request the site makes goes through this client, and each one is polite (rule 2 of the
// brief): one request in flight to a site at a time, in this tab and, with `turn`, in every tab of
// the browser; waits that double while a site is busy or silent; and each way of failing told
// apart, so that the page can say exactly what happened. A request keeps the site through its
// waits as well as its attempts, in every tab: after a 429 the whole browser waits, and not only
// the tab that was told. There is no clock here and no jitter: the waits are the same every time,
// and `sleep` is given, so the tests own the time.

import type { Store } from './store.ts';

/** As much of a fetch Response as the client reads. */
export interface Answer {
  ok: boolean;
  status: number;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
  /** The body as a stream (Lichess's export is read as it arrives). null where there is none. */
  body: ReadableStream<Uint8Array> | null;
}

export interface FetchInit {
  method: 'GET' | 'POST' | 'DELETE';
  headers: Record<string, string>;
  body?: string;
  signal: AbortSignal;
  /** 'no-cache': the browser asks the server whether what it holds is still good. No header is set by hand for that, so no preflight. */
  cache: 'no-cache' | 'default';
  /** Always: the address of a report is never passed to another site. */
  referrerPolicy: 'no-referrer';
  credentials: 'omit';
}

export type Fetch = (url: string, init: FetchInit) => Promise<Answer>;

/** Why a request gave nothing the site can use. */
export type Trouble =
  /** 404 or 410, not tried again. A source tells the two apart by `Failed.status`: chess.com keeps a month answered 410 as gone. */
  | 'not-found'
  /** 429, still so after every wait. */
  | 'slow-down'
  /** 403. */
  | 'refused'
  /** 403 whose body says "Archive crawl was too heavy for this API": chess.com's block of a client. */
  | 'blocked'
  /** 5xx, still so after every wait; or any other status that is not ok. */
  | 'server'
  /** fetch rejected (the connection dropped, or a refusal sent without CORS headers, which a page cannot tell apart), still so after every wait. */
  | 'no-answer'
  /** An ok answer whose body is not JSON, still so after every wait. */
  | 'unreadable';

const SAID: Record<Trouble, string> = {
  'not-found': 'not found',
  'slow-down': 'still too many requests after every wait',
  refused: 'refused',
  blocked: 'refused: this client is blocked for asking too much',
  server: 'answered with an error',
  'no-answer': 'no answer',
  unreadable: 'answered with something that is not JSON',
};

/** A request that gave nothing the site can use. The message is for a developer: the page words its own from `trouble`. */
export class Failed extends Error {
  // Declared, and set in the constructor: a class field would be written out twice by the build.
  declare readonly trouble: Trouble;
  /** The last status, 0 when there was no answer. */
  declare readonly status: number;
  /** For 'no-answer' after a probe: true when the site's own server answered, so it is the other site that is silent and not the connection. */
  declare readonly connection?: boolean;

  constructor(trouble: Trouble, status: number, url: string, connection?: boolean) {
    const probed =
      connection === undefined
        ? ''
        : connection
          ? ", though this site's own server answered"
          : ", and neither did this site's own server";
    super(`${url}: ${SAID[trouble]}${status ? ` (HTTP ${status})` : ''}${probed}.`);
    this.name = 'Failed';
    this.trouble = trouble;
    this.status = status;
    if (connection !== undefined) this.connection = connection;
  }
}

/** Said before each wait. `attempt` counts the attempts made so far, from 1. */
export interface Waiting {
  trouble: 'slow-down' | 'server' | 'no-answer' | 'unreadable';
  ms: number;
  attempt: number;
}

/** How a site is to be waited on. */
export interface Policy {
  /** Waits after no answer, a 5xx or an unreadable body, in ms. chess.com and Lichess: [1000, 2000, 4000]. */
  retry: readonly number[];
  /** Waits after a 429, in ms. chess.com: [2000, 4000, 8000, 16000]. Lichess asks for a full minute: [60000]. */
  slowDown: readonly number[];
  /**
   * The shortest wait after a 429, in ms, whatever Retry-After says. Lichess asks for a full
   * minute: 60000, so a shorter Retry-After never cuts it. chess.com gives no figure: 0, and a
   * Retry-After takes the place of the wait it comes with.
   */
  least: number;
}

export const CHESS_COM_POLICY: Policy = {
  retry: [1000, 2000, 4000],
  slowDown: [2000, 4000, 8000, 16000],
  least: 0,
};
export const LICHESS_POLICY: Policy = { retry: [1000, 2000, 4000], slowDown: [60000], least: 60000 };

export interface ClientDeps {
  fetch: Fetch;
  /** Wait, or reject with the signal's AbortError. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  /** The policy for a host ("api.chess.com", "lichess.org"). An address with no host, on the site's own server, asks for "". */
  policy(host: string): Policy;
  /**
   * Which site an address is on, for the line of requests, the policy and the turn. The host of
   * the address when left out. Development serves both stand-ins from one host, and names them
   * apart with this, so that the two sites keep separate lines there as they do in a browser.
   */
  hostOf?(url: string): string;
  /** After the last 'no-answer': ask the site's own server for a small file. true when it answered. Optional. */
  probe?(): Promise<boolean>;
  /** Wait until this tab may ask `host`; resolves to a function that gives the turn back. It is taken once a request has this tab's line, and kept through every attempt and wait. Optional: without it, only this tab's own requests are put in line. See `leaseTurn`. */
  turn?(host: string, signal: AbortSignal): Promise<() => void>;
}

export interface Ask {
  signal: AbortSignal;
  /** Revalidate (cache 'no-cache'): every request for games, a profile or a list of archives. Otherwise 'default'. */
  fresh?: boolean;
  method?: 'GET' | 'POST' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  onWait?(w: Waiting): void;
  /**
   * Made within this tab's hold on the site (`Client.hold`): it waits for no line and no turn, and
   * gives none back. A hold that is done, or that is on another site, counts for nothing.
   */
  within?: Hold;
}

/** This tab's hold on a site, from `Client.hold`. */
export interface Hold {
  /** Give the site back: to this tab's next request in line, and the turn to the other tabs. Harmless twice. */
  done(): void;
}

export interface Client {
  /** JSON from an address. Rejects with Failed, or with the signal's AbortError. */
  json(url: string, ask: Ask): Promise<unknown>;
  /**
   * An answer whose body the caller reads as it arrives. The same waits and failures until an ok
   * status arrives; after that nothing is retried. The host stays this request's until `done()`,
   * so nothing else is sent there while the body is being read. Stopping the signal gives the
   * host back as `done()` does.
   */
  open(url: string, ask: Ask): Promise<{ answer: Answer; done(): void }>;
  /**
   * Take the site of `url` as a request does, this tab's place in line and its turn among the
   * browser's tabs, and keep both until `done()`: the requests made `within` it wait for neither.
   * For work that another tab's must not come between, such as a look at the store and the request
   * it decides on. Stopping the signal gives the site back as `done()` does.
   */
  hold(url: string, signal: AbortSignal): Promise<Hold>;
}

/** The signal's own AbortError where the browser keeps one (`reason`, from 2021 on), else a new one. */
function stopped(signal: AbortSignal): DOMException {
  const why: unknown = signal.reason;
  return why instanceof DOMException && why.name === 'AbortError'
    ? why
    : new DOMException('The request was stopped.', 'AbortError');
}

function check(signal: AbortSignal): void {
  if (signal.aborted) throw stopped(signal);
}

/**
 * `p`, unless the signal is stopped first: then the signal's AbortError, at once. A fetch, a body
 * or a wait that does not stop when told cannot hold the request up.
 */
function race<T>(p: Promise<T>, signal: AbortSignal): Promise<T> {
  return new Promise((res, rej) => {
    const stop = (): void => rej(stopped(signal));
    p.then(
      (v) => {
        signal.removeEventListener('abort', stop);
        res(v);
      },
      (e: Error) => {
        signal.removeEventListener('abort', stop);
        rej(e);
      },
    );
    if (signal.aborted) stop();
    else signal.addEventListener('abort', stop);
  });
}

/** The host of an address. An address on the site's own server, as in development, has none: "". */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** Retry-After as a wait in ms, when it is a whole number of seconds and no more than five minutes. A policy can make a wait longer (`least`). */
function retryAfter(a: Answer): number | undefined {
  const s = a.headers.get('Retry-After');
  return s != null && /^\s*\d+\s*$/.test(s) && +s <= 300 ? +s * 1000 : undefined;
}

type Got = { value: unknown } | { answer: Answer; done(): void };

export function createClient(deps: ClientDeps): Client {
  /** The requests waiting for each host, in the order they came. The first has the host. */
  const lines = new Map<string, (() => void)[]>();

  /** Wait for the host, first come first served. Resolves to the function that gives it back. */
  function enter(host: string, signal: AbortSignal): Promise<() => void> {
    return new Promise((res, rej) => {
      if (signal.aborted) return rej(stopped(signal));
      const line = lines.get(host) || [];
      lines.set(host, line);
      const leave = (): void => {
        const i = line.indexOf(start);
        if (i < 0) return;
        line.splice(i, 1);
        if (!line.length) lines.delete(host);
        else if (!i) line[0]();
      };
      const quit = (): void => {
        leave();
        rej(stopped(signal));
      };
      const start = (): void => {
        signal.removeEventListener('abort', quit);
        res(leave);
      };
      line.push(start);
      if (line.length > 1) signal.addEventListener('abort', quit);
      else start();
    });
  }

  /** The holds that are live, and the host each is on. */
  const holds = new WeakMap<Hold, string>();

  /** This tab's turn at the host among all the browser's tabs, when there is a `turn`. */
  async function turn(host: string, signal: AbortSignal): Promise<() => void> {
    if (!deps.turn) return () => undefined;
    const t = deps.turn(host, signal);
    try {
      return await race(t, signal);
    } catch (e) {
      // Stopped while waiting: if the turn comes all the same, give it straight back.
      t.then(
        (back) => back(),
        () => undefined,
      );
      throw e;
    }
  }

  const siteOf = (url: string): string => (deps.hostOf ? deps.hostOf(url) : hostOf(url));

  async function go(url: string, ask: Ask, stream: boolean): Promise<Got> {
    const { signal } = ask;
    const host = siteOf(url);
    const policy = deps.policy(host);
    // Within a live hold on this host, the hold has the line and the turn.
    const within = !!ask.within && holds.get(ask.within) === host;
    const init: FetchInit = {
      method: ask.method || 'GET',
      headers: { ...ask.headers },
      signal,
      cache: ask.fresh ? 'no-cache' : 'default',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
    };
    if (ask.body !== undefined) init.body = ask.body;
    let leave = (): void => undefined;
    if (within) check(signal);
    else leave = await enter(host, signal);
    let back = (): void => undefined;
    // Once an answer is open, the host and the turn are the caller's until done().
    let held = false;
    try {
      if (!within) back = await turn(host, signal);
      let retried = 0;
      let slowed = 0;
      for (let attempt = 1; ; attempt++) {
        let trouble: Trouble = 'no-answer';
        let status = 0;
        let wait: number | undefined;
        let answer: Answer | undefined;
        try {
          answer = await race(deps.fetch(url, init), signal);
        } catch {
          // The connection dropped, or a refusal came without CORS headers: a page cannot tell which.
          check(signal);
        }
        if (answer) {
          status = answer.status;
          if (answer.ok && stream) {
            check(signal);
            held = true;
            const given = back;
            const done = (): void => {
              if (!held) return;
              held = false;
              signal.removeEventListener('abort', done);
              given();
              leave();
            };
            signal.addEventListener('abort', done);
            return { answer, done };
          }
          if (answer.ok) {
            let text: string | undefined;
            try {
              text = await race(answer.text(), signal);
            } catch {
              check(signal);
            }
            // A body cut off half way is a connection that dropped.
            if (text === undefined) status = 0;
            else
              try {
                return { value: JSON.parse(text) as unknown };
              } catch {
                trouble = 'unreadable';
              }
          } else if (status === 404 || status === 410) throw new Failed('not-found', status, url);
          else if (status === 403) {
            let text = '';
            try {
              text = await race(answer.text(), signal);
            } catch {
              check(signal);
            }
            throw new Failed(/archive crawl was too heavy/i.test(text) ? 'blocked' : 'refused', status, url);
          } else if (status === 429) {
            trouble = 'slow-down';
            wait = retryAfter(answer);
          } else if (status >= 500) trouble = 'server';
          else throw new Failed('server', status, url);
        }
        const slow = trouble === 'slow-down';
        const waits = slow ? policy.slowDown : policy.retry;
        const i = slow ? slowed++ : retried++;
        if (i >= waits.length) {
          let connection: boolean | undefined;
          if (trouble === 'no-answer' && deps.probe)
            connection = await race(
              new Promise<boolean>((res) => res(deps.probe!())).catch(() => false),
              signal,
            );
          throw new Failed(trouble, status, url, connection);
        }
        if (wait === undefined) wait = waits[i];
        if (slow) wait = Math.max(wait, policy.least);
        if (ask.onWait) ask.onWait({ trouble, ms: wait, attempt });
        await race(deps.sleep(wait, signal), signal);
      }
    } finally {
      if (!held) {
        back();
        leave();
      }
    }
  }

  async function hold(url: string, signal: AbortSignal): Promise<Hold> {
    const host = siteOf(url);
    const leave = await enter(host, signal);
    let back: () => void;
    try {
      back = await turn(host, signal);
    } catch (e) {
      leave();
      throw e;
    }
    const done = (): void => {
      if (!holds.has(h)) return;
      holds.delete(h);
      signal.removeEventListener('abort', done);
      back();
      leave();
    };
    const h: Hold = { done };
    holds.set(h, host);
    if (signal.aborted) {
      done();
      throw stopped(signal);
    }
    signal.addEventListener('abort', done);
    return h;
  }

  return {
    json: async (url, ask) => ((await go(url, ask, false)) as { value: unknown }).value,
    open: (url, ask) => go(url, ask, true) as Promise<{ answer: Answer; done(): void }>,
    hold,
  };
}

/**
 * How long a tab's turn to ask a site lasts unless it is renewed, in ms. A tab that closes without
 * giving its turn back holds the site this long at most. A page that closes or reloads names its
 * worker as gone (`gone` in the protocol), and its turn is given back at once.
 */
export const LEASE_MS = 15000;

/**
 * A `turn` on the store's lease: take the host's lease for `ms`; while another tab holds it, wait
 * `every` ms and try again; while held, renew it every ms/3 until given back, so that a long
 * answer (Lichess's export) keeps it. A store that cannot keep the lease (a full disk, say) does
 * not stop the site: the request goes ahead, in line in this tab only.
 */
export function leaseTurn(
  store: Pick<Store, 'lease' | 'release'>,
  tab: string,
  now: () => number,
  sleep: ClientDeps['sleep'],
  ms = LEASE_MS,
  every = 1000,
): NonNullable<ClientDeps['turn']> {
  const take = (host: string): Promise<boolean> => {
    const t = now();
    return store.lease(host, tab, t, t + ms).catch(() => true);
  };
  return async (host, signal) => {
    for (;;) {
      check(signal);
      if (await take(host)) break;
      await sleep(every, signal);
    }
    let given = false;
    const renewing = new AbortController();
    const give = (): void => {
      if (given) return;
      given = true;
      renewing.abort();
      store.release(host, tab).catch(() => undefined);
    };
    void (async () => {
      for (;;) {
        await sleep(ms / 3, renewing.signal);
        // Given back while the wait was ending: renewing now would take the lease again.
        if (given) return;
        await take(host);
      }
    })().catch(() => undefined);
    if (signal.aborted) {
      give();
      throw stopped(signal);
    }
    return give;
  };
}

/** The two timer functions `sleep` is built on. Tests pass a clock of their own. */
export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

/** A `sleep` on the given timers: wait, or reject with the signal's AbortError if it stops first. */
export const makeSleep =
  (timers: Timers): ClientDeps['sleep'] =>
  (ms, signal) =>
    new Promise((res, rej) => {
      if (signal.aborted) return rej(stopped(signal));
      const stop = (): void => {
        timers.clearTimeout(t);
        rej(stopped(signal));
      };
      const t = timers.setTimeout(() => {
        signal.removeEventListener('abort', stop);
        res();
      }, ms);
      signal.addEventListener('abort', stop);
    });

/** Wait, on the global timers. */
export const sleep = makeSleep({
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
});

/**
 * A fetch that asks only the machine the page came from. Development mode uses it: there the site
 * talks to the stand-ins for chess.com and Lichess that the development server provides, and a
 * request for any other origin is refused before it is made. A cloud machine must never send
 * chess.com or Lichess a request, and this makes that the default. `here` is the address the
 * script itself was loaded from.
 */
export const sameOriginOnly =
  (fetch: Fetch, here: string): Fetch =>
  (url, init) =>
    new URL(url, here).origin === new URL(here).origin
      ? fetch(url, init)
      : Promise.reject(new TypeError('Development mode talks to the stand-ins only.'));
