// Loading a player: what is asked for and in what order, what is kept, and what comes back.

import { describe, expect, it } from 'vitest';
import type { ArchiveGame, Profile } from '../../../src/core/types.ts';
import { noCache, SCHEMA, type CachedMonth, type MonthCache } from '../../../src/data/cache.ts';
import { loadMoves, loadPlayer, type LoaderDeps, type Progress } from '../../../src/data/loader.ts';
import type { MockPlayer } from '../../../src/fixtures/mock-api.ts';
import { FIXTURE_NOW } from '../../../src/fixtures/standard.ts';
import { API, standardPlayer } from '../../support/archives.ts';
import { mockNet, reply, scripted, type Scripted } from '../../support/net.ts';

const USER = 'someone';
const PLAYER = `${API}/player/${USER}`;
const NOW = Date.UTC(2026, 11, 13, 12);

/** A cache in memory that writes down what was asked of it. */
function memoryCache(
  held: Record<string, CachedMonth> = {},
): MonthCache & { asked: string[][]; puts: string[] } {
  const store = new Map(Object.entries(held));
  const asked: string[][] = [];
  const puts: string[] = [];
  return {
    asked,
    puts,
    getMany: (keys) => {
      asked.push([...keys]);
      return Promise.resolve(new Map(keys.filter((k) => store.has(k)).map((k) => [k, store.get(k)!])));
    },
    put: (key, value) => {
      puts.push(key);
      store.set(key, value);
      return Promise.resolve();
    },
    drop: () => Promise.resolve(),
  };
}

const game = (n: number, month: string, over: Partial<ArchiveGame> = {}): ArchiveGame => ({
  url: `https://www.chess.com/game/live/${n}`,
  pgn: `[UTCDate "${month.replace('/', '.')}.05"]\n[UTCTime "10:00:00"]\n\n1. e4 e5 2. Nf3 Nc6 1-0`,
  tcn: 'mC0Kgv5Q',
  end_time: Date.UTC(+month.slice(0, 4), +month.slice(5) - 1, 5, 10, 10) / 1000 + n,
  time_class: 'blitz',
  time_control: '300',
  rated: true,
  rules: 'chess',
  white: { username: 'Someone', rating: 1200, result: 'win' },
  black: { username: `opponent-${n}`, rating: 1190, result: 'resigned' },
  ...over,
});

/** An account written out by hand: months and their games. */
function account(
  months: Record<string, ArchiveGame[]>,
  profile: Profile = { username: 'Someone' },
): Scripted {
  return scripted((url) => {
    if (url === PLAYER) return reply(200, profile);
    if (url === `${PLAYER}/games/archives`)
      return reply(200, { archives: Object.keys(months).map((m) => `${PLAYER}/games/${m}`) });
    const m = url.slice(`${PLAYER}/games/`.length);
    return m in months ? reply(200, { games: months[m] }) : reply(404);
  });
}

const deps = (s: Scripted, cache: MonthCache = noCache, clock: () => number = () => 0): LoaderDeps => ({
  net: s.net,
  cache,
  api: API,
  clock,
});
const load = (
  s: Scripted,
  cache: MonthCache = noCache,
  progress: Progress[] = [],
  stop = new AbortController(),
): ReturnType<typeof loadPlayer> =>
  loadPlayer(USER, NOW, deps(s, cache), stop.signal, (p) => progress.push(p));

