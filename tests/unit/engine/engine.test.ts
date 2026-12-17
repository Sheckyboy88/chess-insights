// The engine's side of the page: loading Stockfish and asking it about a position.
// The worker here is a stand-in that writes down what it is sent and says what the test tells it to.

import { describe, expect, it } from 'vitest';
import {
  createEngine,
  ENGINE_CRASHED,
  ENGINE_FILE,
  ENGINE_LOAD_MS,
  type Engine,
  type EngineWorker,
} from '../../../src/engine/engine.ts';
import { settle } from '../../support/clock.ts';

interface FakeWorker extends EngineWorker {
  sent: string[];
  dead: boolean;
  /** Say a line, as the engine would. */
  say(line: unknown): void;
}

function fakeWorker(): FakeWorker {
  const w: FakeWorker = {
    sent: [],
    dead: false,
    onmessage: null,
    onerror: null,
    postMessage: (line) => w.sent.push(line),
    terminate: () => {
      w.dead = true;
    },
    say: (line) => w.onmessage?.({ data: line }),
  };
  return w;
}

interface Bench {
  engine: Engine;
  /** Every worker the engine has started, in order. */
  workers: FakeWorker[];
  /** Timers that are set and have not been cleared: how long each was set for, and what it runs. */
  timers: Map<number, { ms: number; fn: () => void }>;
  /** How many timers were ever set. */
  set: number;
}

function bench(make: () => FakeWorker = fakeWorker): Bench {
  const workers: FakeWorker[] = [];
  const timers = new Map<number, { ms: number; fn: () => void }>();
  const b: Bench = {
    workers,
    timers,
    set: 0,
    engine: createEngine({
      make: () => {
        const w = make();
        workers.push(w);
        return w;
      },
      setTimeout: (fn, ms) => {
        timers.set(++b.set, { ms, fn });
        return b.set;
      },
      clearTimeout: (id) => timers.delete(id as number),
    }),
  };
  return b;
}

/** A loaded engine and its worker, with what was sent while loading cleared away. */
async function loaded(): Promise<{ b: Bench; w: FakeWorker }> {
  const b = bench();
  const p = b.engine.load();
  const w = b.workers[0];
  w.say('uciok');
  w.say('readyok');
  await p;
  w.sent.length = 0;
  return { b, w };
}

const failure = async (p: Promise<unknown>): Promise<unknown> => {
  try {
    await p;
  } catch (e) {
    return e;
  }
  throw new Error('It did not fail.');
};

describe('the engine file', () => {
  it('sits beside the page, in engine/', () => {
    expect(ENGINE_FILE).toBe('engine/stockfish-18-lite-single.js');
  });

  it('is given 135 seconds to load: the 45 the page used to give it and the 90 it gave the CDN', () => {
    expect(ENGINE_LOAD_MS).toBe(45_000 + 90_000);
  });
});

