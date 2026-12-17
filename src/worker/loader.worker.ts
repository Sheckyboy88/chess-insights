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
/** The browser's fetch: the one place this worker asks the network for anything. */
const net = (url: string, init: RequestInit): Promise<Response> => fetch(url, init);
const ask: Fetch = net;
const request = mockChessCom ? sameOriginOnly(ask, self.location.href) : ask;

/** Where each site is asked: the site itself, or in development its stand-in. */
const chessCom = mockChessCom || CHESS_COM_API;
const lichess = mockLichess || LICHESS;

/**
 * Which site an address is on, by where that site is asked. In development both stand-ins are
 * on the development server, so the server's own name would put them in one line.
 */
const hostOf = (url: string): string => {
  const href = new URL(url, self.location.href).href;
  const under = (base: string): boolean => {
    const b = new URL(base, self.location.href).href;
    return href === b || href.startsWith(b.endsWith('/') ? b : `${b}/`);
  };
  if (under(lichess)) return 'lichess.org';
  if (under(chessCom)) return 'api.chess.com';
  return new URL(href).host;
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
      net(self.location.href, { method: 'HEAD', cache: 'no-store' }).then(
        () => true,
        () => false,
      ),
    turn: leaseTurn(store, tab, now, sleep),
    // To read a Retry-After given as a date.
    now,
  }),
  now,
  sleep,
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
  chessCom,
  lichess,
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
