// An account written out by hand for unit tests: a few months, a few games, nothing random.

import type { ArchiveGame, Profile } from '../../src/core/types.ts';
import type { CachedMonth, MonthCache } from '../../src/data/cache.ts';
import { API } from './archives.ts';
import { reply, scripted, type Scripted } from './net.ts';

export const USER = 'someone';
export const PLAYER = `${API}/player/${USER}`;

/** A game the player won with White in four plies. `n` makes its address and its end time its own. */
export const game = (n: number, month: string, over: Partial<ArchiveGame> = {}): ArchiveGame => ({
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

/** A network that serves the account: its profile, its list of months and each month's games. */
export function account(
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

export interface MemoryCache extends MonthCache {
  /** The keys each `getMany` asked for. */
  asked: string[][];
  /** The keys written, in order. */
  puts: string[];
  /** The usernames dropped, in order. */
  drops: string[];
}

/** A cache in memory that writes down what was asked of it. */
export function memoryCache(held: Record<string, CachedMonth> = {}): MemoryCache {
  const store = new Map(Object.entries(held));
  const asked: string[][] = [];
  const puts: string[] = [];
  const drops: string[] = [];
  return {
    asked,
    puts,
    drops,
    getMany: (keys) => {
      asked.push([...keys]);
      return Promise.resolve(new Map(keys.filter((k) => store.has(k)).map((k) => [k, store.get(k)!])));
    },
    put: (key, value) => {
      puts.push(key);
      store.set(key, value);
      return Promise.resolve();
    },
    drop: (user) => {
      drops.push(user);
      return Promise.resolve();
    },
  };
}