describe('loading a player', () => {
  it('asks for the profile, the list of months, and the months newest first', async () => {
    const s = account({
      '2026/09': [game(1, '2026/09')],
      '2026/10': [game(2, '2026/10')],
      '2026/11': [game(3, '2026/11')],
    });
    const r = await load(s);
    expect(s.asked).toEqual([
      PLAYER,
      `${PLAYER}/games/archives`,
      `${PLAYER}/games/2026/11`,
      `${PLAYER}/games/2026/10`,
      `${PLAYER}/games/2026/09`,
    ]);
    expect(r.profile).toEqual({ username: 'Someone' });
    // The games come back oldest first, whatever order the months arrived in.
    expect(r.games.map((g) => g.u.split('/').pop())).toEqual(['1', '2', '3']);
    expect(r.variants).toBe(0);
    expect(r.failed).toEqual([]);
  });

  it("counts variant games and leaves them out, with games that are not the player's", async () => {
    const s = account({
      '2026/11': [
        game(1, '2026/11'),
        game(2, '2026/11', { rules: 'chess960' }),
        game(3, '2026/11', { rules: 'kingofthehill' }),
        game(4, '2026/11', { white: { username: 'another', result: 'win' } }),
        game(5, '2026/11', { white: { username: 'Someone', result: 'aborted' } }),
      ],
    });
    const r = await load(s);
    expect(r.games).toHaveLength(1);
    expect(r.variants).toBe(2);
  });

  it('keeps a game once when two months hold it', async () => {
    const twice = game(7, '2026/10');
    const r = await load(account({ '2026/10': [twice], '2026/11': [twice, game(8, '2026/11')] }));
    expect(r.games.map((g) => g.u.split('/').pop())).toEqual(['7', '8']);
  });

  it('never has more than four requests out at once', async () => {
    const months = Object.fromEntries(
      Array.from({ length: 12 }, (_, i) => {
        const m = `2025/${String(i + 1).padStart(2, '0')}`;
        return [m, [game(i, m)]];
      }),
    );
    let out = 0;
    let most = 0;
    const inner = account(months);
    const s = scripted(async (url) => {
      out++;
      most = Math.max(most, out);
      // Let every other request that is ready to go, go.
      await new Promise((r) => setTimeout(r, 1));
      out--;
      return inner.net.fetch(url, {});
    });
    const r = await load(s);
    expect(r.games).toHaveLength(12);
    expect(most).toBe(4);
  });

  it('reports progress: first what the cache held, last when every month is in', async () => {
    const progress: Progress[] = [];
    const s = account({
      '2026/10': [game(1, '2026/10'), game(2, '2026/10')],
      '2026/11': [game(3, '2026/11')],
    });
    await load(s, noCache, progress);
    expect(progress[0]).toEqual({
      name: 'Someone',
      games: 0,
      done: 0,
      total: 2,
      label: undefined,
      cached: 0,
    });
    expect(progress.at(-1)).toEqual({
      name: 'Someone',
      games: 3,
      done: 2,
      total: 2,
      label: 'Oct 2026',
      cached: 0,
    });
  });

  it('shows the name that was typed when the profile gives none', async () => {
    const progress: Progress[] = [];
    await load(account({ '2026/11': [game(1, '2026/11')] }, {}), noCache, progress);
    expect(progress[0].name).toBe(USER);
  });

  it('says how long the months took', async () => {
    let t = 1000;
    const s = account({ '2026/11': [game(1, '2026/11')] });
    const r = await loadPlayer(
      USER,
      NOW,
      deps(s, noCache, () => (t += 250)),
      new AbortController().signal,
      () => {
        /* not about progress */
      },
    );
    expect(r.seconds).toBeGreaterThan(0);
    expect(Number.isFinite(r.seconds)).toBe(true);
  });
});

