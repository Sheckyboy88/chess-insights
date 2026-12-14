// The worker's side of the protocol: it owns the network and the cache, and it parses.
// It takes its surroundings as arguments, so the same code runs in the loader worker,
// in the sample worker and in tests.

import type { MonthCache } from '../data/cache.ts';
import { loadMoves, loadPlayer, type LoaderDeps } from '../data/loader.ts';
import type { FromWorker, ToWorker } from '../data/protocol.ts';

export interface HostDeps extends Omit<LoaderDeps, 'cache'> {
  cache: MonthCache;
}

/** What an error says, as the page will show it. */
const say = (e: unknown): string => (e as { message?: string }).message || String(e);

/**
 * `deps` is asked for once per load, with the visitor's clock, because the sample report
 * builds its games around that moment.
 */
export function createHost(
  deps: (now: number) => HostDeps,
  post: (m: FromWorker) => void,
): (m: ToWorker) => void {
  /** One controller per load. Starting a load, or a cancel, aborts the newest. */
  const controllers = new Map<number, AbortController>();
  let current: { ac: AbortController; deps: HostDeps } | null = null;

  return (m) => {
    if (m.type === 'cancel') {
      current?.ac.abort();
    } else if (m.type === 'load') {
      current?.ac.abort();
      const ac = new AbortController();
      const d = deps(m.now);
      current = { ac, deps: d };
      controllers.set(m.id, ac);
      const { id } = m;
      loadPlayer(m.user, m.now, d, ac.signal, (p) => post({ type: 'progress', id, ...p })).then(
        (r) => post({ type: 'done', id, ...r }),
        (e: unknown) =>
          post(
            (e as { name?: string }).name === 'AbortError'
              ? { type: 'stopped', id }
              : { type: 'error', id, message: say(e) },
          ),
      );
    } else if (m.type === 'moves') {
      const { id } = m;
      const d = current?.deps ?? deps(0);
      loadMoves(m.user, m.wanted, d, controllers.get(m.load)?.signal).then(
        (games) => post({ type: 'moves', id, games }),
        (e: unknown) => post({ type: 'moves-error', id, message: say(e) }),
      );
    } else {
      const d = current?.deps ?? deps(0);
      for (const u of m.users) void d.cache.drop(u);
    }
  };
}
