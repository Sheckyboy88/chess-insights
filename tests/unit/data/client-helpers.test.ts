// Two small parts of the request layer that the client is built with: the wait between two
// attempts, on timers the caller gives, and the fetch that development mode uses, which asks only
// the machine the page came from, so that a cloud machine never sends chess.com or Lichess a request.

import { describe, expect, it, vi } from 'vitest';
import {
  CHESS_COM_POLICY,
  createClient,
  Failed,
  makeSleep,
  sameOriginOnly,
  type Answer,
  type Fetch,
  type FetchInit,
} from '../../../src/data/client.ts';

const failure = async (p: Promise<unknown>): Promise<Error> => {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error('It did not fail.');
};

describe('waiting', () => {
  const timers = (): {
    setTimeout: ReturnType<typeof vi.fn<(fn: () => void, ms: number) => unknown>>;
    clearTimeout: ReturnType<typeof vi.fn<(id: unknown) => void>>;
    fire: () => void;
  } => {
    let run: (() => void) | undefined;
    return {
      setTimeout: vi.fn((fn: () => void) => {
        run = fn;
        return 7;
      }),
      clearTimeout: vi.fn(),
      fire: () => run?.(),
    };
  };

  it('ends when the timer for the time asked for fires, and not before', async () => {
    const t = timers();
    let done = false;
    const p = makeSleep(t)(1000, new AbortController().signal).then(() => (done = true));
    expect(t.setTimeout).toHaveBeenCalledWith(expect.any(Function), 1000);
    await Promise.resolve();
    expect(done).toBe(false);
    t.fire();
    await p;
    expect(done).toBe(true);
  });

  it('is cut short with an AbortError, and its timer put away, when it is told to stop', async () => {
    const t = timers();
    const stop = new AbortController();
    const p = makeSleep(t)(60_000, stop.signal);
    stop.abort();
    const e = await failure(p);
    expect(e.name).toBe('AbortError');
    expect(t.clearTimeout).toHaveBeenCalledWith(7);
  });

  it('starts no timer when it was told to stop before it began', async () => {
    const t = timers();
    const stop = new AbortController();
    stop.abort();
    expect((await failure(makeSleep(t)(1000, stop.signal))).name).toBe('AbortError');
    expect(t.setTimeout).not.toHaveBeenCalled();
  });

  it('ends with the signal’s own AbortError where there is one, and with an AbortError of its own where the stop gave another reason', async () => {
    const own = new AbortController();
    own.abort();
    expect(await failure(makeSleep(timers())(1000, own.signal))).toBe(own.signal.reason);
    const other = new AbortController();
    other.abort(new Error('The page was closed.'));
    const e = await failure(makeSleep(timers())(1000, other.signal));
    expect([e instanceof DOMException, e.name]).toEqual([true, 'AbortError']);
  });
});

describe('a fetch that asks only the machine the page came from', () => {
  const HERE = 'http://localhost:8000/src/worker/loader.worker.ts';
  const init = (): FetchInit => ({
    method: 'GET',
    headers: {},
    signal: new AbortController().signal,
    cache: 'default',
    referrerPolicy: 'no-referrer',
    credentials: 'omit',
  });
  const fenced = (): { fetch: Fetch; asked: string[] } => {
    const asked: string[] = [];
    const fetch = sameOriginOnly((url) => {
      asked.push(url);
      const a: Answer = {
        ok: true,
        status: 200,
        headers: { get: () => null },
        text: () => Promise.resolve(JSON.stringify({ from: url })),
        body: null,
      };
      return Promise.resolve(a);
    }, HERE);
    return { fetch, asked };
  };

  it.each([
    ['the stand-in for chess.com on the same machine', 'http://localhost:8000/mock-api/pub/player/someone'],
    ['the stand-in for Lichess on the same machine', 'http://localhost:8000/mock-lichess/api/user/someone'],
    ['an address without a machine in it', '/mock-api/pub/player/someone'],
  ])('lets through %s', async (_what, url) => {
    const f = fenced();
    const r = await f.fetch(url, init());
    expect(JSON.parse(await r.text())).toEqual({ from: url });
    expect(f.asked).toEqual([url]);
  });

  it.each([
    ['chess.com', 'https://api.chess.com/pub/player/someone'],
    ['Lichess', 'https://lichess.org/api/user/someone'],
    ['another port of this machine', 'http://localhost:4173/mock-api/pub/player/someone'],
    ['this machine by another name', 'http://127.0.0.1:8000/mock-api/pub/player/someone'],
    ['the same machine over https', 'https://localhost:8000/mock-api/pub/player/someone'],
    ['an address that names its machine without a scheme', '//api.chess.com/pub/player/someone'],
  ])('refuses %s before any request is made', async (_what, url) => {
    const f = fenced();
    const e = await failure(f.fetch(url, init()));
    expect(e).toBeInstanceOf(TypeError);
    expect(e.message).toBe('Development mode talks to the stand-ins only.');
    expect(f.asked).toEqual([]);
  });

  it('is taken by the client for a connection that dropped: tried again after each wait, and given up as "no answer"', async () => {
    const f = fenced();
    const waits: number[] = [];
    const client = createClient({
      fetch: f.fetch,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
      policy: () => CHESS_COM_POLICY,
    });
    const e = await failure(
      client.json('https://api.chess.com/pub/player/someone', { signal: new AbortController().signal }),
    );
    expect(e).toBeInstanceOf(Failed);
    expect([(e as Failed).trouble, (e as Failed).status]).toEqual(['no-answer', 0]);
    expect(waits).toEqual([1000, 2000, 4000]);
    expect(f.asked).toEqual([]);
  });
});
