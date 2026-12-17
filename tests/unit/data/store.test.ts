// What the browser keeps between visits. One suite runs over the store in IndexedDB and the store
// in memory, which must behave alike. Then what only a database has to deal with: other tabs,
// other releases, the site from before, and browsers that refuse it.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import type { GameDetail } from '../../../src/core/types.ts';
import {
  DB_NAME,
  DB_VERSION,
  lazyStore,
  MIGRATIONS,
  memoryStore,
  openStore,
  QUIET_MS,
  type AccountEntry,
  type Lease,
  type MonthEntry,
  type Store,
} from '../../../src/data/store.ts';
import { record } from '../../support/records.ts';

const ME = 'chess.com:someone';

/** What is kept of a game besides its record, written by hand. */
const detail = (u: string, fields: Partial<GameDetail> = {}): GameDetail => ({
  u,
  site: 'chess.com',
  o: 'someone-else',
  mv: 'mC0Kgv!T',
  cl: [1800, 1795, 1790, 1781],
  f: 'rnbqkbnr/pp1ppppp/8/2p5/4P3/5N2/PPPP1PPP/RNBQKB1R b KQkq - 1 2',
  rs: ['win', 'resigned'],
  op: 'https://www.chess.com/openings/Sicilian-Defense-Open',
  ...fields,
});

/** A finished month of `games` games, with their details. */
function month(games = 2, fields: Partial<MonthEntry> = {}): { m: MonthEntry; d: GameDetail[] } {
  const g = Array.from({ length: games }, () => record());
  return { m: { g, v: 1, x: 2, done: true, at: 1_765_000_000_000, ...fields }, d: g.map((r) => detail(r.u)) };
}

const keys = async (s: Store, account: string): Promise<string[]> =>
  Array.from((await s.months(account)).keys());

/** Whether the turn a lease call asked for is the tab's. */
const mine = async (l: Promise<Lease>): Promise<boolean> => (await l).mine;

const opened = (rq: IDBOpenDBRequest): Promise<IDBDatabase> =>
  new Promise((res, rej) => {
    rq.onsuccess = () => res(rq.result);
    rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
  });

const finished = (t: IDBTransaction): Promise<void> =>
  new Promise((res, rej) => {
    t.oncomplete = () => res();
    t.onabort = () => rej(t.error ?? new Error('The transaction was stopped.'));
  });

/** Open a database as another tab or release might, and say whether it was blocked on the way. */
function openOrBlocked(idb: IDBFactory, name: string, version: number): Promise<'opened' | 'blocked'> {
  return new Promise((res, rej) => {
    const rq = idb.open(name, version);
    rq.onblocked = () => res('blocked');
    rq.onsuccess = () => {
      rq.result.close();
      res('opened');
    };
    rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
  });
}

/** Everything in one store of a database, read without the store's code: key and value, in key order. */
async function dump(idb: IDBFactory, name: string, store: string): Promise<[IDBValidKey, unknown][]> {
  const db = await opened(idb.open(name));
  try {
    const t = db.transaction(store);
    const k = t.objectStore(store).getAllKeys();
    const v = t.objectStore(store).getAll();
    await finished(t);
    return k.result.map((key, i) => [key, v.result[i]]);
  } finally {
    db.close();
  }
}

/** Write into one store of the database as another script on the same origin might. */
async function scribble(idb: IDBFactory, store: string, rows: [string, unknown][]): Promise<void> {
  const db = await opened(idb.open(DB_NAME));
  const t = db.transaction(store, 'readwrite');
  for (const [k, v] of rows) t.objectStore(store).put(v, k);
  await finished(t);
  db.close();
}

/** A database made at version 1 by the first migration, held open by a tab that does not answer when asked to close. */
async function stuckTab(idb: IDBFactory): Promise<IDBDatabase> {
  const rq = idb.open(DB_NAME, 1);
  rq.onupgradeneeded = () => MIGRATIONS[0](rq.result, rq.transaction!);
  return opened(rq);
}

