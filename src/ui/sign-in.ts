// Signing in with Lichess, so that Lichess sends a player's own games faster. It is OAuth with
// PKCE, which Lichess offers to pages with no server: no client secret, no registration. The page
// sends the visitor to Lichess with a hashed random secret, Lichess sends them back with a code,
// and the code and the secret together buy a token. The token is kept in this tab only
// (sessionStorage), used for the download, and given back to Lichess when the download is done.

/** Where the secret waits while the visitor is at Lichess. */
export const PKCE_KEY = 'ci-lichess-pkce';
/** Where the token is kept while a download uses it. */
export const TOKEN_KEY = 'ci-lichess-token';

/** What the page needs when the visitor comes back from Lichess. */
export interface Pending {
  verifier: string;
  state: string;
  /** The query of the report to open afterwards. */
  q: string;
  redirect: string;
  client: string;
}

/** 64 letters, digits, "-" and "_": an even share of each, which a byte's low six bits give. */
const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** `n` random characters from the browser's random source. */
export const randomText = (crypto: Pick<Crypto, 'getRandomValues'>, n: number): string =>
  Array.from(crypto.getRandomValues(new Uint8Array(n)), (b) => ABC[b & 63]).join('');

/** Bytes as base64url without padding, as PKCE writes a challenge. */
export function base64url(bytes: Uint8Array): string {
  let s = '';
  for (const byte of bytes) s += String.fromCharCode(byte);
  return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/**
 * Where to send the visitor to sign in, and what to keep until they come back. `here` is the
 * page's address: Lichess sends the visitor back to it, without its query. `lichess` is Lichess's
 * address, or a stand-in's. `name` is the account the visitor is loading, which Lichess offers to
 * sign in as. `q` is the report to open afterwards.
 */
export async function authorize(
  crypto: Crypto,
  here: string,
  lichess: string,
  name: string,
  q: string,
): Promise<{ url: string; pending: Pending }> {
  const verifier = randomText(crypto, 64);
  const state = randomText(crypto, 24);
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier));
  const page = new URL(here);
  const redirect = page.origin + page.pathname;
  const client = page.host;
  const url = new URL(`${lichess}/oauth`, here);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('client_id', client);
  url.searchParams.set('redirect_uri', redirect);
  url.searchParams.set('code_challenge_method', 'S256');
  url.searchParams.set('code_challenge', base64url(new Uint8Array(digest)));
  url.searchParams.set('state', state);
  url.searchParams.set('username', name);
  return { url: url.toString(), pending: { verifier, state, q, redirect, client } };
}

/** What Lichess sent the visitor back with, when the address says they are back. */
export function returned(
  search: string,
): { code: string; state: string } | { error: string; state: string } | null {
  const q = new URLSearchParams(search);
  const state = q.get('state');
  if (!state) return null;
  const code = q.get('code');
  if (code) return { code, state };
  const error = q.get('error');
  return error ? { error, state } : null;
}
