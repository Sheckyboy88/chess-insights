// What every source of games shares: a month's games put in the order they ended with their
// details beside them, a month kept in the store whatever the store does, and a profile cut down
// to the fields the report shows.

import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../../../src/core/types.ts';
import { cleanProfile, inOrder, keep, type SourceEnv } from '../../../src/data/source.ts';
import { memoryStore, type MonthEntry, type Store } from '../../../src/data/store.ts';
import { record } from '../../support/records.ts';
import { standIns, watchedStore } from '../../support/stand-ins.ts';

/** The details of the game at address `u`, written by hand. */
const detail = (u: string): GameDetail => ({
  u,
  site: 'chess.com',
  o: `opponent of ${u}`,
  mv: 'mC0K',
  cl: [],
  f: '',
  rs: ['win', 'resigned'],
  op: '',
});

describe('a month’s games, in order', () => {
  it('are in the order they ended, each game’s details beside it', () => {
    const g = [record({ u: 'c', t: 30 }), record({ u: 'a', t: 10 }), record({ u: 'b', t: 20 })];
    const d = [detail('c'), detail('a'), detail('b')];
    const sorted = inOrder(g, d);
    expect(sorted.g.map((x) => x.u)).toEqual(['a', 'b', 'c']);
    expect(sorted.d.map((x) => x.u)).toEqual(['a', 'b', 'c']);
  });

  it('keep two games that ended in the same second in the order they came', () => {
    const g = [
      record({ u: 'w', t: 10 }),
      record({ u: 'x', t: 5 }),
      record({ u: 'y', t: 10 }),
      record({ u: 'z', t: 5 }),
    ];
    const sorted = inOrder(
      g,
      g.map((x) => detail(x.u)),
    );
    expect(sorted.g.map((x) => x.u)).toEqual(['x', 'z', 'w', 'y']);
    expect(sorted.d.map((x) => x.u)).toEqual(['x', 'z', 'w', 'y']);
  });

  it('leave the lists they were made from as they were', () => {
    const g = [record({ u: 'b', t: 2 }), record({ u: 'a', t: 1 })];
    const d = [detail('b'), detail('a')];
    inOrder(g, d);
    expect([g.map((x) => x.u), d.map((x) => x.u)]).toEqual([
      ['b', 'a'],
      ['b', 'a'],
    ]);
  });
});

describe('a month, kept', () => {
  const month: MonthEntry = { g: [record({ u: 'a', t: 1 })], v: 1, x: 2, done: true, at: 1234 };
  const env = (store: Store): SourceEnv => standIns().env(store);

  it('is in the store with its details, under its account and month', async () => {
    const store = memoryStore();
    await keep(env(store), 'chess.com:someone', '2026/11', month, [detail('a')]);
    expect((await store.months('chess.com:someone')).get('2026/11')).toEqual(month);
    expect((await store.details('chess.com:someone', ['2026/11'])).get('2026/11')).toEqual([detail('a')]);
  });

  it('is no reason to stop when the store refuses it: the month lives in memory', async () => {
    const store = watchedStore(undefined, { put: true });
    await expect(
      keep(env(store), 'chess.com:someone', '2026/11', month, [detail('a')]),
    ).resolves.toBeUndefined();
    expect(store.puts).toEqual(['chess.com:someone|2026/11']);
  });
});

describe('a profile, as the report shows it', () => {
  it('keeps the username, name, title, picture, address and joining date, and nothing else', () => {
    const raw = {
      username: 'Someone',
      name: 'Some One',
      title: 'FM',
      avatar: 'https://images.example.test/someone.png',
      url: 'https://www.chess.com/member/someone',
      joined: 1700000000,
      player_id: 12345,
      followers: 7,
      status: 'premium',
      country: 'https://api.chess.com/pub/country/XX',
      last_online: 1765000000,
    };
    expect(cleanProfile(raw)).toEqual({
      username: 'Someone',
      name: 'Some One',
      title: 'FM',
      avatar: 'https://images.example.test/someone.png',
      url: 'https://www.chess.com/member/someone',
      joined: 1700000000,
    });
  });

  it('leaves out a field that is empty or of the wrong type', () => {
    expect(
      cleanProfile({
        username: '',
        name: 42,
        title: null,
        avatar: ['x'],
        url: { href: 'x' },
        joined: '1700000000',
      }),
    ).toEqual({});
    for (const joined of [Number.NaN, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY])
      expect(cleanProfile({ username: 'someone', joined })).toEqual({ username: 'someone' });
    expect(cleanProfile({ joined: 0 })).toEqual({ joined: 0 });
  });

  it('is empty when what came is no profile at all', () => {
    for (const x of [null, undefined, 'someone', 42, true, []]) expect(cleanProfile(x)).toEqual({});
  });
});
