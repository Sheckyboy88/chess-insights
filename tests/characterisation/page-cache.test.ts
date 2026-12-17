// The old page and the new page, side by side: what each keeps in the browser between
// visits. The cached months, the list of recent names, and what happens when the browser
// will not store anything, or holds something that neither page wrote.
// See tests/support/twin.ts.
//
// Step 3 gave the new page a database of its own ("chess-insights-2", src/data/store.ts), which
// keeps every game, and the new page never opens the old page's ("chess-insights"). So the two
// databases are not compared with each other. A test reads each page's own where it needs to,
// and gives each page what it is to find in its own, in that page's shape. What a visit asks for
// is checked on each page: a month that a page kept from an earlier visit is not asked for again,
// so the requests of the next visit show what each kept.

import { describe, expect, it } from 'vitest';
import { DB_NAME, DB_VERSION, MIGRATIONS } from '../../src/data/store.ts';
import { account, API, json, withAccounts } from '../support/archives.ts';
import { dumpCache, newProfile, seedCache, type Profile, type Trouble } from '../support/browser.ts';
import {
  snapshot,
  statusOf,
  textOf,
  Twin,
  ui,
  SITE,
  type LeaveOut,
  type Side,
  type Visit,
} from '../support/twin.ts';

const U300 = 'synthetic-player-300-games';
const LINK = `${SITE}?u=${U300}`;
const COULD_NOT = "Couldn't load games. ";
/** The finished months of the 300-game fixture on the day the fixtures are written for: January to November. */
const FINISHED = Array.from({ length: 11 }, (_, i) => `${U300}|2026/${String(i + 1).padStart(2, '0')}`);

type Profiles = Twin['profiles'];

/** The months the old page keeps in a profile. */
const keys = async (p: Profile): Promise<string[]> => (await dumpCache(p)).map(([k]) => k);
/** A month as the new page keeps it (src/data/store.ts), with no games in it. */
const OWN_MONTH = { f: 1, g: [], v: 0, x: 0, done: true, at: 0 };
/** Make the new page's own database as it makes it, holding these months, as an earlier visit might have left them. */
const seedOwn = (p: Profile, months: readonly (readonly [string, unknown])[]): Promise<void> =>
  new Promise((res, rej) => {
    const rq = p.idb.open(DB_NAME, DB_VERSION);
    rq.onupgradeneeded = () => MIGRATIONS.forEach((m) => m(rq.result, rq.transaction!));
    rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
    rq.onsuccess = () => {
      const db = rq.result;
      const tx = db.transaction('months', 'readwrite');
      for (const [k, v] of months) tx.objectStore('months').put(v, k);
      tx.oncomplete = () => {
        db.close();
        res();
      };
      tx.onerror = () => rej(tx.error ?? new Error('The months were not kept.'));
    };
  });
/** The new page's name for May, in its own database. */
const OWN_MAY = `chess.com:${U300}|2026/05`;
/** What the new page keeps for May. */
const ownStored = (p: Profile): Promise<unknown> =>
  new Promise((res, rej) => {
    const rq = p.idb.open(DB_NAME);
    rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
    rq.onsuccess = () => {
      const db = rq.result;
      const got = db.transaction('months').objectStore('months').get(OWN_MAY);
      got.onsuccess = () => {
        db.close();
        res(got.result);
      };
      got.onerror = () => rej(got.error ?? new Error('The month could not be read.'));
    };
  });
/** The months the new page keeps in a profile, by its own names for them. */
const ownKeys = (p: Profile): Promise<string[]> =>
  new Promise((res, rej) => {
    const rq = p.idb.open(DB_NAME);
    rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
    rq.onsuccess = () => {
      const db = rq.result;
      const all = db.transaction('months').objectStore('months').getAllKeys();
      all.onsuccess = () => {
        db.close();
        res(all.result.map(String));
      };
      all.onerror = () => rej(all.error ?? new Error('The months could not be read.'));
    };
  });
/** The addresses a page asked for, without the API's own address. */
const asked = (t: Twin, side: 'old' | 'neu' = 'old'): string[] =>
  t[side].net.log.map((r) => r.url.replace(`${API}/player/${U300}`, ''));
/** Whether the old page said, while loading, that this many months came from the cache. */
const saidFromCache = (t: Twin, months: number): boolean =>
  t.old.writes.some(
    (w) => w.where === 'status' && w.html.includes(`${months} months came from this browser's cache.`),
  );
const day = (d: number, h = 12, m = 0, s = 0, ms = 0): number => Date.UTC(2026, 11, d, h, m, s, ms);