describe('the cache', () => {
  const months = {
    '2026/10': [game(1, '2026/10')],
    '2026/11': [game(2, '2026/11')],
    '2026/12': [game(3, '2026/12')],
  };

  it('is asked for the finished months only, and given each one that had to be downloaded', async () => {
    const s = account(months);
    const cache = memoryCache();
    await load(s, cache);
    // 13 December 2026: October and November are finished, December is not.
    expect(cache.asked).toEqual([[`${USER}|2026/10`, `${USER}|2026/11`]]);
    expect(cache.puts.sort()).toEqual([`${USER}|2026/10`, `${USER}|2026/11`]);
  });

  it('saves a download: a month it holds is not asked for again', async () => {
    const s = account(months);
    const held = { s: SCHEMA, g: [], v: 4 };
    const cache = memoryCache({ [`${USER}|2026/10`]: held });
    const progress: Progress[] = [];
    const r = await load(s, cache, progress);
    expect(s.asked.slice(2)).toEqual([`${PLAYER}/games/2026/12`, `${PLAYER}/games/2026/11`]);
    expect(cache.puts).toEqual([`${USER}|2026/11`]);
    // The stored month's count of variant games is the one that is used.
    expect(r.variants).toBe(4);
    expect(r.games).toHaveLength(2);
    expect(progress[0]).toMatchObject({ done: 1, total: 3, cached: 1 });
  });

  it('writes a month as the format number, the records and the count of variants', async () => {
    const s = account({ '2026/10': [game(1, '2026/10'), game(2, '2026/10', { rules: 'chess960' })] });
    const store: Record<string, CachedMonth> = {};
    const cache: MonthCache = {
      getMany: () => Promise.resolve(new Map()),
      put: (k, v) => {
        store[k] = v;
        return Promise.resolve();
      },
      drop: () => Promise.resolve(),
    };
    const r = await load(s, cache);
    expect(store).toEqual({ [`${USER}|2026/10`]: { s: 3, g: r.games, v: 1 } });
  });

  it('goes by the moment the list of months arrived, which can be in a later month than the click', async () => {
    // The visitor clicked one second before midnight on 2 December. The list took two seconds.
    const clicked = Date.UTC(2026, 11, 2, 23, 59, 59);
    let t = 0;
    const s = account(months);
    const cache = memoryCache();
    await loadPlayer(
      USER,
      clicked,
      deps(s, cache, () => (t += 1000)),
      new AbortController().signal,
      () => {
        /* not about progress */
      },
    );
    // By then it was 3 December, and November could be kept.
    expect(cache.asked[0]).toEqual([`${USER}|2026/10`, `${USER}|2026/11`]);
  });
});

describe('when loading goes wrong', () => {
  const failure = async (p: Promise<unknown>): Promise<Error> => {
    try {
      await p;
    } catch (e) {
      return e as Error;
    }
    throw new Error('It did not fail.');
  };

  it('says so when chess.com does not know the name', async () => {
    const s = scripted(() => reply(404));
    const e = await failure(load(s));
    expect(e.message).toBe(`There's no chess.com player called "someone". Check the spelling and try again.`);
    expect(s.asked).toEqual([PLAYER]);
  });

  it('says so when the player has finished no games', async () => {
    expect((await failure(load(account({})))).message).toBe(
      "Someone hasn't finished any games on chess.com yet.",
    );
  });

  it('says so when no game is standard chess', async () => {
    const s = account({ '2026/11': [game(1, '2026/11', { rules: 'chess960' })] });
    expect((await failure(load(s))).message).toBe('No standard chess games found for Someone.');
  });

  it('leaves out a month that cannot be loaded, and says which', async () => {
    const inner = account({
      '2026/09': [game(1, '2026/09')],
      '2026/10': [game(2, '2026/10')],
      '2026/11': [game(3, '2026/11')],
    });
    const s = scripted((url) => (/2026\/(09|11)$/.test(url) ? reply(403) : inner.net.fetch(url, {})));
    const cache = memoryCache();
    const r = await load(s, cache);
    expect(r.failed).toEqual(['2026/09', '2026/11']);
    expect(r.games.map((g) => g.u.split('/').pop())).toEqual(['2']);
    // A month that failed is not stored as if it had no games.
    expect(cache.puts).toEqual([`${USER}|2026/10`]);
  });

  it('stops when it is told to, and asks for nothing more', async () => {
    const stop = new AbortController();
    const inner = account({ '2026/10': [game(1, '2026/10')], '2026/11': [game(2, '2026/11')] });
    const s = scripted((url) => {
      if (url.endsWith('/games/archives')) stop.abort();
      return inner.net.fetch(url, {});
    });
    const e = await failure(load(s, noCache, [], stop));
    expect(e.name).toBe('AbortError');
    expect(s.asked).toEqual([PLAYER, `${PLAYER}/games/archives`]);
  });
});

describe('a whole fixture', () => {
  it('loads as the mock API serves it: 300 standard games and 9 variants in 12 months', async () => {
    const player: MockPlayer = standardPlayer(300);
    const s = mockNet(API, [player]);
    const r = await loadPlayer(player.user, FIXTURE_NOW, deps(s), new AbortController().signal, () => {
      /* not about progress */
    });
    expect(r.games).toHaveLength(300);
    expect(r.variants).toBe(9);
    expect(s.asked).toHaveLength(14);
    expect(r.games.every((g, i) => i === 0 || r.games[i - 1].t <= g.t)).toBe(true);
  });
});

