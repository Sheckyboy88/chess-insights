// The loader worker's host: what it says to each message from the page, and what it asks of the
// sites. The stand-ins for chess.com and Lichess answer on a clock the test moves, so a test can
// stop a lookup part-way, let time pass, or reload the page, and see what is asked again and what
// is said.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { describe, expect, it } from 'vitest';
import { filePool } from '../../../src/core/stats.ts';
import type { ArchiveGame, GameRecord } from '../../../src/core/types.ts';
import type { Account } from '../../../src/data/accounts.ts';
import { PAUSE_MS, pauseOn } from '../../../src/data/breaker.ts';
import { readRows, type EngineGame, type FromWorker } from '../../../src/data/protocol.ts';
import {
  DB_NAME,
  DB_VERSION,
  lazyStore,
  memoryStore,
  openStore,
  type Store,
} from '../../../src/data/store.ts';
import { lichessPlayers, mockPlayers } from '../../../src/fixtures/dev-server.ts';
import type { MockPlayer } from '../../../src/fixtures/mock-api.ts';
import { pkceChallenge, type LichessPlayer, type LichessReply } from '../../../src/fixtures/mock-lichess.ts';
import { careerOf, FIXTURES } from '../../../src/fixtures/standard.ts';
import { PARTIAL_HEADLINE } from '../../../src/ui/report-html.ts';
import { FRESH_MS, REDRAW_MS, STRIP_MS } from '../../../src/worker/host.ts';
import {
  ALL,
  API,
  cardTitles,
  headline,
  keptStore,
  LICHESS,
  like300,
  NOW,
  onChessCom,
  onLichess,
  open,
  paths,
  plain,
  reports,
  strips,
  warning,
  world,
  type Hosted,
  type World,
} from '../../support/worker-host.ts';

const P300 = 'synthetic-player-300-games';
const C300 = onChessCom(P300);
const KEY = `chess.com:${P300}`;
const L800 = onLichess('synthetic-lichess-800-games');
const LKEY = 'lichess:synthetic-lichess-800-games';
/** The 300-game fixture's months, newest first. At NOW, December is still being played. */
const MONTHS = Array.from({ length: 12 }, (_, i) => `2026/${String(12 - i).padStart(2, '0')}`);

/** What chess.com is asked for a player: the profile, the list of months, then these months. */
const askedFor = (player: string, yms: readonly string[]): string[] => [
  `/player/${player}`,
  `/player/${player}/games/archives`,
  ...yms.map((ym) => `/player/${player}/games/${ym}`),
];

/** How many games the store keeps for an account: in every month, or in these. */
async function gamesIn(store: Store, key: string, yms?: readonly string[]): Promise<number> {
  let n = 0;
  for (const [ym, m] of await store.months(key)) if (!yms || yms.includes(ym)) n += m.g.length;
  return n;
}

/** A token for a Lichess account, got from the stand-in as the site gets one. Nothing here is a real secret. */
function tokenOf(w: World, user: string): string {
  const verifier = 'a-verifier-of-forty-three-characters-or-more-0123';
  const redirect = 'http://localhost:8000/';
  const q = new URLSearchParams({
    response_type: 'code',
    client_id: 'chess-insights',
    redirect_uri: redirect,
    code_challenge_method: 'S256',
    code_challenge: pkceChallenge(verifier),
    username: user,
  });
  const consent = w.lichess({ method: 'GET', url: `${LICHESS}/oauth?${q.toString()}` }) as LichessReply;
  const code = new URL(consent.headers.location).searchParams.get('code')!;
  const answer = w.lichess({
    method: 'POST',
    url: `${LICHESS}/api/token`,
    headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      grant_type: 'authorization_code',
      code,
      code_verifier: verifier,
      redirect_uri: redirect,
      client_id: 'chess-insights',
    }).toString(),
  }) as LichessReply;
  return (JSON.parse(answer.body) as { access_token: string }).access_token;
}

/** Open a career and let everything that follows happen. */
async function lookUp(w: World, h: Hosted, id: number, career: Account[], more = {}): Promise<void> {
  h.send(open(id, career, w.clock.time, more));
  await w.clock.runAll();
}

const idOf = (m: Hosted['posted'][number]['m']): number | undefined => ('id' in m ? m.id : undefined);

/** A game of a chess.com archive, written by hand: the player won with White in four plies. */
const archiveGame = (n: number, ym: string, over: Partial<ArchiveGame> = {}): ArchiveGame => ({
  url: `https://www.chess.com/game/live/${n}`,
  pgn: `[UTCDate "${ym.replace('/', '.')}.05"]\n[UTCTime "10:00:00"]\n\n1. e4 e5 2. Nf3 Nc6 1-0`,
  tcn: 'mC0Kgv5Q',
  end_time: Date.UTC(+ym.slice(0, 4), +ym.slice(5) - 1, 5, 10, 10) / 1000 + n,
  time_class: 'blitz',
  time_control: '300',
  rated: true,
  rules: 'chess',
  white: { username: 'Variants-Only', rating: 1200, result: 'win' },
  black: { username: `opponent-${n}`, rating: 1190, result: 'resigned' },
  ...over,
});

describe('a lookup', () => {
  it('is answered with the line above the report and the report, every message carrying its id', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 7, [C300]);
    expect(h.posted.every(({ m }) => idOf(m) === 7)).toBe(true);
    expect(h.posted[0].m.type).toBe('strip');
    expect(h.posted.slice(-2).map((p) => p.m.type)).toEqual(['report', 'strip']);
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 300 });
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'done',
      title: 'All 12 months are in',
      line: '300 games from 2026.',
      note: '',
      done: 12,
      total: 12,
      say: 'Report ready: 300 games.',
    });
  });

  it('names an account by the name that was typed when its profile gives none', async () => {
    // The profile has no username, so the line above the report names the account as the visitor
    // typed it, while its games load and once they are in, and so does the report's heading.
    const nameless: MockPlayer = {
      user: 'no-name-given',
      username: 'No-Name-Given',
      naming: 'fixture',
      written: {
        profile: { joined: 1_600_000_000 },
        months: new Map([
          [
            '2026/11',
            [
              archiveGame(1, '2026/11', {
                white: { username: 'No-Name-Given', rating: 1200, result: 'win' },
              }),
            ],
          ],
        ]),
      },
    };
    const w = world({ chessCom: [nameless] });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('no-name-given')]);
    const seen = strips(h.posted);
    expect(seen[0].title).toBe('Loading games for no-name-given');
    expect(seen.at(-1)).toMatchObject({ phase: 'done', line: '1 game from 2026.' });
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 1 });
    expect(reports(h.posted).at(-1)!.who).toContain('no-name-given');
  });

  it("is given surroundings made for the visitor's clock, once for each lookup", async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    expect(h.nows).toEqual([NOW]);
    h.send(open(2, [C300], NOW + 5000));
    await w.clock.runAll();
    expect(h.nows).toEqual([NOW, NOW + 5000]);
  });

  it('asks for the profile, the list of months, then each month newest first, one request at a time', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 100 });
    await lookUp(w, w.host(), 1, [C300]);
    expect(paths(w.requests)).toEqual(askedFor(P300, MONTHS));
    // Each is asked for once the one before has been answered.
    expect(w.requests.map((r) => r.at - NOW)).toEqual(w.requests.map((_, i) => i * 100));
    // Each is checked with chess.com by the browser, a finished month too: a copy the browser kept
    // while a month was being played is never kept as the finished month.
    expect(w.requests.map((r) => r.init.cache)).toEqual(w.requests.map(() => 'no-cache'));
  });

  it('draws a first report as soon as the first month is in, with its numbers and no finding yet', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const first = reports(h.posted)[0];
    // The profile came at 500 ms, the list at 1,000 ms and December at 1,500 ms.
    expect(first.at - NOW).toBe(1500);
    expect(first.final).toBe(false);
    expect(first.games).toBe(await gamesIn(w.store, KEY, ['2026/12']));
    expect(headline(first)).toBe(PARTIAL_HEADLINE);
    // Each card says what it shows, and nothing it would find in part of a career.
    const { 'c-rating': rating, ...others } = cardTitles(first);
    expect(rating).toMatch(/^Your [a-z]+ rating by month$/);
    expect(others).toEqual({
      'c-color': 'Results by color',
      'c-end': 'How games end',
      'c-clock': 'Clock: you vs your opponents',
      'c-open': 'Openings',
      'c-len': 'Score by game length',
      'c-ses': 'Sessions and streaks',
      'c-eng': 'Engine check',
    });
    expect(first.body).toContain('The engine check opens once every game is in.');
    expect(first.body).not.toContain('id="eng-go"');
    // The line above the report says it aloud, just after it.
    const said = strips(h.posted).find((s) => s.say)!;
    expect(said.say).toBe(`First report: ${first.games} games so far.`);
    expect(said.at).toBe(first.at);
    expect(h.posted.findIndex((p) => p.m.type === 'report')).toBeLessThan(
      h.posted.findIndex((p) => p.m.type === 'strip' && p.m.strip.say),
    );
  });

  it('draws the report again at most every two seconds while months arrive, and once more, in full, when the last is in', async () => {
    // Two seconds, as this title says: the spacing below is measured in REDRAW_MS.
    expect(REDRAW_MS).toBe(2000);
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const all = reports(h.posted);
    const partial = all.filter((r) => !r.final);
    expect(all.filter((r) => r.final)).toEqual([all.at(-1)]);
    expect(partial.length).toBeGreaterThan(2);
    // A month comes every 500 ms, so each drawing is due exactly two seconds after the one before,
    // and each covers more games.
    for (let i = 1; i < partial.length; i++) {
      expect(partial[i].at - partial[i - 1].at).toBe(REDRAW_MS);
      expect(partial[i].games).toBeGreaterThan(partial[i - 1].games);
    }
    // The last month is in at 7,000 ms (two answers before the months, then twelve months, 500 ms
    // each), and the report in full is drawn then, without waiting its turn.
    expect(all.at(-1)!.at - NOW).toBe(7000);
    expect(all.at(-1)!.at - partial.at(-1)!.at).toBeLessThan(REDRAW_MS);
    expect(headline(all.at(-1)!)).not.toBe(PARTIAL_HEADLINE);
    expect(all.at(-1)!.body).toContain('id="eng-go"');
    // A screen reader hears of the first drawing and of the last, once each, and of none between.
    expect(strips(h.posted).flatMap((s) => (s.say ? [s.say] : []))).toEqual([
      `First report: ${partial[0].games} games so far.`,
      'Report ready: 300 games.',
    ]);
  });

  it('sends the line above the report at most every 200 ms as months arrive, and at once what is worth saying', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 50 });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const all = strips(h.posted);
    for (let i = 1; i < all.length; i++)
      if (!all[i].say && all[i].phase === 'loading')
        expect(all[i].at - all[i - 1].at).toBeGreaterThanOrEqual(STRIP_MS);
    // Twelve months in 600 ms are not twelve lines.
    expect(all.length).toBeLessThan(MONTHS.length);
    // The first report and the end are said as they happen.
    const said = all.filter((s) => s.say);
    expect(said.map((s) => s.say)).toEqual([
      `First report: ${reports(h.posted)[0].games} games so far.`,
      'Report ready: 300 games.',
    ]);
    expect(said.map((s) => s.at)).toEqual([reports(h.posted)[0].at, reports(h.posted).at(-1)!.at]);
  });

  it('keeps each month in this browser as it arrives, with the details of its games, and the list of months', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    await lookUp(w, w.host(), 1, [C300]);
    const kept = await w.store.months(KEY);
    expect([...kept.keys()]).toEqual([...MONTHS].reverse());
    expect([...kept].filter(([, m]) => !m.done).map(([ym]) => ym)).toEqual(['2026/12']);
    expect((await w.store.account(KEY))?.plan).toEqual(MONTHS);
    const details = (await w.store.details(KEY, ['2026/11'])).get('2026/11')!;
    expect(details.map((d) => d.u)).toEqual(kept.get('2026/11')!.g.map((g) => g.u));
  });

  it('names no site in the rating of a career on one site', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const last = reports(h.posted).at(-1)!;
    expect(last.rating?.site).toBeUndefined();
    expect(plain(last.body)).toContain(`${last.rating!.cls} rating now`);
    expect(plain(last.body)).not.toMatch(/rating now on/);
  });

  it('is not held up by a store that cannot be read or written: every month is asked for, and the report drawn', async () => {
    const broken = (): Promise<never> => Promise.reject(new Error('The database is closed.'));
    const store: Store = {
      ...memoryStore(),
      months: broken,
      details: broken,
      put: broken,
      account: broken,
      putAccount: broken,
      get: broken,
      set: broken,
    };
    const w = world({ chessCom: mockPlayers(API), store });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    expect(paths(w.requests)).toEqual(askedFor(P300, MONTHS));
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 300 });
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
  });

  it.each([
    ['a string', 'the storage is gone', 'the storage is gone'],
    ['an error that says nothing', new Error(''), 'Error'],
    ['an error that says something', new RangeError('too many months'), 'too many months'],
  ])(
    'that fails for a reason nobody foresaw, %s, is answered with what there is to say',
    async (_what, thrown, message) => {
      const store: Store = {
        ...memoryStore(),
        months: () => {
          // eslint-disable-next-line @typescript-eslint/only-throw-error
          throw thrown;
        },
      };
      const w = world({ chessCom: mockPlayers(API), store });
      const h = w.host();
      await lookUp(w, h, 4, [C300]);
      expect(h.posted.at(-1)!.m).toEqual({ type: 'error', id: 4, message });
      expect(w.requests).toEqual([]);
    },
  );
});

