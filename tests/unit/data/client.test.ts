// The polite client: one request at a time to each site, in this tab and across the browser's
// tabs; waits that double; and every way of failing told apart. A network that answers from a
// script, a clock the test moves, and a log of what happened in what order.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { pause } from '../../../src/data/breaker.ts';
import {
  CHESS_COM_POLICY,
  createClient,
  Failed,
  LICHESS_POLICY,
  LEASE_MS,
  leaseTurn,
  LOOK_MS,
  Paused,
  type Answer,
  type Client,
  type ClientDeps,
  type Fetch,
  type FetchInit,
  type Turn,
  type Waiting,
} from '../../../src/data/client.ts';
import { openStore, QUIET_MS, type Store } from '../../../src/data/store.ts';
import { BLOCKED_BODY } from '../../../src/fixtures/mock-api.ts';
import { settle, VirtualClock } from '../../support/clock.ts';
import { plainTurn } from '../../support/stand-ins.ts';

const PROFILE = 'https://api.chess.com/pub/player/someone';
const ARCHIVES = 'https://api.chess.com/pub/player/someone/games/archives';
const MONTH = 'https://api.chess.com/pub/player/someone/games/2024/03';
const EXPORT = 'https://lichess.org/api/games/user/someone';

/** An answer as fetch gives it, which counts how often its body was read. */
function answer(
  status: number,
  body = '{}',
  headers: Record<string, string> = {},
): Answer & { read: number } {
  const named = new Map(Object.entries(headers).map(([k, v]) => [k.toLowerCase(), v]));
  const a: Answer & { read: number } = {
    ok: status >= 200 && status < 300,
    status,
    headers: { get: (name) => named.get(name.toLowerCase()) ?? null },
    read: 0,
    text: () => {
      a.read++;
      return Promise.resolve(body);
    },
    body: null,
  };
  return a;
}
const ok = (data: unknown): Answer => answer(200, JSON.stringify(data));
const live = (): AbortSignal => new AbortController().signal;

/** A wait on the test's clock, which ends early when the signal is stopped. */
const clockSleep =
  (clock: VirtualClock): ClientDeps['sleep'] =>
  (ms, signal) =>
    new Promise((res, rej: (e: Error) => void) => {
      const stop = (): void => {
        clock.clearTimeout(id);
        rej(new DOMException('The wait was stopped.', 'AbortError'));
      };
      const id = clock.setTimeout(() => {
        signal.removeEventListener('abort', stop);
        res();
      }, ms);
      if (signal.aborted) stop();
      else signal.addEventListener('abort', stop);
    });

/** What the test's network does with a request: answers, drops the connection, or never says anything. */
type Reply = Answer | 'drop' | 'hang';

interface Net {
  clock: VirtualClock;
  /** What happened, in order: "fetch <url>", "wait <ms>", and what the test's own parts write. */
  log: string[];
  /** When each fetch was made, on the test's clock, and of what. */
  fetched: [number, string][];
  /** What each fetch was given, in order. */
  inits: FetchInit[];
  /** Every wait asked for, in ms. */
  waits: number[];
  deps: ClientDeps;
}

/**
 * A browser for one test. `reply` is given the address and how many times it has been asked for,
 * from 1. An answer arrives `latency` ms after it was asked for, and a request that is stopped
 * fails as a browser's would, except one that hangs.
 */
function net(
  reply: (url: string, nth: number) => Reply,
  o: { latency?: number; more?: (n: Net) => Partial<ClientDeps> } = {},
): Net {
  const clock = new VirtualClock(0);
  const times = new Map<string, number>();
  const n: Net = {
    clock,
    log: [],
    fetched: [],
    inits: [],
    waits: [],
    deps: {
      fetch: (url, init) => {
        n.inits.push(init);
        n.fetched.push([clock.time, url]);
        n.log.push(`fetch ${url}`);
        const nth = (times.get(url) ?? 0) + 1;
        times.set(url, nth);
        const r = reply(url, nth);
        return new Promise((res, rej: (e: Error) => void) => {
          if (r === 'hang') return;
          const stop = (): void => {
            clock.clearTimeout(id);
            rej(new DOMException('The request was stopped.', 'AbortError'));
          };
          const id = clock.setTimeout(() => {
            init.signal.removeEventListener('abort', stop);
            if (r === 'drop') rej(new TypeError('Failed to fetch'));
            else res(r);
          }, o.latency ?? 0);
          init.signal.addEventListener('abort', stop);
        });
      },
      sleep: (ms, signal) => {
        n.waits.push(ms);
        n.log.push(`wait ${ms}`);
        return clockSleep(clock)(ms, signal);
      },
      policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
    },
  };
  Object.assign(n.deps, o.more?.(n));
  return n;
}

/** A turn that is given at once, and writes down when it is taken and given back. */
const turns = (n: Net): Partial<ClientDeps> => ({
  turn: (host) => {
    n.log.push(`take ${host}`);
    return Promise.resolve(
      plainTurn(() => {
        n.log.push(`give ${host}`);
      }),
    );
  },
});

interface Watched<T> {
  done: boolean;
  /** When it ended, on the test's clock. */
  at?: number;
  value?: T;
  error?: unknown;
}

/** How a promise ends, caught at once so that a failure waits for the test to read it. */
function watch<T>(p: Promise<T>, clock: VirtualClock): Watched<T> {
  const w: Watched<T> = { done: false };
  void p.then(
    (value) => Object.assign(w, { done: true, at: clock.time, value }),
    (error: unknown) => Object.assign(w, { done: true, at: clock.time, error }),
  );
  return w;
}

/** Run the test's clock until nothing is left waiting, and say how the request ended. */
async function end<T>(n: Net, p: Promise<T>): Promise<Watched<T>> {
  const w = watch(p, n.clock);
  await n.clock.runAll();
  return w;
}

async function failure(n: Net, p: Promise<unknown>): Promise<Failed> {
  const w = await end(n, p);
  expect(w.error).toBeInstanceOf(Failed);
  return w.error as Failed;
}

const isStop = (e: unknown): boolean => e instanceof DOMException && e.name === 'AbortError';

