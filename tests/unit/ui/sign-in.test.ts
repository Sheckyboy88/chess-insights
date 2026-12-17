// Signing in with Lichess, as the page starts it and reads its end: OAuth with PKCE (RFC 7636).
// What the app does with these, and what the worker sends Lichess, is tested with the app and
// with the worker. The randomness here is the test's own, so that every run is the same.

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { pkceChallenge } from '../../../src/fixtures/mock-lichess.ts';
import {
  authorize,
  base64url,
  PKCE_KEY,
  randomText,
  readPending,
  readSignIn,
  returned,
  signInText,
  TOKEN_KEY,
} from '../../../src/ui/sign-in.ts';

const ABC = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';

/** A random source that gives these bytes, in order, and counts what it was asked for. */
const bytes = (...given: number[]): Pick<Crypto, 'getRandomValues'> & { asked: number[] } => {
  const asked: number[] = [];
  let i = 0;
  return {
    asked,
    getRandomValues: <T extends ArrayBufferView | null>(a: T): T => {
      const out = a as unknown as Uint8Array;
      asked.push(out.length);
      for (let k = 0; k < out.length; k++) out[k] = given[i++ % given.length];
      return a;
    },
  };
};

/** The browser's crypto, with SHA-256 done at once by Node. */
const crypto = (random: Pick<Crypto, 'getRandomValues'>): Crypto =>
  ({
    getRandomValues: random.getRandomValues,
    subtle: {
      digest: (_: string, data: Uint8Array) =>
        Promise.resolve(new Uint8Array(createHash('sha256').update(data).digest()).buffer),
    },
  }) as unknown as Crypto;

/** Bytes that read as this text, letter by letter. */
const spelling = (text: string): number[] => [...text].map((c) => ABC.indexOf(c));

describe('a random text', () => {
  it('is as long as asked, from the 64 letters that are safe in an address, one byte each', () => {
    const r = bytes(0, 25, 26, 51, 52, 61, 62, 63);
    expect(randomText(r, 8)).toBe('AZaz09-_');
    expect(r.asked).toEqual([8]);
  });

  it('reads only the low six bits of a byte, so that every letter is as likely as any other', () => {
    expect(randomText(bytes(64, 128, 192, 255, 127), 5)).toBe('AAA__');
  });
});

describe('bytes written for an address', () => {
  it('are base64 with "-" and "_" in place of "+" and "/", and no padding', () => {
    expect(base64url(new Uint8Array([0xfb, 0xff]))).toBe('-_8');
    expect(base64url(new Uint8Array([0xfb, 0xff, 0xbf]))).toBe('-_-_');
    expect(base64url(new Uint8Array([]))).toBe('');
  });

  it('give the challenge of the example in RFC 7636', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(base64url(new Uint8Array(createHash('sha256').update(verifier).digest()))).toBe(
      'E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM',
    );
  });
});

describe('the address that sends a visitor to Lichess', () => {
  const HERE = 'https://example.test:8443/chess-insights/?u=anna&l=ben&x=1#part';
  const verifier = 'v'.repeat(32) + 'W'.repeat(32);
  const state = 'S'.repeat(24);

  it('asks Lichess for a code, with a challenge made from a secret, and says where to come back', async () => {
    const r = bytes(...spelling(verifier + state));
    const { url, pending } = await authorize(crypto(r), HERE, 'https://lichess.org', 'ben', 'u=anna&l=ben');
    const u = new URL(url);
    expect(u.origin + u.pathname).toBe('https://lichess.org/oauth');
    expect([...u.searchParams]).toEqual([
      ['response_type', 'code'],
      ['client_id', 'example.test:8443'],
      ['redirect_uri', 'https://example.test:8443/chess-insights/'],
      ['code_challenge_method', 'S256'],
      ['code_challenge', pkceChallenge(verifier)],
      ['state', state],
      ['username', 'ben'],
    ]);
    // 64 letters of secret, then 24 of state.
    expect(r.asked).toEqual([64, 24]);
    // What is kept for the way back: with the account signed in for, which its token is used for alone.
    expect(pending).toEqual({
      verifier,
      state,
      q: 'u=anna&l=ben',
      redirect: 'https://example.test:8443/chess-insights/',
      client: 'example.test:8443',
      name: 'ben',
    });
  });

  it('never puts the secret itself in the address', async () => {
    const { url } = await authorize(
      crypto(bytes(...spelling(verifier + state))),
      HERE,
      'https://lichess.org',
      'ben',
      '',
    );
    expect(url).not.toContain(verifier);
    expect(url).not.toContain('v'.repeat(32));
  });

  it('goes to a stand-in for Lichess on the page’s own host when it is given one by its path', async () => {
    const { url } = await authorize(crypto(bytes(1, 2, 3)), HERE, '/mock-lichess', 'ben', '');
    expect(url).toMatch(/^https:\/\/example\.test:8443\/mock-lichess\/oauth\?/);
  });

  it('keeps the secret and the token in this tab under names of their own', () => {
    expect([PKCE_KEY, TOKEN_KEY]).toEqual(['ci-lichess-pkce', 'ci-lichess-token']);
  });
});