/** Everything a store does, whether it keeps things in IndexedDB or in memory. */
function behaves(kind: string, make: () => Promise<Store>, kept: boolean): void {
  describe(`the store ${kind}`, () => {
    it(kept ? 'says that it keeps things' : 'says that it keeps nothing past the page', async () => {
      expect((await make()).kept).toBe(kept);
    });

    it('gives back the months of an account by "YYYY/MM", in order, as they were put', async () => {
      const s = await make();
      const march = month(3);
      const december = month(0, { v: 0, x: 0 });
      const april = month(1, { done: false, at: 1_766_000_000_000 });
      await s.put(ME, '2024/03', march.m, march.d);
      await s.put(ME, '2023/12', december.m, december.d);
      await s.put(ME, '2024/04', april.m, april.d);
      const got = await s.months(ME);
      expect(Array.from(got.keys())).toEqual(['2023/12', '2024/03', '2024/04']);
      expect(got.get('2024/03')).toEqual(march.m);
      expect(got.get('2023/12')).toEqual(december.m);
      expect(got.get('2024/04')).toEqual(april.m);
    });

    it('keeps the mark on a month chess.com no longer has, and puts it on no other month', async () => {
      const s = await make();
      const gone = month(0, { v: 0, x: 0, gone: true });
      const kept = month(2);
      const unmarked = month(1, { gone: false });
      await s.put(ME, '2019/05', gone.m, gone.d);
      await s.put(ME, '2019/06', kept.m, kept.d);
      await s.put(ME, '2019/07', unmarked.m, unmarked.d);
      const got = await s.months(ME);
      expect(got.get('2019/05')).toEqual({ g: [], v: 0, x: 0, done: true, at: gone.m.at, gone: true });
      expect(got.get('2019/06')).toEqual(kept.m);
      expect(got.get('2019/06')).not.toHaveProperty('gone');
      // A month marked false is kept with no mark at all.
      const { gone: _, ...rest } = unmarked.m;
      expect(got.get('2019/07')).toEqual(rest);
      expect(got.get('2019/07')).not.toHaveProperty('gone');
    });

    it('gives only the months it is asked for, when it is asked for some, and leaves out months it does not have', async () => {
      const s = await make();
      const march = month(3);
      const april = month(1, { done: false });
      await s.put(ME, '2024/03', march.m, march.d);
      await s.put(ME, '2024/04', april.m, april.d);
      await s.put('chess.com:someone-else', '2024/05', march.m, march.d);
      const got = await s.months(ME, ['2024/04', '2024/05', '2024/03']);
      expect(Array.from(got.keys()).sort()).toEqual(['2024/03', '2024/04']);
      expect(got.get('2024/03')).toEqual(march.m);
      expect(got.get('2024/04')).toEqual(april.m);
      expect((await s.months(ME, [])).size).toBe(0);
      expect((await s.months('chess.com:nobody', ['2024/03'])).size).toBe(0);
    });

    it('gives nothing for an account it has never seen', async () => {
      const s = await make();
      expect((await s.months(ME)).size).toBe(0);
      expect((await s.details(ME, ['2024/03'])).size).toBe(0);
      expect(await s.account(ME)).toBeUndefined();
    });

    it('keeps a part of a month only over less of it, and never over the month finished', async () => {
      const s = await make();
      const [two, three, five, six] = [
        month(2, { done: false }),
        month(3, { done: false }),
        month(5),
        month(6, { done: false }),
      ];
      const kept = async (): Promise<[MonthEntry | undefined, GameDetail[] | undefined]> => [
        (await s.months(ME)).get('2024/03'),
        (await s.details(ME, ['2024/03'])).get('2024/03'),
      ];
      // A part over nothing, then over a smaller part.
      await s.put(ME, '2024/03', two.m, two.d, true);
      await s.put(ME, '2024/03', three.m, three.d, true);
      expect(await kept()).toEqual([three.m, three.d]);
      // A part with fewer games, or as many, leaves the larger part as it is, as when two tabs read the month.
      const same = month(3, { done: false });
      await s.put(ME, '2024/03', two.m, two.d, true);
      await s.put(ME, '2024/03', same.m, same.d, true);
      expect(await kept()).toEqual([three.m, three.d]);
      // The month finished replaces the part, and no part replaces it, whatever it holds.
      await s.put(ME, '2024/03', five.m, five.d);
      await s.put(ME, '2024/03', six.m, six.d, true);
      expect(await kept()).toEqual([five.m, five.d]);
      // A month put whole replaces what is kept, as before.
      await s.put(ME, '2024/03', two.m, two.d);
      expect(await kept()).toEqual([two.m, two.d]);
    });

    it('replaces a month that is put again, with its details', async () => {
      const s = await make();
      const first = month(1, { done: false });
      const again = month(4);
      await s.put(ME, '2024/03', first.m, first.d);
      await s.put(ME, '2024/03', again.m, again.d);
      expect((await s.months(ME)).get('2024/03')).toEqual(again.m);
      expect((await s.details(ME, ['2024/03'])).get('2024/03')).toEqual(again.d);
    });

    it('gives the details of the months asked for, as they were put, and leaves out months it does not have', async () => {
      const s = await make();
      const a = month(2);
      const b = month(3);
      await s.put(ME, '2024/01', a.m, a.d);
      await s.put(ME, '2024/02', b.m, b.d);
      const got = await s.details(ME, ['2024/02', '2023/07', '2024/01']);
      expect(Array.from(got.keys())).toEqual(['2024/02', '2024/01']);
      expect(got.get('2024/01')).toEqual(a.d);
      expect(got.get('2024/02')).toEqual(b.d);
      expect(got.get('2024/02')!.map((x) => x.u)).toEqual(b.m.g.map((r) => r.u));
    });

    it('keeps details with and without the fields a game may lack', async () => {
      const s = await make();
      const { m } = month(2);
      const d = [
        detail(m.g[0].u, { sf: '8/8/8/4k3/8/8/4K3/8 w - - 0 1', ac: [91.2, 77.5] }),
        detail(m.g[1].u, { mv: '', cl: [], f: '', op: '' }),
      ];
      await s.put(ME, '2024/03', m, d);
      expect((await s.details(ME, ['2024/03'])).get('2024/03')).toEqual(d);
    });

    it('keeps each account apart from every other, however its name begins or goes on', async () => {
      const s = await make();
      const names = [
        'chess.com:ab',
        'chess.com:abc',
        'chess.com:a',
        'lichess:ab',
        'chess.com:ab|x',
        'chess.com:aa',
      ];
      for (const [i, name] of names.entries()) {
        const { m, d } = month(1, { v: i });
        await s.put(name, '2024/03', m, d);
        await s.put(name, `2024/0${i + 4}`, m, d);
        await s.putAccount(name, { profile: { name }, at: i });
      }
      for (const [i, name] of names.entries()) {
        expect(await keys(s, name)).toEqual(['2024/03', `2024/0${i + 4}`]);
        expect((await s.months(name)).get('2024/03')!.v).toBe(i);
        expect(Array.from((await s.details(name, ['2024/03', '2024/04'])).keys())).toEqual(
          i ? ['2024/03'] : ['2024/03', '2024/04'],
        );
      }
      await s.drop(['chess.com:ab']);
      expect(await keys(s, 'chess.com:ab')).toEqual([]);
      expect(await s.account('chess.com:ab')).toBeUndefined();
      for (const [i, name] of names.entries()) {
        if (!i) continue;
        expect(await keys(s, name)).toEqual(['2024/03', `2024/0${i + 4}`]);
        expect((await s.details(name, ['2024/03'])).size).toBe(1);
        expect(await s.account(name)).toEqual({ profile: { name }, at: i });
      }
    });

    it('keeps what is known about an account, and replaces it', async () => {
      const s = await make();
      const profile = { username: 'Someone', joined: 1_500_000_000, title: undefined };
      const plan = { months: ['2024/01', '2024/02'], cursor: null };
      await s.putAccount(ME, { profile, at: 5, plan });
      expect(await s.account(ME)).toEqual({ profile, at: 5, plan });
      await s.putAccount(ME, { profile: null, at: 6 });
      expect(await s.account(ME)).toEqual({ profile: null, at: 6 });
    });

    it('forgets everything about the accounts it is told to drop, and nothing else', async () => {
      const s = await make();
      for (const name of [ME, 'lichess:someone', 'chess.com:other']) {
        const { m, d } = month(1);
        await s.put(name, '2024/03', m, d);
        await s.putAccount(name, { profile: {}, at: 1 });
      }
      await s.set(ME, 'a small value that is no account');
      await s.drop([ME, 'lichess:someone', 'nobody:at-all']);
      for (const name of [ME, 'lichess:someone']) {
        expect((await s.months(name)).size).toBe(0);
        expect((await s.details(name, ['2024/03'])).size).toBe(0);
        expect(await s.account(name)).toBeUndefined();
      }
      expect(await keys(s, 'chess.com:other')).toEqual(['2024/03']);
      expect(await s.account('chess.com:other')).toEqual({ profile: {}, at: 1 });
      expect(await s.get(ME)).toBe('a small value that is no account');
      await s.drop([]);
      expect(await keys(s, 'chess.com:other')).toEqual(['2024/03']);
    });

    it('keeps small values of any kind the browser can keep, by name', async () => {
      const s = await make();
      const values: unknown[] = [
        0,
        '',
        false,
        null,
        NaN,
        [1, [2, 'three']],
        { until: 1_765_000_000_000, why: 'blocked', nested: { list: [true] } },
        new Date(1_765_000_000_000),
        new Map<string, unknown>([['a', { b: 1 }]]),
        new Set([1, 'two']),
      ];
      for (const [i, v] of values.entries()) await s.set(`value ${i}`, v);
      for (const [i, v] of values.entries()) expect(await s.get(`value ${i}`)).toEqual(v);
      expect(await s.get('never set')).toBeUndefined();
      await s.set('value 0', 'replaced');
      expect(await s.get('value 0')).toBe('replaced');
    });

    it('gives copies: never the objects it was given, and never the same object twice', async () => {
      const s = await make();
      const { m, d } = month(1);
      await s.put(ME, '2024/03', m, d);
      const before = structuredClone({ m, d });
      m.g[0].me = 3000;
      d[0].cl.push(1);
      const got = (await s.months(ME)).get('2024/03')!;
      expect(got).toEqual(before.m);
      expect(got.g).not.toBe(m.g);
      got.g.pop();
      const gotD = (await s.details(ME, ['2024/03'])).get('2024/03')!;
      expect(gotD).toEqual(before.d);
      gotD[0].mv = 'changed';
      expect((await s.months(ME)).get('2024/03')).toEqual(before.m);
      expect((await s.details(ME, ['2024/03'])).get('2024/03')).toEqual(before.d);
      const profile = { name: 'Someone' };
      await s.putAccount(ME, { profile, at: 1 });
      profile.name = 'Changed';
      expect(await s.account(ME)).toEqual({ profile: { name: 'Someone' }, at: 1 });
      const value = { list: [1] };
      await s.set('k', value);
      value.list.push(2);
      const read = (await s.get('k')) as { list: number[] };
      expect(read).toEqual({ list: [1] });
      read.list.push(3);
      expect(await s.get('k')).toEqual({ list: [1] });
    });

    it('refuses a value that cannot be kept, and then keeps nothing of that put', async () => {
      const s = await make();
      const { m, d } = month(1);
      const bad = [{ ...d[0], cl: [() => 1] }] as unknown as GameDetail[];
      await expect(s.put(ME, '2024/03', m, bad)).rejects.toMatchObject({ name: 'DataCloneError' });
      expect((await s.months(ME)).size).toBe(0);
      expect((await s.details(ME, ['2024/03'])).size).toBe(0);
      await expect(s.set('k', { f: () => 1 })).rejects.toMatchObject({ name: 'DataCloneError' });
      expect(await s.get('k')).toBeUndefined();
    });

    it('leaves out, and never throws on, what is put in a shape it does not write', async () => {
      const s = await make();
      const { m, d } = month(1);
      await s.put(ME, '2024/01', { ...m, g: 'games' } as unknown as MonthEntry, d);
      await s.put(ME, '2024/02', { ...m, g: [{ ...m.g[0], t: 'yesterday' }] } as unknown as MonthEntry, [
        { ...d[0], cl: 'none' } as unknown as GameDetail,
      ]);
      await s.put(ME, '2024/03', { ...m, g: [null] } as unknown as MonthEntry, [
        null as unknown as GameDetail,
      ]);
      await s.put(ME, '2024/04', { ...m, done: 'yes' } as unknown as MonthEntry, d);
      await s.put(ME, '2024/05', m, [{ ...d[0], ac: 'none' } as unknown as GameDetail]);
      await s.put(ME, '2024/06', m, d);
      expect(await keys(s, ME)).toEqual(['2024/05', '2024/06']);
      const got = await s.details(ME, ['2024/01', '2024/02', '2024/03', '2024/04', '2024/05', '2024/06']);
      expect(Array.from(got.keys())).toEqual(['2024/01', '2024/04', '2024/06']);
      await s.putAccount(ME, { profile: {}, at: 'now' } as unknown as AccountEntry);
      expect(await s.account(ME)).toBeUndefined();
    });

    describe('the lease', () => {
      it('is given to one tab at a time', async () => {
        const s = await make();
        expect(await mine(s.lease('api.chess.com', 'tab-a', 0, 30_000))).toBe(true);
        expect(await mine(s.lease('api.chess.com', 'tab-b', 1000, 31_000))).toBe(false);
        expect(await mine(s.lease('api.chess.com', 'tab-b', 29_999, 59_999))).toBe(false);
      });

      it('is taken by another tab once it has run out', async () => {
        const s = await make();
        await s.lease('api.chess.com', 'tab-a', 0, 30_000);
        expect(await mine(s.lease('api.chess.com', 'tab-b', 30_000, 60_000))).toBe(true);
        expect(await mine(s.lease('api.chess.com', 'tab-a', 30_001, 60_001))).toBe(false);
      });

      it('is renewed by the tab that holds it', async () => {
        const s = await make();
        await s.lease('lichess.org', 'tab-a', 0, 30_000);
        expect(await mine(s.lease('lichess.org', 'tab-a', 10_000, 40_000))).toBe(true);
        expect(await mine(s.lease('lichess.org', 'tab-b', 35_000, 65_000))).toBe(false);
        expect(await mine(s.lease('lichess.org', 'tab-b', 40_000, 70_000))).toBe(true);
      });

      it('is given back only by the tab that holds it', async () => {
        const s = await make();
        await s.lease('api.chess.com', 'tab-a', 0, 30_000);
        await s.release('api.chess.com', 'tab-b');
        expect(await mine(s.lease('api.chess.com', 'tab-b', 1000, 31_000))).toBe(false);
        await s.release('api.chess.com', 'tab-a');
        expect(await mine(s.lease('api.chess.com', 'tab-b', 1000, 31_000))).toBe(true);
        await s.release('nobody.example', 'tab-a');
      });

      it('is held for each site apart, and apart from the small values', async () => {
        const s = await make();
        await s.lease('api.chess.com', 'tab-a', 0, 30_000);
        expect(await mine(s.lease('lichess.org', 'tab-b', 0, 30_000))).toBe(true);
        expect(await s.get('api.chess.com')).toBeUndefined();
        await s.set('api.chess.com', 'a breaker');
        expect(await mine(s.lease('api.chess.com', 'tab-b', 0, 30_000))).toBe(false);
      });

      it('goes to the tabs that wait for it in the order they came, and not to a tab that gives it back and asks again', async () => {
        const s = await make();
        await s.lease('api.chess.com', 'tab-a', 0, 30_000);
        expect(await s.lease('api.chess.com', 'tab-b', 100, 30_100)).toEqual({
          mine: false,
          quiet: 0,
          wanted: false,
        });
        await s.lease('api.chess.com', 'tab-c', 200, 30_200);
        // Tab A is told, when it renews, that tabs are waiting.
        expect(await s.lease('api.chess.com', 'tab-a', 300, 30_300)).toEqual({
          mine: true,
          quiet: 0,
          wanted: true,
        });
        await s.release('api.chess.com', 'tab-a');
        // Tab A asks again at once, and tab C looks before tab B: each waits for the one ahead of it.
        expect(await mine(s.lease('api.chess.com', 'tab-a', 400, 30_400))).toBe(false);
        expect(await mine(s.lease('api.chess.com', 'tab-c', 400, 30_400))).toBe(false);
        expect(await s.lease('api.chess.com', 'tab-b', 400, 30_400)).toEqual({
          mine: true,
          quiet: 0,
          wanted: true,
        });
        await s.release('api.chess.com', 'tab-b');
        expect(await mine(s.lease('api.chess.com', 'tab-a', 500, 30_500))).toBe(false);
        expect(await s.lease('api.chess.com', 'tab-c', 500, 30_500)).toEqual({
          mine: true,
          quiet: 0,
          wanted: true,
        });
        await s.release('api.chess.com', 'tab-c');
        expect(await s.lease('api.chess.com', 'tab-a', 600, 30_600)).toEqual({
          mine: true,
          quiet: 0,
          wanted: false,
        });
      });

      it('passes over a tab that stopped looking, once its place has run out, and a tab that left the line', async () => {
        const s = await make();
        await s.lease('api.chess.com', 'tab-a', 0, 30_000);
        // Tab B joins the line and is never heard from again; tab C joins after it, and gives up.
        await s.lease('api.chess.com', 'tab-b', 100, 30_100);
        await s.lease('api.chess.com', 'tab-c', 200, 30_200);
        await s.lease('api.chess.com', 'tab-d', 300, 30_300);
        await s.release('api.chess.com', 'tab-c');
        await s.release('api.chess.com', 'tab-a');
        expect(await mine(s.lease('api.chess.com', 'tab-d', 30_099, 60_099))).toBe(false);
        expect(await mine(s.lease('api.chess.com', 'tab-d', 30_100, 60_100))).toBe(true);
      });

      it('is taken by no tab while the site is quiet, the tab that asked for the quiet included, and by the first in line once it ends', async () => {
        const s = await make();
        await s.lease('lichess.org', 'tab-a', 0, 30_000);
        await s.quiet('lichess.org', 0, 60_000);
        // The tab that holds it keeps it, to wait the quiet out.
        expect(await mine(s.lease('lichess.org', 'tab-a', 1000, 31_000))).toBe(true);
        await s.release('lichess.org', 'tab-a');
        expect(await s.lease('lichess.org', 'tab-b', 2000, 32_000)).toEqual({
          mine: false,
          quiet: 60_000,
          wanted: false,
        });
        expect(await s.lease('lichess.org', 'tab-a', 3000, 33_000)).toEqual({
          mine: false,
          quiet: 60_000,
          wanted: false,
        });
        expect(await mine(s.lease('api.chess.com', 'tab-a', 3000, 33_000))).toBe(true);
        expect(await mine(s.lease('lichess.org', 'tab-b', 59_999, 89_999))).toBe(false);
        expect(await mine(s.lease('lichess.org', 'tab-a', 60_000, 90_000))).toBe(false);
        expect(await mine(s.lease('lichess.org', 'tab-b', 60_000, 90_000))).toBe(true);
      });

      it('keeps the later of two quiets, and believes none that ends more than five minutes from when it is read', async () => {
        const s = await make();
        await s.quiet('lichess.org', 0, 60_000);
        await s.quiet('lichess.org', 10_000, 40_000);
        expect((await s.lease('lichess.org', 'tab-a', 20_000, 50_000)).quiet).toBe(60_000);
        await s.release('lichess.org', 'tab-a');
        await s.quiet('api.chess.com', 0, QUIET_MS + 1);
        expect(await mine(s.lease('api.chess.com', 'tab-a', 0, 30_000))).toBe(true);
      });

      it('is believed for no longer than one this tab would write, and written back so: a lease or a place left by a clock ahead runs out 15 seconds after it is first read', async () => {
        // A tab whose clock was a day fast took the lease and closed without giving it back, and
        // another joined the line behind it (or another page of the same origin wrote them).
        const s = await make();
        const now = Date.UTC(2026, 11, 17, 12);
        const ahead = now + 24 * 60 * 60 * 1000;
        expect(await mine(s.lease('lichess.org', 'tab-a', ahead, ahead + 15_000))).toBe(true);
        expect(await mine(s.lease('lichess.org', 'tab-c', ahead, ahead + 15_000))).toBe(false);
        // "Try now" ends a pause, not a lease: believed, every other tab would wait a day. Read
        // now, the two end when tab B's own would, 15 seconds from now, and are kept so.
        expect(await mine(s.lease('lichess.org', 'tab-b', now, now + 15_000))).toBe(false);
        expect(await mine(s.lease('lichess.org', 'tab-b', now + 14_999, now + 29_999))).toBe(false);
        expect(await mine(s.lease('lichess.org', 'tab-b', now + 15_000, now + 30_000))).toBe(true);
        // Tab D joins the line, the clock steps back five seconds, and tab D goes without a word.
        // Its place ends 15 seconds after tab B, which holds the lease, first reads it.
        await s.lease('lichess.org', 'tab-d', now + 20_000, now + 35_000);
        expect(await s.lease('lichess.org', 'tab-b', now + 16_000, now + 31_000)).toEqual({
          mine: true,
          quiet: 0,
          wanted: true,
        });
        expect((await s.lease('lichess.org', 'tab-b', now + 30_999, now + 45_999)).wanted).toBe(true);
        expect((await s.lease('lichess.org', 'tab-b', now + 31_000, now + 46_000)).wanted).toBe(false);
      });

      it('stays with the tab that holds it when the clock steps back, and that tab renews it', async () => {
        const s = await make();
        // Tab A takes it at 10 s. The clock then steps back two seconds, and tab B looks at 8.5 s:
        // tab A's request may still be on its way.
        expect(await mine(s.lease('api.chess.com', 'tab-a', 10_000, 25_000))).toBe(true);
        expect(await s.lease('api.chess.com', 'tab-b', 8_500, 23_500)).toEqual({
          mine: false,
          quiet: 0,
          wanted: false,
        });
        expect(await s.lease('api.chess.com', 'tab-a', 13_000, 28_000)).toEqual({
          mine: true,
          quiet: 0,
          wanted: true,
        });
        expect(await mine(s.lease('api.chess.com', 'tab-b', 27_999, 42_999))).toBe(false);
        expect(await mine(s.lease('api.chess.com', 'tab-b', 28_000, 43_000))).toBe(true);
      });

      it('keeps a waiting tab’s place in the line when the clock steps back', async () => {
        const s = await make();
        await s.lease('api.chess.com', 'tab-a', 9_000, 24_000);
        await s.lease('api.chess.com', 'tab-b', 10_100, 25_100);
        // The clock steps back two seconds: tab A renews its lease, and tab C joins the line.
        await s.lease('api.chess.com', 'tab-a', 8_150, 23_150);
        await s.lease('api.chess.com', 'tab-c', 8_200, 23_200);
        await s.release('api.chess.com', 'tab-a');
        // Tab C looks first, and still waits behind tab B, which came first.
        expect(await mine(s.lease('api.chess.com', 'tab-c', 8_400, 23_400))).toBe(false);
        expect(await mine(s.lease('api.chess.com', 'tab-b', 8_500, 23_500))).toBe(true);
      });
    });
  });
}

