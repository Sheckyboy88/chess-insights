// The worker's host in a unit test: the stand-ins for chess.com and Lichess behind the polite
// client, a store in memory, and a clock the test owns. An answer comes `latency` ms after it was
// asked for, on that clock, and a request that is stopped fails as a browser's does. Lichess's
// export arrives as a stream, a line every `every` ms when the test asks for that. Nothing here
// reaches a network, and nothing waits for real time.

import type { Filters } from '../../src/core/types.ts';
import type { Account } from '../../src/data/accounts.ts';
import {
  CHESS_COM_POLICY,
  createClient,
  leaseTurn,
  LICHESS_POLICY,
  makeSleep,
  type Answer,
  type ClientDeps,
  type Fetch,
  type FetchInit,
} from '../../src/data/client.ts';
import type { LichessSignIn } from '../../src/data/lichess.ts';
import type { FromWorker, ReportParts, Strip, ToWorker } from '../../src/data/protocol.ts';
import { memoryStore, type Store } from '../../src/data/store.ts';
import { createMockApi, type MockApi, type MockPlayer } from '../../src/fixtures/mock-api.ts';
import {
  createMockLichess,
  type LichessPlayer,
  type LichessReply,
  type MockLichess,
  type MockLichessOptions,
} from '../../src/fixtures/mock-lichess.ts';
import { answerOf, SAMPLE_API, sampleFetch } from '../../src/fixtures/sample.ts';
import { careerOf, FIXTURES } from '../../src/fixtures/standard.ts';
import { createHost, type HostEnv } from '../../src/worker/host.ts';
import { VirtualClock } from './clock.ts';

/** chess.com's public API, as the loader worker names it. The stand-in answers here. */
export const API = 'https://api.chess.com/pub';
/** Lichess, as the loader worker names it. The stand-in answers here. */
export const LICHESS = 'https://lichess.org';
/** The visitor's clock when a test starts: noon on 17 December 2026, UTC. December is still being played. */
export const NOW = Date.UTC(2026, 11, 17, 12);

export const ALL: Filters = { cls: 'all', tc: 'all', per: 'all', rated: false };

export const onChessCom = (name: string): Account => ({ site: 'chess.com', name });
export const onLichess = (name: string): Account => ({ site: 'lichess', name });

/** The 300-game fixture under another chess.com name, failing as `fault` says. */
export const like300 = (user: string, fault?: MockPlayer['fault']): MockPlayer => ({
  ...FIXTURES[300],
  career: careerOf(FIXTURES[300].spec),
  user,
  username: user,
  profile: undefined,
  fault,
});

/** One request the host's client made. */
export interface Request {
  /** When it was made, on the test's clock. */
  at: number;
  url: string;
  init: FetchInit;
}

/** One message a host sent, and when. */
export interface Posted {
  at: number;
  m: FromWorker;
}

export interface Hosted {
  send(m: ToWorker): void;
  /** Everything the host has sent, in order. */
  posted: Posted[];
  /** The clock each set of surroundings was asked for with, in order. */
  nows: number[];
}

export interface WorldOptions {
  chessCom?: readonly MockPlayer[];
  lichess?: readonly LichessPlayer[];
  /** The stand-in for Lichess, made otherwise. Its clock starts at the test's unless this says. */
  lichessOptions?: MockLichessOptions;
  /** How long an answer takes, in ms. 100 unless the test says. */
  latency?: number;
  /** How long Lichess's export takes over each line, in ms. 0: the whole export arrives at once. */
  every?: number;
  /** The browser's database. `keptStore()` unless the test says. */
  store?: Store;
  /** What the client's probe of the page's own server says, after the last request that had no answer. */
  probe?: ClientDeps['probe'];
  /**
   * What comes back from Lichess in place of the stand-in's answer: a status, with an empty body,
   * or 'network' for an answer lost on its way back. The stand-in has the request all the same, as
   * Lichess would. Undefined leaves the stand-in's answer.
   */
  lichessAnswer?: (url: string, init: FetchInit) => number | 'network' | undefined;
}

export interface World {
  clock: VirtualClock;
  store: Store;
  chessCom: MockApi;
  lichess: MockLichess;
  /** Every request the client made, in order. */
  requests: Request[];
  /**
   * What happened, in order, in every host of this world: "ask <path>" for a request, and
   * "<type> <id>" for a message a host sent.
   */
  events: string[];
  /** A host over this world: a worker. A second one over the same world is the worker of a page that was reloaded. */
  host(): Hosted;
  /** A host made as the sample's worker makes it: a career written on the spot for each lookup, kept nowhere. */
  sampleHost(): Hosted;
  /** A PGN file, as the page hands one to the worker. */
  file(text: string, name: string): File;
}

