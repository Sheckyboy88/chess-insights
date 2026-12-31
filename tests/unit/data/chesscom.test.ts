// chess.com as a source of games: what it asks for, in what order and how, what it keeps, and how
// it ends. The stand-in for chess.com's API answers (src/fixtures/mock-api.ts), behind the site's
// own polite client, on a clock the test owns.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { ArchiveGame, GameDetail } from '../../../src/core/types.ts';
import { LIMIT_MS, readMonth, syncChessCom } from '../../../src/data/chesscom.ts';
import {
  CHESS_COM_POLICY,
  createClient,
  Failed,
  type Answer,
  type Client,
  type Fetch,
} from '../../../src/data/client.ts';
import type { Outcome } from '../../../src/data/source.ts';
import { memoryStore, openStore, type MonthEntry, type Store } from '../../../src/data/store.ts';
import { mockPlayers } from '../../../src/fixtures/dev-server.ts';
import {
  BLOCKED_BODY,
  createMockApi,
  type MockPlayer,
  type MockResponse,
} from '../../../src/fixtures/mock-api.ts';
import { FIXTURE_NOW } from '../../../src/fixtures/standard.ts';
import { account, json, standardPlayer } from '../../support/archives.ts';
import {
  CHESS_COM,
  ended,
  isStop,
  plainTurn,
  standIns,
  tab,
  told,
  watch,
  watchedStore,
  type StandInOptions,
  type StandIns,
  type Told,
} from '../../support/stand-ins.ts';

const ME = 'synthetic-player-300-games';
const KEY = `chess.com:${ME}`;
const player = (name: string): string => `${CHESS_COM}/player/${name}`;
const PLAYER = player(ME);
/** The months of the 300-game fixture, newest first. */
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026/${String(12 - i).padStart(2, '0')}`);
const monthUrl = (ym: string, name = ME): string => `${player(name)}/games/${ym}`;

/** The stand-ins, with chess.com answering for the accounts development knows and for `extra`. */
function site(
  extra: MockPlayer[] = [],
  o: StandInOptions & {
    answer?: (path: string, mock: ReturnType<typeof createMockApi>) => MockResponse | 'network';
  } = {},
): StandIns {
  const mock = createMockApi(CHESS_COM, [...mockPlayers(CHESS_COM), ...extra]);
  return standIns({ chessCom: o.answer ? (path) => o.answer!(path, mock) : mock, ...o });
}

interface Synced {
  end: { value?: Outcome; error?: unknown; at?: number };
  feed: Told;
  store: Store;
}

/** Bring an account up to date, with the clock run until nothing is left waiting. */
async function sync(
  s: StandIns,
  name = ME,
  o: {
    have?: ReadonlyMap<string, MonthEntry>;
    store?: Store;
    feed?: Told;
    stop?: AbortController;
    /** A client of the test's own, in place of the stand-ins'. */
    client?: Client;
  } = {},
): Promise<Synced> {
  const feed = o.feed ?? told();
  const env = { ...s.env(o.store), ...(o.client ? { client: o.client } : {}) };
  const end = await ended(
    s.clock,
    syncChessCom(name, CHESS_COM, o.have ?? new Map(), env, (o.stop ?? new AbortController()).signal, feed),
  );
  return { end, feed, store: env.store };
}

const urls = (s: StandIns): string[] => s.requests.map((r) => r.url);
const asked = (s: StandIns, url: string): number => s.requests.filter((r) => r.url === url).length;

/** A game the player "Someone" won with White, written by hand. `n` makes its address and its end its own. */
const game = (n: number, over: Partial<ArchiveGame> = {}): ArchiveGame => ({
  url: `https://www.chess.com/game/live/${n}`,
  pgn: '[UTCDate "2026.11.05"]\n[UTCTime "10:00:00"]\n\n1. e4 e5 2. Nf3 Nc6 1-0',
  tcn: 'mC0Kgv5Q',
  end_time: Date.UTC(2026, 10, 5, 10, 10) / 1000 + n,
  time_class: 'blitz',
  time_control: '300',
  rated: true,
  rules: 'chess',
  white: { username: 'Someone', rating: 1200, result: 'win' },
  black: { username: `opponent-${n}`, rating: 1190, result: 'resigned' },
  ...over,
});

