// The messages between the page and the worker that loads and parses games.
// Every reply carries the id of the request it answers, so a late reply to an old request can be told apart.

import type { GameMoves, Loaded, Progress } from './loader.ts';

export type ToWorker =
  /** Load a player. Starting a load stops the one before it. `now` is the visitor's clock in ms. */
  | { type: 'load'; id: number; user: string; now: number }
  /** Stop the load in progress. */
  | { type: 'cancel' }
  /**
   * Fetch full moves for the engine check. `load` is the id of the load whose report the
   * games came from: when that load has been stopped or replaced, so is this.
   */
  | {
      type: 'moves';
      id: number;
      load: number;
      user: string;
      wanted: { month: string; games: { u: string; c: 'w' | 'b' }[] }[];
    }
  /** Delete the cached months of usernames that dropped off the recent list. */
  | { type: 'drop'; users: string[] };

export type FromWorker =
  | ({ type: 'progress'; id: number } & Progress)
  | ({ type: 'done'; id: number } & Loaded)
  /** The load was stopped. */
  | { type: 'stopped'; id: number }
  | { type: 'error'; id: number; message: string }
  | { type: 'moves'; id: number; games: GameMoves[] }
  | { type: 'moves-error'; id: number; message: string };
