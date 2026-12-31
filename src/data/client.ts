// Every request the site makes goes through this client, and each one is polite (rule 2 of the
// brief): one request in flight to a site at a time, in this tab and, with `turn`, in every tab of
// the browser; waits that double while a site is busy or silent; and each way of failing told
// apart, so that the page can say exactly what happened. A request keeps the site through its
// waits as well as its attempts, in every tab: after a 429 the whole browser waits, and not only
// the tab that was told, for as long as the site asked, even when the request is stopped. The
// turn is also the gate: a site that any tab has paused (breaker.ts) is not given to a request.
// There is no clock here and no jitter: the waits are the same every time, and `sleep` is given,
// so the tests own the time.

import type { Site } from '../core/types.ts';
import { pauseOn, type Breaker } from './breaker.ts';
import { LEASE_MS } from './lease.ts';
import { QUIET_MS, type Lease, type Store } from './store.ts';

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
  /** 429 with a Retry-After longer than the longest wait this client makes (`QUIET_MS`), not tried again. `Failed.after` is the wait it asked for. */
  | 'later'
  /** 403. */
  | 'refused'
  /** 403 whose body says "Archive crawl was too heavy for this API": chess.com's block of a client. */
  | 'blocked'
  /** 5xx, still so after every wait. */
  | 'server'
  /** Any other status that is not ok (400, 401, 405, …), not tried again: the same request would get the same answer. */
  | 'error'
  /** fetch rejected (the connection dropped, or a refusal sent without CORS headers, which a page cannot tell apart), still so after every wait. */
  | 'no-answer'
  /** An ok answer whose body is not JSON, still so after every wait. A source says so too of JSON that is not what it asked for. */
  | 'unreadable';

const SAID: Record<Trouble, string> = {
  'not-found': 'not found',
  'slow-down': 'still too many requests after every wait',
  later: 'too many requests, and a wait asked for that is longer than this client waits',
  refused: 'refused',
  blocked: 'refused: this client is blocked for asking too much',
  server: 'answered with an error',
  error: 'answered with an error',
  'no-answer': 'no answer',
  unreadable: 'answered with something that cannot be read',
};

/** A request that gave nothing the site can use. The message is for a developer: the page words its own from `trouble`. */
export class Failed extends Error {
  // Declared, and set in the constructor: a class field would be written out twice by the build.
  declare readonly trouble: Trouble;
  /** The last status, 0 when there was no answer. */
  declare readonly status: number;
  /** For 'no-answer' after a probe: true when the site's own server answered, so it is the other site that is silent and not the connection. */
  declare readonly connection?: boolean;
  /** For 'later': the wait the site asked for, in ms. */
  declare readonly after?: number;

  constructor(trouble: Trouble, status: number, url: string, connection?: boolean, after?: number) {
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
    if (after !== undefined) this.after = after;
  }
}

/** The turn at a site was refused: a tab paused the site (breaker.ts), and the pause has not ended. Nothing was sent. */
export class Paused extends Error {
  declare readonly pause: Breaker;

  constructor(pause: Breaker) {
    super(`The site is paused, after "${pause.why}".`);
    this.name = 'Paused';
    this.pause = pause;
  }
}

/** Said before each wait. */
export interface Waiting {
  /**
   * What is waited for. Trouble with the last attempt, before the next one; or, before the first:
   * 'tab', another tab's turn at the site, or 'quiet', the wait the site asked for after a 429,
   * which every tab keeps. 'limit' is a source's own wait, not the client's: a chess.com month
   * that got no answer after every attempt, waited for before it is asked for once more
   * (`LIMIT_MS` in chesscom.ts).
   */
  trouble: 'slow-down' | 'server' | 'no-answer' | 'unreadable' | 'tab' | 'quiet' | 'limit';
  /** How long, in ms. 0 for 'tab': another tab's turn lasts as long as its request. */
  ms: number;
  /** The attempts made so far, from 1; 0 before the first. */
  attempt: number;
}

