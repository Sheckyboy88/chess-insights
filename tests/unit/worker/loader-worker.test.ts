// The worker that loads games, as its own script wires it up (src/worker/loader.worker.ts): the
// script is run as development builds it, in a stand-in for a worker's global scope, and the
// fetch its client asks with is the one that keeps development on this machine. The browser's
// fetch is replaced, for as long as each test runs, by one that writes down every address it is
// asked for and answers 204: nothing here reaches a network. The clock is Vitest's, moved by hand.

import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import type { FromWorker, ToWorker } from '../../../src/data/protocol.ts';

/** Where the development server serves the worker. */
const HERE = 'http://localhost:8000/src/worker/loader.worker.ts';

interface Scope {
  location: { href: string };
  postMessage: (m: FromWorker) => void;
  onmessage: ((e: { data: ToWorker }) => void) | null;
}

/** The worker's script, run afresh with these stand-ins. */
async function started(stand: { api: string; lichess: string }): Promise<{
  send: (m: ToWorker) => void;
  asked: string[];
  posted: FromWorker[];
}> {
  const asked: string[] = [];
  const posted: FromWorker[] = [];
  vi.stubGlobal('fetch', (url: string) => {
    asked.push(new URL(url, HERE).href);
    return Promise.resolve(new Response(null, { status: 204 }));
  });
  const scope: Scope = { location: { href: HERE }, postMessage: (m) => posted.push(m), onmessage: null };
  vi.stubGlobal('self', scope);
  vi.stubEnv('VITE_API_BASE', stand.api);
  vi.stubEnv('VITE_LICHESS_BASE', stand.lichess);
  vi.resetModules();
  await import('../../../src/worker/loader.worker.ts');
  return { send: (m) => scope.onmessage!({ data: m }), asked, posted };
}

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.clearAllTimers();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.unstubAllEnvs();
});

it.each([
  ['from the root of the site, as the development server writes it', '/mock-lichess'],
  ['in full', 'http://localhost:8000/mock-lichess'],
])(
  'asks the stand-in for Lichess on the machine it came from, in development, with its address written %s',
  async (_how, lichess) => {
    const w = await started({ api: '/mock-api/pub', lichess });
    expect(w.posted).toEqual([{ type: 'ready', tab: expect.any(String) as string }]);
    // Giving a sign-in back is one request to Lichess.
    w.send({ type: 'sign-out', token: 'not-a-real-token' });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(w.asked).toEqual(['http://localhost:8000/mock-lichess/api/token']);
  },
);

it('refuses a site on another machine before any request is made, in development', async () => {
  // A stand-in that is not on this machine, as a mistake could make one.
  const w = await started({ api: '/mock-api/pub', lichess: 'http://elsewhere.test/mock-lichess' });
  w.send({ type: 'sign-out', token: 'not-a-real-token' });
  await vi.advanceTimersByTimeAsync(60_000);
  // The request was refused each time it was tried, so the client asked the worker's own server
  // whether the browser is online. Nothing was asked of the other machine.
  expect(w.asked).toEqual([HERE]);
});