/** The report a page is showing, as HTML. */
const reportOf = (s: Side): string => s.doc.querySelector('#report')!.innerHTML;
/** Everything a page keeps in localStorage, by key. */
const storage = (s: Side): [string, string][] | 'blocked' => {
  try {
    const ls = s.window.localStorage;
    return Array.from({ length: ls.length }, (_, i): [string, string] => {
      const k = ls.key(i)!;
      return [k, ls.getItem(k)!];
    }).sort();
  } catch {
    return 'blocked';
  }
};

const visit = async (v: Visit, profiles?: Profiles): Promise<Twin> => {
  const t = await Twin.open(v, profiles);
  await t.finish();
  return t;
};

/** What the new page says under its report in a browser that keeps nothing. */
const NOT_KEPT = "This browser isn't keeping these games, so the next visit downloads them again.";
/**
 * What the new page says under its report about keeping the games: '' when it says nothing. The
 * old page never says it, and the comparison leaves it out (NEW_PARTS in tests/support/twin.ts).
 */
const notKept = (t: Twin): string => {
  expect(t.old.doc.querySelector('#not-kept')).toBeNull();
  return t.neu.doc.querySelector('#not-kept')?.textContent ?? '';
};

describe('a second visit', () => {
  it('takes the finished months from the cache and asks only for the month in progress', async () => {
    const first = await visit({ url: LINK });
    expect(first.old.net.log).toHaveLength(14);
    expect(first.neu.net.log).toHaveLength(14);
    expect(saidFromCache(first, 0)).toBe(false);
    expect(notKept(first)).toBe('');
    const report = reportOf(first.old);
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED);

    const second = await visit({ url: LINK }, first.profiles);
    expect(asked(second)).toEqual(['', '/games/archives', '/games/2026/12']);
    expect(asked(second, 'neu')).toEqual(['', '/games/archives', '/games/2026/12']);
    expect(saidFromCache(second, 11)).toBe(true);
    expect(notKept(second)).toBe('');
    // The report made from the cache is the report made from the network.
    expect(reportOf(second.old)).toEqual(report);
    await second.close();
    expect(await keys(second.profiles.old)).toEqual(FINISHED);
  });

  it('reads nothing the other page stored: after a visit to either page, the other asks for every month', async () => {
    const first = await visit({ url: LINK });
    const report = reportOf(first.old);
    await first.close();
    const { old, neu } = first.profiles;
    const cached = await dumpCache(old);
    // Each page now opens the browser the other one used.
    const second = await visit({ url: LINK }, { old: neu, neu: old });
    expect(second.old.net.log).toHaveLength(14);
    expect(second.neu.net.log).toHaveLength(14);
    expect(saidFromCache(second, 11)).toBe(false);
    expect(reportOf(second.old)).toEqual(report);
    await second.close();
    // The new page left the old page's months as they were.
    expect(await dumpCache(old)).toEqual(cached);
  });

  it('asks again for the month before this one during the first two days of a month', async () => {
    const first = await visit({ url: LINK, now: day(2, 10) });
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED.slice(0, 10));

    const later = await visit({ url: LINK, now: day(2, 23, 59, 30) }, first.profiles);
    expect(asked(later)).toEqual(['', '/games/archives', '/games/2026/12', '/games/2026/11']);
    expect(asked(later, 'neu')).toEqual(asked(later));
    await later.close();
    expect(await keys(later.profiles.old)).toEqual(FINISHED.slice(0, 10));

    const third = await visit({ url: LINK, now: day(3, 0, 0, 1) }, later.profiles);
    expect(asked(third)).toEqual(['', '/games/archives', '/games/2026/12', '/games/2026/11']);
    expect(asked(third, 'neu')).toEqual(asked(third));
    await third.close();
    expect(await keys(third.profiles.old)).toEqual(FINISHED);

    // November is kept as finished now, by both: the next visit asks only for December.
    const fourth = await visit({ url: LINK, now: day(3, 12) }, third.profiles);
    expect(asked(fourth)).toEqual(['', '/games/archives', '/games/2026/12']);
    expect(asked(fourth, 'neu')).toEqual(asked(fourth));
    await fourth.close();
  });

  it.each([
    ['before midnight, and November is not kept', 20, 10],
    ['after midnight, and November is kept', 40, 11],
  ])(
    'decides which months are finished when the list of archives arrives: %s',
    async (_what, latency, kept) => {
      // The visitor presses the button 50 ms before the third day of the month begins.
      const t = await visit({ url: LINK, now: day(2, 23, 59, 59, 950), net: { latency: () => latency } });
      await t.close();
      expect(await keys(t.profiles.old)).toEqual(FINISHED.slice(0, kept));
      // What each page kept as finished shows in what it asks for the next day.
      const next = await visit({ url: LINK, now: day(3, 12) }, t.profiles);
      const expected = ['', '/games/archives', '/games/2026/12', ...(kept === 10 ? ['/games/2026/11'] : [])];
      expect(asked(next)).toEqual(expected);
      expect(asked(next, 'neu')).toEqual(expected);
      await next.close();
    },
  );

  it.each([
    ['years behind, and nothing is kept', Date.UTC(2020, 5, 15), 0],
    ['years ahead, and every month is kept', Date.UTC(2031, 0, 15), 12],
  ])('when the clock is wrong: %s', async (_what, now, kept) => {
    const t = await visit({ url: LINK, now });
    expect(t.text('#who h2')).toBe(U300);
    await t.close();
    expect(await keys(t.profiles.old)).toHaveLength(kept);
    // What each page kept as finished shows in what it asks for on the next visit, with the clock as wrong.
    const again = await visit({ url: LINK, now }, t.profiles);
    expect(again.old.net.log).toHaveLength(14 - kept);
    expect(asked(again, 'neu')).toEqual(asked(again));
    await again.close();
  });

  it('asks again for a month that could not be loaded', async () => {
    const first = await visit({
      url: LINK,
      net: { respond: (path) => (path.endsWith('/games/2026/05') ? json({}, 404) : undefined) },
    });
    expect(first.text('.warn')).toContain('2026/05');
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED.filter((k) => !k.endsWith('/05')));

    const second = await visit({ url: LINK }, first.profiles);
    expect(asked(second)).toEqual(['', '/games/archives', '/games/2026/12', '/games/2026/05']);
    expect(asked(second, 'neu')).toEqual(asked(second));
    expect(saidFromCache(second, 10)).toBe(true);
    expect(second.text('.warn')).not.toContain("Couldn't load");
    await second.close();
    expect(await keys(second.profiles.old)).toEqual(FINISHED);
  });

  it('keeps each name apart, whatever its spelling in the link', async () => {
    const first = await visit({ url: `${SITE}?u=Synthetic-Player-300-GAMES` });
    await first.close();
    expect(await keys(first.profiles.old)).toEqual(FINISHED);
    const second = await visit({ url: `${SITE}?u=synthetic-player-3000-games` }, first.profiles);
    // Nothing of the first name's is used for the second: 51 months, the profile and the list.
    expect(second.old.net.log).toHaveLength(53);
    expect(second.neu.net.log).toHaveLength(53);
    await second.close();
    expect(await keys(second.profiles.old)).toHaveLength(11 + 50);
  });
});

