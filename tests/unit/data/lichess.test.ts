// Lichess as a source of games: what it asks for and how, which months it keeps and when it counts
// one finished, how it picks up a stream that was cut off, and how it ends. The stand-in for Lichess
// (src/fixtures/mock-lichess.ts) answers behind the site's own polite client, on a clock the test
// owns, and its export arrives as a stream.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import type { LichessGame, LichessToken } from '../../../src/core/lichess-types.ts';
import {
  CHESS_COM_POLICY,
  createClient,
  Failed,
  leaseTurn,
  LICHESS_POLICY,
  makeSleep,
  type Client,
  type ClientDeps,
  type Turn,
} from '../../../src/data/client.ts';
import { sameLichessName } from '../../../src/data/accounts.ts';
import { pauseOn } from '../../../src/data/breaker.ts';
import { LICHESS, runsOf, syncLichess, type LichessSignIn } from '../../../src/data/lichess.ts';
import type { Outcome } from '../../../src/data/source.ts';
import { memoryStore, openStore, type MonthEntry, type Store } from '../../../src/data/store.ts';
import { lichessPlayers } from '../../../src/fixtures/dev-server.ts';
import {
  createMockLichess,
  OTHER_READING,
  pkceChallenge,
  PLAYING_ENDS_EVERY,
  type LichessPlayer,
  type LichessReply,
  type LichessRequest,
  type MockLichess,
  type MockLichessOptions,
} from '../../../src/fixtures/mock-lichess.ts';
import { careerOf, FIXTURE_NOW, FIXTURES } from '../../../src/fixtures/standard.ts';
import {
  ended,
  isStop,
  plainTurn,
  standIns,
  tab,
  told,
  watch,
  watchedStore,
  type Ended,
  type StandInOptions,
  type StandIns,
  type Told,
} from '../../support/stand-ins.ts';

