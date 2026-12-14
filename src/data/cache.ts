// Finished months, kept in the browser so that a second visit does not download them again.
//
// The format is fixed: database "chess-insights" at version 1, store "months",
// key "username|YYYY/MM", value { s: 3, g: records, v: variant count }.
// Change any of it and every returning visitor's cache is orphaned.

import type { GameRecord } from '../core/types.ts';

export const DB_NAME = 'chess-insights';
export const DB_VERSION = 1;
export const STORE = 'months';
/** The format number. A stored month with any other number is ignored. */
export const SCHEMA = 3;

export interface CachedMonth {
  s: number;
  /** The month's games. */
  g: GameRecord[];
  /** How many variant games were left out. */
  v: number;
}

export interface MonthCache {
  getMany(keys: readonly string[]): Promise<Map<string, CachedMonth>>;
  put(key: string, value: CachedMonth): Promise<void>;
  /** Delete every month stored for a username. */
  drop(user: string): Promise<void>;
}

/** A cache that keeps nothing. The sample report uses it. */
export const noCache: MonthCache = {
  getMany: () => Promise.resolve(new Map()),
  put: () => Promise.resolve(),
  drop: () => Promise.resolve(),
};

/** The two IndexedDB globals the cache uses. Read late, because some browsers throw when they are touched. */
export interface IdbEnv {
  indexedDB: IDBFactory;
  IDBKeyRange: Pick<typeof IDBKeyRange, 'bound'>;
}

/**
 * The IndexedDB cache. Every failure is swallowed: without a cache the site
 * still works, it just downloads more.
 */
export function idbCache(env: () => IdbEnv): MonthCache {
  let p: Promise<IDBDatabase | null> | null = null;
  const open = (): Promise<IDBDatabase | null> => {
    if (p) return p;
    p = new Promise((res) => {
      try {
        const rq = env().indexedDB.open(DB_NAME, DB_VERSION);
        rq.onupgradeneeded = () => rq.result.createObjectStore(STORE);
        rq.onsuccess = () => res(rq.result);
        rq.onerror = rq.onblocked = () => res(null);
      } catch {
        res(null);
      }
    });
    return p;
  };
  return {
    async getMany(keys) {
      const db = await open();
      const out = new Map<string, CachedMonth>();
      if (!db || !keys.length) return out;
      return new Promise((res) => {
        try {
          const st = db.transaction(STORE).objectStore(STORE);
          let left = keys.length;
          for (const k of keys) {
            const rq = st.get(k) as IDBRequest<CachedMonth | undefined>;
            rq.onsuccess = () => {
              if (rq.result?.s === SCHEMA) out.set(k, rq.result);
              if (!--left) res(out);
            };
            rq.onerror = () => {
              if (!--left) res(out);
            };
          }
        } catch {
          res(out);
        }
      });
    },
    async put(key, value) {
      const db = await open();
      if (!db) return;
      try {
        db.transaction(STORE, 'readwrite').objectStore(STORE).put(value, key);
      } catch {
        // Full or blocked storage: carry on without caching this month.
      }
    },
    async drop(user) {
      const db = await open();
      if (!db) return;
      try {
        db.transaction(STORE, 'readwrite')
          .objectStore(STORE)
          .delete(env().IDBKeyRange.bound(user + '|', user + '|\uffff'));
      } catch {
        // Nothing to do: the months stay until the browser clears them.
      }
    },
  };
}
