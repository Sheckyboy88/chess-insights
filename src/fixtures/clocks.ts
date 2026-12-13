// How the clocks run in a synthetic live game.

import type { Rng } from './prng.ts';

export interface ClockInput {
  /** Starting time in seconds. */
  base: number;
  /** Seconds added after each move. */
  inc: number;
  plies: number;
  /** The side that ran out of time, if the game ended that way. */
  flagged: 'w' | 'b' | null;
  /** How fast each side uses its time. 1 is the usual pace; more is slower play. */
  useW: number;
  useB: number;
}

export interface ClockPlan {
  /** The clock after each ply, in seconds to one decimal place. */
  clk: number[];
  /** How long the game lasted, in whole seconds. */
  duration: number;
}

/**
 * Each side has a budget of thinking time, set by how long the game is and how fast the side
 * plays, and spends it unevenly: quickly in the opening, slowly in the middlegame. A side that
 * loses on time ends with almost nothing and then sits until the flag falls.
 */
export function planClocks(rng: Rng, c: ClockInput): ClockPlan {
  const clk = new Array<number>(c.plies);
  let total = 0;
  for (const side of [0, 1]) {
    const m = side === 0 ? Math.ceil(c.plies / 2) : Math.floor(c.plies / 2);
    if (!m) continue;
    const use = side === 0 ? c.useW : c.useB;
    const flagged = c.flagged === (side === 0 ? 'w' : 'b');
    let left: number;
    if (flagged) left = Math.min(c.base * 0.05, 0.3 + rng.next() * Math.max(1, c.base * 0.04));
    else {
      const pace = (m / 42) * use * Math.exp(0.35 * rng.normal());
      left = c.base * Math.max(0.02, 1 - Math.min(0.98, pace));
    }
    const budget = Math.max(m * 0.2, c.base - left + c.inc * m);
    const w: number[] = [];
    let sum = 0;
    for (let k = 0; k < m; k++) {
      const x = (k < 5 ? 0.35 : k < 24 ? 1.3 : 1) * Math.exp(0.6 * rng.normal());
      w.push(x);
      sum += x;
    }
    let t = c.base;
    for (let k = 0; k < m; k++) {
      const think = Math.max(0.1, Math.min((budget * w[k]) / sum, t - 0.1));
      t = Math.round((t - think + c.inc) * 10) / 10;
      clk[2 * k + side] = t;
      total += think;
    }
    if (flagged) total += t;
  }
  return { clk, duration: Math.round(total + c.plies * 0.15) + 1 };
}