describe('a cache that neither page wrote', () => {
  // The old page's database, as another script or another version of the site might have left
  // it, which the new page never opens. Where a test gives the new page something odd to find, it
  // is in the new page's own database ("chess-insights-2", src/data/store.ts), in the new page's
  // shape for it.
  const MAY = `${U300}|2026/05`;
  const seeded = async (value: unknown, how?: { version?: number; store?: string }): Promise<Profiles> => {
    const profiles = { old: newProfile(), neu: newProfile() };
    for (const p of [profiles.old, profiles.neu]) await seedCache(p, [[MAY, value]], how);
    return profiles;
  };
  const stored = async (p: Profile): Promise<unknown> => new Map(await dumpCache(p)).get(MAY);

  // Each row: the month as the old page finds it in its database, and as the new page finds it
  // in its own. Each page ignores what it finds, asks for the month, and keeps it again.
  it.each([
    ['an older format', { s: 2, g: [], v: 0 }, { ...OWN_MONTH, f: 0 }],
    ['a format number that is text', { s: '3', g: [], v: 0 }, { ...OWN_MONTH, f: '1' }],
    ['no format number', { g: [], v: 0 }, { g: [], v: 0, x: 0, done: true, at: 0 }],
    ['text', 'May', 'May'],
    ['a number', 7, 7],
    ['a list', [1, 2, 3], [1, 2, 3]],
    ['nothing at all', null, null],
  ])('ignores a month stored as %s, asks for it, and stores it again', async (_what, value, own) => {
    const profiles = await seeded(value);
    await seedOwn(profiles.neu, [[OWN_MAY, own]]);
    const t = await visit({ url: LINK }, profiles);
    expect(t.old.net.log).toHaveLength(14);
    expect(t.neu.net.log).toHaveLength(14);
    expect(t.text('#who p')).toMatch(/^300 games from Jan 2026 to Dec 2026/);
    await t.close();
    expect(await stored(t.profiles.old)).toMatchObject({ s: 3, v: expect.any(Number) as number });
    expect(await keys(t.profiles.old)).toEqual(FINISHED);
    expect(await ownStored(t.profiles.neu)).toMatchObject({
      f: 1,
      v: expect.any(Number) as number,
      done: true,
    });
    expect(
      (await ownKeys(t.profiles.neu)).filter((k) => FINISHED.includes(k.replace('chess.com:', ''))),
    ).toEqual(FINISHED.map((k) => `chess.com:${k}`));
    // And left the old page's database as it was.
    expect(await stored(t.profiles.neu)).toEqual(value);
    expect(await keys(t.profiles.neu)).toEqual([MAY]);
  });

  it("believes a month stored in today's format, whatever the API would have said", async () => {
    // May with no games and 40 variant games, kept by each page in its own database and shape.
    const profiles = await seeded({ s: 3, g: [], v: 40 });
    const own = { ...OWN_MONTH, v: 40 };
    await seedOwn(profiles.neu, [[OWN_MAY, own]]);
    const t = await visit({ url: LINK }, profiles);
    expect(asked(t)).not.toContain('/games/2026/05');
    expect(t.old.net.log).toHaveLength(13);
    expect(asked(t, 'neu')).toEqual(asked(t));
    expect(saidFromCache(t, 1)).toBe(true);
    // May's games are missing, and its count of variant games is the stored one.
    expect(t.text('#who p')).toMatch(/^2\d\d games from Jan 2026 to Dec 2026/);
    expect(t.text('.warn')).toMatch(/^4\d variant games/);
    await t.close();
    expect(await stored(t.profiles.old)).toEqual({ s: 3, g: [], v: 40 });
    expect(await ownStored(t.profiles.neu)).toEqual(own);
  });

  // What the old page made of a month stored in a shape it would not have written. The new page,
  // finding the same in its own database, leaves the month out and asks for it again
  // (tests/unit/data/store.test.ts, "the database", "leaves out, and never throws on, what another
  // script wrote in another shape"), so it shows what it shows to a browser that has nothing
  // stored.
  const believed: LeaveOut = {
    status:
      'The old page could not load the report over some of these months. The new page asks for the month again, and loads the report.',
    report:
      'The old page made its report with the month it found stored. The new page leaves that month out, and asks for it again.',
    engine: 'The old page had no report, and so no engine check, where it could not load one.',
    console: 'The old page counted the games of its own report, or logged none.',
    recent: 'The old page kept no name when it could not load the report.',
  };
  const nothingStored = async (): Promise<ReturnType<typeof snapshot>> => {
    const t = await visit({ url: LINK });
    const seen = snapshot(t.neu);
    await t.close();
    return seen;
  };
  /** Check that the new page asked for May again, showed what a browser with nothing stored shows, and kept May again in its own shape. */
  const askedAgain = async (t: Twin): Promise<void> => {
    expect(asked(t, 'neu')).toContain('/games/2026/05');
    expect(t.neu.net.log).toHaveLength(14);
    expect(statusOf(t.neu)).toBe('');
    expect({ ...snapshot(t.neu), url: '' }).toEqual({ ...(await nothingStored()), url: '' });
  };

  /** A month stored as each page might find it, and a check of what the old page made of it. */
  type Stored = [what: string, value: unknown, own: unknown, old: (t: Twin) => void];
  const failed =
    (words: string) =>
    (t: Twin): void => {
      expect(t.status).toBe(`${COULD_NOT}${words}Try again`);
      expect(t.has('#report[hidden]')).toBe(true);
    };
  it.each<Stored>([
    [
      'with no count of variant games, which the old page counted as none',
      { s: 3, g: [] },
      { f: 1, g: [], x: 0, done: true, at: 0 },
      (t) => {
        expect(t.text('#who p')).toMatch(/^267 games/);
        expect(t.text('.warn')).toMatch(/^\d variant games/);
      },
    ],
    [
      'holding a game with nothing in it, which the old page counted as a game',
      { s: 3, g: [{}], v: 0 },
      { ...OWN_MONTH, g: [{}] },
      (t) => {
        expect(t.text('#who p')).toMatch(/^268 games/);
      },
    ],
    [
      'holding a game that is null, on which the old page failed the whole load',
      { s: 3, g: [null], v: 0 },
      { ...OWN_MONTH, g: [null] },
      failed("Cannot read properties of null (reading 'u')"),
    ],
    [
      'holding games that are text, on which the old page failed the whole load',
      { s: 3, g: 'abc', v: 'x' },
      { ...OWN_MONTH, g: 'abc', v: 'x' },
      failed("Cannot create property 'sn' on string 'a'"),
    ],
    [
      'holding games that are a number, on which the old page failed the whole load',
      { s: 3, g: 5, v: 0 },
      { ...OWN_MONTH, g: 5 },
      failed('(arr || []) is not iterable'),
    ],
    [
      'holding a count that is text, which the old page counted as "NaN" variant games',
      { s: 3, g: [], v: 'many' },
      { ...OWN_MONTH, v: 'many' },
      (t) => {
        expect(t.text('.warn')).toMatch(/^NaN variant games/);
      },
    ],
  ])(
    'is asked for again by the new page, which leaves out a month in a shape it does not write: a month stored %s',
    async (_what, value, own, old) => {
      const profiles = await seeded(value);
      await seedOwn(profiles.neu, [[OWN_MAY, own]]);
      const t = await Twin.open({ url: LINK }, profiles);
      await t.finish('once both have finished', believed);
      // The old page took May as it was stored, and did not ask for it.
      expect(asked(t)).not.toContain('/games/2026/05');
      old(t);
      await askedAgain(t);
      await t.close({ leaveOut: believed });
      expect(await stored(t.profiles.old)).toEqual(value);
      expect(await ownStored(t.profiles.neu)).toMatchObject({ f: 1, done: true });
      // The new page left the old page's database as it was.
      expect(await stored(t.profiles.neu)).toEqual(value);
    },
  );

  it('loads the report over a stored month with no games in it at all, where the old page failed the whole load', async () => {
    // A defect of the old page, listed in the roadmap. The new page, finding a month with no list
    // of games in its own database, leaves it out and asks for it again.
    const profiles = await seeded({ s: 3 });
    await seedOwn(profiles.neu, [[OWN_MAY, { f: 1, v: 0, x: 0, done: true, at: 0 }]]);
    const t = await Twin.open({ url: LINK }, profiles);
    await t.finish('once both have finished', believed);
    expect(t.status).toBe(`${COULD_NOT}Cannot read properties of undefined (reading 'length')Try again`);
    expect(t.old.net.log).toHaveLength(2);
    await askedAgain(t);
    await t.close({ leaveOut: believed });
    expect(await ownStored(t.profiles.neu)).toMatchObject({ f: 1, done: true });
  });

  // The two that follow make the trouble in each page's own database: the old page's as above,
  // and the new page's ("chess-insights-2"), made as another release of the site or another
  // script might have left it.
  /** Make the new page's database at this version, with one store of this name, as another release or script might. */
  const ownDatabase = (p: Profile, version: number, store: string): Promise<void> =>
    new Promise((res, rej) => {
      const rq = p.idb.open(DB_NAME, version);
      rq.onupgradeneeded = () => rq.result.createObjectStore(store);
      rq.onsuccess = () => {
        rq.result.close();
        res();
      };
      rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
    });
  /** The new page's database as it stands: its version and its stores. */
  const ownDatabaseOf = (p: Profile): Promise<{ version: number; stores: string[] }> =>
    new Promise((res, rej) => {
      const rq = p.idb.open(DB_NAME);
      rq.onsuccess = () => {
        const db = rq.result;
        res({ version: db.version, stores: Array.from(db.objectStoreNames) });
        db.close();
      };
      rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
    });

  it('carries on without a cache when the database is from a later version of the site, where the new page says that this browser is not keeping the games', async () => {
    const profiles = await seeded({ s: 3, g: [], v: 0 }, { version: 2 });
    await ownDatabase(profiles.neu, DB_VERSION + 1, 'months');
    const t = await visit({ url: LINK }, profiles);
    expect(t.old.net.log).toHaveLength(14);
    expect(t.neu.net.log).toHaveLength(14);
    expect(t.text('#who p')).toMatch(/^300 games/);
    expect(notKept(t)).toBe(NOT_KEPT);
    await t.close();
    // Nothing was read and nothing was written, and each database is left at its later version.
    expect(await keys(t.profiles.old)).toEqual([MAY]);
    expect(await ownDatabaseOf(t.profiles.neu)).toEqual({ version: DB_VERSION + 1, stores: ['months'] });
    const again = await visit({ url: LINK }, t.profiles);
    expect(again.old.net.log).toHaveLength(14);
    expect(again.neu.net.log).toHaveLength(14);
    expect(notKept(again)).toBe(NOT_KEPT);
    await again.close();
  });

  it('carries on without a cache when the database has no store for months, where the new page says that this browser is not keeping the games', async () => {
    const profiles = await seeded({ s: 3, g: [], v: 0 }, { store: 'something-else' });
    await ownDatabase(profiles.neu, DB_VERSION, 'something-else');
    const t = await visit({ url: LINK }, profiles);
    expect(t.old.net.log).toHaveLength(14);
    expect(t.neu.net.log).toHaveLength(14);
    expect(t.text('#who p')).toMatch(/^300 games/);
    expect(notKept(t)).toBe(NOT_KEPT);
    await t.close();
    expect(await keys(t.profiles.old)).toEqual([]);
    expect(await ownDatabaseOf(t.profiles.neu)).toEqual({ version: DB_VERSION, stores: ['something-else'] });
    // And it carries on without one on the next visit too.
    const again = await visit({ url: LINK }, t.profiles);
    expect(again.old.net.log).toHaveLength(14);
    expect(again.neu.net.log).toHaveLength(14);
    expect(notKept(again)).toBe(NOT_KEPT);
    await again.close();
  });
});

