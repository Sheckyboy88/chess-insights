// The accounts a report is made from, and how an address names them.
//
// A career is one to four accounts: chess.com usernames, Lichess usernames and PGN files read in
// this browser, in any mix. The address carries it: `u` for chess.com, as it always has, `l` for
// Lichess and `p` for a file. So `?u=hikaru` still opens what it opened before step 3, and
// `?u=hikaru&l=drnykterstein` opens both accounts as one career.

import type { Site } from '../core/types.ts';
import { cleanUser, isUsername } from '../core/username.ts';

/** One account. `name` is the username in lower case, or for a file the 16 hexadecimal digits that name it. */
export interface Account {
  site: Site;
  name: string;
}

/** The most accounts one report is made from. */
export const MAX_ACCOUNTS = 4;

/** What the store files an account's months under: "chess.com:hikaru", "lichess:drnykterstein", "file:0123456789abcdef". */
export const keyOf = (a: Account): string => `${a.site}:${a.name}`;

/** The letter that names each site in an address. */
export const PARAM: Readonly<Record<Site, string>> = { 'chess.com': 'u', lichess: 'l', file: 'p' };

/**
 * Lichess: where its API and its sign-in live. The page needs it for the sign-in, so it is here and
 * not in lichess.ts, which would bring the reading of games into the page's script.
 */
export const LICHESS = 'https://lichess.org';

/** How a site is named to a visitor. */
export const SITE_LABEL: Readonly<Record<Site, string>> = {
  'chess.com': 'chess.com',
  lichess: 'Lichess',
  file: 'a PGN file',
};

/** Whether a name can be an account's on `site`, after `cleanName`. */
export const isName = (site: Site, name: string): boolean =>
  site === 'file' ? /^[0-9a-f]{16}$/.test(name) : isUsername(name);

/** What a visitor typed, or an address carries, as a name on `site`: a pasted profile address is read, the case lowered. */
export const cleanName = (site: Site, raw: string): string =>
  site === 'file' ? raw.trim().toLowerCase() : cleanUser(raw, site);

export type Asked =
  /** The accounts the address names, each once, in order. */
  | { career: Account[] }
  /** A name that cannot be an account's on its site: the page says so, as it did for `?u=`. */
  | { bad: Site }
  | { sample: true }
  | null;

/**
 * What an address asks for: a career, the sample, or nothing (the home page). A name that is
 * given twice counts once. Past the fourth account the rest are left out.
 */
export function askedFor(search: string): Asked {
  const q = new URLSearchParams(search);
  const career: Account[] = [];
  const seen = new Set<string>();
  let bad: Site | null = null;
  q.forEach((value, letter) => {
    const site = (Object.keys(PARAM) as Site[]).find((s) => PARAM[s] === letter);
    if (!site || !value) return;
    const name = cleanName(site, value);
    if (!isName(site, name)) {
      bad ??= site;
      return;
    }
    const a = { site, name };
    if (seen.has(keyOf(a)) || career.length >= MAX_ACCOUNTS) return;
    seen.add(keyOf(a));
    career.push(a);
  });
  if (bad) return { bad };
  if (career.length) return { career };
  if (q.has('sample')) return { sample: true };
  return null;
}

/** The query that names a career: "u=hikaru&l=drnykterstein". */
export const queryOf = (career: readonly Account[]): string =>
  career.map((a) => `${PARAM[a.site]}=${encodeURIComponent(a.name)}`).join('&');

/**
 * Whether two usernames are one Lichess account. Lichess reads a username without regard to case.
 * It is here, and not in lichess.ts, because the page uses it, and lichess.ts would bring the
 * reading of games into the page's script.
 */
export const sameLichessName = (a: string, b: string): boolean => a.toLowerCase() === b.toLowerCase();

/** Whether two careers are the same accounts in the same order. */
export const sameCareer = (a: readonly Account[], b: readonly Account[]): boolean =>
  a.length === b.length && a.every((x, i) => keyOf(x) === keyOf(b[i]));
