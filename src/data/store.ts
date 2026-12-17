// What the browser keeps between visits: every month of every account looked up, the details of
// their games, a few small values, and each site's turn: the lease that keeps two tabs from asking
// a site at once, the line of tabs waiting for it, and the quiet a site asked for after a 429.
//
// The database is a new one. The site from before step 3 keeps its own ("chess-insights",
// version 1), which this code never opens, so that it can be put back and still find what it
// wrote. Every value carries a format number, and a value that is not in the shape this code
// writes is left out when read, because another script on the same origin can write here too.
// No clock and no randomness: times come in as arguments.

import type { GameDetail, GameRecord } from '../core/types.ts';

/** One month of one account, as the report reads it. */
export interface MonthEntry {
  /** The games, in the order they ended. */
  g: GameRecord[];
  /** Games left out because they were variants. */
  v: number;
  /** Games left out because they could not be read. */
  x: number;
  /** A finished month: it will not change, and is never asked for again. */
  done: boolean;
  /** When it was stored, in ms. */
  at: number;
  /**
   * chess.com no longer has the month: it answered 410 Gone. The month has no games, and the
   * report says why. Only ever true: a month chess.com still has carries no mark.
   */
  gone?: boolean;
}

/** What is known about an account besides its games. */
export interface AccountEntry {
  /** The profile as the site gave it. */
  profile: unknown;
  /** When the account was last checked, in ms. */
  at: number;
  /** What a source needs to carry on where it stopped: the list of months, a cursor. Its own business. */
  plan?: unknown;
}

export interface Store {
  /** false when nothing can be kept: the database would not open, or a newer release has taken it over, and everything lives in memory until the page closes; or the browser has refused to keep a month (a full disk, say), whose games then live in memory only. It can turn false during the store's life, never back. */
  readonly kept: boolean;
  /**
   * Every stored month of an account, by "YYYY/MM", in order. `account` is a string such as
   * "chess.com:hikaru". With `yms`, only those months, each read by its key: a look at a few months
   * that does not read the whole account. Months not stored are left out.
   */
  months(account: string, yms?: readonly string[]): Promise<Map<string, MonthEntry>>;
  /** The details of some months of an account, by "YYYY/MM", each as `put` was given them: in the order of that month's `g`. Months not stored are left out. */
  details(account: string, yms: readonly string[]): Promise<Map<string, GameDetail[]>>;
  /**
   * Keep a month and its details, in one transaction. Resolves once the transaction has completed,
   * so that a visitor who leaves the moment after loses nothing; rejects with the browser's error (a
   * full disk, say), and then keeps neither. With `part`, the month is what has come of it so far (a
   * Lichess month still arriving), and is kept only over less of it: never over the month finished,
   * or more of it, that another tab kept meanwhile. That is read and written in the same
   * transaction, so no other tab's write comes between.
   */
  put(account: string, ym: string, m: MonthEntry, d: readonly GameDetail[], part?: boolean): Promise<void>;
  account(account: string): Promise<AccountEntry | undefined>;
  putAccount(account: string, a: AccountEntry): Promise<void>;
  /** Delete everything kept for these accounts: their months, details and account entries. */
  drop(accounts: readonly string[]): Promise<void>;
  /** Small values that are no account's: a site's breaker, say. Names that begin "lease|", "line|" and "quiet|" are the turns'. */
  get(key: string): Promise<unknown>;
  set(key: string, value: unknown): Promise<void>;
  /**
   * Ask for the turn at `site` for `tab`, at `now`: one readwrite transaction, so that two tabs
   * cannot both have it. The tab that holds the lease renews it until `until` (ms), whatever else
   * is waiting. Another tab takes it only when no lease of another tab lasts past `now`, the site
   * is not quiet, and no other tab has been waiting longer: tabs take turns. A tab that does not
   * get it keeps its place in the line, or joins it at the end, until `until`. A lease or a place
   * that ends after `until`, which no tab on this clock can have written (the clock has stepped
   * back, or another script wrote it), is taken to end at `until`, and kept so. The tab that has
   * the turn is told whether another is waiting for it.
   */
  lease(site: string, tab: string, now: number, until: number): Promise<Lease>;
  /** Give the lease back, if this tab holds it, and leave the line. */
  release(site: string, tab: string): Promise<void>;
  /**
   * No tab may take the turn at `site` before `until` (ms): the site asked for a wait. The later
   * of this and a quiet already kept is kept. A quiet that ends more than `QUIET_MS` after `now`
   * is not believed.
   */
  quiet(site: string, now: number, until: number): Promise<void>;
}