behaves('in memory', () => Promise.resolve(memoryStore()), false);
behaves('in IndexedDB', () => openStore({ indexedDB: new IDBFactory(), IDBKeyRange }), true);

describe('the database', () => {
  it('is a new one, "chess-insights-2", at version 1, with four stores', async () => {
    expect([DB_NAME, DB_VERSION, MIGRATIONS.length]).toEqual(['chess-insights-2', 1, 1]);
    const idb = new IDBFactory();
    await openStore({ indexedDB: idb, IDBKeyRange });
    expect(await idb.databases()).toEqual([{ name: 'chess-insights-2', version: 1 }]);
    const db = await opened(idb.open(DB_NAME));
    expect(Array.from(db.objectStoreNames)).toEqual(['accounts', 'details', 'months', 'state']);
    db.close();
  });

  it('keeps each value under its key, with format number 1', async () => {
    const idb = new IDBFactory();
    const s = await openStore({ indexedDB: idb, IDBKeyRange });
    const { m, d } = month(1);
    await s.put(ME, '2024/03', m, d);
    await s.putAccount(ME, { profile: { username: 'someone' }, at: 7, plan: ['2024/03'] });
    await s.set('breaker:api.chess.com', { until: 9 });
    await s.lease('api.chess.com', 'tab-a', 0, 30_000);
    expect(await dump(idb, DB_NAME, 'months')).toEqual([[`${ME}|2024/03`, { f: 1, ...m }]]);
    expect(await dump(idb, DB_NAME, 'details')).toEqual([[`${ME}|2024/03`, { f: 1, d }]]);
    expect(await dump(idb, DB_NAME, 'accounts')).toEqual([
      [ME, { f: 1, profile: { username: 'someone' }, at: 7, plan: ['2024/03'] }],
    ]);
    expect(await dump(idb, DB_NAME, 'state')).toEqual([
      ['breaker:api.chess.com', { f: 1, v: { until: 9 } }],
      ['lease|api.chess.com', { f: 1, tab: 'tab-a', until: 30_000 }],
    ]);
  });

  it('writes the mark on a month chess.com no longer has beside the month, in the same format, and reads a month without it as before', async () => {
    const idb = new IDBFactory();
    const s = await openStore({ indexedDB: idb, IDBKeyRange });
    const gone = month(0, { v: 0, x: 0, gone: true });
    const still = month(0, { v: 0, x: 0, gone: false });
    await s.put(ME, '2019/05', gone.m, gone.d);
    await s.put(ME, '2019/06', still.m, still.d);
    // Only ever true: a month chess.com still has is written with no mark.
    expect(await dump(idb, DB_NAME, 'months')).toEqual([
      [`${ME}|2019/05`, { f: 1, g: [], v: 0, x: 0, done: true, at: gone.m.at, gone: true }],
      [`${ME}|2019/06`, { f: 1, g: [], v: 0, x: 0, done: true, at: still.m.at }],
    ]);
    // A month written before the mark existed has none, and is read as a month chess.com still has.
    const { m } = month(1);
    await scribble(idb, 'months', [[`${ME}|2019/07`, { f: 1, ...m }]]);
    expect((await s.months(ME)).get('2019/07')).toEqual(m);
  });

  it('leaves out a month it is asked for by name that another script wrote in another shape', async () => {
    const idb = new IDBFactory();
    const s = await openStore({ indexedDB: idb, IDBKeyRange });
    const { m } = month(1);
    await scribble(idb, 'months', [
      [`${ME}|2024/01`, { f: 1, ...m }],
      [`${ME}|2024/02`, { f: 2, ...m }],
      [`${ME}|2024/03`, { f: 1, ...m, g: [{ ...m.g[0], ck: 'none' }] }],
      [`${ME}|2024/04`, 'a month'],
    ]);
    const got = await s.months(ME, ['2024/01', '2024/02', '2024/03', '2024/04']);
    expect(Array.from(got.keys())).toEqual(['2024/01']);
    expect(got.get('2024/01')).toEqual(m);
  });

  it('leaves out a month whose mark is neither true nor false', async () => {
    const idb = new IDBFactory();
    const s = await openStore({ indexedDB: idb, IDBKeyRange });
    const { m } = month(0, { v: 0, x: 0 });
    await scribble(idb, 'months', [
      [`${ME}|2019/05`, { f: 1, ...m, gone: 'yes' }],
      [`${ME}|2019/06`, { f: 1, ...m, gone: 1 }],
      [`${ME}|2019/07`, { f: 1, ...m, gone: true }],
    ]);
    expect(await keys(s, ME)).toEqual(['2019/07']);
  });

  it('never touches the database of the site from before', async () => {
    const idb = new IDBFactory();
    // The database the site kept before step 3, made as that site made it: "chess-insights" at
    // version 1, with one store, "months", of values filed under "username|YYYY/MM".
    const rq = idb.open('chess-insights', 1);
    rq.onupgradeneeded = () => rq.result.createObjectStore('months');
    const before = await opened(rq);
    const was = { s: 3, g: [record()], v: 1 };
    const t = before.transaction('months', 'readwrite');
    t.objectStore('months').put(was, 'someone|2024/03');
    await finished(t);
    before.close();
    const asked: string[] = [];
    const watching = {
      open: (name: string, version?: number) => {
        asked.push(name);
        return idb.open(name, version);
      },
    } as unknown as IDBFactory;
    const s = await openStore({ indexedDB: watching, IDBKeyRange });
    const { m, d } = month(1);
    await s.put('chess.com:someone', '2024/03', m, d);
    await s.drop(['someone', 'chess.com:someone']);
    expect(asked).toEqual(['chess-insights-2']);
    const all = await idb.databases();
    expect(all).toContainEqual({ name: 'chess-insights', version: 1 });
    expect(await dump(idb, 'chess-insights', 'months')).toEqual([['someone|2024/03', was]]);
  });

  it('resolves a put only once its transaction has completed', async () => {
    const log: string[] = [];
    const idb = new IDBFactory();
    // Every transaction of the store's connection, written down as it completes.
    const watching = {
      open: (name: string, version?: number) => {
        const rq = idb.open(name, version);
        rq.addEventListener('success', () => {
          const db = rq.result;
          const transaction = db.transaction.bind(db);
          db.transaction = ((names: string | string[], mode?: IDBTransactionMode) => {
            const t = transaction(names, mode);
            t.addEventListener('complete', () => log.push(`${mode ?? 'readonly'} complete`));
            return t;
          }) as IDBDatabase['transaction'];
        });
        return rq;
      },
    } as unknown as IDBFactory;
    const s = await openStore({ indexedDB: watching, IDBKeyRange });
    const { m, d } = month(2);
    await s.put(ME, '2024/03', m, d);
    log.push('put resolved');
    await s.set('k', 1);
    log.push('set resolved');
    expect(log).toEqual(['readwrite complete', 'put resolved', 'readwrite complete', 'set resolved']);
  });

  it('rejects a put whose transaction fails after it began, keeps nothing of it, and says from then on that it keeps nothing', async () => {
    const idb = new IDBFactory();
    const failing = {
      open: (name: string, version?: number) => {
        const rq = idb.open(name, version);
        rq.addEventListener('success', () => {
          const db = rq.result;
          const transaction = db.transaction.bind(db);
          db.transaction = ((names: string | string[], mode?: IDBTransactionMode) => {
            const t = transaction(names, mode);
            // As a full disk does: the transaction fails once its requests have been made.
            if (mode === 'readwrite') queueMicrotask(() => t.abort());
            return t;
          }) as IDBDatabase['transaction'];
        });
        return rq;
      },
    } as unknown as IDBFactory;
    const s = await openStore({ indexedDB: failing, IDBKeyRange });
    const { m, d } = month(1);
    expect(s.kept).toBe(true);
    await expect(s.put(ME, '2024/03', m, d)).rejects.toMatchObject({ name: 'AbortError' });
    expect((await s.months(ME)).size).toBe(0);
    // A month the browser would not keep, as a full disk refuses one: its games live in memory only,
    // and the report says that this browser is not keeping them.
    expect(s.kept).toBe(false);
  });

  it('shows a month to another tab once put has resolved', async () => {
    const idb = new IDBFactory();
    const a = await openStore({ indexedDB: idb, IDBKeyRange });
    const b = await openStore({ indexedDB: idb, IDBKeyRange });
    const { m, d } = month(2);
    await a.put(ME, '2024/03', m, d);
    expect((await b.months(ME)).get('2024/03')).toEqual(m);
    expect((await b.details(ME, ['2024/03'])).get('2024/03')).toEqual(d);
  });

  it('keeps the lease between two tabs, each with a connection of its own', async () => {
    const idb = new IDBFactory();
    const a = await openStore({ indexedDB: idb, IDBKeyRange });
    const b = await openStore({ indexedDB: idb, IDBKeyRange });
    // Both ask at the same moment: one gets it.
    const both = await Promise.all([
      mine(a.lease('api.chess.com', 'tab-a', 0, 30_000)),
      mine(b.lease('api.chess.com', 'tab-b', 0, 30_000)),
    ]);
    expect(both).toEqual([true, false]);
    expect(await mine(b.lease('api.chess.com', 'tab-b', 30_000, 60_000))).toBe(true);
    expect(await mine(a.lease('api.chess.com', 'tab-a', 40_000, 70_000))).toBe(false);
    await a.release('api.chess.com', 'tab-a');
    expect(await mine(a.lease('api.chess.com', 'tab-a', 40_000, 70_000))).toBe(false);
    await b.release('api.chess.com', 'tab-b');
    expect(await mine(a.lease('api.chess.com', 'tab-a', 40_000, 70_000))).toBe(true);
  });

  it('keeps the line of waiting tabs and the quiet after a 429 as small values, with format number 1', async () => {
    const idb = new IDBFactory();
    const s = await openStore({ indexedDB: idb, IDBKeyRange });
    await s.lease('lichess.org', 'tab-a', 0, 15_000);
    await s.lease('lichess.org', 'tab-b', 100, 15_100);
    await s.quiet('lichess.org', 200, 60_200);
    expect(await dump(idb, DB_NAME, 'state')).toEqual([
      ['lease|lichess.org', { f: 1, tab: 'tab-a', until: 15_000 }],
      ['line|lichess.org', { f: 1, v: [{ tab: 'tab-b', until: 15_100 }] }],
      ['quiet|lichess.org', { f: 1, v: 60_200 }],
    ]);
    // An empty line is not kept.
    await s.release('lichess.org', 'tab-b');
    expect((await dump(idb, DB_NAME, 'state')).map(([k]) => k)).toEqual([
      'lease|lichess.org',
      'quiet|lichess.org',
    ]);
  });

  it('leaves out, and never throws on, what another script wrote in another shape', async () => {
    const idb = new IDBFactory();
    const s = await openStore({ indexedDB: idb, IDBKeyRange });
    const { m, d } = month(1);
    const good = { f: 1, ...m };
    const rows: [string, unknown][] = [
      ['2024/01', good],
      ['2024/02', { ...good, f: 2 }],
      ['2024/03', { ...good, f: '1' }],
      ['2024/04', null],
      ['2024/05', 'a month'],
      ['2024/06', [good]],
      ['2024/07', { ...good, g: { length: 0 } }],
      ['2024/08', { ...good, g: [{ ...m.g[0], ck: 'none' }] }],
      ['2024/09', { ...good, x: undefined }],
      ['2024/10', 42],
    ];
    await scribble(
      idb,
      'months',
      rows.map(([ym, v]) => [`${ME}|${ym}`, v]),
    );
    expect(await keys(s, ME)).toEqual(['2024/01']);
    await scribble(idb, 'details', [
      [`${ME}|2024/01`, { f: 1, d }],
      [`${ME}|2024/02`, { f: 2, d }],
      [`${ME}|2024/03`, { f: 1, d: [{ ...d[0], rs: 'win' }] }],
      [`${ME}|2024/04`, { f: 1, d: 'details' }],
      [`${ME}|2024/05`, { f: 1, d: [{ ...d[0], sf: 3 }] }],
      [`${ME}|2024/06`, undefined],
    ]);
    const got = await s.details(ME, ['2024/01', '2024/02', '2024/03', '2024/04', '2024/05', '2024/06']);
    expect(Array.from(got.keys())).toEqual(['2024/01']);
    await scribble(idb, 'accounts', [
      [ME, { f: 1, at: 1 }],
      ['chess.com:b', { f: 2, profile: {}, at: 1 }],
      ['chess.com:c', { f: 1, profile: {}, at: '1' }],
      ['chess.com:d', 'an account'],
    ]);
    for (const name of [ME, 'chess.com:b', 'chess.com:c', 'chess.com:d'])
      expect(await s.account(name)).toBeUndefined();
    await scribble(idb, 'state', [
      ['a', { f: 1 }],
      ['b', { f: 2, v: 'two' }],
      ['c', 'three'],
      ['lease|api.chess.com', { f: 1, tab: 'tab-x', until: '99999' }],
      ['lease|lichess.org', { f: 2, tab: 'tab-x', until: 99_999 }],
      ['line|api.chess.com', { f: 1, v: 'tab-y' }],
      ['line|lichess.org', { f: 1, v: [{ tab: 'tab-y' }, null, 'tab-z', { tab: 7, until: 99_999 }] }],
      ['quiet|api.chess.com', { f: 1, v: '99999' }],
      ['quiet|lichess.org', { f: 2, v: 99_999 }],
    ]);
    for (const name of ['a', 'b', 'c']) expect(await s.get(name)).toBeUndefined();
    // A lease, a place in line or a quiet that is not in the shape this code writes is none: the
    // turn can be taken.
    expect(await mine(s.lease('api.chess.com', 'tab-a', 0, 30_000))).toBe(true);
    expect(await mine(s.lease('lichess.org', 'tab-a', 0, 30_000))).toBe(true);
    await s.release('lichess.org', 'tab-a');
    await s.quiet('lichess.org', 0, 1000);
    expect(await mine(s.lease('lichess.org', 'tab-a', 1000, 30_000))).toBe(true);
  });

  it('reads no clock and draws no random numbers: times come in as arguments', () => {
    const source = readFileSync(new URL('../../../src/data/store.ts', import.meta.url), 'utf8');
    expect(source).not.toMatch(/Math\.random|Date\.now|new Date\(\)|performance\.now/);
  });
});