/** How a site is to be waited on. */
export interface Policy {
  /** Waits after no answer, a 5xx or an unreadable body, in ms. chess.com and Lichess: [1000, 2000, 4000]. */
  retry: readonly number[];
  /** Waits after a 429, in ms. chess.com: [2000, 4000, 8000, 16000]. Lichess asks for a full minute: [60000]. */
  slowDown: readonly number[];
  /**
   * The shortest wait after a 429, in ms, whatever Retry-After says, and after the last 429 too:
   * no tab asks again sooner. Lichess asks for a full minute: 60000, so a shorter Retry-After
   * never cuts it. chess.com gives no figure: 0, and a Retry-After takes the place of the wait it
   * comes with.
   */
  least: number;
}

export const CHESS_COM_POLICY: Policy = {
  retry: [1000, 2000, 4000],
  slowDown: [2000, 4000, 8000, 16000],
  least: 0,
};
export const LICHESS_POLICY: Policy = { retry: [1000, 2000, 4000], slowDown: [60000], least: 60000 };

/** What a request tells the turn it asks for. */
export interface TurnAsk {
  /** Said once for each thing the turn is waited for: another tab, or a quiet the site asked for. */
  onWait?: (w: Waiting) => void;
  /** Taken even while the site is paused: the visitor's own sign-in, which a pause is not about. A quiet is still kept. */
  whilePaused?: boolean;
}

/** This tab's turn at a site among the browser's tabs, from `ClientDeps.turn`. */
export interface Turn {
  /**
   * No tab may ask the site again for `ms` from now, nor this one: the site asked for a wait. It
   * is kept for every tab before the turn is given back.
   */
  quiet(ms: number): void;
  /**
   * Stopped when the turn is lost: this tab's lease ran out unrenewed (the browser held the tab
   * still) and another tab took the site. A request under the turn is let go at once.
   */
  readonly lost: AbortSignal;
  /** Another tab was waiting for the site when the turn was last renewed. */
  readonly wanted: boolean;
  /** Before anything is sent: a turn that has been lost is waited for and taken again. Rejects as the first wait can. */
  ensure(signal: AbortSignal): Promise<void>;
  /** Give the turn back. Harmless twice. */
  give(): void;
}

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
  /**
   * Wait until this tab may ask `host`, and resolve to the turn. It is taken once a request has
   * this tab's line, and kept through every attempt and wait. Rejects with Paused when the site is
   * paused. Optional: without it, only this tab's own requests are put in line. See `leaseTurn`.
   */
  turn?(host: string, signal: AbortSignal, ask: TurnAsk): Promise<Turn>;
  /** The clock, in ms, to read a Retry-After given as a date. Without it such a Retry-After is passed over. */
  now?: () => number;
}

export interface Ask {
  signal: AbortSignal;
  /** Revalidate (cache 'no-cache'): every request for games, a profile or a list of archives. Otherwise 'default'. */
  fresh?: boolean;
  method?: 'GET' | 'POST' | 'DELETE';
  headers?: Record<string, string>;
  body?: string;
  /** Said before each wait, the turn's included. */
  onWait?: (w: Waiting) => void;
  /**
   * Made within this tab's hold on the site (`Client.hold`): it waits for no line and no turn, and
   * gives none back. A hold that is done, or that is on another site, counts for nothing.
   */
  within?: Hold;
  /** Sent even while the site is paused, as `TurnAsk.whilePaused` says. */
  whilePaused?: boolean;
  /**
   * Sent once and never again, whatever becomes of it: a request the site acts on the first time,
   * such as the exchange of a sign-in's code. It fails with the first trouble, a turn lost on its
   * way included. The line, the turn and the quiet after a 429 are kept as for any request.
   */
  once?: boolean;
}

/** This tab's hold on a site, from `Client.hold`. */
export interface Hold {
  /** Give the site back: to this tab's next request in line, and the turn to the other tabs. Harmless twice. */
  done(): void;
  /**
   * Another tab is waiting for the site, as far as the turn knows (it looks when it renews): work
   * that can stop at a good place, such as a long stream between two months, gives the turn back
   * there, so that no tab waits for another's whole download. Never so without `turn`.
   */
  wanted(): boolean;
  /**
   * The turn has been lost: the browser held this tab still for longer than the lease, and another
   * tab took the site. A request made within the hold is let go, an answer being read included,
   * and nothing is wrong with the site. Never so without `turn`.
   */
  lost(): boolean;
}

