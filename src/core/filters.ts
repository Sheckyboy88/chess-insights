// The filters above the report.

import type { Filters, GameRecord } from './types.ts';

export const defaultFilters = (): Filters => ({ cls: 'all', tc: 'all', per: 'all', rated: false });

/**
 * A period to a range of end times: from the first value up to, but not including, the second.
 * `now` is the current time in seconds since 1970.
 */
export function periodRange(p: string, now: number): [number, number] {
  if (p === '12m') return [now - 365 * 86400, Infinity];
  if (p === '3m') return [now - 91 * 86400, Infinity];
  if (/^\d{4}$/.test(p)) return [Date.UTC(+p, 0, 1) / 1000, Date.UTC(+p + 1, 0, 1) / 1000];
  return [0, Infinity];
}

/** The games that pass the filters, in the order given. */
export function filterGames<T extends GameRecord>(games: readonly T[], f: Filters, now: number): T[] {
  const { cls, tc, per, rated } = f;
  const [a, b] = periodRange(per, now);
  return games.filter(
    (g) =>
      (cls === 'all' || g.k === cls) &&
      (tc === 'all' || g.tc === tc) &&
      g.t >= a &&
      g.t < b &&
      (!rated || g.ra),
  );
}