describe('the address a visitor comes back from Lichess to', () => {
  it.each([
    ['?code=the-code&state=the-state', { code: 'the-code', state: 'the-state' }],
    [
      '?state=the-state&error=access_denied&error_description=No',
      { error: 'access_denied', state: 'the-state' },
    ],
    ['?code=the-code&error=x&state=s', { code: 'the-code', state: 's' }],
    ['?code=the-code', null],
    ['?code=the-code&state=', null],
    ['?state=the-state', null],
    ['?u=anna', null],
    ['', null],
  ])('"%s" is %o', (search, back) => {
    expect(returned(search)).toEqual(back);
  });
});

describe('what this tab keeps while the visitor is at Lichess', () => {
  const kept = {
    verifier: 'v'.repeat(64),
    state: 'S'.repeat(24),
    q: 'u=anna&l=ben',
    redirect: 'https://example.test/',
    client: 'example.test',
    name: 'ben',
  };

  it('is read back as it was written', async () => {
    const { pending } = await authorize(
      crypto(bytes(1, 2, 3)),
      'https://example.test/?l=ben',
      'https://lichess.org',
      'ben',
      'l=ben',
    );
    expect(readPending(JSON.stringify(pending))).toEqual(pending);
    expect(readPending(JSON.stringify({ ...kept, other: 1 }))).toEqual(kept);
  });

  it.each([
    ['nothing', null],
    ['empty', ''],
    ['not JSON', '{"verifier"'],
    ['a list', JSON.stringify([kept])],
    ['without a name', JSON.stringify({ ...kept, name: undefined })],
    ['with an empty name', JSON.stringify({ ...kept, name: '' })],
    ['with a secret that is not text', JSON.stringify({ ...kept, verifier: 7 })],
    ['without a state', JSON.stringify({ ...kept, state: '' })],
    ['without the report to open', JSON.stringify({ ...kept, q: null })],
    ['without the address to come back to', JSON.stringify({ ...kept, redirect: undefined })],
    ['without the client', JSON.stringify({ ...kept, client: 3 })],
  ])('is nothing this page wrote when it is %s', (_what, text) => {
    expect(readPending(text)).toBeNull();
  });
});

describe('what this tab keeps of a sign-in', () => {
  it('is the token and the account it was signed in for, read back as they were written', () => {
    const text = signInText({ token: 'lio_abc', name: 'ben' });
    expect(JSON.parse(text)).toEqual({ token: 'lio_abc', name: 'ben' });
    expect(readSignIn(text)).toEqual({ token: 'lio_abc', name: 'ben' });
  });

  it.each([
    ['nothing', null],
    ['empty', ''],
    ['a token alone, not as this page writes one', 'lio_abc'],
    ['a token without its account', '{"token":"lio_abc"}'],
    ['an account without a token', '{"name":"ben"}'],
    ['an empty token', '{"token":"","name":"ben"}'],
    ['an empty account', '{"token":"lio_abc","name":""}'],
    ['a token that is not text', '{"token":1,"name":"ben"}'],
    ['a list', '[{"token":"lio_abc","name":"ben"}]'],
  ])('is no sign-in when it is %s', (_what, text) => {
    expect(readSignIn(text)).toBeNull();
  });
});
