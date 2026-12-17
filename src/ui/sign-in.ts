// Signing in with Lichess, so that Lichess sends a player's own games faster. It is OAuth with
// PKCE, which Lichess offers to pages with no server: no client secret, no registration. The page
// sends the visitor to Lichess with a hashed random secret, Lichess sends them back with a code,
// and the code and the secret together buy a token. The token is kept in this tab only
// (sessionStorage), with the account it was signed in for, and goes with that account's requests
// and no other's. It is given back to Lichess when that account's download is done, or as soon as
// the report showing no longer has that account.

import type { LichessSignIn } from '../data/lichess.ts';

/** Where the secret waits while the visitor is at Lichess. */
export const PKCE_KEY = 'ci-lichess-pkce';
/** Where the token is kept, with the account it is for, while a download uses it. */
export const TOKEN_KEY = 'ci-lichess-token';

/** What the page needs when the visitor comes back from Lichess. */
export interface Pending {
  verifier: string;
  state: string;
  /** The query of the report to open afterwards. */
  q: string;
  redirect: string;
  client: string;
  /** The Lichess account the visitor is signing in for: the token is used for it and no other. */
  name: string;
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
 * sign in as, and which the token will be used for. `q` is the report to open afterwards.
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
  return { url: url.toString(), pending: { verifier, state, q, redirect, client, name } };
}

/**
 * What Lichess sent the visitor back with, when the address says they are back. The lines in the
 * page read the address with this too, so that they say the sign-in is being finished exactly
 * when the app goes on to finish it.
 */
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

/** The object in text this page wrote, or null when there is none. */
function objectIn(text: string | null): Record<string, unknown> | null {
  try {
    const v: unknown = JSON.parse(text || 'null');
    return typeof v === 'object' && v !== null && !Array.isArray(v) ? (v as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

/** Text that is there and not empty. */
const filled = (v: unknown): v is string => typeof v === 'string' && v !== '';

/**
 * What was kept under PKCE_KEY, read back. Null when it is not what `authorize` made: anything on
 * this site's origin can write there, and a sign-in that cannot be finished is said to be one.
 */
export function readPending(text: string | null): Pending | null {
  const v = objectIn(text);
  if (!v) return null;
  const { verifier, state, q, redirect, client, name } = v;
  return filled(verifier) &&
    filled(state) &&
    typeof q === 'string' &&
    filled(redirect) &&
    filled(client) &&
    filled(name)
    ? { verifier, state, q, redirect, client, name }
    : null;
}

/** What is kept under TOKEN_KEY: the token, and the account it was signed in for. */
export const signInText = (s: LichessSignIn): string => JSON.stringify({ token: s.token, name: s.name });

/** What was kept under TOKEN_KEY, read back. Null when it is not a sign-in `signInText` wrote. */
export function readSignIn(text: string | null): LichessSignIn | null {
  const v = objectIn(text);
  return v && filled(v.token) && filled(v.name) ? { token: v.token, name: v.name } : null;
}
