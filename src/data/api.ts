// Asking chess.com's public API for JSON, with the retries the site has always used.
// Rule 2 of the brief (one request at a time, cached and conditional) is step 3's work:
// this file keeps today's behaviour exactly.

/** Where the public API lives. Development and the sample report point somewhere else. */
export const CHESS_COM_API = 'https://api.chess.com/pub';

/** The part of a fetch Response the site reads. */
export interface JsonResponse {
  ok: boolean;
  status: number;
  json(): Promise<unknown>;
}

/** The network and the clock, passed in so that tests and the sample report can replace them. */
export interface Net {
  fetch(url: string, init: { signal?: AbortSignal }): Promise<JsonResponse>;
  sleep(ms: number, signal?: AbortSignal): Promise<void>;
}

/**
 * A `fetch` that asks only the machine the page came from. Development mode uses it: there
 * the site talks to the stand-in for chess.com that the development server provides, and a
 * request for any other origin is refused before it is made. A cloud machine must never
 * send chess.com a request, and this makes that the default. `here` is the address the
 * script itself was loaded from.
 */
export const sameOriginOnly =
  (fetch: Net['fetch'], here: string): Net['fetch'] =>
  (url, init) =>
    new URL(url, here).origin === new URL(here).origin
      ? fetch(url, init)
      : Promise.reject(new TypeError('Development mode talks to the mock API only.'));

/** An error that carries the HTTP status that caused it. */
export class HttpError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.status = status;
  }
}

/** The two timer functions `sleep` is built on. Tests pass a clock of their own. */
export interface Timers {
  setTimeout: (fn: () => void, ms: number) => unknown;
  clearTimeout: (id: unknown) => void;
}

/** A `sleep` on the given timers: wait, and give up with an AbortError if the signal fires first. */
export const makeSleep =
  (timers: Timers): Net['sleep'] =>
  (ms, sig) =>
    new Promise((res, rej) => {
      const t = timers.setTimeout(res, ms);
      if (sig)
        sig.addEventListener(
          'abort',
          () => {
            timers.clearTimeout(t);
            rej(new DOMException('Aborted', 'AbortError'));
          },
          { once: true },
        );
    });

/** Wait, and give up with an AbortError if the signal fires first. */
export const sleep = makeSleep({
  setTimeout: (fn, ms) => setTimeout(fn, ms),
  clearTimeout: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
});

/**
 * GET a URL and read it as JSON.
 * A failed connection is tried five times in all, waiting 0.7 s and doubling.
 * A 429 or a 5xx is retried up to six times, waiting up to 12 s. 404 and 410 are "Not found".
 */
export async function getJSON(net: Net, url: string, sig?: AbortSignal): Promise<unknown> {
  let wait = 700;
  for (let attempt = 0; ; attempt++) {
    let r: JsonResponse;
    try {
      r = await net.fetch(url, { signal: sig });
    } catch (e) {
      if (sig?.aborted) throw e;
      if (attempt >= 4) throw new Error('Network error', { cause: e });
      await net.sleep(wait, sig);
      wait *= 2;
      continue;
    }
    if (r.ok) return r.json();
    if (r.status === 404 || r.status === 410) throw new HttpError('Not found', r.status);
    if ((r.status === 429 || r.status >= 500) && attempt < 6) {
      await net.sleep(wait, sig);
      wait = Math.min(wait * 2, 12000);
      continue;
    }
    throw new HttpError('HTTP ' + r.status, r.status);
  }
}