describe('chess.com, as a source of games', () => {
  it('asks for the profile, the list of months, then each month newest first, one request at a time', async () => {
    const s = site();
    const { end, feed } = await sync(s);
    expect(end.value).toEqual({ end: 'done' });
    expect(urls(s)).toEqual([PLAYER, `${PLAYER}/games/archives`, ...MONTHS.map((m) => monthUrl(m))]);
    // Each request goes only once the whole answer before it is in.
    for (let i = 1; i < s.requests.length; i++)
      expect(s.requests[i].at).toBeGreaterThanOrEqual(s.requests[i - 1].done!);
    expect(s.most).toBe(1);
    expect(feed.order).toEqual(MONTHS);
  });

  it('reads the 300-game fixture as the stand-in serves it: 300 standard games and 9 variants in 12 months, from 14 requests', async () => {
    const s = site();
    const { feed } = await sync(s);
    const months = [...feed.months.values()];
    expect(months.reduce((n, m) => n + m.g.length, 0)).toBe(300);
    expect(months.reduce((n, m) => n + m.v, 0)).toBe(9);
    expect(months.reduce((n, m) => n + m.x, 0)).toBe(0);
    expect(s.requests).toHaveLength(14);
    // Every game sits in the month it ended in, in the order the games ended.
    for (const [ym, m] of feed.months) {
      for (const g of m.g) expect(new Date(g.t * 1000).toISOString().slice(0, 7)).toBe(ym.replace('/', '-'));
      expect(m.g.map((g) => g.t)).toEqual([...m.g.map((g) => g.t)].sort((a, b) => a - b));
    }
  });

  it('asks afresh for everything: the profile, the list, and every month, finished or not', async () => {
    // Step 3 first asked for a finished month as the browser might already hold it. See the next test for why it does not.
    const s = site();
    await sync(s);
    expect(s.requests.map((r) => [r.url.slice(PLAYER.length), r.cache])).toEqual([
      ['', 'no-cache'],
      ['/games/archives', 'no-cache'],
      ...MONTHS.map((m) => [`/games/${m}`, 'no-cache']),
    ]);
    // "Afresh" is the browser's own revalidation: no header is set by hand, so nothing asks chess.com's leave first.
    for (const r of s.requests) expect([r.method, r.headers]).toEqual(['GET', {}]);
  });

  it('never keeps as a finished month a copy the browser held from while the month was still being played', async () => {
    // A browser's own cache in front of chess.com: it keeps every answer, and hands a kept one back
    // without asking whenever a request lets it, as it may while chess.com's max-age has not run out.
    const held = new Map<string, Answer>();
    let november: 'begun' | 'whole' = 'begun';
    const s = site([], {
      now: Date.UTC(2026, 10, 20, 12),
      answer: (path, mock) =>
        path.endsWith('/games/2026/11') && november === 'begun' ? json({ games: [] }) : mock(path),
    });
    const browser: Fetch = async (url, init) => {
      const kept = held.get(url);
      if (kept && init.cache === 'default') return kept;
      const a = await s.fetch(url, init);
      held.set(url, a);
      return a;
    };
    const client = createClient({ fetch: browser, sleep: s.sleep, policy: () => CHESS_COM_POLICY });
    const store = memoryStore();
    const visit = async (): Promise<Outcome | undefined> =>
      (await sync(s, ME, { store, client, have: await store.months(KEY) })).end.value;
    // On 20 November, November is being played: it is kept as not finished, and the browser keeps its copy.
    expect(await visit()).toEqual({ end: 'done' });
    expect((await store.months(KEY)).get('2026/11')).toMatchObject({ g: [], done: false });
    // On 5 December November is over, and is asked for again. chess.com now sends all of it.
    s.clock.time = Date.UTC(2026, 11, 5, 12);
    november = 'whole';
    expect(await visit()).toEqual({ end: 'done' });
    const kept = (await store.months(KEY)).get('2026/11')!;
    expect(kept.done).toBe(true);
    expect(kept.g.length).toBeGreaterThan(0);
    expect(asked(s, monthUrl('2026/11'))).toBe(2);
  });

  it('treats the month before as in progress too, on the first two days of a month', async () => {
    const s = site([], { now: Date.UTC(2026, 11, 2, 12) });
    const { feed, store } = await sync(s);
    expect(['2026/12', '2026/11', '2026/10'].map((ym) => feed.months.get(ym)!.done)).toEqual([
      false,
      false,
      true,
    ]);
    // So a visit later that day asks for both again, and for October no more.
    const before = s.requests.length;
    await sync(s, ME, { store, have: await store.months(KEY) });
    expect(urls(s).slice(before + 2)).toEqual([monthUrl('2026/12'), monthUrl('2026/11')]);
  });

  it('decides which months are finished when the list of months arrives, which can be later than the visit began', async () => {
    // The visit began a tenth of a second before midnight on 2 December. The list came 0.2 seconds later.
    const s = site([], { now: Date.UTC(2026, 11, 2, 23, 59, 59, 900) });
    const { feed } = await sync(s);
    expect(s.requests[1].done).toBe(Date.UTC(2026, 11, 3, 0, 0, 0, 100));
    // By then it was 3 December, and November was over.
    expect(feed.months.get('2026/11')!.done).toBe(true);
  });

  it('keeps each month, with the details of its games, before it tells the report of it', async () => {
    // So a visitor who leaves the moment a month shows loses nothing. The page before step 3 told
    // the report first and left the write to finish on its own.
    const idb = new IDBFactory();
    const disk = await openStore({ indexedDB: idb, IDBKeyRange });
    const log: string[] = [];
    const store: Store = {
      ...disk,
      put: (a, ym, m, d) =>
        disk.put(a, ym, m, d).then(() => {
          log.push(`kept ${ym}`);
        }),
    };
    const feed = told((ym) => log.push(`told ${ym}`));
    await sync(site(), ME, { store, feed });
    expect(log).toEqual(MONTHS.flatMap((ym) => [`kept ${ym}`, `told ${ym}`]));
    // And what was kept is what was told, read again as a reload would.
    const reload = await openStore({ indexedDB: idb, IDBKeyRange });
    const months = await reload.months(KEY);
    const details = await reload.details(KEY, MONTHS);
    for (const ym of MONTHS) {
      expect(months.get(ym)).toEqual(feed.months.get(ym));
      expect(details.get(ym)!.map((x) => x.u)).toEqual(feed.months.get(ym)!.g.map((g) => g.u));
    }
  });

  it('dates each month by when it arrived, and marks only the month in progress as not finished', async () => {
    const s = site();
    const { feed } = await sync(s);
    for (const ym of MONTHS) {
      const r = s.requests.find((x) => x.url === monthUrl(ym))!;
      expect(feed.months.get(ym)!.at).toBe(r.done);
      expect(feed.months.get(ym)!.done).toBe(ym !== '2026/12');
    }
  });

  it('tells the profile and the months first, and keeps them for the account, so that a reload can count months before it asks', async () => {
    const s = site();
    const raw = JSON.parse(
      (createMockApi(CHESS_COM, [standardPlayer(300)])(`/pub/player/${ME}`) as MockResponse).body,
    ) as Record<string, unknown>;
    const { feed, store } = await sync(s);
    // Only the fields the report shows: not the follower count, the status, the country and the rest.
    expect(Object.keys(raw)).toEqual(expect.arrayContaining(['player_id', 'followers', 'status', 'country']));
    const profile = { username: raw.username, avatar: raw.avatar, url: raw.url, joined: raw.joined };
    expect(feed.profiles).toEqual([profile]);
    expect(feed.plans).toEqual([MONTHS]);
    // (After each request it says that nothing is being waited for.)
    expect(feed.log.filter((l) => l !== 'waiting over').slice(0, 3)).toEqual([
      'profile',
      'plan 12',
      'month 2026/12',
    ]);
    expect(await store.account(KEY)).toEqual({ profile, at: s.requests[1].done, plan: MONTHS });
  });
});