/**
 * A store in memory that stands in for the browser's database: it keeps what it is given for as
 * long as the test's world lasts, across a reload, and says that it keeps. A store from
 * `memoryStore()` alone is a browser that keeps nothing past the page, as the loader worker has
 * where the database cannot be used.
 */
export const keptStore = (): Store => ({ ...memoryStore(), kept: true });

const aborted = (): DOMException => new DOMException('The operation was aborted.', 'AbortError');

/** An address without the site's own part and the query. */
const pathOf = (url: string): string => url.replace(API, '').replace(LICHESS, '').split('?')[0];

/**
 * Lichess's export as a browser's fetch gives it: a body that arrives a line at a time (all at
 * once when `every` is 0), that fails as a dropped connection does when the stand-in says it was
 * cut, and that fails with an AbortError when the request is stopped.
 */
function streamOf(
  r: LichessReply,
  signal: AbortSignal,
  clock: VirtualClock,
  every: number,
): ReadableStream<Uint8Array> {
  const pieces = every ? r.body.split(/(?<=\n)/) : [r.body];
  const bytes = new TextEncoder();
  let next = 0;
  let timer: unknown = null;
  let over = false;
  return new ReadableStream<Uint8Array>({
    start(c) {
      signal.addEventListener('abort', () => {
        if (over) return;
        over = true;
        if (timer !== null) clock.clearTimeout(timer);
        c.error(aborted());
      });
    },
    pull(c) {
      if (over) return;
      if (next < pieces.length) {
        const piece = bytes.encode(pieces[next++]);
        if (!every) return c.enqueue(piece);
        return new Promise<void>((res) => {
          timer = clock.setTimeout(() => {
            timer = null;
            if (!over) c.enqueue(piece);
            res();
          }, every);
        });
      }
      over = true;
      if (r.cut) c.error(new TypeError('network error'));
      else c.close();
    },
  });
}

export function world(o: WorldOptions = {}): World {
  const clock = new VirtualClock(NOW);
  const store = o.store ?? keptStore();
  const chessCom = createMockApi(API, o.chessCom ?? []);
  const lichess = createMockLichess(LICHESS, o.lichess ?? [], { now: NOW, ...o.lichessOptions });
  const requests: Request[] = [];
  const events: string[] = [];
  const latency = o.latency ?? 100;
  const every = o.every ?? 0;
  const bytes = new WeakMap<Blob, Uint8Array>();
  const sleep = makeSleep({ setTimeout: clock.setTimeout, clearTimeout: clock.clearTimeout });

  /** An answer `latency` ms after the request, unless it is stopped first. */
  const later = (init: FetchInit, answer: () => Answer | 'network'): Promise<Answer> =>
    new Promise<Answer>((res, rej) => {
      if (init.signal.aborted) return rej(aborted());
      const stop = (): void => {
        clock.clearTimeout(id);
        rej(aborted());
      };
      const id = clock.setTimeout(() => {
        init.signal.removeEventListener('abort', stop);
        const a = answer();
        if (a === 'network') rej(new TypeError('Failed to fetch'));
        else res(a);
      }, latency);
      init.signal.addEventListener('abort', stop);
    });

  const written = (url: string, init: FetchInit): void => {
    requests.push({ at: clock.time, url, init });
    events.push(`ask ${pathOf(url)}`);
  };

  const fetch: Fetch = (url, init) => {
    written(url, init);
    if (url.startsWith(API + '/')) {
      const r = chessCom(new URL(url).pathname);
      return later(init, () => (r === 'network' ? r : answerOf(r)));
    }
    if (url.startsWith(LICHESS + '/')) {
      const r = lichess({ method: init.method, url, headers: init.headers, body: init.body });
      const instead = o.lichessAnswer?.(url, init);
      if (instead !== undefined)
        return later(init, () =>
          instead === 'network' ? instead : answerOf({ status: instead, headers: {}, body: '' }),
        );
      return later(init, () =>
        r === 'network'
          ? r
          : {
              ...answerOf(r),
              body: r.status === 200 && r.gamesPerSecond ? streamOf(r, init.signal, clock, every) : null,
            },
      );
    }
    return Promise.reject(new TypeError('A test reaches no other machine.'));
  };

  const surroundings = (): Omit<HostEnv, 'store' | 'client'> => ({
    now: clock.now,
    sleep,
    setTimeout: clock.setTimeout,
    clearTimeout: clock.clearTimeout,
    chessCom: API,
    lichess: LICHESS,
    read: (file, start, end) => {
      const all = bytes.get(file);
      return all
        ? Promise.resolve(all.slice(start, end).buffer)
        : Promise.reject(new Error('That is not a file of this test.'));
    },
  });

  const env: HostEnv = {
    ...surroundings(),
    store,
    client: createClient({
      fetch,
      sleep,
      policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
      probe: o.probe,
      // The turn among the browser's tabs, through the store, as the loader worker takes it: the
      // gate that a pause and a site's quiet after a 429 hold for every lookup.
      turn: leaseTurn(store, 'this-tab', clock.now, sleep),
      now: clock.now,
    }),
  };

  const hosted = (envOf: (now: number) => HostEnv): Hosted => {
    const posted: Posted[] = [];
    const nows: number[] = [];
    const send = createHost(
      (now) => {
        nows.push(now);
        return envOf(now);
      },
      (m) => {
        posted.push({ at: clock.time, m });
        events.push('id' in m ? `${m.type} ${m.id}` : m.type);
      },
    );
    return { send, posted, nows };
  };

  return {
    clock,
    store,
    chessCom,
    lichess,
    requests,
    events,
    host: () => hosted(() => env),
    // As src/worker/sample.worker.ts makes it, with the clock and the requests of this test.
    sampleHost: () =>
      hosted((now) => {
        const answer = sampleFetch(SAMPLE_API, now, (fn) => clock.setTimeout(fn, 0));
        return {
          ...surroundings(),
          store: memoryStore(),
          client: createClient({
            fetch: (url, init) => {
              written(url, init);
              return answer(url, init);
            },
            sleep,
            policy: () => CHESS_COM_POLICY,
          }),
          chessCom: SAMPLE_API,
          read: () => Promise.reject(new Error('The sample reads no files.')),
          sample: true,
        };
      }),
    file: (text, name) => {
      const f = new File([text], name);
      bytes.set(f, new TextEncoder().encode(text));
      return f;
    },
  };
}