describe('a lookup with nothing to show', () => {
  it.each([
    [
      'a name chess.com does not know',
      [onChessCom('nobody-here')],
      'There\'s no chess.com player called "nobody-here". Check the spelling and try again.',
    ],
    [
      'a name Lichess does not know',
      [onLichess('nobody-here')],
      'There\'s no Lichess player called "nobody-here". Check the spelling and try again.',
    ],
    [
      'a closed Lichess account',
      [onLichess('synthetic-lichess-closed')],
      "synthetic-lichess-closed's Lichess account has been closed.",
    ],
    [
      'a chess.com account with no games',
      [onChessCom('synthetic-no-games-yet')],
      "synthetic-no-games-yet hasn't finished any games on chess.com yet.",
    ],
    [
      'a file whose games are not in this browser',
      [{ site: 'file', name: '0123456789abcdef' }],
      "This file's games aren't in this browser. Add the file again to see them.",
    ],
    [
      'two accounts, each with nothing',
      [onChessCom('nobody-here'), onLichess('synthetic-lichess-closed')],
      'There\'s no chess.com player called "nobody-here". Check the spelling and try again. synthetic-lichess-closed\'s Lichess account has been closed.',
    ],
  ] as [string, Account[], string][])(
    'of %s ends in the sentence the page shows, and says nothing after it',
    async (_what, career, message) => {
      const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
      const h = w.host();
      await lookUp(w, h, 3, career);
      expect(h.posted.at(-1)!.m).toEqual({ type: 'error', id: 3, message });
      expect(reports(h.posted)).toEqual([]);
    },
  );

  it('of an account whose games are all variants says no standard games were found', async () => {
    const variants: MockPlayer = {
      user: 'variants-only',
      username: 'Variants-Only',
      naming: 'fixture',
      written: {
        profile: { username: 'Variants-Only' },
        months: new Map([['2026/11', [archiveGame(1, '2026/11', { rules: 'chess960' })]]]),
      },
    };
    const w = world({ chessCom: [variants] });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('variants-only')]);
    expect(h.posted.at(-1)!.m).toEqual({
      type: 'error',
      id: 1,
      message: 'No standard chess games found for Variants-Only.',
    });
  });
});

describe('stopping', () => {
  it('stops asking at once, and draws the report for what has loaded, saying what is missing', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    // December to September are in at 3,000 ms, and August has just been asked for.
    await w.clock.advanceTo(NOW + 3000);
    expect(paths(w.requests).at(-1)).toBe(`/player/${P300}/games/2026/08`);
    const asked = w.requests.length;
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(w.requests).toHaveLength(asked);
    const last = reports(h.posted).at(-1)!;
    expect(last.final).toBe(true);
    expect(last.games).toBe(await gamesIn(w.store, KEY, ['2026/12', '2026/11', '2026/10', '2026/09']));
    expect(warning(last)).toContain(
      "8 months of synthetic-player-300-games on chess.com haven't loaded, so their games are missing.",
    );
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'stopped',
      title: 'Stopped',
      line: '4 of 12 months are in: the report covers 2026.',
      note: '',
      say: 'Stopped.',
    });
  });

  it('says one month that has not loaded in the singular', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    // Every month but January is in at 6,500 ms.
    await w.clock.advanceTo(NOW + 6500);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(warning(reports(h.posted).at(-1)!)).toContain(
      "1 month of synthetic-player-300-games on chess.com hasn't loaded, so its games are missing.",
    );
    expect(strips(h.posted).at(-1)!.line).toBe('11 of 12 months are in: the report covers 2026.');
  });

  it('keeps every month that came in before the stop, and nothing of the one on its way', async () => {
    // Lichess sends a career as one stream, a game a line, newest first.
    const w = world({ lichess: lichessPlayers(), every: 10 });
    const h = w.host();
    h.send(open(1, [L800], NOW));
    await w.clock.advanceTo(NOW + 3000);
    const kept = [...(await w.store.months(LKEY)).keys()];
    expect(kept.length).toBeGreaterThan(1);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect([...(await w.store.months(LKEY)).keys()]).toEqual(kept);
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: await gamesIn(w.store, LKEY) });
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'stopped', say: 'Stopped.' });
  });

  it('with nothing in progress does nothing', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(h.posted).toEqual([]);
    expect(h.nows).toEqual([]);
  });

  it('after the report is ready changes nothing that was said', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const said = [...h.posted];
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(h.posted).toEqual(said);
  });

  it('for another lookup leaves this one loading', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    h.send(open(2, [C300], NOW));
    await w.clock.advance(500);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(paths(w.requests)).toEqual(askedFor(P300, MONTHS));
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done' });
  });

  it('is what a lookup of another career does to the one loading, which then says nothing more', async () => {
    const w = world({ chessCom: [...mockPlayers(API), like300('another-player')], latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advanceTo(NOW + 3000);
    const said = h.posted.length;
    h.send(open(2, [onChessCom('another-player')], w.clock.time));
    await w.clock.runAll();
    expect(h.posted.slice(said).every(({ m }) => idOf(m) === 2)).toBe(true);
    // The first career's month on its way was dropped, and nothing more was asked for it.
    expect(paths(w.requests).filter((p) => p.startsWith(`/player/${P300}`))).toEqual(
      askedFor(P300, MONTHS.slice(0, 5)),
    );
    expect(strips(h.posted, 2).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 300 });
  });
});

describe('a Lichess month of hundreds of games', () => {
  // A player who played 600 games in a few weeks: hundreds this month, the month of the visit, and
  // hundreds last month. Lichess sends anyone's games at 25 a second, so this month alone takes
  // over twelve seconds to arrive.
  const BUSY: LichessPlayer = {
    id: 'synthetic-lichess-busy',
    username: 'Synthetic-Lichess-Busy',
    career: careerOf({
      ...FIXTURES[300].spec,
      seed: 'busy',
      games: 600,
      years: 0.08,
      end: Date.UTC(2026, 11, 16, 21) / 1000,
    }),
  };
  const ACCOUNT = onLichess(BUSY.id);
  const BKEY = `lichess:${BUSY.id}`;
  /** The world, with Lichess a game a line, 25 lines a second, each answer beginning 150 ms after it is asked for. */
  const paced = (): World => world({ lichess: [BUSY], every: 40, latency: 150 });
  /** December as the player's games give it, all at once: its standard games, and every line Lichess sends for it. */
  async function december(): Promise<{ all: number; lines: number }> {
    const w = world({ lichess: [BUSY] });
    await lookUp(w, w.host(), 1, [ACCOUNT]);
    const m = (await w.store.months(BKEY)).get('2026/12')!;
    return { all: m.g.length, lines: m.g.length + m.v + m.x };
  }

  it('draws a first report about a second after the first games of this month come, and again as more arrive, long before the month is whole', async () => {
    const { all, lines: sent } = await december();
    expect(all).toBeGreaterThan(300);
    const w = paced();
    const h = w.host();
    await lookUp(w, h, 1, [ACCOUNT]);
    const asked = w.requests.find((r) => r.url.includes('/api/games/user/'))!;
    // The answer began 150 ms after it was asked for, and its first line came 40 ms later.
    const began = asked.at + 150;
    // December is whole once the line after its last has come: November's first game.
    const whole = began + 40 + sent * 40;
    const drawn = reports(h.posted).filter((r) => r.at < whole);
    // A second after the stream began, with what had come of December by then.
    expect(drawn[0].at - began).toBeGreaterThanOrEqual(1000);
    expect(drawn[0].at - began).toBeLessThan(1100);
    expect(drawn[0].games).toBeLessThan(30);
    // Again at most every two seconds, each time with more games.
    expect(drawn.length).toBeGreaterThanOrEqual(5);
    for (let i = 1; i < drawn.length; i++) {
      expect(drawn[i].at - drawn[i - 1].at).toBeGreaterThanOrEqual(REDRAW_MS);
      expect(drawn[i].games).toBeGreaterThan(drawn[i - 1].games);
    }
    expect(drawn.every((r) => !r.final)).toBe(true);
    // The line above the report counts the games as they come, and no month as in while it is
    // still arriving: December is in once all of it has come.
    const lines = strips(h.posted).filter((s) => s.at > drawn[0].at && s.at < whole);
    expect(lines.length).toBeGreaterThan(0);
    for (const s of lines) expect(s.valuetext).toBe('0 of 4 months');
    expect(lines.at(-1)!.line).toMatch(/^0 of 4 months: covers 2026 so far · \d+ games$/);
    const counted = strips(h.posted).find((s) => s.valuetext === '1 of 4 months')!;
    expect(counted.at).toBeGreaterThanOrEqual(whole);
    // In the end, every game, December's kept whole and open, for it is still being played.
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 600 });
    const kept = await w.store.months(BKEY);
    expect(kept.get('2026/12')).toMatchObject({ done: false });
    expect(kept.get('2026/12')!.g).toHaveLength(all);
    expect(kept.get('2026/11')).toMatchObject({ done: true });
  });

  it('stopped part-way through this month, keeps what had come of it, with every move, says the month has not loaded, and "Resume" asks for it again and has each game once', async () => {
    const { all } = await december();
    const w = paced();
    const h = w.host();
    h.send(open(1, [ACCOUNT], NOW));
    // "Cancel" five seconds in, with December part-way.
    await w.clock.advanceTo(NOW + 5000);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    const kept = (await w.store.months(BKEY)).get('2026/12')!;
    expect(kept.done).toBe(false);
    expect(kept.g.length).toBeGreaterThan(50);
    expect(kept.g.length).toBeLessThan(all / 2);
    const last = reports(h.posted).at(-1)!;
    expect(last).toMatchObject({ final: true, games: kept.g.length });
    expect(warning(last)).toContain(
      "4 months of Synthetic-Lichess-Busy on Lichess haven't loaded, so their games are missing.",
    );
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'stopped',
      line: '0 of 4 months are in: the report covers 2026.',
      say: 'Stopped.',
    });
    // The engine check reads the moves of December's losses from what this browser kept.
    h.send({ type: 'moves', id: 1, req: 9, want: 5, f: ALL, now: w.clock.time });
    await w.clock.runAll();
    const moves = h.posted.at(-1)!.m;
    expect(moves.type).toBe('moves');
    const losses = moves.type === 'moves' ? moves.games : [];
    expect(losses).toHaveLength(5);
    for (const x of losses) {
      expect(kept.g.map((g) => g.u)).toContain(x.g.u);
      expect(x.san).toHaveLength(x.g.n);
    }
    // "Resume": December is asked for again, with every month before it.
    const before = w.requests.length;
    h.send(open(2, [ACCOUNT], w.clock.time));
    await w.clock.runAll();
    expect(paths(w.requests, before)).toEqual([`/api/user/${BUSY.id}`, `/api/games/user/${BUSY.id}`]);
    expect(w.requests.at(-1)!.url).not.toMatch(/[?&](since|until)=/);
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 600 });
    expect(strips(h.posted, 2).at(-1)).toMatchObject({ phase: 'done', title: 'All 4 months are in' });
    const again = (await w.store.months(BKEY)).get('2026/12')!;
    expect(again.g).toHaveLength(all);
    expect(new Set(again.g.map((g) => g.u)).size).toBe(all);
  });

  it('reloaded part-way through this month, draws what this browser kept of it at once, and as it arrives again never has fewer of its games, nor fewer months in', async () => {
    const { all } = await december();
    const w = paced();
    const one = w.host();
    one.send(open(1, [ACCOUNT], NOW));
    await w.clock.advanceTo(NOW + 5000);
    one.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    const kept = (await w.store.months(BKEY)).get('2026/12')!.g.length;
    expect(kept).toBeGreaterThan(50);
    // The page is loaded again: a new worker, and the same store.
    const h = w.host();
    await lookUp(w, h, 1, [ACCOUNT]);
    const drawn = reports(h.posted);
    expect(drawn[0].games).toBe(kept);
    for (let i = 1; i < drawn.length; i++) expect(drawn[i].games).toBeGreaterThanOrEqual(drawn[i - 1].games);
    const counts = strips(h.posted).map((s) => s.done);
    for (let i = 1; i < counts.length; i++) expect(counts[i]).toBeGreaterThanOrEqual(counts[i - 1]);
    expect(drawn.at(-1)).toMatchObject({ final: true, games: 600 });
    const again = (await w.store.months(BKEY)).get('2026/12')!;
    expect(new Set(again.g.map((g) => g.u)).size).toBe(all);
    expect(again.g).toHaveLength(all);
  });
  it('kept whole on an earlier visit and cut short on this one, holds the career section back until it is whole again', async () => {
    const w = paced();
    await lookUp(w, w.host(), 1, [ACCOUNT]);
    // Reloaded, and stopped five seconds in, with December part-way again.
    const h = w.host();
    h.send(open(1, [ACCOUNT], w.clock.time));
    await w.clock.advance(5000);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    // The report has every game this browser kept, and December as the earlier visit left it.
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 600 });
    const career = async (id: number, req: number): Promise<FromWorker> => {
      h.send({ type: 'career', id, req });
      await w.clock.runAll();
      return h.posted.at(-1)!.m;
    };
    expect(await career(1, 1)).toEqual({
      type: 'career',
      req: 1,
      games: '',
      lack: { months: 0, stale: 1, gone: 0, unknown: false },
    });
    // "Resume": December comes whole, and so does the career.
    await lookUp(w, h, 2, [ACCOUNT]);
    const whole = await career(2, 2);
    expect(whole).toMatchObject({ type: 'career', req: 2 });
    expect(whole.type === 'career' && whole.lack).toBe(undefined);
    expect(whole.type === 'career' ? readRows(whole.games).games.length : 0).toBe(600);
  });
});

describe('a lookup with no games to draw once what this browser kept is read', () => {
  it('says so, so that the page puts away the report of the career before, unless it carries that career on', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    const refused = onChessCom('synthetic-archives-refused');
    const said = (id: number): string[] => h.posted.filter(({ m }) => idOf(m) === id).map(({ m }) => m.type);
    await lookUp(w, h, 1, [C300, refused]);
    // A first lookup has nothing kept either: it says so, before its first month.
    expect(said(1).slice(0, 2)).toEqual(['strip', 'no-report']);
    expect(said(1)).toContain('report');
    // The account with the games is taken out: what is left has none.
    await lookUp(w, h, 2, [refused]);
    expect(said(2).slice(0, 2)).toEqual(['strip', 'no-report']);
    expect(said(2)).not.toContain('report');
    // "Try now" carries the same career on: there is no other report to put away.
    await lookUp(w, h, 3, [refused], { force: true });
    expect(said(3)).not.toContain('no-report');
    // The games of an account this worker holds are drawn at once, and nothing else is said.
    await lookUp(w, h, 4, [C300]);
    expect(said(4)).toContain('report');
    expect(said(4)).not.toContain('no-report');
  });
});