/** What a tab is told when it asks for a site's turn. */
export interface Lease {
  /** The turn is this tab's, until the `until` it asked for. */
  mine: boolean;
  /** When it is not: the time before which no tab may ask the site, in ms. 0 when another tab is the reason. */
  quiet: number;
  /** When it is: another tab is waiting in the line for it. */
  wanted: boolean;
}

/** The longest quiet a site can ask for, in ms, as the client keeps one: five minutes. */
export const QUIET_MS = 5 * 60 * 1000;

export const DB_NAME = 'chess-insights-2';

const NAMES = ['months', 'details', 'accounts', 'state'] as const;
type Name = (typeof NAMES)[number];

/** In order: migration i takes the database from version i to version i + 1. Version 1 makes the stores. */
export const MIGRATIONS: readonly ((db: IDBDatabase, tx: IDBTransaction) => void)[] = [
  // Months and details under "<account>|<YYYY/MM>", accounts under the account, small values and
  // leases under their names. Keys are given with each value.
  (db) => {
    for (const name of NAMES) db.createObjectStore(name);
  },
];
export const DB_VERSION = MIGRATIONS.length;

/** The format number of every value this code writes. */
const F = 1;
const LEASE = 'lease|';
/** The tabs waiting for a site's turn, in the order they came: a small value, a list of places. */
const LINE = 'line|';
/** The time before which no tab may ask a site: a small value. */
const QUIET = 'quiet|';

/**
 * A check that a value is an object with these fields: "name:type", where the type is what typeof
 * says, "array", or "any" for a field that need only be there. "?" after a name: it may be missing.
 */
function fits(spec: string): (v: unknown) => boolean {
  const fields = spec.split(' ').map((f) => f.split(':'));
  return (v) =>
    typeof v === 'object' &&
    v !== null &&
    fields.every(([name, type]) => {
      const maybe = name.endsWith('?');
      const key = maybe ? name.slice(0, -1) : name;
      const x = (v as Record<string, unknown>)[key];
      if (maybe && x === undefined) return true;
      return type === 'any' ? key in v : type === 'array' ? Array.isArray(x) : typeof x === type;
    });
}

/** A check that a value is one this code wrote: this format number, and the fields in `spec`. */
function ours<T>(spec: string): (v: unknown) => v is T {
  const shape = fits('f:number ' + spec);
  return (v): v is T => shape(v) && (v as { f: number }).f === F;
}

// Each game is checked too: a record of the wrong shape would throw somewhere in the report, far
// from here. A month with one is left out whole, and is asked for again.
const isRecord = fits(
  'u:string t:number s:number c:string r:number m:string k:string tc:string ra:boolean me:number op:number e:string p:string n:number ck:array',
);
const isDetail = fits(
  'u:string site:string o:string mv:string cl:array f:string sf?:string ac?:array rs:array op:string',
);
const isMonth = ours<MonthEntry>('g:array v:number x:number done:boolean at:number gone?:boolean');
const isDetails = ours<{ d: GameDetail[] }>('d:array');
const isAccount = ours<AccountEntry>('profile:any at:number');
const isValue = ours<{ v: unknown }>('v:any');
const isLease = ours<{ tab: string; until: number }>('tab:string until:number');
/** A tab's place in a site's line: the shape of a lease, which it is a claim to. */
const isPlace = fits('tab:string until:number') as (v: unknown) => v is { tab: string; until: number };

