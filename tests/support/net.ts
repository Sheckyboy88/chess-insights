// A network for unit tests: it answers from a function the test gives, at once, and its
// `sleep` returns at once and writes down how long it was asked to wait.

import type { JsonResponse, Net } from '../../src/data/api.ts';
import { createMockApi, type MockPlayer } from '../../src/fixtures/mock-api.ts';

export const reply = (status: number, data: unknown = {}): JsonResponse => ({
  ok: status >= 200 && status < 300,
  status,
  json: () => Promise.resolve(data),
});

/** What a test's network answers a request with. 'network' is a connection that drops. */
export type Answer = JsonResponse | 'network';

export interface Scripted {
  net: Net;
  /** Every address asked for, in order. */
  asked: string[];
  /** Every wait the code asked for, in milliseconds, in order. */
  waits: number[];
}

const aborted = (): DOMException => new DOMException('The operation was aborted.', 'AbortError');

/** `answer` is given the address and how many times it has been asked for, from 1. */
export function scripted(answer: (url: string, nth: number) => Answer | Promise<Answer>): Scripted {
  const asked: string[] = [];
  const waits: number[] = [];
  const times = new Map<string, number>();
  return {
    asked,
    waits,
    net: {
      fetch: async (url, init) => {
        if (init.signal?.aborted) throw aborted();
        asked.push(url);
        const nth = (times.get(url) ?? 0) + 1;
        times.set(url, nth);
        const a = await answer(url, nth);
        if (init.signal?.aborted) throw aborted();
        if (a === 'network') throw new TypeError('Failed to fetch');
        return a;
      },
      sleep: (ms, signal) => {
        waits.push(ms);
        return signal?.aborted ? Promise.reject(aborted()) : Promise.resolve();
      },
    },
  };
}

/** A network that is the mock API for these players, under `api`. */
export function mockNet(api: string, players: readonly MockPlayer[]): Scripted {
  const mock = createMockApi(api, players);
  return scripted((url) => {
    const r = mock(new URL(url).pathname);
    return r === 'network' ? r : reply(r.status, r.body ? (JSON.parse(r.body) as unknown) : {});
  });
}
