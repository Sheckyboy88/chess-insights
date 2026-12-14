// The page's side of a worker: starting it, passing messages both ways, and noticing when it fails.

import { describe, expect, it } from 'vitest';
import type { FromWorker, ToWorker } from '../../../src/data/protocol.ts';
import { connect, type WorkerLike } from '../../../src/worker/connect.ts';

interface Fake extends WorkerLike {
  /** What the page sent it. */
  heard: ToWorker[];
  /** How many times it was told to stop. */
  ended: number;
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
}

function wired(endThrows = false): Wired {
  const { made, make } = workshop(endThrows);
  const heard: FromWorker[] = [];
  const failures: string[] = [];
  const send = connect(make)(
    (m) => heard.push(m),
    (why) => failures.push(why),
  );
  return { made, send, heard, failures };
}

const CANCEL: ToWorker = { type: 'cancel' };
const LOAD: ToWorker = { type: 'load', id: 1, user: 'someone', now: 0 };
const STOPPED: FromWorker = { type: 'stopped', id: 1 };

describe('a connection to a worker', () => {
  it('starts no worker until the page asks for the connection, and then starts it at once', () => {
    const { made, make } = workshop();
    const open = connect(make);
    expect(made).toHaveLength(0);
    open(
      () => undefined,
      () => undefined,
    );
    expect(made).toHaveLength(1);
  });

  it('passes messages both ways, in order, to the one worker', () => {
    const c = wired();
    c.send(LOAD);
    c.send(CANCEL);
    expect(c.made).toHaveLength(1);
    expect(c.made[0].heard).toEqual([LOAD, CANCEL]);
    c.made[0].onmessage!({ data: STOPPED });
    c.made[0].onmessage!({ data: { type: 'error', id: 2, message: 'No.' } });
    expect(c.heard).toEqual([STOPPED, { type: 'error', id: 2, message: 'No.' }]);
    expect(c.failures).toEqual([]);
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
    c.send(CANCEL);
    c.made[0].onerror!({});
    c.send(LOAD);
    c.send(CANCEL);
    expect(c.made).toHaveLength(2);
    expect(c.made[0].heard).toEqual([CANCEL]);
    expect(c.made[1].heard).toEqual([LOAD, CANCEL]);
    c.made[1].onmessage!({ data: STOPPED });
    expect(c.heard).toEqual([STOPPED]);
  });

  it('is not started again only to be told to stop: it is doing nothing, and its file is not fetched for that', () => {
    const c = wired();
    c.made[0].onerror!({});
    c.send(CANCEL);
    c.send(CANCEL);
    expect(c.made).toHaveLength(1);
    // Every other message starts it again, and a later one that stops it is passed on.
    const DROP: ToWorker = { type: 'drop', users: ['someone'] };
    c.send(DROP);
    c.send(CANCEL);
    expect(c.made).toHaveLength(2);
    expect(c.made[1].heard).toEqual([DROP, CANCEL]);
    expect(c.failures).toEqual(['']);
  });

  it('is heard no more: nothing it says or does afterwards reaches the page', () => {
    const c = wired();
    c.made[0].onerror!({ message: 'First.' });
    c.made[0].onmessage!({ data: STOPPED });
    c.made[0].onerror!({ message: 'Again.' });
    expect(c.heard).toEqual([]);
    expect(c.failures).toEqual(['First.']);
    expect(c.made[0].ended).toBe(1);
    // Nor once it has been replaced, when the page would take it for trouble with the new one.
    c.send(LOAD);
    c.made[0].onerror!({ message: 'And again.' });
    c.made[0].onmessage!({ data: STOPPED });
    expect(c.heard).toEqual([]);
    expect(c.failures).toEqual(['First.']);
    expect(c.made).toHaveLength(2);
    expect(c.made[1].ended).toBe(0);
  });

  it('is reported each time, when the worker that replaced it fails as well', () => {
    const c = wired();
    c.made[0].onerror!({});
    c.send(LOAD);
    c.made[1].onerror!({ message: 'Still not there.' });
    c.send(LOAD);
    expect(c.failures).toEqual(['', 'Still not there.']);
    expect(c.made).toHaveLength(3);
    expect(c.made[2].heard).toEqual([LOAD]);
  });

  it('is reported and replaced even when stopping it throws', () => {
    const c = wired(true);
    c.made[0].onerror!({});
    expect(c.failures).toEqual(['']);
    c.send(LOAD);
    expect(c.made).toHaveLength(2);
    expect(c.made[1].heard).toEqual([LOAD]);
  });
});