describe('resuming', () => {
  it('carries on where it stopped: the months already in are not asked for again, the line above the report counts them, and the report covers them at once', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advanceTo(NOW + 3000);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    const asked = w.requests.length;
    const happened = w.events.length;
    const inSoFar = await gamesIn(w.store, KEY);
    // "Resume".
    h.send(open(2, [C300], w.clock.time));
    await w.clock.runAll();
    // The profile, the list and the month still being played are asked for again, then only the
    // months not in yet.
    expect(paths(w.requests, asked)).toEqual(askedFor(P300, ['2026/12', ...MONTHS.slice(4)]));
    // The first line counts what is in.
    expect(strips(h.posted, 2)[0]).toMatchObject({
      phase: 'loading',
      line: `4 of 12 months: covers 2026 so far · ${inSoFar} games`,
      valuetext: '4 of 12 months',
    });
    // The report of it comes before anything is asked.
    const after = w.events.slice(happened);
    expect(after.indexOf('report 2')).toBeGreaterThan(0);
    expect(after.indexOf('report 2')).toBeLessThan(after.findIndex((e) => e.startsWith('ask ')));
    expect(reports(h.posted, 2)[0]).toMatchObject({ final: false, games: inSoFar });
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 300 });
    expect(strips(h.posted, 2).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
  });

  it('asked for again while it loads, carries on under the new id, and asks for nothing twice', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advanceTo(NOW + 3000);
    const said = h.posted.length;
    h.send(open(2, [C300], w.clock.time, { f: { ...ALL, cls: 'bullet' } }));
    await w.clock.runAll();
    expect(paths(w.requests)).toEqual(askedFor(P300, MONTHS));
    expect(h.nows).toEqual([NOW]);
    const later = h.posted.slice(said);
    expect(later.every(({ m }) => idOf(m) === 2)).toBe(true);
    // At once: the line, and the report for the filters the page now has.
    expect(later.slice(0, 2).map((p) => [p.m.type, p.at])).toEqual([
      ['strip', NOW + 3000],
      ['report', NOW + 3000],
    ]);
    expect(reports(h.posted, 2)[0].rating?.cls).toBe('bullet');
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 300 });
  });

  it('asked for again while it loads, by "Try again", starts again and asks a site that said to wait', async () => {
    // chess.com refuses at once; Lichess goes on sending games for eight seconds.
    const w = world({
      chessCom: [like300('refused-player', (what) => (what === 'month' ? 403 : null))],
      lichess: lichessPlayers(),
      every: 10,
    });
    const h = w.host();
    const career = [onChessCom('refused-player'), L800];
    h.send(open(1, career, NOW));
    await w.clock.advanceTo(NOW + 3000);
    expect(paths(w.requests).filter((p) => p.startsWith('/player/'))).toEqual(
      askedFor('refused-player', ['2026/12']),
    );
    expect(strips(h.posted).at(-1)!.phase).toBe('loading');
    const asked = w.requests.length;
    h.send(open(2, career, w.clock.time, { force: true }));
    await w.clock.runAll();
    expect(h.nows).toEqual([NOW, NOW + 3000]);
    expect(paths(w.requests, asked).filter((p) => p.startsWith('/player/'))).toEqual(
      askedFor('refused-player', ['2026/12']),
    );
    expect(strips(h.posted, 2).at(-1)).toMatchObject({
      phase: 'trouble',
      title: "chess.com refused this browser's requests",
    });
  });

  it('asked for just after a stop, before the stopped lookup has wound down, starts again', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advanceTo(NOW + 3000);
    // Both are heard before the stopped lookup has had a moment to end, as when the store keeps
    // a month in IndexedDB and answers in a later task.
    const asked = w.requests.length;
    h.send({ type: 'stop', id: 1 });
    h.send(open(2, [C300], w.clock.time));
    await w.clock.runAll();
    // August, which was on its way, is asked for again with the months not in yet.
    expect(paths(w.requests, asked)).toEqual(askedFor(P300, ['2026/12', ...MONTHS.slice(4)]));
    expect(strips(h.posted, 2).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 300 });
  });

  it('of a career brought up to date in the last five minutes asks nothing, unless the visitor asks', async () => {
    // Five minutes, as the page says.
    expect(FRESH_MS).toBe(300_000);
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const upToDate = w.clock.time;
    const asked = w.requests.length;
    await w.clock.advanceTo(upToDate + FRESH_MS - 1);
    await lookUp(w, h, 2, [C300]);
    expect(w.requests).toHaveLength(asked);
    expect(reports(h.posted, 2).at(-1)).toMatchObject({
      final: true,
      games: 300,
      at: upToDate + FRESH_MS - 1,
    });
    expect(strips(h.posted, 2).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
    // "Try again" asks the site.
    await lookUp(w, h, 3, [C300], { force: true });
    expect(paths(w.requests, asked)).toEqual(askedFor(P300, ['2026/12']));
  });

  it('of a career brought up to date five minutes ago asks for the profile, the list and the month still being played', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const asked = w.requests.length;
    await w.clock.advance(FRESH_MS);
    await lookUp(w, h, 2, [C300]);
    expect(paths(w.requests, asked)).toEqual(askedFor(P300, ['2026/12']));
  });
});

describe('a reload', () => {
  /** A lookup run to the end, or stopped at `stopAt`, in one worker; then the worker of the reloaded page. */
  async function reloaded(
    stopAt?: number,
  ): Promise<{ w: World; h: Hosted; asked: number; happened: number }> {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const before = w.host();
    before.send(open(1, [C300], NOW));
    if (stopAt !== undefined) {
      await w.clock.advanceTo(NOW + stopAt);
      before.send({ type: 'stop', id: 1 });
    }
    await w.clock.runAll();
    const asked = w.requests.length;
    const happened = w.events.length;
    const h = w.host();
    h.send(open(1, [C300], w.clock.time));
    await w.clock.runAll();
    return { w, h, asked, happened };
  }

  it('draws the first report from what this browser kept, before anything is asked of a site', async () => {
    const { w, h, happened } = await reloaded();
    const after = w.events.slice(happened);
    expect(after.slice(0, 2)).toEqual(['strip 1', 'report 1']);
    expect(after.indexOf('report 1')).toBeLessThan(after.findIndex((e) => e.startsWith('ask ')));
    expect(reports(h.posted)[0]).toMatchObject({ final: false, games: 300 });
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 300 });
  });

  it('asks only for the profile, the list of months and the month still being played', async () => {
    const { w, asked } = await reloaded();
    expect(paths(w.requests, asked)).toEqual(askedFor(P300, ['2026/12']));
  });

  it('takes a turn at chess.com only for what it asks: one for the profile and the list, one for the month still being played', async () => {
    // Every turn is a lease in the store, which every tab of the browser reads: a finished month
    // this browser has is passed over without one.
    const turns: string[] = [];
    const inner = memoryStore();
    const store: Store = {
      ...inner,
      lease: (site, tab, now, until) => {
        turns.push(site);
        return inner.lease(site, tab, now, until);
      },
    };
    const w = world({ chessCom: mockPlayers(API), store });
    await lookUp(w, w.host(), 1, [C300]);
    turns.length = 0;
    const asked = w.requests.length;
    await lookUp(w, w.host(), 1, [C300]);
    expect(paths(w.requests, asked)).toEqual(askedFor(P300, ['2026/12']));
    expect(turns).toEqual(['api.chess.com', 'api.chess.com']);
  });

  it('counts the months this browser kept, in the line above the report', async () => {
    const { h } = await reloaded();
    expect(strips(h.posted).find((s) => s.say)).toMatchObject({
      say: 'First report: 300 games so far.',
      line: '12 of 12 months: covers 2026 so far · 300 games',
      note: '12 months were already in this browser.',
    });
  });

  it('after a stop, asks for none of the finished months kept before it', async () => {
    const { w, h, asked } = await reloaded(3000);
    expect(paths(w.requests, asked)).toEqual(askedFor(P300, ['2026/12', ...MONTHS.slice(4)]));
    expect(reports(h.posted)[0]).toMatchObject({
      final: false,
      games: await gamesIn(w.store, KEY, MONTHS.slice(0, 4)),
    });
    expect(strips(h.posted).find((s) => s.say)?.note).toBe('4 months were already in this browser.');
  });
});

