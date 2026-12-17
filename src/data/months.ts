// Months: which monthly archives to fetch, and which months are finished and will not change.

export interface MonthPlan {
  /** The archive's address, as chess.com lists it. */
  url: string;
  /** "YYYY/MM", or the whole address when it does not end that way. */
  ym: string;
  /** Year times 12 plus the month, from 0. */
  idx: number;
  /** The cache key: "username|YYYY/MM". */
  key: string;
  /** A finished month, which will not change, so it may be cached. */
  cache: boolean;
}

/**
 * The first month that is not finished at `now` (ms or a Date), as an index (year times 12 plus
 * the month). The current month is never finished, and neither is the previous month during the
 * first two days of a month (UTC), while late results can still arrive.
 */
export function firstOpen(now: Date | number): number {
  const d = typeof now === 'number' ? new Date(now) : now;
  return d.getUTCFullYear() * 12 + d.getUTCMonth() - (d.getUTCDate() <= 2 ? 1 : 0);
}

/** The months chess.com lists, each with whether it is finished at `now`. */
export function planMonths(archives: readonly string[], user: string, now: Date): MonthPlan[] {
  const cut = firstOpen(now);
  return archives.map((url) => {
    // The old page called `url.match` here, so an entry that is not text (a number, say,
    // in a list that chess.com never sends) stopped the whole load with the engine's own
    // TypeError. `RegExp.exec` would turn the entry into text and carry on, so this stays
    // a method call on the entry, and the parameter keeps its name because V8 quotes it.
    // eslint-disable-next-line @typescript-eslint/prefer-regexp-exec
    const m = url.match(/(\d{4})\/(\d\d)$/);
    const ym = m ? `${m[1]}/${m[2]}` : url;
    const idx = m ? +m[1] * 12 + (+m[2] - 1) : 0;
    return { url, ym, idx, key: `${user}|${ym}`, cache: idx < cut };
  });
}

/** The archive month a game belongs to, as "YYYY/MM", from its end time in seconds. */
export function monthOf(t: number): string {
  const d = new Date(t * 1000);
  return `${d.getUTCFullYear()}/${String(d.getUTCMonth() + 1).padStart(2, '0')}`;
}

/** The month of a time in ms, as an index: year times 12 plus the month, from 0. */
export const monthIndex = (ms: number): number => {
  const d = new Date(ms);
  return d.getUTCFullYear() * 12 + d.getUTCMonth();
};

/** A month's index as "YYYY/MM". */
export const ymOf = (idx: number): string =>
  `${Math.floor(idx / 12)}/${String((idx % 12) + 1).padStart(2, '0')}`;

/** "YYYY/MM" as a month's index, or NaN. */
export const indexOf = (ym: string): number => {
  // A month from 01 to 12: "2026/13" is no month, and not January 2027.
  const m = /^(\d{4})\/(0[1-9]|1[0-2])$/.exec(ym);
  return m ? +m[1] * 12 + (+m[2] - 1) : NaN;
};

/** The first millisecond of a month, from its index. */
export const monthStart = (idx: number): number => Date.UTC(Math.floor(idx / 12), idx % 12, 1);
