// The worker that loads games, as its own script wires it up (src/worker/loader.worker.ts): the
// script is run as development builds it, in a stand-in for a worker's global scope, and the
// fetch its client asks with is the one that keeps development on this machine. The browser's
// fetch is replaced, for as long as each test runs, by one that writes down every address it is
// asked for and answers 204: nothing here reaches a network. The clock is Vitest's, moved by hand.

import { IDBFactory, IDBKeyRange } from 'fake-indexeddb';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { LEASE_MS } from '../../../src/data/lease.ts';
import type { FromWorker, ToWorker } from '../../../src/data/protocol.ts';
import { openStore, type IdbEnv } from '../../../src/data/store.ts';

/** Where the development server serves the worker. */
const HERE = 'http://localhost:8000/src/worker/loader.worker.ts';

interface Scope {
  location: { href: string };
  postMessage: (m: FromWorker) => void;
  onmessage: ((e: { data: ToWorker }) => void) | null;
}

/** The worker's script, run afresh with these stand-ins. With `idb`, it keeps what it keeps there. */
async function started(
  stand: { api: string; lichess: string },
  idb?: IdbEnv,
): Promise<{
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
  const scope: Scope = {
    location: { href: HERE },
    postMessage: (m) => posted.push(m),
    onmessage: null,
    ...idb,
  };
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

it('gives back the turns that the workers of pages that have gone held, their leases and their places in line, and never its own', async () => {
  // The database answers on the event loop, which these timers would hold up.
  vi.useRealTimers();
  const idb = new IDBFactory();
  const w = await started(
    { api: '/mock-api/pub', lichess: '/mock-lichess' },
    { indexedDB: idb, IDBKeyRange },
  );
  const own = (w.posted[0] as FromWorker & { type: 'ready' }).tab!;
  // Another tab of the same browser.
  const other = await openStore({ indexedDB: idb, IDBKeyRange });
  const now = Date.now();
  const mine = async (site: string, tab: string): Promise<boolean> =>
    (await other.lease(site, tab, now, now + LEASE_MS)).mine;
  // chess.com: a page that has gone holds the turn, and another waits for it.
  expect(await mine('api.chess.com', 'gone-1')).toBe(true);
  expect(await mine('api.chess.com', 'gone-2')).toBe(false);
  // Lichess: this worker holds the turn, and a page that has gone waits for it, before a live one.
  expect(await mine('lichess.org', own)).toBe(true);
  expect(await mine('lichess.org', 'gone-1')).toBe(false);
  expect(await mine('lichess.org', 'live')).toBe(false);
  // This worker is named too: a turn of its own is never given back for a page that has gone.
  w.send({ type: 'gone', tabs: ['gone-1', 'gone-2', own] });
  await vi.waitFor(async () =>
    expect(await other.get('line|lichess.org')).toEqual([{ tab: 'live', until: now + LEASE_MS }]),
  );
  // chess.com is free at once, and Lichess is still this worker's, with the live page waiting.
  expect(await mine('api.chess.com', 'a-new-page')).toBe(true);
  expect(await other.lease('lichess.org', own, now, now + LEASE_MS)).toEqual({
    mine: true,
    quiet: 0,
    wanted: true,
  });
});