describe('a browser that keeps nothing', () => {
  // Where the database cannot be used (a private window, site data turned off, a newer release
  // that has it), the loader worker's store keeps everything in memory, and says so (`kept`). The
  // footer says that the games looked up are kept in the browser, so the report says they are not.
  const SAID = "This browser isn't keeping these games, so the next visit downloads them again.";
  /** The note under a report that says so, as text: '' when there is none. Throws when it is there twice. */
  const notKept = (r: { body: string }): string => {
    const found = [...r.body.matchAll(/<p class="warn" id="not-kept">(.*?)<\/p>/g)];
    if (found.length > 1) throw new Error('The report says it twice.');
    return plain(found[0]?.[1] ?? '');
  };

  it('says once, under every report, while games arrive and once they are in, that it is not keeping them, so the next visit downloads them again', async () => {
    const w = world({ chessCom: mockPlayers(API), store: memoryStore() });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const all = reports(h.posted);
    expect(all[0].final).toBe(false);
    expect(all.at(-1)!.final).toBe(true);
    expect(all.map(notKept)).toEqual(all.map(() => SAID));
    // Under the headline, the tiles and what is missing, above the cards.
    const body = all.at(-1)!.body;
    expect(body.indexOf('id="not-kept"')).toBeGreaterThan(body.indexOf('<div class="kpis">'));
    expect(body.indexOf('id="not-kept"')).toBeLessThan(body.indexOf('<div class="grid">'));
    // And when the filters change.
    h.send({ type: 'view', id: 1, f: { ...ALL, rated: true }, now: w.clock.time });
    await w.clock.runAll();
    expect(reports(h.posted)).toHaveLength(all.length + 1);
    expect(notKept(reports(h.posted).at(-1)!)).toBe(SAID);
  });

  it('says nothing of it where the browser keeps the games', async () => {
    const w = world({ chessCom: mockPlayers(API), store: keptStore() });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    expect(w.store.kept).toBe(true);
    const all = reports(h.posted);
    expect(all.at(-1)!.final).toBe(true);
    expect(all.map(notKept)).toEqual(all.map(() => ''));
  });

  it('says nothing of it in the sample report, which keeps nothing by design', async () => {
    const w = world();
    const h = w.sampleHost();
    await lookUp(w, h, 1, [onChessCom('sample player')]);
    const all = reports(h.posted);
    expect(all.at(-1)!.final).toBe(true);
    expect(all.map(notKept)).toEqual(all.map(() => ''));
  });

  it('says it from the next drawing on when the database is lost part-way, as when a newer release takes it over', async () => {
    let kept = true;
    const store: Store = {
      ...memoryStore(),
      get kept() {
        return kept;
      },
    };
    const w = world({ chessCom: mockPlayers(API), store, latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    for (let i = 0; i < 1000 && !reports(h.posted).length; i++) await w.clock.step();
    // The store has turned to memory: a newer release asked for the database, or the browser closed it.
    kept = false;
    await w.clock.runAll();
    const all = reports(h.posted);
    expect(notKept(all[0])).toBe('');
    expect(notKept(all.at(-1)!)).toBe(SAID);
  });

  it('says it once the browser has refused to keep a month, as a full disk does', async () => {
    // A database that opens, and then fails every transaction that writes a month, as a full disk
    // does once the transaction's requests have been made. The turns' small values are still kept.
    const idb = new IDBFactory();
    const full = {
      open: (name: string, version?: number) => {
        const rq = idb.open(name, version);
        rq.addEventListener('success', () => {
          const db = rq.result;
          const transaction = db.transaction.bind(db);
          db.transaction = ((names: string | string[], mode?: IDBTransactionMode) => {
            const t = transaction(names, mode);
            if (mode === 'readwrite' && [names].flat().includes('months')) queueMicrotask(() => t.abort());
            return t;
          }) as IDBDatabase['transaction'];
        });
        return rq;
      },
    } as unknown as IDBFactory;
    const store = lazyStore(openStore({ indexedDB: full, IDBKeyRange }));
    const w = world({ chessCom: mockPlayers(API), store });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const all = reports(h.posted);
    expect(all.at(-1)).toMatchObject({ final: true, games: 300 });
    // Nothing was kept, so the next visit downloads every month again, and every report says so.
    expect((await store.months('chess.com:synthetic-player-300-games')).size).toBe(0);
    expect(all.map(notKept)).toEqual(all.map(() => SAID));
  });

  it('is said as the loader worker opens its database: not at all where it opens, and under the report where a newer release has it', async () => {
    /** The notes of a lookup, with the store made as src/worker/loader.worker.ts makes it: handed out before the database has answered. */
    const notes = async (idb: IDBFactory): Promise<string[]> => {
      const store = lazyStore(openStore({ indexedDB: idb, IDBKeyRange }));
      // Until the database answers, the store says it keeps.
      expect(store.kept).toBe(true);
      const w = world({ chessCom: mockPlayers(API), store });
      const h = w.host();
      await lookUp(w, h, 1, [C300]);
      expect(reports(h.posted).at(-1)!.final).toBe(true);
      return [...new Set(reports(h.posted).map(notKept))];
    };
    expect(await notes(new IDBFactory())).toEqual(['']);
    // A newer release has upgraded the database, which this one then cannot open.
    const taken = new IDBFactory();
    await new Promise<void>((res, rej) => {
      const rq = taken.open(DB_NAME, DB_VERSION + 1);
      rq.onsuccess = () => {
        rq.result.close();
        res();
      };
      rq.onerror = () => rej(rq.error ?? new Error('The database did not open.'));
    });
    expect(await notes(taken)).toEqual([SAID]);
  });
});

describe('a site that asks this browser to slow down', () => {
  it('is waited for, while the line above the report says so and for how long, and the month then loads', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 100 });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('synthetic-rate-limited-once')]);
    const december = w.requests.filter((r) => r.url.endsWith('/games/2026/12'));
    // 429 came 100 ms after the first; the second was 2 seconds later.
    expect(december.map((r) => r.at - december[0].at)).toEqual([0, 100 + 2000]);
    const waiting = strips(h.posted).find((s) => s.note)!;
    expect(waiting).toMatchObject({
      phase: 'loading',
      note: 'chess.com asked this browser to slow down. Asking again in 2 seconds.',
      at: december[0].at + 100,
    });
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in', note: '' });
    expect(await pauseOn(w.store, 'chess.com', w.clock.time)).toBeNull();
  });

  /** A chess.com account whose months from October back answer 429 for as long as the site is busy. */
  function busySite(): { w: World; h: Hosted; quiet: () => void } {
    const state = { busy: true };
    const w = world({
      chessCom: [
        like300('busy-player', (what, m) => (state.busy && what === 'month' && m! <= '2026/10' ? 429 : null)),
      ],
    });
    return { w, h: w.host(), quiet: () => (state.busy = false) };
  }
  const BUSY = onChessCom('busy-player');

  it('that goes on saying so after every wait ends the lookup, pauses the site for ten minutes, and says when to try again', async () => {
    const { w, h } = busySite();
    await lookUp(w, h, 1, [BUSY]);
    // October was asked for five times, after waits of 2, 4, 8 and 16 seconds, and nothing older was asked for.
    expect(paths(w.requests).slice(2)).toEqual([
      '/player/busy-player/games/2026/12',
      '/player/busy-player/games/2026/11',
      ...Array<string>(5).fill('/player/busy-player/games/2026/10'),
    ]);
    expect(strips(h.posted).flatMap((s) => (s.note ? [s.note.replace(/.*in /, '')] : []))).toEqual([
      '2 seconds.',
      '4 seconds.',
      '8 seconds.',
      '16 seconds.',
      'about 10 minutes.',
    ]);
    const end = strips(h.posted).at(-1)!;
    expect(end).toMatchObject({
      phase: 'trouble',
      title: 'chess.com asked this browser to slow down',
      line: '2 of 12 months are in: the report covers 2026.',
      note: 'It went on answering 429, too many requests, after every wait. Try again in about 10 minutes.',
      say: 'chess.com asked this browser to slow down.',
    });
    expect(reports(h.posted).at(-1)).toMatchObject({
      final: true,
      games: await gamesIn(w.store, 'chess.com:busy-player', ['2026/12', '2026/11']),
    });
    expect(await pauseOn(w.store, 'chess.com', end.at)).toEqual({
      until: end.at + PAUSE_MS['slow-down'],
      why: 'slow-down',
    });
  });

  it('is not asked again while the pause lasts, by this page or by one reloaded, and the trouble is said at once', async () => {
    const { w, h } = busySite();
    await lookUp(w, h, 1, [BUSY]);
    const asked = w.requests.length;
    const end = strips(h.posted).at(-1)!;
    await w.clock.advance(PAUSE_MS['slow-down'] - 1000);
    for (const again of [h, w.host()]) {
      const at = w.clock.time;
      await lookUp(w, again, 2, [BUSY]);
      expect(strips(again.posted, 2).at(-1)).toMatchObject({ phase: 'trouble', title: end.title, at });
      // It says why again, and how long the pause has left: a second, which is said as a minute.
      expect(strips(again.posted, 2).at(-1)!.note).toBe(
        'It went on answering 429, too many requests, after every wait. Try again in a minute.',
      );
      // It never said it was asking chess.com.
      expect(strips(again.posted, 2).map((s) => s.line)).not.toContain('Asking chess.com for the games…');
    }
    expect(w.requests).toHaveLength(asked);
  });

  it('is said to have as long left as it has, after part of it has passed, by this page or by one reloaded', async () => {
    const { w, h } = busySite();
    await lookUp(w, h, 1, [BUSY]);
    const end = strips(h.posted).at(-1)!;
    expect(end.note).toBe(
      'It went on answering 429, too many requests, after every wait. Try again in about 10 minutes.',
    );
    await w.clock.advanceTo(end.at + 3 * 60_000);
    for (const again of [h, w.host()]) {
      await lookUp(w, again, 2, [BUSY]);
      expect(strips(again.posted, 2).at(-1)!.note).toBe(
        'It went on answering 429, too many requests, after every wait. Try again in about 7 minutes.',
      );
    }
  });

  it('keeps Lichess’s full minute after its last 429, even when the visitor presses "Try now" at once', async () => {
    const w = world({ lichess: lichessPlayers() });
    const h = w.host();
    const limited = [onLichess('synthetic-lichess-rate-limited')];
    await lookUp(w, h, 1, limited);
    const games = w.requests.filter((r) => r.url.includes('/api/games/user/'));
    // Its 429 arrives 100 ms after it was asked for.
    const last429 = games.at(-1)!.at + 100;
    const asked = w.requests.length;
    h.send(open(2, limited, w.clock.time, { force: true }));
    await w.clock.advance(0);
    // While it waits, the line says what for, and asks nothing.
    expect(strips(h.posted, 2).at(-1)!.note).toBe(
      'Lichess asked this browser to slow down. Asking again in 1 minute.',
    );
    await w.clock.runAll();
    expect(w.requests[asked].at - last429).toBe(60_000);
  });

  it('is asked again at once after "Try now", which ends the pause', async () => {
    const { w, h, quiet } = busySite();
    await lookUp(w, h, 1, [BUSY]);
    const asked = w.requests.length;
    quiet();
    await lookUp(w, h, 2, [BUSY], { force: true });
    expect(paths(w.requests, asked)).toEqual(askedFor('busy-player', ['2026/12', ...MONTHS.slice(2)]));
    expect(strips(h.posted, 2).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
    expect(await pauseOn(w.store, 'chess.com', w.clock.time)).toBeNull();
  });

  it('is asked again once the pause has run out', async () => {
    const { w, h, quiet } = busySite();
    await lookUp(w, h, 1, [BUSY]);
    const asked = w.requests.length;
    quiet();
    await w.clock.advance(PAUSE_MS['slow-down']);
    await lookUp(w, h, 2, [BUSY]);
    expect(paths(w.requests, asked)).toEqual(askedFor('busy-player', ['2026/12', ...MONTHS.slice(2)]));
    expect(strips(h.posted, 2).at(-1)).toMatchObject({ phase: 'done' });
  });
});

describe('chess.com blocking this browser', () => {
  it("stops at once on 'Archive crawl was too heavy for this API', draws the report for what has loaded, and says what happened and when to try again", async () => {
    const w = world({
      chessCom: [
        like300('blocked-player', (what, m) => (what === 'month' && m! <= '2026/09' ? 'blocked' : null)),
      ],
    });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('blocked-player')]);
    // September was refused, once: nothing older was asked for, and nothing again.
    expect(paths(w.requests)).toEqual(askedFor('blocked-player', MONTHS.slice(0, 4)));
    const last = reports(h.posted).at(-1)!;
    expect(last).toMatchObject({ final: true, games: await gamesIn(w.store, 'chess.com:blocked-player') });
    expect(warning(last)).toContain(
      "9 months of blocked-player on chess.com haven't loaded, so their games are missing.",
    );
    const end = strips(h.posted).at(-1)!;
    expect(end).toMatchObject({
      phase: 'trouble',
      title: 'chess.com has stopped serving this browser for now',
      line: '3 of 12 months are in: the report covers 2026.',
      note: 'chess.com said the archive crawl was too heavy for its API, which is how it blocks a client for a while. Try again in about an hour.',
      say: 'chess.com has stopped serving this browser for now.',
    });
    expect(await pauseOn(w.store, 'chess.com', end.at)).toEqual({
      until: end.at + PAUSE_MS.blocked,
      why: 'blocked',
    });
  });

  it('with nothing loaded yet says so above no report, and ends in no error', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('synthetic-archives-refused')]);
    expect(paths(w.requests)).toEqual(askedFor('synthetic-archives-refused', ['2026/12']));
    expect(reports(h.posted)).toEqual([]);
    expect(h.posted.map((p) => p.m.type)).not.toContain('error');
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'trouble',
      title: 'chess.com has stopped serving this browser for now',
      line: 'Nothing has loaded yet.',
    });
  });

  it("is a refusal, with words of its own, when a 403 does not carry chess.com's words", async () => {
    const w = world({ chessCom: [like300('refused-player', (what) => (what === 'month' ? 403 : null))] });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('refused-player')]);
    const end = strips(h.posted).at(-1)!;
    expect(end).toMatchObject({
      phase: 'trouble',
      title: "chess.com refused this browser's requests",
      note: 'It answered 403, which means no. Try again in about an hour.',
    });
    expect(await pauseOn(w.store, 'chess.com', end.at)).toEqual({
      until: end.at + PAUSE_MS.refused,
      why: 'refused',
    });
  });
});

describe('months that fail', () => {
  it('two in a row end the lookup and pause the site for a few minutes', async () => {
    const w = world({
      chessCom: [
        like300('flaky-player', (what, m) =>
          what === 'month' && (m === '2026/10' || m === '2026/09') ? 500 : null,
        ),
      ],
    });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('flaky-player')]);
    // Each was asked for four times, after waits of 1, 2 and 4 seconds, and nothing older was asked for.
    expect(paths(w.requests).slice(4)).toEqual([
      ...Array<string>(4).fill('/player/flaky-player/games/2026/10'),
      ...Array<string>(4).fill('/player/flaky-player/games/2026/09'),
    ]);
    const last = reports(h.posted).at(-1)!;
    expect(warning(last)).toContain("Couldn't load 2 months (2026/09, 2026/10), so those games are missing.");
    expect(warning(last)).toContain(
      "8 months of flaky-player on chess.com haven't loaded, so their games are missing.",
    );
    const end = strips(h.posted).at(-1)!;
    expect(end).toMatchObject({
      phase: 'trouble',
      title: 'chess.com stopped answering',
      note: 'Two months in a row failed to load. Try again in a few minutes.',
    });
    expect(await pauseOn(w.store, 'chess.com', end.at)).toEqual({
      until: end.at + PAUSE_MS.twice,
      why: 'twice',
    });
  });

  it('one at a time are named in the report, the rest load, and the line above it does not say every month is in', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('synthetic-two-months-fail')]);
    const last = reports(h.posted).at(-1)!;
    expect(last.final).toBe(true);
    expect(warning(last)).toContain("Couldn't load 2 months (2026/06, 2026/09), so those games are missing.");
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done', title: '10 of 12 months are in' });
    expect(await pauseOn(w.store, 'chess.com', w.clock.time)).toBeNull();
  });

  it('that chess.com no longer has are named in the report, count as in, pause nothing, and are not asked for after a reload', async () => {
    const w = world({
      chessCom: [like300('gone-player', (what, m) => (what === 'month' && m === '2026/09' ? 410 : null))],
    });
    await lookUp(w, w.host(), 1, [onChessCom('gone-player')]);
    // The page is reloaded: a new worker, over what the browser kept.
    const h = w.host();
    const from = w.requests.length;
    await lookUp(w, h, 2, [onChessCom('gone-player')]);
    expect(paths(w.requests, from)).toEqual(askedFor('gone-player', ['2026/12']));
    const last = reports(h.posted).at(-1)!;
    expect(warning(last)).toContain('chess.com no longer has 1 month (2026/09), so those games are missing.');
    expect(warning(last)).not.toContain("Couldn't load");
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
    expect(await pauseOn(w.store, 'chess.com', w.clock.time)).toBeNull();
  });

  it('because a connection dropped are asked for again a second later, and then load', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('synthetic-connection-drops')]);
    expect(strips(h.posted).find((s) => s.note)?.note).toBe(
      "chess.com didn't answer. Asking again in 1 second.",
    );
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done', title: 'All 12 months are in' });
  });

  it("because nothing answers, not even the page's own server, say this browser seems to be offline, and pause no site", async () => {
    const w = world({
      chessCom: [like300('silent-player', () => 'network')],
      probe: () => Promise.resolve(false),
    });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('silent-player')]);
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'trouble',
      title: 'This browser seems to be offline',
      line: 'Nothing has loaded yet.',
      note: 'Try again once it is back online.',
    });
    expect(await pauseOn(w.store, 'chess.com', w.clock.time)).toBeNull();
  });

  it("because nothing answers part-way through, not even the page's own server, say this browser seems to be offline, pause no site, and blame no month on chess.com", async () => {
    const w = world({
      chessCom: [
        like300('offline-player', (what, m) => (what === 'month' && m! <= '2026/10' ? 'network' : null)),
      ],
      probe: () => Promise.resolve(false),
    });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('offline-player')]);
    // December and November came. October got no answer, and nothing more was asked.
    expect(paths(w.requests).slice(4)).toEqual(Array<string>(4).fill('/player/offline-player/games/2026/10'));
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'trouble',
      title: 'This browser seems to be offline',
      note: 'Try again once it is back online.',
    });
    expect(await pauseOn(w.store, 'chess.com', w.clock.time)).toBeNull();
    const last = reports(h.posted).at(-1)!;
    expect(warning(last)).not.toContain("Couldn't load");
    expect(warning(last)).toContain(
      "10 months of offline-player on chess.com haven't loaded, so their games are missing.",
    );
  });

  it("because chess.com alone does not answer, while the page's own server does, pause chess.com for a few minutes", async () => {
    const w = world({
      chessCom: [like300('silent-player', () => 'network')],
      probe: () => Promise.resolve(true),
    });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('silent-player')]);
    const end = strips(h.posted).at(-1)!;
    expect(end).toMatchObject({
      phase: 'trouble',
      title: 'chess.com stopped answering',
      note: 'Try again in a few minutes.',
    });
    expect(await pauseOn(w.store, 'chess.com', end.at)).toEqual({
      until: end.at + PAUSE_MS['no-answer'],
      why: 'no-answer',
    });
  });

  it("because chess.com gives two accounts' months no answer, while the page's own server answers, wait one minute for them in all, not one for each", async () => {
    // A month that gets no answer waits a minute for chess.com's limit on months, once in a
    // lookup until chess.com answers (LIMIT_MS in src/data/chesscom.ts). The host hands both
    // accounts one signal for chess.com, so they share it.
    const quiet: MockPlayer['fault'] = (what) => (what === 'month' ? 'network' : null);
    const w = world({
      chessCom: [like300('quiet-a', quiet), like300('quiet-b', quiet)],
      probe: () => Promise.resolve(true),
    });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('quiet-a'), onChessCom('quiet-b')]);
    const months = paths(w.requests).filter((p) => p.includes('/games/2026/'));
    const times = (p: string): number => months.filter((m) => m === p).length;
    // The month that went silent first was asked for four times, then four more a minute later.
    // Every other month asked for, four times. Then two failed months in a row ended it.
    const counts = [...new Set(months)].map(times).sort((a, b) => a - b);
    expect(counts.filter((n) => n === 8)).toHaveLength(1);
    expect(counts.every((n) => n === 4 || n === 8)).toBe(true);
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'trouble', title: 'chess.com stopped answering' });
    expect(strips(h.posted).some((x) => x.note?.includes('Asking again in a minute.'))).toBe(true);
  });
});

