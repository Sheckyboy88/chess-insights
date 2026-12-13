/// <reference lib="webworker" />
// The worker that loads a real account: it fetches from chess.com's public API,
// parses each month into compact records and keeps finished months in IndexedDB.

import { CHESS_COM_API, sleep, type Net } from '../data/api.ts';
import { idbCache } from '../data/cache.ts';
import type { ToWorker } from '../data/protocol.ts';
import { createHost } from './host.ts';

declare const self: DedicatedWorkerGlobalScope;

// In development the site talks to the mock API that the dev server provides, and to nothing else:
// a request for any other origin is refused here. Cloud machines must not send requests to
// chess.com, and this makes that the default. A build has no mock, and talks to chess.com.
const mock = import.meta.env.VITE_API_BASE;
const api = mock || CHESS_COM_API;
const cache = idbCache(() => ({ indexedDB: self.indexedDB, IDBKeyRange }));
const request: Net['fetch'] = (url, init) =>
  mock && new URL(url, self.location.href).origin !== self.location.origin
    ? Promise.reject(new TypeError('Development mode talks to the mock API only.'))
    : fetch(url, init);

const handle = createHost(
  () => ({
    net: { fetch: request, sleep },
    cache,
    api,
    clock: () => Date.now(),
  }),
  (m) => self.postMessage(m),
);
self.onmessage = (e: MessageEvent<ToWorker>) => handle(e.data);
