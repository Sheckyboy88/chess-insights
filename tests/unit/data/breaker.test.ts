// The circuit breaker: once a site has refused this browser, kept telling it to slow down, or
// stopped answering, it is asked nothing more until a pause has passed, in every tab and after a
// reload. A pause is set from the trouble a source ends with, and only the visitor's "Try now" ends
// it early.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { PAUSE_CAP, PAUSE_MS, pause, pauseOn, unpause, type Pause } from '../../../src/data/breaker.ts';
import { syncChessCom } from '../../../src/data/chesscom.ts';
import { LICHESS, syncLichess } from '../../../src/data/lichess.ts';
import type { Outcome } from '../../../src/data/source.ts';
import { memoryStore, openStore, type Store } from '../../../src/data/store.ts';
import { lichessPlayers, mockPlayers } from '../../../src/fixtures/dev-server.ts';
import { createMockApi } from '../../../src/fixtures/mock-api.ts';
import { createMockLichess } from '../../../src/fixtures/mock-lichess.ts';
import { FIXTURE_NOW } from '../../../src/fixtures/standard.ts';
import { account } from '../../support/archives.ts';
import { CHESS_COM, ended, standIns, told } from '../../support/stand-ins.ts';

const NOW = FIXTURE_NOW;
const MINUTE = 60 * 1000;
const disk = (idb: IDBFactory): Promise<Store> => openStore({ indexedDB: idb, IDBKeyRange });

describe('how long a site is paused', () => {
  it('is an hour after a block or a refusal, ten minutes after it kept saying to slow down or asked for a longer wait than the client makes, five after other trouble, and no time after "not found"', async () => {
    const lengths: Record<Pause, number> = {
      blocked: 60 * MINUTE,
      refused: 60 * MINUTE,
      'slow-down': 10 * MINUTE,
      later: 10 * MINUTE,
      twice: 5 * MINUTE,
      server: 5 * MINUTE,
      error: 5 * MINUTE,
      'no-answer': 5 * MINUTE,
      unreadable: 5 * MINUTE,
      'not-found': 0,
    };
    expect(PAUSE_MS).toEqual(lengths);
    for (const [why, ms] of Object.entries(lengths) as [Pause, number][]) {
      const store = memoryStore();
      expect(await pause(store, 'chess.com', why, NOW)).toEqual({ until: NOW + ms, why });
      expect(await pauseOn(store, 'chess.com', NOW)).toEqual(ms ? { until: NOW + ms, why } : null);
    }
  });

  it('lasts as long as the site asked, when that is longer, and an hour at the most', async () => {
    const store = memoryStore();
    expect(await pause(store, 'chess.com', 'later', NOW, { least: 30 * MINUTE })).toEqual({
      until: NOW + 30 * MINUTE,
      why: 'later',
    });
    // Shorter than the pause for its kind: the pause for its kind.
    expect(await pause(store, 'chess.com', 'later', NOW, { least: MINUTE })).toEqual({
      until: NOW + 10 * MINUTE,
      why: 'later',
    });
    // A day: an hour, after which the site is asked again, once, at the visitor's next lookup.
    expect(await pause(store, 'chess.com', 'later', NOW, { least: 24 * 60 * MINUTE })).toEqual({
      until: NOW + PAUSE_CAP,
      why: 'later',
    });
    expect(PAUSE_CAP).toBe(60 * MINUTE);
    expect(await pauseOn(store, 'chess.com', NOW + PAUSE_CAP - 1)).toMatchObject({ why: 'later' });
    expect(await pauseOn(store, 'chess.com', NOW + PAUSE_CAP)).toBeNull();
  });

  it('keeps the status of an error, for the page to name it', async () => {
    const store = memoryStore();
    expect(await pause(store, 'chess.com', 'error', NOW, { status: 400 })).toEqual({
      until: NOW + 5 * MINUTE,
      why: 'error',
      status: 400,
    });
    expect(await pauseOn(store, 'chess.com', NOW)).toEqual({
      until: NOW + 5 * MINUTE,
      why: 'error',
      status: 400,
    });
    // A status that is not one is not read.
    for (const status of [99, 600, 400.5, '400', null]) {
      await store.set('breaker|chess.com', { until: NOW + MINUTE, why: 'error', status });
      expect(await pauseOn(store, 'chess.com', NOW)).toEqual({ until: NOW + MINUTE, why: 'error' });
    }
  });

  it('runs to its last millisecond and is over at the moment it ends', async () => {
    const store = memoryStore();
    await pause(store, 'lichess', 'slow-down', NOW);
    expect(await pauseOn(store, 'lichess', NOW + 10 * MINUTE - 1)).toEqual({
      until: NOW + 10 * MINUTE,
      why: 'slow-down',
    });
    expect(await pauseOn(store, 'lichess', NOW + 10 * MINUTE)).toBeNull();
  });
});