describe('the waits', () => {
  it('are the ones each site asks for', () => {
    expect(CHESS_COM_POLICY).toEqual({
      retry: [1000, 2000, 4000],
      slowDown: [2000, 4000, 8000, 16000],
      least: 0,
    });
    // Lichess's minute is the least it waits after a 429, whatever Retry-After says.
    expect(LICHESS_POLICY).toEqual({ retry: [1000, 2000, 4000], slowDown: [60000], least: 60000 });
  });

  it('are chosen by the host of each address', async () => {
    const asked: string[] = [];
    const n = net(() => ok({}), {
      more: () => ({
        policy: (host) => {
          asked.push(host);
          return CHESS_COM_POLICY;
        },
      }),
    });
    const c = createClient(n.deps);
    await end(n, c.json(PROFILE, { signal: live() }));
    await end(n, c.json(EXPORT, { signal: live() }));
    await end(n, c.json('/mock-api/pub/player/someone', { signal: live() }));
    expect(asked).toEqual(['api.chess.com', 'lichess.org', '']);
  });

  it('are the same every time: nothing is drawn at random, and no clock is read', () => {
    const source = readFileSync(new URL('../../../src/data/client.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date\(\)|performance\.now/);
  });
});

describe('an answer that can be used', () => {
  it('gives the JSON of an ok answer, from one request', async () => {
    const n = net(() => ok({ username: 'someone' }));
    const w = await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(w.value).toEqual({ username: 'someone' });
    expect(n.fetched).toEqual([[0, PROFILE]]);
    expect(n.waits).toEqual([]);
  });

  it('is asked for with no referrer, no credentials, GET and no headers, and may come from the browser cache', async () => {
    const n = net(() => ok({}));
    const signal = live();
    await end(n, createClient(n.deps).json(MONTH, { signal }));
    expect(n.inits).toStrictEqual([
      {
        method: 'GET',
        headers: {},
        signal,
        cache: 'default',
        referrerPolicy: 'no-referrer',
        credentials: 'omit',
      },
    ]);
  });

  it('is checked with the server by the browser, not by a header set by hand, when it must be fresh', async () => {
    const n = net(() => ok({}));
    const signal = live();
    await end(n, createClient(n.deps).json(ARCHIVES, { signal, fresh: true }));
    expect(n.inits).toStrictEqual([
      {
        method: 'GET',
        headers: {},
        signal,
        cache: 'no-cache',
        referrerPolicy: 'no-referrer',
        credentials: 'omit',
      },
    ]);
  });

  it('is asked for with the method, headers and body given and nothing else, on every attempt', async () => {
    const n = net((_url, nth) => (nth === 1 ? answer(503) : ok({})));
    const signal = live();
    const headers = { Accept: 'application/json' };
    await end(n, createClient(n.deps).json(EXPORT, { signal, method: 'POST', headers, body: 'a,b' }));
    const init = {
      method: 'POST',
      headers: { Accept: 'application/json' },
      body: 'a,b',
      signal,
      cache: 'default',
      referrerPolicy: 'no-referrer',
      credentials: 'omit',
    };
    expect(n.inits).toStrictEqual([init, init]);
  });

  it('can be opened and read by the caller as it arrives: the client does not read its body', async () => {
    const a = answer(200, 'a stream');
    const n = net(() => a);
    const w = await end(n, createClient(n.deps).open(EXPORT, { signal: live() }));
    expect(w.value?.answer).toBe(a);
    expect(a.read).toBe(0);
  });
});

describe('a failure that trying again would not change', () => {
  it.each([404, 410])('is "not-found" for a %d, at once', async (status) => {
    const n = net(() => answer(status));
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect([e.trouble, e.status]).toEqual(['not-found', status]);
    expect(n.fetched).toHaveLength(1);
    expect(n.waits).toEqual([]);
  });

  it('is "refused" for a 403, once its body has been read for the reason', async () => {
    const a = answer(403, 'Forbidden');
    const n = net(() => a);
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect([e.trouble, e.status, a.read]).toEqual(['refused', 403, 1]);
    expect(n.fetched).toHaveLength(1);
    expect(n.waits).toEqual([]);
  });

  it('is "blocked" for chess.com\'s 403 to a client that asked too much', async () => {
    const n = net(() => answer(403, BLOCKED_BODY));
    const e = await failure(n, createClient(n.deps).json(MONTH, { signal: live() }));
    expect([e.trouble, e.status]).toEqual(['blocked', 403]);
    expect(n.fetched).toHaveLength(1);
    expect(n.waits).toEqual([]);
  });

  it('is "refused" for a 403 whose body cannot be read', async () => {
    const a = answer(403);
    a.text = () => Promise.reject(new TypeError('network error'));
    const n = net(() => a);
    const e = await failure(n, createClient(n.deps).json(MONTH, { signal: live() }));
    expect(e.trouble).toBe('refused');
    expect(n.fetched).toHaveLength(1);
  });

  it.each([400, 401, 405, 418, 451, 304, 302])('is "error" for a %d, at once', async (status) => {
    const n = net(() => answer(status));
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect([e.trouble, e.status]).toEqual(['error', status]);
    expect(n.fetched).toHaveLength(1);
    expect(n.waits).toEqual([]);
  });

  it('is an Error that names the address and the status, for whoever reads the console', async () => {
    const n = net(() => answer(404));
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(e).toBeInstanceOf(Error);
    expect(e.name).toBe('Failed');
    expect(e.message).toBe(`${PROFILE}: not found (HTTP 404).`);
  });
});

describe('a site that is busy or silent', () => {
  it('is asked again after a 429, waiting 2, 4, 8 and 16 seconds, and then is "slow-down"', async () => {
    const n = net(() => answer(429));
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect([e.trouble, e.status]).toEqual(['slow-down', 429]);
    expect(n.waits).toEqual([2000, 4000, 8000, 16000]);
    expect(n.fetched.map(([at]) => at)).toEqual([0, 2000, 6000, 14000, 30000]);
  });

  it('gives the answer that comes after a 429', async () => {
    const n = net((_url, nth) => (nth === 1 ? answer(429) : ok([1, 2])));
    const w = await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(w.value).toEqual([1, 2]);
    expect(n.waits).toEqual([2000]);
  });

  it('waits a full minute after a 429 from Lichess, once, as Lichess asks', async () => {
    const n = net(() => answer(429));
    const e = await failure(n, createClient(n.deps).json(EXPORT, { signal: live() }));
    expect(e.trouble).toBe('slow-down');
    expect(n.waits).toEqual([60000]);
    expect(n.fetched).toHaveLength(2);
  });

  it.each([
    ['7', 60_000],
    ['0', 60_000],
    ['59', 60_000],
    ['90', 90_000],
  ])(
    'never waits less than the minute Lichess asks for after a 429: a Retry-After of "%s" seconds is a wait of %d ms',
    async (value, ms) => {
      const n = net((_url, nth) => (nth === 1 ? answer(429, '', { 'Retry-After': value }) : ok({})));
      await end(n, createClient(n.deps).json(EXPORT, { signal: live() }));
      expect(n.waits).toEqual([ms]);
      expect(n.fetched.map(([at]) => at)).toEqual([0, ms]);
    },
  );

  it('waits as long as Retry-After says, for that attempt, and goes on down its list after', async () => {
    const n = net((_url, nth) => (nth === 1 ? answer(429, '', { 'Retry-After': '7' }) : answer(429)));
    await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.waits).toEqual([7000, 4000, 8000, 16000]);
  });

  it.each([
    ['300', 300_000],
    ['0', 0],
    [' 12 ', 12_000],
  ])('takes a Retry-After of "%s" seconds', async (value, ms) => {
    const n = net((_url, nth) => (nth === 1 ? answer(429, '', { 'retry-after': value }) : ok({})));
    await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.waits).toEqual([ms]);
  });

  it.each(['1.5', '-1', '+5', 'soon', '', 'Wed, 21 Oct 2026 07:28:00 GMT'])(
    'passes over a Retry-After of "%s", which is neither a whole number of seconds nor a date it has a clock to read',
    async (value) => {
      const n = net((_url, nth) => (nth === 1 ? answer(429, '', { 'Retry-After': value }) : ok({})));
      await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
      expect(n.waits).toEqual([2000]);
    },
  );

  it.each([
    ['301', 301_000],
    ['3600', 3_600_000],
    ['99999999999999999999', 1e23],
  ])(
    'ends at once after a 429 whose Retry-After of "%s" seconds is longer than the five minutes it waits at most, as "later", with the wait asked for',
    async (value, ms) => {
      const n = net(() => answer(429, '', { 'Retry-After': value }));
      const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
      expect([e.trouble, e.status, e.after]).toEqual(['later', 429, ms]);
      expect(n.fetched).toHaveLength(1);
      expect(n.waits).toEqual([]);
    },
  );

  it('reads a Retry-After given as a date by the clock it is given, and passes over one in another form', async () => {
    const at = Date.parse('Wed, 21 Oct 2026 07:27:50 GMT');
    const ask = async (value: string, now = at): Promise<Net> => {
      const n = net((_url, nth) => (nth === 1 ? answer(429, '', { 'Retry-After': value }) : ok({})), {
        more: () => ({ now: () => now }),
      });
      await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
      return n;
    };
    expect((await ask('Wed, 21 Oct 2026 07:28:00 GMT')).waits).toEqual([10_000]);
    // A date that has passed asks for no wait, as a Retry-After of 0 seconds does.
    expect((await ask('Wed, 21 Oct 2026 07:28:00 GMT', at + 60_000)).waits).toEqual([0]);
    // Older forms of the date, and dates in other zones, are not read: the client's own wait instead.
    expect((await ask('Wednesday, 21-Oct-26 07:28:00 GMT')).waits).toEqual([2000]);
    expect((await ask('Wed Oct 21 07:28:00 2026')).waits).toEqual([2000]);
    expect((await ask('Wed, 21 Oct 2026 07:28:00 +0000')).waits).toEqual([2000]);
    // More than five minutes away: "later", at once.
    const n = net(() => answer(429, '', { 'Retry-After': 'Wed, 21 Oct 2026 08:28:00 GMT' }), {
      more: () => ({ now: () => at }),
    });
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect([e.trouble, e.after]).toEqual(['later', 3_610_000]);
  });

  it('reads Retry-After only after a 429', async () => {
    const n = net((_url, nth) => (nth === 1 ? answer(503, '', { 'Retry-After': '7' }) : ok({})));
    await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.waits).toEqual([1000]);
  });

  it.each([500, 502, 503, 504, 599])(
    'is asked again after a %d, waiting 1, 2 and 4 seconds, and then is "server"',
    async (status) => {
      const n = net(() => answer(status));
      const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
      expect([e.trouble, e.status]).toEqual(['server', status]);
      expect(n.waits).toEqual([1000, 2000, 4000]);
      expect(n.fetched).toHaveLength(4);
    },
  );

  it('is asked again when the connection drops, and then is "no-answer" with no status', async () => {
    const n = net(() => 'drop');
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect([e.trouble, e.status]).toEqual(['no-answer', 0]);
    expect(n.waits).toEqual([1000, 2000, 4000]);
    expect(e.message).toBe(`${PROFILE}: no answer.`);
  });

  it('is asked again when an ok answer is not JSON, and then is "unreadable"', async () => {
    const n = net(() => answer(200, '<html>Down for maintenance</html>'));
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect([e.trouble, e.status]).toEqual(['unreadable', 200]);
    expect(n.waits).toEqual([1000, 2000, 4000]);
  });

  it('is asked again when the body of an ok answer is cut off, as a connection that dropped', async () => {
    const cut = answer(200);
    cut.text = () => Promise.reject(new TypeError('network error'));
    const n = net((_url, nth) => (nth === 1 ? cut : ok('whole')));
    const w = await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(w.value).toBe('whole');
    expect(n.waits).toEqual([1000]);
  });

  it('keeps one list of waits for a 429 and another for everything else, and fails with the last trouble', async () => {
    const script: Reply[] = [answer(503), 'drop', answer(429), answer(200, 'nope'), answer(429), 'drop'];
    const n = net((_url, nth) => script[nth - 1]);
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.waits).toEqual([1000, 2000, 2000, 4000, 4000]);
    expect([e.trouble, e.status]).toEqual(['no-answer', 0]);
    expect(n.fetched).toHaveLength(6);
  });

  it('says what it is waiting for, and for how long, before each wait', async () => {
    const script: Reply[] = [
      answer(503),
      'drop',
      answer(429, '', { 'Retry-After': '3' }),
      answer(200, '?'),
      ok({}),
    ];
    const said: Waiting[] = [];
    const n = net((_url, nth) => script[nth - 1]);
    await end(
      n,
      createClient(n.deps).json(PROFILE, {
        signal: live(),
        onWait: (w) => {
          said.push(w);
          n.log.push(`said ${w.ms}`);
        },
      }),
    );
    expect(said).toEqual([
      { trouble: 'server', ms: 1000, attempt: 1 },
      { trouble: 'no-answer', ms: 2000, attempt: 2 },
      { trouble: 'slow-down', ms: 3000, attempt: 3 },
      { trouble: 'unreadable', ms: 4000, attempt: 4 },
    ]);
    expect(n.log.filter((l) => !l.startsWith('fetch'))).toEqual([
      'said 1000',
      'wait 1000',
      'said 2000',
      'wait 2000',
      'said 3000',
      'wait 3000',
      'said 4000',
      'wait 4000',
    ]);
  });
});

