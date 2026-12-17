// How much memory a value keeps alive, and how much is in use, for the tests of what a reading
// holds. Node is asked for its garbage collector, which it gives only to a context made after it
// has been told to.

import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

setFlagsFromString('--expose-gc');
const gc = runInNewContext('gc') as () => void;

/** The heap in use once everything that can be collected has been. */
function used(): number {
  gc();
  gc();
  return process.memoryUsage().heapUsed;
}

/** The bytes of the heap in use, once everything that can be collected has been. */
export const heapNow = used;

/**
 * The bytes that what `make` gives back keeps alive, and that nothing else does: the heap with it,
 * less the heap once it has gone. Everything `make` made and did not give back is collected first.
 */
export function heldBy(make: () => unknown): number {
  const box: { kept: unknown } = { kept: make() };
  const withIt = used();
  box.kept = null;
  return withIt - used();
}

export const MB = 1024 * 1024;