describe('a visit after one that was stopped, or a page that was reloaded', () => {
  it('asks again for the month in progress only, once every finished month is kept', async () => {
    const s = site();
    const first = await sync(s);
    const before = s.requests.length;
    const again = await sync(s, ME, { store: first.store, have: await first.store.months(KEY) });
    expect(again.end.value).toEqual({ end: 'done' });
    expect(urls(s).slice(before)).toEqual([PLAYER, `${PLAYER}/games/archives`, monthUrl('2026/12')]);
    expect(s.requests.at(-1)!.cache).toBe('no-cache');
    expect(again.feed.order).toEqual(['2026/12']);
  });

  it('picks up where a stopped visit left off, and never asks for a finished month twice', async () => {
    const s = site();
    const stop = new AbortController();
    const feed = told(() => {
      if (feed.order.length === 5) stop.abort();
    });
    const first = await sync(s, ME, { feed, stop });
    expect(isStop(first.end.error)).toBe(true);
    expect(feed.order).toEqual(MONTHS.slice(0, 5));
    const again = await sync(s, ME, { store: first.store, have: await first.store.months(KEY) });
    expect(again.end.value).toEqual({ end: 'done' });
    expect(again.feed.order).toEqual(['2026/12', ...MONTHS.slice(5)]);
    // The month in progress once a visit. Every finished month once.
    expect(asked(s, monthUrl('2026/12'))).toBe(2);
    for (const ym of MONTHS.slice(1)) expect(asked(s, monthUrl(ym))).toBe(1);
  });

  it('picks up after a reload from what the browser kept on disk, and knows how many months there are before it asks', async () => {
    const idb = new IDBFactory();
    const s = site();
    const stop = new AbortController();
    const feed = told(() => {
      if (feed.order.length === 3) stop.abort();
    });
    await sync(s, ME, { store: await openStore({ indexedDB: idb, IDBKeyRange }), feed, stop });
    // The page is reloaded: a new connection to the same database.
    const store = await openStore({ indexedDB: idb, IDBKeyRange });
    expect(((await store.account(KEY))?.plan as string[]).length).toBe(12);
    const have = await store.months(KEY);
    expect([...have.keys()].reverse()).toEqual(MONTHS.slice(0, 3));
    const before = s.requests.length;
    const again = await sync(s, ME, { store, have });
    expect(again.end.value).toEqual({ end: 'done' });
    expect(urls(s).slice(before)).toEqual([
      PLAYER,
      `${PLAYER}/games/archives`,
      monthUrl('2026/12'),
      ...MONTHS.slice(3).map((m) => monthUrl(m)),
    ]);
    expect((await store.months(KEY)).size).toBe(12);
  });

  it('asks again for a month that could not be loaded last time', async () => {
    let broken = true;
    const s = site([
      account('mended', { fault: (what, m) => (broken && what === 'month' && m === '2026/09' ? 500 : null) }),
    ]);
    const first = await sync(s, 'synthetic-mended');
    expect(first.feed.failures).toEqual(['2026/09']);
    expect((await first.store.months('chess.com:synthetic-mended')).has('2026/09')).toBe(false);
    broken = false;
    const before = s.requests.length;
    const again = await sync(s, 'synthetic-mended', {
      store: first.store,
      have: await first.store.months('chess.com:synthetic-mended'),
    });
    expect(urls(s).slice(before + 2)).toEqual([
      monthUrl('2026/12', 'synthetic-mended'),
      monthUrl('2026/09', 'synthetic-mended'),
    ]);
    expect(again.feed.order).toEqual(['2026/12', '2026/09']);
  });
});

describe('another tab loading the same account', () => {
  /** What a visit in another tab kept of a month, got on a network of its own. */
  async function keptElsewhere(ym: string): Promise<{ m: MonthEntry; d: GameDetail[] }> {
    const before = await sync(site(), ME);
    return {
      m: (await before.store.months(KEY)).get(ym)!,
      d: (await before.store.details(KEY, [ym])).get(ym)!,
    };
  }

  it('is looked for in the store once this tab has its turn, so that a month it finished meanwhile is used and not asked for', async () => {
    const s = site();
    const store = memoryStore();
    const november = await keptElsewhere('2026/11');
    let turns = 0;
    const client = createClient({
      fetch: s.fetch,
      sleep: s.sleep,
      policy: () => CHESS_COM_POLICY,
      // The third turn is November's: the profile's and the list's, which share one, and
      // December's come first. While this tab waits for it, the other tab keeps November.
      turn: async () => {
        if (++turns === 3) await store.put(KEY, '2026/11', november.m, november.d);
        return plainTurn();
      },
    });
    const { end, feed } = await sync(s, ME, { store, client });
    expect(end.value).toEqual({ end: 'done' });
    expect(asked(s, monthUrl('2026/11'))).toBe(0);
    expect(feed.months.get('2026/11')).toEqual(november.m);
    expect(feed.order).toEqual(MONTHS);
    for (const ym of MONTHS.filter((x) => x !== '2026/11')) expect(asked(s, monthUrl(ym))).toBe(1);
  });

  it('finds each month this tab keeps, because it is kept before this tab gives its turn back', async () => {
    const s = site();
    const log: string[] = [];
    const disk = memoryStore();
    const store: Store = {
      ...disk,
      put: (a, ym, m, d) =>
        disk.put(a, ym, m, d).then(() => {
          log.push(`kept ${ym}`);
        }),
    };
    const client = createClient({
      fetch: s.fetch,
      sleep: s.sleep,
      policy: () => CHESS_COM_POLICY,
      turn: () => {
        log.push('take');
        return Promise.resolve(
          plainTurn(() => {
            log.push('give');
          }),
        );
      },
    });
    await sync(s, ME, { store, client });
    expect(log).toEqual([
      // The profile and the list of months, in one turn.
      ...['take', 'give'],
      ...MONTHS.flatMap((ym) => ['take', `kept ${ym}`, 'give']),
    ]);
  });

  it('and this one, loading at the same time, ask for each finished month once between them, and both have every month', async () => {
    const s = site();
    const idb = new IDBFactory();
    const stores = [
      await openStore({ indexedDB: idb, IDBKeyRange }),
      await openStore({ indexedDB: idb, IDBKeyRange }),
    ];
    const feeds = [told(), told()];
    const ends = stores.map((store, i) =>
      watch(
        syncChessCom(
          ME,
          CHESS_COM,
          new Map(),
          { ...s.env(store), client: tab(s, store, `tab-${i}`) },
          new AbortController().signal,
          feeds[i],
        ),
        s.clock,
      ),
    );
    await s.clock.runAll();
    expect(ends.map((e) => e.value)).toEqual([{ end: 'done' }, { end: 'done' }]);
    // The month in progress is asked for by each: it is never finished.
    expect(MONTHS.map((ym) => asked(s, monthUrl(ym)))).toEqual(
      MONTHS.map((ym) => (ym === '2026/12' ? 2 : 1)),
    );
    for (const f of feeds) {
      expect([...f.months.keys()].sort()).toEqual([...MONTHS].sort());
      expect([...f.months.values()].reduce((n, m) => n + m.g.length, 0)).toBe(300);
    }
    expect(s.most).toBe(1);
  });
});

