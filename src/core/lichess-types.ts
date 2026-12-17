// The shapes Lichess's API gives: one game from the export of a player's games, the public
// profile of a player, and the answers of the sign-in. No code here.
//
// A field is required here only where Lichess's specification says it is always there.
// Everything else is optional, and a reader has to cope without it.

/** How fast a game is. Lichess decides it from the clock: see `LichessClock.totalTime`. */
export type LichessSpeed = 'ultraBullet' | 'bullet' | 'blitz' | 'rapid' | 'classical' | 'correspondence';

export type LichessVariant =
  | 'standard'
  | 'chess960'
  | 'crazyhouse'
  | 'antichess'
  | 'atomic'
  | 'horde'
  | 'kingOfTheHill'
  | 'racingKings'
  | 'threeCheck'
  | 'fromPosition';

/**
 * What a rating is kept for: a speed of standard chess, or a variant at any speed.
 * A game's `perf` is one of these, and the export's `perfType` parameter takes a list of them.
 */
export type LichessPerfType = LichessSpeed | Exclude<LichessVariant, 'standard' | 'fromPosition'>;

/**
 * How a game stands or ended.
 *
 * Two of the names mislead. "outoftime" is a flag fall. "timeout" is a player who left the
 * game and did not come back. "created" and "started" are games still being played.
 */
export type LichessStatus =
  | 'created'
  | 'started'
  | 'aborted'
  | 'mate'
  | 'resign'
  | 'stalemate'
  | 'timeout'
  | 'draw'
  | 'outoftime'
  | 'cheat'
  | 'noStart'
  | 'unknownFinish'
  | 'insufficientMaterialClaim'
  | 'variantEnd';

export type LichessColor = 'white' | 'black';

/** A person, as a game names them. */
export interface LichessLightUser {
  /** The username as the player spells it. */
  name: string;
  /** A title, such as "NM". */
  title?: string;
  /** The username in lower case. */
  id: string;
}

/** What computer analysis says of one side's play. Only on games that have been analysed. */
export interface LichessPlayerAnalysis {
  inaccuracy: number;
  mistake: number;
  blunder: number;
  /** Average loss for each move, in hundredths of a pawn. */
  acpl: number;
  /** A whole number of percent. Only when the export was asked for `accuracy`. */
  accuracy?: number;
  /** The accuracy of each part of the game that was reached, in the same way. */
  phases?: { opening?: number; middlegame?: number; endgame?: number };
}

/** One side of a game. A person has `user` and `rating`. The computer has `aiLevel` and neither. */
export interface LichessGamePlayer {
  user?: LichessLightUser;
  /** The rating BEFORE the game. */
  rating?: number;
  /** What the game did to the rating. Absent in a casual game and in a game that has not ended. */
  ratingDiff?: number;
  /** A name, for a player who has no account. */
  name?: string;
  /** True while the rating is still unsettled. Absent otherwise. */
  provisional?: boolean;
  /** The level of the computer, when the computer is this side. */
  aiLevel?: number;
  analysis?: LichessPlayerAnalysis;
  team?: string;
  /** Only in arena tournament games. */
  berserk?: boolean;
}

/** Only when the export was asked for `opening`, and only where Lichess has a name for the moves. */
export interface LichessOpening {
  eco: string;
  /** "Family: Variation", or the family alone. */
  name: string;
  /** How many plies of the game belong to the opening that is named. */
  ply: number;
}

/** The clock of a game that has one. All three are in seconds. */
export interface LichessClock {
  initial: number;
  increment: number;
  /**
   * The length Lichess expects of the game: `initial` plus 40 times `increment`. Under 30 it
   * is ultraBullet, under 180 bullet, under 480 blitz, under 1500 rapid, and otherwise classical.
   */
  totalTime: number;
}

/** What computer analysis says of one position. Only when the export was asked for `evals`. */
export interface LichessMoveAnalysis {
  /** In hundredths of a pawn, for White. */
  eval?: number;
  /** Moves to mate, in place of `eval`. */
  mate?: number;
  best?: string;
  variation?: string;
  judgment?: { name: string; comment: string };
}