describe('the moves for the engine check', () => {
  const wanted = (
    month: string,
    ...numbers: number[]
  ): { month: string; games: { u: string; c: 'w' | 'b' }[] } => ({
    month,
    games: numbers.map((n) => ({ u: `https://www.chess.com/game/live/${n}`, c: 'w' })),
  });
  const moves = (s: Scripted, ...w: ReturnType<typeof wanted>[]): ReturnType<typeof loadMoves> =>
    loadMoves(USER, w, { net: s.net, api: API }, undefined);

  it('are read from the months again: every move, every clock, and who the opponent was', async () => {
    const s = account({
      '2026/11': [
        game(1, '2026/11', {
          pgn: '1. e4 {[%clk 0:04:58]} 1... e5 {[%clk 0:04:57]} 2. Nf3 {[%clk 0:04:50]} 2... Nc6 {[%clk 0:04:40]} 1-0',
        }),
      ],
    });
    expect(await moves(s, wanted('2026/11', 1))).toEqual([
      {
        u: 'https://www.chess.com/game/live/1',
        san: ['e4', 'e5', 'Nf3', 'Nc6'],
        clk: [298, 297, 290, 280],
        uci: ['e2e4', 'e7e5', 'g1f3', 'b8c6'],
        opp: { username: 'opponent-1', rating: 1190, result: 'resigned' },
      },
    ]);
    expect(s.asked).toEqual([`${PLAYER}/games/2026/11`]);
  });

  it('names the other player as the opponent when the player had Black', async () => {
    const s = account({ '2026/11': [game(1, '2026/11')] });
    const [g] = await loadMoves(
      USER,
      [{ month: '2026/11', games: [{ u: 'https://www.chess.com/game/live/1', c: 'b' }] }],
      { net: s.net, api: API },
      undefined,
    );
    expect(g.opp).toMatchObject({ username: 'Someone' });
  });

  it('go through the months in the order asked, one at a time, and the games in the order asked', async () => {
    const s = account({
      '2026/10': [game(1, '2026/10'), game(2, '2026/10')],
      '2026/11': [game(3, '2026/11')],
    });
    const got = await moves(s, wanted('2026/11', 3), wanted('2026/10', 2, 1));
    expect(got.map((g) => g.u.split('/').pop())).toEqual(['3', '2', '1']);
    expect(s.asked).toEqual([`${PLAYER}/games/2026/11`, `${PLAYER}/games/2026/10`]);
  });

  it('leave out a game that is gone, has no moves, or whose two lists of moves disagree', async () => {
    const s = account({
      '2026/11': [
        game(1, '2026/11', { tcn: undefined }),
        game(2, '2026/11', { pgn: undefined }),
        // The code says e2e4 e7e5; the game says 1. d4.
        game(3, '2026/11', { pgn: '1. d4 e5 1-0', tcn: 'mC0K' }),
        game(4, '2026/11', { tcn: 'mC0K é' }),
        game(5, '2026/11'),
      ],
    });
    const got = await moves(s, wanted('2026/11', 1, 2, 3, 4, 5, 6));
    expect(got.map((g) => g.u.split('/').pop())).toEqual(['5']);
  });

  it('put castling right in a daily game, where it is written king-takes-rook', async () => {
    const s = account({
      '2026/11': [
        game(1, '2026/11', {
          pgn: '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. O-O 1-0',
          // e2e4 e7e5 g1f3 b8c6 f1c4 f8c5 and e1h1, as chess.com writes it for daily games.
          tcn: 'mC0Kgv5QfA9Ieh',
        }),
      ],
    });
    const [g] = await moves(s, wanted('2026/11', 1));
    expect(g.uci.at(-1)).toBe('e1g1');
  });

  it('fail when a month cannot be loaded', async () => {
    const s = scripted(() => reply(404));
    await expect(moves(s, wanted('2026/11', 1))).rejects.toThrow('Not found');
  });
});
