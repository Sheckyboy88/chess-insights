// The messages between the page and the worker that loads games and makes the report.
//
// The worker holds the games, so the page's thread never has to: it loads them, keeps them,
// works out the numbers and writes the report's HTML, and the page puts that HTML in place,
// draws the rating chart and runs the engine. A long career then never holds the page up.
//
// A lookup has an id, and everything the worker sends about it carries that id, so the page can
// tell a late answer about a lookup it has since replaced and drop it.

import type { RatingPool } from '../core/stats.ts';
import type { ArchivePlayer, Color, Filters, GameRecord, RatingStats, Result } from '../core/types.ts';
import type { Account } from './accounts.ts';
import type { LichessSignIn } from './lichess.ts';

/**
 * Why an engine check stopped when the report it was started on was replaced before it finished.
 * The worker gives it for a request about a lookup that is not its newest, and the page says it
 * in the check's card when it finds the same.
 */
export const REPORT_CHANGED = 'The report changed before the check finished.';

export type ToWorker =
  /**
   * Show a career: what this browser has kept of it at once, then what the sites add, newest
   * first. Asking again for the career that is showing carries on where it stopped. `force`
   * asks a site that said to wait (the visitor pressed "Try now"). `signedIn` is the visitor's
   * Lichess sign-in, sent only with a career that has the account it was signed in for. Its token
   * goes with that account's requests and no other's, for this lookup only, and the worker never
   * keeps it. A file still being read is stopped.
   */
  | {
      type: 'open';
      id: number;
      career: Account[];
      now: number;
      f: Filters;
      force?: boolean;
      signedIn?: LichessSignIn;
    }
  /**
   * Stop the lookup with this id: ask the sites nothing more. What has loaded stays, and the
   * report is drawn from it. Or stop the file being read under this id.
   */
  | { type: 'stop'; id: number }
  /** Draw the report again, for these filters. */
  | { type: 'view'; id: number; f: Filters; now: number }
  /**
   * The newest `want` losses that pass the filters, with their moves, for the engine check of
   * lookup `id`. Answered with `moves`, or with `moves-error` and why: REPORT_CHANGED when `id` is
   * not the newest lookup the worker has been asked for, by the time the moves are read.
   */
  | { type: 'moves'; id: number; req: number; want: number; f: Filters; now: number }
  /**
   * Every game of lookup `id`, for the career section, with the filters and the clock its report
   * was last drawn with. Answered with `career`.
   */
  | { type: 'career'; id: number; req: number }
  /** Read a PGN file and keep its games. Answered with `file`. */
  | { type: 'file'; id: number; file: Blob; now: number }
  /** Exchange the code Lichess sent back for a token. Answered with `signed-in`. */
  | { type: 'sign-in'; req: number; code: string; verifier: string; redirect: string; client: string }
  /** Give a Lichess token back. */
  | { type: 'sign-out'; token: string }
  /** Delete everything kept for these accounts ("chess.com:name"). */
  | { type: 'drop'; keys: string[] }
  /**
   * The workers of pages that have gone for good (closed, reloaded, or left and not kept in the
   * back-forward cache), by the `tab` each said when it was ready. A turn to ask a site that one
   * of them still holds is free at once: a reload carries on at once, where it would wait for the
   * closed page's turn to run out.
   */
  | { type: 'gone'; tabs: string[] };

/** What the line above the report says while games load, and once they stop. */
export interface Strip {
  /** loading: some site is still being asked. stopped: the visitor stopped it. trouble: a site said to wait, or stopped answering. done: everything is in. */
  phase: 'loading' | 'stopped' | 'trouble' | 'done';
  /** "Loading games for Hikaru" */
  title: string;
  /** "12 of 185 months: covers 2025 to 2026 so far" */
  line: string;
  /** What went wrong and when to try again, or what is being waited for. '' when nothing. */
  note: string;
  /** For the progress bar: how far, out of how much. `total` 0 when it is not known yet. */
  done: number;
  total: number;
  /** The progress bar's value in words: "12 of 185 months". */
  valuetext: string;
  /** Said once to a screen reader, when something worth hearing happens. '' otherwise. */
  say: string;
  /** A Lichess account being loaded without a sign-in: its name, so that the page can offer one. '' otherwise. */
  signIn: string;
}

/** The report, as HTML for the page to put in place. */
export interface ReportParts {
  /** false while games are still arriving: the numbers are shown, the sentences that draw conclusions are not. */
  final: boolean;
  who: string;
  filters: string;
  body: string;
  /** The time control the filters hold now: "all" when the one chosen has no games in the time class chosen. */
  tc: string;
  /** The rating chart's numbers, for the page to draw at the width it has. */
  rating: RatingStats | null;
  /** Games in the whole career. */
  games: number;
}

