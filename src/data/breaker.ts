// The circuit breaker: once a site has refused this browser, told it to slow down and gone on
// saying so, or stopped answering, no tab asks that site again until a pause has passed. The
// pause is kept in the store, so a reload or a second tab respects it too, and a lookup already
// running in another tab is refused its next turn (`leaseTurn` in client.ts). A source sets the
// pause while it still holds the site's turn, so that no tab is given the turn between the
// trouble and the pause. The visitor can always ask at once ("Try now"), which is the one way
// past it.

import type { Site } from '../core/types.ts';
import type { Trouble } from './client.ts';
import type { Store } from './store.ts';

/** Why a site was paused. `twice`: two months in a row failed, so the site is asked no more for now. */
export type Pause = Trouble | 'twice';

export interface Breaker {
  /** Until when, in ms. */
  until: number;
  why: Pause;
  /** The status the site answered, where the page names it ('error'). */
  status?: number;
}

/** How long each kind of trouble pauses a site, in ms. */
export const PAUSE_MS: Readonly<Record<Pause, number>> = {
  // chess.com's block of a client that asked too much. It says nothing of how long it lasts.
  blocked: 60 * 60 * 1000,
  refused: 60 * 60 * 1000,
  // Still too many requests after every wait the client makes.
  'slow-down': 10 * 60 * 1000,
  // A 429 that asked for a longer wait than the client makes: at least this, and as long as it asked.
  later: 10 * 60 * 1000,
  twice: 5 * 60 * 1000,
  server: 5 * 60 * 1000,
  error: 5 * 60 * 1000,
  'no-answer': 5 * 60 * 1000,
  unreadable: 5 * 60 * 1000,
  'not-found': 0,
};

/**
 * The longest a pause lasts, in ms: an hour, the pause after a refusal. A site that asks for a
 * longer wait is asked again after an hour, once, at the visitor's next lookup.
 */
export const PAUSE_CAP = 60 * 60 * 1000;

const keyOf = (site: Site): string => `breaker|${site}`;

/** The pause on a site, if one is running at `now`. A store that cannot be read has none. */
export async function pauseOn(store: Pick<Store, 'get'>, site: Site, now: number): Promise<Breaker | null> {
  let b: unknown;
  try {
    b = await store.get(keyOf(site));
  } catch {
    return null;
  }
  if (typeof b !== 'object' || b === null) return null;
  const { until, why, status } = b as Partial<Breaker>;
  // A kind of pause this code names, not a name every object has ("toString"), and an end that
  // comes: a pause with no end would keep the site from being asked for good.
  if (
    typeof until !== 'number' ||
    !isFinite(until) ||
    typeof why !== 'string' ||
    !Object.prototype.hasOwnProperty.call(PAUSE_MS, why) ||
    until <= now
  )
    return null;
  const out: Breaker = { until, why };
  if (typeof status === 'number' && status >= 100 && status <= 599 && Math.floor(status) === status)
    out.status = status;
  return out;
}

/**
 * Pause a site from `now`, for as long as `why` says, or for `least` ms when that is longer, up to
 * PAUSE_CAP. Returns the pause. A store that cannot keep it keeps nothing: the page still says to wait.
 */
export async function pause(
  store: Pick<Store, 'set'>,
  site: Site,
  why: Pause,
  now: number,
  more: { status?: number; least?: number } = {},
): Promise<Breaker> {
  const least = more.least !== undefined && more.least > 0 ? Math.min(more.least, PAUSE_CAP) : 0;
  const ms = Math.max(PAUSE_MS[why], least);
  const b: Breaker = { until: now + ms, why };
  if (more.status !== undefined) b.status = more.status;
  await store.set(keyOf(site), b).catch(() => undefined);
  return b;
}

/** End a site's pause: the visitor asked to try now. */
export async function unpause(store: Pick<Store, 'set'>, site: Site): Promise<void> {
  await store.set(keyOf(site), null).catch(() => undefined);
}