describe('a month that cannot be loaded', () => {
  it('is left out and named, after the waits for a server in trouble, and the months after it still load', async () => {
    const s = site();
    const { end, feed, store } = await sync(s, 'synthetic-two-months-fail');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual(['2026/09', '2026/06']);
    expect(s.waits).toEqual([...CHESS_COM_POLICY.retry, ...CHESS_COM_POLICY.retry]);
    expect(asked(s, monthUrl('2026/09', 'synthetic-two-months-fail'))).toBe(4);
    // A month that failed is not kept as if it had no games.
    const kept = [...(await store.months('chess.com:synthetic-two-months-fail')).keys()];
    expect(kept).toHaveLength(10);
    expect(kept).not.toContain('2026/09');
    expect(kept).not.toContain('2026/06');
  });

  it('ends the download when two months in a row fail, with the second failure, and nothing more is asked', async () => {
    const s = site([
      account('two-in-a-row', {
        fault: (what, m) => (what === 'month' && (m === '2026/10' || m === '2026/09') ? 500 : null),
      }),
    ]);
    const { end, feed } = await sync(s, 'synthetic-two-in-a-row');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'twice' });
    const failed = (end.value as Outcome & { failed: Failed }).failed;
    expect(failed).toBeInstanceOf(Failed);
    expect([failed.trouble, failed.status]).toEqual(['server', 500]);
    expect(failed.message).toContain('/games/2026/09');
    expect(feed.failures).toEqual(['2026/10', '2026/09']);
    expect(urls(s).at(-1)).toBe(monthUrl('2026/09', 'synthetic-two-in-a-row'));
    expect(urls(s).some((u) => u.endsWith('/2026/08'))).toBe(false);
  });

  it('counts a month that never answers, a month that is not there and a month it cannot read alike, as failed months', async () => {
    const s = site([], {
      answer: (path, mock) =>
        path.endsWith('/2026/11')
          ? 'network'
          : path.endsWith('/2026/09')
            ? json({ code: 0, message: 'Not found' }, 404)
            : path.endsWith('/2026/07')
              ? { status: 200, headers: { 'content-type': 'text/html' }, body: '<html>Back soon</html>' }
              : mock(path),
    });
    const { end, feed } = await sync(s);
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual(['2026/11', '2026/09', '2026/07']);
    // No answer and no JSON are asked again after each wait, and no answer once more after a
    // minute too (see "chess.com's limit on months"). "Not found" is not asked again.
    expect(s.waits).toEqual([
      ...CHESS_COM_POLICY.retry,
      LIMIT_MS,
      ...CHESS_COM_POLICY.retry,
      ...CHESS_COM_POLICY.retry,
    ]);
    expect([
      asked(s, monthUrl('2026/11')),
      asked(s, monthUrl('2026/09')),
      asked(s, monthUrl('2026/07')),
    ]).toEqual([8, 1, 4]);
    expect(feed.order).toHaveLength(9);
  });

  it('ends the download at once when it gets no answer and neither does the site’s own server: the browser is offline, so the month is not counted as failed', async () => {
    const s = site(
      [account('offline', { fault: (what, m) => (what === 'month' && m === '2026/10' ? 'network' : null) })],
      { probe: () => Promise.resolve(false) },
    );
    const { end, feed } = await sync(s, 'synthetic-offline');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'no-answer' });
    const failed = (end.value as Outcome & { failed: Failed }).failed;
    expect([failed.trouble, failed.connection]).toEqual(['no-answer', false]);
    expect(feed.failures).toEqual([]);
    expect(feed.order).toEqual(['2026/12', '2026/11']);
    // Asked for four times, after the waits for a site that does not answer, and nothing older is asked for.
    expect(asked(s, monthUrl('2026/10', 'synthetic-offline'))).toBe(4);
    expect(urls(s).at(-1)).toBe(monthUrl('2026/10', 'synthetic-offline'));
  });

  it('is counted as failed when it gets no answer while the site’s own server does answer, a minute later too, and the download goes on', async () => {
    const s = site(
      [
        account('silent-month', {
          fault: (what, m) => (what === 'month' && m === '2026/10' ? 'network' : null),
        }),
      ],
      { probe: () => Promise.resolve(true) },
    );
    const { end, feed } = await sync(s, 'synthetic-silent-month');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual(['2026/10']);
    expect(feed.order).toHaveLength(11);
    expect(asked(s, monthUrl('2026/10', 'synthetic-silent-month'))).toBe(8);
    expect(s.waits).toEqual([...CHESS_COM_POLICY.retry, LIMIT_MS, ...CHESS_COM_POLICY.retry]);
  });

  it('is asked again after a dropped connection, and the download goes on', async () => {
    const s = site();
    const { end, feed } = await sync(s, 'synthetic-connection-drops');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual([]);
    expect(feed.order).toEqual(MONTHS);
    expect(s.waits).toEqual(MONTHS.map(() => 1000));
  });

  it.each([
    ['no list of games', {}],
    ['a list of games that is not a list', { games: { 0: 'a game' } }],
    ['nothing at all', null],
  ])(
    'is counted as failed when it is answered with %s, and kept as nothing, so that the next visit asks for it again',
    async (_, body) => {
      const s = site([], {
        answer: (path, mock) => (path.endsWith('/games/2026/10') ? json(body) : mock(path)),
      });
      const one = await sync(s);
      expect(one.end.value).toEqual({ end: 'done' });
      expect(one.feed.failures).toEqual(['2026/10']);
      expect(one.feed.months.has('2026/10')).toBe(false);
      // Answered once, with JSON: nothing is asked again in this visit.
      expect(asked(s, monthUrl('2026/10'))).toBe(1);
      const kept = await one.store.months(KEY);
      expect([...kept.keys()]).not.toContain('2026/10');
      await sync(s, ME, { store: one.store, have: kept });
      expect(asked(s, monthUrl('2026/10'))).toBe(2);
    },
  );

  it('ends the download when two months in a row are answered without a list of games', async () => {
    const s = site([], {
      answer: (path, mock) =>
        path.endsWith('/games/2026/10') || path.endsWith('/games/2026/09') ? json({}) : mock(path),
    });
    const { end, feed } = await sync(s);
    expect(end.value).toMatchObject({ end: 'trouble', why: 'twice' });
    const failed = (end.value as Outcome & { failed: Failed }).failed;
    expect([failed.trouble, failed.status]).toEqual(['unreadable', 200]);
    expect(failed.message).toContain('/games/2026/09');
    expect(feed.failures).toEqual(['2026/10', '2026/09']);
    expect(urls(s).at(-1)).toBe(monthUrl('2026/09'));
  });
});

