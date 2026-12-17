// The page's side of a worker: starting it, holding messages until it says it is ready, passing
// messages both ways, and noticing when it fails.

import { describe, expect, it } from 'vitest';
import type { Filters } from '../../../src/core/types.ts';
import type { FromWorker, ToWorker } from '../../../src/data/protocol.ts';
import { connect, type WorkerLike } from '../../../src/worker/connect.ts';

interface Fake extends WorkerLike {
  /** What the page sent it. */
  heard: ToWorker[];
  /** How many times it was told to stop. */
  ended: number;
  /** The worker says something to the page. */
  say(m: FromWorker): void;
}

/** A place that makes workers and keeps every one it made. */
function workshop(endThrows = false): { made: Fake[]; make: () => WorkerLike } {
  const made: Fake[] = [];
  return {
    made,
    make: () => {
      const w: Fake = {
        heard: [],
        ended: 0,
        onmessage: null,
        onerror: null,
        postMessage: (m) => w.heard.push(m),
        terminate: () => {
          w.ended++;
          if (endThrows) throw new Error('This worker is already gone.');
        },
        say: (m) => w.onmessage!({ data: m }),
      };
      made.push(w);
      return w;
    },
  };
}

interface Wired {
  made: Fake[];
  send: (m: ToWorker) => void;
  /** What the page heard from its worker. */
  heard: FromWorker[];
  /** Each failure the page was told of, by the words that came with it. */
  failures: string[];
  /** For each message the page heard, how many messages the worker had been sent by then. */
  sentBy: number[];
}

function wired(endThrows = false): Wired {
  const { made, make } = workshop(endThrows);
  const heard: FromWorker[] = [];
  const failures: string[] = [];
  const sentBy: number[] = [];
  const send = connect(make)(
    (m) => {
      heard.push(m);
      sentBy.push(made.at(-1)!.heard.length);
    },
    (why) => failures.push(why),
  );
  return { made, send, heard, failures, sentBy };
}

const ALL: Filters = { cls: 'all', tc: 'all', per: 'all', rated: false };
const open = (id: number): ToWorker => ({
  type: 'open',
  id,
  career: [{ site: 'chess.com', name: 'someone' }],
  now: 0,
  f: ALL,
});
const stop = (id: number): ToWorker => ({ type: 'stop', id });
const VIEW: ToWorker = { type: 'view', id: 1, f: ALL, now: 0 };
const DROP: ToWorker = { type: 'drop', keys: ['chess.com:someone'] };
const READY: FromWorker = { type: 'ready' };
const ERROR: FromWorker = { type: 'error', id: 1, message: 'No.' };

describe('a connection to a worker', () => {
  it('starts no worker until the page asks for the connection, and then starts it at once', () => {
    const { made, make } = workshop();
    const connected = connect(make);
    expect(made).toHaveLength(0);
    connected(
      () => undefined,
      () => undefined,
    );
    expect(made).toHaveLength(1);
  });

  it('passes messages both ways, in order, to the one worker', () => {
    const c = wired();
    c.made[0].say(READY);
    c.send(open(1));
    c.send(stop(1));
    expect(c.made).toHaveLength(1);
    expect(c.made[0].heard).toEqual([open(1), stop(1)]);
    c.made[0].say(ERROR);
    c.made[0].say({ type: 'error', id: 2, message: 'Not that either.' });
    expect(c.heard).toEqual([READY, ERROR, { type: 'error', id: 2, message: 'Not that either.' }]);
    expect(c.failures).toEqual([]);
  });
});

describe('a worker that has not said it is ready', () => {
  it('is sent nothing: messages wait, in order', () => {
    const c = wired();
    c.send(open(1));
    c.send(VIEW);
    c.send(DROP);
    expect(c.made).toHaveLength(1);
    expect(c.made[0].heard).toEqual([]);
  });

  it('is sent every waiting message, in order, when it says it is ready, and the page hears "ready" after them', () => {
    const c = wired();
    c.send(open(1));
    c.send(VIEW);
    c.send(DROP);
    c.made[0].say({ type: 'ready', tab: 'tab-1' });
    expect(c.made[0].heard).toEqual([open(1), VIEW, DROP]);
    expect(c.heard).toEqual([{ type: 'ready', tab: 'tab-1' }]);
    expect(c.sentBy).toEqual([3]);
  });

  it('is sent a message at once once it is ready, and the waiting ones are not sent twice', () => {
    const c = wired();
    c.send(open(1));
    c.made[0].say(READY);
    c.send(VIEW);
    expect(c.made[0].heard).toEqual([open(1), VIEW]);
  });

  it('never hears of a lookup that was stopped while it waited: the stop takes the lookup back, and neither is sent', () => {
    const c = wired();
    c.send(open(1));
    c.send(stop(1));
    c.made[0].say(READY);
    expect(c.made[0].heard).toEqual([]);
    expect(c.heard).toEqual([READY]);
  });

  it('is sent the other lookups that wait when one is stopped: only the lookup the stop names is taken back', () => {
    const c = wired();
    c.send(open(1));
    c.send(open(2));
    c.send(stop(1));
    c.made[0].say(READY);
    expect(c.made[0].heard).toEqual([open(2)]);
  });

  it('is sent a stop that names no waiting lookup, in its place among the others', () => {
    const c = wired();
    c.send(DROP);
    c.send(stop(7));
    c.send(open(8));
    c.made[0].say(READY);
    expect(c.made[0].heard).toEqual([DROP, stop(7), open(8)]);
  });

  it('is sent the stop of a lookup it has already been sent, once it is ready, and the stop takes nothing back', () => {
    const c = wired();
    c.made[0].say(READY);
    c.send(open(1));
    c.send(stop(1));
    expect(c.made[0].heard).toEqual([open(1), stop(1)]);
  });

  it('is sent nothing that waited when it fails before it is ready, and neither is the worker that replaces it', () => {
    const c = wired();
    c.send(open(1));
    c.send(DROP);
    c.made[0].onerror!({});
    expect(c.failures).toEqual(['']);
    c.send(open(2));
    expect(c.made).toHaveLength(2);
    c.made[1].say(READY);
    expect(c.made[0].heard).toEqual([]);
    expect(c.made[1].heard).toEqual([open(2)]);
  });

  it('that replaces one that was ready waits for its own "ready" before it is sent anything', () => {
    const c = wired();
    c.made[0].say(READY);
    c.made[0].onerror!({});
    c.send(open(2));
    expect(c.made[1].heard).toEqual([]);
    c.made[1].say(READY);
    expect(c.made[1].heard).toEqual([open(2)]);
  });

  it('that failed is not made ready by a late "ready": its replacement still waits for its own', () => {
    const c = wired();
    c.made[0].onerror!({});
    c.send(open(2));
    c.made[0].say(READY);
    expect(c.made[0].heard).toEqual([]);
    expect(c.made[1].heard).toEqual([]);
    expect(c.heard).toEqual([]);
    c.made[1].say(READY);
    expect(c.made[1].heard).toEqual([open(2)]);
  });
});

