// Where the worker that loads games asks chess.com and Lichess (src/worker/sites.ts): in
// development the stand-ins, and nothing but the machine the worker came from; in a build the
// sites themselves. The stand-ins are set as tools/dev-api.ts sets them for each command. The
// fetch given here writes down what it is asked and answers at once: nothing reaches a network.

import { afterEach, describe, expect, it, vi } from 'vitest';
import type { Answer, Fetch, FetchInit } from '../../../src/data/client.ts';
import { sitesOf } from '../../../src/worker/sites.ts';
import { apiBase, lichessBase } from '../../../tools/dev-api.ts';

/** Where the development server serves the worker. */
const HERE = 'http://localhost:8000/src/worker/loader.worker.ts';

/** The stand-ins as `npm run dev` or `npm run build` writes them into a page, with LIVE_API set to `live`. */
function builtBy(command: 'serve' | 'build', live?: string): void {
  vi.stubEnv('VITE_API_BASE', apiBase(command, live));
  vi.stubEnv('VITE_LICHESS_BASE', lichessBase(command, live));
}
afterEach(() => vi.unstubAllEnvs());

const init = (): FetchInit => ({
  method: 'GET',
  headers: {},
  signal: new AbortController().signal,
  cache: 'no-cache',
  referrerPolicy: 'no-referrer',
  credentials: 'omit',
});

/** A fetch that writes down every address it is asked for, and answers each with an empty 200. */
function recorder(): { fetch: Fetch; asked: string[] } {
  const asked: string[] = [];
  const fetch: Fetch = (url) => {
    asked.push(url);
    const a: Answer = {
      ok: true,
      status: 200,
      headers: { get: () => null },
      text: () => Promise.resolve('{}'),
      body: null,
    };
    return Promise.resolve(a);
  };
  return { fetch, asked };
}

const failure = (p: Promise<unknown>): Promise<unknown> =>
  p.then(
    () => null,
    (e: unknown) => e,
  );

describe('the worker that loads games, in development (npm run dev)', () => {
  it('asks the stand-ins, on the machine it came from', async () => {
    builtBy('serve');
    const r = recorder();
    const s = sitesOf(r.fetch, HERE);
    expect([s.chessCom, s.lichess]).toEqual(['/mock-api/pub', '/mock-lichess']);
    await s.fetch(`${s.chessCom}/player/someone`, init());
    await s.fetch(`${s.lichess}/api/user/someone`, init());
    await s.fetch('http://localhost:8000/mock-api/pub/player/someone', init());
    expect(r.asked).toEqual([
      '/mock-api/pub/player/someone',
      '/mock-lichess/api/user/someone',
      'http://localhost:8000/mock-api/pub/player/someone',
    ]);
  });

  it.each([
    ['chess.com', 'https://api.chess.com/pub/player/someone'],
    ['Lichess', 'https://lichess.org/api/user/someone'],
    ['another port of the same machine', 'http://localhost:4173/mock-api/pub/player/someone'],
    ['an address that names its machine without a scheme', '//api.chess.com/pub/player/someone'],
  ])('refuses %s before any request is made', async (_what, url) => {
    builtBy('serve');
    const r = recorder();
    const e = await failure(sitesOf(r.fetch, HERE).fetch(url, init()));
    expect(e).toBeInstanceOf(TypeError);
    expect((e as Error).message).toBe('Development mode talks to the stand-ins only.');
    expect(r.asked).toEqual([]);
  });

  it.each([
    ['chess.com', { api: '/mock-api/pub', lichess: '' }],
    ['Lichess', { api: '', lichess: '/mock-lichess' }],
  ])('refuses another machine when only the stand-in for %s is in place', async (_which, standIns) => {
    vi.stubEnv('VITE_API_BASE', standIns.api);
    vi.stubEnv('VITE_LICHESS_BASE', standIns.lichess);
    const r = recorder();
    const e = await failure(sitesOf(r.fetch, HERE).fetch('https://elsewhere.test/', init()));
    expect(e).toBeInstanceOf(TypeError);
    expect(r.asked).toEqual([]);
  });
});

describe.each([
  ['a build (npm run build)', 'build', undefined],
  ['development pointed at the two sites (LIVE_API=1 npm run dev)', 'serve', '1'],
] as const)('the worker that loads games, in %s', (_what, command, live) => {
  it('asks chess.com and Lichess themselves, with the fetch it is given', () => {
    builtBy(command, live);
    const r = recorder();
    const s = sitesOf(r.fetch, 'https://example.test/chess-insights/assets/loader.worker.js');
    expect([s.chessCom, s.lichess]).toEqual(['https://api.chess.com/pub', 'https://lichess.org']);
    expect(s.fetch).toBe(r.fetch);
  });
});