// chess.com stops answering a browser's months for about a minute once it has asked for about 75
// in a short time, one at a time or not. Its 429 carries no CORS header, so a page sees no answer
// at all (LIMIT_MS in src/data/chesscom.ts, and docs/DATA.md).
describe("chess.com's limit on months", () => {
  /** An account whose months in `yms` get no answer the first `n` times each is asked for. */
  const silentAt = (name: string, n: number, ...yms: string[]): MockPlayer =>
    account(name, {
      fault: (what, m, attempt) =>
        what === 'month' && m !== null && yms.includes(m) && attempt <= n ? 'network' : null,
    });
  /** The waits a source told of, leaving out each time it said a wait was over. */
  const waitsTold = (feed: Told): string[] =>
    feed.log.filter((l) => l.startsWith('waiting') && l !== 'waiting over');

  it('asks once more for a month that got no answer, a minute after its last attempt, says so while it waits, and the download goes on', async () => {
    const s = site([silentAt('limited', 4, '2026/10')], { probe: () => Promise.resolve(true) });
    const { end, feed } = await sync(s, 'synthetic-limited');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual([]);
    expect(feed.order).toEqual(MONTHS);
    expect(s.waits).toEqual([...CHESS_COM_POLICY.retry, LIMIT_MS]);
    // Four attempts, 1, 2 and 4 seconds apart, each answered after 0.1 seconds, and a fifth a
    // minute after the fourth's end.
    const october = s.requests.filter((r) => r.url === monthUrl('2026/10', 'synthetic-limited'));
    expect(october.map((r) => r.at - october[0].at)).toEqual([0, 1100, 3200, 7300, 67400]);
    // The client's three waits, then the minute, which is over before the fifth attempt.
    expect(waitsTold(feed)).toEqual([
      'waiting no-answer 1000 1',
      'waiting no-answer 2000 2',
      'waiting no-answer 4000 3',
      `waiting limit ${LIMIT_MS} 0`,
    ]);
    expect(feed.log[feed.log.indexOf(`waiting limit ${LIMIT_MS} 0`) + 1]).toBe('waiting over');
    expect(s.most).toBe(1);
  });

  it('waits for it once, and not again until chess.com answers: two months in a row that get no answer end the download as before', async () => {
    const s = site([silentAt('gone-quiet', Infinity, '2026/10', '2026/09')], {
      probe: () => Promise.resolve(true),
    });
    const { end, feed } = await sync(s, 'synthetic-gone-quiet');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'twice' });
    const failed = (end.value as Outcome & { failed: Failed }).failed;
    expect([failed.trouble, failed.connection]).toEqual(['no-answer', true]);
    expect(feed.failures).toEqual(['2026/10', '2026/09']);
    expect(s.waits).toEqual([
      ...CHESS_COM_POLICY.retry,
      LIMIT_MS,
      ...CHESS_COM_POLICY.retry,
      ...CHESS_COM_POLICY.retry,
    ]);
    expect([
      asked(s, monthUrl('2026/10', 'synthetic-gone-quiet')),
      asked(s, monthUrl('2026/09', 'synthetic-gone-quiet')),
    ]).toEqual([8, 4]);
    expect(urls(s).at(-1)).toBe(monthUrl('2026/09', 'synthetic-gone-quiet'));
  });

  it('waits again for a later month once chess.com has answered in between, as often as it takes', async () => {
    const s = site([silentAt('limited-twice', 4, '2026/10', '2026/05')], {
      probe: () => Promise.resolve(true),
    });
    const { end, feed } = await sync(s, 'synthetic-limited-twice');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual([]);
    expect(feed.order).toEqual(MONTHS);
    expect(s.waits).toEqual([...CHESS_COM_POLICY.retry, LIMIT_MS, ...CHESS_COM_POLICY.retry, LIMIT_MS]);
  });

  it('waits again once chess.com has answered anything, a month it no longer has included', async () => {
    // October gets no answer, even after the minute, and fails: nothing more is waited for until
    // chess.com answers. September is answered 410, which is an answer. August then gets no answer
    // four times, is waited for, and answers.
    const s = site(
      [
        account('answered-between', {
          fault: (what, m, attempt) =>
            what !== 'month'
              ? null
              : m === '2026/10'
                ? 'network'
                : m === '2026/09'
                  ? 410
                  : m === '2026/08' && attempt <= 4
                    ? 'network'
                    : null,
        }),
      ],
      { probe: () => Promise.resolve(true) },
    );
    const { end, feed } = await sync(s, 'synthetic-answered-between');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual(['2026/10']);
    expect(feed.months.get('2026/09')?.gone).toBe(true);
    expect(feed.order).toEqual(MONTHS.filter((ym) => ym !== '2026/10'));
    expect(s.waits).toEqual([
      ...CHESS_COM_POLICY.retry,
      LIMIT_MS,
      ...CHESS_COM_POLICY.retry,
      ...CHESS_COM_POLICY.retry,
      LIMIT_MS,
    ]);
    expect(asked(s, monthUrl('2026/08', 'synthetic-answered-between'))).toBe(5);
  });

  it.each([
    [404, ['2026/10']],
    [410, []],
    [500, ['2026/10']],
  ] as const)(
    'waits again for a later month when the month asked for once more is answered %i: chess.com is not silent',
    async (status, failures) => {
      // October gets no answer four times, and then this status. September gets no answer four
      // times, and then answers.
      const s = site(
        [
          account('answered-after', {
            fault: (what, m, attempt) =>
              what !== 'month'
                ? null
                : (m === '2026/10' || m === '2026/09') && attempt <= 4
                  ? 'network'
                  : m === '2026/10'
                    ? status
                    : null,
          }),
        ],
        { probe: () => Promise.resolve(true) },
      );
      const { end, feed } = await sync(s, 'synthetic-answered-after');
      expect(end.value).toEqual({ end: 'done' });
      expect(feed.failures).toEqual(failures);
      expect(feed.order).toContain('2026/09');
      expect(s.waits.filter((ms) => ms === LIMIT_MS)).toHaveLength(2);
      expect(asked(s, monthUrl('2026/09', 'synthetic-answered-after'))).toBe(5);
    },
  );

  it('is shared by the accounts of one lookup, which the host gives one signal for chess.com: a silent chess.com costs one minute in all', async () => {
    const quiet: MockPlayer['fault'] = (what) => (what === 'month' ? 'network' : null);
    const s = site([account('quiet-a', { fault: quiet }), account('quiet-b', { fault: quiet })], {
      probe: () => Promise.resolve(true),
    });
    const lookup = new AbortController();
    const ends = ['synthetic-quiet-a', 'synthetic-quiet-b'].map((name) =>
      watch(syncChessCom(name, CHESS_COM, new Map(), s.env(), lookup.signal, told()), s.clock),
    );
    await s.clock.runAll();
    for (const e of ends) expect(e.value).toMatchObject({ end: 'trouble', why: 'twice' });
    expect(s.waits.filter((ms) => ms === LIMIT_MS)).toHaveLength(1);
    // The first month to go silent is asked for eight times, every other four.
    const asks = ['synthetic-quiet-a', 'synthetic-quiet-b'].flatMap((name) =>
      ['2026/12', '2026/11'].map((ym) => asked(s, monthUrl(ym, name))),
    );
    expect(asks.sort()).toEqual([4, 4, 4, 8]);
  });

  it('is had again by the next lookup, as after "Try now": a wait in vain is not held against it', async () => {
    const s = site([silentAt('quiet-again', Infinity, '2026/12', '2026/11')], {
      probe: () => Promise.resolve(true),
    });
    const one = await sync(s, 'synthetic-quiet-again');
    expect(one.end.value).toMatchObject({ end: 'trouble', why: 'twice' });
    const two = await sync(s, 'synthetic-quiet-again');
    expect(two.end.value).toMatchObject({ end: 'trouble', why: 'twice' });
    expect(s.waits.filter((ms) => ms === LIMIT_MS)).toHaveLength(2);
  });

  it('is not waited for when the site’s own server does not answer either: the browser is offline, and the download ends at once', async () => {
    const s = site([silentAt('offline-limit', Infinity, '2026/10')], { probe: () => Promise.resolve(false) });
    const { end } = await sync(s, 'synthetic-offline-limit');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'no-answer' });
    expect(s.waits).toEqual([...CHESS_COM_POLICY.retry]);
    expect(asked(s, monthUrl('2026/10', 'synthetic-offline-limit'))).toBe(4);
  });

  it('is not waited for after the profile: it ends the download as before', async () => {
    const s = site([], { probe: () => Promise.resolve(true) });
    const { end } = await sync(s, 'synthetic-never-answers');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'no-answer' });
    expect(s.waits).toEqual([...CHESS_COM_POLICY.retry]);
    expect(urls(s)).toEqual(Array<string>(4).fill(player('synthetic-never-answers')));
  });

  it('is not waited for after the list of months: it ends the download as before', async () => {
    const s = site([account('silent-list', { fault: (what) => (what === 'archives' ? 'network' : null) })], {
      probe: () => Promise.resolve(true),
    });
    const { end } = await sync(s, 'synthetic-silent-list');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'no-answer' });
    expect(s.waits).toEqual([...CHESS_COM_POLICY.retry]);
    const list = `${player('synthetic-silent-list')}/games/archives`;
    expect(urls(s)).toEqual([player('synthetic-silent-list'), ...Array<string>(4).fill(list)]);
  });

  it('ends with an AbortError while it waits the minute, at once, says the wait is over, and asks for nothing more', async () => {
    const s = site([silentAt('stopped-limit', 4, '2026/10')], { probe: () => Promise.resolve(true) });
    const stop = new AbortController();
    const feed = told();
    let asks = 0;
    let stopped = 0;
    // Stopped half way through the minute.
    const october = monthUrl('2026/10', 'synthetic-stopped-limit');
    s.clock.setTimeout(function check() {
      if (feed.log.at(-1) === `waiting limit ${LIMIT_MS} 0`) {
        asks = s.requests.length;
        s.clock.setTimeout(() => {
          stopped = s.clock.time;
          stop.abort();
        }, LIMIT_MS / 2);
      } else s.clock.setTimeout(check, 100);
    }, 100);
    const { end } = await sync(s, 'synthetic-stopped-limit', { stop, feed });
    expect(isStop(end.error)).toBe(true);
    expect(stopped).toBeGreaterThan(0);
    expect(end.at).toBe(stopped);
    expect(s.requests).toHaveLength(asks);
    expect(asked(s, october)).toBe(4);
    expect(feed.log.at(-1)).toBe('waiting over');
  });

  it('keeps the turn through the minute, so that another tab asks chess.com nothing meanwhile', async () => {
    const s = site([silentAt('limited-tab', 4, '2026/10')], { probe: () => Promise.resolve(true) });
    const idb = new IDBFactory();
    const stores = [
      await openStore({ indexedDB: idb, IDBKeyRange }),
      await openStore({ indexedDB: idb, IDBKeyRange }),
    ];
    const names = ['synthetic-limited-tab', ME];
    const ends = stores.map((store, i) =>
      watch(
        syncChessCom(
          names[i],
          CHESS_COM,
          new Map(),
          { ...s.env(store), client: tab(s, store, `tab-${i}`) },
          new AbortController().signal,
          told(),
        ),
        s.clock,
      ),
    );
    await s.clock.runAll();
    expect(ends.map((e) => e.value)).toEqual([{ end: 'done' }, { end: 'done' }]);
    const october = s.requests.filter((r) => r.url === monthUrl('2026/10', 'synthetic-limited-tab'));
    expect(october).toHaveLength(5);
    // Nothing at all is asked between the fourth attempt's end and the fifth.
    expect(s.requests.filter((r) => r.at > october[3].at && r.at < october[4].at)).toEqual([]);
    expect(s.most).toBe(1);
  });
});