/** A loss with what the engine needs to replay it. */
export interface EngineGame {
  g: GameRecord;
  /** Every move in SAN. */
  san: string[];
  /** Every move in UCI. */
  uci: string[];
  /** The player's and the opponent's clock after each ply, in seconds, with holes where there is no reading. */
  clk: (number | undefined)[];
  /** The opponent, as the site names them, and their rating after the game. */
  opp: ArchivePlayer;
  /**
   * The opening's family, as the report names it ("Sicilian Defense"). The worker names it, so that
   * the page's script does without the table of openings.
   */
  fam: string;
}

export type FromWorker =
  /**
   * The worker has started, and takes messages: the connection holds them until it has. `tab`
   * names the loader worker among the browser's tabs, for `gone`.
   */
  | { type: 'ready'; tab?: string }
  | { type: 'strip'; id: number; strip: Strip }
  | ({ type: 'report'; id: number } & ReportParts)
  /**
   * The lookup has no games to draw yet, once what this browser kept has been read: the page shows
   * no report for it, and the report of another career that is still there goes. Not sent when
   * the lookup carries on the career of the one before it.
   */
  | { type: 'no-report'; id: number }
  /** Nothing can be shown: no account could be loaded, or none has a game. */
  | { type: 'error'; id: number; message: string }
  | { type: 'moves'; req: number; games: EngineGame[] }
  /**
   * Every game of the career, in the order they ended, as `gameRows` writes them. With the filters
   * and the clock the last report was drawn with, so that the career section keeps the games the
   * report keeps, and whether it is the sample. Sent only for a whole career: for one with games
   * missing, `games` is '' and `lack` says what is missing. `games` is '' too when the lookup is not
   * the worker's newest (`newer` when a newer one has taken its place), or has had no report.
   */
  | {
      type: 'career';
      req: number;
      games: string;
      f?: Filters;
      now?: number;
      sample?: boolean;
      lack?: Lack;
      newer?: boolean;
    }
  | { type: 'moves-error'; req: number; message: string }
  /** A file has been read: the account its games are kept under, or why there is none. */
  | { type: 'file'; id: number; account: Account | null; message: string }
  /** The sign-in's token, or why there is none. */
  | { type: 'signed-in'; req: number; token: string; message: string }
  /**
   * Lichess no longer takes this token: it answered 401 to a request that carried it. The page
   * forgets it, and gives nothing back for it. The lookup carries on without it.
   */
  | { type: 'signed-out'; token: string };

/**
 * What a career lacks once loading has ended, each month counted once however many accounts lack
 * it: the months that haven't loaded (failed, cut short, or never asked for), the months this
 * browser kept unfinished on an earlier visit that haven't come whole since (`stale`), the months
 * chess.com no longer has, and whether some account's months are not known on this visit, as when
 * it was stopped, or its site gave no answer, before its list of months came, or it is a file this
 * browser doesn't hold.
 */
export interface Lack {
  months: number;
  stale: number;
  gone: number;
  unknown: boolean;
}

/** A game as `career` sends it: the fields of its record that the career section reads, in order, and its site. */
type GameRow = [
  string,
  number,
  number,
  Color,
  Result,
  string,
  string,
  string,
  boolean,
  number,
  number,
  number,
  number,
];

/** The sites a game can be from, as a row numbers them. */
const SITES: readonly RatingPool[] = ['chess.com', 'Lichess', 'file'];

/**
 * Games as `career` sends them: JSON, each game an array of its record's fields `u`, `t`, `s`, `c`,
 * `r`, `m`, `k`, `tc`, `ra`, `me`, `op` and `n`, in that order, and then where it was played, as
 * the report has it (`site`, numbered by SITES). One string is copied from one thread to another in
 * a moment, where as many objects as there are games would hold the page up while it read them.
 */
export const gameRows = (games: readonly GameRecord[], site: (g: GameRecord) => RatingPool): string =>
  JSON.stringify(
    games.map((g): GameRow => [
      g.u,
      g.t,
      g.s,
      g.c,
      g.r,
      g.m,
      g.k,
      g.tc,
      g.ra,
      g.me,
      g.op,
      g.n,
      SITES.indexOf(site(g)),
    ]),
  );

const NONE: number[] = [];

/**
 * Games that `gameRows` wrote, as records, and where each was played. The opening, the first moves
 * and the clock readings are left empty.
 */
export function readRows(json: string): { games: GameRecord[]; site: Map<GameRecord, RatingPool> } {
  const site = new Map<GameRecord, RatingPool>();
  const games = (JSON.parse(json) as GameRow[]).map(([u, t, s, c, r, m, k, tc, ra, me, op, n, at]) => {
    const g: GameRecord = { u, t, s, c, r, m, k, tc, ra, me, op, e: '', p: '', n, ck: NONE };
    site.set(g, SITES[at] ?? 'file');
    return g;
  });
  return { games, site };
}