describe('a browser that will not store', () => {
  const troubled = (trouble: Trouble, storage: Record<string, string> = {}): Profiles => ({
    old: newProfile(storage, trouble),
    neu: newProfile(storage, trouble),
  });

  it.each([['missing' as const], ['throws' as const], ['fails' as const]])(
    'loads the report on every visit when IndexedDB is %s, where the new page says that this browser is not keeping the games',
    async (indexedDB) => {
      const first = await visit({ url: LINK }, troubled({ indexedDB }));
      expect(first.old.net.log).toHaveLength(14);
      expect(first.neu.net.log).toHaveLength(14);
      expect(first.text('#who p')).toMatch(/^300 games/);
      expect(notKept(first)).toBe(NOT_KEPT);
      await first.close();
      const second = await visit({ url: LINK }, first.profiles);
      expect(second.old.net.log).toHaveLength(14);
      expect(second.neu.net.log).toHaveLength(14);
      expect(saidFromCache(second, 11)).toBe(false);
      expect(notKept(second)).toBe(NOT_KEPT);
      await second.close();
    },
  );

  it('loads the report and keeps no list of names when localStorage may not be touched', async () => {
    const t = await visit({ url: LINK }, troubled({ localStorage: 'blocked' }));
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#recent')).toBe('');
    expect(snapshot(t.old).recent.kept).toBe('blocked');
    await t.both('typing another name', (s) => ui.submit(s, 'synthetic-awkward-archive-1'));
    await t.finish();
    expect(t.text('#recent')).toBe('');
    await t.close();
    // The months are still cached: that is another store.
    expect(await keys(t.profiles.old)).toHaveLength(11 + 2);
  });

  it('loads the report and leaves the list of names as it was when localStorage is full', async () => {
    const t = await visit(
      { url: LINK },
      troubled({ localStorage: 'full' }, { 'ci-users': '["someone-else"]' }),
    );
    expect(t.text('#who h2')).toBe(U300);
    expect(t.text('#recent')).toBe('Recent: someone-else');
    expect(storage(t.old)).toEqual([['ci-users', '["someone-else"]']]);
    expect(storage(t.neu)).toEqual([['ci-users', '["someone-else"]']]);
    await t.close();
  });
});