describe('loading the engine', () => {
  it('starts nothing until it is asked to', () => {
    const b = bench();
    expect(b.workers).toEqual([]);
    expect(b.engine.loaded).toBe(false);
  });

  it('says "uci", then "isready", and is loaded when the engine says "readyok"', async () => {
    const b = bench();
    const p = b.engine.load();
    const w = b.workers[0];
    expect(w.sent).toEqual(['uci']);
    w.say('id name Stockfish 18 Lite');
    w.say('option name Hash type spin default 16 min 1 max 33554432');
    expect(w.sent).toEqual(['uci']);
    w.say('uciok');
    expect(w.sent).toEqual(['uci', 'isready']);
    expect(b.engine.loaded).toBe(false);
    w.say('readyok');
    await p;
    expect(b.engine.loaded).toBe(true);
    expect(w.dead).toBe(false);
  });

  it('sets one timer for the whole load and clears it when the engine is ready', async () => {
    const b = bench();
    const p = b.engine.load();
    expect([...b.timers.values()].map((t) => t.ms)).toEqual([ENGINE_LOAD_MS]);
    b.workers[0].say('uciok');
    b.workers[0].say('readyok');
    await p;
    expect(b.timers.size).toBe(0);
    expect(b.set).toBe(1);
  });

  it('asked for twice loads once', async () => {
    const b = bench();
    const first = b.engine.load();
    const second = b.engine.load();
    expect(second).toBe(first);
    b.workers[0].say('uciok');
    b.workers[0].say('readyok');
    await first;
    expect(b.engine.load()).toBe(first);
    expect(b.workers).toHaveLength(1);
  });

  it('gives up when the engine takes too long, and stops the worker', async () => {
    const b = bench();
    const p = b.engine.load();
    b.workers[0].say('uciok');
    b.timers.get(1)!.fn();
    const e = (await failure(p)) as Error;
    expect(e).toBeInstanceOf(Error);
    expect(e.message).toBe('The engine took too long to load.');
    expect(b.workers[0].dead).toBe(true);
    expect(b.engine.loaded).toBe(false);
  });

  it('pays no attention to an engine that answers after it was given up on', async () => {
    const b = bench();
    const p = b.engine.load();
    b.timers.get(1)!.fn();
    await failure(p);
    b.workers[0].say('uciok');
    b.workers[0].say('readyok');
    expect(b.workers[0].sent).toEqual(['uci']);
    expect(b.engine.loaded).toBe(false);
  });

  it('says so when the worker cannot start, and keeps the browser from reporting it twice', async () => {
    const b = bench();
    const p = b.engine.load();
    let prevented = 0;
    b.workers[0].onerror!({ preventDefault: () => prevented++ });
    const e = (await failure(p)) as Error;
    expect(e.message).toBe('The engine could not start in this browser.');
    expect(prevented).toBe(1);
    expect(b.workers[0].dead).toBe(true);
    expect(b.timers.size).toBe(0);
  });

  it('copes with an error event that has nothing to prevent', async () => {
    const b = bench();
    const p = b.engine.load();
    b.workers[0].onerror!({});
    expect(((await failure(p)) as Error).message).toBe('The engine could not start in this browser.');
  });

  it('copes with a worker that cannot be stopped', async () => {
    const b = bench(() => {
      const w = fakeWorker();
      w.terminate = () => {
        throw new Error('already gone');
      };
      return w;
    });
    const p = b.engine.load();
    b.timers.get(1)!.fn();
    expect(((await failure(p)) as Error).message).toBe('The engine took too long to load.');
  });

  it('hands on whatever the browser threw when a worker could not be made at all', async () => {
    const thrown = new DOMException('The operation is insecure.', 'SecurityError');
    const b = bench(() => {
      throw thrown;
    });
    expect(await failure(b.engine.load())).toBe(thrown);
    expect(b.timers.size).toBe(0);
    expect(b.engine.loaded).toBe(false);
  });

  it('can be tried again after a failure, with a new worker', async () => {
    const b = bench();
    const first = b.engine.load();
    b.timers.get(1)!.fn();
    await failure(first);
    const second = b.engine.load();
    expect(second).not.toBe(first);
    expect(b.workers).toHaveLength(2);
    b.workers[1].say('uciok');
    b.workers[1].say('readyok');
    await second;
    expect(b.engine.loaded).toBe(true);
    expect(b.workers[1].dead).toBe(false);
  });

  it('reads a line that is not text as text', async () => {
    const b = bench();
    const p = b.engine.load();
    b.workers[0].say({ toString: () => 'uciok' });
    b.workers[0].say({ toString: () => 'readyok' });
    await p;
    expect(b.engine.loaded).toBe(true);
  });
});