/** The 309 games of the 300-game fixture, as a Lichess account to which nothing unusual happens. */
const PLAIN: LichessPlayer = {
  id: 'synthetic-lichess-plain',
  username: 'Synthetic-Lichess-Plain',
  career: careerOf(FIXTURES[300].spec),
};
const ME = PLAIN.id;
const KEY = `lichess:${ME}`;
/** The months that career's games were begun in, newest first. */
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026/${String(12 - i).padStart(2, '0')}`);
const profileUrl = (name: string): string => `${LICHESS}/api/user/${name}`;
const exportPath = (name: string): string => `${LICHESS}/api/games/user/${name}`;

type Answerer = (req: LichessRequest) => LichessReply | 'network';

/** The stand-ins, with Lichess answering for the accounts development knows, PLAIN, and `players`. */
function site(
  o: StandInOptions & { players?: LichessPlayer[]; reading?: MockLichessOptions; answer?: Answerer } = {},
): StandIns & { mock: MockLichess } {
  const mock = createMockLichess(LICHESS, [PLAIN, ...lichessPlayers(), ...(o.players ?? [])], o.reading);
  return Object.assign(standIns({ lichess: o.answer ?? mock, ...o }), { mock });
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
    /** The visitor's sign-in: a token, and the account it was signed in for. */
    signedIn?: LichessSignIn;
    /** A client of the test's own, in place of the stand-ins'. */
    client?: Client;
  } = {},
): Promise<Synced> {
  const feed = o.feed ?? told();
  const env = { ...s.env(o.store), ...(o.client ? { client: o.client } : {}) };
  const end = await ended(
    s.clock,
    syncLichess(
      name,
      LICHESS,
      o.have ?? new Map(),
      env,
      (o.stop ?? new AbortController()).signal,
      feed,
      o.signedIn,
    ),
  );
  return { end, feed, store: env.store };
}

/** The requests for games, in order. */
const exports = (s: StandIns, name = ME): StandIns['requests'] =>
  s.requests.filter((r) => r.url.startsWith(exportPath(name) + '?'));
/** What a request for games asked for besides what every one asks: its `since` and `until`. */
const bounds = (url: string): { since?: number; until?: number } => {
  const q = new URL(url).searchParams;
  return {
    ...(q.has('since') ? { since: Number(q.get('since')) } : {}),
    ...(q.has('until') ? { until: Number(q.get('until')) } : {}),
  };
};
/** The first millisecond of a month: month 0 is January. */
const first = (year: number, month: number): number => Date.UTC(year, month, 1);
const count = (months: Iterable<MonthEntry>, what: 'g' | 'v' | 'x'): number =>
  [...months].reduce((n, m) => n + (what === 'g' ? m.g.length : m[what]), 0);

/** A player of the 300-game career, under a name of its own, to be made to misbehave. */
const troubled = (name: string, extra: Partial<LichessPlayer>): LichessPlayer => ({
  ...PLAIN,
  id: `synthetic-lichess-${name}`,
  username: `Synthetic-Lichess-${name}`,
  ...extra,
});

// ---------- Lichess as a test writes it ----------

const reply = (status: number, body: string, type = 'application/json'): LichessReply => ({
  status,
  headers: { 'content-type': type },
  body,
});
/** Games as lines of JSON. A string is sent as it is. */
const ndjson = (games: readonly (LichessGame | string)[], end = '\n'): string =>
  games.map((g) => (typeof g === 'string' ? g : JSON.stringify(g)) + end).join('');

/** A player who opened an account in the middle of September 2026: four months, September to December. */
const SOMEONE = { id: 'someone', username: 'Someone', createdAt: Date.UTC(2026, 8, 15, 9) };

/** The earliest `since` and `until` Lichess's reference allows: 70 ms after the start of 2013 (UTC). */
const EARLIEST = 1356998400070;

/** "Someone", with an account opened in the middle of May 2011, before that earliest time. */
const OPENED_2011 = { ...SOMEONE, createdAt: Date.UTC(2011, 4, 15, 9) };

/**
 * Every month of an account opened in May 2011 kept and finished, to November 2026, but `missing`.
 * December 2026 is the month of the visit, which is never finished.
 */
function allBut(missing: readonly string[]): Map<string, MonthEntry> {
  const have = new Map<string, MonthEntry>();
  for (let y = 2011; y <= 2026; y++)
    for (let m = 1; m <= 12; m++) {
      const ym = `${y}/${String(m).padStart(2, '0')}`;
      if (ym >= '2011/05' && ym < '2026/12' && !missing.includes(ym))
        have.set(ym, { g: [], v: 0, x: 0, done: true, at: 0 });
    }
  return have;
}

/**
 * Lichess as a test writes it: this profile, and for the n-th request for games (from 1) the body
 * `games` gives, whatever the request asked for.
 */
function written(user: unknown, games: (n: number, url: URL) => string | LichessReply): Answerer {
  let n = 0;
  return (req) => {
    const url = new URL(req.url);
    if (url.pathname.startsWith('/api/user/')) return reply(200, JSON.stringify(user));
    const body = games(++n, url);
    return typeof body === 'string' ? reply(200, body, 'application/x-ndjson') : body;
  };
}

/** A finished game of standard chess that "Someone" won with White, begun at `createdAt`. Written by hand. */
function game(id: string, createdAt: number, over: Partial<LichessGame> = {}): LichessGame {
  return {
    id,
    rated: true,
    variant: 'standard',
    speed: 'blitz',
    perf: 'blitz',
    createdAt,
    lastMoveAt: createdAt + 5 * 60 * 1000,
    status: 'resign',
    winner: 'white',
    players: {
      white: { user: { name: 'Someone', id: 'someone' }, rating: 1500, ratingDiff: 6 },
      black: { user: { name: 'Opponent', id: 'opponent' }, rating: 1490, ratingDiff: -6 },
    },
    moves: 'e4 e5 Nf3 Nc6',
    clock: { initial: 300, increment: 0, totalTime: 300 },
    ...over,
  };
}
const on = (month: number, day: number, hour = 12): number => Date.UTC(2026, month, day, hour);

/**
 * `games`, as a Lichess sends them that keeps to its reference: it refuses a `since` or an `until`
 * before EARLIEST, as it may (the reference does not say how), and counts both bounds in.
 */
function strictly(games: readonly LichessGame[], url: URL): string | LichessReply {
  const q = url.searchParams;
  if (['since', 'until'].some((k) => q.has(k) && Number(q.get(k)) < EARLIEST))
    return reply(400, JSON.stringify({ error: 'Invalid since or until' }));
  const since = q.has('since') ? Number(q.get('since')) : -Infinity;
  const until = q.has('until') ? Number(q.get('until')) : Infinity;
  return ndjson(games.filter((g) => g.createdAt >= since && g.createdAt <= until));
}
/** The addresses of a month's games, in the order they were kept. */
const ids = (m: MonthEntry | undefined): string[] => (m ? m.g.map((g) => g.u.slice(LICHESS.length + 1)) : []);

/**
 * A token for `user`, got as the site gets one: the consent screen, where the player says yes, then
 * the code that comes back exchanged for the token. Nothing here is a real secret: the stand-in
 * makes its codes and tokens from a seed.
 */
function tokenFor(mock: MockLichess, user: string): string {
  const verifier = 'a-verifier-made-up-for-this-test-and-no-other-0123';
  const back = 'https://example.test/signed-in';
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: 'example.test',
    redirect_uri: back,
    code_challenge_method: 'S256',
    code_challenge: pkceChallenge(verifier),
    username: user,
  });
  const consent = mock({ method: 'GET', url: `${LICHESS}/oauth?${q.toString()}` }) as LichessReply;
  const code = new URL(consent.headers.location).searchParams.get('code')!;
  const form = new URLSearchParams({
    grant_type: 'authorization_code',
    code,
    code_verifier: verifier,
    redirect_uri: back,
    client_id: 'example.test',
  });
  const answer = mock({
    method: 'POST',
    url: `${LICHESS}/api/token`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: form.toString(),
  }) as LichessReply;
  return (JSON.parse(answer.body) as LichessToken).access_token;
}

describe('runsOf, the runs of months that are asked for one request each', () => {
  it('puts months that follow one another into one run, newest run first, each as its newest and oldest month', () => {
    expect(runsOf([5, 4, 3, 8, 7, 1])).toEqual([
      [8, 7],
      [5, 3],
      [1, 1],
    ]);
  });

  it('gives a month on its own as a run of one, and no runs for no months', () => {
    expect(runsOf([24311])).toEqual([[24311, 24311]]);
    expect(runsOf([])).toEqual([]);
  });

  it('leaves the list it was given as it was', () => {
    const months = [1, 3, 2];
    expect(runsOf(months)).toEqual([[3, 1]]);
    expect(months).toEqual([1, 3, 2]);
  });
});

describe('Lichess, as a source of games', () => {
  it('asks for the profile, then for every game in one request, newest first, as lines of JSON', async () => {
    const s = site();
    const { end, feed } = await sync(s);
    expect(end.value).toEqual({ end: 'done' });
    expect(s.requests.map((r) => r.url)).toEqual([
      'https://lichess.org/api/user/synthetic-lichess-plain',
      'https://lichess.org/api/games/user/synthetic-lichess-plain?moves=true&clocks=true&opening=true&accuracy=true&lastFen=true&ongoing=true&finished=true&sort=dateDesc',
    ]);
    // The second request goes once the first has been answered, and only one is ever open.
    expect(s.requests[1].at).toBeGreaterThanOrEqual(s.requests[0].done!);
    expect(s.most).toBe(1);
    expect(feed.order).toEqual(MONTHS);
  });

  it('asks afresh each time, with no header but the one that asks for lines of JSON, when there is no token', async () => {
    const s = site();
    await sync(s);
    expect(s.requests.map((r) => [r.method, r.cache, r.headers])).toEqual([
      ['GET', 'no-cache', {}],
      ['GET', 'no-cache', { Accept: 'application/x-ndjson' }],
    ]);
    // Without a token, Lichess sends anyone's games at 25 a second.
    expect(s.requests[1].pace).toBe(25);
  });

  it('sends a visitor’s token as "Authorization: Bearer" with every request, and is sent the player’s own games at 60 a second', async () => {
    const s = site();
    const token = tokenFor(s.mock, ME);
    const { end, feed } = await sync(s, ME, { signedIn: { token, name: ME } });
    expect(end.value).toEqual({ end: 'done' });
    expect(s.requests.map((r) => r.headers)).toEqual([
      { Authorization: `Bearer ${token}` },
      { Accept: 'application/x-ndjson', Authorization: `Bearer ${token}` },
    ]);
    expect(s.requests[1].pace).toBe(60);
    expect(count(feed.months.values(), 'g')).toBe(300);
  });

  it('sends the token for the account it was signed in for, however the case of its name is written', async () => {
    const s = site();
    const token = tokenFor(s.mock, ME);
    await sync(s, ME, { signedIn: { token, name: PLAIN.username } });
    expect(PLAIN.username).not.toBe(ME);
    expect(s.requests.map((r) => r.headers.Authorization)).toEqual([`Bearer ${token}`, `Bearer ${token}`]);
    expect(s.requests[1].pace).toBe(60);
  });

  it('reads two usernames as one account when they differ only in case, as Lichess does', () => {
    expect(sameLichessName('DrNykterstein', 'drnykterstein')).toBe(true);
    expect(sameLichessName('ben', 'ben')).toBe(true);
    expect(sameLichessName('ben', 'ben2')).toBe(false);
    expect(sameLichessName('ben', '')).toBe(false);
  });

  it('sends no token with another player’s requests: Lichess is not told whose sign-in looked them up', async () => {
    const s = site();
    const token = tokenFor(s.mock, ME);
    const other = 'synthetic-lichess-800-games';
    const { end } = await sync(s, other, { signedIn: { token, name: ME } });
    expect(end.value).toEqual({ end: 'done' });
    expect(s.requests.map((r) => [r.url.split('?')[0], r.headers])).toEqual([
      [profileUrl(other), {}],
      [exportPath(other), { Accept: 'application/x-ndjson' }],
    ]);
    // Anyone's games, at 25 a second.
    expect(s.requests[1].pace).toBe(25);
  });

  it('reads the 300-game fixture as the stand-in serves it: 300 standard games and 9 variants, each in the month it was begun in', async () => {
    const s = site();
    const { feed } = await sync(s);
    const months = [...feed.months.values()];
    expect(count(months, 'g')).toBe(300);
    expect(count(months, 'v')).toBe(9);
    expect(count(months, 'x')).toBe(0);
    for (const [ym, m] of feed.months) {
      // A Lichess month is the month a game was begun in, and the games in it are in the order they ended.
      for (const g of m.g) expect(new Date(g.s * 1000).toISOString().slice(0, 7)).toBe(ym.replace('/', '-'));
      expect(m.g.map((g) => g.t)).toEqual([...m.g.map((g) => g.t)].sort((a, b) => a - b));
    }
  });

  it('marks every month finished but the one in progress', async () => {
    const { feed } = await sync(site());
    expect(MONTHS.map((ym) => feed.months.get(ym)!.done)).toEqual(MONTHS.map((ym) => ym !== '2026/12'));
  });

  it('treats the month before as in progress too, on the first two days of a month', async () => {
    const { feed } = await sync(site({ now: Date.UTC(2026, 11, 2, 12) }));
    expect(['2026/12', '2026/11', '2026/10'].map((ym) => feed.months.get(ym)!.done)).toEqual([
      false,
      false,
      true,
    ]);
  });

  it('keeps each month as soon as the stream has moved past it, and dates it by that moment', async () => {
    // One game a line, at 25 lines a second, as Lichess sends them to a visitor who has not signed in.
    const s = site({ piece: 'line', every: 40 });
    const when = new Map<string, number>();
    const { feed } = await sync(s, ME, { feed: told((ym) => when.set(ym, s.clock.time)) });
    const answer = s.requests[1];
    // The answer takes over twelve seconds. December is in within its first second, and January
    // the moment it ends.
    expect(answer.done! - answer.at).toBeGreaterThan(12_000);
    expect(when.get('2026/12')!).toBeLessThan(answer.at + 1000);
    expect(when.get('2026/01')).toBe(answer.done);
    const times = MONTHS.map((ym) => when.get(ym)!);
    for (let i = 1; i < times.length; i++) expect(times[i]).toBeGreaterThan(times[i - 1]);
    for (const ym of MONTHS) expect(feed.months.get(ym)!.at).toBe(when.get(ym));
  });

  it('keeps each month, with the details of its games, before it tells the report of it', async () => {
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
      for (const x of details.get(ym)!) expect(x.site).toBe('lichess');
    }
  });

  it('tells the profile and the months first, and keeps them for the account, so that a reload can count months before it asks', async () => {
    const s = site();
    const { feed, store } = await sync(s);
    const profile = {
      username: 'Synthetic-Lichess-Plain',
      url: 'https://lichess.org/@/Synthetic-Lichess-Plain',
      // The account was opened when the career began, in seconds.
      joined: PLAIN.career.joined,
    };
    expect(feed.profiles).toEqual([profile]);
    expect(feed.plans).toEqual([MONTHS]);
    expect(feed.log.filter((l) => l !== 'waiting over').slice(0, 3)).toEqual([
      'profile',
      'plan 12',
      'month 2026/12',
    ]);
    expect(await store.account(KEY)).toEqual({ profile, at: s.requests[0].done, plan: MONTHS });
  });

  it('has a month for each month from the one the account was opened in: 39 for the 800-game fixture, opened in October 2023', async () => {
    // Opened on 7 October 2023: October 2023 to December 2026.
    const s = site();
    const { feed } = await sync(s, 'synthetic-lichess-800-games');
    expect(feed.plans[0]).toHaveLength(39);
    expect(feed.plans[0].at(-1)).toBe('2023/10');
    expect(count(feed.months.values(), 'g')).toBe(800);
    expect(count(feed.months.values(), 'v')).toBe(23);
  });
});

describe('the profile', () => {
  it('gives the username, the title, the address and when the account was opened, and nothing else', async () => {
    const user = {
      ...SOMEONE,
      username: 'SomeOne',
      title: 'FM',
      url: 'https://lichess.org/@/SomeOne',
      createdAt: 1757926800123,
      seenAt: 1765000000000,
      playTime: { total: 3600, tv: 0 },
      count: { all: 0 },
    };
    const s = site({ answer: written(user, () => '') });
    const { feed } = await sync(s, 'someone');
    expect(feed.profiles).toEqual([
      { username: 'SomeOne', title: 'FM', url: 'https://lichess.org/@/SomeOne', joined: 1757926800 },
    ]);
  });

  it('leaves out an address that is not on Lichess and an empty title, and falls back on the id for the name', async () => {
    const user = { id: 'someone', username: 7, title: '', url: 'https://lichess.org.example.test/@/someone' };
    const s = site({ answer: written(user, () => '') });
    const { feed } = await sync(s, 'someone');
    expect(feed.profiles).toEqual([{ username: 'someone' }]);
  });

  it('takes an account that does not say when it was opened to be as old as Lichess’s first year, 2010, and asks for all of it at once', async () => {
    const s = site({ answer: written({ id: 'someone', username: 'Someone' }, () => '') });
    const { feed } = await sync(s, 'someone');
    expect(feed.plans[0]).toHaveLength(17 * 12);
    expect([feed.plans[0][0], feed.plans[0].at(-1)]).toEqual(['2026/12', '2010/01']);
    expect(exports(s, 'someone').map((r) => bounds(r.url))).toEqual([{}]);
  });

  it('takes an account that says it was opened after today to have this month only', async () => {
    const s = site({ answer: written({ ...SOMEONE, createdAt: Date.UTC(2027, 5, 1) }, () => '') });
    const { feed } = await sync(s, 'someone');
    expect(feed.plans).toEqual([['2026/12']]);
  });

  it.each([
    ['numbers for the id and the username', { id: 42, username: 42 }],
    ['objects and lists in place of text', { id: {}, username: [], title: { fm: true }, url: 5 }],
    ['empty text', { id: '', username: '' }],
  ])(
    'is shown under the name that was asked for when it gives no name that can be shown: %s',
    async (_, user) => {
      const s = site({ answer: written(user, () => '') });
      const { end, feed } = await sync(s, 'someone');
      expect(end.value).toEqual({ end: 'done' });
      expect(feed.profiles).toEqual([{ username: 'someone' }]);
    },
  );

  it.each([
    ['as text', '2020-01-01', 17 * 12],
    ['before Lichess began', -1, 17 * 12],
    ['so far ahead that it is no date at all', 1e300, 1],
  ])(
    'takes an account to be as old as Lichess at most, and no younger than this month, when it says it was opened %s',
    async (_, createdAt, months) => {
      const s = site({ answer: written({ ...SOMEONE, createdAt }, () => '') });
      const { end, feed } = await sync(s, 'someone');
      expect(end.value).toEqual({ end: 'done' });
      expect(feed.plans[0]).toHaveLength(months);
      expect(feed.plans[0][0]).toBe('2026/12');
    },
  );
});

describe('which months are asked for', () => {
  it('asks the next visit only for the month in progress, from its first millisecond on', async () => {
    const s = site();
    const one = await sync(s);
    const again = await sync(s, ME, { store: one.store, have: await one.store.months(KEY) });
    expect(again.end.value).toEqual({ end: 'done' });
    expect(exports(s).map((r) => bounds(r.url))).toEqual([{}, { since: first(2026, 11) - 1 }]);
    expect(again.feed.order).toEqual(['2026/12']);
  });

  it('asks for each run of months it lacks in one request, newest run first, from a millisecond before the run to the first millisecond after it', async () => {
    // December, October and September, and July and every month before it, are missing. November
    // and August are kept.
    const s = site();
    const one = await sync(s);
    const have = new Map(await one.store.months(KEY));
    for (const ym of ['2026/12', '2026/10', '2026/09', '2026/07']) have.delete(ym);
    for (const ym of ['2026/06', '2026/05', '2026/04', '2026/03', '2026/02', '2026/01']) have.delete(ym);
    const before = exports(s).length;
    const again = await sync(s, ME, { have });
    expect(
      exports(s)
        .slice(before)
        .map((r) => bounds(r.url)),
    ).toEqual([
      { since: first(2026, 11) - 1 },
      { since: first(2026, 8) - 1, until: first(2026, 10) },
      // The account's first month needs no `since`.
      { until: first(2026, 7) },
    ]);
    expect(again.feed.order).toEqual([
      '2026/12',
      '2026/10',
      '2026/09',
      '2026/07',
      '2026/06',
      '2026/05',
      '2026/04',
      '2026/03',
      '2026/02',
      '2026/01',
    ]);
    // Each month as it was the first time: nothing from a month either side came into a run.
    for (const ym of again.feed.order)
      expect(ids(again.feed.months.get(ym))).toEqual(ids(one.feed.months.get(ym)));
  });

  it('gives the same months whichever way Lichess counts the bounds of `since` and `until`', async () => {
    for (const reading of [{}, OTHER_READING]) {
      const s = site({ reading });
      const one = await sync(s);
      const have = new Map(await one.store.months(KEY));
      for (const ym of ['2026/12', '2026/10', '2026/09', '2026/04']) have.delete(ym);
      const again = await sync(s, ME, { have });
      expect(again.feed.order).toEqual(['2026/12', '2026/10', '2026/09', '2026/04']);
      for (const ym of again.feed.order)
        expect(again.feed.months.get(ym)!.g.length).toBe(one.feed.months.get(ym)!.g.length);
    }
  });

  it('keeps a game begun in the first or the last millisecond of a month, and leaves out one from a month either side', async () => {
    // October is asked for. Lichess may count its bounds in or out: both ways send all of October.
    for (const inclusive of [true, false]) {
      const games = [
        game('dec00001', on(11, 5)),
        game('nov00000', first(2026, 10)),
        game('oct99999', first(2026, 10) - 1),
        game('oct00000', first(2026, 9)),
        game('sep99999', first(2026, 9) - 1),
      ];
      const s = site({
        answer: written(SOMEONE, (_, url) => {
          const since = Number(url.searchParams.get('since') ?? -Infinity);
          const until = Number(url.searchParams.get('until') ?? Infinity);
          return ndjson(
            games.filter((g) =>
              inclusive
                ? g.createdAt >= since && g.createdAt <= until
                : g.createdAt > since && g.createdAt < until,
            ),
          );
        }),
      });
      const have = new Map<string, MonthEntry>([
        ['2026/11', { g: [], v: 0, x: 0, done: true, at: 0 }],
        ['2026/09', { g: [], v: 0, x: 0, done: true, at: 0 }],
      ]);
      const { feed } = await sync(s, 'someone', { have });
      expect(exports(s, 'someone').map((r) => bounds(r.url))).toEqual([
        { since: first(2026, 11) - 1 },
        { since: first(2026, 9) - 1, until: first(2026, 10) },
      ]);
      expect(feed.order).toEqual(['2026/12', '2026/10']);
      expect(ids(feed.months.get('2026/10'))).toEqual(['oct00000', 'oct99999']);
    }
  });

  it('leaves out every game from outside the months it asked for, even from a site that sends them all', async () => {
    const all = ndjson([
      game('dec00001', on(11, 5)),
      game('nov00001', on(10, 20)),
      game('oct00001', on(9, 10)),
      game('sep00001', on(8, 20)),
    ]);
    const s = site({ answer: written(SOMEONE, () => all) });
    const have = new Map<string, MonthEntry>([['2026/11', { g: [], v: 0, x: 0, done: true, at: 0 }]]);
    const { feed } = await sync(s, 'someone', { have });
    expect(exports(s, 'someone').map((r) => bounds(r.url))).toEqual([
      { since: first(2026, 11) - 1 },
      { until: first(2026, 10) },
    ]);
    expect(feed.order).toEqual(['2026/12', '2026/10', '2026/09']);
    expect(['2026/12', '2026/10', '2026/09'].map((ym) => ids(feed.months.get(ym)))).toEqual([
      ['dec00001'],
      ['oct00001'],
      ['sep00001'],
    ]);
  });

  it('never sends a `since` or an `until` before the earliest time Lichess takes, 70 ms into 2013, and still gets every game of an account opened before then', async () => {
    // January 2013 and June 2012 are missing from an account opened in May 2011. Asked for as the
    // other runs are, both would go below the minimum, and this Lichess refuses that, as it may.
    const games = [
      game('dec26001', on(11, 5)),
      game('feb13001', Date.UTC(2013, 1, 10)),
      // Begun 10 ms into 2013: before the earliest `since` Lichess takes, and in January all the same.
      game('jan13001', Date.UTC(2013, 0, 1) + 10),
      game('dec12001', Date.UTC(2012, 11, 20)),
      game('jun12001', Date.UTC(2012, 5, 20)),
      game('may11001', Date.UTC(2011, 4, 20)),
    ];
    const s = site({ answer: written(OPENED_2011, (_, url) => strictly(games, url)) });
    const { end, feed } = await sync(s, 'someone', { have: allBut(['2013/01', '2012/06']) });
    expect(end.value).toEqual({ end: 'done' });
    const asked = exports(s, 'someone').map((r) => bounds(r.url));
    for (const b of asked) for (const t of Object.values(b)) expect(t).toBeGreaterThanOrEqual(EARLIEST);
    expect(asked).toEqual([
      { since: first(2026, 11) - 1 },
      // No `since` before 2013, which brings older games too: they are left out.
      { until: first(2013, 1) },
      // The earliest `until`, which brings games from the first 70 ms of 2013 too: they are left out.
      { until: EARLIEST },
    ]);
    expect(feed.order).toEqual(['2026/12', '2013/01', '2012/06']);
    expect(['2026/12', '2013/01', '2012/06'].map((ym) => ids(feed.months.get(ym)))).toEqual([
      ['dec26001'],
      ['jan13001'],
      ['jun12001'],
    ]);
  });

  it('lets an answer go at the first game from before the months it asked for, so that a run with no `since` costs Lichess one game more', async () => {
    const games = [
      game('jan13002', Date.UTC(2013, 0, 20)),
      game('jan13001', Date.UTC(2013, 0, 5)),
      // Forty games from before 2013, a week apart, which January 2013 does not need.
      ...Array.from({ length: 40 }, (_, i) =>
        game(`old${String(i).padStart(5, '0')}`, Date.UTC(2012, 11, 20) - i * 7 * 86_400_000),
      ),
    ];
    const s = site({
      piece: 'line',
      every: 40,
      answer: written(OPENED_2011, (_, url) => strictly(games, url)),
    });
    const { end, feed } = await sync(s, 'someone', { have: allBut(['2013/01']) });
    expect(end.value).toEqual({ end: 'done' });
    const [, january] = exports(s, 'someone');
    expect(bounds(january.url)).toEqual({ until: first(2013, 1) });
    // A line every 40 ms after the first 100: January's two games, then the first from 2012, and
    // the answer is let go.
    expect(january.done! - january.at).toBe(100 + 3 * 40);
    expect(ids(feed.months.get('2013/01'))).toEqual(['jan13001', 'jan13002']);
    expect(s.most).toBe(1);
  });

  it('keeps a month with no games as a finished month with nothing in it', async () => {
    const s = site({
      answer: written(SOMEONE, () => ndjson([game('dec00001', on(11, 5)), game('sep00001', on(8, 20))])),
    });
    const { feed } = await sync(s, 'someone');
    expect(feed.order).toEqual(['2026/12', '2026/11', '2026/10', '2026/09']);
    expect(feed.months.get('2026/11')).toMatchObject({ g: [], v: 0, x: 0, done: true });
    expect(feed.months.get('2026/10')).toMatchObject({ g: [], v: 0, x: 0, done: true });
  });
});

describe('another tab loading the same account', () => {
  /** A client on the stand-ins' network whose turns the test gives. */
  const turning = (s: StandIns, turn: NonNullable<Parameters<typeof createClient>[0]['turn']>): Client =>
    createClient({
      fetch: s.fetch,
      sleep: s.sleep,
      policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
      turn,
    });

  it('is looked for in the store once this tab has its turn, so that the months it finished meanwhile are used and only the rest asked for', async () => {
    const s = site();
    const store = memoryStore();
    // A visit in another tab, on a network of its own, kept August and every month before it.
    const before = await sync(site(), ME);
    const older = MONTHS.slice(4);
    const kept = await before.store.months(KEY);
    const details = await before.store.details(KEY, older);
    let turns = 0;
    const client = turning(s, async () => {
      // The first turn is for the profile and the first run of games. While this tab waits for
      // it, the other tab keeps those months.
      if (++turns === 1) for (const ym of older) await store.put(KEY, ym, kept.get(ym)!, details.get(ym)!);
      return plainTurn();
    });
    const { end, feed } = await sync(s, ME, { store, client });
    expect(end.value).toEqual({ end: 'done' });
    expect(exports(s).map((r) => bounds(r.url))).toEqual([{ since: first(2026, 8) - 1 }]);
    expect([...feed.months.keys()].sort()).toEqual([...MONTHS].sort());
    for (const ym of older) expect(feed.months.get(ym)).toEqual(kept.get(ym));
    expect(count(feed.months.values(), 'g')).toBe(300);
  });

  it('finds every month of a run this tab keeps, because they are kept before this tab gives its turn back', async () => {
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
    const client = turning(s, () => {
      log.push('take');
      return Promise.resolve(
        plainTurn(() => {
          log.push('give');
        }),
      );
    });
    await sync(s, ME, { store, client });
    // One turn for the profile and the run.
    expect(log).toEqual(['take', ...MONTHS.map((ym) => `kept ${ym}`), 'give']);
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
        syncLichess(
          ME,
          LICHESS,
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
    // One tab asks for every game. The other asks for the month in progress only, which is never finished.
    expect(
      exports(s)
        .map((r) => bounds(r.url))
        .sort((x, y) => Object.keys(x).length - Object.keys(y).length),
    ).toEqual([{}, { since: first(2026, 11) - 1 }]);
    for (const f of feeds) {
      expect([...f.months.keys()].sort()).toEqual([...MONTHS].sort());
      expect(count(f.months.values(), 'g')).toBe(300);
    }
    expect(s.most).toBe(1);
  });
});

describe('a visit after one that was stopped, or a page that was reloaded', () => {
  it('stops at once in the middle of the stream, keeping the months it had passed and nothing of the one it had only just begun', async () => {
    const s = site({ piece: 'line', every: 40 });
    const stop = new AbortController();
    let stoppedAt = 0;
    // Stopped as September is told whole: the stream has just passed into August. (A second into
    // September, what had come of it was told in part: "a month of many games, while it arrives".)
    const feed = told((ym, _, part) => {
      if (ym !== '2026/09' || part) return;
      stop.abort();
      stoppedAt = s.clock.time;
    });
    const { end, store } = await sync(s, ME, { feed, stop });
    expect(isStop(end.error)).toBe(true);
    expect(end.at).toBe(stoppedAt);
    // The request is let go at the moment of the stop.
    expect(s.requests[1].done).toBe(stoppedAt);
    expect(feed.order).toEqual(['2026/12', '2026/11', '2026/10', '2026/09']);
    expect([...(await store.months(KEY)).keys()].reverse()).toEqual([
      '2026/12',
      '2026/11',
      '2026/10',
      '2026/09',
    ]);
  });

  it('picks up where a stopped visit left off, and never asks for a finished month twice', async () => {
    const s = site({ piece: 'line', every: 40 });
    const stop = new AbortController();
    // Stopped as September is told whole, and finished.
    const feed = told((ym, _, part) => {
      if (ym === '2026/09' && !part) stop.abort();
    });
    const one = await sync(s, ME, { feed, stop });
    const again = await sync(s, ME, { store: one.store, have: await one.store.months(KEY) });
    expect(again.end.value).toEqual({ end: 'done' });
    expect(exports(s).map((r) => bounds(r.url))).toEqual([
      {},
      // The month in progress, which every visit asks for.
      { since: first(2026, 11) - 1 },
      // August, where the stop came, and every month before it.
      { until: first(2026, 8) },
    ]);
    expect(again.feed.order).toEqual(['2026/12', ...MONTHS.slice(4)]);
    const months = await one.store.months(KEY);
    expect(months.size).toBe(12);
    expect(count(months.values(), 'g')).toBe(300);
    expect(count(months.values(), 'v')).toBe(9);
  });

  it('picks up after a reload from what the browser kept on disk, and knows how many months there are before it asks', async () => {
    const idb = new IDBFactory();
    const s = site({ piece: 'line', every: 40 });
    const stop = new AbortController();
    const feed = told(() => {
      if (feed.order.length === 3) stop.abort();
    });
    await sync(s, ME, { store: await openStore({ indexedDB: idb, IDBKeyRange }), feed, stop });
    // The page is reloaded: a new connection to the same database.
    const store = await openStore({ indexedDB: idb, IDBKeyRange });
    expect((await store.account(KEY))?.plan).toEqual(MONTHS);
    const have = await store.months(KEY);
    expect([...have.keys()].reverse()).toEqual(MONTHS.slice(0, 3));
    const again = await sync(s, ME, { store, have });
    expect(again.end.value).toEqual({ end: 'done' });
    expect(
      exports(s)
        .slice(1)
        .map((r) => bounds(r.url)),
    ).toEqual([{ since: first(2026, 11) - 1 }, { until: first(2026, 9) }]);
    expect((await store.months(KEY)).size).toBe(12);
  });
});

describe('a stream that is cut off', () => {
  it('is asked for again a second later from the month it was in, and the months it had finished are kept', async () => {
    // The first answer breaks off half way through its 151st game, which was begun in June.
    const s = site();
    const name = 'synthetic-lichess-stream-cut';
    const { end, feed } = await sync(s, name);
    expect(end.value).toEqual({ end: 'done' });
    const [cut, resumed] = exports(s, name);
    expect(bounds(cut.url)).toEqual({});
    expect(bounds(resumed.url)).toEqual({ until: first(2026, 6) });
    expect(resumed.at - cut.done!).toBe(1000);
    expect(feed.waits).toEqual([{ trouble: 'no-answer', ms: 1000, attempt: 1 }]);
    // Every month once, and no game counted twice.
    expect(feed.order).toEqual(MONTHS);
    expect(count(feed.months.values(), 'g')).toBe(300);
    expect(count(feed.months.values(), 'v')).toBe(9);
    expect(s.most).toBe(1);
  });

  it('is picked up from the same month whether the connection drops between two games or in the middle of one', async () => {
    for (const midLine of [false, true]) {
      const s = site({
        players: [
          troubled('cut', {
            fault: (what, attempt) => (what === 'games' && attempt === 1 ? { cutAfter: 150, midLine } : null),
          }),
        ],
      });
      const { feed } = await sync(s, 'synthetic-lichess-cut');
      expect(exports(s, 'synthetic-lichess-cut').map((r) => bounds(r.url))).toEqual([
        {},
        { until: first(2026, 6) },
      ]);
      expect(count(feed.months.values(), 'g')).toBe(300);
    }
  });

  it('is asked for at most three more times, a second, two and four apart, and then the source gives up with "no answer"', async () => {
    // Every answer breaks off after two of December's four games.
    const s = site({
      players: [troubled('always-cut', { fault: (what) => (what === 'games' ? { cutAfter: 2 } : null) })],
    });
    const name = 'synthetic-lichess-always-cut';
    const { end, feed } = await sync(s, name);
    expect(end.value).toMatchObject({ end: 'trouble', why: 'no-answer' });
    const failed = (end.value as Outcome & { failed: Failed }).failed;
    expect(failed).toBeInstanceOf(Failed);
    expect([failed.trouble, failed.status]).toEqual(['no-answer', 200]);
    expect(failed.message).toContain(exportPath(name));
    expect(exports(s, name)).toHaveLength(4);
    expect(s.waits).toEqual([1000, 2000, 4000]);
    expect(feed.waits).toEqual([
      { trouble: 'no-answer', ms: 1000, attempt: 1 },
      { trouble: 'no-answer', ms: 2000, attempt: 2 },
      { trouble: 'no-answer', ms: 4000, attempt: 3 },
    ]);
    expect(feed.order).toEqual([]);
  });

  it('counts the tries afresh for each run of months', async () => {
    // Every request for games is cut off three times out of four, after two games: each run of
    // months takes all three of the tries more that it is allowed.
    const s = site({
      players: [
        troubled('cut-per-run', {
          fault: (what, attempt) => (what === 'games' && attempt % 4 !== 0 ? { cutAfter: 2 } : null),
        }),
      ],
    });
    const name = 'synthetic-lichess-cut-per-run';
    const one = await sync(s, name);
    expect(one.end.value).toEqual({ end: 'done' });
    const have = new Map(await one.store.months(`lichess:${name}`));
    have.delete('2026/06');
    const again = await sync(s, name, { have });
    expect(again.end.value).toEqual({ end: 'done' });
    expect(again.feed.order).toEqual(['2026/12', '2026/06']);
    expect(s.waits).toEqual([1000, 2000, 4000, 1000, 2000, 4000, 1000, 2000, 4000]);
  });

  it('drops the rest of an answer it has stopped reading, so that no two requests to Lichess are open at once', async () => {
    // A line that is not JSON, with the connection still open behind it: the answer is given up
    // and asked for again. The one given up must not stay open while the next is on its way.
    const dec = game('dec00001', on(11, 5));
    const nov = [game('nov00002', on(10, 20)), game('nov00001', on(10, 3))];
    const older = [game('oct00001', on(9, 10)), game('sep00001', on(8, 20))];
    const s = site({
      piece: 'line',
      every: 40,
      answer: written(SOMEONE, (n) =>
        n === 1 ? ndjson([dec, nov[0], '<html>', nov[1], ...older]) : ndjson([...nov, ...older]),
      ),
    });
    const { end, feed } = await sync(s, 'someone');
    expect(end.value).toEqual({ end: 'done' });
    expect(exports(s, 'someone').map((r) => bounds(r.url))).toEqual([{}, { until: first(2026, 11) }]);
    expect(feed.order).toEqual(['2026/12', '2026/11', '2026/10', '2026/09']);
    expect(ids(feed.months.get('2026/11'))).toEqual(['nov00001', 'nov00002']);
    expect(s.most).toBe(1);
  });
});

describe('a stream whose turn another tab takes', () => {
  it('is asked for again from the month it was in, at this tab’s next turn: nothing waited for, no try counted, nothing said of Lichess, and no pause', async () => {
    const name = 'synthetic-lichess-800-games';
    // The same download with nothing taken away, for what this one must end with.
    const whole = await sync(site({ piece: 'line', every: 40 }), name);
    const s = site({ piece: 'line', every: 40 });
    // The turn is lost whenever the test says, as when the browser held this tab still for longer
    // than its lease and another tab took Lichess, and given back to this tab as soon as it asks.
    let lost = new AbortController();
    const turn: Turn = {
      quiet: () => undefined,
      get lost() {
        return lost.signal;
      },
      wanted: false,
      ensure: () => {
        if (lost.signal.aborted) lost = new AbortController();
        return Promise.resolve();
      },
      give: () => undefined,
    };
    const client = createClient({
      fetch: s.fetch,
      sleep: s.sleep,
      policy: () => LICHESS_POLICY,
      turn: () => Promise.resolve(turn),
    });
    const losses = [3000, 9000, 15_000, 22_000, 30_000];
    for (const t of losses) s.clock.setTimeout(() => lost.abort(), t);
    const store = memoryStore();
    const { end, feed } = await sync(s, name, { store, client });
    expect(end.value).toEqual({ end: 'done' });
    expect(s.waits).toEqual([]);
    expect(feed.waits).toEqual([]);
    expect(await pauseOn(store, 'lichess', s.clock.time)).toBeNull();
    // Each loss lets the stream go, and the rest is asked for at once: every month once, with
    // every game, and no two requests open together.
    const asked = exports(s, name);
    expect(asked.map((r) => r.at - FIXTURE_NOW)).toEqual([100, ...losses]);
    expect(asked.slice(1).every((r) => bounds(r.url).until !== undefined)).toBe(true);
    expect(feed.order).toEqual(whole.feed.order);
    expect([...feed.months]).toEqual(
      [...whole.feed.months].map(([ym, m]) => [ym, { ...m, at: expect.any(Number) as number }]),
    );
    expect(s.most).toBe(1);
  });

  it('waits behind the tab that took Lichess, and then asks for the rest, between two tabs of one browser', async () => {
    const name = 'synthetic-lichess-800-games';
    const whole = await sync(site({ piece: 'line', every: 40 }), name);
    const s = site({ piece: 'line', every: 40 });
    const idb = new IDBFactory();
    const stores = [
      await openStore({ indexedDB: idb, IDBKeyRange }),
      await openStore({ indexedDB: idb, IDBKeyRange }),
    ];
    // The browser holds tab A's timers still from 5.5 s to 30 s: its lease, renewed at 5 s, runs
    // out at 20 s, and tab B, which asks from 6 s, takes Lichess then. (Tab A's stream goes on
    // arriving in the meanwhile, as in no browser: docs/DATA.md, "Where the code falls short".)
    const at = (): number => s.clock.time - FIXTURE_NOW;
    const timed = makeSleep({ setTimeout: s.clock.setTimeout, clearTimeout: s.clock.clearTimeout });
    const still: ClientDeps['sleep'] = (ms, signal) =>
      timed(at() + ms > 5500 ? Math.max(ms, 30_000 - at()) : ms, signal);
    const client = (i: number, sleep: ClientDeps['sleep']): Client =>
      createClient({
        fetch: s.fetch,
        sleep: s.sleep,
        policy: () => LICHESS_POLICY,
        turn: leaseTurn(stores[i], `tab-${i}`, s.clock.now, sleep),
      });
    const feed = told();
    const a = watch(
      syncLichess(
        name,
        LICHESS,
        new Map(),
        { ...s.env(stores[0]), client: client(0, still) },
        new AbortController().signal,
        feed,
      ),
      s.clock,
    );
    let b: Ended<Outcome> | undefined;
    s.clock.setTimeout(() => {
      b = watch(
        syncLichess(
          ME,
          LICHESS,
          new Map(),
          { ...s.env(stores[1]), client: client(1, timed) },
          new AbortController().signal,
          told(),
        ),
        s.clock,
      );
    }, 6000);
    await s.clock.runAll();
    expect([a.value, b?.value]).toEqual([{ end: 'done' }, { end: 'done' }]);
    // Tab A asked again only after it had lost its turn at 30 s, and for the month it was in on.
    const asked = exports(s, name);
    expect(asked[1].at - FIXTURE_NOW).toBeGreaterThan(30_000);
    expect(bounds(asked[1].url).until).toBeDefined();
    // It waited for its turn, and said nothing of Lichess: no wait, no try counted, no pause.
    expect(feed.waits.map((w) => w.trouble)).toEqual(['tab']);
    expect(s.waits).toEqual([]);
    expect(await pauseOn(stores[0], 'lichess', s.clock.time)).toBeNull();
    expect(feed.order).toEqual(whole.feed.order);
    expect(count(feed.months.values(), 'g')).toBe(count(whole.feed.months.values(), 'g'));
  });
});

describe('a month of many games, while it arrives', () => {
  // "Someone" played three games in December, the month of the visit, five in November, 300 in
  // October, one every two hours from the 30th at noon back, and one in September. At Lichess's
  // pace for a visitor who has not signed in, a game a line and 25 lines a second, October takes
  // twelve seconds to arrive.
  const OCTOBER = Array.from({ length: 300 }, (_, i) =>
    game(`oct${String(300 - i).padStart(5, '0')}`, on(9, 30) - i * 2 * 3_600_000),
  );
  const BUSY = [
    ...[5, 3, 1].map((day, i) => game(`dec0000${3 - i}`, on(11, day))),
    ...[25, 20, 15, 10, 5].map((day, i) => game(`nov0000${5 - i}`, on(10, day))),
    ...OCTOBER,
    game('sep00001', on(8, 20)),
  ];
  const paced = (answer: Answerer = written(SOMEONE, (_, url) => strictly(BUSY, url))) =>
    site({ piece: 'line', every: 40, answer });
  /** October's games the report was told of, as each telling had them, and whether it was in part. */
  const october = (tells: [number, boolean][]) =>
    told((ym, m, part) => {
      if (ym === '2026/10') tells.push([m.g.length, part]);
    });
  /** What October is told with, each time, at a game a line and 25 lines a second. */
  const TOLD: [number, boolean][] = [
    [26, true],
    [51, true],
    [76, true],
    [101, true],
    [127, true],
    [159, true],
    [199, true],
    [249, true],
    [300, false],
  ];
  const everyGame = OCTOBER.map((g) => g.id).sort();

  it('is told about once a second with what has come of it, each time kept first, with its details, as a month not finished', async () => {
    const s = paced();
    const disk = memoryStore();
    const log: string[] = [];
    const store: Store = {
      ...disk,
      put: (a, ym, m, d) =>
        disk.put(a, ym, m, d).then(() => {
          const whole = d.map((x) => x.u).join() === m.g.map((g) => g.u).join();
          log.push(
            `kept ${ym} ${m.g.length} ${m.done ? 'finished' : 'open'}${whole ? '' : ' without details'}`,
          );
        }),
    };
    const tells: { at: number; m: MonthEntry; part: boolean }[] = [];
    const feed = told((ym, m, part) => {
      log.push(`told ${ym} ${m.g.length} ${m.done ? 'finished' : 'open'}`);
      if (ym === '2026/10') tells.push({ at: s.clock.time, m, part });
    });
    const { end } = await sync(s, 'someone', { store, feed });
    expect(end.value).toEqual({ end: 'done' });
    // A second after October's first game the report has 26 of its games. Then a second more
    // each time, until a quarter more of them takes longer than a second: the report is not kept
    // waiting, and October is not written out over and over.
    expect(tells.map((t) => [t.m.g.length, t.part])).toEqual(TOLD);
    const [answer] = exports(s, 'someone');
    // The answer began 100 ms after it was asked for, and October's first game is its ninth line.
    expect(tells[0].at - (answer.at + 100 + 9 * 40)).toBe(1000);
    for (let i = 1; i < tells.length; i++) expect(tells[i].at - tells[i - 1].at).toBeGreaterThanOrEqual(1000);
    // Each time with the newest of its games, the ones that had come, in the order they ended.
    for (const { m } of tells)
      expect(ids(m)).toEqual(
        OCTOBER.slice(0, m.g.length)
          .map((g) => g.id)
          .reverse(),
      );
    // Each kept, with its details, before it was told: in part as a month not finished, and whole
    // as a finished month, once the stream had passed into September.
    expect(log.filter((l) => l.includes('2026/10'))).toEqual(
      tells.flatMap(({ m, part }) => {
        const said = `2026/10 ${m.g.length} ${part ? 'open' : 'finished'}`;
        return [`kept ${said}`, `told ${said}`];
      }),
    );
    // The months that take less than a second are told once, whole, as before.
    expect(feed.parts.every((ym) => ym === '2026/10')).toBe(true);
    expect(feed.order).toEqual(['2026/12', '2026/11', '2026/10', '2026/09']);
  });

  it('stopped part-way through, leaves what was told of it kept as a month not finished, which the next visit asks for again, ending with each of its games once', async () => {
    const s = paced();
    const stop = new AbortController();
    // "Cancel", once the report has been told of 101 of October's games.
    const one = await sync(s, 'someone', {
      stop,
      feed: told((_, m, part) => {
        if (part && m.g.length === 101) stop.abort();
      }),
    });
    expect(isStop(one.end.error)).toBe(true);
    const kept = await one.store.months('lichess:someone');
    expect([...kept].map(([ym, m]) => [ym, m.g.length, m.done])).toEqual([
      ['2026/10', 101, false],
      ['2026/11', 5, true],
      ['2026/12', 3, false],
    ]);
    expect((await one.store.details('lichess:someone', ['2026/10'])).get('2026/10')!.map((x) => x.u)).toEqual(
      kept.get('2026/10')!.g.map((g) => g.u),
    );
    // The next visit.
    const store = watchedStore(one.store);
    const tells: [number, boolean][] = [];
    const again = await sync(s, 'someone', { store, have: kept, feed: october(tells) });
    expect(again.end.value).toEqual({ end: 'done' });
    // December, which is still being played, and then October and every month before it.
    expect(
      exports(s, 'someone')
        .slice(1)
        .map((r) => bounds(r.url)),
    ).toEqual([{ since: first(2026, 11) - 1 }, { until: first(2026, 10) }]);
    // November, finished before the stop, is neither asked for nor written again.
    expect(store.puts.filter((k) => k.endsWith('|2026/11'))).toEqual([]);
    // October is told again only once it has a quarter more games than the report had of it.
    expect(tells).toEqual(TOLD.slice(4));
    const after = await one.store.months('lichess:someone');
    expect(after.get('2026/10')!.done).toBe(true);
    expect(ids(after.get('2026/10')).sort()).toEqual(everyGame);
    expect(count(after.values(), 'g')).toBe(BUSY.length);
  });

  it('cut off part-way through, is asked for again from that month, and told again only with a quarter more games than the report had of it', async () => {
    // The first answer breaks off after October's 150th game.
    const s = paced(
      written(SOMEONE, (n, url) =>
        n === 1
          ? { ...reply(200, ndjson(BUSY.slice(0, 8 + 150)), 'application/x-ndjson'), cut: true }
          : strictly(BUSY, url),
      ),
    );
    const tells: [number, boolean][] = [];
    const { end, feed } = await sync(s, 'someone', { feed: october(tells) });
    expect(end.value).toEqual({ end: 'done' });
    expect(exports(s, 'someone').map((r) => bounds(r.url))).toEqual([{}, { until: first(2026, 10) }]);
    // Told as a stream that was not cut would tell it: never with fewer games than before.
    expect(tells).toEqual(TOLD);
    expect(feed.order).toEqual(['2026/12', '2026/11', '2026/10', '2026/09']);
    expect(ids(feed.months.get('2026/10')).sort()).toEqual(everyGame);
  });

  it('let go part-way through for a turn this tab lost, is asked for again from that month at its next turn, and told again only with a quarter more games', async () => {
    const s = paced();
    let lost = new AbortController();
    const turn: Turn = {
      quiet: () => undefined,
      get lost() {
        return lost.signal;
      },
      wanted: false,
      ensure: () => {
        if (lost.signal.aborted) lost = new AbortController();
        return Promise.resolve();
      },
      give: () => undefined,
    };
    const client = createClient({
      fetch: s.fetch,
      sleep: s.sleep,
      policy: () => LICHESS_POLICY,
      turn: () => Promise.resolve(turn),
    });
    // Lost five seconds in, once the report has been told of 101 of October's games.
    s.clock.setTimeout(() => lost.abort(), 5000);
    const tells: [number, boolean][] = [];
    const { end, feed } = await sync(s, 'someone', { client, feed: october(tells) });
    expect(end.value).toEqual({ end: 'done' });
    expect(exports(s, 'someone').map((r) => [r.at - FIXTURE_NOW, bounds(r.url)])).toEqual([
      [100, {}],
      [5000, { until: first(2026, 10) }],
    ]);
    expect(s.waits).toEqual([]);
    expect(tells).toEqual(TOLD);
    expect(ids(feed.months.get('2026/10')).sort()).toEqual(everyGame);
    expect(s.most).toBe(1);
  });

  it('never keeps what has come of it over the month another tab finished meanwhile, and does not ask for that month again', async () => {
    const key = 'lichess:someone';
    // October whole and finished, as another tab of the browser keeps it.
    const elsewhere = await sync(paced(), 'someone');
    const finished = (await elsewhere.store.months(key)).get('2026/10')!;
    const details = (await elsewhere.store.details(key, ['2026/10'])).get('2026/10')!;
    expect(finished).toMatchObject({ done: true });
    expect(finished.g).toHaveLength(300);
    // This tab reads October at Lichess's pace, with a turn the test can take away.
    const s = paced();
    let lost = new AbortController();
    const turn: Turn = {
      quiet: () => undefined,
      get lost() {
        return lost.signal;
      },
      wanted: false,
      ensure: () => {
        if (lost.signal.aborted) lost = new AbortController();
        return Promise.resolve();
      },
      give: () => undefined,
    };
    const client = createClient({
      fetch: s.fetch,
      sleep: s.sleep,
      policy: () => LICHESS_POLICY,
      turn: () => Promise.resolve(turn),
    });
    const store = memoryStore();
    const tells: [number, boolean][] = [];
    let held = false;
    const feed = told((ym, m, part) => {
      if (ym !== '2026/10') return;
      tells.push([m.g.length, part]);
      // Once the report has 101 of October's games, the browser holds this tab still for longer than
      // its lease: the other tab takes Lichess and keeps October finished. This tab, woken, reads what
      // arrived meanwhile, and its renewal finds the turn lost only a second later.
      if (part && m.g.length === 101 && !held) {
        held = true;
        s.clock.setTimeout(() => {
          void store.put(key, '2026/10', finished, details);
          s.clock.setTimeout(() => lost.abort(), 1100);
        }, 0);
      }
    });
    const { end } = await sync(s, 'someone', { client, store, feed });
    expect(end.value).toEqual({ end: 'done' });
    // The month the other tab finished is kept as it kept it, with its details.
    expect((await store.months(key)).get('2026/10')).toEqual(finished);
    expect((await store.details(key, ['2026/10'])).get('2026/10')).toEqual(details);
    // At its next turn this tab finds October finished, tells the report of it whole, and asks only
    // for September.
    expect(tells.at(-1)).toEqual([300, false]);
    expect(exports(s, 'someone').map((r) => bounds(r.url))).toEqual([{}, { until: first(2026, 9) }]);
  });
});

describe('a game still being played', () => {
  it('keeps the month it was begun in open, even once the month is over, until the game has ended', async () => {
    // Two December games are still going on the stand-in's clock. The visitor's is in February 2027.
    const name = 'synthetic-lichess-two-playing';
    const s = site({ now: Date.UTC(2027, 1, 10, 12) });
    const start = s.mock.now;
    const one = await sync(s, name);
    expect(one.feed.plans[0]).toHaveLength(14);
    // The games still going are not counted, and December stays open.
    expect(one.feed.months.get('2026/12')).toMatchObject({ v: 0, x: 0, done: false });
    expect(one.feed.months.get('2026/12')!.g).toHaveLength(2);
    expect(one.feed.months.get('2027/01')).toMatchObject({ g: [], done: true });
    expect(one.feed.months.get('2027/02')).toMatchObject({ g: [], done: false });
    expect(one.feed.months.get('2026/11')!.done).toBe(true);

    // The newer of the two ends: December is asked for again, on its own, and is still open.
    s.mock.now = start + PLAYING_ENDS_EVERY;
    const before = exports(s, name).length;
    const two = await sync(s, name, { store: one.store, have: await one.store.months(`lichess:${name}`) });
    expect(
      exports(s, name)
        .slice(before)
        .map((r) => bounds(r.url)),
    ).toEqual([
      { since: Date.UTC(2027, 1, 1) - 1 },
      { since: first(2026, 11) - 1, until: Date.UTC(2027, 0, 1) },
    ]);
    expect(two.feed.months.get('2026/12')!.g).toHaveLength(3);
    expect(two.feed.months.get('2026/12')!.done).toBe(false);

    // The older ends: December has all four of its games, and is finished.
    s.mock.now = start + 2 * PLAYING_ENDS_EVERY;
    const three = await sync(s, name, { store: one.store, have: await one.store.months(`lichess:${name}`) });
    expect(three.feed.months.get('2026/12')!.g).toHaveLength(4);
    expect(three.feed.months.get('2026/12')!.done).toBe(true);

    // And it is never asked for again.
    const after = exports(s, name).length;
    await sync(s, name, { store: one.store, have: await one.store.months(`lichess:${name}`) });
    expect(
      exports(s, name)
        .slice(after)
        .map((r) => bounds(r.url)),
    ).toEqual([{ since: Date.UTC(2027, 1, 1) - 1 }]);
  });

  it('keeps an old month open for a game begun in it that has not started yet, or is still going', async () => {
    for (const status of ['created', 'started'] as const) {
      const s = site({
        answer: written(SOMEONE, () =>
          ndjson([
            game('dec00001', on(11, 5)),
            game('nov00001', on(10, 20)),
            game('oct00002', on(9, 25), { status, winner: undefined, lastMoveAt: on(11, 13) }),
            game('oct00001', on(9, 10)),
            game('sep00001', on(8, 20)),
          ]),
        ),
      });
      const { feed } = await sync(s, 'someone');
      expect(['2026/12', '2026/11', '2026/10', '2026/09'].map((ym) => feed.months.get(ym)!.done)).toEqual([
        false,
        true,
        false,
        true,
      ]);
      expect(ids(feed.months.get('2026/10'))).toEqual(['oct00001']);
    }
  });
});

describe('what is counted', () => {
  it('counts variants and games it cannot read in the month they were begun in, and leaves out games that are not the player’s or never ended', async () => {
    const nov = (id: string, day: number, over: Partial<LichessGame> = {}): LichessGame =>
      game(id, on(10, day), over);
    const s = site({
      answer: written(SOMEONE, () =>
        ndjson([
          nov('nov00009', 29),
          nov('nov00008', 28, { variant: 'chess960', perf: 'chess960' }),
          nov('nov00007', 27, { variant: 'kingOfTheHill', perf: 'kingOfTheHill' }),
          // No players: unreadable.
          nov('nov00006', 26, { players: undefined }),
          // An id that cannot be an address: unreadable.
          nov('nov/0005', 25),
          // Two other people's game, a game against the computer, and an aborted game: none of them counted.
          nov('nov00004', 24, {
            players: {
              white: { user: { name: 'A', id: 'a' }, rating: 1500 },
              black: { user: { name: 'B', id: 'b' }, rating: 1500 },
            },
          }),
          nov('nov00003', 23, {
            players: {
              white: { user: { name: 'Someone', id: 'someone' }, rating: 1500 },
              black: { aiLevel: 3 },
            },
          }),
          nov('nov00002', 22, { status: 'aborted', winner: undefined }),
          nov('nov00001', 21),
        ]),
      ),
    });
    const { feed } = await sync(s, 'someone');
    expect(feed.months.get('2026/11')).toMatchObject({ v: 2, x: 2, done: true });
    expect(ids(feed.months.get('2026/11'))).toEqual(['nov00001', 'nov00009']);
  });

  it('counts a game that comes twice in one answer once', async () => {
    const twice = game('nov00001', on(10, 20));
    const s = site({ answer: written(SOMEONE, () => ndjson([twice, twice, game('oct00001', on(9, 10))])) });
    const { feed } = await sync(s, 'someone');
    expect(ids(feed.months.get('2026/11'))).toEqual(['nov00001']);
  });

  it('keeps the details of each game beside it, with the opponent’s name, whatever the bytes of the answer and wherever they are cut', async () => {
    // Lines ended with CR LF, an empty line, a name in letters of two, three and four bytes, and a
    // last line with no end. Read whole, a byte at a time, in pieces of three and of seven, a line
    // at a time, and with no stream at all.
    const name = 'Jürgen Ŝtastný ♞ 🦉';
    const body =
      ndjson(
        [
          game('dec00001', on(11, 5), {
            players: {
              white: { user: { name: 'Someone', id: 'someone' }, rating: 1500, ratingDiff: 6 },
              black: { user: { name, id: 'jurgen' }, rating: 1490, ratingDiff: -6 },
            },
          }),
          '',
          game('nov00002', on(10, 20)),
        ],
        '\r\n',
      ) + JSON.stringify(game('nov00001', on(10, 3)));
    const ways: StandInOptions[] = [
      {},
      { piece: 1 },
      { piece: 3 },
      { piece: 7 },
      { piece: 'line' },
      { noStream: true },
    ];
    for (const way of ways) {
      const s = site({ ...way, answer: written(SOMEONE, () => body) });
      const { end, feed, store } = await sync(s, 'someone');
      expect(end.value).toEqual({ end: 'done' });
      expect(ids(feed.months.get('2026/12'))).toEqual(['dec00001']);
      expect(ids(feed.months.get('2026/11'))).toEqual(['nov00001', 'nov00002']);
      const details = await store.details('lichess:someone', ['2026/12']);
      expect(details.get('2026/12')!.map((d) => d.o)).toEqual([name]);
    }
  });

  it('reads an answer that has no stream, as an older browser gives it, and asks again for all of one that was cut off', async () => {
    const s = site({ noStream: true });
    const name = 'synthetic-lichess-stream-cut';
    const { end, feed } = await sync(s, name);
    expect(end.value).toEqual({ end: 'done' });
    // Nothing of the first answer could be read, so the second asks for everything again.
    expect(exports(s, name).map((r) => bounds(r.url))).toEqual([{}, {}]);
    expect(feed.order).toEqual(MONTHS);
    expect(count(feed.months.values(), 'g')).toBe(300);
  });
});

describe('when Lichess says no', () => {
  it('waits the full minute Lichess asks for after a 429, once, and then ends with "slow down"', async () => {
    const s = site();
    const name = 'synthetic-lichess-rate-limited';
    const { end, feed, store } = await sync(s, name);
    expect(end.value).toMatchObject({ end: 'trouble', why: 'slow-down' });
    const failed = (end.value as Outcome & { failed: Failed }).failed;
    expect([failed.trouble, failed.status]).toEqual(['slow-down', 429]);
    expect(s.waits).toEqual([60_000]);
    expect(feed.waits).toEqual([{ trouble: 'slow-down', ms: 60_000, attempt: 1 }]);
    const [a, b] = exports(s, name);
    expect(b.at - a.done!).toBe(60_000);
    expect(s.requests).toHaveLength(3);
    expect(end.at).toBe(b.done);
    // The months were known, and none was kept.
    expect(feed.plans).toEqual([MONTHS]);
    expect((await store.months(`lichess:${name}`)).size).toBe(0);
  });

  it('goes on after a minute when Lichess has said to slow down only once', async () => {
    const s = site();
    const name = 'synthetic-lichess-limited-once';
    const { end, feed } = await sync(s, name);
    expect(end.value).toEqual({ end: 'done' });
    const [a, b] = exports(s, name);
    expect([a.status, b.status]).toEqual([429, 200]);
    expect(b.at - a.done!).toBe(60_000);
    expect(count(feed.months.values(), 'g')).toBe(300);
  });

  it('waits a minute when the profile answers 429, and ends with "slow down" when it does again', async () => {
    const s = site({ players: [troubled('busy', { fault: (what) => (what === 'user' ? 429 : null) })] });
    const { end, feed } = await sync(s, 'synthetic-lichess-busy');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'slow-down' });
    expect(s.requests.map((r) => r.url)).toEqual([
      profileUrl('synthetic-lichess-busy'),
      profileUrl('synthetic-lichess-busy'),
    ]);
    expect(s.waits).toEqual([60_000]);
    expect(feed.profiles).toEqual([]);
    expect(feed.plans).toEqual([]);
  });

  it('ends at once, with nothing kept, when Lichess refuses the games (403)', async () => {
    const s = site({ players: [troubled('refused', { fault: (what) => (what === 'games' ? 403 : null) })] });
    const { end, feed } = await sync(s, 'synthetic-lichess-refused');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'refused' });
    expect((end.value as Outcome & { failed: Failed }).failed.status).toBe(403);
    expect(s.requests).toHaveLength(2);
    expect(s.waits).toEqual([]);
    expect(feed.order).toEqual([]);
  });

  it('asks three more times, a second, two and four apart, when Lichess answers with an error, and then ends with "server"', async () => {
    const s = site({ players: [troubled('down', { fault: (what) => (what === 'games' ? 503 : null) })] });
    const { end } = await sync(s, 'synthetic-lichess-down');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'server' });
    expect((end.value as Outcome & { failed: Failed }).failed.status).toBe(503);
    expect(exports(s, 'synthetic-lichess-down')).toHaveLength(4);
    expect(s.waits).toEqual([1000, 2000, 4000]);
  });

  it('ends with "no answer" when the profile never comes, after the same waits', async () => {
    const s = site({
      players: [troubled('silent', { fault: (what) => (what === 'user' ? 'network' : null) })],
    });
    const { end } = await sync(s, 'synthetic-lichess-silent');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'no-answer' });
    expect(s.requests).toHaveLength(4);
    expect(s.waits).toEqual([1000, 2000, 4000]);
  });
});

describe('a sign-in Lichess no longer takes', () => {
  /** Give a token back, as the site does when a download ends (in another tab, say): Lichess takes it no more. */
  const revoke = (mock: MockLichess, token: string): void => {
    mock({ method: 'DELETE', url: `${LICHESS}/api/token`, headers: { Authorization: `Bearer ${token}` } });
  };
  /** Each request: where it went, with which token, and how it was answered. */
  const seen = (s: StandIns): [string, string | null, number | undefined][] =>
    s.requests.map((r) => [r.url.split('?')[0], r.headers.Authorization ?? null, r.status]);

  it('is forgotten at its first 401, said once, and the request is made again at once without it', async () => {
    const s = site();
    const token = tokenFor(s.mock, ME);
    revoke(s.mock, token);
    const { end, feed } = await sync(s, ME, { signedIn: { token, name: ME } });
    expect(end.value).toEqual({ end: 'done' });
    expect(seen(s)).toEqual([
      [profileUrl(ME), `Bearer ${token}`, 401],
      [profileUrl(ME), null, 200],
      [exportPath(ME), null, 200],
    ]);
    // At once: no wait between the 401 and the request without the token.
    expect(s.requests[1].at).toBe(s.requests[0].done);
    expect(s.waits).toEqual([]);
    expect(feed.log.filter((l) => l === 'signed out')).toHaveLength(1);
    // Without a token, Lichess sends anyone's games at 25 a second.
    expect(s.requests[2].pace).toBe(25);
    expect(count(feed.months.values(), 'g')).toBe(300);
  });

  it('is forgotten when it stops working part-way, and the games are asked for again at once without it', async () => {
    const mock = createMockLichess(LICHESS, [PLAIN]);
    const token = tokenFor(mock, ME);
    // The token works for the profile, and is given back before the games are asked for.
    const s = site({
      answer: (req) => {
        const a = mock(req);
        if (req.url === profileUrl(ME)) revoke(mock, token);
        return a;
      },
    });
    const { end, feed } = await sync(s, ME, { signedIn: { token, name: ME } });
    expect(end.value).toEqual({ end: 'done' });
    expect(seen(s)).toEqual([
      [profileUrl(ME), `Bearer ${token}`, 200],
      [exportPath(ME), `Bearer ${token}`, 401],
      [exportPath(ME), null, 200],
    ]);
    expect(s.requests[2].at).toBe(s.requests[1].done);
    expect(feed.log.filter((l) => l === 'signed out')).toHaveLength(1);
    expect(feed.order).toEqual(MONTHS);
    expect(count(feed.months.values(), 'g')).toBe(300);
  });

  it('is not what a 401 to a request without a token means: that ends the download at once, as an error, and nothing is said of a sign-in', async () => {
    const s = site({ answer: () => reply(401, JSON.stringify({ error: 'No such token' })) });
    const { end, feed } = await sync(s, 'someone');
    expect(end.value).toMatchObject({ end: 'trouble', why: 'error' });
    expect((end.value as Outcome & { failed: Failed }).failed.status).toBe(401);
    expect(s.requests).toHaveLength(1);
    expect(feed.log).not.toContain('signed out');
  });
});

describe('when there is nothing to load', () => {
  it('ends as missing for a name Lichess does not know, after one request', async () => {
    const s = site();
    const { end, feed, store } = await sync(s, 'nobody-at-all');
    expect(end.value).toEqual({ end: 'missing' });
    expect(s.requests.map((r) => r.url)).toEqual([profileUrl('nobody-at-all')]);
    expect(feed.log).toEqual(['waiting over']);
    expect(await store.account('lichess:nobody-at-all')).toBeUndefined();
  });

  it('ends as closed for a closed account, after one request, and keeps nothing for it', async () => {
    const s = site();
    const name = 'synthetic-lichess-closed';
    const { end, feed, store } = await sync(s, name);
    expect(end.value).toEqual({ end: 'closed' });
    expect(s.requests).toHaveLength(1);
    expect(feed.profiles).toEqual([]);
    expect(feed.plans).toEqual([]);
    expect(await store.account(`lichess:${name}`)).toBeUndefined();
  });

  it('ends as missing when the profile is not an object, and when the games are not found', async () => {
    for (const body of ['null', '"someone"', '42']) {
      const s = site({ answer: () => reply(200, body) });
      expect((await sync(s, 'someone')).end.value).toEqual({ end: 'missing' });
      expect(s.requests).toHaveLength(1);
    }
    const s = site({ answer: written(SOMEONE, () => reply(404, '{"error":"Not found"}')) });
    expect((await sync(s, 'someone')).end.value).toEqual({ end: 'missing' });
  });
});

describe('stopping', () => {
  it('rejects with an AbortError at once while the profile is on its way, and asks for nothing more', async () => {
    const s = site();
    const stop = new AbortController();
    s.clock.setTimeout(() => stop.abort(), 50);
    const { end } = await sync(s, ME, { stop });
    expect(isStop(end.error)).toBe(true);
    expect(end.at).toBe(FIXTURE_NOW + 50);
    expect(s.requests).toHaveLength(1);
  });

  it('rejects with an AbortError at once while it waits out a 429', async () => {
    const s = site();
    const stop = new AbortController();
    s.clock.setTimeout(() => stop.abort(), 30_000);
    const { end } = await sync(s, 'synthetic-lichess-rate-limited', { stop });
    expect(isStop(end.error)).toBe(true);
    expect(end.at).toBe(FIXTURE_NOW + 30_000);
    expect(s.requests).toHaveLength(2);
  });

  it('rejects with an AbortError at once while it waits to ask again for a stream that was cut off', async () => {
    const s = site();
    const stop = new AbortController();
    s.clock.setTimeout(() => stop.abort(), 700);
    const { end, feed } = await sync(s, 'synthetic-lichess-stream-cut', { stop });
    expect(isStop(end.error)).toBe(true);
    expect(end.at).toBe(FIXTURE_NOW + 700);
    expect(s.requests).toHaveLength(2);
    expect(feed.order).toEqual(MONTHS.slice(0, 6));
  });

  it.each([
    ['with the games of the months before it already in the browser', ME, undefined],
    [
      'with no games in the two months before it',
      SOMEONE.id,
      written(SOMEONE, () => ndjson([game('december', on(11, 5)), game('september', on(8, 20))])),
    ],
  ])(
    'keeps and tells no month once it is stopped, not even from games that have already arrived: stopped while December is kept, %s',
    async (_, name, answer) => {
      const s = site({ answer });
      const disk = memoryStore();
      const stop = new AbortController();
      const after: string[] = [];
      // A disk that takes 5 ms to keep a month. The visitor presses "Cancel" while the first is kept.
      const store: Store = {
        ...disk,
        put: (a, ym, m, d) => {
          if (stop.signal.aborted) after.push(`kept ${ym}`);
          else stop.abort();
          return new Promise((res) => s.clock.setTimeout(() => res(disk.put(a, ym, m, d)), 5));
        },
      };
      const feed = told((ym) => {
        if (stop.signal.aborted) after.push(`told ${ym}`);
      });
      const { end } = await sync(s, name, { store, stop, feed });
      expect(isStop(end.error)).toBe(true);
      // December, which was being kept, may still be told. Nothing after it.
      expect(after.filter((x) => x !== 'told 2026/12')).toEqual([]);
      expect([...(await disk.months(`lichess:${name}`)).keys()]).toEqual(['2026/12']);
    },
  );
});

describe('a browser that cannot keep things', () => {
  it('still tells the report every month, and finishes', async () => {
    const s = site();
    const store = watchedStore(undefined, { put: true, putAccount: true });
    const { end, feed } = await sync(s, ME, { store });
    expect(end.value).toEqual({ end: 'done' });
    expect(feed.order).toEqual(MONTHS);
    expect(store.puts).toEqual([KEY, ...MONTHS.map((ym) => `${KEY}|${ym}`)]);
  });
});