export interface Client {
  /** JSON from an address. Rejects with Failed, with Paused, or with the signal's AbortError. */
  json(url: string, ask: Ask): Promise<unknown>;
  /**
   * An answer whose body the caller reads as it arrives. The same waits and failures until an ok
   * status arrives; after that nothing is retried. The host stays this request's until `done()`,
   * so nothing else is sent there while the body is being read. Stopping the signal gives the
   * host back as `done()` does. Losing the turn lets the body go: reading it fails as a dropped
   * connection would, and the hold it was opened within says that the turn was lost (`Hold.lost`).
   */
  open(url: string, ask: Ask): Promise<{ answer: Answer; done(): void }>;
  /**
   * Take the site of `url` as a request does, this tab's place in line and its turn among the
   * browser's tabs, and keep both until `done()`: the requests made `within` it wait for neither.
   * For work that another tab's must not come between, such as a look at the store, the request
   * it decides on, and what the answer makes this tab keep, a pause included. Stopping the signal
   * gives the site back as `done()` does. `onWait` is told what the turn is waited for.
   */
  hold(url: string, signal: AbortSignal, onWait?: (w: Waiting) => void): Promise<Hold>;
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

/** A signal that stops when either of two does, and a way to stop listening to them. */
function linked(a: AbortSignal, b: AbortSignal): { signal: AbortSignal; unlink: () => void } {
  const c = new AbortController();
  const stop = (): void => c.abort();
  if (a.aborted || b.aborted) stop();
  a.addEventListener('abort', stop);
  b.addEventListener('abort', stop);
  return {
    signal: c.signal,
    unlink: () => {
      a.removeEventListener('abort', stop);
      b.removeEventListener('abort', stop);
    },
  };
}

/** The host of an address. An address on the site's own server, as in development, has none: "". */
function hostOf(url: string): string {
  try {
    return new URL(url).host;
  } catch {
    return '';
  }
}

/** An HTTP date as servers send it today (RFC 9110's IMF-fixdate): "Wed, 21 Oct 2026 07:28:00 GMT". */
const HTTP_DATE = /^\s*[A-Z][a-z]{2}, \d\d [A-Z][a-z]{2} \d{4} \d\d:\d\d:\d\d GMT\s*$/;

/**
 * Retry-After as a wait in ms: a whole number of seconds, or a date, read by `now` when there is
 * one. undefined when there is none, or it is neither. A browser lets a page read the header only
 * when the site names it in Access-Control-Expose-Headers.
 */
function retryAfter(a: Answer, now?: () => number): number | undefined {
  const s = a.headers.get('Retry-After');
  if (s == null) return undefined;
  if (/^\s*\d+\s*$/.test(s)) return +s * 1000;
  if (!now || !HTTP_DATE.test(s)) return undefined;
  const at = Date.parse(s);
  return isFinite(at) ? Math.max(0, at - now()) : undefined;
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

  /** The holds that are live: the host each is on, and its turn. */
  const holds = new WeakMap<Hold, { host: string; turn: Turn | null }>();

  /** This tab's turn at the host among all the browser's tabs, when there is a `turn`. */
  async function take(host: string, signal: AbortSignal, ask: TurnAsk): Promise<Turn | null> {
    if (!deps.turn) return null;
    const t = deps.turn(host, signal, ask);
    try {
      return await race(t, signal);
    } catch (e) {
      // Stopped while waiting: if the turn comes all the same, give it straight back.
      t.then(
        (turn) => turn.give(),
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
    const hold = ask.within ? holds.get(ask.within) : undefined;
    const within = hold?.host === host;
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
    let own: Turn | null = null;
    // Each attempt under a turn listens for the turn's loss: this stops listening.
    let unlink = (): void => undefined;
    // Once an answer is open, the host and the turn are the caller's until done().
    let held = false;
    try {
      if (!within) own = await take(host, signal, { onWait: ask.onWait, whilePaused: ask.whilePaused });
      const turn = within ? hold.turn : own;
      let retried = 0;
      let slowed = 0;
      for (let attempt = 1; ; attempt++) {
        let sent = init;
        if (turn) {
          // A turn another tab took meanwhile is waited for and taken again before anything is
          // sent, and losing it lets go of what is on its way.
          await turn.ensure(signal);
          unlink();
          const link = linked(signal, turn.lost);
          unlink = link.unlink;
          sent = { ...init, signal: link.signal };
        }
        let trouble: Trouble = 'no-answer';
        let status = 0;
        let asked: number | undefined;
        let answer: Answer | undefined;
        try {
          answer = await race(deps.fetch(url, sent), signal);
        } catch {
          // The connection dropped, or a refusal came without CORS headers: a page cannot tell which.
          check(signal);
        }
        // Let go because the turn was lost on the way: nothing is wrong with the site. The same
        // attempt is made again once the turn is this tab's again, unless it is sent once.
        if (!answer && turn?.lost.aborted && !ask.once) {
          attempt--;
          continue;
        }
        if (answer) {
          status = answer.status;
          if (answer.ok && stream) {
            check(signal);
            held = true;
            const given = own;
            const letGo = unlink;
            const done = (): void => {
              if (!held) return;
              held = false;
              signal.removeEventListener('abort', done);
              letGo();
              if (given) given.give();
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
            // A body cut off half way is a connection that dropped, or a turn that was lost.
            if (text === undefined && turn?.lost.aborted && !ask.once) {
              attempt--;
              continue;
            }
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
            asked = retryAfter(answer, deps.now);
          } else if (status >= 500) trouble = 'server';
          else throw new Failed('error', status, url);
        }
        const slow = trouble === 'slow-down';
        // A wait longer than any this client makes in line is not waited out here: the request
        // ends, and the site is paused for as long as it asked (breaker.ts). Its least is kept.
        if (slow && asked !== undefined && asked > QUIET_MS) {
          if (turn && policy.least > 0) turn.quiet(policy.least);
          throw new Failed('later', status, url, undefined, asked);
        }
        const waits = ask.once ? [] : slow ? policy.slowDown : policy.retry;
        const i = slow ? slowed++ : retried++;
        const last = i >= waits.length;
        // After a 429 no tab asks the site again before the wait it asked for, the policy's least
        // at the least, even when this request is stopped or ends here.
        const wait = slow ? Math.max(asked ?? (last ? 0 : waits[i]), policy.least) : last ? 0 : waits[i];
        if (slow && turn && wait > 0) turn.quiet(wait);
        if (last) {
          let connection: boolean | undefined;
          if (trouble === 'no-answer' && deps.probe)
            connection = await race(
              new Promise<boolean>((res) => res(deps.probe!())).catch(() => false),
              signal,
            );
          throw new Failed(trouble, status, url, connection);
        }
        if (ask.onWait) ask.onWait({ trouble, ms: wait, attempt });
        await race(deps.sleep(wait, signal), signal);
      }
    } finally {
      if (!held) {
        unlink();
        if (own) own.give();
        leave();
      }
    }
  }

  async function hold(url: string, signal: AbortSignal, onWait?: (w: Waiting) => void): Promise<Hold> {
    const host = siteOf(url);
    const leave = await enter(host, signal);
    let turn: Turn | null;
    try {
      turn = await take(host, signal, { onWait });
    } catch (e) {
      leave();
      throw e;
    }
    const done = (): void => {
      if (!holds.has(h)) return;
      holds.delete(h);
      signal.removeEventListener('abort', done);
      if (turn) turn.give();
      leave();
    };
    const h: Hold = { done, wanted: () => !!turn && turn.wanted, lost: () => !!turn && turn.lost.aborted };
    holds.set(h, { host, turn });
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

export { LEASE_MS };

/** How often a tab that waits for another tab's turn looks again, in ms. */
export const LOOK_MS = 200;

/** The site whose breaker (breaker.ts) closes the turn at each host, by the names `hostOf` gives. */
const BREAKERS: Readonly<Record<string, Site>> = { 'api.chess.com': 'chess.com', 'lichess.org': 'lichess' };

/**
 * A `turn` on the store's lease. The turn is this tab's when the store gives it (`Store.lease`):
 * no other tab holds the lease, the site is not quiet, and no other tab came to the line first.
 * Until then the tab keeps its place in the line and looks again every `every` ms, or once the
 * quiet ends. Then, for a site paused by any tab, the turn is given straight back and refused with
 * Paused, unless the request is the sign-in's (`whilePaused`). While held, the lease is renewed
 * every ms/3 until given back, so that a long answer (Lichess's export) keeps it; a renewal that
 * finds another tab holding it loses the turn. A store that cannot keep the lease (a full disk,
 * say) does not stop the site: the request goes ahead, in line in this tab only.
 */
export function leaseTurn(
  store: Pick<Store, 'lease' | 'release' | 'quiet' | 'get'>,
  tab: string,
  now: () => number,
  sleep: ClientDeps['sleep'],
  ms = LEASE_MS,
  every = LOOK_MS,
): NonNullable<ClientDeps['turn']> {
  const lease = (host: string): Promise<Lease> => {
    const t = now();
    return store.lease(host, tab, t, t + ms).catch(() => ({ mine: true, quiet: 0, wanted: false }));
  };
  const leave = (host: string): void => {
    store.release(host, tab).catch(() => undefined);
  };

  /** Until the turn at `host` is this tab's. Rejects with the signal's AbortError, or with Paused. */
  async function wait(host: string, signal: AbortSignal, ask: TurnAsk): Promise<void> {
    let said = '';
    try {
      for (;;) {
        check(signal);
        const l = await lease(host);
        if (l.mine) break;
        const left = l.quiet - now();
        // Said once for each thing waited for, not at every look.
        const what = left > 0 ? `quiet ${l.quiet}` : 'tab';
        if (what !== said) {
          said = what;
          if (ask.onWait)
            ask.onWait(
              left > 0 ? { trouble: 'quiet', ms: left, attempt: 0 } : { trouble: 'tab', ms: 0, attempt: 0 },
            );
        }
        // A quiet is waited out, looking again now and then to keep this tab's place in line.
        await sleep(left > 0 ? Math.min(left, ms / 3) : every, signal);
      }
    } catch (e) {
      // Stopped while in line: its place is given up at once.
      leave(host);
      throw e;
    }
    // The turn is this tab's, and no other tab pauses the site while it is: every pause kept
    // before it was given is read here.
    const site = BREAKERS[host];
    const paused = site && !ask.whilePaused ? await pauseOn(store, site, now()) : null;
    if (paused) {
      leave(host);
      throw new Paused(paused);
    }
  }

  return async (host, signal, ask) => {
    await wait(host, signal, ask);
    // Learnt at each renewal, and not when the turn is taken: a turn is held for at least ms/3
    // before it is given up for another tab, so that two tabs do not hand it back and forth at every step.
    let wanted = false;
    let given = false;
    let lost = new AbortController();
    let renewing = new AbortController();
    let renewed = now();
    /** Renew the lease. When another tab has taken it meanwhile, this turn is lost. */
    const renew = async (): Promise<void> => {
      const l = await lease(host);
      renewed = now();
      if (given) return;
      wanted = l.mine && l.wanted;
      if (l.mine) return;
      renewing.abort();
      lost.abort();
    };
    const keep = (): void => {
      const r = (renewing = new AbortController());
      void (async () => {
        for (;;) {
          await sleep(ms / 3, r.signal);
          // Given back while the wait was ending: renewing now would take the lease again.
          if (given || r.signal.aborted) return;
          await renew();
        }
      })().catch(() => undefined);
    };
    keep();
    const turn: Turn = {
      get lost() {
        return lost.signal;
      },
      get wanted() {
        return wanted;
      },
      quiet: (wait) => {
        if (!(wait > 0)) return;
        const t = now();
        store.quiet(host, t, t + Math.min(wait, QUIET_MS)).catch(() => undefined);
      },
      ensure: async (s) => {
        // A renewal that is overdue, in a tab the browser held still, is made before anything is sent.
        if (!lost.signal.aborted && now() - renewed > (2 * ms) / 3) await renew();
        if (!lost.signal.aborted) return;
        await wait(host, s, ask);
        wanted = false;
        lost = new AbortController();
        renewed = now();
        keep();
      },
      give: () => {
        if (given) return;
        given = true;
        renewing.abort();
        leave(host);
      },
    };
    if (signal.aborted) {
      turn.give();
      throw stopped(signal);
    }
    return turn;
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
