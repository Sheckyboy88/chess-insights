// Sittings: runs of live games with no more than 30 minutes between one ending and the next starting.

import type { GameRecord, SessionGame } from './types.ts';

/** A gap longer than this many seconds starts a new session. */
export const SESSION_GAP = 1800;

export interface Sessions {
  /** The same games in the same order, each with its place in a session. The input is left alone. */
  games: SessionGame[];
  /** How many sessions there are. */
  count: number;
}

/** Number the live games into sessions. Call it once on all of a player's games, in any order. */
export function sessions(all: readonly GameRecord[]): Sessions {
  const games: SessionGame[] = all.map((g) => ({ ...g, sn: 0, pv: -1, lb: 0 }));
  const live = games.filter((g) => g.k !== 'daily').sort((a, b) => (a.s || a.t) - (b.s || b.t));
  let prev: SessionGame | null = null;
  let sn = 0;
  let run = 0;
  let count = 0;
  for (const g of live) {
    const st = g.s || g.t;
    if (!prev || st - prev.t > SESSION_GAP) {
      sn = 0;
      run = 0;
      g.pv = -1;
      count++;
    } else g.pv = prev.r;
    g.sn = ++sn;
    g.lb = run;
    run = g.r === 0 ? run + 1 : 0;
    prev = g;
  }
  return { games, count };
}