describe('a connection that stays silent to the end', () => {
  const probing = (result: () => Promise<boolean>) => (n: Net) => ({
    probe: () => {
      n.log.push('probe');
      return result();
    },
  });

  it("asks the site's own server once, after the last attempt, and says that it answered", async () => {
    const n = net(() => 'drop', { more: probing(() => Promise.resolve(true)) });
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.log.slice(-2)).toEqual([`fetch ${PROFILE}`, 'probe']);
    expect(n.log.filter((l) => l === 'probe')).toHaveLength(1);
    expect([e.trouble, e.connection]).toEqual(['no-answer', true]);
    expect(e.message).toBe(`${PROFILE}: no answer, though this site's own server answered.`);
  });

  it("says that the site's own server was silent too, or failed to say", async () => {
    for (const result of [
      () => Promise.resolve(false),
      () => Promise.reject(new TypeError('Failed to fetch')),
    ]) {
      const n = net(() => 'drop', { more: probing(result) });
      const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
      expect(e.connection).toBe(false);
    }
  });

  it('does not ask when the last attempt was answered, whatever came before', async () => {
    const script: Reply[] = ['drop', 'drop', 'drop', answer(503)];
    const n = net((_url, nth) => script[nth - 1], { more: probing(() => Promise.resolve(true)) });
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(e.trouble).toBe('server');
    expect(e.connection).toBeUndefined();
    expect(n.log).not.toContain('probe');
  });

  it('does not ask when an attempt after a dropped connection is answered', async () => {
    const n = net((_url, nth) => (nth === 1 ? 'drop' : ok({})), {
      more: probing(() => Promise.resolve(true)),
    });
    await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.log).not.toContain('probe');
  });

  it('cannot say whether the connection works when there is nothing to ask', async () => {
    const n = net(() => 'drop');
    const e = await failure(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(e.connection).toBeUndefined();
  });
});

