// Turning what a visitor typed into a username on chess.com or Lichess.

/**
 * Trim, accept a pasted profile address, drop a leading @, lower the case. A chess.com address
 * is read for chess.com, and a Lichess one ("lichess.org/@/name") for Lichess.
 */
export function cleanUser(input: string, site: 'chess.com' | 'lichess' = 'chess.com'): string {
  let v = input.trim();
  const m =
    site === 'lichess'
      ? /lichess\.org\/@\/([A-Za-z0-9_-]+)/i.exec(v)
      : /chess\.com\/(?:member|players?|stats\/[a-z]+)\/([A-Za-z0-9_-]+)/i.exec(v);
  if (m) v = m[1];
  return v.replace(/^@/, '').toLowerCase();
}

/** What the site accepts as a username, after `cleanUser`. Both sites allow these letters, from 2 to 30 of them. */
export const isUsername = (u: string): boolean => /^[a-z0-9_-]{2,30}$/.test(u);