describe('a month chess.com no longer has', () => {
  // 410 Gone: chess.com had the month and no longer has it. That is an answer, and it will not change.
  const goneIn =
    (...yms: string[]): MockPlayer['fault'] =>
    (what, m) =>
      what === 'month' && m !== null && yms.includes(m) ? 410 : null;

  it('is kept as a finished month with no games, marked as gone, after one request, and never asked for again', async () => {
    const s = site([account('gone', { fault: goneIn('2026/09') })]);
    const one = await sync(s, 'synthetic-gone');
    expect(one.end.value).toEqual({ end: 'done' });
    expect(one.feed.failures).toEqual([]);
    expect(asked(s, monthUrl('2026/09', 'synthetic-gone'))).toBe(1);
    expect(s.waits).toEqual([]);
    const answered = s.requests.find((r) => r.url === monthUrl('2026/09', 'synthetic-gone'))!.done;
    expect(one.feed.months.get('2026/09')).toEqual({
      g: [],
      v: 0,
      x: 0,
      done: true,
      at: answered,
      gone: true,
    });
    // Kept as it was told, and no other month is marked.
    const kept = await one.store.months('chess.com:synthetic-gone');
    expect(kept.get('2026/09')).toEqual(one.feed.months.get('2026/09'));
    expect([...kept].filter(([, m]) => m.gone).map(([ym]) => ym)).toEqual(['2026/09']);
    // The next visit asks for the month in progress, and for nothing else.
    const before = s.requests.length;
    await sync(s, 'synthetic-gone', { store: one.store, have: kept });
    expect(urls(s).slice(before + 2)).toEqual([monthUrl('2026/12', 'synthetic-gone')]);
  });

  it('is an answer and not a failure: it is not counted towards two failed months in a row, and it ends a run of them', async () => {
    const s = site([
      account('gone-between', {
        fault: (what, m) =>
          what !== 'month' ? null : m === '2026/09' ? 410 : m === '2026/10' || m === '2026/08' ? 500 : null,
      }),
    ]);
    const { end, feed } = await sync(s, 'synthetic-gone-between');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.failures).toEqual(['2026/10', '2026/08']);
    expect(feed.months.get('2026/09')).toMatchObject({ g: [], done: true, gone: true });
    expect(feed.order).toHaveLength(10);
  });

  it('is finished even when it is the month in progress, and never asked for again: chess.com says there will never be data there', async () => {
    const s = site([account('gone-now', { fault: goneIn('2026/12') })]);
    const one = await sync(s, 'synthetic-gone-now');
    expect(one.end.value).toEqual({ end: 'done' });
    expect(one.feed.months.get('2026/12')).toMatchObject({ g: [], done: true, gone: true });
    const before = s.requests.length;
    await sync(s, 'synthetic-gone-now', {
      store: one.store,
      have: await one.store.months('chess.com:synthetic-gone-now'),
    });
    // The profile and the list of months, and no month.
    expect(urls(s).slice(before)).toHaveLength(2);
  });

  it('is told apart from a profile or a list that answers 410, which is still a player who is not there', async () => {
    const s = site([
      account('profile-410', { fault: (what) => (what === 'profile' ? 410 : null) }),
      account('list-410', { fault: (what) => (what === 'archives' ? 410 : null) }),
    ]);
    expect((await sync(s, 'synthetic-profile-410')).end.value).toEqual({ end: 'missing' });
    expect((await sync(s, 'synthetic-list-410')).end.value).toEqual({ end: 'missing' });
  });
});