describe('a career of two accounts', () => {
  it('asks chess.com and Lichess side by side, one request at a time on each', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers(), latency: 100 });
    await lookUp(w, w.host(), 1, [C300, L800]);
    const on = (site: string): number[] => w.requests.filter((r) => r.url.startsWith(site)).map((r) => r.at);
    // Both sites are asked at once,
    expect(on(API)[0]).toBe(NOW);
    expect(on(LICHESS)[0]).toBe(NOW);
    // and each site is asked once its last answer is in.
    for (const times of [on(API), on(LICHESS)])
      for (let i = 1; i < times.length; i++) expect(times[i] - times[i - 1]).toBeGreaterThanOrEqual(100);
  });

  it('draws one report of every game, takes the rating from the site with more rated games of its kind, and names that site', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    await lookUp(w, h, 1, [C300, L800]);
    const last = reports(h.posted).at(-1)!;
    expect(last).toMatchObject({ final: true, games: 300 + 800 });
    const cls = last.rating!.cls;
    const rated = async (key: string): Promise<number> =>
      [...(await w.store.months(key)).values()].flatMap((m) => m.g).filter((g) => g.k === cls && g.me > 0)
        .length;
    expect(await rated(LKEY)).toBeGreaterThan(await rated(KEY));
    expect(last.rating!.site).toBe('Lichess');
    expect(plain(last.body)).toContain(`${cls} rating now on Lichess`);
    expect(plain(last.body)).toContain(
      `Each site rates on a scale of its own, so this is the one with the most ${cls} games here.`,
    );
    // The line at the top names both accounts, each with a way to take it out.
    expect(last.who).toContain('data-drop="chess.com:synthetic-player-300-games"');
    expect(last.who).toContain('data-drop="lichess:synthetic-lichess-800-games"');
    expect(plain(last.who)).toContain('from 2 accounts');
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done', title: 'All 51 months are in' });
  });

  it('goes on loading Lichess when chess.com blocks this browser, and says at the end what chess.com said', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('synthetic-archives-refused'), L800]);
    const last = reports(h.posted).at(-1)!;
    expect(last).toMatchObject({ final: true, games: 800 });
    expect(warning(last)).toContain(
      "12 months of synthetic-archives-refused on chess.com haven't loaded, so their games are missing.",
    );
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'trouble',
      title: 'chess.com has stopped serving this browser for now',
    });
    expect(await pauseOn(w.store, 'lichess', w.clock.time)).toBeNull();
  });

  it('goes on loading chess.com when Lichess goes on asking it to slow down', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    await lookUp(w, h, 1, [C300, onLichess('synthetic-lichess-rate-limited')]);
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 300 });
    expect(paths(w.requests).filter((p) => p.startsWith(`/player/${P300}`))).toEqual(askedFor(P300, MONTHS));
    expect(strips(h.posted).at(-1)).toMatchObject({
      phase: 'trouble',
      title: 'Lichess asked this browser to slow down',
    });
    expect(await pauseOn(w.store, 'chess.com', w.clock.time)).toBeNull();
    expect((await pauseOn(w.store, 'lichess', w.clock.time))?.why).toBe('slow-down');
  });

  it('stops every account on a site once that site blocks this browser', async () => {
    const w = world({
      chessCom: [
        like300('first-player'),
        like300('second-player', (what, m) => (what === 'month' && m! <= '2026/10' ? 'blocked' : null)),
      ],
      latency: 100,
    });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('first-player'), onChessCom('second-player')]);
    const blockedAt = w.requests.find((r) => r.url.endsWith('second-player/games/2026/10'))!.at + 100;
    expect(w.requests.filter((r) => r.at > blockedAt)).toEqual([]);
    const last = reports(h.posted).at(-1)!;
    expect(warning(last)).toContain("months of first-player on chess.com haven't loaded");
    expect(warning(last)).toContain("months of second-player on chess.com haven't loaded");
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'trouble' });
  });

  it('lists every account at the top of the report, whatever became of it, each with a button that takes it out', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    await lookUp(w, h, 1, [onLichess('nobody-here'), C300, onLichess('synthetic-lichess-closed')]);
    const who = reports(h.posted).at(-1)!.who;
    expect([...who.matchAll(/data-drop="([^"]+)"/g)].map((m) => m[1])).toEqual([
      'lichess:nobody-here',
      KEY,
      'lichess:synthetic-lichess-closed',
    ]);
    expect(plain(who)).toContain('300 games from Jan 2026 to Dec 2026, from 3 accounts');
    // The report is named after the account whose games it holds, from its first drawing, while
    // the others are still being asked for.
    const named = reports(h.posted).map((r) => /<h2>(.*?)<\/h2>/.exec(r.who)![1]);
    expect(named.length).toBeGreaterThan(1);
    expect(new Set(named)).toEqual(new Set([P300]));
    // Four accounts are four: the report offers no fifth.
    await lookUp(w, h, 2, [...[1, 2, 3].map((n) => onChessCom(`nobody-${n}`)), C300]);
    expect(reports(h.posted, 2).at(-1)!.who).not.toContain('add-open');
  });

  it('is named after the first account that has games, and not after one whose games are still on their way', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    // Lichess says to slow down at the first request for games, and is asked again a minute later.
    await lookUp(w, h, 1, [onLichess('synthetic-lichess-limited-once'), C300]);
    const named = reports(h.posted).map((r) => /<h2>(.*?)<\/h2>/.exec(r.who)![1]);
    // chess.com's months are drawn meanwhile: the report is the chess.com account's.
    expect(named[0]).toBe(P300);
    // Once Lichess's games are in, the report is named after the account the career begins with.
    expect(named.at(-1)).toBe('Synthetic-Lichess-Limited-Once');
  });

  it('names an account that does not exist beside the report of the other', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    await lookUp(w, h, 1, [C300, onLichess('nobody-here')]);
    expect(h.posted.map((p) => p.m.type)).not.toContain('error');
    const last = reports(h.posted).at(-1)!;
    expect(last).toMatchObject({ final: true, games: 300 });
    expect(warning(last)).toContain('There\'s no Lichess player called "nobody-here".');
    expect(strips(h.posted).at(-1)!.note).toBe('There\'s no Lichess player called "nobody-here".');
  });
});

describe('signing in to Lichess', () => {
  const REDIRECT = 'http://localhost:8000/';
  const VERIFIER = 'a-verifier-of-forty-three-characters-or-more-0123';

  /** A code from the stand-in's consent screen, as Lichess sends one back to the page. */
  function codeFrom(w: World): string {
    const q = new URLSearchParams({
      response_type: 'code',
      client_id: 'chess-insights',
      redirect_uri: REDIRECT,
      code_challenge_method: 'S256',
      code_challenge: pkceChallenge(VERIFIER),
      username: 'synthetic-lichess-800-games',
    });
    const r = w.lichess({ method: 'GET', url: `${LICHESS}/oauth?${q.toString()}` }) as LichessReply;
    return new URL(r.headers.location).searchParams.get('code')!;
  }

  async function signedIn(
    w: World,
    h: Hosted,
    code = codeFrom(w),
  ): Promise<{ token: string; message: string }> {
    h.send({
      type: 'sign-in',
      req: 5,
      code,
      verifier: VERIFIER,
      redirect: REDIRECT,
      client: 'chess-insights',
    });
    await w.clock.runAll();
    const m = h.posted.at(-1)!.m;
    if (m.type !== 'signed-in') throw new Error(`The worker said ${m.type}.`);
    expect(m.req).toBe(5);
    return m;
  }

  it('exchanges the code Lichess sent back for a token, in one request', async () => {
    const w = world({ lichess: lichessPlayers() });
    const h = w.host();
    const { token, message } = await signedIn(w, h);
    expect(token).toMatch(/^lio_/);
    expect(message).toBe('');
    expect(w.requests.map((r) => [r.init.method, r.url])).toEqual([['POST', `${LICHESS}/api/token`]]);
    expect(new URLSearchParams(w.requests[0].init.body).get('code_verifier')).toBe(VERIFIER);
  });

  it("says Lichess didn't accept a code it does not know, and that the games load without it", async () => {
    const w = world({ lichess: lichessPlayers() });
    const h = w.host();
    expect(await signedIn(w, h, 'liu_not-a-code')).toEqual({
      type: 'signed-in',
      req: 5,
      token: '',
      message: "Lichess didn't accept the sign-in. The games still load without it, more slowly.",
    });
  });

  it.each<[string, number | 'network']>([
    ['its answer is lost on the way back', 'network'],
    ['Lichess has trouble of its own', 503],
    ['Lichess asks this browser to slow down', 429],
    ['its answer cannot be read', 200],
  ])(
    "sends the code once, and says the sign-in couldn't be finished and the games load without it, when %s",
    async (_, instead) => {
      // Lichess takes a code once, whatever becomes of the answer: sent again, it would be refused,
      // and a token issued the first time would be held by nobody.
      const w = world({
        lichess: lichessPlayers(),
        lichessAnswer: (url, init) =>
          url === `${LICHESS}/api/token` && init.method === 'POST' ? instead : undefined,
      });
      const h = w.host();
      expect(await signedIn(w, h)).toEqual({
        type: 'signed-in',
        req: 5,
        token: '',
        message: "The Lichess sign-in couldn't be finished. The games still load without it, more slowly.",
      });
      expect(w.requests.map((r) => [r.init.method, r.url])).toEqual([['POST', `${LICHESS}/api/token`]]);
    },
  );

  it('gives the token back in one request, after which it works no more', async () => {
    const w = world({ lichess: lichessPlayers() });
    const h = w.host();
    const { token } = await signedIn(w, h);
    const asked = w.requests.length;
    h.send({ type: 'sign-out', token });
    await w.clock.runAll();
    expect(w.requests.slice(asked).map((r) => [r.init.method, r.url, r.init.headers.Authorization])).toEqual([
      ['DELETE', `${LICHESS}/api/token`, `Bearer ${token}`],
    ]);
    const after = w.lichess({
      method: 'GET',
      url: `${LICHESS}/api/account`,
      headers: { Authorization: `Bearer ${token}` },
    });
    expect(after).toMatchObject({ status: 401 });
  });

  it('is offered while a Lichess account loads without one, and the token goes with every request to Lichess and none to chess.com', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    await lookUp(w, h, 1, [C300, L800]);
    expect(strips(h.posted, 1).some((s) => s.signIn === 'synthetic-lichess-800-games')).toBe(true);
    expect(strips(h.posted, 1).at(-1)!.signIn).toBe('');
    const { token } = await signedIn(w, h);
    const asked = w.requests.length;
    await lookUp(w, h, 2, [C300, L800], { force: true, signedIn: { token, name: L800.name } });
    expect(strips(h.posted, 2).every((s) => s.signIn === '')).toBe(true);
    const later = w.requests.slice(asked);
    expect(later.filter((r) => r.url.startsWith(LICHESS)).map((r) => r.init.headers.Authorization)).toEqual([
      `Bearer ${token}`,
      `Bearer ${token}`,
    ]);
    expect(later.filter((r) => r.url.startsWith(API)).some((r) => 'Authorization' in r.init.headers)).toBe(
      false,
    );
  });

  it('is offered for one Lichess account at a time, by its name: in a report of two, the first while it loads, and then the next', async () => {
    // The page shows the name, so that a visitor whose own account is the second is not asked,
    // in words that name no one, to sign in for the other player.
    const w = world({ lichess: lichessPlayers(), every: 40 });
    const h = w.host();
    const other = onLichess('synthetic-lichess-two-playing');
    h.send(open(1, [other, L800], w.clock.time));
    await w.clock.runAll();
    const offers = strips(h.posted, 1).map((s) => s.signIn);
    expect(offers.filter((name, i) => name !== offers[i - 1])).toEqual(['', other.name, L800.name, '']);
  });

  it('goes with the requests for the account it was signed in for, and with no other player’s', async () => {
    const w = world({ lichess: lichessPlayers() });
    const h = w.host();
    const token = tokenOf(w, L800.name);
    const other = onLichess('synthetic-lichess-two-playing');
    // As the page keeps it: the name as the visitor's sign-in gave it, whatever its case.
    await lookUp(w, h, 1, [other, L800], { signedIn: { token, name: 'Synthetic-Lichess-800-Games' } });
    const by = (name: string): (string | null)[] =>
      w.requests.filter((r) => r.url.includes(`/${name}`)).map((r) => r.init.headers.Authorization ?? null);
    expect(by(L800.name)).toEqual([`Bearer ${token}`, `Bearer ${token}`]);
    expect(by(other.name)).toEqual([null, null]);
    expect(reports(h.posted, 1).at(-1)).toMatchObject({ final: true });
  });
});