/** The places in a value kept under LINE, in order: none when it is not a list of places. */
const placesIn = (w: unknown): { tab: string; until: number }[] =>
  isValue(w) && Array.isArray(w.v) ? (w.v as unknown[]).filter(isPlace) : [];

/** The time a value kept under QUIET names, when it ends after `now` and no later than QUIET_MS after it; else 0. */
const quietIn = (q: unknown, now: number): number =>
  isValue(q) && typeof q.v === 'number' && q.v > now && q.v <= now + QUIET_MS ? q.v : 0;

/** One transaction's work. Reads answer through callbacks, as IndexedDB's requests do, so that the transaction is still open for the write that follows a read. */
interface Tx {
  get(name: Name, key: string, then: (value: unknown) => void): void;
  /** The keys that begin with `prefix`, in order, and their values when `values` is true. */
  scan(name: Name, prefix: string, values: boolean, then: (keys: string[], values: unknown[]) => void): void;
  put(name: Name, key: string, value: unknown): void;
  del(name: Name, key: string): void;
}

/** Run `work` in one transaction. Resolves once it has completed; rejects, keeping none of it, when it fails. */
type Run = (names: Name[], write: boolean, work: (tx: Tx) => void) => Promise<void>;

/**
 * Whether a key under `prefix` ("<account>|") is that account's own. The key range also holds the
 * months of an account whose name goes on from there, "file:a|b" under "file:a|", say.
 */
const own = (prefix: string, key: string): boolean => !key.includes('|', prefix.length);