/** One game, as one line of the export of a player's games. */
export interface LichessGame {
  /** Eight letters and digits. */
  id: string;
  rated: boolean;
  variant: LichessVariant;
  speed: LichessSpeed;
  /** A `LichessPerfType`: the speed for standard chess, the variant otherwise. */
  perf: string;
  /** When the game began, in milliseconds since 1970. The export is ordered and filtered by this. */
  createdAt: number;
  /** When the last move was made, in milliseconds since 1970. */
  lastMoveAt: number;
  status: LichessStatus;
  /** How the game was arranged: "pool", "lobby", "friend" and others. */
  source?: string;
  players: { white: LichessGamePlayer; black: LichessGamePlayer };
  /** The starting position, when it is not the usual one. */
  initialFen?: string;
  /** Absent for a draw and for a game that has not ended. */
  winner?: LichessColor;
  opening?: LichessOpening;
  /** The moves in SAN, separated by spaces. Absent when the export was asked for `moves=false`. */
  moves?: string;
  /**
   * The clock after each ply, in hundredths of a second, White's first reading first. Only when
   * the export was asked for `clocks`, and only for a game with a clock.
   */
  clocks?: number[];
  /** Only when the export was asked for `pgnInJson`. */
  pgn?: string;
  /** Days for each move, in a correspondence game. Such a game has no `clock` and no `clocks`. */
  daysPerTurn?: number;
  analysis?: LichessMoveAnalysis[];
  arenaTour?: { id?: string; name?: string };
  swissTour?: { id?: string };
  clock?: LichessClock;
  /** The final position as FEN. Only when the export was asked for `lastFen`. */
  lastFen?: string;
  /** The plies at which the middlegame and the endgame begin. Only when asked for `division`. */
  division?: { middle?: number; end?: number };
}

/** A player's standing in one kind of game. */
export interface LichessPerf {
  /** Rated games played. */
  games: number;
  rating: number;
  /** How uncertain the rating is. */
  rd: number;
  /** What the last few games did to the rating. */
  prog: number;
  /** True while the rating is still unsettled. Absent otherwise. */
  prov?: boolean;
}

export interface LichessCount {
  all: number;
  rated: number;
  ai: number;
  draw: number;
  /** As `draw`, `loss` and `win`, against people only. */
  drawH: number;
  loss: number;
  lossH: number;
  win: number;
  winH: number;
  bookmark: number;
  /** Games still being played. */
  playing: number;
  import: number;
  me: number;
}

/**
 * A player's public profile. A closed account has `id`, `username` and `disabled`, and nothing else.
 * Lichess sends more than is listed here, such as `flair`, `profile` and `patron`.
 */
export interface LichessUser {
  /** The username in lower case. */
  id: string;
  /** The username as the player spells it. */
  username: string;
  perfs?: Partial<Record<LichessPerfType, LichessPerf>>;
  title?: string;
  /** When the account was opened, in milliseconds since 1970. */
  createdAt?: number;
  /** True for a closed account. Absent otherwise. */
  disabled?: boolean;
  /** True for an account marked for breaking Lichess's terms of service. Absent otherwise. */
  tosViolation?: boolean;
  /** When the player was last there, in milliseconds since 1970. */
  seenAt?: number;
  /** Seconds spent playing, and seconds of that shown on Lichess TV. */
  playTime?: { total: number; tv: number };
  /** The address of the profile page. */
  url?: string;
  /** The address of a game the player is in right now. */
  playing?: string;
  count?: LichessCount;
}

/** The answer when an authorisation code is exchanged for a token. */
export interface LichessToken {
  /** "Bearer". */
  token_type: string;
  access_token: string;
  /** Seconds until the token stops working: about a year. */
  expires_in: number;
}

/** The answer when that exchange is refused. */
export interface LichessOAuthError {
  error: string;
  error_description?: string;
}

/** The body Lichess sends with an error elsewhere: "Not found", "No such token". */
export interface LichessError {
  error: string;
}
