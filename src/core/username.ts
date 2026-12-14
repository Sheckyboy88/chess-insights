// Turning what a visitor typed into a chess.com username.

/** Trim, accept a pasted chess.com profile address, drop a leading @, lower the case. */
export function cleanUser(input: string): string {
  let v = input.trim();
  const m = /chess\.com\/(?:member|players?|stats\/[a-z]+)\/([A-Za-z0-9_-]+)/i.exec(v);
  if (m) v = m[1];
  return v.replace(/^@/, '').toLowerCase();
}

/** What the site accepts as a username, after `cleanUser`. */
export const isUsername = (u: string): boolean => /^[a-z0-9_-]{2,30}$/.test(u);