/** The store, the same over IndexedDB and in memory. */
function over(run: Run, kept: () => boolean): Store {
  // Once the browser has refused to keep a month, the store keeps nothing it can count on.
  let refused = false;
  return {
    get kept() {
      return kept() && !refused;
    },
    async months(account, yms) {
      const out = new Map<string, MonthEntry>();
      const prefix = account + '|';
      const read = (ym: string, m: unknown): void => {
        if (isMonth(m) && m.g.every(isRecord))
          out.set(ym, {
            g: m.g,
            v: m.v,
            x: m.x,
            done: m.done,
            at: m.at,
            ...(m.gone ? { gone: true } : {}),
          });
      };
      await run(['months'], false, (tx) => {
        if (yms) for (const ym of yms) tx.get('months', prefix + ym, (m) => read(ym, m));
        else
          tx.scan('months', prefix, true, (keys, values) =>
            keys.forEach((key, i) => {
              if (own(prefix, key)) read(key.slice(prefix.length), values[i]);
            }),
          );
      });
      return out;
    },
    async details(account, yms) {
      const out = new Map<string, GameDetail[]>();
      await run(['details'], false, (tx) => {
        for (const ym of yms)
          tx.get('details', `${account}|${ym}`, (d) => {
            if (isDetails(d) && d.d.every(isDetail)) out.set(ym, d.d);
          });
      });
      return out;
    },
    put: (account, ym, m, d, part) =>
      run(['months', 'details'], true, (tx) => {
        const key = `${account}|${ym}`;
        const write = (): void => {
          tx.put('months', key, {
            f: F,
            g: m.g,
            v: m.v,
            x: m.x,
            done: m.done,
            at: m.at,
            ...(m.gone ? { gone: true } : {}),
          });
          tx.put('details', key, { f: F, d });
        };
        if (part)
          tx.get('months', key, (old) => {
            if (!isMonth(old) || (!old.done && old.g.length < m.g.length)) write();
          });
        else write();
      }).catch((e: Error) => {
        refused = true;
        throw e;
      }),
    async account(account) {
      let out: AccountEntry | undefined;
      await run(['accounts'], false, (tx) =>
        tx.get('accounts', account, (a) => {
          if (isAccount(a)) out = { profile: a.profile, at: a.at, plan: a.plan };
        }),
      );
      return out;
    },
    putAccount: (account, a) =>
      run(['accounts'], true, (tx) =>
        tx.put('accounts', account, { f: F, profile: a.profile, at: a.at, plan: a.plan }),
      ),
    drop: (accounts) =>
      run(['months', 'details', 'accounts'], true, (tx) => {
        for (const account of accounts) {
          const prefix = account + '|';
          for (const name of ['months', 'details'] as const)
            tx.scan(name, prefix, false, (keys) => {
              for (const key of keys) if (own(prefix, key)) tx.del(name, key);
            });
          tx.del('accounts', account);
        }
      }),
    async get(key) {
      let out: unknown;
      await run(['state'], false, (tx) =>
        tx.get('state', key, (s) => {
          if (isValue(s)) out = s.v;
        }),
      );
      return out;
    },
    set: (key, value) => run(['state'], true, (tx) => tx.put('state', key, { f: F, v: value })),
    async lease(site, tab, now, until) {
      const out: Lease = { mine: false, quiet: 0, wanted: false };
      await run(['state'], true, (tx) =>
        tx.get('state', LEASE + site, (l) =>
          tx.get('state', LINE + site, (w) =>
            tx.get('state', QUIET + site, (q) => {
              // A lease or a place that ends after the one asked for was written by a clock ahead
              // of this one: the clock has stepped back since, or another script wrote it.
              // Believed, it could keep every tab from the site for good. Passed over, it would let
              // this tab ask while the tab that holds it may still be asking. So it ends when this
              // tab's own would, and is written back so: a tab that is there renews it, and one
              // that has gone leaves it to run out.
              let lease: { tab: string; until: number } | null = null;
              if (isLease(l)) {
                lease = { tab: l.tab, until: Math.min(l.until, until) };
                if (l.until > until) tx.put('state', LEASE + site, { f: F, ...lease });
              }
              const places = placesIn(w);
              const line = places
                .map((p) => ({ tab: p.tab, until: Math.min(p.until, until) }))
                .filter((p) => p.until > now);
              const at = line.findIndex((p) => p.tab === tab);
              const write = (): void => {
                if (line.length) tx.put('state', LINE + site, { f: F, v: line });
                else tx.del('state', LINE + site);
              };
              if (places.some((p) => p.until > until)) write();
              const take = (): void => {
                if (at >= 0) {
                  line.splice(at, 1);
                  write();
                }
                tx.put('state', LEASE + site, { f: F, tab, until });
                out.mine = true;
                out.wanted = line.length > 0;
              };
              // The tab that holds it renews it, even once it has run out, while no other has taken it.
              if (lease?.tab === tab) return take();
              const quiet = quietIn(q, now);
              const held = lease !== null && lease.until > now;
              // Another tab came to the line first, and has not given up its place.
              const behind = at < 0 ? line.length > 0 : at > 0;
              if (!held && !quiet && !behind) return take();
              if (at < 0) line.push({ tab, until });
              else line[at] = { tab, until };
              write();
              out.quiet = quiet;
            }),
          ),
        ),
      );
      return out;
    },
    release: (site, tab) =>
      run(['state'], true, (tx) =>
        tx.get('state', LEASE + site, (l) => {
          if (isLease(l) && l.tab === tab) tx.del('state', LEASE + site);
          tx.get('state', LINE + site, (w) => {
            const line = placesIn(w);
            const rest = line.filter((p) => p.tab !== tab);
            if (rest.length === line.length) return;
            if (rest.length) tx.put('state', LINE + site, { f: F, v: rest });
            else tx.del('state', LINE + site);
          });
        }),
      ),
    quiet: (site, now, until) =>
      run(['state'], true, (tx) =>
        tx.get('state', QUIET + site, (q) => {
          if (quietIn(q, now) >= until) return;
          tx.put('state', QUIET + site, { f: F, v: until });
        }),
      ),
  };
}

/**
 * A copy of a value, as IndexedDB's structured clone gives it, for the kinds of value the site
 * keeps. A function or a symbol cannot be kept there, and is refused here the same way.
 */