describe('a Lichess sign-in that has ended', () => {
  it('is forgotten: the page is told, the line above the report says so and offers a sign-in again, and the games load without it', async () => {
    const w = world({ lichess: lichessPlayers() });
    const h = w.host();
    const token = tokenOf(w, 'synthetic-lichess-800-games');
    // Given back in another tab: Lichess takes it no more.
    w.lichess({
      method: 'DELETE',
      url: `${LICHESS}/api/token`,
      headers: { Authorization: `Bearer ${token}` },
    });
    await lookUp(w, h, 1, [L800], { signedIn: { token, name: L800.name } });
    expect(w.requests.map((r) => r.init.headers.Authorization ?? null)).toEqual([
      `Bearer ${token}`,
      null,
      null,
    ]);
    expect(h.posted.map(({ m }) => m).filter((m) => m.type === 'signed-out')).toEqual([
      { type: 'signed-out', token },
    ]);
    const ENDED = 'The Lichess sign-in has ended, so the games now load without it, more slowly.';
    const told = strips(h.posted, 1).find((s) => s.say === ENDED)!;
    expect(told).toMatchObject({ phase: 'loading', note: ENDED, signIn: 'synthetic-lichess-800-games' });
    expect(strips(h.posted, 1).at(-1)).toMatchObject({ phase: 'done', note: '', signIn: '' });
    expect(reports(h.posted, 1).at(-1)).toMatchObject({ final: true, games: 800 });
  });

  it('is found out by the account it was signed in for alone, and said once a lookup', async () => {
    const w = world({ lichess: lichessPlayers() });
    const h = w.host();
    const token = tokenOf(w, 'synthetic-lichess-800-games');
    w.lichess({
      method: 'DELETE',
      url: `${LICHESS}/api/token`,
      headers: { Authorization: `Bearer ${token}` },
    });
    await lookUp(w, h, 1, [L800, onLichess('synthetic-lichess-limited-once')], {
      signedIn: { token, name: L800.name },
    });
    // Only the first request for that account carried the token, and was answered 401. The other
    // player's requests never carried it.
    const carried = w.requests.filter((r) => r.init.headers.Authorization === `Bearer ${token}`);
    expect(carried.map((r) => r.url)).toEqual([`${LICHESS}/api/user/${L800.name}`]);
    expect(w.requests.some((r) => r.url.includes('limited-once') && 'Authorization' in r.init.headers)).toBe(
      false,
    );
    expect(h.posted.filter(({ m }) => m.type === 'signed-out')).toHaveLength(1);
    expect(strips(h.posted, 1).filter((s) => s.say.includes('sign-in has ended'))).toHaveLength(1);
    expect(strips(h.posted, 1).at(-1)).toMatchObject({ phase: 'done' });
  });
});

describe('a change of filters', () => {
  async function shown(): Promise<{ w: World; h: Hosted }> {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    return { w, h };
  }

  it('draws the report again for the games that pass them, and keeps the whole career beside it', async () => {
    const { w, h } = await shown();
    const said = h.posted.length;
    h.send({ type: 'view', id: 1, f: { ...ALL, cls: 'bullet', tc: '60' }, now: w.clock.time });
    await w.clock.runAll();
    const now = reports(h.posted.slice(said));
    expect(now).toHaveLength(1);
    expect(now[0]).toMatchObject({ final: true, games: 300, tc: '60' });
    expect(now[0].rating?.cls).toBe('bullet');
    expect(now[0].filters).toContain('data-cls="bullet" aria-checked="true"');
    const bullet60 = [...(await w.store.months(KEY)).values()]
      .flatMap((m) => m.g)
      .filter((g) => g.k === 'bullet' && g.tc === '60').length;
    expect(plain(now[0].body)).toContain(`${bullet60}games`);
  });

  it('sets back a time control that the kind of game chosen does not have', async () => {
    const { w, h } = await shown();
    h.send({ type: 'view', id: 1, f: { ...ALL, cls: 'rapid', tc: '60' }, now: w.clock.time });
    await w.clock.runAll();
    expect(reports(h.posted).at(-1)).toMatchObject({ tc: 'all' });
  });

  it('counts its periods back from the clock it was asked with', async () => {
    const { w, h } = await shown();
    h.send({ type: 'view', id: 1, f: { ...ALL, per: '12m' }, now: Date.UTC(2029, 0, 1) });
    await w.clock.runAll();
    expect(plain(reports(h.posted).at(-1)!.body)).toBe('No games match these filters.');
  });

  it('for a lookup that is not the one showing draws nothing', async () => {
    const { w, h } = await shown();
    const said = h.posted.length;
    h.send({ type: 'view', id: 2, f: { ...ALL, cls: 'bullet' }, now: w.clock.time });
    await w.clock.runAll();
    expect(h.posted).toHaveLength(said);
  });

  it('chosen while games still arrive are drawn at once, as a report in part', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advanceTo(NOW + 3000);
    h.send({ type: 'view', id: 1, f: { ...ALL, cls: 'bullet' }, now: w.clock.time });
    const r = reports(h.posted).at(-1)!;
    expect(r).toMatchObject({ final: false, at: NOW + 3000 });
    expect(r.rating?.cls).toBe('bullet');
    await w.clock.runAll();
    expect(reports(h.posted).at(-1)!.rating?.cls).toBe('bullet');
  });
});

describe('the moves of losses, for the engine check', () => {
  const P3000 = 'synthetic-player-3000-games';
  const K3000 = `chess.com:${P3000}`;
  /** Why a request about a lookup that is not the newest gets no moves. */
  const CHANGED = 'The report changed before the check finished.';
  /** What the host answered to a request for moves. */
  const answerTo = (h: Hosted, req: number): FromWorker | undefined =>
    h.posted.map((p) => p.m).find((m) => 'req' in m && m.req === req);

  /** The newest losses of at least eight moves that pass `pass`, newest first, as the store keeps them. */
  async function newestLosses(
    store: Store,
    key: string,
    n: number,
    pass = (_k: string) => true,
  ): Promise<string[]> {
    const games = [...(await store.months(key)).values()].flatMap((m) => m.g).sort((a, b) => a.t - b.t);
    return games
      .filter((g) => g.r === 0 && g.n >= 16 && pass(g.k))
      .slice(-n)
      .reverse()
      .map((g) => g.u);
  }

  async function asked(w: World, h: Hosted, want: number, f = ALL): Promise<EngineGame[]> {
    h.send({ type: 'moves', id: 1, req: 9, want, f, now: w.clock.time });
    await w.clock.runAll();
    const m = h.posted.at(-1)!.m;
    if (m.type !== 'moves') throw new Error(`The worker said ${m.type}: ${JSON.stringify(m)}`);
    expect(m.req).toBe(9);
    return m.games;
  }

  it('are the newest losses that pass the filters, newest first, with every move and clock, read from what this browser kept', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const before = w.requests.length;
    const games = await asked(w, h, 3, { ...ALL, cls: 'blitz' });
    expect(w.requests).toHaveLength(before);
    // The surroundings of the lookup are used again: nothing new is made for the moves.
    expect(h.nows).toEqual([NOW]);
    expect(games.map((x) => x.g.u)).toEqual(await newestLosses(w.store, KEY, 3, (k) => k === 'blitz'));
    for (const x of games) {
      const ym = new Date(x.g.t * 1000).toISOString().slice(0, 7).replace('-', '/');
      const kept = (await w.store.months(KEY)).get(ym)!.g.findIndex((g) => g.u === x.g.u);
      const detail = (await w.store.details(KEY, [ym])).get(ym)![kept];
      expect(x.san).toHaveLength(x.g.n);
      expect(x.uci).toHaveLength(x.g.n);
      expect(x.san.slice(0, 8).join(' ')).toBe(x.g.p);
      expect(x.clk).toEqual(x.san.map((_, i) => (detail.cl[i] >= 0 ? detail.cl[i] / 10 : undefined)));
      expect(x.clk.some((c) => c !== undefined)).toBe(true);
      expect(x.opp).toEqual({ username: detail.o, rating: x.g.op });
    }
  });

  it('are read for a lookup that was stopped, from what it loaded', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advanceTo(NOW + 3000);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    const before = w.requests.length;
    const games = await asked(w, h, 5);
    expect(w.requests).toHaveLength(before);
    expect(games.map((x) => x.g.u)).toEqual(await newestLosses(w.store, KEY, 5));
  });

  it('are not read for a lookup that another lookup has replaced', async () => {
    const base = memoryStore();
    /** The accounts whose games' moves were read, in order. */
    const read: string[] = [];
    const store: Store = {
      ...base,
      details: (account, yms) => {
        read.push(account);
        return base.details(account, yms);
      },
    };
    const w = world({ chessCom: mockPlayers(API), store });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    await lookUp(w, h, 2, [onChessCom(P3000)]);
    read.length = 0;
    // The engine check of the report of lookup 1 asks, and so does the one of lookup 2.
    h.send({ type: 'moves', id: 1, req: 12, want: 5, f: ALL, now: w.clock.time });
    h.send({ type: 'moves', id: 2, req: 13, want: 5, f: ALL, now: w.clock.time });
    await w.clock.runAll();
    expect(answerTo(h, 12)).toEqual({ type: 'moves-error', req: 12, message: CHANGED });
    const newest = answerTo(h, 13);
    if (newest?.type !== 'moves') throw new Error(`The worker said ${JSON.stringify(newest)}`);
    expect(newest.games.map((x) => x.g.u)).toEqual(await newestLosses(w.store, K3000, 5));
    // Only the games of the lookup the page shows were read.
    expect(read).toEqual([K3000]);
  });

  it('are not sent for a lookup that another lookup replaces while they are being read', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    h.send({ type: 'moves', id: 1, req: 14, want: 5, f: ALL, now: w.clock.time });
    // Another career is opened before this browser has handed back the games' moves.
    h.send(open(2, [onChessCom(P3000)], w.clock.time));
    await w.clock.runAll();
    expect(answerTo(h, 14)).toEqual({ type: 'moves-error', req: 14, message: CHANGED });
  });

  it('are not sent for a lookup that is asked for again while they are being read, which carries on under its new number', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advanceTo(NOW + 3000);
    // The losses of the months in so far are asked for, and the same career is asked for again
    // before this browser has handed back their moves.
    h.send({ type: 'moves', id: 1, req: 15, want: 5, f: ALL, now: w.clock.time });
    h.send(open(2, [C300], w.clock.time));
    await w.clock.runAll();
    expect(answerTo(h, 15)).toEqual({ type: 'moves-error', req: 15, message: CHANGED });
    // Asked under the new number, they are sent.
    h.send({ type: 'moves', id: 2, req: 16, want: 5, f: ALL, now: w.clock.time });
    await w.clock.runAll();
    expect(answerTo(h, 16)).toMatchObject({ type: 'moves', req: 16 });
  });

  it('leave out a game whose moves this browser did not keep', async () => {
    const base = memoryStore();
    // The details of November could not be kept.
    const store: Store = {
      ...base,
      put: (account, ym, m, d) => base.put(account, ym, m, ym === '2026/11' ? [] : d),
    };
    const w = world({ chessCom: mockPlayers(API), store });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const all = await newestLosses(w.store, KEY, 100);
    const games = await asked(w, h, 100);
    const november = new Set((await w.store.months(KEY)).get('2026/11')!.g.map((g) => g.u));
    expect(games.map((x) => x.g.u)).toEqual(all.filter((u) => !november.has(u)));
    expect(all.some((u) => november.has(u))).toBe(true);
  });

  it('asked for before any lookup are answered with why', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    h.send({ type: 'moves', id: 1, req: 3, want: 5, f: ALL, now: NOW });
    await w.clock.runAll();
    expect(h.posted).toEqual([
      { at: NOW, m: { type: 'moves-error', req: 3, message: 'There is no report to check.' } },
    ]);
    expect(h.nows).toEqual([]);
  });

  it('that this browser cannot read are answered with why', async () => {
    const store: Store = {
      ...memoryStore(),
      details: () => Promise.reject(new Error('The database is closed.')),
    };
    const w = world({ chessCom: mockPlayers(API), store });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    h.send({ type: 'moves', id: 1, req: 4, want: 5, f: ALL, now: w.clock.time });
    await w.clock.runAll();
    expect(h.posted.at(-1)!.m).toEqual({ type: 'moves-error', req: 4, message: 'The database is closed.' });
  });
});

