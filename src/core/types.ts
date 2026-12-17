// The shapes the analysis works with. No code here.

/** A player inside one game of a chess.com monthly archive. */
export interface ArchivePlayer {
  username?: string;
  /** The player's rating after the game. */
  rating?: number | string;
  /** chess.com's result code: win, checkmated, resigned, timeout, agreed, ... */
  result?: string;
  '@id'?: string;
  uuid?: string;
}

/** One game as chess.com's monthly archive lists it. Every field is optional because archives vary. */
export interface ArchiveGame {
  url?: string;
  pgn?: string;
  time_control?: string;
  end_time?: number;
  start_time?: number;
  rated?: boolean;
  accuracies?: { white: number; black: number };
  tcn?: string;
  uuid?: string;
  initial_setup?: string;
  fen?: string;
  time_class?: string;
  rules?: string;
  white?: ArchivePlayer;
  black?: ArchivePlayer;
  /** Opening URL, for example https://www.chess.com/openings/Italian-Game. */
  eco?: string;
  tournament?: string;
  match?: string;
}

/** The body of a monthly archive. */
export interface ArchiveMonth {
  games?: ArchiveGame[];
}

/** The player profile. Only the fields the report shows. */
export interface Profile {
  username?: string;
  name?: string;
  title?: string;
  avatar?: string;
  url?: string;
  joined?: number;
}

export type Color = 'w' | 'b';
/** 1 is a win, 0.5 a draw, 0 a loss. */
export type Result = 0 | 0.5 | 1;

/**
 * The compact record kept for each game. The short names are the stored format:
 * the IndexedDB cache holds these objects as they are, so renaming a field
 * orphans every returning visitor's cache.
 */
export interface GameRecord {
  /** Game URL. Also the key used to drop duplicates. */
  u: string;
  /** End time, in seconds since 1970. */
  t: number;
  /** Start time, in seconds since 1970. 0 when the PGN does not give one. */
  s: number;
  /** The colour the player had. */
  c: Color;
  r: Result;
  /** How it ended: the loser's result code, or the player's own for a draw. */
  m: string;
  /** Time class: bullet, blitz, rapid or daily, and from Lichess also ultrabullet or classical. */
  k: string;
  /** Time control as chess.com writes it: "300", "180+2", "1/86400". */
  tc: string;
  /** Rated or not. */
  ra: boolean;
  /** The player's rating after the game. */
  me: number;
  /** The opponent's rating after the game. */
  op: number;
  /** Opening slug from chess.com's opening URL. */
  e: string;
  /** The first 8 plies in SAN, separated by spaces. */
  p: string;
  /** Number of plies played. */
  n: number;
  /**
   * Eight clock readings in seconds, -1 where unknown: the player's clock after
   * their moves 10, 20 and 30, the opponent's after theirs, then each side's last reading.
   */
  ck: number[];
}

/** Where a game was played: chess.com, Lichess, or a file that does not say. */
export type Site = 'chess.com' | 'lichess' | 'file';

/**
 * What is kept of a game besides its compact record: what the report does not read on every
 * redraw. It is stored apart from the records, so that drawing a report reads only the records.
 * Like the record, the short names are the stored format.
 */
export interface GameDetail {
  /** The game's address: the record's `u`, which pairs the two. */
  u: string;
  /** Where it was played. */
  site: Site;
  /** The opponent's name as the site writes it. '' when it is not known. */
  o: string;
  /** Every move, in chess.com's move code (tcn), castling as the king's move of two squares. '' when the moves could not be read. */
  mv: string;
  /** The clock after each ply in tenths of a second, -1 where there is no reading. Empty when the game has no clock readings at all. */
  cl: number[];
  /** The final position, as FEN. '' when it is not known. */
  f: string;
  /** The start position, as FEN, when it is not the usual one. */
  sf?: string;
  /** Accuracy scores, the player's and the opponent's, where the site gives them. */
  ac?: [number, number];
  /** How it ended for White and for Black, in chess.com's result codes ("win", "checkmated", "agreed", ...). */
  rs: [string, string];
  /** The opening: chess.com's opening address, or the opening's code and name ("B90 Sicilian Defense: Najdorf Variation"). '' when none. */
  op: string;
}

/** A game with its place in a sitting. */
export interface SessionGame extends GameRecord {
  /** Position in the session, from 1. 0 for daily games, which have no session. */
  sn: number;
  /** Result of the game before it in the session, or -1 at the start of one. */
  pv: number;
  /** Losses in a row immediately before it in the session. */
  lb: number;
}

/** The filters above the report. */
export interface Filters {
  /** Time class, or "all". */
  cls: string;
  /** Time control, or "all". */
  tc: string;
  /** "all", "12m", "3m" or a year such as "2024". */
  per: string;
  rated: boolean;
}

/** Games, wins, draws, losses. */
export interface Agg {
  n: number;
  w: number;
  d: number;
  l: number;
}

export interface OpeningRow extends Agg {
  name: string;
  /** The longest opening sequence at least half of the games share. Set for the rows that are shown. */
  line?: string;
}

export interface FirstMoveRow extends Agg {
  mv: string;
}

export interface OpeningSide {
  rows: OpeningRow[];
  more: number;
  best: OpeningRow | null;
  worst: OpeningRow | null;
  firsts: FirstMoveRow[];
  min: number;
}

export interface ClockRow {
  /** 1 for wins, 0 for losses. */
  res: number;
  /** Move number: 10, 20 or 30. */
  mv: number;
  my: number;
  op: number;
  n: number;
}

export interface ClockStats {
  tc: string;
  base: number;
  thr: number;
  n: number;
  L: number;
  W: number;
  rows: ClockRow[];
  lessT: number;
  under: number;
  onTime: number;
  wOnTime: number;
}

export interface RatingMonth {
  /** Year times 12 plus the month, from 0. */
  key: number;
  lo: number;
  hi: number;
  close: number;
  n: number;
}

export interface RatingStats {
  cls: string;
  months: RatingMonth[];
  peak: { v: number; t: number };
  now: number;
  nowT: number;
  n: number;
  years: Map<number, number>;
  /** Set only when the games come from more than one site: the one whose rating this is (see the `pool` argument of `stats`). */
  site?: 'chess.com' | 'Lichess' | 'file';
}

export interface TiltStats {
  start: Agg;
  win: Agg;
  draw: Agg;
  l1: Agg;
  l2: Agg;
  l3: Agg;
}

/** Counts of how games ended, keyed by result (1, 0.5, 0) and then by result code. */
export type EndStats = Record<Result, Record<string, number>>;

export interface Stats {
  all: Agg;
  col: Record<Color, Agg>;
  len: Agg[];
  ses: Agg[];
  tilt: TiltStats;
  end: EndStats;
  openings: Record<Color, OpeningSide>;
  clock: ClockStats | null;
  rating: RatingStats | null;
  clsN: Record<string, number>;
  tcN: Record<string, number>;
  nSess: number;
}

export interface Finding {
  /** Weight used to order findings. */
  w: number;
  /** Kind: color, clock, time, len, short, op, tilt, ses, rating or base. */
  k: string;
  /** The sentence. */
  t: string;
}

/** One of the player's moves as the engine saw it. */
export interface EngineMove {
  /** Ply index of the move, from 0. */
  i: number;
  before: number;
  after: number;
  drop: number;
  /** Seconds on the player's clock before the move. */
  left: number;
}

export interface BlunderReport {
  moves: EngineMove[];
  winning: boolean;
  blunders: EngineMove[];
}