/** The message that opens a career, on the visitor's clock. */
export const open = (
  id: number,
  career: Account[],
  now: number,
  more: { f?: Filters; force?: boolean; signedIn?: LichessSignIn } = {},
): ToWorker => ({
  type: 'open',
  id,
  career: career.map((a) => ({ ...a })),
  now,
  f: { ...(more.f ?? ALL) },
  ...(more.force ? { force: true } : {}),
  ...(more.signedIn ? { signedIn: { ...more.signedIn } } : {}),
});

export type Report = Extract<FromWorker, { type: 'report' }> & ReportParts;

/** The lines above the report, in order, with when each was sent. Only those of lookup `id`, when given. */
export const strips = (posted: readonly Posted[], id?: number): (Strip & { at: number; id: number })[] =>
  posted.flatMap(({ at, m }) =>
    m.type === 'strip' && (id === undefined || m.id === id) ? [{ ...m.strip, at, id: m.id }] : [],
  );

/** The reports, in order, with when each was sent. Only those of lookup `id`, when given. */
export const reports = (posted: readonly Posted[], id?: number): (Report & { at: number })[] =>
  posted.flatMap(({ at, m }) =>
    m.type === 'report' && (id === undefined || m.id === id) ? [{ ...m, at }] : [],
  );

/** The paths asked of chess.com and Lichess, in order, from the `from`th request on. */
export const paths = (requests: readonly Request[], from = 0): string[] =>
  requests.slice(from).map((r) => pathOf(r.url));

/** Text from the HTML the report is written in. */
export const plain = (html: string): string =>
  html
    .replace(/<[^>]*>/g, '')
    .replace(/&#39;/g, "'")
    .replace(/&quot;/g, '"')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&amp;/g, '&');

/** The headline of a report. */
export const headline = (r: { body: string }): string =>
  plain(/<h2 id="headline">(.*?)<\/h2>/.exec(r.body)?.[1] ?? '');

/** The titles of a report's cards, in order, by the card's id. */
export const cardTitles = (r: { body: string }): Record<string, string> =>
  Object.fromEntries(
    [...r.body.matchAll(/<article class="card[^"]*" id="([^"]+)"><h3>(.*?)<\/h3>/g)].map((x) => [
      x[1],
      plain(x[2]),
    ]),
  );

/** The note under a report's headline, as text: what is missing from it, and why. '' when there is none. */
export const warning = (r: { body: string }): string =>
  plain(/<p class="warn">(.*?)<\/p>/.exec(r.body)?.[1] ?? '').trim();