describe('where a pause holds', () => {
  it('in every tab, and after a reload: it is kept in the browser’s store', async () => {
    const idb = new IDBFactory();
    await pause(await disk(idb), 'chess.com', 'blocked', NOW);
    // Another tab, or the same page reloaded: a connection of its own to the same database.
    expect(await pauseOn(await disk(idb), 'chess.com', NOW + 59 * MINUTE)).toEqual({
      until: NOW + 60 * MINUTE,
      why: 'blocked',
    });
  });

  it('on its own site only', async () => {
    const store = memoryStore();
    await pause(store, 'chess.com', 'blocked', NOW);
    expect(await pauseOn(store, 'lichess', NOW)).toBeNull();
    await pause(store, 'lichess', 'no-answer', NOW);
    expect(await pauseOn(store, 'chess.com', NOW)).toMatchObject({ why: 'blocked' });
    expect(await pauseOn(store, 'lichess', NOW)).toMatchObject({ why: 'no-answer' });
  });

  it('until the visitor asks to try now, which ends it in every tab', async () => {
    const idb = new IDBFactory();
    await pause(await disk(idb), 'chess.com', 'blocked', NOW);
    await unpause(await disk(idb), 'chess.com');
    expect(await pauseOn(await disk(idb), 'chess.com', NOW)).toBeNull();
  });

  it('as the latest pause says: a later one takes the place of the one before', async () => {
    const store = memoryStore();
    await pause(store, 'chess.com', 'blocked', NOW);
    await pause(store, 'chess.com', 'server', NOW + MINUTE);
    expect(await pauseOn(store, 'chess.com', NOW + MINUTE)).toEqual({
      until: NOW + 6 * MINUTE,
      why: 'server',
    });
  });
});

describe('a store that cannot help', () => {
  const failing = (): Store => ({
    ...memoryStore(),
    get: () => Promise.reject(new DOMException('The database is gone.', 'InvalidStateError')),
    set: () => Promise.reject(new DOMException('The disk is full.', 'QuotaExceededError')),
  });

  it('cannot be read: then there is no pause, and the site is asked', async () => {
    expect(await pauseOn(failing(), 'chess.com', NOW)).toBeNull();
  });

  it('cannot keep a pause: the pause is still given back, for the page to say how long to wait', async () => {
    expect(await pause(failing(), 'chess.com', 'blocked', NOW)).toEqual({
      until: NOW + 60 * MINUTE,
      why: 'blocked',
    });
    await expect(unpause(failing(), 'chess.com')).resolves.toBeUndefined();
  });

  it('holds something that is not a pause: then there is none', async () => {
    const later = NOW + MINUTE;
    const odd: unknown[] = [
      null,
      'blocked',
      later,
      [later, 'blocked'],
      { until: String(later), why: 'blocked' },
      { until: later },
      { why: 'blocked' },
      { until: later, why: 'bored' },
      { until: later, why: 42 },
    ];
    for (const value of odd) {
      const store = memoryStore();
      await store.set('breaker|chess.com', value);
      expect(await pauseOn(store, 'chess.com', NOW)).toBeNull();
    }
  });

  it('holds a pause whose kind is a name every object has, or whose end is no time at all: then there is none', async () => {
    // A pause that never ends would keep the site from being asked for good.
    const later = NOW + MINUTE;
    const odd: unknown[] = [
      { until: later, why: 'toString' },
      { until: later, why: 'constructor' },
      { until: later, why: '__proto__' },
      { until: Number.NaN, why: 'blocked' },
      { until: Number.POSITIVE_INFINITY, why: 'blocked' },
    ];
    for (const value of odd) {
      const store = memoryStore();
      await store.set('breaker|chess.com', value);
      expect(await pauseOn(store, 'chess.com', NOW), JSON.stringify(value)).toBeNull();
    }
  });
});