describe('a worker that fails', () => {
  it('is reported with the words the browser gave, and is stopped', () => {
    const c = wired();
    c.made[0].onerror!({ message: 'Uncaught ReferenceError: x is not defined' });
    expect(c.failures).toEqual(['Uncaught ReferenceError: x is not defined']);
    expect(c.made[0].ended).toBe(1);
  });

  it.each([
    ['no words', {}],
    ['empty words', { message: '' }],
  ])('is reported with nothing when the browser gave %s, as when its file did not arrive', (_what, event) => {
    const c = wired();
    c.made[0].onerror!(event);
    expect(c.failures).toEqual(['']);
  });

  it('is not started again until the page has something to say', () => {
    const c = wired();
    c.made[0].onerror!({});
    expect(c.made).toHaveLength(1);
  });

  it('is replaced by the next message, which goes to the new worker and to no other', () => {
    const c = wired();
    c.made[0].say(READY);
    c.send(stop(1));
    c.made[0].onerror!({});
    c.send(open(2));
    c.send(stop(3));
    expect(c.made).toHaveLength(2);
    c.made[1].say(READY);
    expect(c.made[0].heard).toEqual([stop(1)]);
    expect(c.made[1].heard).toEqual([open(2), stop(3)]);
    c.made[1].say(ERROR);
    expect(c.heard).toEqual([READY, READY, ERROR]);
  });

  it('is not started again only to be told to stop: it is doing nothing, and its file is not fetched for that', () => {
    const c = wired();
    c.made[0].onerror!({});
    c.send(stop(1));
    c.send(stop(1));
    expect(c.made).toHaveLength(1);
    // Every other message starts it again, and a later one that stops something is passed on.
    c.send(DROP);
    c.send(stop(1));
    expect(c.made).toHaveLength(2);
    c.made[1].say(READY);
    expect(c.made[1].heard).toEqual([DROP, stop(1)]);
    expect(c.failures).toEqual(['']);
  });

  it('is heard no more: nothing it says or does afterwards reaches the page', () => {
    const c = wired();
    c.made[0].onerror!({ message: 'First.' });
    c.made[0].say(ERROR);
    c.made[0].onerror!({ message: 'Again.' });
    expect(c.heard).toEqual([]);
    expect(c.failures).toEqual(['First.']);
    expect(c.made[0].ended).toBe(1);
    // Nor once it has been replaced, when the page would take it for trouble with the new one.
    c.send(open(1));
    c.made[0].onerror!({ message: 'And again.' });
    c.made[0].say(ERROR);
    expect(c.heard).toEqual([]);
    expect(c.failures).toEqual(['First.']);
    expect(c.made).toHaveLength(2);
    expect(c.made[1].ended).toBe(0);
  });

  it('is reported each time, when the worker that replaced it fails as well', () => {
    const c = wired();
    c.made[0].onerror!({});
    c.send(open(1));
    c.made[1].onerror!({ message: 'Still not there.' });
    c.send(open(2));
    expect(c.failures).toEqual(['', 'Still not there.']);
    expect(c.made).toHaveLength(3);
    c.made[2].say(READY);
    expect(c.made[2].heard).toEqual([open(2)]);
  });

  it('is reported and replaced even when stopping it throws', () => {
    const c = wired(true);
    c.made[0].onerror!({});
    expect(c.failures).toEqual(['']);
    c.send(open(1));
    expect(c.made).toHaveLength(2);
    c.made[1].say(READY);
    expect(c.made[1].heard).toEqual([open(1)]);
  });
});
