/// <reference lib="webworker" />
// The worker behind the sample report. It writes a synthetic career and serves it to the ordinary
// chess.com source through a stand-in for fetch, so the sample goes through exactly the code a
// real account does. It sends no request anywhere and keeps nothing.

import { CHESS_COM_POLICY, createClient, sleep } from '../data/client.ts';
import { LICHESS } from '../data/lichess.ts';
import type { ToWorker } from '../data/protocol.ts';
import { memoryStore } from '../data/store.ts';
import { sampleFetch, SAMPLE_API } from '../fixtures/sample.ts';
import { createHost, type HostEnv } from './host.ts';

declare const self: DedicatedWorkerGlobalScope;

const handle = createHost(
  (now): HostEnv => ({
    store: memoryStore(),
    client: createClient({ fetch: sampleFetch(SAMPLE_API, now), sleep, policy: () => CHESS_COM_POLICY }),
    now: () => Date.now(),
    sleep,
    setTimeout: (fn, ms) => setTimeout(fn, ms),
    clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
    chessCom: SAMPLE_API,
    lichess: LICHESS,
    read: () => Promise.reject(new Error('The sample reads no files.')),
    sample: true,
  }),
  (m) => self.postMessage(m),
);
self.onmessage = (e: MessageEvent<ToWorker>) => handle(e.data);
self.postMessage({ type: 'ready' });
