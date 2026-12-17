/// <reference lib="webworker" />
// The worker that loads real accounts: it asks chess.com and Lichess, reads PGN files, keeps
// everything in IndexedDB, and writes the report.

import {
  CHESS_COM_POLICY,
  createClient,
  leaseTurn,
  LICHESS_POLICY,
  sameOriginOnly,
  sleep,
  type Fetch,
} from '../data/client.ts';
import { LICHESS } from '../data/lichess.ts';
import type { ToWorker } from '../data/protocol.ts';
import { lazyStore, openStore, type IdbEnv } from '../data/store.ts';
import { createHost, type HostEnv } from './host.ts';

declare const self: DedicatedWorkerGlobalScope;

/** chess.com's public API. */
const CHESS_COM_API = 'https://api.chess.com/pub';

// In development the site talks to the stand-ins that the development server provides, and to
// nothing else: a request for any other origin is refused here. Cloud machines must not send
// requests to chess.com or Lichess, and this makes that the default. A build has no stand-ins.
const mockChessCom = import.meta.env.VITE_API_BASE;
const mockLichess = import.meta.env.VITE_LICHESS_BASE;
const ask: Fetch = (url, init) => fetch(url, init);
const request = mockChessCom ? sameOriginOnly(ask, self.location.href) : ask;

/** Which site an address is on. The two stand-ins share the development server, and are told apart by their paths. */
const hostOf = (url: string): string => {
  const u = new URL(url, self.location.href);
  if (u.pathname.startsWith('/mock-lichess')) return 'lichess.org';
  if (u.pathname.startsWith('/mock-api')) return 'api.chess.com';
  return u.host;
};

const store = lazyStore(openStore(self as unknown as IdbEnv));
/** This tab, among the tabs that share the store's lease on each site. */
const tab = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2)}`;
const now = (): number => Date.now();

const env: HostEnv = {
  store,
  client: createClient({
    fetch: request,
    sleep,
    hostOf,
    policy: (host) => (host === 'lichess.org' ? LICHESS_POLICY : CHESS_COM_POLICY),
    // Did the site's own server answer? Then the browser is online, and the trouble is the other site's.
    probe: () =>
      fetch(self.location.href, { method: 'HEAD', cache: 'no-store' }).then(
        () => true,
        () => false,
      ),
    turn: leaseTurn(store, tab, now, sleep),
  }),
  now,
  sleep,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  chessCom: mockChessCom || CHESS_COM_API,
  lichess: mockLichess || LICHESS,
  read: (file, start, end) => Promise.resolve(new FileReaderSync().readAsArrayBuffer(file.slice(start, end))),
};

const handle = createHost(
  () => env,
  (m) => self.postMessage(m),
);
/** The sites a turn is taken on, by the names `hostOf` gives them. */
const HOSTS = ['api.chess.com', 'lichess.org'];
self.onmessage = (e: MessageEvent<ToWorker>) => {
  const m = e.data;
  if (m.type !== 'gone') return handle(m);
  // The workers of pages that have closed: a turn one of them holds is given back now.
  for (const t of m.tabs) if (t !== tab) for (const h of HOSTS) store.release(h, t).catch(() => undefined);
};
self.postMessage({ type: 'ready', tab });
