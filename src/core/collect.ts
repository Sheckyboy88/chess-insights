// Putting the months together: one list, no game twice, in the order the games ended.

import type { GameRecord } from './types.ts';

export function collect(results: readonly (readonly GameRecord[] | undefined)[]): GameRecord[] {
  const seen = new Set<string>();
  const all: GameRecord[] = [];
  for (const arr of results)
    for (const g of arr || []) {
      if (g.u && seen.has(g.u)) continue;
      seen.add(g.u);
      all.push(g);
    }
  all.sort((a, b) => a.t - b.t);
  return all;
}