describe('when chess.com says no', () => {
  it('ends the download at once when chess.com blocks it for asking too much, and asks for nothing more', async () => {
    const s = site();
    const { end, feed, store } = await sync(s, 'synthetic-archives-refused');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'blocked' });
    const failed = (end.value as Outcome & { failed: Failed }).failed;
    expect([failed.trouble, failed.status]).toEqual(['blocked', 403]);
    // The stand-in sends the words chess.com sent to a cloud machine.
    expect(BLOCKED_BODY).toContain('Archive crawl was too heavy for this API');
    expect(urls(s)).toEqual([
      player('synthetic-archives-refused'),
      `${player('synthetic-archives-refused')}/games/archives`,
      monthUrl('2026/12', 'synthetic-archives-refused'),
    ]);
    expect(s.waits).toEqual([]);
    // It is the site that said no, not the month: no month is counted as failed, and none is kept.
    expect(feed.failures).toEqual([]);
    expect((await store.months('chess.com:synthetic-archives-refused')).size).toBe(0);
    expect(feed.plans).toEqual([MONTHS]);
  });

  it('ends the download at once on any other refusal', async () => {
    const s = site([
      account('refused', { fault: (what, m) => (what === 'month' && m === '2026/11' ? 403 : null) }),
    ]);
    const { end, feed } = await sync(s, 'synthetic-refused');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'refused' });
    expect((end.value as Outcome & { failed: Failed }).failed.status).toBe(403);
    expect(urls(s).at(-1)).toBe(monthUrl('2026/11', 'synthetic-refused'));
    expect(feed.order).toEqual(['2026/12']);
  });

  it('waits 2, 4, 8 and 16 seconds while chess.com says to slow down, says so before each wait, and then ends the download', async () => {
    const s = site([account('slow', { fault: (what) => (what === 'month' ? 429 : null) })]);
    const { end, feed } = await sync(s, 'synthetic-slow');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'slow-down' });
    expect((end.value as Outcome & { failed: Failed }).failed.status).toBe(429);
    expect(s.waits).toEqual([2000, 4000, 8000, 16000]);
    const month = s.requests.filter((r) => r.url === monthUrl('2026/12', 'synthetic-slow'));
    const t = month[0].at;
    expect(month.map((r) => r.at - t)).toEqual([0, 2100, 6200, 14300, 30400]);
    expect(s.requests).toHaveLength(7);
    expect(feed.log.slice(-5)).toEqual([
      'waiting slow-down 2000 1',
      'waiting slow-down 4000 2',
      'waiting slow-down 8000 3',
      'waiting slow-down 16000 4',
      'waiting over',
    ]);
    expect(feed.failures).toEqual([]);
  });

  it('waits once and goes on when chess.com says to slow down only once', async () => {
    const s = site();
    const { end, feed } = await sync(s, 'synthetic-rate-limited-once');
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.order).toEqual(MONTHS);
    expect(s.waits).toEqual(MONTHS.map(() => 2000));
  });
});