describe('asking about a position', () => {
  it('tells the engine a new game is starting', async () => {
    const { b, w } = await loaded();
    b.engine.newGame();
    expect(w.sent).toEqual(['ucinewgame']);
  });

  it('sends the moves so far and searches to the depth asked for, for at most 0.4 seconds', async () => {
    const { b, w } = await loaded();
    const p = b.engine.evalPos(['e2e4', 'e7e5', 'g1f3'], 12);
    expect(w.sent).toEqual(['position startpos moves e2e4 e7e5 g1f3', 'go depth 12 movetime 400']);
    w.say('bestmove b8c6');
    await p;
  });

  it('asks about the starting position with no moves at all', async () => {
    const { b, w } = await loaded();
    const p = b.engine.evalPos([], 8);
    expect(w.sent).toEqual(['position startpos', 'go depth 8 movetime 400']);
    w.say('info depth 8 score cp 31 nodes 900 pv e2e4');
    w.say('bestmove e2e4');
    expect(await p).toBe(31);
  });

  it('answers with the last score the engine gave before its best move', async () => {
    const { b, w } = await loaded();
    const p = b.engine.evalPos(['e2e4', 'e7e5'], 12);
    w.say('info depth 1 score cp 12 pv g1f3');
    w.say('info depth 5 score cp 48 pv g1f3');
    w.say('info string NNUE evaluation using nn.nnue');
    w.say('info depth 12 score cp 27 pv g1f3');
    w.say('bestmove g1f3 ponder b8c6');
    expect(await p).toBe(27);
  });

  it("turns the score to White's view when it is Black to move", async () => {
    const { b, w } = await loaded();
    const p = b.engine.evalPos(['e2e4'], 12);
    // After one ply Black is to move, and the engine says Black is 40 worse.
    w.say('info depth 12 score cp -40 pv e7e5');
    w.say('bestmove e7e5');
    expect(await p).toBe(40);
  });

  it.each([
    ['mate in 3 for the side to move, White', ['e2e4', 'e7e5'], 'score mate 3', 9970],
    ['mate in 3 for the side to move, Black', ['e2e4'], 'score mate 3', -9970],
    ['the side to move, White, mated in 2', ['e2e4', 'e7e5'], 'score mate -2', -9980],
  ])('writes %s as a number near 10,000', async (_what, moves, score, expected) => {
    const { b, w } = await loaded();
    const p = b.engine.evalPos(moves, 12);
    w.say(`info depth 12 ${score} pv a1a2`);
    w.say('bestmove a1a2');
    expect(await p).toBe(expected);
  });

  it('answers 0 when the engine gives a best move and no score', async () => {
    const { b, w } = await loaded();
    const p = b.engine.evalPos(['e2e4'], 12);
    w.say('bestmove (none)');
    // Black to move: 0 from Black's view is -0 from White's, which is still nothing.
    expect(Math.abs(await p)).toBe(0);
  });

  it('answers each position from its own lines', async () => {
    const { b, w } = await loaded();
    const first = b.engine.evalPos([], 12);
    w.say('info depth 12 score cp 90 pv e2e4');
    w.say('bestmove e2e4');
    expect(await first).toBe(90);
    const second = b.engine.evalPos(['e2e4'], 12);
    w.say('bestmove e7e5');
    // The 90 belonged to the search before.
    expect(Math.abs(await second)).toBe(0);
  });

  it('pays no attention to lines that come when nothing was asked', async () => {
    const { b, w } = await loaded();
    w.say('info depth 3 score cp 500 pv e2e4');
    w.say('bestmove e2e4');
    const p = b.engine.evalPos([], 12);
    w.say('bestmove e2e4');
    expect(await p).toBe(0);
  });
});

describe('an engine whose worker fails after it has loaded', () => {
  /** What became of an answer so far: 'waiting', 'answered', or the words it failed with. */
  const watch = (p: Promise<unknown>): (() => string) => {
    let now = 'waiting';
    p.then(
      () => (now = 'answered'),
      (e: unknown) => (now = e instanceof Error ? e.message : `not an error: ${String(e)}`),
    );
    return () => now;
  };

  it('fails the position it was asked about, stops the worker, and keeps the browser from reporting the error twice', async () => {
    const { b, w } = await loaded();
    const answer = watch(b.engine.evalPos(['e2e4'], 12));
    let prevented = 0;
    w.onerror!({ preventDefault: () => prevented++ });
    await settle();
    expect(answer()).toBe(ENGINE_CRASHED);
    expect(ENGINE_CRASHED).toBe('The engine crashed in this browser.');
    expect(prevented).toBe(1);
    expect(w.dead).toBe(true);
    expect(b.engine.loaded).toBe(false);
  });

  it('says so to whatever it is asked next, until it is loaded again', async () => {
    const { b, w } = await loaded();
    w.onerror!({});
    expect(() => b.engine.newGame()).toThrow(ENGINE_CRASHED);
    const answer = watch(b.engine.evalPos([], 12));
    await settle();
    expect(answer()).toBe(ENGINE_CRASHED);
    expect(w.sent).toEqual([]);
  });

  it('starts a new worker the next time it is loaded, which answers as the first did', async () => {
    const { b, w } = await loaded();
    w.onerror!({});
    const again = b.engine.load();
    expect(b.workers).toHaveLength(2);
    const fresh = b.workers[1];
    expect(fresh.sent).toEqual(['uci']);
    fresh.say('uciok');
    fresh.say('readyok');
    await again;
    expect(b.engine.loaded).toBe(true);
    b.engine.newGame();
    const p = b.engine.evalPos(['e2e4'], 12);
    fresh.say('info depth 12 score cp -40 pv e7e5');
    fresh.say('bestmove e7e5');
    expect(await p).toBe(40);
    expect(w.sent).toEqual([]);
    // An error that the first worker raises late is not taken for the new worker's.
    w.onerror!({});
    expect(b.engine.loaded).toBe(true);
    expect(fresh.dead).toBe(false);
  });

  it('copes with a failed worker that cannot be stopped', async () => {
    const { b, w } = await loaded();
    w.terminate = () => {
      throw new Error('already gone');
    };
    const answer = watch(b.engine.evalPos([], 12));
    w.onerror!({});
    await settle();
    expect(answer()).toBe(ENGINE_CRASHED);
    expect(b.engine.loaded).toBe(false);
  });
});
