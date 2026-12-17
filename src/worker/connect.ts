// The page's side of a worker: start it, pass messages both ways, and notice when it fails.
// It takes the worker as an argument, so the same code runs in the browser and in tests.

import type { FromWorker, ToWorker } from '../data/protocol.ts';

/**
 * The part of a Worker the page uses. `In` is what the page sends it and `Out` what it sends back:
 * the loader's protocol unless said otherwise. The career section's worker has a protocol of its
 * own (src/ui/career/protocol.ts).
 */
export interface WorkerLike<In = ToWorker, Out = FromWorker> {
  postMessage(m: In): void;
  terminate(): void;
  onmessage: ((e: { data: Out }) => void) | null;
  /** The browser's event carries its own words when the worker threw, and none when its file did not arrive. */
  onerror: ((e: { message?: string }) => void) | null;
}

/**
 * A connection to a worker: hand it a listener, and a function to call when the worker fails,
 * and get back a way to send.
 */
export type Connect<In = ToWorker, Out = FromWorker> = (
  listen: (m: Out) => void,
  failed: (why: string) => void,
) => (m: In) => void;

/**
 * `make` starts the worker. It is started at once, and started again by the next message after it
 * has failed. A message that only stops what the worker is doing is the exception: a worker that has
 * failed is doing nothing, and its file is not fetched again to be told so.
 *
 * Messages wait here until the worker says it is ready, and are then sent in order. The listener
 * hears "ready" too, after them. A lookup that is stopped while it is still waiting here is taken
 * back, and neither it nor the stop is ever sent: a visitor who presses "Cancel" while the
 * worker's file is still arriving has asked chess.com for nothing, where before the lookup's first
 * request went out all the same.
 *
 * A worker fails when its file does not arrive (the connection dropped, or a release replaced
 * the file while the page was open) or when it throws. Either way it will never answer, and
 * before this was handled the page waited for it for ever. `failed` is told the browser's own
 * words, which are empty when a file did not arrive. The event is not cancelled, so the
 * browser goes on to treat the error as it treats any other.
 */
export const connect =
  <In extends { type: string } = ToWorker, Out extends { type: string } = FromWorker>(
    make: () => WorkerLike<In, Out>,
  ): Connect<In, Out> =>
  (listen, failed) => {
    let w: WorkerLike<In, Out> | null = null;
    let ready = false;
    let waiting: In[] = [];
    const open = (): WorkerLike<In, Out> => {
      const made = make();
      ready = false;
      // A worker that has failed is finished with: nothing more is heard from it.
      made.onmessage = (e) => {
        if (w !== made) return;
        if (e.data.type === 'ready') {
          ready = true;
          const sent = waiting;
          waiting = [];
          for (const m of sent) made.postMessage(m);
        }
        listen(e.data);
      };
      made.onerror = (e) => {
        if (w !== made) return;
        w = null;
        waiting = [];
        try {
          made.terminate();
        } catch {
          // It is already gone.
        }
        failed(e.message || '');
      };
      return made;
    };
    w = open();
    return (m) => {
      if (!w && m.type === 'stop') return;
      w ??= open();
      if (ready) {
        w.postMessage(m);
        return;
      }
      if (m.type === 'stop') {
        // Only the loader's protocol has "stop", and with it the lookup it stops.
        const id = (m as { id?: number }).id;
        const i = waiting.findIndex((x) => x.type === 'open' && (x as { id?: number }).id === id);
        if (i >= 0) {
          waiting.splice(i, 1);
          return;
        }
      }
      waiting.push(m);
    };
  };
