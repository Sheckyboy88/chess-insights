// Counting games, wins, draws and losses.

import type { Agg } from './types.ts';

export const agg = (): Agg => ({ n: 0, w: 0, d: 0, l: 0 });

export const add = (a: Agg, g: { r: number }): void => {
  a.n++;
  if (g.r === 1) a.w++;
  else if (g.r === 0) a.l++;
  else a.d++;
};

export const merge = (...xs: Agg[]): Agg =>
  xs.reduce((a, x) => ({ n: a.n + x.n, w: a.w + x.w, d: a.d + x.d, l: a.l + x.l }), agg());

/** Score: wins plus half of draws, over games. NaN when there are no games. */
export const sc = (a: Agg | null | undefined): number => (a && a.n ? (a.w + a.d / 2) / a.n : NaN);

/**
 * The key with the highest count. On a tie the first key wins, in the order JavaScript
 * lists an object's keys: whole-number keys ascending, then the rest in the order they were added.
 */
export const topKey = (o: Record<string, number>): string | null => {
  let k: string | null = null;
  let v = -1;
  for (const x in o)
    if (o[x] > v) {
      v = o[x];
      k = x;
    }
  return k;
};
