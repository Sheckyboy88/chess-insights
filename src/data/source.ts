// What a source of games (chess.com, Lichess) is given, what it reports as it goes, and how it ends.
// A source asks for what this browser does not have yet, newest first, keeps each month in the
// store as it arrives, and tells the career. It never asks for a finished month it has.

import type { GameDetail, GameRecord, Profile } from '../core/types.ts';
import type { Pause } from './breaker.ts';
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
  /** A month is in, and has been kept (or the store refused it, and it lives in memory). */
  month(ym: string, m: MonthEntry): void;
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
  /** The site refused, went on saying to slow down, or stopped answering: it is asked no more for now. */
  | { end: 'trouble'; why: Pause; failed: Failed };

/** A month's games and their details, in the order the games ended, the two lists side by side. */
export function inOrder(g: GameRecord[], d: GameDetail[]): { g: GameRecord[]; d: GameDetail[] } {
  const order = g.map((_, i) => i).sort((a, b) => g[a].t - g[b].t || a - b);
  return { g: order.map((i) => g[i]), d: order.map((i) => d[i]) };
}

/** A month, kept. A store that cannot keep it (a full disk) is no reason to stop: the month is in memory. */
export async function keep(
  env: SourceEnv,
  account: string,
  ym: string,
  m: MonthEntry,
  d: readonly GameDetail[],
): Promise<void> {
  await env.store.put(account, ym, m, d).catch(() => undefined);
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
