// A clock the tests own. Nothing in a test waits for real time: timers sit in a list, and
// the test runs them one at a time, in the order a browser would, as fast as the machine goes.

/** Timers set through Node's own setImmediate are counted, so that `settle` knows when they are done. */
const realSetImmediate = globalThis.setImmediate;
const realClearImmediate = globalThis.clearImmediate;
const waiting = new Set<NodeJS.Immediate>();

// fake-indexeddb does every step of its work on setImmediate, and looks the function up
// each time it needs it. Counting those calls is how a test knows the database has gone quiet.
const countingSetImmediate = (fn: (...args: unknown[]) => void, ...args: unknown[]): NodeJS.Immediate => {
  const im = realSetImmediate(() => {
    waiting.delete(im);
    fn(...args);
  });
  waiting.add(im);
  return im;
};
Object.defineProperties(countingSetImmediate, Object.getOwnPropertyDescriptors(realSetImmediate));
globalThis.setImmediate = countingSetImmediate as typeof setImmediate;
globalThis.clearImmediate = (im: NodeJS.Immediate | undefined) => {
  if (im) waiting.delete(im);
  realClearImmediate(im);
};

const turn = (): Promise<void> => new Promise((res) => realSetImmediate(res));

/**
 * Wait until everything that does not depend on a timer has happened: promise callbacks,
 * and the database's own queued steps. Real time passes. The test's clock does not move.
 */
export async function settle(): Promise<void> {
  for (let turns = 0; turns < 200_000; turns++) {
    await turn();
    if (waiting.size) continue;
    // Once more: a promise callback that ran in the last turn may have queued more work.
    await turn();
    if (!waiting.size) return;
  }
  throw new Error('The work never settled: something keeps queueing more.');
}

interface Timer {
  id: number;
  at: number;
  fn: () => void;
}

export class VirtualClock {
  /** The time, in milliseconds since 1970. */
  time: number;
  private seq = 0;
  private timers = new Map<number, Timer>();
  /** How many timers have run. */
  ran = 0;

  constructor(start: number) {
    this.time = start;
  }

  now = (): number => this.time;

  setTimeout = (fn: () => void, ms = 0): number => {
    const id = ++this.seq;
    // A browser treats a delay it cannot read as none.
    const delay = Number.isFinite(+ms) ? Math.max(0, +ms) : 0;
    this.timers.set(id, { id, at: this.time + delay, fn });
    return id;
  };

  clearTimeout = (id: unknown): void => {
    this.timers.delete(id as number);
  };

  /** How many timers are waiting. */
  get pending(): number {
    return this.timers.size;
  }

  /** The timer that is due first. Timers due at the same moment run in the order they were set. */
  private next(): Timer | undefined {
    let first: Timer | undefined;
    for (const t of this.timers.values())
      if (!first || t.at < first.at || (t.at === first.at && t.id < first.id)) first = t;
    return first;
  }

  /** When the next timer is due, or undefined when none is waiting. */
  get nextAt(): number | undefined {
    return this.next()?.at;
  }

  /**
   * Run every timer due up to and including `until`, one at a time, letting everything each
   * one started finish before the next. `afterEach` is called once all the timers of a moment
   * have run. Leaves the time at `until`.
   */
  async advanceTo(until: number, afterEach?: (time: number) => void): Promise<void> {
    await settle();
    for (;;) {
      const t = this.next();
      if (!t || t.at > until) break;
      this.timers.delete(t.id);
      this.time = t.at;
      this.ran++;
      t.fn();
      await settle();
      const after = this.next();
      if (afterEach && (!after || after.at > t.at)) afterEach(t.at);
    }
    if (until > this.time) this.time = until;
  }

  /**
   * Run the one timer that is due first, whenever it is due, and everything it started.
   * Returns false when no timer was waiting. For tests that must stop in the middle of work
   * that takes no time on this clock.
   */
  async step(): Promise<boolean> {
    await settle();
    const t = this.next();
    if (!t) return false;
    this.timers.delete(t.id);
    this.time = t.at;
    this.ran++;
    t.fn();
    await settle();
    return true;
  }

  advance(ms: number, afterEach?: (time: number) => void): Promise<void> {
    return this.advanceTo(this.time + ms, afterEach);
  }

  /** Run timers until none is left, however far in the future. Gives up after `limit` of them. */
  async runAll(afterEach?: (time: number) => void, limit = 100_000): Promise<void> {
    await settle();
    for (let n = 0; ; n++) {
      const at = this.nextAt;
      if (at === undefined) return;
      if (n >= limit) throw new Error(`More than ${limit} moments passed and timers are still waiting.`);
      await this.advanceTo(at, afterEach);
    }
  }
}
