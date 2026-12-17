// The last reports opened in this browser, kept in localStorage under "ci-careers": the query that
// opens each ("u=hikaru", "u=hikaru&l=drnykterstein") and a name to show for it.
//
// Before step 3 the list was of chess.com usernames, under "ci-users". That list is read once,
// when the new one does not exist yet, and is left as it is: the page from before step 3, put
// back, would still find it.

import { askedFor, keyOf, queryOf, type Account } from '../data/accounts.ts';
import { esc } from './esc.ts';

export const RECENT_KEY = 'ci-careers';
/** Where the page before step 3 kept its list of usernames. */
export const OLD_RECENT_KEY = 'ci-users';
/** How many reports are kept. An account that no report on the list uses any more has its games deleted. */
export const RECENT_KEEP = 8;
/** How many are shown under the form. */
export const RECENT_SHOWN = 5;

export interface Recent {
  /** The query that opens it. */
  q: string;
  /** What the button says. */
  label: string;
}

/** The name a career is shown by: its usernames joined with "+", a file as "PGN file". */
export const labelOf = (career: readonly Account[]): string =>
  career.map((a) => (a.site === 'file' ? 'PGN file' : a.name)).join(' + ');

export function readRecent(store: Pick<Storage, 'getItem'>): Recent[] {
  try {
    const kept = store.getItem(RECENT_KEY);
    if (kept !== null) {
      const list: unknown = JSON.parse(kept);
      return Array.isArray(list)
        ? (list as unknown[]).filter(
            (r): r is Recent =>
              typeof r === 'object' &&
              r !== null &&
              typeof (r as Recent).q === 'string' &&
              typeof (r as Recent).label === 'string',
          )
        : [];
    }
    const old: unknown = JSON.parse(store.getItem(OLD_RECENT_KEY) || '[]');
    return Array.isArray(old)
      ? (old as unknown[])
          .filter((u): u is string => typeof u === 'string')
          .map((u) => ({ q: queryOf([{ site: 'chess.com', name: u }]), label: u }))
      : [];
  } catch {
    // Storage is blocked or holds something else: carry on with an empty list.
    return [];
  }
}

/** The accounts the reports on a list use, by the store's keys. */
const accountsOf = (list: readonly Recent[]): Set<string> => {
  const keys = new Set<string>();
  for (const r of list) {
    const asked = askedFor(r.q);
    if (asked && 'career' in asked) for (const a of asked.career) keys.add(keyOf(a));
  }
  return keys;
};

/**
 * Put a report at the front of the list. Returns the accounts, by the store's keys, that no report
 * on the list uses any more: their games should now be deleted.
 */
export function remember(store: Pick<Storage, 'getItem' | 'setItem'>, career: readonly Account[]): string[] {
  const before = readRecent(store);
  const q = queryOf(career);
  const list = [{ q, label: labelOf(career) }, ...before.filter((r) => r.q !== q)];
  const kept = list.slice(0, RECENT_KEEP);
  try {
    store.setItem(RECENT_KEY, JSON.stringify(kept));
  } catch {
    // Storage is blocked or full: the list is a convenience, so carry on without it.
  }
  const still = accountsOf(kept);
  return [...accountsOf(list)].filter((k) => !still.has(k));
}

export const recentHtml = (list: readonly Recent[]): string =>
  list.length
    ? 'Recent: ' +
      list
        .slice(0, RECENT_SHOWN)
        .map((r) => `<button type="button" data-q="${esc(r.q)}">${esc(r.label)}</button>`)
        .join('')
    : '';