describe('every game of the career, for the career section', () => {
  type CareerAnswer = Extract<FromWorker, { type: 'career' }>;
  const answerTo = (h: Hosted, req: number): CareerAnswer => {
    const m = h.posted.map((p) => p.m).find((m) => m.type === 'career' && m.req === req);
    if (m?.type !== 'career') throw new Error(`The worker did not answer ${req}.`);
    return m;
  };
  const ask = async (w: World, h: Hosted, id: number, req: number): Promise<CareerAnswer> => {
    h.send({ type: 'career', id, req });
    await w.clock.runAll();
    return answerTo(h, req);
  };
  /** What the career section reads of a game: all of it but the opening, the first moves and the clocks. */
  const read = (g: GameRecord): unknown[] => [g.u, g.t, g.s, g.c, g.r, g.m, g.k, g.tc, g.ra, g.me, g.op, g.n];
  /** The games this browser keeps for an account, by address. */
  const keptGames = async (store: Store, key: string): Promise<Map<string, GameRecord>> =>
    new Map([...(await store.months(key)).values()].flatMap((m) => m.g).map((g) => [g.u, g]));

  it('are every game of the report showing, oldest first, with its filters and its clock, in rows the section reads back', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    const f = { ...ALL, cls: 'blitz', rated: true };
    await lookUp(w, h, 1, [C300], { f });
    const a = await ask(w, h, 1, 7);
    expect(a.f).toEqual(f);
    expect(a.now).toBe(NOW);
    expect(a.sample).toBe(false);
    expect(a.lack).toBeUndefined();
    // Every game, and not only those the filters keep: a rating's change is worked out from the
    // game before it in the same time class, which the filters may leave out.
    const { games, site } = readRows(a.games);
    const kept = await keptGames(w.store, KEY);
    expect(games).toHaveLength(300);
    expect(new Set(games.map((g) => g.u))).toEqual(new Set(kept.keys()));
    expect(games.map((g) => g.t)).toEqual(games.map((g) => g.t).sort((x, y) => x - y));
    for (const g of games) expect(read(g)).toEqual(read(kept.get(g.u)!));
    expect(new Set(games.map((g) => site.get(g)))).toEqual(new Set(['chess.com']));
    // Asked again, the same.
    expect((await ask(w, h, 1, 8)).games).toBe(a.games);
  });

  it('follow the filters and the clock of the report drawn again', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    const f = { ...ALL, per: '3m' };
    h.send({ type: 'view', id: 1, f, now: NOW + 60_000 });
    await w.clock.runAll();
    const a = await ask(w, h, 1, 9);
    expect(a.f).toEqual(f);
    expect(a.now).toBe(NOW + 60_000);
    expect(readRows(a.games).games).toHaveLength(300);
  });

  it('are none for a lookup that is not the newest, or whose report has not been drawn', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    // Before any lookup, as for a worker started again after failing: it does not hold the report.
    expect(await ask(w, h, 1, 3)).toEqual({ type: 'career', req: 3, games: '' });
    await lookUp(w, h, 1, [C300]);
    await lookUp(w, h, 2, [onChessCom('synthetic-player-3000-games')]);
    // A newer lookup has taken its place, and its own report asks for itself.
    expect(await ask(w, h, 1, 4)).toEqual({ type: 'career', req: 4, games: '', newer: true });
    // A lookup whose report has not been drawn yet.
    h.send(open(3, [C300], w.clock.time));
    h.send({ type: 'career', id: 3, req: 5 });
    await w.clock.advance(1);
    expect(answerTo(h, 5).games).toBe('');
    await w.clock.runAll();
    expect(readRows((await ask(w, h, 3, 6)).games).games).toHaveLength(300);
  });

  it('say where each was played, as the report does: the site of its account', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    await lookUp(w, h, 1, [C300, L800]);
    const { games, site } = readRows((await ask(w, h, 1, 11)).games);
    const onChess = await keptGames(w.store, KEY);
    const onLichess = await keptGames(w.store, LKEY);
    expect(games).toHaveLength(onChess.size + onLichess.size);
    for (const g of games)
      expect([g.u, site.get(g)]).toEqual([g.u, onChess.has(g.u) ? 'chess.com' : 'Lichess']);
    expect(games.filter((g) => onLichess.has(g.u))).toHaveLength(onLichess.size);
  });

  it('are none for a career with months missing, which says what it lacks', async () => {
    // Two months that fail every time.
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('synthetic-two-months-fail')]);
    expect(await ask(w, h, 1, 1)).toEqual({
      type: 'career',
      req: 1,
      games: '',
      lack: { months: 2, stale: 0, gone: 0, unknown: false },
    });
    // Stopped part of the way: December to September are in.
    const s = world({ chessCom: mockPlayers(API), latency: 500 });
    const stopped = s.host();
    stopped.send(open(1, [C300], NOW));
    await s.clock.advanceTo(NOW + 3000);
    stopped.send({ type: 'stop', id: 1 });
    await s.clock.runAll();
    expect(reports(stopped.posted).at(-1)!.final).toBe(true);
    expect((await ask(s, stopped, 1, 2)).lack).toEqual({ months: 8, stale: 0, gone: 0, unknown: false });
    // Stopped before the list of months came: how many are missing is not known.
    const e = world({ chessCom: mockPlayers(API), latency: 500 });
    const early = e.host();
    await lookUp(e, early, 1, [C300]);
    early.send(open(2, [C300, onChessCom('synthetic-player-3000-games')], e.clock.time));
    await e.clock.advance(600);
    early.send({ type: 'stop', id: 2 });
    await e.clock.runAll();
    expect((await ask(e, early, 2, 3)).lack).toMatchObject({ unknown: true });
    // A month chess.com no longer has.
    const g = world({
      chessCom: [like300('gone-player', (what, m) => (what === 'month' && m === '2026/09' ? 410 : null))],
    });
    const gone = g.host();
    await lookUp(g, gone, 1, [onChessCom('gone-player')]);
    expect((await ask(g, gone, 1, 4)).lack).toEqual({ months: 0, stale: 0, gone: 1, unknown: false });
    // An account with no such player has nothing more to send: the rest is the whole career.
    const n = world({ chessCom: mockPlayers(API) });
    const none = n.host();
    await lookUp(n, none, 1, [C300, onChessCom('no-such-player-here')]);
    const whole = await ask(n, none, 1, 5);
    expect(whole.lack).toBeUndefined();
    expect(readRows(whole.games).games).toHaveLength(300);
  });

  it('are the rest of the career when an account has nothing more to send: closed, with no games, or no such player', async () => {
    const w = world({ chessCom: mockPlayers(API), lichess: lichessPlayers() });
    const h = w.host();
    const others = [
      onLichess('synthetic-lichess-closed'),
      onChessCom('synthetic-no-games-yet'),
      onLichess('no-such-player-here'),
    ];
    for (const [i, other] of others.entries()) {
      await lookUp(w, h, i + 1, [C300, other]);
      const a = await ask(w, h, i + 1, i + 1);
      expect([other.name, a.lack]).toEqual([other.name, undefined]);
      expect(readRows(a.games).games).toHaveLength(300);
    }
  });

  it('count each month once, however many accounts lack it', async () => {
    const failing = (what: string, m: string | null): number | null =>
      what === 'month' && (m === '2026/06' || m === '2026/09') ? 500 : null;
    const w = world({ chessCom: [...mockPlayers(API), like300('fails-too', failing)] });
    const h = w.host();
    await lookUp(w, h, 1, [onChessCom('synthetic-two-months-fail'), onChessCom('fails-too')]);
    expect((await ask(w, h, 1, 1)).lack).toEqual({ months: 2, stale: 0, gone: 0, unknown: false });
  });

  it('are none while games still arrive, and what is missing is not known yet', async () => {
    const w = world({ chessCom: mockPlayers(API), latency: 500 });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    while (!reports(h.posted).length) expect(await w.clock.step()).toBe(true);
    expect(reports(h.posted)[0].final).toBe(false);
    // The page asks only once loading has ended. Asked sooner, the worker sends nothing to draw.
    h.send({ type: 'career', id: 1, req: 1 });
    expect(answerTo(h, 1)).toMatchObject({ games: '', lack: { unknown: true } });
  });

  it('are none on a later visit until each month this browser kept unfinished has come whole again', async () => {
    let fail = false;
    const name = 'kept-player';
    const acct = onChessCom(name);
    const december = `/player/${name}/games/2026/12`;
    const w = world({
      chessCom: [like300(name, (what, m) => (fail && what === 'month' && m === '2026/12' ? 404 : null))],
      latency: 500,
    });
    // The first visit has every month, and keeps December unfinished, for it is still being played.
    const first = w.host();
    await lookUp(w, first, 1, [acct]);
    expect((await ask(w, first, 1, 1)).lack).toBeUndefined();
    expect((await w.store.months(`chess.com:${name}`)).get('2026/12')).toMatchObject({ done: false });
    // Reloaded, and December fails this time: what this browser kept of it may lack games since.
    fail = true;
    const failed = w.host();
    await lookUp(w, failed, 1, [acct]);
    expect(reports(failed.posted).at(-1)).toMatchObject({ final: true, games: 300 });
    expect((await ask(w, failed, 1, 2)).lack).toEqual({ months: 1, stale: 0, gone: 0, unknown: false });
    fail = false;
    // Reloaded, and stopped once the list of months has come, before December has come again.
    const from = w.requests.length;
    const stopped = w.host();
    stopped.send(open(1, [acct], w.clock.time));
    while (!paths(w.requests, from).includes(december)) expect(await w.clock.step()).toBe(true);
    stopped.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(reports(stopped.posted).at(-1)).toMatchObject({ final: true, games: 300 });
    expect((await ask(w, stopped, 1, 3)).lack).toEqual({ months: 0, stale: 1, gone: 0, unknown: false });
    // "Resume": December comes whole, and the career with it.
    await lookUp(w, stopped, 2, [acct]);
    const whole = await ask(w, stopped, 2, 4);
    expect(whole.lack).toBeUndefined();
    expect(readRows(whole.games).games).toHaveLength(300);
  });

  it('are none on a later visit stopped before the list of months came, though every month kept was finished', async () => {
    const name = 'quiet-player';
    const acct = onChessCom(name);
    const w = world({ chessCom: [like300(name)], latency: 500 });
    // A first visit in January, when every month of the career is finished, December's too.
    await w.clock.advanceTo(Date.UTC(2027, 0, 10));
    const first = w.host();
    await lookUp(w, first, 1, [acct]);
    expect([...(await w.store.months(`chess.com:${name}`)).values()].every((m) => m.done)).toBe(true);
    expect((await ask(w, first, 1, 1)).lack).toBeUndefined();
    // Reloaded, and stopped as soon as chess.com is asked anything: the player may have played since.
    const from = w.requests.length;
    const h = w.host();
    h.send(open(1, [acct], w.clock.time));
    while (!paths(w.requests, from).length) expect(await w.clock.step()).toBe(true);
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(paths(w.requests, from)).toEqual([`/player/${name}`]);
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 300 });
    expect((await ask(w, h, 1, 2)).lack).toEqual({ months: 0, stale: 0, gone: 0, unknown: true });
  });

  it('of an account that is no longer there are judged by the list of months this browser kept', async () => {
    let gone = false;
    const name = 'leaving-player';
    const acct = onChessCom(name);
    const leaving = (): World =>
      world({ chessCom: [like300(name, (what) => (gone && what === 'profile' ? 404 : null))] });
    // Kept the same day: December, kept unfinished, will not come again.
    gone = false;
    const w = leaving();
    await lookUp(w, w.host(), 1, [acct]);
    gone = true;
    const h = w.host();
    await lookUp(w, h, 1, [acct]);
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 300 });
    expect((await ask(w, h, 1, 1)).lack).toEqual({ months: 0, stale: 1, gone: 0, unknown: false });
    // Kept in January, when every month was finished: the career is whole.
    gone = false;
    const later = leaving();
    await later.clock.advanceTo(Date.UTC(2027, 0, 10));
    await lookUp(later, later.host(), 1, [acct]);
    gone = true;
    const again = later.host();
    await lookUp(later, again, 1, [acct]);
    const whole = await ask(later, again, 1, 2);
    expect(whole.lack).toBeUndefined();
    expect(readRows(whole.games).games).toHaveLength(300);
  });

  it('are chess.com’s in the sample report, whose addresses name no site', async () => {
    const w = world();
    const h = w.sampleHost();
    await lookUp(w, h, 1, [onChessCom('sample player')]);
    const answer = await ask(w, h, 1, 12);
    expect(answer.sample).toBe(true);
    const { games, site } = readRows(answer.games);
    expect(games.length).toBeGreaterThan(2000);
    // The sample's games link nowhere, so their addresses cannot say where they were played.
    expect(new Set(games.map((g) => filePool(g.u)))).toEqual(new Set(['file']));
    expect(new Set(games.map((g) => site.get(g)))).toEqual(new Set(['chess.com']));
  });
});