describe('when there is nothing to load', () => {
  it('says there is no such player, after asking for the profile alone', async () => {
    const s = site();
    const { end, feed } = await sync(s, 'nobody-at-all');
    expect(end.value).toEqual({ end: 'missing' });
    expect(urls(s)).toEqual([player('nobody-at-all')]);
    expect(feed.log).toEqual(['waiting over']);
  });

  it('says an account with no months is empty, and asks for no month and keeps nothing', async () => {
    const s = site();
    const { end, feed, store } = await sync(s, 'synthetic-no-games-yet');
    expect(end.value).toEqual({ end: 'empty' });
    expect(urls(s)).toHaveLength(2);
    expect(feed.plans).toEqual([]);
    expect(await store.account('chess.com:synthetic-no-games-yet')).toBeUndefined();
  });

  it('stops at the profile or the list when chess.com cannot give them, and says why', async () => {
    const s = site([
      account('profile-blocked', { fault: (what) => (what === 'profile' ? 'blocked' : null) }),
      account('list-down', { fault: (what) => (what === 'archives' ? 503 : null) }),
      account('list-gone', { fault: (what) => (what === 'archives' ? 404 : null) }),
    ]);
    const blocked = await sync(s, 'synthetic-profile-blocked');
    expect(blocked.end.value).toMatchObject({ end: 'trouble', why: 'blocked' });
    expect(urls(s)).toEqual([player('synthetic-profile-blocked')]);
    const down = await sync(s, 'synthetic-list-down');
    expect(down.end.value).toMatchObject({ end: 'trouble', why: 'server' });
    expect(down.feed.profiles).toHaveLength(1);
    expect(s.requests.filter((r) => r.url.endsWith('synthetic-list-down/games/archives'))).toHaveLength(4);
    const gone = await sync(s, 'synthetic-list-gone');
    expect(gone.end.value).toEqual({ end: 'missing' });
  });
});

describe('the list of months', () => {
  it('is read for the months it names, each asked for at the address the account itself gives', async () => {
    const s = site([], {
      answer: (path, mock) =>
        path.endsWith('/games/archives')
          ? json({
              archives: [
                'https://elsewhere.example/pub/player/someone-else/games/2026/11',
                monthUrl('2026/10'),
                `${PLAYER}/games/latest`,
                `${PLAYER}/games/2026/9`,
                42,
                null,
              ],
            })
          : mock(path),
    });
    const { end, feed } = await sync(s);
    expect(end.value).toEqual({ end: 'done' });
    expect(urls(s).slice(2)).toEqual([monthUrl('2026/11'), monthUrl('2026/10')]);
    expect(feed.plans).toEqual([['2026/11', '2026/10']]);
  });

  it('is no months when it is not a list', async () => {
    for (const body of [{ archives: 'all of them' }, {}, null, [monthUrl('2026/11')]]) {
      const s = site([], {
        answer: (path, mock) => (path.endsWith('/games/archives') ? json(body) : mock(path)),
      });
      const { end } = await sync(s);
      expect(end.value).toEqual({ end: 'empty' });
      expect(s.requests).toHaveLength(2);
    }
  });
});

describe('stopping', () => {
  it('ends with an AbortError while the profile is on its way, and asks for nothing more', async () => {
    const s = site();
    const stop = new AbortController();
    s.clock.setTimeout(() => stop.abort(), 50);
    const { end } = await sync(s, ME, { stop });
    expect(isStop(end.error)).toBe(true);
    expect(end.at).toBe(FIXTURE_NOW + 50);
    expect(urls(s)).toEqual([PLAYER]);
  });

  it('ends with an AbortError while it waits to ask again, at once, and asks for nothing more', async () => {
    const s = site([account('stopped-slow', { fault: (what) => (what === 'month' ? 429 : null) })]);
    const stop = new AbortController();
    // The month is asked for at 0.2 seconds and told to slow down at 0.3. The wait would end at 2.3.
    s.clock.setTimeout(() => stop.abort(), 1200);
    const { end } = await sync(s, 'synthetic-stopped-slow', { stop });
    expect(isStop(end.error)).toBe(true);
    expect(end.at).toBe(FIXTURE_NOW + 1200);
    expect(s.requests).toHaveLength(3);
  });

  it('ends with an AbortError between two months, and asks for nothing more', async () => {
    const s = site();
    const stop = new AbortController();
    const feed = told(() => {
      if (feed.order.length === 2) stop.abort();
    });
    const { end } = await sync(s, ME, { stop, feed });
    expect(isStop(end.error)).toBe(true);
    expect(urls(s)).toEqual([PLAYER, `${PLAYER}/games/archives`, monthUrl('2026/12'), monthUrl('2026/11')]);
  });
});

describe('a browser that cannot keep things', () => {
  it('still gives every month to the report, which holds them in memory', async () => {
    const store = watchedStore(memoryStore(), { put: true, putAccount: true });
    const { end, feed } = await sync(site(), ME, { store });
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.order).toEqual(MONTHS);
    expect(store.puts).toEqual([KEY, ...MONTHS.map((m) => `${KEY}|${m}`)]);
  });
});

describe('a month as chess.com sends it', () => {
  it("keeps the player's finished games of standard chess in the order they ended, each beside its details", () => {
    const { m, d } = readMonth({ games: [game(3), game(1), game(2)] }, 'someone', true, 7)!;
    expect(m.g.map((g) => g.u.split('/').pop())).toEqual(['1', '2', '3']);
    expect(d.map((x) => x.u)).toEqual(m.g.map((g) => g.u));
    expect(d.map((x) => x.o)).toEqual(['opponent-1', 'opponent-2', 'opponent-3']);
    expect(m).toMatchObject({ v: 0, x: 0, done: true, at: 7 });
  });

  it("counts variants and games it cannot read, and leaves out games that are not the player's or were aborted", () => {
    const { m, d } = readMonth(
      {
        games: [
          game(1),
          game(2, { rules: 'chess960' }),
          game(3, { rules: 'kingofthehill' }),
          game(4, { white: { username: 'another', result: 'win' } }),
          game(5, { black: { username: 'opponent-5', result: 'aborted' } }),
          game(6, { pgn: 6 } as unknown as Partial<ArchiveGame>),
          null,
          // An entry with no players in it is nobody's game.
          'not a game',
        ],
      },
      'someone',
      true,
      0,
    )!;
    expect(m.g.map((g) => g.u.split('/').pop())).toEqual(['1']);
    expect(d).toHaveLength(1);
    expect([m.v, m.x]).toEqual([2, 2]);
  });

  it('keeps the rest of a month in which one game cannot be read, where the page before step 3 lost the whole month', () => {
    const { m } = readMonth(
      { games: [game(1), game(2, { pgn: 2 } as unknown as Partial<ArchiveGame>), game(3)] },
      'someone',
      true,
      0,
    )!;
    expect(m.g).toHaveLength(2);
    expect(m.x).toBe(1);
  });

  it('reads a body without a list of games as no month at all, and an empty list as a month with none', () => {
    for (const body of [null, undefined, 'games', {}, { games: 'none' }, { games: { length: 2 } }, [game(1)]])
      expect(readMonth(body, 'someone', false, 5), JSON.stringify(body)).toBeNull();
    expect(readMonth({ games: [] }, 'someone', true, 5)).toEqual({
      m: { g: [], v: 0, x: 0, done: true, at: 5 },
      d: [],
    });
  });
});
