// The browser's cache of finished months. Its format is fixed: every returning visitor's
// browser already holds months written this way.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import {
  DB_NAME,
  DB_VERSION,
  idbCache,
  noCache,
  SCHEMA,
  STORE,
  type CachedMonth,
} from '../../../src/data/cache.ts';
import { record } from '../../support/records.ts';

/** A browser's database, and a cache on it. */
const fresh = (): { idb: IDBFactory; cache: ReturnType<typeof idbCache> } => {
  const idb = new IDBFactory();
  return { idb, cache: idbCache(() => ({ indexedDB: idb, IDBKeyRange })) };
};
const month = (games = 2, v = 1): CachedMonth => ({
  s: SCHEMA,
  g: Array.from({ length: games }, () => record()),
  v,
});
/** Everything a database holds, read without the cache's own code. */
const dump = (idb: IDBFactory): Promise<Record<string, unknown>> =>
  new Promise((res, rej) => {
    const rq = idb.open('chess-insights', 1);
    rq.onerror = () => rej(new Error('The database did not open.'));
    rq.onsuccess = () => {
      const store = rq.result.transaction('months').objectStore('months');
      const out: Record<string, unknown> = {};
      const cursor = store.openCursor();
      cursor.onsuccess = () => {
        const c = cursor.result;
        if (!c) {
          rq.result.close();
          res(out);
          return;
        }
        out[c.key as string] = c.value;
        c.continue();
      };
    };
  });
/** Writes are not waited for by the cache. A read that follows is behind them in the queue. */
const written = async (idb: IDBFactory): Promise<void> => {
  await dump(idb);
};

describe('the format', () => {
  it('is database "chess-insights", version 1, store "months", format number 3', () => {
    expect([DB_NAME, DB_VERSION, STORE, SCHEMA]).toEqual(['chess-insights', 1, 'months', 3]);
  });

  it('files a month under "username|YYYY/MM", as the value it was given', async () => {
    const { idb, cache } = fresh();
    const m = month();
    await cache.put('someone|2024/03', m);
    expect(await dump(idb)).toEqual({ 'someone|2024/03': m });
  });
});

describe('reading', () => {
  it('gives back the months it has, and leaves out the ones it has not', async () => {
    const { cache } = fresh();
    const a = month(3);
    const b = month(1, 0);
    await cache.put('someone|2024/03', a);
    await cache.put('someone|2024/04', b);
    const got = await cache.getMany(['someone|2024/03', 'someone|2024/04', 'someone|2024/05']);
    expect([...got.keys()]).toEqual(['someone|2024/03', 'someone|2024/04']);
    expect(got.get('someone|2024/03')).toEqual(a);
    expect(got.get('someone|2024/04')).toEqual(b);
  });

  it('passes over a month written in another format', async () => {
    const { cache } = fresh();
    await cache.put('someone|2024/03', { ...month(), s: 2 });
    await cache.put('someone|2024/04', month());
    expect([...(await cache.getMany(['someone|2024/03', 'someone|2024/04'])).keys()]).toEqual([
      'someone|2024/04',
    ]);
  });

  it('finds nothing in a browser that has never been here', async () => {
    expect((await fresh().cache.getMany(['someone|2024/03'])).size).toBe(0);
    expect((await fresh().cache.getMany([])).size).toBe(0);
  });

  it('replaces a month that is written again', async () => {
    const { cache } = fresh();
    await cache.put('someone|2024/03', month(1));
    const again = month(4);
    await cache.put('someone|2024/03', again);
    expect((await cache.getMany(['someone|2024/03'])).get('someone|2024/03')).toEqual(again);
  });
});

describe('forgetting a player', () => {
  it("deletes every month of theirs and nobody else's", async () => {
    const { idb, cache } = fresh();
    for (const key of ['ann|2024/01', 'ann|2026/12', 'anna|2024/01', 'an|2024/01', 'bob|2024/01'])
      await cache.put(key, month());
    await cache.drop('ann');
    await written(idb);
    // "anna" is not "ann", and neither is "an".
    expect(Object.keys(await dump(idb))).toEqual(['anna|2024/01', 'an|2024/01', 'bob|2024/01']);
  });

  it('does nothing for a player it holds nothing for', async () => {
    const { idb, cache } = fresh();
    await cache.put('ann|2024/01', month());
    await cache.drop('nobody');
    await written(idb);
    expect(Object.keys(await dump(idb))).toEqual(['ann|2024/01']);
  });
});

describe('a browser that refuses the cache', () => {
  it('is carried on without: nothing is read, and writing and deleting do nothing', async () => {
    const cache = idbCache(() => {
      throw new DOMException('The operation is insecure.', 'SecurityError');
    });
    expect((await cache.getMany(['someone|2024/03'])).size).toBe(0);
    await expect(cache.put('someone|2024/03', month())).resolves.toBeUndefined();
    await expect(cache.drop('someone')).resolves.toBeUndefined();
  });

  it('is asked once only', async () => {
    let asked = 0;
    const cache = idbCache(() => {
      asked++;
      throw new Error('no');
    });
    await cache.getMany(['a|2024/01']);
    await cache.put('a|2024/01', month());
    await cache.drop('a');
    expect(asked).toBe(1);
  });
});

describe('the cache that keeps nothing', () => {
  it('is what the sample report uses', async () => {
    await noCache.put('someone|2024/03', month());
    expect((await noCache.getMany(['someone|2024/03'])).size).toBe(0);
    await expect(noCache.drop('someone')).resolves.toBeUndefined();
  });
});