describe('a request the site takes once', () => {
  // Lichess takes the code of a sign-in once. Sent again, it is refused, and a token issued for an
  // attempt whose answer was lost would be held by nobody.
  const TOKEN = 'https://lichess.org/api/token';
  const exchange = { method: 'POST', body: 'code=liu_once', once: true } as const;

  const cut = (): Answer => {
    const a = answer(200, '{"access_token":"lio_x"}');
    a.text = () => Promise.reject(new TypeError('network error'));
    return a;
  };

  it.each<[string, () => Reply, string, number]>([
    ['a connection that drops', () => 'drop', 'no-answer', 0],
    ['an answer cut off half way', cut, 'no-answer', 0],
    ['trouble at the site', () => answer(503), 'server', 503],
    ['a 429', () => answer(429), 'slow-down', 429],
    ['an answer that is not JSON', () => answer(200, 'nope'), 'unreadable', 200],
  ])('is sent once, and fails at once after %s', async (_, reply, trouble, status) => {
    const n = net(reply);
    const e = await failure(n, createClient(n.deps).json(TOKEN, { signal: live(), ...exchange }));
    expect([e.trouble, e.status]).toEqual([trouble, status]);
    expect(n.fetched).toEqual([[0, TOKEN]]);
    expect(n.waits).toEqual([]);
  });

  it("keeps its turn as any request does, and every tab keeps Lichess's minute after a 429", async () => {
    const n = net(() => answer(429), {
      more: (n) => ({
        turn: (host) => {
          n.log.push(`take ${host}`);
          return Promise.resolve({
            ...plainTurn(() => n.log.push(`give ${host}`)),
            quiet: (ms: number) => void n.log.push(`quiet ${ms}`),
          });
        },
      }),
    });
    await failure(n, createClient(n.deps).json(TOKEN, { signal: live(), ...exchange }));
    expect(n.log).toEqual(['take lichess.org', `fetch ${TOKEN}`, 'quiet 60000', 'give lichess.org']);
  });

  /**
   * A turn lost 50 ms in, while a request is on its way, as when the browser held this tab still
   * and another tab took the site. Waited for again, it comes back at once.
   */
  const losing = (n: Net): Partial<ClientDeps> => ({
    turn: () => {
      let lost = new AbortController();
      n.clock.setTimeout(() => lost.abort(), 50);
      return Promise.resolve({
        ...plainTurn(),
        get lost() {
          return lost.signal;
        },
        ensure: () => {
          if (lost.signal.aborted) lost = new AbortController();
          return Promise.resolve();
        },
      });
    },
  });

  /**
   * An answer that arrives at once and whose body takes 100 ms, and is let go, as a browser lets
   * it go, when the request's signal is stopped.
   */
  const readSlowly =
    (n: Net): Fetch =>
    (url, init) => {
      n.fetched.push([n.clock.time, url]);
      const body = JSON.stringify({ access_token: 'lio_x' });
      const a = answer(200, body);
      a.text = () =>
        new Promise((res, rej: (e: Error) => void) => {
          const id = n.clock.setTimeout(() => res(body), 100);
          init.signal.addEventListener('abort', () => {
            n.clock.clearTimeout(id);
            rej(new DOMException('The body was let go.', 'AbortError'));
          });
        });
      return Promise.resolve(a);
    };

  const ways: [string, (n: Net) => Partial<ClientDeps>][] = [
    ['on its way', losing],
    ['while its answer is read', (n) => ({ ...losing(n), fetch: readSlowly(n) })],
  ];

  it.each(ways)(
    'is not made again when the turn is lost %s: it fails as a request that had no answer',
    async (_, more) => {
      const n = net(() => ok({ access_token: 'lio_x' }), { latency: 100, more });
      const e = await failure(n, createClient(n.deps).json(TOKEN, { signal: live(), ...exchange }));
      expect([e.trouble, e.status]).toEqual(['no-answer', 0]);
      expect(n.fetched).toEqual([[0, TOKEN]]);
    },
  );

  it.each(ways)(
    'is made again when the turn is lost %s, as before, when it is not a request the site takes once',
    async (_, more) => {
      const n = net(() => ok({ access_token: 'lio_x' }), { latency: 100, more });
      const w = await end(n, createClient(n.deps).json(TOKEN, { signal: live(), method: 'POST' }));
      expect(w.value).toEqual({ access_token: 'lio_x' });
      expect(n.fetched).toEqual([
        [0, TOKEN],
        [50, TOKEN],
      ]);
    },
  );
});

