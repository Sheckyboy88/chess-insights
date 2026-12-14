/// <reference lib="webworker" />
// The worker behind the sample report. It writes a synthetic career and serves it to the
// ordinary loader through a stand-in for fetch, so the sample goes through exactly the code
// a real account does. It sends no request anywhere and keeps nothing.

import { CHESS_COM_API, sleep } from '../data/api.ts';
import { noCache } from '../data/cache.ts';
import type { ToWorker } from '../data/protocol.ts';
import { sampleFetch } from '../fixtures/sample.ts';
import { createHost } from './host.ts';

declare const self: DedicatedWorkerGlobalScope;

const handle = createHost(
  (now) => ({
    net: { fetch: sampleFetch(CHESS_COM_API, now), sleep },
    cache: noCache,
    api: CHESS_COM_API,
    clock: () => Date.now(),
  }),
  (m) => self.postMessage(m),
);
self.onmessage = (e: MessageEvent<ToWorker>) => handle(e.data);
