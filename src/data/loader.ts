// Loading a player: the profile, the list of monthly archives, then every month that is not
// in the cache, newest first, four requests in flight. No DOM here: progress goes to a callback.
//
// This is today's request pattern, kept as it is. Step 3 replaces it.

import { collect } from '../core/collect.ts';
import { checkMoves, fixCastle, tcnDecode } from '../core/engine-math.ts';
import { MON } from '../core/format.ts';
import { parseGame } from '../core/parse.ts';
import { moves } from '../core/pgn.ts';
import type { ArchiveGame, ArchiveMonth, ArchivePlayer, GameRecord, Profile } from '../core/types.ts';
import { getJSON, type Net } from './api.ts';
import { SCHEMA, type MonthCache } from './cache.ts';
import { planMonths } from './months.ts';

export interface LoaderDeps {
  net: Net;
  cache: MonthCache;
  /** The API's address, without a trailing slash. */
  api: string;
  /** The current time in milliseconds. Used only to pace progress reports and time the load. */
  clock: () => number;
}

export interface Progress {
  /** The name to show: the profile's spelling of the username, or what was asked for. */
  name: string;
  games: number;
  done: number;
  total: number;
  /** The month that just arrived, for example "Mar 2024". Absent on the first report. */
  label?: string;
  /** How many months came from the cache. */
  cached: number;
}

export interface Loaded {
  profile: Profile;
  /** Every standard game, once each, in the order they ended. */
  games: GameRecord[];
  /** How many variant games were left out. */
  variants: number;
  /** Months that could not be loaded, as "YYYY/MM", sorted. */
  failed: string[];
  /** How long the months took to load, in seconds. */
  seconds: number;
}

/** Progress is reported at most this often, in milliseconds, except for the last months. */
const PAINT_EVERY = 120;
/** How many requests are in flight at once. */
const IN_FLIGHT = 4;

/**
 * `user` is a cleaned username. `now` is the visitor's clock in milliseconds at the moment
 * the load was asked for. Which months are finished, and so may be cached, is decided when
 * the list of archives arrives, as it always was: `now` plus the time that has passed since.
 */
export async function loadPlayer(
  user: string,
  now: number,
  deps: LoaderDeps,
  sig: AbortSignal,
  onProgress: (p: Progress) => void,
): Promise<Loaded> {
  const { net, cache, api, clock } = deps;
  const asked = clock();
  let profile: Profile;
  try {
    profile = (await getJSON(net, `${api}/player/${encodeURIComponent(user)}`, sig)) as Profile;
  } catch (e) {
    if ((e as { status?: number }).status === 404)
      throw new Error(`There's no chess.com player called "${user}". Check the spelling and try again.`, {
        cause: e,
      });
    throw e;
  }
  const { archives = [] } = (await getJSON(
    net,
    `${api}/player/${encodeURIComponent(user)}/games/archives`,
    sig,
  )) as {
    archives?: string[];
  };
  const name = profile.username || user;
  if (!archives.length) throw new Error(`${name} hasn't finished any games on chess.com yet.`);
  const months = planMonths(archives, user, new Date(now + (clock() - asked)));
  const cached = await cache.getMany(months.filter((m) => m.cache).map((m) => m.key));
  const results = new Array<GameRecord[] | undefined>(months.length);
  let done = 0;
  let games = 0;
  let variants = 0;
  const failed: string[] = [];
  const queue: number[] = [];
  months.forEach((m, i) => {
    const c = cached.get(m.key);
    if (c) {
      results[i] = c.g;
      games += c.g.length;
      variants += c.v || 0;
      done++;
    } else queue.push(i);
  });
  queue.reverse();
  const total = months.length;
  const t0 = clock();
  const paint = (label?: string): void =>
    onProgress({ name, games, done, total, label, cached: cached.size });
  paint();
  let lastPaint = 0;
  async function worker(): Promise<void> {
    while (queue.length) {
      const i = queue.shift()!;
      const m = months[i];
      try {
        const j = (await getJSON(net, m.url, sig)) as ArchiveMonth;
        const recs: GameRecord[] = [];
        let v = 0;
        for (const g of j.games || []) {
          const r = parseGame(g, user);
          if (r) recs.push(r);
          else if (r === 0) v++;
        }
        results[i] = recs;
        games += recs.length;
        variants += v;
        if (m.cache) void cache.put(m.key, { s: SCHEMA, g: recs, v });
      } catch (e) {
        if (sig.aborted) throw e;
        failed.push(m.ym);
        results[i] = [];
      }
      done++;
      if (clock() - lastPaint > PAINT_EVERY || !queue.length) {
        lastPaint = clock();
        const [y, mo] = m.ym.split('/');
        paint(`${MON[+mo - 1]} ${y}`);
      }
    }
  }
  await Promise.all(Array.from({ length: IN_FLIGHT }, worker));
  const all = collect(results);
  if (!all.length) throw new Error(`No standard chess games found for ${name}.`);
  return { profile, games: all, variants, failed: failed.sort(), seconds: (clock() - t0) / 1000 };
}

/** What the engine check needs to replay one game. */
export interface GameMoves {
  /** The game's URL: the key it was asked for by. */
  u: string;
  /** Every move in SAN. */
  san: string[];
  /** The clock after each ply, with holes where the PGN has none. */
  clk: (number | undefined)[];
  /** Every move in UCI. */
  uci: string[];
  /** The opponent, as the archive names them. */
  opp: ArchivePlayer | undefined;
}

/**
 * Download the months again and read the full moves of the games asked for. The compact record
 * keeps only the first 8 plies, which is why the engine check has to do this. (Step 3 removes it.)
 * `wanted` holds, in the order to go through them, each month ("YYYY/MM") with its games' URLs
 * and the colour the player had in each. Games whose moves cannot be read are left out.
 */
export async function loadMoves(
  user: string,
  wanted: readonly { month: string; games: readonly { u: string; c: 'w' | 'b' }[] }[],
  deps: Pick<LoaderDeps, 'net' | 'api'>,
  sig: AbortSignal | undefined,
): Promise<GameMoves[]> {
  const full: GameMoves[] = [];
  for (const { month, games } of wanted) {
    const j = (await getJSON(
      deps.net,
      `${deps.api}/player/${encodeURIComponent(user)}/games/${month}`,
      sig,
    )) as ArchiveMonth;
    const byUrl = new Map<string | undefined, ArchiveGame>((j.games || []).map((x) => [x.url, x]));
    for (const g of games) {
      const raw = byUrl.get(g.u);
      if (!raw?.pgn || !raw.tcn) continue;
      const mv = moves(raw.pgn, true);
      const uci = fixCastle(tcnDecode(raw.tcn), mv.san);
      if (!uci || !checkMoves(uci, mv.san)) continue;
      full.push({ u: g.u, san: mv.san, clk: mv.clk, uci, opp: g.c === 'w' ? raw.black : raw.white });
    }
  }
  return full;
}