function copy(v: unknown): unknown {
  if (typeof v === 'function' || typeof v === 'symbol')
    throw new DOMException(`A ${typeof v} cannot be kept.`, 'DataCloneError');
  if (typeof v !== 'object' || v === null) return v;
  if (Array.isArray(v)) return v.map(copy);
  if (v instanceof Date) return new Date(v.getTime());
  if (v instanceof Map) {
    const m = new Map<unknown, unknown>();
    v.forEach((x, k) => m.set(copy(k), copy(x)));
    return m;
  }
  if (v instanceof Set) {
    const s = new Set<unknown>();
    v.forEach((x) => s.add(copy(x)));
    return s;
  }
  const o: Record<string, unknown> = {};
  for (const k of Object.keys(v)) o[k] = copy((v as Record<string, unknown>)[k]);
  return o;
}

/** Transactions in memory: what is put is copied in, what is read is copied out, and a transaction that fails is undone. */
function inMemory(): Run {
  const tables = {} as Record<Name, Map<string, unknown>>;
  for (const name of NAMES) tables[name] = new Map();
  return (_names, _write, work) => {
    const undo: (() => void)[] = [];
    const change = (name: Name, key: string, keep: boolean, value?: unknown): void => {
      const t = tables[name];
      const had = t.has(key);
      const old = t.get(key);
      if (keep) t.set(key, value);
      else t.delete(key);
      undo.push(() => (had ? t.set(key, old) : t.delete(key)));
    };
    return new Promise((res, rej: (e: Error) => void) => {
      try {
        work({
          get: (name, key, then) => then(copy(tables[name].get(key))),
          scan: (name, prefix, values, then) => {
            const t = tables[name];
            // The same keys, in the same order, as IndexedDB's key range gives.
            const keys = Array.from(t.keys())
              .filter((k) => k >= prefix && k <= prefix + '\uffff')
              .sort();
            then(keys, values ? keys.map((k) => copy(t.get(k))) : []);
          },
          put: (name, key, value) => change(name, key, true, copy(value)),
          del: (name, key) => change(name, key, false),
        });
        res();
      } catch (e) {
        for (const u of undo.reverse()) u();
        rej(e as Error);
      }
    });
  };
}

/** Transactions in IndexedDB. Throws at once, and not through the promise, when the connection has closed. */
function onDisk(db: IDBDatabase, K: typeof IDBKeyRange): Run {
  return (names, write, work) => {
    const t = db.transaction(names, write ? 'readwrite' : 'readonly');
    return new Promise((res, rej: (e: Error) => void) => {
      const fail = (e: unknown): void => {
        rej(e as Error);
        try {
          t.abort();
        } catch {
          // It had finished already.
        }
      };
      const on = <R>(rq: IDBRequest<R>, then: (r: R) => void): void => {
        rq.onsuccess = () => {
          try {
            then(rq.result);
          } catch (e) {
            fail(e);
          }
        };
      };
      const range = (prefix: string): IDBKeyRange => K.bound(prefix, prefix + '\uffff');
      t.oncomplete = () => res();
      t.onabort = () => rej(t.error || new DOMException('The transaction was stopped.', 'AbortError'));
      try {
        work({
          get: (name, key, then) => on(t.objectStore(name).get(key), then),
          scan: (name, prefix, values, then) => {
            const s = t.objectStore(name);
            on(s.getAllKeys(range(prefix)), (keys) => {
              if (values) on(s.getAll(range(prefix)), (vs) => then(keys as string[], vs));
              else then(keys as string[], []);
            });
          },
          put: (name, key, value) => {
            t.objectStore(name).put(value, key);
          },
          del: (name, key) => {
            t.objectStore(name).delete(key);
          },
        });
      } catch (e) {
        fail(e);
      }
    });
  };
}