describe('the trouble a source ends with, as the pause it sets', () => {
  /** The pause an outcome says the source set. */
  const pauseOf = (out: Outcome | undefined): unknown => (out?.end === 'trouble' ? out.pause : undefined);

  it('pauses chess.com for an hour when it blocks this browser', async () => {
    const s = standIns({ chessCom: createMockApi(CHESS_COM, mockPlayers(CHESS_COM)) });
    const idb = new IDBFactory();
    const store = await disk(idb);
    const { value, at = 0 } = await ended(
      s.clock,
      syncChessCom(
        'synthetic-archives-refused',
        CHESS_COM,
        new Map(),
        s.env(store),
        new AbortController().signal,
        told(),
      ),
    );
    expect(value).toMatchObject({ end: 'trouble', why: 'blocked' });
    // Set by the source itself, before it gave the turn back, for every tab.
    expect(pauseOf(value)).toEqual({ until: at + 60 * MINUTE, why: 'blocked' });
    expect(await pauseOn(await disk(idb), 'chess.com', at + 60 * MINUTE - 1)).toMatchObject({
      why: 'blocked',
    });
    expect(await pauseOn(await disk(idb), 'chess.com', at + 60 * MINUTE)).toBeNull();
  });

  it('pauses chess.com for five minutes when two months in a row fail', async () => {
    const s = standIns({
      chessCom: createMockApi(CHESS_COM, [
        account('two-in-a-row', {
          fault: (what, m) => (what === 'month' && (m === '2026/10' || m === '2026/09') ? 500 : null),
        }),
      ]),
    });
    const store = memoryStore();
    const { value, at = 0 } = await ended(
      s.clock,
      syncChessCom(
        'synthetic-two-in-a-row',
        CHESS_COM,
        new Map(),
        s.env(store),
        new AbortController().signal,
        told(),
      ),
    );
    expect(pauseOf(value)).toEqual({ until: at + 5 * MINUTE, why: 'twice' });
    expect(await pauseOn(store, 'chess.com', at)).toEqual({ until: at + 5 * MINUTE, why: 'twice' });
  });

  it('pauses Lichess for ten minutes when it goes on saying to slow down after a minute’s wait', async () => {
    const s = standIns({ lichess: createMockLichess(LICHESS, lichessPlayers()) });
    const store = memoryStore();
    const { value, at = 0 } = await ended(
      s.clock,
      syncLichess(
        'synthetic-lichess-rate-limited',
        LICHESS,
        new Map(),
        s.env(store),
        new AbortController().signal,
        told(),
      ),
    );
    expect(pauseOf(value)).toEqual({ until: at + 10 * MINUTE, why: 'slow-down' });
    expect(await pauseOn(store, 'lichess', at)).toEqual({ until: at + 10 * MINUTE, why: 'slow-down' });
    expect(await pauseOn(store, 'chess.com', at)).toBeNull();
  });

  const ME_300 = 'synthetic-player-300-games';
  /** The 300-game fixture on chess.com, with the address that ends in `end` answered as `answer`. */
  const answered = async (
    end: string,
    answer: { status: number; headers?: Record<string, string> },
  ): Promise<{ value: Outcome | undefined; at: number; store: Store; asked: number }> => {
    const mock = createMockApi(CHESS_COM, mockPlayers(CHESS_COM));
    const s = standIns({
      chessCom: (path) => (path.endsWith(end) ? { headers: {}, body: '{}', ...answer } : mock(path)),
    });
    const store = memoryStore();
    const { value, at = 0 } = await ended(
      s.clock,
      syncChessCom(ME_300, CHESS_COM, new Map(), s.env(store), new AbortController().signal, told()),
    );
    return { value, at, store, asked: s.requests.length };
  };

  it.each([
    ['an hour', '3600', 60 * MINUTE],
    ['an hour at the most, whatever it asks', '86400', 60 * MINUTE],
    ['ten minutes at the least', '301', 10 * MINUTE],
  ])(
    'pauses chess.com for as long as a 429 asks when that is longer than the client waits: %s',
    async (_, seconds, ms) => {
      const { value, at, store, asked } = await answered('/games/2026/12', {
        status: 429,
        headers: { 'retry-after': seconds },
      });
      expect(value).toMatchObject({ end: 'trouble', why: 'later' });
      expect(pauseOf(value)).toEqual({ until: at + ms, why: 'later' });
      expect(await pauseOn(store, 'chess.com', at + ms - 1)).toMatchObject({ why: 'later' });
      // The profile, the list and December, once: the wait it asked for is not waited out here.
      expect(asked).toBe(3);
    },
  );

  it('pauses chess.com for five minutes after a profile answered with an error, and keeps its status', async () => {
    const { value, at, store, asked } = await answered(`/player/${ME_300}`, { status: 400 });
    expect(value).toMatchObject({ end: 'trouble', why: 'error' });
    expect(pauseOf(value)).toEqual({ until: at + 5 * MINUTE, why: 'error', status: 400 });
    expect(await pauseOn(store, 'chess.com', at)).toEqual({
      until: at + 5 * MINUTE,
      why: 'error',
      status: 400,
    });
    // Asked once: an error is not asked again.
    expect(asked).toBe(1);
  });
});