describe('a newer release', () => {
  it('runs each migration in order, from the version the database has, in the upgrade transaction', async () => {
    const ran: string[] = [];
    const first = (db: IDBDatabase, tx: IDBTransaction): void => {
      ran.push(`0 to 1, ${tx.mode}`);
      MIGRATIONS[0](db, tx);
    };
    const second = (db: IDBDatabase, tx: IDBTransaction): void => {
      ran.push(`1 to 2, ${tx.mode}, stores: ${Array.from(db.objectStoreNames).join(' ')}`);
      const state = tx.objectStore('state');
      const rq = state.get('release');
      rq.onsuccess = () => {
        const was = rq.result as { v: string } | undefined;
        if (was) state.put({ f: 1, v: `${was.v}, moved on` }, 'release');
      };
    };
    const idb = new IDBFactory();
    const one = await openStore({ indexedDB: idb, IDBKeyRange }, { migrations: [first] });
    await one.set('release', 'one');
    expect(ran).toEqual(['0 to 1, versionchange']);
    const two = await openStore({ indexedDB: idb, IDBKeyRange }, { migrations: [first, second] });
    expect(ran).toEqual([
      '0 to 1, versionchange',
      '1 to 2, versionchange, stores: accounts details months state',
    ]);
    expect(await two.get('release')).toBe('one, moved on');
    expect([one.kept, two.kept]).toEqual([false, true]);
    expect(await idb.databases()).toEqual([{ name: DB_NAME, version: 2 }]);
    // From nothing, both, in order.
    ran.length = 0;
    const fresh = await openStore(
      { indexedDB: new IDBFactory(), IDBKeyRange },
      { migrations: [first, second] },
    );
    expect(fresh.kept).toBe(true);
    expect(ran.map((r) => r.slice(0, 6))).toEqual(['0 to 1', '1 to 2']);
  });

  it('is never kept waiting: a store closes its connection when asked, and carries on in memory, starting empty', async () => {
    const idb = new IDBFactory();
    let opens = 0;
    const counting = {
      open: (name: string, version?: number) => {
        opens++;
        return idb.open(name, version);
      },
    } as unknown as IDBFactory;
    const s = await openStore({ indexedDB: counting, IDBKeyRange });
    const { m, d } = month(1);
    await s.put(ME, '2024/03', m, d);
    await s.lease('api.chess.com', 'tab-a', 0, 30_000);
    expect(await openOrBlocked(idb, DB_NAME, DB_VERSION + 1)).toBe('opened');
    expect(s.kept).toBe(false);
    expect((await s.months(ME)).size).toBe(0);
    expect(await mine(s.lease('api.chess.com', 'tab-b', 0, 30_000))).toBe(true);
    await s.put(ME, '2024/04', m, d);
    expect(await keys(s, ME)).toEqual(['2024/04']);
    expect((await dump(idb, DB_NAME, 'months')).map(([k]) => k)).toEqual([`${ME}|2024/03`]);
    expect(opens).toBe(1);
    expect(s.kept).toBe(false);
  });

  it('turns a store to memory when the browser closes its connection', async () => {
    const idb = new IDBFactory();
    let db: IDBDatabase | undefined;
    const keeping = {
      open: (name: string, version?: number) => {
        const rq = idb.open(name, version);
        rq.addEventListener('success', () => (db = rq.result));
        return rq;
      },
    } as unknown as IDBFactory;
    const s = await openStore({ indexedDB: keeping, IDBKeyRange });
    db!.close();
    const { m, d } = month(1);
    await s.put(ME, '2024/03', m, d);
    expect(s.kept).toBe(false);
    expect(await keys(s, ME)).toEqual(['2024/03']);
  });
});