/** The store over an open connection, which carries on in memory, starting empty, once the connection is gone. */
function onDiskStore(db: IDBDatabase, K: typeof IDBKeyRange): Store {
  const disk = onDisk(db, K);
  let open = true;
  let memory: Run | undefined;
  const lose = (): void => {
    open = false;
    db.close();
  };
  // A newer release wants to upgrade the database: never stand in its way. And the browser can
  // close a connection itself, when the visitor clears the site's data, say.
  db.onversionchange = lose;
  db.onclose = lose;
  return over(
    (names, write, work) => {
      if (open)
        try {
          return disk(names, write, work);
        } catch {
          lose();
        }
      memory = memory || inMemory();
      return memory(names, write, work);
    },
    () => open,
  );
}

/** A store in memory: for the sample report, for tests, and when the database cannot be used. */
export function memoryStore(): Store {
  return over(inMemory(), () => false);
}

export interface IdbEnv {
  indexedDB: IDBFactory;
  IDBKeyRange: typeof IDBKeyRange;
}

/**
 * The store in IndexedDB. Resolves to a memory store (kept false) when the database cannot be
 * used: indexedDB missing or throwing, open failing (private windows, storage turned off), a
 * VersionError (a newer release has upgraded it), the open still blocked after `blockedMs`, or no
 * answer at all after `openMs`. Some versions of Safari can leave a first open unanswered until
 * something else touches the database, and a report must not wait on that (rule 4).
 * `env` is read in here, so a worker's own global scope can be passed, and a browser that throws
 * when indexedDB is touched gives a memory store too.
 */
export function openStore(
  env: IdbEnv,
  options: { migrations?: typeof MIGRATIONS; name?: string; blockedMs?: number; openMs?: number } = {},
): Promise<Store> {
  const { migrations = MIGRATIONS, name = DB_NAME, blockedMs = 1000, openMs = 2000 } = options;
  return new Promise((res) => {
    let given = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const whole = setTimeout(() => give(), openMs);
    const give = (db?: IDBDatabase, K?: typeof IDBKeyRange): void => {
      clearTimeout(timer);
      clearTimeout(whole);
      if (db && K && !given) res(onDiskStore(db, K));
      else {
        // A connection that comes after the store has given up waiting is let go, so that it
        // blocks no one's upgrade.
        if (db) db.close();
        res(memoryStore());
      }
      given = true;
    };
    try {
      const K = env.IDBKeyRange;
      const rq = env.indexedDB.open(name, migrations.length);
      rq.onupgradeneeded = (e) => {
        const tx = rq.transaction!;
        try {
          for (let v = e.oldVersion; v < migrations.length; v++) migrations[v](rq.result, tx);
        } catch {
          tx.abort();
        }
      };
      rq.onsuccess = () => give(rq.result, K);
      rq.onerror = (e) => {
        e.preventDefault();
        give();
      };
      rq.onblocked = () => {
        timer = setTimeout(() => give(), blockedMs);
      };
    } catch {
      give();
    }
  });
}

/**
 * A store to hand out at once, whose every call waits for the store `p` gives. A worker starts
 * answering before its database has opened. `kept` is true until the store is there, and then its own.
 */
export function lazyStore(p: Promise<Store>): Store {
  let s: Store | null = null;
  void p.then((x) => {
    s = x;
  });
  return {
    get kept() {
      return s ? s.kept : true;
    },
    months: (a, yms) => p.then((x) => x.months(a, yms)),
    details: (a, yms) => p.then((x) => x.details(a, yms)),
    put: (a, ym, m, d, part) => p.then((x) => x.put(a, ym, m, d, part)),
    account: (a) => p.then((x) => x.account(a)),
    putAccount: (a, e) => p.then((x) => x.putAccount(a, e)),
    drop: (a) => p.then((x) => x.drop(a)),
    get: (k) => p.then((x) => x.get(k)),
    set: (k, v) => p.then((x) => x.set(k, v)),
    lease: (site, tab, now, until) => p.then((x) => x.lease(site, tab, now, until)),
    release: (site, tab) => p.then((x) => x.release(site, tab)),
    quiet: (site, now, until) => p.then((x) => x.quiet(site, now, until)),
  };
}