describe('one request at a time to each site', () => {
  it('sends the next request to a site only once the one before has finished, waits and all', async () => {
    const n = net((url, nth) => (url === PROFILE && nth === 1 ? answer(503) : ok(url)), { latency: 100 });
    const c = createClient(n.deps);
    const a = watch(c.json(PROFILE, { signal: live() }), n.clock);
    const b = watch(c.json(ARCHIVES, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect([a.value, b.value]).toEqual([PROFILE, ARCHIVES]);
    expect(n.fetched).toEqual([
      [0, PROFILE],
      [1100, PROFILE],
      [1200, ARCHIVES],
    ]);
    expect([a.at, b.at]).toEqual([1200, 1300]);
  });

  it('sends to two sites at once', async () => {
    const n = net((url) => ok(url), { latency: 100 });
    const c = createClient(n.deps);
    const a = watch(c.json(PROFILE, { signal: live() }), n.clock);
    const b = watch(c.json(EXPORT, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect(n.fetched).toEqual([
      [0, PROFILE],
      [0, EXPORT],
    ]);
    expect([a.at, b.at]).toEqual([100, 100]);
  });

  it('serves the requests for a site in the order they came', async () => {
    const n = net((url) => ok(url), { latency: 100 });
    const c = createClient(n.deps);
    for (const url of [MONTH, PROFILE, ARCHIVES]) watch(c.json(url, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect(n.fetched).toEqual([
      [0, MONTH],
      [100, PROFILE],
      [200, ARCHIVES],
    ]);
  });

  it('passes the site to the next request when one fails', async () => {
    const n = net((url) => (url === PROFILE ? answer(404) : ok(url)), { latency: 100 });
    const c = createClient(n.deps);
    const a = watch(c.json(PROFILE, { signal: live() }), n.clock);
    const b = watch(c.json(ARCHIVES, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect(a.error).toBeInstanceOf(Failed);
    expect(b.value).toBe(ARCHIVES);
    expect(n.fetched).toEqual([
      [0, PROFILE],
      [100, ARCHIVES],
    ]);
  });

  it('keeps a site for an opened answer until it is done, even when done is said twice', async () => {
    const n = net((url) => ok(url));
    const c = createClient(n.deps);
    const opened = watch(c.open(EXPORT, { signal: live() }), n.clock);
    await n.clock.runAll();
    const next = watch(c.json(`${EXPORT}?page=2`, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect(n.fetched).toHaveLength(1);
    expect(next.done).toBe(false);
    opened.value!.done();
    await n.clock.runAll();
    expect(n.fetched).toHaveLength(2);
    expect(next.done).toBe(true);
    // A second done() gives nothing back that is not its own: the request now in line keeps waiting.
    const holder = watch(c.open(EXPORT, { signal: live() }), n.clock);
    await n.clock.runAll();
    const third = watch(c.json(`${EXPORT}?page=3`, { signal: live() }), n.clock);
    opened.value!.done();
    await n.clock.runAll();
    expect(third.done).toBe(false);
    holder.value!.done();
    await n.clock.runAll();
    expect(third.done).toBe(true);
  });

  it('waits and tries again until an answer can be opened, and gives the site back when none can', async () => {
    const n = net((url, nth) =>
      url === EXPORT && nth === 1 ? answer(503) : url === EXPORT ? ok({}) : answer(404),
    );
    const c = createClient(n.deps);
    const opened = await end(n, c.open(EXPORT, { signal: live() }));
    expect(opened.value?.answer.status).toBe(200);
    expect(n.waits).toEqual([1000]);
    opened.value!.done();
    const missing = await failure(n, c.open(`${EXPORT}?nobody`, { signal: live() }));
    expect(missing.trouble).toBe('not-found');
    const after = await end(n, c.json(EXPORT, { signal: live() }));
    expect(after.value).toEqual({});
  });
});

describe('a hold on a site', () => {
  it('takes the site in this tab and the turn among tabs, and keeps both until it is done: a request made within it waits for neither', async () => {
    const n = net((url) => ok(url), { latency: 100, more: turns });
    const c = createClient(n.deps);
    const held = await end(n, c.hold(MONTH, live()));
    expect(n.log).toEqual(['take api.chess.com']);
    const inside = watch(c.json(MONTH, { signal: live(), within: held.value! }), n.clock);
    const outside = watch(c.json(PROFILE, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect(inside.value).toBe(MONTH);
    expect(outside.done).toBe(false);
    expect(n.log).toEqual(['take api.chess.com', `fetch ${MONTH}`]);
    held.value!.done();
    await n.clock.runAll();
    expect(outside.value).toBe(PROFILE);
    expect(n.log).toEqual([
      'take api.chess.com',
      `fetch ${MONTH}`,
      'give api.chess.com',
      'take api.chess.com',
      `fetch ${PROFILE}`,
      'give api.chess.com',
    ]);
  });

  it('waits in line behind a request that has the site, as a request does', async () => {
    const n = net((url) => ok(url), { latency: 100 });
    const c = createClient(n.deps);
    const first = watch(c.json(PROFILE, { signal: live() }), n.clock);
    const held = watch(c.hold(MONTH, live()), n.clock);
    await n.clock.runAll();
    expect([first.at, held.at]).toEqual([100, 100]);
    held.value!.done();
  });

  it('keeps the site through an answer opened within it, until the hold is done and not the answer', async () => {
    const n = net(() => ok({}), { more: turns });
    const c = createClient(n.deps);
    const held = await end(n, c.hold(EXPORT, live()));
    const opened = await end(n, c.open(EXPORT, { signal: live(), within: held.value! }));
    opened.value!.done();
    expect(n.log).toEqual(['take lichess.org', `fetch ${EXPORT}`]);
    held.value!.done();
    held.value!.done();
    expect(n.log).toEqual(['take lichess.org', `fetch ${EXPORT}`, 'give lichess.org']);
  });

  it('counts for nothing once it is done, or for another site: a request with it takes the line and the turn as any other', async () => {
    const n = net((url) => ok(url), { more: turns });
    const c = createClient(n.deps);
    const lichess = await end(n, c.hold(EXPORT, live()));
    await end(n, c.json(PROFILE, { signal: live(), within: lichess.value! }));
    expect(n.log).toEqual([
      'take lichess.org',
      'take api.chess.com',
      `fetch ${PROFILE}`,
      'give api.chess.com',
    ]);
    lichess.value!.done();
    n.log.length = 0;
    await end(n, c.json(EXPORT, { signal: live(), within: lichess.value! }));
    expect(n.log).toEqual(['take lichess.org', `fetch ${EXPORT}`, 'give lichess.org']);
  });

  it('is given back when its signal is stopped, and is stopped at once while it waits in line', async () => {
    const n = net((url) => ok(url), { latency: 100, more: turns });
    const c = createClient(n.deps);
    const stop = new AbortController();
    const held = await end(n, c.hold(MONTH, stop.signal));
    stop.abort();
    expect(n.log).toEqual(['take api.chess.com', 'give api.chess.com']);
    const first = watch(c.json(PROFILE, { signal: live() }), n.clock);
    const quit = new AbortController();
    const waiting = watch(c.hold(MONTH, quit.signal), n.clock);
    quit.abort();
    await n.clock.runAll();
    expect(isStop(waiting.error)).toBe(true);
    expect(first.value).toBe(PROFILE);
    held.value!.done();
  });
});

describe('stopping', () => {
  it('ends a request in a wait at once, and gives the site and the turn back', async () => {
    const n = net((url) => (url === PROFILE ? answer(503) : ok(url)), { more: turns });
    const c = createClient(n.deps);
    const stop = new AbortController();
    const a = watch(c.json(PROFILE, { signal: stop.signal }), n.clock);
    const b = watch(c.json(ARCHIVES, { signal: live() }), n.clock);
    n.clock.setTimeout(() => stop.abort(), 500);
    await n.clock.runAll();
    expect(a.at).toBe(500);
    expect(isStop(a.error)).toBe(true);
    expect(a.error).toBe(stop.signal.reason);
    expect(b.value).toBe(ARCHIVES);
    expect(n.fetched).toEqual([
      [0, PROFILE],
      [500, ARCHIVES],
    ]);
    expect(n.log).toEqual([
      'take api.chess.com',
      `fetch ${PROFILE}`,
      'wait 1000',
      'give api.chess.com',
      'take api.chess.com',
      `fetch ${ARCHIVES}`,
      'give api.chess.com',
    ]);
  });

  it('ends a request in a fetch at once, even a fetch that would never end, and gives the site and the turn back', async () => {
    const n = net((url) => (url === PROFILE ? 'hang' : ok(url)), { more: turns });
    const c = createClient(n.deps);
    const stop = new AbortController();
    const a = watch(c.json(PROFILE, { signal: stop.signal }), n.clock);
    const b = watch(c.json(ARCHIVES, { signal: live() }), n.clock);
    n.clock.setTimeout(() => stop.abort(), 500);
    await n.clock.runAll();
    expect(a.at).toBe(500);
    expect(isStop(a.error)).toBe(true);
    expect(b.at).toBe(500);
    expect(n.log).toEqual([
      'take api.chess.com',
      `fetch ${PROFILE}`,
      'give api.chess.com',
      'take api.chess.com',
      `fetch ${ARCHIVES}`,
      'give api.chess.com',
    ]);
  });

  it('ends a request at once while its body is read', async () => {
    const slow = answer(200);
    slow.text = () => new Promise(() => undefined);
    const n = net((url) => (url === PROFILE ? slow : ok(url)));
    const c = createClient(n.deps);
    const stop = new AbortController();
    const a = watch(c.json(PROFILE, { signal: stop.signal }), n.clock);
    const b = watch(c.json(ARCHIVES, { signal: live() }), n.clock);
    n.clock.setTimeout(() => stop.abort(), 500);
    await n.clock.runAll();
    expect([a.at, isStop(a.error), b.at, b.value]).toEqual([500, true, 500, ARCHIVES]);
  });

  it("ends a request at once while the site's own server is asked about the connection", async () => {
    const n = net(() => 'drop', { more: () => ({ probe: () => new Promise<boolean>(() => undefined) }) });
    const stop = new AbortController();
    const a = watch(createClient(n.deps).json(PROFILE, { signal: stop.signal }), n.clock);
    await n.clock.runAll();
    expect(a.done).toBe(false);
    stop.abort();
    await settle();
    expect(isStop(a.error)).toBe(true);
  });

  it('takes a request out of line at once, and leaves the line behind it as it was', async () => {
    const n = net((url) => ok(url), { latency: 100 });
    const c = createClient(n.deps);
    const stop = new AbortController();
    const a = watch(c.json(PROFILE, { signal: live() }), n.clock);
    const b = watch(c.json(ARCHIVES, { signal: stop.signal }), n.clock);
    const d = watch(c.json(MONTH, { signal: live() }), n.clock);
    n.clock.setTimeout(() => stop.abort(), 50);
    await n.clock.runAll();
    expect([b.at, isStop(b.error)]).toEqual([50, true]);
    expect([a.at, d.at]).toEqual([100, 200]);
    expect(n.fetched).toEqual([
      [0, PROFILE],
      [100, MONTH],
    ]);
  });

  it('sends nothing, and takes no turn, for a request stopped before it began', async () => {
    const n = net(() => ok({}), { more: turns });
    const stop = new AbortController();
    stop.abort();
    const w = await end(n, createClient(n.deps).json(PROFILE, { signal: stop.signal }));
    expect(isStop(w.error)).toBe(true);
    expect(n.log).toEqual([]);
  });

  it('ends with an AbortError whatever reason the signal was given', async () => {
    const n = net(() => answer(503));
    const stop = new AbortController();
    const a = watch(createClient(n.deps).json(PROFILE, { signal: stop.signal }), n.clock);
    n.clock.setTimeout(() => stop.abort('enough'), 500);
    await n.clock.runAll();
    expect(isStop(a.error)).toBe(true);
  });

  it('gives the site back when an opened answer is stopped before it is done', async () => {
    const n = net((url) => ok(url));
    const c = createClient(n.deps);
    const stop = new AbortController();
    const opened = await end(n, c.open(EXPORT, { signal: stop.signal }));
    expect(opened.value?.answer.status).toBe(200);
    const next = watch(c.json(`${EXPORT}?page=2`, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect(next.done).toBe(false);
    stop.abort();
    await n.clock.runAll();
    expect(next.value).toBe(`${EXPORT}?page=2`);
  });
});

describe('taking turns with other tabs', () => {
  it('takes the turn once for a request, and keeps it through the waits until the request ends', async () => {
    const n = net((_url, nth) => (nth === 1 ? answer(503) : ok({})), { more: turns });
    await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.log).toEqual([
      'take api.chess.com',
      `fetch ${PROFILE}`,
      'wait 1000',
      `fetch ${PROFILE}`,
      'give api.chess.com',
    ]);
  });

  it('keeps the turn through a 429 and its wait, so that no other tab asks the site meanwhile', async () => {
    const n = net((_url, nth) => (nth === 1 ? answer(429) : ok({})), { more: turns });
    await end(n, createClient(n.deps).json(PROFILE, { signal: live() }));
    expect(n.log).toEqual([
      'take api.chess.com',
      `fetch ${PROFILE}`,
      'wait 2000',
      `fetch ${PROFILE}`,
      'give api.chess.com',
    ]);
  });

  it.each([
    // chess.com's own waits, or the one its Retry-After asks for, and none after the last 429.
    [
      'chess.com',
      PROFILE,
      [answer(429), answer(429, '', { 'Retry-After': '30' })],
      [2000, 30_000, 8000, 16_000],
    ],
    // Lichess's minute at the least, after every 429, the last included.
    ['Lichess', EXPORT, [answer(429, '', { 'Retry-After': '5' })], [60_000, 60_000]],
  ])(
    'tells every tab to keep quiet after each 429 from %s, for as long as this tab waits, and for the least the site asks after the last',
    async (_, url, first, quiets) => {
      const n = net((_url, nth) => first[nth - 1] ?? answer(429), {
        more: (n) => ({
          turn: () =>
            Promise.resolve({ ...plainTurn(), quiet: (ms: number) => void n.log.push(`quiet ${ms}`) }),
        }),
      });
      await failure(n, createClient(n.deps).json(url, { signal: live() }));
      expect(n.log.filter((l) => l.startsWith('quiet'))).toEqual(quiets.map((ms) => `quiet ${ms}`));
    },
  );

  it('tells every tab to keep quiet for the least the site asks, when a 429 asks for a wait longer than it makes', async () => {
    const n = net(() => answer(429, '', { 'Retry-After': '3600' }), {
      more: (n) => ({
        turn: () =>
          Promise.resolve({ ...plainTurn(), quiet: (ms: number) => void n.log.push(`quiet ${ms}`) }),
      }),
    });
    expect((await failure(n, createClient(n.deps).json(EXPORT, { signal: live() }))).trouble).toBe('later');
    expect(n.log.filter((l) => l.startsWith('quiet'))).toEqual(['quiet 60000']);
  });

  it('keeps the turn of an opened answer until it is done', async () => {
    const n = net(() => ok({}), { more: turns });
    const opened = await end(n, createClient(n.deps).open(EXPORT, { signal: live() }));
    expect(n.log).toEqual(['take lichess.org', `fetch ${EXPORT}`]);
    opened.value!.done();
    opened.value!.done();
    expect(n.log).toEqual(['take lichess.org', `fetch ${EXPORT}`, 'give lichess.org']);
  });

  it('sends nothing until the turn comes', async () => {
    let give: (turn: Turn) => void = () => undefined;
    const n = net(() => ok({}), {
      more: (n) => ({
        turn: () => {
          n.log.push('asked for the turn');
          return new Promise((res) => (give = res));
        },
      }),
    });
    const w = watch(createClient(n.deps).json(PROFILE, { signal: live() }), n.clock);
    await n.clock.runAll();
    expect(n.log).toEqual(['asked for the turn']);
    give(plainTurn(() => n.log.push('given back')));
    await n.clock.runAll();
    expect(w.value).toEqual({});
    expect(n.log).toEqual(['asked for the turn', `fetch ${PROFILE}`, 'given back']);
  });

  it('stops at once while waiting for the turn, and gives the turn straight back if it comes after', async () => {
    let give: (turn: Turn) => void = () => undefined;
    const n = net(() => ok({}), {
      more: () => ({ turn: () => new Promise((res) => (give = res)) }),
    });
    const stop = new AbortController();
    const w = watch(createClient(n.deps).json(PROFILE, { signal: stop.signal }), n.clock);
    await n.clock.runAll();
    stop.abort();
    await settle();
    expect(isStop(w.error)).toBe(true);
    give(plainTurn(() => n.log.push('given back')));
    await settle();
    expect(n.log).toEqual(['given back']);
  });
});

describe('the lease, between two tabs of one browser', () => {
  /** Two tabs, each with a connection of its own to one database, on one clock. */
  async function tabs(): Promise<{ clock: VirtualClock; a: Store; b: Store }> {
    const idb = new IDBFactory();
    const a = await openStore({ indexedDB: idb, IDBKeyRange });
    const b = await openStore({ indexedDB: idb, IDBKeyRange });
    return { clock: new VirtualClock(0), a, b };
  }

  it('makes one tab wait while the other holds the lease, and hands it over when it is given back', async () => {
    const { clock, a, b } = await tabs();
    const turnA = leaseTurn(a, 'tab-a', clock.now, clockSleep(clock));
    const turnB = leaseTurn(b, 'tab-b', clock.now, clockSleep(clock));
    const giveA = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(0);
    expect(giveA.done).toBe(true);
    const tookB = watch(turnB('api.chess.com', live(), {}), clock);
    const otherSite = watch(turnB('lichess.org', live(), {}), clock);
    await clock.advance(5000);
    expect(tookB.done).toBe(false);
    expect(otherSite.done).toBe(true);
    giveA.value!.give();
    // A tab that waits looks again every LOOK_MS.
    await clock.advance(LOOK_MS);
    expect(tookB.at).toBe(5000 + LOOK_MS);
    // And now tab A waits for tab B.
    const againA = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(3000);
    expect(againA.done).toBe(false);
    tookB.value!.give();
    await clock.advance(LOOK_MS);
    expect(againA.at).toBe(8000 + 2 * LOOK_MS);
    againA.value!.give();
    otherSite.value!.give();
    await clock.runAll();
  });

  it('looks again five times a second while it waits', () => {
    expect(LOOK_MS).toBe(200);
  });

  it('takes turns: a tab that gives the lease back and asks again goes behind the tab that was waiting', async () => {
    const { clock, a, b } = await tabs();
    const told: Waiting[] = [];
    const turnA = leaseTurn(a, 'tab-a', clock.now, clockSleep(clock));
    const turnB = leaseTurn(b, 'tab-b', clock.now, clockSleep(clock));
    const first = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(0);
    const tookB = watch(turnB('api.chess.com', live(), { onWait: (w) => told.push(w) }), clock);
    await clock.advance(1000);
    // Tab A gives its turn back and asks for the next at once, as a tab does between two months.
    first.value!.give();
    const second = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(LOOK_MS);
    expect(tookB.done).toBe(true);
    expect(second.done).toBe(false);
    // Said once, however often it looked: another tab has the site, for as long as its request lasts.
    expect(told).toEqual([{ trouble: 'tab', ms: 0, attempt: 0 }]);
    tookB.value!.give();
    await clock.advance(LOOK_MS);
    expect(second.done).toBe(true);
    second.value!.give();
    await clock.runAll();
  });

  it('tells the tab that has the turn whether another is waiting for it, from the next renewal', async () => {
    const { clock, a, b } = await tabs();
    const turnA = leaseTurn(a, 'tab-a', clock.now, clockSleep(clock));
    const turnB = leaseTurn(b, 'tab-b', clock.now, clockSleep(clock));
    const tookA = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(0);
    expect(tookA.value!.wanted).toBe(false);
    const tookB = watch(turnB('api.chess.com', live(), {}), clock);
    await clock.advance(LEASE_MS / 3 - 1);
    expect(tookA.value!.wanted).toBe(false);
    await clock.advance(1);
    expect(tookA.value!.wanted).toBe(true);
    tookA.value!.give();
    await clock.advance(LOOK_MS);
    expect(tookB.value!.wanted).toBe(false);
    tookB.value!.give();
    await clock.runAll();
  });

  it('keeps every tab from the site while it is quiet after a 429, and gives the turn to the first in line when the quiet ends', async () => {
    const { clock, a, b } = await tabs();
    const told: Waiting[] = [];
    const turnA = leaseTurn(a, 'tab-a', clock.now, clockSleep(clock));
    const turnB = leaseTurn(b, 'tab-b', clock.now, clockSleep(clock));
    const tookA = watch(turnA('lichess.org', live(), {}), clock);
    await clock.advance(0);
    // Lichess answered 429: no tab asks it for a minute, this one included, even once it gives its turn back.
    tookA.value!.quiet(60_000);
    tookA.value!.give();
    await clock.advance(0);
    const tookB = watch(turnB('lichess.org', live(), { onWait: (w) => told.push(w) }), clock);
    const againA = watch(turnA('lichess.org', live(), {}), clock);
    await clock.advance(60_000 - 1);
    expect([tookB.done, againA.done]).toEqual([false, false]);
    expect(told).toEqual([{ trouble: 'quiet', ms: 60_000, attempt: 0 }]);
    await clock.advance(1);
    expect([tookB.at, againA.done]).toEqual([60_000, false]);
    tookB.value!.give();
    await clock.advance(LOOK_MS);
    expect(againA.done).toBe(true);
    againA.value!.give();
    await clock.runAll();
  });

  it('keeps the later of two quiets, and believes none longer than five minutes', async () => {
    const { clock, a } = await tabs();
    await a.quiet('lichess.org', 0, 60_000);
    await a.quiet('lichess.org', 0, 30_000);
    expect(await a.lease('lichess.org', 'tab-a', 0, LEASE_MS)).toEqual({
      mine: false,
      quiet: 60_000,
      wanted: false,
    });
    await a.release('lichess.org', 'tab-a');
    // A quiet that ends after five minutes from now was written by a clock ahead of this one, or by
    // another script: believed, it could keep every tab from the site for good.
    await a.quiet('api.chess.com', 0, QUIET_MS + 1);
    expect(await a.lease('api.chess.com', 'tab-a', 0, LEASE_MS)).toMatchObject({ mine: true });
    await clock.runAll();
  });

  it('refuses the turn at a site that a tab has paused, saying the pause, unless the request is the visitor’s sign-in', async () => {
    const { clock, a, b } = await tabs();
    await pause(b, 'chess.com', 'blocked', 0);
    const turnA = leaseTurn(a, 'tab-a', clock.now, clockSleep(clock));
    const refused = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(0);
    expect(refused.error).toBeInstanceOf(Paused);
    expect((refused.error as Paused).pause).toEqual({ until: 60 * 60 * 1000, why: 'blocked' });
    // Nothing of tab A's is left holding the site.
    expect(await b.lease('api.chess.com', 'tab-b', 0, LEASE_MS)).toMatchObject({ mine: true });
    await b.release('api.chess.com', 'tab-b');
    const signIn = watch(turnA('api.chess.com', live(), { whilePaused: true }), clock);
    await clock.advance(0);
    expect(signIn.done && !signIn.error).toBe(true);
    signIn.value!.give();
    // Lichess is not paused.
    const other = watch(turnA('lichess.org', live(), {}), clock);
    await clock.advance(0);
    expect(other.done && !other.error).toBe(true);
    other.value!.give();
    await clock.runAll();
  });

  it('loses the turn to a tab that took the lease while this one was held still, lets go of the request on its way, and makes it again at its next turn', async () => {
    const { clock, a, b } = await tabs();
    // The browser holds tab A still until 30 s: none of its timers fires before then.
    const still = 30_000;
    const late: ClientDeps['sleep'] = (ms, signal) =>
      clockSleep(clock)(Math.max(ms, still - clock.time), signal);
    const sent: [string, number][] = [];
    const slow: Fetch = (url, init) =>
      new Promise((res, rej: (e: Error) => void) => {
        sent.push([url, clock.time]);
        const id = clock.setTimeout(() => res(ok(url)), 60_000);
        init.signal.addEventListener('abort', () => {
          clock.clearTimeout(id);
          rej(new DOMException('The request was stopped.', 'AbortError'));
        });
      });
    const tabA = createClient({
      fetch: slow,
      sleep: clockSleep(clock),
      policy: () => CHESS_COM_POLICY,
      turn: leaseTurn(a, 'tab-a', clock.now, late),
    });
    const waits: Waiting[] = [];
    const asked = watch(tabA.json(PROFILE, { signal: live(), onWait: (w) => waits.push(w) }), clock);
    await clock.advance(0);
    // Tab B takes the site once tab A's lease has run out unrenewed.
    const tookB = watch(
      leaseTurn(b, 'tab-b', clock.now, clockSleep(clock))('api.chess.com', live(), {}),
      clock,
    );
    await clock.advance(LEASE_MS);
    expect(tookB.at).toBe(LEASE_MS);
    // At 30 s tab A renews, finds the lease is tab B's, and lets its request go, sending nothing more.
    await clock.advance(still - LEASE_MS);
    await clock.advance(10_000);
    expect(sent).toEqual([[PROFILE, 0]]);
    expect(waits).toEqual([{ trouble: 'tab', ms: 0, attempt: 0 }]);
    // Tab B gives its turn back at 40 s: tab A takes it, and makes the same request again.
    tookB.value!.give();
    await clock.runAll();
    expect(sent).toEqual([
      [PROFILE, 0],
      [PROFILE, 40_000 + LOOK_MS],
    ]);
    expect(asked.value).toBe(PROFILE);
  });

  it('renews before it asks again when a renewal is overdue, as in a tab the browser held still during a wait, so that it never asks while another tab does', async () => {
    const { clock, a, b } = await tabs();
    // The browser holds tab A still from 5.5 s to 30 s: its timers due in that time fire at 30 s,
    // in the order they were set.
    const still: ClientDeps['sleep'] = (ms, signal) =>
      clockSleep(clock)(clock.time + ms > 5500 ? Math.max(ms, 30_000 - clock.time) : ms, signal);
    const asking: { tab: string; from: number; to?: number }[] = [];
    const tab = (store: Store, name: string, sleep: ClientDeps['sleep'], latency: number): Client => {
      let n = 0;
      return createClient({
        fetch: (url, init) =>
          new Promise((res, rej: (e: Error) => void) => {
            const r: { tab: string; from: number; to?: number } = { tab: name, from: clock.time };
            asking.push(r);
            // Tab A's first answer is a 503.
            const status = name === 'tab-a' && ++n === 1 ? 503 : 200;
            const id = clock.setTimeout(() => {
              r.to = clock.time;
              res(status === 200 ? ok(url) : answer(status));
            }, latency);
            init.signal.addEventListener('abort', () => {
              if (r.to !== undefined) return;
              clock.clearTimeout(id);
              r.to = clock.time;
              rej(new DOMException('The request was stopped.', 'AbortError'));
            });
          }),
        sleep,
        policy: () => CHESS_COM_POLICY,
        turn: leaseTurn(store, name, clock.now, sleep),
      });
    };
    // Tab A's 503 comes at 4.9 s, and it waits a second before it asks again: until 30 s.
    const asked = [watch(tab(a, 'tab-a', still, 4900).json(PROFILE, { signal: live() }), clock)];
    await clock.advance(1000);
    // Tab B takes the site once tab A's lease has run out unrenewed, at 20 s, and is answered at 40 s.
    asked.push(watch(tab(b, 'tab-b', clockSleep(clock), 20_000).json(ARCHIVES, { signal: live() }), clock));
    await clock.runAll();
    expect(asked.map((w) => w.value)).toEqual([PROFILE, ARCHIVES]);
    // At 30 s tab A renews before it asks again, finds that the lease is tab B's, and waits its turn.
    expect(asking).toEqual([
      { tab: 'tab-a', from: 0, to: 4900 },
      { tab: 'tab-b', from: 20_000, to: 40_000 },
      { tab: 'tab-a', from: 40_000, to: 44_900 },
    ]);
  });

  it('lets the other tab take a lease that has run out, when the tab that held it went quiet', async () => {
    const { clock, a, b } = await tabs();
    // Tab A takes the lease, and then its timers stop, as in a tab the browser has frozen.
    const frozen: ClientDeps['sleep'] = () => new Promise(() => undefined);
    const turnA = leaseTurn(a, 'tab-a', clock.now, frozen);
    const turnB = leaseTurn(b, 'tab-b', clock.now, clockSleep(clock));
    watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(0);
    const tookB = watch(turnB('api.chess.com', live(), {}), clock);
    await clock.advance(LEASE_MS - 1000);
    expect(tookB.done).toBe(false);
    await clock.advance(1000);
    expect(tookB.at).toBe(LEASE_MS);
    tookB.value!.give();
    await clock.runAll();
  });

  it('believes no lease, and no place in the line, for longer than one it would write itself: left by a clock a day ahead, they hold the site 15 seconds and not a day', async () => {
    // Written by tabs whose clock is a day ahead of this one, which then closed without a word:
    // believed, they would keep every other tab from the site for a day.
    const { clock, a, b } = await tabs();
    const ahead = 24 * 60 * 60 * 1000;
    expect(await b.lease('api.chess.com', 'tab-x', ahead, ahead + LEASE_MS)).toMatchObject({ mine: true });
    expect(await b.lease('api.chess.com', 'tab-y', ahead, ahead + LEASE_MS)).toMatchObject({ mine: false });
    const turnA = leaseTurn(a, 'tab-a', clock.now, clockSleep(clock));
    const took = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(LEASE_MS - 1);
    expect(took.done).toBe(false);
    await clock.advance(1);
    expect(took.at).toBe(LEASE_MS);
    took.value!.give();
    await clock.runAll();
  });

  it('keeps the turn of a tab whose request is on its way when the clock steps back, so that no other tab asks meanwhile', async () => {
    const { clock, a, b } = await tabs();
    // The visitor's clock, which a correction steps back two seconds half a second in.
    let offset = Date.UTC(2026, 11, 17, 12);
    const now = (): number => clock.time + offset;
    const asking: [string, number, number][] = [];
    const tab = (store: Store, name: string) =>
      createClient({
        fetch: (url) =>
          new Promise((res) => {
            const from = clock.time;
            clock.setTimeout(() => {
              asking.push([name, from, clock.time]);
              res(ok(url));
            }, 3000);
          }),
        sleep: clockSleep(clock),
        policy: () => CHESS_COM_POLICY,
        turn: leaseTurn(store, name, now, clockSleep(clock)),
      });
    const asked = [watch(tab(a, 'tab-a').json(PROFILE, { signal: live() }), clock)];
    await clock.advance(100);
    asked.push(watch(tab(b, 'tab-b').json(ARCHIVES, { signal: live() }), clock));
    await clock.advance(400);
    offset -= 2000;
    await clock.runAll();
    expect(asked.map((w) => w.value)).toEqual([PROFILE, ARCHIVES]);
    // Tab B, which looks every 200 ms from 100 ms, asks at its first look once tab A's answer has
    // come, and not while it is on its way.
    expect(asking).toEqual([
      ['tab-a', 0, 3000],
      ['tab-b', 3100, 6100],
    ]);
  });

  it('holds a lease for 15 seconds unless it is renewed', () => {
    // Step 3 shortened it from 30 seconds: a page that closes or reloads gives its turn back at once
    // (the "gone" message), and this is how long a tab that went without a word holds a site up.
    expect(LEASE_MS).toBe(15_000);
  });

  it('renews the lease every five seconds while it is held, and no longer once it is given back', async () => {
    const { clock, a, b } = await tabs();
    const leases: [number, number][] = [];
    const counted: Pick<Store, 'lease' | 'release' | 'quiet' | 'get'> = {
      lease: (site, tab, now, until) => {
        leases.push([now, until]);
        return a.lease(site, tab, now, until);
      },
      release: (site, tab) => a.release(site, tab),
      quiet: (site, now, until) => a.quiet(site, now, until),
      get: (key) => a.get(key),
    };
    const turnA = leaseTurn(counted, 'tab-a', clock.now, clockSleep(clock));
    const turnB = leaseTurn(b, 'tab-b', clock.now, clockSleep(clock));
    const giveA = watch(turnA('lichess.org', live(), {}), clock);
    await clock.advance(0);
    const tookB = watch(turnB('lichess.org', live(), {}), clock);
    await clock.advance(100_000);
    expect(tookB.done).toBe(false);
    expect(leases).toEqual(Array.from({ length: 21 }, (_, i) => [i * 5_000, i * 5_000 + LEASE_MS]));
    giveA.value!.give();
    await clock.advance(LOOK_MS);
    expect(tookB.at).toBe(100_000 + LOOK_MS);
    await clock.advance(50_000);
    expect(leases).toHaveLength(21);
    tookB.value!.give();
    await clock.runAll();
  });

  it('keeps two tabs from asking one site at the same moment', async () => {
    const { clock, a, b } = await tabs();
    const asking: [string, number, number][] = [];
    const tab = (store: Store, name: string) =>
      createClient({
        fetch: (url) =>
          new Promise((res) => {
            const from = clock.time;
            clock.setTimeout(() => {
              asking.push([name, from, clock.time]);
              res(url === MONTH && from < 1000 ? answer(503) : ok(url));
            }, 300);
          }),
        sleep: clockSleep(clock),
        policy: () => CHESS_COM_POLICY,
        turn: leaseTurn(store, name, clock.now, clockSleep(clock)),
      });
    const ta = tab(a, 'tab-a');
    const tb = tab(b, 'tab-b');
    const all = [
      ta.json(PROFILE, { signal: live() }),
      tb.json(PROFILE, { signal: live() }),
      ta.json(MONTH, { signal: live() }),
      tb.json(ARCHIVES, { signal: live() }),
    ].map((p) => watch(p, clock));
    await clock.runAll();
    expect(all.map((w) => w.done && !w.error)).toEqual([true, true, true, true]);
    asking.sort((x, y) => x[1] - y[1]);
    expect(asking.length).toBeGreaterThanOrEqual(4);
    for (let i = 1; i < asking.length; i++) expect(asking[i][1]).toBeGreaterThanOrEqual(asking[i - 1][2]);
    expect(new Set(asking.map(([name]) => name))).toEqual(new Set(['tab-a', 'tab-b']));
  });

  it('gives up the lease at once when it is stopped while waiting for it', async () => {
    const { clock, a, b } = await tabs();
    const turnA = leaseTurn(a, 'tab-a', clock.now, clockSleep(clock));
    const turnB = leaseTurn(b, 'tab-b', clock.now, clockSleep(clock));
    const giveA = watch(turnA('api.chess.com', live(), {}), clock);
    await clock.advance(0);
    const stop = new AbortController();
    const tookB = watch(turnB('api.chess.com', stop.signal, {}), clock);
    await clock.advance(2500);
    stop.abort();
    await settle();
    expect(isStop(tookB.error)).toBe(true);
    giveA.value!.give();
    await clock.runAll();
    // Nothing of tab B's is left holding the site, nor waiting for it ahead of another tab.
    expect(await a.lease('api.chess.com', 'tab-c', clock.time, clock.time + 1)).toMatchObject({ mine: true });
  });

  it('lets a request go ahead when the store cannot keep the lease', async () => {
    const clock = new VirtualClock(0);
    const full = (): Promise<never> =>
      Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError'));
    const broken: Pick<Store, 'lease' | 'release' | 'quiet' | 'get'> = {
      lease: full,
      release: full,
      quiet: full,
      get: full,
    };
    const give = watch(
      leaseTurn(broken, 'tab-a', clock.now, clockSleep(clock))('api.chess.com', live(), {}),
      clock,
    );
    await clock.advance(0);
    expect(give.done && !give.error).toBe(true);
    give.value!.quiet(60_000);
    give.value!.give();
    await clock.runAll();
  });
});
