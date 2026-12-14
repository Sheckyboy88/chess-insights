// The clocks of an archive's live games, read from the archive's own text: what each side's
// clock showed after its last move, and what the site records for the same two readings.

import { parseGame } from '../../src/core/parse.ts';
import { moves } from '../../src/core/pgn.ts';
import type { GameRecord } from '../../src/core/types.ts';
import type { Download } from './archives.ts';

export interface LastClocks {
  url: string;
  /** Starting time and increment, in seconds. */
  start: number;
  inc: number;
  /** The player's last reading and the opponent's, as the archive's clock comments give them. */
  mine: number;
  theirs: number;
  /** How many moves each of them made. */
  myMoves: number;
  theirMoves: number;
  /** Whose flag fell, if the game ended on time. */
  flag: 'mine' | 'theirs' | null;
  /** The same two readings as the site records them: the last two of a record's clock readings. */
  site: [number, number];
}

/** Every live standard game of a download, read with the site's own reader of moves. */
export function lastClocks(d: Download): LastClocks[] {
  const out: LastClocks[] = [];
  for (const month of d.months) {
    for (const g of month.games) {
      if (g.rules !== 'chess' || g.time_class === 'daily') continue;
      const white = (g.white!.username || '').toLowerCase() === d.user;
      const mv = moves(g.pgn || '');
      const last = (side: number): number => {
        for (let i = mv.n - 1; i >= 0; i--) {
          const reading = mv.clk[i];
          if (i % 2 === side && reading !== undefined) return reading;
        }
        return -1;
      };
      const [start, inc = 0] = (g.time_control || '').split('+').map(Number);
      const me = white ? g.white! : g.black!;
      const them = white ? g.black! : g.white!;
      const record = parseGame(g, d.user) as GameRecord;
      out.push({
        url: g.url || '',
        start,
        inc,
        mine: last(white ? 0 : 1),
        theirs: last(white ? 1 : 0),
        myMoves: white ? Math.ceil(mv.n / 2) : Math.floor(mv.n / 2),
        theirMoves: white ? Math.floor(mv.n / 2) : Math.ceil(mv.n / 2),
        flag: me.result === 'timeout' ? 'mine' : them.result === 'timeout' ? 'theirs' : null,
        site: [record.ck[6], record.ck[7]],
      });
    }
  }
  return out;
}

/**
 * How much time each side used over those games: the starting time and every increment,
 * less what the clock showed after the side's last move.
 */
export function timeUsed(clocks: readonly LastClocks[]): { mine: number; theirs: number; games: number } {
  let mine = 0;
  let theirs = 0;
  let games = 0;
  for (const g of clocks) {
    if (g.mine < 0 || g.theirs < 0) continue;
    mine += g.start + g.inc * g.myMoves - g.mine;
    theirs += g.start + g.inc * g.theirMoves - g.theirs;
    games++;
  }
  return { mine, theirs, games };
}
