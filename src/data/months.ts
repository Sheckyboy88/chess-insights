// Which monthly archives to fetch, and which of them may be kept in the cache.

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
 * The current month is never cached, and neither is the previous month during the
 * first two days of a month (UTC), while late results can still arrive.
 */
export function planMonths(archives: readonly string[], user: string, now: Date): MonthPlan[] {
  const cut = now.getUTCFullYear() * 12 + now.getUTCMonth() - (now.getUTCDate() <= 2 ? 1 : 0);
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