describe('a browser that will not keep anything', () => {
  /** That the store works, in memory, with nothing kept. */
  async function inMemory(s: Store): Promise<void> {
    expect(s.kept).toBe(false);
    const { m, d } = month(1);
    await s.put(ME, '2024/03', m, d);
    expect(await keys(s, ME)).toEqual(['2024/03']);
  }

  it('gives a store in memory when indexedDB is missing', async () => {
    await inMemory(await openStore({ indexedDB: undefined as unknown as IDBFactory, IDBKeyRange }));
    await inMemory(
      await openStore({
        indexedDB: new IDBFactory(),
        IDBKeyRange: undefined as unknown as typeof IDBKeyRange,
      }),
    );
  });

  it('gives a store in memory when indexedDB throws as it is touched or opened, and asks it once only', async () => {
    // A browser that refuses is asked once: every read and write after it goes to memory.
    let touched = 0;
    const refusing = {
      get indexedDB(): IDBFactory {
        touched++;
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      IDBKeyRange,
    };
    const first = await openStore(refusing);
    await inMemory(first);
    await first.set('breaker|chess.com', { until: 9, why: 'server' });
    expect(await first.get('breaker|chess.com')).toEqual({ until: 9, why: 'server' });
    expect(touched).toBe(1);
    let opened = 0;
    const throwing = {
      open: () => {
        opened++;
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    } as unknown as IDBFactory;
    const second = await openStore({ indexedDB: throwing, IDBKeyRange });
    await inMemory(second);
    expect(await keys(second, ME)).toEqual(['2024/03']);
    expect(opened).toBe(1);
  });

  it('gives a store in memory when the database fails to open, as in a private window', async () => {
    const failing = {
      open: () => {
        const rq = {
          error: new DOMException('A mutation operation was attempted.', 'InvalidStateError'),
        } as {
          error: DOMException;
          onerror?: (e: Event) => void;
        };
        queueMicrotask(() => rq.onerror?.(new Event('error')));
        return rq;
      },
    } as unknown as IDBFactory;
    await inMemory(await openStore({ indexedDB: failing, IDBKeyRange }));
  });

  it('gives a store in memory when the open is never answered, as some versions of Safari leave it', async () => {
    const silent = { open: () => ({}) } as unknown as IDBFactory;
    const s = await openStore({ indexedDB: silent, IDBKeyRange }, { openMs: 10 });
    await inMemory(s);
  });

  it('lets a connection go that comes after the store has stopped waiting for it', async () => {
    let late: { onsuccess?: () => void; result: { close: () => void } } | undefined;
    let closed = false;
    const slow = {
      open: () => (late = { result: { close: () => (closed = true) } }),
    } as unknown as IDBFactory;
    await inMemory(await openStore({ indexedDB: slow, IDBKeyRange }, { openMs: 10 }));
    late!.onsuccess!();
    expect(closed).toBe(true);
  });

  it('gives a store in memory when a newer release has upgraded the database, and leaves it as it is', async () => {
    const idb = new IDBFactory();
    (await opened(idb.open(DB_NAME, 5))).close();
    await inMemory(await openStore({ indexedDB: idb, IDBKeyRange }));
    expect(await idb.databases()).toEqual([{ name: DB_NAME, version: 5 }]);
  });

  it('gives a store in memory when a migration fails, and the upgrade is undone', async () => {
    const idb = new IDBFactory();
    const s = await openStore({ indexedDB: idb, IDBKeyRange });
    await s.set('kept', 'before');
    const broken = (): void => {
      throw new Error('This migration cannot run.');
    };
    await inMemory(await openStore({ indexedDB: idb, IDBKeyRange }, { migrations: [...MIGRATIONS, broken] }));
    expect(await idb.databases()).toEqual([{ name: DB_NAME, version: 1 }]);
    expect(await dump(idb, DB_NAME, 'state')).toEqual([['kept', { f: 1, v: 'before' }]]);
  });

  it('gives a store in memory when an upgrade is still blocked after blockedMs, and lets the connection go when it comes', async () => {
    const idb = new IDBFactory();
    const stuck = await stuckTab(idb);
    const s = await openStore(
      { indexedDB: idb, IDBKeyRange },
      { migrations: [...MIGRATIONS, () => undefined], blockedMs: 0 },
    );
    await inMemory(s);
    // The tab that held things up closes at last. The upgrade goes ahead, and the store lets go
    // of the connection it no longer wants, so that it holds up no one else.
    stuck.close();
    expect(await openOrBlocked(idb, DB_NAME, 3)).toBe('opened');
    expect(s.kept).toBe(false);
  });

  it('opens the database when what blocked it lets go in time', async () => {
    const idb = new IDBFactory();
    const stuck = await stuckTab(idb);
    const releasing = {
      open: (name: string, version?: number) => {
        const rq = idb.open(name, version);
        rq.addEventListener('blocked', () => stuck.close());
        return rq;
      },
    } as unknown as IDBFactory;
    const s = await openStore(
      { indexedDB: releasing, IDBKeyRange },
      { migrations: [...MIGRATIONS, () => undefined], blockedMs: 60_000 },
    );
    expect(s.kept).toBe(true);
  });
});

describe('the store a worker hands out before its database has opened', () => {
  it('passes every call on to the one store that comes, a call made before it came included', async () => {
    let give: (s: Store) => void = () => undefined;
    const lazy = lazyStore(new Promise<Store>((res) => (give = res)));
    const { m, d } = month(1);
    const put = lazy.put(ME, '2024/03', m, d);
    const set = lazy.set('breaker|chess.com', { until: 9, why: 'server' });
    const inner = memoryStore();
    give(inner);
    await Promise.all([put, set]);
    expect(await keys(inner, ME)).toEqual(['2024/03']);
    expect(await inner.get('breaker|chess.com')).toEqual({ until: 9, why: 'server' });
    expect(await keys(lazy, ME)).toEqual(['2024/03']);
    expect((await lazy.details(ME, ['2024/03'])).get('2024/03')).toEqual(d);
    // A part of a month is passed on as a part: it is not kept over the month finished.
    const part = month(2, { done: false });
    await lazy.put(ME, '2024/03', part.m, part.d, true);
    expect((await inner.months(ME)).get('2024/03')).toEqual(m);
  });

  it('says that it keeps things until the store comes, and then what that store says', async () => {
    let give: (s: Store) => void = () => undefined;
    const lazy = lazyStore(new Promise<Store>((res) => (give = res)));
    expect(lazy.kept).toBe(true);
    give(memoryStore());
    await Promise.resolve();
    expect(lazy.kept).toBe(false);
  });
});