describe('the list of recent names', () => {
  const names = Array.from({ length: 10 }, (_, i) => `synthetic-n${i + 1}`);
  const players = withAccounts(...names.map((n) => account(n.replace('synthetic-', ''))));
  const list = (t: Twin): unknown => JSON.parse(t.old.window.localStorage.getItem('ci-users') ?? 'null');
  const chips = (s: Side): string[] =>
    [...s.doc.querySelectorAll<HTMLElement>('#recent button')].map((b) =>
      s.kind === 'old' ? (b.dataset.u ?? '') : (b.textContent ?? ''),
    );
  const path = (t: Twin, side: 'old' | 'neu', from: number): string[] =>
    t[side].net.log.slice(from).map((r) => r.url.replace(API, ''));

  it('puts the newest first, shows five, keeps eight, and forgets the months of the ninth', async () => {
    const t = await Twin.open({ players });
    expect(chips(t.old)).toEqual([]);
    for (const n of names.slice(0, 8)) {
      await t.both(`typing ${n}`, (s) => ui.submit(s, n));
      await t.finish();
    }
    expect(list(t)).toEqual(names.slice(0, 8).reverse());
    expect(chips(t.old)).toEqual(names.slice(3, 8).reverse());
    const before = await keys(t.profiles.old);
    expect(before).toHaveLength(8 * 11);
    expect(before.filter((k) => k.startsWith('synthetic-n1|'))).toHaveLength(11);

    await t.both('typing a ninth name', (s) => ui.submit(s, names[8]));
    await t.finish();
    expect(list(t)).toEqual(names.slice(1, 9).reverse());
    const after = await keys(t.profiles.old);
    expect(after).toHaveLength(8 * 11);
    expect(after.filter((k) => k.startsWith('synthetic-n1|'))).toEqual([]);

    // A name already in the list moves to the front, and nobody is forgotten.
    const requests = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await t.both('typing the third name again', (s) => ui.submit(s, names[2]));
    await t.finish();
    expect(list(t)).toEqual([
      names[2],
      ...names
        .slice(1, 9)
        .reverse()
        .filter((n) => n !== names[2]),
    ]);
    expect(path(t, 'old', requests.old)).toEqual([
      `/player/${names[2]}`,
      `/player/${names[2]}/games/archives`,
      `/player/${names[2]}/games/2026/12`,
    ]);
    // The new page brought that name up to date less than five minutes ago, and asks nothing
    // (tests/unit/worker/host.test.ts, "of a career brought up to date in the last five minutes asks nothing").
    expect(path(t, 'neu', requests.neu)).toEqual([]);
    expect(await keys(t.profiles.old)).toHaveLength(8 * 11);

    // The first name was forgotten, so loading it again downloads every month, on both pages.
    const again = { old: t.old.net.log.length, neu: t.neu.net.log.length };
    await t.both('pressing nothing: typing the first name again', (s) => ui.submit(s, names[0]));
    await t.finish();
    expect(t.old.net.log.length - again.old).toBe(14);
    expect(t.neu.net.log.length - again.neu).toBe(14);
    await t.close();
  });

  it('cuts down a list that is too long, and every name that falls off loses its months and no other', async () => {
    const long = Array.from({ length: 12 }, (_, i) => `zed-${i + 1}`);
    const month = { s: 3, g: [], v: 0 };
    const profiles = {
      old: newProfile({ 'ci-users': JSON.stringify(long) }),
      neu: newProfile({ 'ci-users': JSON.stringify(long) }),
    };
    const seeds: [string, unknown][] = [
      ['zed-1|2026/01', month],
      ['zed-10|2025/12', month],
      ['zed-10|2026/01', month],
      ['zed-12|2026/01', month],
      ['zed-7|2026/01', month],
      ['zed-8|2026/01', month],
      ['zed-9|2026/01', month],
      // Not a month of anyone's, and not to be touched.
      ['zed-100|2026/01', month],
      ['zed-9', month],
    ];
    for (const p of [profiles.old, profiles.neu]) await seedCache(p, seeds);
    // The same months in the new page's own database, under its own names for them.
    await seedOwn(
      profiles.neu,
      seeds.map(([k]) => [`chess.com:${k}`, OWN_MONTH]),
    );
    const t = await visit({ url: LINK }, profiles);
    expect(list(t)).toEqual([U300, ...long.slice(0, 7)]);
    await t.close();
    const left = ['zed-100|2026/01', 'zed-1|2026/01', 'zed-7|2026/01', 'zed-9'];
    expect((await keys(t.profiles.old)).filter((k) => k.startsWith('zed'))).toEqual(left);
    // The new page let go of the same names in its own database, and left the old page's as it was.
    expect((await ownKeys(t.profiles.neu)).filter((k) => k.startsWith('chess.com:zed'))).toEqual(
      left.map((k) => `chess.com:${k}`),
    );
    expect(await keys(t.profiles.neu)).toEqual(seeds.map(([k]) => k).sort());
  });

  it('loads a name when it is pressed in the list', async () => {
    const t = await visit(
      { players },
      {
        old: newProfile({ 'ci-users': JSON.stringify(names.slice(0, 3)) }),
        neu: newProfile({ 'ci-users': JSON.stringify(names.slice(0, 3)) }),
      },
    );
    expect(chips(t.old)).toEqual(names.slice(0, 3));
    await t.both('pressing the second name', (s) => ui.recent(s, names[1]));
    expect(t.old.window.location.search).toBe(`?u=${names[1]}`);
    expect(t.neu.window.location.search).toBe(`?u=${names[1]}`);
    // The old page put the name pressed into the username box. The new page leaves the box as it
    // is, on purpose: a report on the list can be several accounts.
    const box: LeaveOut = {
      box: 'The new page leaves the username box as it is when a report in the recent list is pressed.',
    };
    await t.finish('once both have finished', box);
    expect(t.old.doc.querySelector<HTMLInputElement>('#user')!.value).toBe(names[1]);
    expect(t.neu.doc.querySelector<HTMLInputElement>('#user')!.value).toBe('');
    expect(t.text('#who h2')).toBe(names[1]);
    expect(list(t)).toEqual([names[1], names[0], names[2]]);
    await t.close({ leaveOut: box });
  });

  describe('when what is stored under its name is not a list of names', () => {
    /** V8's own words. They name the old page's variable. */
    const NOT_A_LIST = 'list.filter is not a function or its return value is not iterable';
    const holding = (stored: string): Profiles => ({
      old: newProfile({ 'ci-users': stored }),
      neu: newProfile({ 'ci-users': stored }),
    });
    // Defects of the old page, listed in the roadmap. The new page reads such a value as an empty
    // list, leaves it as it is, and keeps its own list under another name.
    const fixed: LeaveOut = {
      status: 'The old page could finish no load. The new page loads the report.',
      report: 'The same: the new page shows the report.',
      engine: 'The old page had no report, and so no engine check.',
      console: 'The new page logs how long the report took.',
      recent: 'The new page keeps the report in a list of its own.',
      errors: 'The old page stopped with an error as it opened.',
    };
    /** What the new page does with the link: the report, and a list of its own that holds it. */
    const loads = (t: Twin, stored: string): void => {
      expect(textOf(t.neu, '#who h2')).toBe(U300);
      expect(statusOf(t.neu)).toBe('');
      expect(t.neu.errors).toEqual([]);
      expect(snapshot(t.neu).recent.kept).toEqual([U300]);
      expect(t.neu.window.localStorage.getItem('ci-users')).toBe(stored);
    };

    it('starts again from nothing when it cannot be read at all', async () => {
      const t = await visit({ url: LINK }, holding('not json'));
      expect(t.text('#who h2')).toBe(U300);
      expect(list(t)).toEqual([U300]);
      await t.close();
    });

    it.each([
      ['an object', '{"a":1}'],
      ['a number', '5'],
      ['true', 'true'],
    ])(
      'loads the report when it is %s, where the old page could finish no load at all',
      async (_what, stored) => {
        const t = await Twin.open({ url: LINK }, holding(stored));
        await t.finish('once both have finished', fixed);
        expect(t.status).toBe(`${COULD_NOT}${NOT_A_LIST}Try again`);
        expect(t.has('#report[hidden]')).toBe(true);
        expect(t.old.window.localStorage.getItem('ci-users')).toBe(stored);
        loads(t, stored);
        // "Try again", on the old page, which alone offers it, fails again.
        await t.both('pressing "Try again" on the old page', (s) => {
          if (s.kind === 'old') ui.click(s, '#retry');
        });
        await t.finish('once both have finished', fixed);
        expect(t.status).toBe(`${COULD_NOT}${NOT_A_LIST}Try again`);
        await t.close({ leaveOut: fixed });
      },
    );

    it.each([
      ['text', '"some text"', NOT_A_LIST],
      ['null', 'null', "Cannot read properties of null (reading 'filter')"],
    ])(
      'follows a link and loads the report when it is %s, where the old page stopped as it opened and could finish no load',
      async (_what, stored, message) => {
        const t = await Twin.open({ url: LINK }, holding(stored));
        await t.finish('once both have finished', {
          ...fixed,
          page: 'The old page did not follow the link, so it did not fold the hero away or put the name in the box.',
        });
        // The old page stopped while starting: the link was not followed and nothing was asked for.
        expect(t.old.errors).toEqual(['TypeError']);
        expect(t.status).toBe('');
        expect(t.old.net.log).toEqual([]);
        loads(t, stored);
        await t.both('typing the name', (s) => ui.submit(s, U300));
        await t.finish('once both have finished', fixed);
        expect(t.status).toBe(`${COULD_NOT}${message}Try again`);
        loads(t, stored);
        await t.close({ leaveOut: fixed, errors: true });
      },
    );

    it('shows the names a list holds, and refuses what is not a username when it is pressed', async () => {
      // The new page leaves out of the list what is not a name at all, on purpose
      // (tests/unit/ui/small-parts.test.ts, "the recent list", "is read from the names the page
      // kept under "ci-users" before step 3, while there is no list of its own"). So "1" and
      // "null" cannot be pressed on both pages, and a name that is no account is pressed instead.
      const notNames: LeaveOut = {
        recent:
          'The old page showed and kept the entries that are not names: 1, null and an object. The new page leaves them out.',
      };
      const t = await Twin.open({}, holding('[1,null,{"a":1},"<b>x</b>","ok-name","sixth"]'), notNames);
      await t.finish('once both have finished', notNames);
      expect(chips(t.old)).toEqual(['1', 'null', '[object Object]', '<b>x</b>', 'ok-name']);
      expect(chips(t.neu)).toEqual(['<b>x</b>', 'ok-name', 'sixth']);
      await t.act(
        'pressing "<b>x</b>"',
        (s) =>
          [...s.doc.querySelectorAll<HTMLElement>('#recent button')]
            .find((b) => b.textContent === '<b>x</b>')!
            .click(),
        notNames,
      );
      expect(t.status).toBe("That doesn't look like a chess.com username.");
      await t.both('pressing "ok-name"', (s) =>
        [...s.doc.querySelectorAll<HTMLElement>('#recent button')]
          .find((b) => b.textContent === 'ok-name')!
          .click(),
      );
      await t.finish('once both have finished', {
        ...notNames,
        box: 'The old page put the name pressed into the username box. The new page leaves the box as it is.',
      });
      expect(t.status).toContain('There\'s no chess.com player called "ok-name".');
      await t.both('typing a name that exists', (s) => ui.submit(s, U300));
      await t.finish('once both have finished', notNames);
      expect(list(t)).toEqual([U300, 1, null, { a: 1 }, '<b>x</b>', 'ok-name', 'sixth']);
      expect(snapshot(t.neu).recent.kept).toEqual([U300, '<b>x</b>', 'ok-name', 'sixth']);
      await t.close({ leaveOut: notNames });
    });
  });
});