describe('a PGN file', () => {
  /** A game between two players, ended on `day` ("YYYY.MM.DD"), in 16 plies. */
  const pgnGame = (n: number, white: string, black: string, result: string, day: string): string =>
    [
      '[Event "Live Chess"]',
      '[Site "Chess.com"]',
      `[Date "${day}"]`,
      `[White "${white}"]`,
      `[Black "${black}"]`,
      `[Result "${result}"]`,
      `[UTCDate "${day}"]`,
      '[UTCTime "10:00:00"]',
      '[TimeControl "300"]',
      `[EndDate "${day}"]`,
      '[EndTime "10:10:00"]',
      `[Link "https://www.chess.com/game/live/${n}"]`,
      '',
      `1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6 4. Ng5 d5 5. exd5 Nxd5 6. Nxf7 Kxf7 7. Qf3+ Ke6 8. Nc3 Nb4 ${result}`,
      '',
      '',
    ].join('\n');
  const TWO =
    pgnGame(1, 'Someone', 'Other', '1-0', '2026.11.05') + pgnGame(2, 'Other', 'Someone', '1-0', '2026.11.06');

  async function read(w: World, h: Hosted, text: string, name: string, id = 1): Promise<Account | null> {
    h.send({ type: 'file', id, file: w.file(text, name), now: w.clock.time });
    await w.clock.runAll();
    const m = h.posted.at(-1)!.m;
    if (m.type !== 'file') throw new Error(`The worker said ${m.type}.`);
    return m.account;
  }

  it('hands the career section each game with the site its address names, as the report reads it', async () => {
    const w = world();
    const h = w.host();
    const none = pgnGame(3, 'Someone', 'Other', '0-1', '2026.11.07').replace(/\[Link "[^"]*"\]\n/, '');
    const account = (await read(w, h, TWO + none, 'games.pgn'))!;
    await lookUp(w, h, 2, [account]);
    h.send({ type: 'career', id: 2, req: 1 });
    await w.clock.runAll();
    const m = h.posted.at(-1)!.m;
    if (m.type !== 'career') throw new Error(`The worker said ${m.type}.`);
    const { games, site } = readRows(m.games);
    expect(games.map((g) => [g.u.slice(0, 4), site.get(g)])).toEqual([
      ['http', 'chess.com'],
      ['http', 'chess.com'],
      ['pgn:', 'file'],
    ]);
  });

  it('is read in the worker, saying how far it has got, and the account its games are kept under is given back', async () => {
    const w = world();
    const h = w.host();
    const account = await read(w, h, TWO, 'games.pgn');
    expect(account).toEqual({ site: 'file', name: expect.stringMatching(/^[0-9a-f]{16}$/) as unknown });
    expect(strips(h.posted).map((s) => [s.title, s.line, s.say])).toEqual([
      ['Reading games.pgn', '0% read', 'Reading games.pgn.'],
      ['Reading games.pgn', '50% read', ''],
      ['Reading games.pgn', '100% read', ''],
    ]);
    expect(strips(h.posted)[0].note).toBe(
      'The file is read in this browser. Nothing in it is sent anywhere.',
    );
    expect(h.posted.at(-1)!.m).toEqual({ type: 'file', id: 1, account, message: '' });
    expect(await gamesIn(w.store, `file:${account!.name}`)).toBe(2);
    expect(w.requests).toEqual([]);
  });

  it('opened as a career is drawn from this browser at once, and no site is asked', async () => {
    const w = world();
    const h = w.host();
    const account = (await read(w, h, TWO, 'games.pgn'))!;
    await lookUp(w, h, 2, [account]);
    expect(w.requests).toEqual([]);
    expect(strips(h.posted, 2)[0].line).toBe('Reading the games…');
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 2, at: NOW });
    expect(plain(reports(h.posted, 2).at(-1)!.who)).toContain('From games.pgn');
    expect(strips(h.posted, 2).at(-1)).toMatchObject({
      phase: 'done',
      title: 'All games are in',
      line: '2 games from 2026.',
      say: 'Report ready: 2 games.',
    });
  });

  it('of a single game says "1 game", not "1 games"', async () => {
    const w = world();
    const h = w.host();
    const account = (await read(w, h, pgnGame(1, 'Someone', 'Other', '1-0', '2026.11.05'), 'one.pgn'))!;
    await lookUp(w, h, 2, [account]);
    expect(strips(h.posted, 2).flatMap((s) => (s.say ? [s.say] : []))).toEqual([
      'First report: 1 game so far.',
      'Report ready: 1 game.',
    ]);
    expect(strips(h.posted, 2).at(-1)).toMatchObject({
      title: 'All games are in',
      line: '1 game from 2026.',
    });
  });

  it.each([
    ['one game', 1, '1 game in games.pgn was played by others, so it is left out.'],
    ['two games', 2, '2 games in games.pgn were played by others, so they are left out.'],
  ])('says how many of its games were played by others: %s', async (_n, others, said) => {
    // Someone plays in three games, more than anyone else, so the file is theirs.
    let text = TWO + pgnGame(3, 'Someone', 'Third', '0-1', '2026.11.07');
    for (let i = 0; i < others; i++) text += pgnGame(10 + i, 'Fourth', 'Fifth', '1-0', '2026.11.08');
    const w = world();
    const h = w.host();
    const account = (await read(w, h, text, 'games.pgn'))!;
    await lookUp(w, h, 2, [account]);
    expect(warning(reports(h.posted, 2).at(-1)!)).toBe(said);
  });

  it.each([
    ['nothing at all', '', 'That file is empty.'],
    [
      'no names',
      '1. e4 e5 1-0\n',
      "The games in that file don't name their players, so there is no telling whose they are.",
    ],
  ])('with %s in it is answered with why', async (_what, text, message) => {
    const w = world();
    const h = w.host();
    expect(await read(w, h, text, 'odd.pgn')).toBeNull();
    expect(h.posted.at(-1)!.m).toEqual({ type: 'file', id: 1, account: null, message });
  });

  it('is stopped by a stop, which it says', async () => {
    // Over two megabytes, read a megabyte at a time.
    let text = '';
    for (let i = 0; text.length < 2.5 * 2 ** 20; i++)
      text += pgnGame(i, 'Someone', `Other${i}`, '1-0', '2026.11.05');
    const w = world();
    const h = w.host();
    h.send({ type: 'file', id: 1, file: w.file(text, 'big.pgn'), now: NOW });
    await w.clock.step();
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(h.posted.at(-1)!.m).toEqual({ type: 'file', id: 1, account: null, message: 'Stopped.' });
    expect(strips(h.posted).at(-1)!.line).not.toBe('100% read');
  });

  /** A file of over two megabytes, read a megabyte at a time. */
  const big = (): string => {
    let text = '';
    for (let i = 0; text.length < 2.5 * 2 ** 20; i++)
      text += pgnGame(i, 'Someone', `Other${i}`, '1-0', '2026.11.05');
    return text;
  };
  const filesSaid = (h: Hosted): unknown[] => h.posted.flatMap(({ m }) => (m.type === 'file' ? [m] : []));

  it('read to add to a report is not stopped by a stop of that report’s lookup', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    h.send({ type: 'file', id: 2, file: w.file(big(), 'big.pgn'), now: NOW });
    await w.clock.step();
    h.send({ type: 'stop', id: 1 });
    await w.clock.runAll();
    expect(filesSaid(h)).toEqual([
      { type: 'file', id: 2, account: { site: 'file', name: expect.any(String) as unknown }, message: '' },
    ]);
    expect(strips(h.posted, 1).at(-1)).toMatchObject({ phase: 'stopped' });
  });

  it('is stopped by a lookup that starts while it is read', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    h.send({ type: 'file', id: 1, file: w.file(big(), 'big.pgn'), now: NOW });
    await w.clock.step();
    h.send(open(2, [C300], NOW));
    await w.clock.runAll();
    expect(filesSaid(h)).toEqual([{ type: 'file', id: 1, account: null, message: 'Stopped.' }]);
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 300 });
  });

  it('beside a chess.com account is one career, and only chess.com is asked', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    const account = (await read(w, h, TWO, 'games.pgn'))!;
    await lookUp(w, h, 2, [account, C300]);
    expect(paths(w.requests)).toEqual(askedFor(P300, MONTHS));
    expect(reports(h.posted, 2).at(-1)).toMatchObject({ final: true, games: 302 });
    expect(strips(h.posted, 2)[0].title).toBe('Loading games for a PGN file and synthetic-player-300-games');
  });

  it('alone, in a browser that keeps nothing, says nothing of downloading its games again: they were never downloaded', async () => {
    const w = world({ store: memoryStore() });
    const h = w.host();
    const account = (await read(w, h, TWO, 'games.pgn'))!;
    await lookUp(w, h, 2, [account]);
    const all = reports(h.posted, 2);
    expect(all.at(-1)).toMatchObject({ final: true, games: 2 });
    expect(all.filter((r) => r.body.includes('id="not-kept"'))).toEqual([]);
  });

  it('beside a chess.com account, in a browser that keeps nothing, says that the next visit downloads the games again', async () => {
    const w = world({ chessCom: mockPlayers(API), store: memoryStore() });
    const h = w.host();
    const account = (await read(w, h, TWO, 'games.pgn'))!;
    await lookUp(w, h, 2, [account, C300]);
    expect(reports(h.posted, 2).at(-1)!.body).toContain(
      `<p class="warn" id="not-kept">This browser isn't keeping these games, so the next visit downloads them again.</p>`,
    );
  });

  /** Move the clock on until the host has said what became of the file read under `id`. */
  async function fileSaid(w: World, h: Hosted, id: number): Promise<Account | null> {
    const said = (): FromWorker | undefined => h.posted.find(({ m }) => m.type === 'file' && m.id === id)?.m;
    for (let i = 0; i < 1000 && !said(); i++) await w.clock.step();
    const m = said();
    if (m?.type !== 'file') throw new Error(`The file read under ${id} was never answered.`);
    return m.account;
  }

  it('read again, under another name, while a report that has it loads, leaves that report loading with the file in it, under its new name', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    h.send(open(1, [C300], NOW));
    await w.clock.advance(250);
    // The file is added to the report while its other account loads.
    h.send({ type: 'file', id: 2, file: w.file(TWO, 'games.pgn'), now: w.clock.time });
    const account = (await fileSaid(w, h, 2))!;
    const from = w.requests.length;
    h.send(open(3, [C300, account], w.clock.time));
    await w.clock.advance(250);
    expect(strips(h.posted, 3).at(-1)).toMatchObject({ phase: 'loading' });
    // The same games again, under another name, while the chess.com account still loads. The line
    // above the report goes on being sent before the page has heard of the file.
    h.send({ type: 'file', id: 4, file: w.file(TWO, 'again.pgn'), now: w.clock.time });
    expect(await fileSaid(w, h, 4)).toEqual(account);
    await w.clock.advance(STRIP_MS);
    // The page opens the same career, which carries on.
    h.send(open(5, [C300, account], w.clock.time));
    await w.clock.runAll();
    expect(h.posted.filter(({ m }) => m.type === 'error')).toEqual([]);
    expect(reports(h.posted, 5).at(-1)).toMatchObject({ final: true, games: 302 });
    expect(plain(reports(h.posted, 5).at(-1)!.who)).toContain('in again.pgn');
    expect(strips(h.posted, 5).at(-1)).toMatchObject({ phase: 'done', say: 'Report ready: 302 games.' });
    // The lookup of the career carried on: since the file was added, chess.com has been asked for
    // nothing twice.
    const since = paths(w.requests, from);
    expect(since.length).toBeGreaterThan(3);
    expect(new Set(since).size).toBe(since.length);
  });

  it('read again in a report that said its games were not in this browser, brings them into the report', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    // A link to a report of an account and a file, opened in a browser that has not read the file.
    const account = (await read(w, w.host(), TWO, 'games.pgn'))!;
    await w.store.drop([`file:${account.name}`]);
    const h = w.host();
    await lookUp(w, h, 1, [C300, account]);
    const absent = "The games of a PGN file aren't in this browser. Add the file again to see them.";
    expect(reports(h.posted, 1).at(-1)).toMatchObject({ final: true, games: 300 });
    expect(warning(reports(h.posted, 1).at(-1)!)).toContain(absent);
    // The career section is not drawn without the file's games.
    h.send({ type: 'career', id: 1, req: 9 });
    await w.clock.runAll();
    expect(h.posted.at(-1)!.m).toMatchObject({ type: 'career', games: '', lack: { unknown: true } });
    // The visitor adds the file to the report, and the page opens the same career again.
    expect(await read(w, h, TWO, 'games.pgn', 2)).toEqual(account);
    await lookUp(w, h, 3, [C300, account]);
    expect(reports(h.posted, 3).at(-1)).toMatchObject({ final: true, games: 302 });
    expect(warning(reports(h.posted, 3).at(-1)!)).not.toContain("aren't in this browser");
    expect(plain(reports(h.posted, 3).at(-1)!.who)).toContain('in games.pgn');
    expect(strips(h.posted, 3).at(-1)).toMatchObject({ phase: 'done', note: '' });
  });
});

describe('accounts dropped from the recent list', () => {
  /** Keep a month and the account's entry, as an earlier lookup would have. */
  async function keep(store: Store, account: string): Promise<void> {
    await store.put(account, '2026/11', { g: [], v: 0, x: 0, done: true, at: NOW }, []);
    await store.putAccount(account, { profile: { username: account }, at: NOW, plan: ['2026/11'] });
  }

  /** Whether the store still keeps anything for an account. */
  const kept = async (store: Store, account: string): Promise<boolean> =>
    (await store.months(account)).size > 0 ||
    (await store.details(account, ['2026/11'])).size > 0 ||
    (await store.account(account)) !== undefined;

  it('have everything this browser kept for them deleted', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    for (const k of ['chess.com:first-gone', 'lichess:second-gone']) await keep(w.store, k);
    expect(await kept(w.store, 'chess.com:first-gone')).toBe(true);
    const said = h.posted.length;
    h.send({ type: 'drop', keys: ['chess.com:first-gone', 'lichess:second-gone'] });
    await w.clock.runAll();
    expect(await kept(w.store, 'chess.com:first-gone')).toBe(false);
    expect(await kept(w.store, 'lichess:second-gone')).toBe(false);
    expect(h.posted).toHaveLength(said);
  });

  it('are deleted even when no lookup came first', async () => {
    const w = world();
    const h = w.host();
    await keep(w.store, 'chess.com:gone');
    h.send({ type: 'drop', keys: ['chess.com:gone'] });
    await w.clock.runAll();
    expect(await kept(w.store, 'chess.com:gone')).toBe(false);
    expect(h.posted).toEqual([]);
  });

  it('never include the career showing, whose report can still be drawn in full', async () => {
    const w = world({ chessCom: mockPlayers(API) });
    const h = w.host();
    await lookUp(w, h, 1, [C300]);
    await keep(w.store, 'chess.com:gone');
    h.send({ type: 'drop', keys: [KEY, 'chess.com:gone'] });
    await w.clock.runAll();
    expect((await w.store.months(KEY)).size).toBe(12);
    expect(await w.store.account(KEY)).toBeDefined();
    expect(await kept(w.store, 'chess.com:gone')).toBe(false);
    h.send({ type: 'view', id: 1, f: ALL, now: w.clock.time });
    expect(reports(h.posted).at(-1)).toMatchObject({ final: true, games: 300 });
  });
});

describe('the sample report', () => {
  it('is written on the spot through the chess.com source, says so while it builds, and offers no way to add an account', async () => {
    const w = world();
    const h = w.sampleHost();
    await lookUp(w, h, 1, [onChessCom('sample player')]);
    const loading = strips(h.posted).filter((s) => s.phase === 'loading');
    expect(loading[0]).toMatchObject({ title: 'Building the sample report', line: 'Writing the games…' });
    expect(loading.every((s) => s.note.endsWith('Nothing is downloaded from chess.com.'))).toBe(true);
    expect(w.requests.every((r) => r.url.startsWith(`${API}/player/sample%20player`))).toBe(true);
    const last = reports(h.posted).at(-1)!;
    expect(last.final).toBe(true);
    expect(last.who).not.toContain('id="add-open"');
    expect(strips(h.posted).at(-1)).toMatchObject({ phase: 'done' });
    // A real career's report offers one.
    const real = world({ chessCom: mockPlayers(API) });
    const mine = real.host();
    await lookUp(real, mine, 1, [C300]);
    expect(reports(mine.posted).at(-1)!.who).toContain('id="add-open"');
  });

  it('is written afresh for the clock of each lookup', async () => {
    const w = world();
    const h = w.sampleHost();
    await lookUp(w, h, 1, [onChessCom('sample player')]);
    await w.clock.advance(7 * 86400 * 1000);
    await lookUp(w, h, 2, [onChessCom('sample player')]);
    expect(h.nows).toEqual([NOW, NOW + 7 * 86400 * 1000]);
    const [a, b] = [reports(h.posted, 1).at(-1)!, reports(h.posted, 2).at(-1)!];
    expect(b.games).toBe(a.games);
  });
});

describe('a message that is not for the host', () => {
  it('"gone", which the loader worker answers itself, changes nothing here', async () => {
    const w = world();
    const h = w.host();
    h.send({ type: 'gone', tabs: ['a-tab'] });
    await w.clock.runAll();
    expect(h.posted).toEqual([]);
    expect(h.nows).toEqual([]);
  });
});
