// What a source of games (chess.com, Lichess) is given, what it reports as it goes, and how it ends.
// A source asks for what this browser does not have yet, newest first, keeps each month in the
// store as it arrives, and tells the career. It never asks for a finished month it has.

import type { GameDetail, GameRecord, Profile, Site } from '../core/types.ts';
import { pause, type Breaker, type Pause } from './breaker.ts';
import type { Client, Failed, Waiting } from './client.ts';
import type { MonthEntry, Store } from './store.ts';

export interface SourceEnv {
  client: Client;
  store: Store;
  /** The visitor's clock, in ms. */
  now(): number;
  /** Wait, and reject with an AbortError if the signal stops first. */
  sleep(ms: number, signal: AbortSignal): Promise<void>;
}

/** What a source tells the career as it goes. */
export interface Feed {
  profile(p: Profile): void;
  /** Every month the account can have games in, as "YYYY/MM", once the source knows them. */
  plan(months: string[]): void;
  /**
   * A month is in, and has been kept (or the store refused it, and it lives in memory). With
   * `part`, only the games of it that have come so far, kept as a month not finished: more are on
   * their way (Lichess), and it is told again as they come, and whole once they are all in.
   */
  month(ym: string, m: MonthEntry, part?: boolean): void;
  /** A month could not be loaded. */
  failed(ym: string): void;
  /** The client is waiting before it asks again; null once it asks. */
  waiting(w: Waiting | null): void;
  /**
   * Lichess no longer takes the visitor's sign-in: it answered 401 to a request that carried the
   * token. The rest is asked for without it. Lichess only.
   */
  signedOut(): void;
}

export type Outcome =
  | { end: 'done' }
  /** No such player. */
  | { end: 'missing' }
  /** An account that has been closed. */
  | { end: 'closed' }
  /** An account with no games. */
  | { end: 'empty' }
  /**
   * The site refused, went on saying to slow down, or stopped answering: it is asked no more for
   * now. `pause` is the pause the source set on the site for every tab (`trouble`), or null when
   * the browser seems to be offline, which pauses nothing.
   */
  | { end: 'trouble'; why: Pause; failed: Failed; pause: Breaker | null };

/**
 * End in trouble. The site is paused for every account and every tab first, unless the browser
 * seems to be offline: no answer, and none from the page's own server either, which is no fault of
 * the site's. A source calls this while it still holds the site's turn (`Client.hold`), so that no
 * tab is given the turn between the trouble and the pause.
 */
export async function trouble(
  env: SourceEnv,
  site: Site,
  why: Pause,
  failed: Failed,
): Promise<Outcome & { end: 'trouble' }> {
  const offline = why === 'no-answer' && failed.connection === false;
  const p = offline
    ? null
    : await pause(env.store, site, why, env.now(), {
        ...(why === 'error' ? { status: failed.status } : {}),
        ...(failed.after !== undefined ? { least: failed.after } : {}),
      });
  return { end: 'trouble', why, failed, pause: p };
}

/** A month's games and their details, in the order the games ended, the two lists side by side. */
export function inOrder(g: GameRecord[], d: GameDetail[]): { g: GameRecord[]; d: GameDetail[] } {
  const order = g.map((_, i) => i).sort((a, b) => g[a].t - g[b].t || a - b);
  return { g: order.map((i) => g[i]), d: order.map((i) => d[i]) };
}

/**
 * A month, kept: with `part`, what has come of it so far, kept only over less of it (`Store.put`).
 * A store that cannot keep it (a full disk) is no reason to stop: the month is in memory, and the
 * store says from then on that it keeps nothing.
 */
export async function keep(
  env: SourceEnv,
  account: string,
  ym: string,
  m: MonthEntry,
  d: readonly GameDetail[],
  part?: boolean,
): Promise<void> {
  await env.store.put(account, ym, m, d, part).catch(() => undefined);
}

/** A profile's fields the report shows, each only when it has the right type. */
export function cleanProfile(x: unknown): Profile {
  const p: Profile = {};
  if (typeof x !== 'object' || x === null) return p;
  const o = x as Record<string, unknown>;
  for (const k of ['username', 'name', 'title', 'avatar', 'url'] as const)
    if (typeof o[k] === 'string' && o[k]) p[k] = o[k];
  if (typeof o.joined === 'number' && isFinite(o.joined)) p.joined = o.joined;
  return p;
}
