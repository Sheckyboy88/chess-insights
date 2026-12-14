// Asking for JSON, and trying again when chess.com or the connection says "not now".

import { describe, expect, it, vi } from 'vitest';
import {
  CHESS_COM_API,
  getJSON,
  HttpError,
  makeSleep,
  sameOriginOnly,
  type Net,
} from '../../../src/data/api.ts';
import { reply, scripted } from '../../support/net.ts';

const URL_ = `${CHESS_COM_API}/player/someone`;
const failure = async (p: Promise<unknown>): Promise<Error & { status?: number; cause?: unknown }> => {
  try {
    await p;
  } catch (e) {
    return e as Error;
  }
  throw new Error('It did not fail.');
};

describe('asking for JSON', () => {
  it('gives the answer', async () => {
    const s = scripted(() => reply(200, { username: 'someone' }));
    expect(await getJSON(s.net, URL_)).toEqual({ username: 'someone' });
    expect(s.asked).toEqual([URL_]);
    expect(s.waits).toEqual([]);
  });

  it.each([404, 410])('says "Not found" for a %d, at once', async (status) => {
    const s = scripted(() => reply(status));
    const e = await failure(getJSON(s.net, URL_));
    expect(e).toBeInstanceOf(HttpError);
    expect(e.message).toBe('Not found');
    expect(e.status).toBe(status);
    expect(s.asked).toHaveLength(1);
  });

  it.each([400, 401, 403])(
    'gives up at once on a %d, which trying again would not change',
    async (status) => {
      const s = scripted(() => reply(status));
      const e = await failure(getJSON(s.net, URL_));
      expect(e.message).toBe(`HTTP ${status}`);
      expect(e.status).toBe(status);
      expect(s.asked).toHaveLength(1);
      expect(s.waits).toEqual([]);
    },
  );

  it('tries again after a 429, waiting 0.7 seconds', async () => {
    const s = scripted((_url, nth) => (nth === 1 ? reply(429) : reply(200, { ok: true })));
    expect(await getJSON(s.net, URL_)).toEqual({ ok: true });
    expect(s.asked).toHaveLength(2);
    expect(s.waits).toEqual([700]);
  });

  it.each([429, 500, 502, 503])(
    'asks seven times in all for a %d that does not go away, doubling the wait up to 12 seconds',
    async (status) => {
      const s = scripted(() => reply(status));
      const e = await failure(getJSON(s.net, URL_));
      expect(e.message).toBe(`HTTP ${status}`);
      expect(s.asked).toHaveLength(7);
      expect(s.waits).toEqual([700, 1400, 2800, 5600, 11200, 12000]);
    },
  );

  it('asks five times in all when the connection keeps dropping, doubling the wait', async () => {
    const s = scripted(() => 'network');
    const e = await failure(getJSON(s.net, URL_));
    expect(e.message).toBe('Network error');
    expect(e.cause).toBeInstanceOf(TypeError);
    expect(s.asked).toHaveLength(5);
    expect(s.waits).toEqual([700, 1400, 2800, 5600]);
  });

  it('carries on after a dropped connection comes back', async () => {
    const s = scripted((_url, nth) => (nth <= 2 ? 'network' : reply(200, [1, 2, 3])));
    expect(await getJSON(s.net, URL_)).toEqual([1, 2, 3]);
    expect(s.waits).toEqual([700, 1400]);
  });

  it('counts dropped connections and busy answers as attempts of the same request', async () => {
    // Dropped, dropped, busy, busy, dropped: the fifth attempt is a drop, and five is where drops stop.
    const kinds = ['network', 'network', 503, 503, 'network'] as const;
    const s = scripted((_url, nth) => {
      const k = kinds[nth - 1];
      return k === 'network' ? k : reply(k);
    });
    expect((await failure(getJSON(s.net, URL_))).message).toBe('Network error');
    expect(s.asked).toHaveLength(5);
    expect(s.waits).toEqual([700, 1400, 2800, 5600]);
  });

  it('stops without another attempt when it is told to stop while a request is out', async () => {
    const stop = new AbortController();
    const s = scripted(() => {
      stop.abort();
      return 'network';
    });
    const e = await failure(getJSON(s.net, URL_, stop.signal));
    expect(e.name).toBe('AbortError');
    expect(s.asked).toHaveLength(1);
    expect(s.waits).toEqual([]);
  });

  it('stops while it is waiting to try again', async () => {
    const stop = new AbortController();
    const s = scripted(() => reply(503));
    const net: Net = {
      fetch: (url, init) => s.net.fetch(url, init),
      sleep: (ms, signal) => {
        stop.abort();
        return s.net.sleep(ms, signal);
      },
    };
    const e = await failure(getJSON(net, URL_, stop.signal));
    expect(e.name).toBe('AbortError');
    expect(s.asked).toHaveLength(1);
  });
});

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

  it('ends when the timer fires', async () => {
    const t = timers();
    let done = false;
    const p = makeSleep(t)(700).then(() => (done = true));
    expect(t.setTimeout).toHaveBeenCalledWith(expect.any(Function), 700);
    await Promise.resolve();
    expect(done).toBe(false);
    t.fire();
    await p;
    expect(done).toBe(true);
  });

  it('is cut short, and its timer put away, when it is told to stop', async () => {
    const t = timers();
    const stop = new AbortController();
    const p = makeSleep(t)(12000, stop.signal);
    stop.abort();
    const e = await failure(p);
    expect(e.name).toBe('AbortError');
    expect(t.clearTimeout).toHaveBeenCalledWith(7);
  });
});

describe('a fetch that asks only the machine the page came from', () => {
  const HERE = 'http://localhost:8000/src/worker/loader.worker.ts';
  const fenced = (): { fetch: Net['fetch']; asked: string[] } => {
    const asked: string[] = [];
    const fetch = sameOriginOnly((url) => {
      asked.push(url);
      return Promise.resolve({ ok: true, status: 200, json: () => Promise.resolve({ from: url }) });
    }, HERE);
    return { fetch, asked };
  };

  it.each([
    ['an address on the same machine', 'http://localhost:8000/mock-api/pub/player/someone'],
    ['an address without a machine in it', '/mock-api/pub/player/someone'],
  ])('lets through %s', async (_what, url) => {
    const f = fenced();
    const r = await f.fetch(url, {});
    expect(await r.json()).toEqual({ from: url });
    expect(f.asked).toEqual([url]);
  });

  it.each([
    ['chess.com', `${CHESS_COM_API}/player/someone`],
    ['another port of this machine', 'http://localhost:4173/mock-api/pub/player/someone'],
    ['this machine by another name', 'http://127.0.0.1:8000/mock-api/pub/player/someone'],
    ['the same machine over https', 'https://localhost:8000/mock-api/pub/player/someone'],
    ['an address that names its machine without a scheme', '//api.chess.com/pub/player/someone'],
  ])('refuses %s before any request is made', async (_what, url) => {
    const f = fenced();
    const e = await failure(f.fetch(url, {}));
    expect(e).toBeInstanceOf(TypeError);
    expect(e.message).toBe('Development mode talks to the mock API only.');
    expect(f.asked).toEqual([]);
  });

  it('is retried like a dropped connection by the loader, and ends as a network error', async () => {
    const waits: number[] = [];
    const net: Net = {
      fetch: fenced().fetch,
      sleep: (ms) => {
        waits.push(ms);
        return Promise.resolve();
      },
    };
    const e = await failure(getJSON(net, `${CHESS_COM_API}/player/someone`));
    expect(e.message).toBe('Network error');
    expect(waits).toEqual([700, 1400, 2800, 5600]);
  });
});
