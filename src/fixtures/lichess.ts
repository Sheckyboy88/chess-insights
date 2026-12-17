// A synthetic career written out as Lichess writes a real one: each game as a line of the
// export of a player's games or as PGN, and the player's public profile. render.ts does the
// same for chess.com from the same facts, so one career can be served by either stand-in
// and the same games come out: the same moves, clocks, results, ratings and times.
//
// Where the two sites differ, this file follows Lichess:
//   - A rating is the rating BEFORE the game, with what the game did to it beside it.
//     chess.com shows the rating after.
//   - Times are in milliseconds and clocks in hundredths of a second.
//   - How fast a game is follows Lichess's rule. Two of the fixtures' time controls fall on
//     the other side of a line: 5 minutes with 5 seconds a move is blitz on chess.com and
//     rapid here, and 30 minutes is rapid on chess.com and classical here. The career keeps
//     one rating for each of chess.com's classes, so the ratings of those games come from
//     the class chess.com files them under.
//   - "timeout" means two different things: see STATUS below.
//
// What has not been checked: the shape follows Lichess's published specification. Nobody
// has compared it with a real export, because no machine this was written on may ask
// Lichess for one. The comments below say where the specification is silent.

import type {
  LichessClock,
  LichessColor,
  LichessGame,
  LichessGamePlayer,
  LichessLightUser,
  LichessOpening,
  LichessPerf,
  LichessPerfType,
  LichessPlayerAnalysis,
  LichessSpeed,
  LichessStatus,
  LichessUser,
  LichessVariant,
} from '../core/lichess-types.ts';
import { BOOK } from './book.ts';
import type { Career, SimGame, Termination } from './career.ts';
import { planClocks } from './clocks.ts';
import { boardAfter, loadPool } from './pool.ts';
import { hashSeed, makeRng } from './prng.ts';

/** Who the career's player is on Lichess. */
export interface LichessIdentity {
  /** The username in lower case, as it appears in addresses and in a game's `id` fields. */
  id: string;
  /** The username as the player spells it. */
  username: string;
  /** A title, such as "NM". */
  title?: string;
}

export interface LichessOptions extends LichessIdentity {
  /** The site's address, without a trailing slash. It appears in the profile and in a PGN's Site tag. */
  site: string;
  /** Seconds added to every time. */
  shift: number;
  /** The switches of the export, named as its query parameters are, with Lichess's defaults. */
  moves?: boolean;
  /** For PGN only. */
  tags?: boolean;
  clocks?: boolean;
  opening?: boolean;
  accuracy?: boolean;
  lastFen?: boolean;
  pgnInJson?: boolean;
  /**
   * Give a game that ended in the middle of a turn one more clock reading than it has plies:
   * the clock of the side that was to move. Lichess's documentation says that `clocks` holds
   * the clocks in hundredths of a second, and not how many readings there are. Its source
   * code, as far as it is remembered here, records that last reading when a player resigns,
   * a draw is agreed or a flag falls, which no machine this was written on could check. So a
   * reader can be tested against both. Left out, there is one reading for each ply. A PGN has
   * a clock beside each move either way.
   */
  finalClock?: boolean;
  /**
   * The moment the career is looked at, in milliseconds. A game that has not ended by then is
   * written as one still being played, with the moves made so far. Left out, every game has ended.
   */
  now?: number;
  /** A later end than the career gives, in milliseconds, for some games by their `index`. */
  ends?: ReadonlyMap<number, number>;
}

/** Lichess's rule for how fast a game is, from its clock in seconds. */
export function lichessSpeed(initial: number, increment: number): Exclude<LichessSpeed, 'correspondence'> {
  const expected = initial + 40 * increment;
  return expected < 30
    ? 'ultraBullet'
    : expected < 180
      ? 'bullet'
      : expected < 480
        ? 'blitz'
        : expected < 1500
          ? 'rapid'
          : 'classical';
}

/** A chess.com time control as Lichess describes a game: a clock, or days for each move. */
function control(timeControl: string): { clock: LichessClock } | { days: number } {
  if (timeControl.includes('/')) return { days: Math.max(1, Math.round(+timeControl.split('/')[1] / 86400)) };
  const [initial, increment = 0] = timeControl.split('+').map(Number);
  return { clock: { initial, increment, totalTime: initial + 40 * increment } };
}

/** A speed as a PGN's Event tag words it. */
const SPEED_NAME: Record<LichessSpeed, string> = {
  ultraBullet: 'UltraBullet',
  bullet: 'Bullet',
  blitz: 'Blitz',
  rapid: 'Rapid',
  classical: 'Classical',
  correspondence: 'Correspondence',
};

/** The variants the fixtures have: Lichess's key for each, and its name in a PGN. */
const VARIANT: Record<SimGame['rules'], { key: LichessVariant; name: string }> = {
  chess: { key: 'standard', name: 'Standard' },
  chess960: { key: 'chess960', name: 'Chess960' },
  kingofthehill: { key: 'kingOfTheHill', name: 'King of the Hill' },
  threecheck: { key: 'threeCheck', name: 'Three-check' },
};

export function lichessGameSpeed(g: SimGame): LichessSpeed {
  const c = control(g.timeControl);
  return 'days' in c ? 'correspondence' : lichessSpeed(c.clock.initial, c.clock.increment);
}

/** What Lichess keeps the game's rating under: the variant, or for standard chess the speed. */
export function lichessPerf(g: SimGame): LichessPerfType {
  const { key } = VARIANT[g.rules];
  return key === 'standard' || key === 'fromPosition' ? lichessGameSpeed(g) : key;
}

/** The statuses a game of the fixtures can have. "started" is a game still being played. */
type Status = Extract<
  LichessStatus,
  'started' | 'mate' | 'resign' | 'stalemate' | 'timeout' | 'draw' | 'outoftime'
>;
/**
 * How each ending in the fixtures is written by Lichess.
 *
 * The two sites use "timeout" for different things. On chess.com it is a flag fall, which
 * Lichess calls "outoftime". On Lichess it is a player who left the game and did not come
 * back, which chess.com calls "abandoned".
 */
const STATUS: Record<Termination, Status> = {
  checkmated: 'mate',
  resigned: 'resign',
  timeout: 'outoftime',
  // A flag fall too, and a draw: the side with time left has nothing to mate with.
  timevsinsufficient: 'outoftime',
  abandoned: 'timeout',
  agreed: 'draw',
  repetition: 'draw',
  '50move': 'draw',
  insufficient: 'draw',
  stalemate: 'stalemate',
};
/**
 * The endings that come with a move on Lichess: mate, stalemate, and the two draws it declares
 * by itself, for want of material to mate with and after fifty moves. Every other ending
 * comes while a side is on the move. A draw by repetition is one of those, because on Lichess
 * a player has to claim it. (The rules are as they are remembered here, not as checked.)
 */
const ENDS_ON_A_MOVE = new Set<Termination>(['checkmated', 'stalemate', 'insufficient', '50move']);
/**
 * The Termination tag of a PGN. It says less than the status does: a flag fall and a player
 * who left are both "Time forfeit". "Abandoned" is for a game called off before it got going,
 * and the fixtures have none.
 */
const TERMINATION: Record<Status, string> = {
  started: 'Unterminated',
  mate: 'Normal',
  resign: 'Normal',
  stalemate: 'Normal',
  draw: 'Normal',
  outoftime: 'Time forfeit',
  timeout: 'Time forfeit',
};

/** The part of a second a time falls on. Lichess keeps milliseconds, and a career whole seconds. */
const millis = (g: SimGame, what: string): number => hashSeed(`${g.clockSeed}:${what}`) % 1000;

/**
 * When a game began and when it ended, in milliseconds. Lichess orders and filters its export
 * by the first. chess.com files a game by the second, so the two stand-ins give a career's
 * games in different orders wherever a daily game was still going while later games were played.
 */
export function lichessTimes(
  g: SimGame,
  o: Pick<LichessOptions, 'shift' | 'ends'>,
): { createdAt: number; endsAt: number } {
  return {
    createdAt: (g.start + o.shift) * 1000 + millis(g, 'created'),
    endsAt: o.ends?.get(g.index) ?? (g.end + o.shift) * 1000 + millis(g, 'ended'),
  };
}

const ID_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
/** How many strings of four of those characters there are. */
const FOURS = 62 ** 4;
const four = (n: number): string => {
  let text = '';
  for (let i = 0; i < 4; i++, n = Math.floor(n / 62)) text = ID_CHARS[n % 62] + text;
  return text;
};
const idKeys = new Map<string, { from: number; step: number }>();

/**
 * A game's id: eight letters and digits, as Lichess's are. It is made from the player's id
 * and the game's place in the career, so it is the same on every run and differs between two
 * accounts that are given the same career.
 *
 * The first half is drawn from the seeded generator. The second half walks through all
 * 14,776,336 strings of four in steps that share no factor with that number, so it cannot
 * repeat within a career, and so neither can the id.
 */
export function lichessGameId(player: string, index: number): string {
  let key = idKeys.get(player);
  if (!key) {
    const rng = makeRng(`lichess-id:${player}`);
    // 62 is 2 times 31, so an odd step that is no multiple of 31 shares no factor with FOURS.
    let step = 1 + 2 * rng.int(FOURS / 2);
    if (step % 31 === 0) step -= 2;
    idKeys.set(player, (key = { from: rng.int(FOURS), step }));
  }
  const first = makeRng(`lichess-id:${player}:${index}`).int(FOURS);
  return four(first) + four((key.from + key.step * index) % FOURS);
}

/** The words that end the family in one of the book's opening names. */
const FAMILY_ENDS = new Set(['Game', 'Opening', 'Defense', 'Attack', 'System', 'Gambit']);
/** Apostrophes, hyphens and accents that chess.com's addresses leave out. */
const SPELLING: readonly (readonly [RegExp, string])[] = [
  [/\b(King|Queen|Bishop|Petrov|Alekhine|Owen|Bird)s\b/g, "$1's"],
  [/\bKing's Knights\b/g, "King's Knight's"],
  [/\b(Caro) (Kann)\b/g, '$1-$2'],
  [/\b(Nimzo|Bogo|Anglo) (Indian)\b/g, '$1-$2'],
  [/\b(Semi) (Slav)\b/g, '$1-$2'],
  [/\b(Smith) (Morra)\b/g, '$1-$2'],
  [/\b(Nimzowitsch) (Larsen)\b/g, '$1-$2'],
  [/\bMieses Kotrc\b/g, 'Mieses-Kotrč'],
  [/\bVan t Kruijs\b/g, "Van 't Kruijs"],
  [/\bGrunfeld\b/g, 'Grünfeld'],
  [/\bReti\b/g, 'Réti'],
];
const openingNames = new Map<string, string>();

/**
 * An opening of the book named in Lichess's manner: "Family: Variation", or the family alone
 * where the book has no more. The family ends at the first of FAMILY_ENDS, and takes
 * "Accepted" or "Declined" with it.
 *
 * These are the book's own names put into that shape, apostrophes and accents included, so
 * that a reader meets the punctuation real names have. They are not the names Lichess gives
 * the same moves: Lichess calls Petrov's Defense the Russian Game, for one.
 */
export function lichessOpeningName(slug: string): string {
  let name = openingNames.get(slug);
  if (name !== undefined) return name;
  const words: string[] = [];
  for (const word of slug.split('-')) {
    // chess.com ends some names with the moves themselves ("3...cxd4", "4.Nxd4"). Lichess never does.
    if (/\d/.test(word)) break;
    words.push(word);
  }
  let end = words.findIndex((word) => FAMILY_ENDS.has(word));
  if (end < 0) end = words.length - 1;
  else if (words[end + 1] === 'Accepted' || words[end + 1] === 'Declined') end++;
  const family = words.slice(0, end + 1).join(' ');
  const variation = words.slice(end + 1).join(' ');
  name = variation ? `${family}: ${variation}` : family;
  for (const [was, now] of SPELLING) name = name.replace(was, now);
  openingNames.set(slug, name);
  return name;
}

/** Who ran out of time: the loser, or in a draw the side that was to move. As render.ts has it. */
function flaggedSide(g: SimGame): 'w' | 'b' | null {
  if (g.termination === 'timevsinsufficient') return g.plies % 2 === 0 ? 'w' : 'b';
  if (g.termination !== 'timeout') return null;
  return (g.result === 1) === (g.color === 'w') ? 'b' : 'w';
}

/** The clock after each ply, in hundredths of a second: the readings render.ts writes in tenths. */
function clocksOf(g: SimGame, clock: LichessClock): number[] {
  const { clk } = planClocks(makeRng(g.clockSeed), {
    base: clock.initial,
    inc: clock.increment,
    plies: g.plies,
    flagged: flaggedSide(g),
    useW: g.useW,
    useB: g.useB,
  });
  return clk.map((seconds) => Math.round(seconds * 100));
}

/**
 * What the clock of the side to move showed when the game ended in the middle of its turn:
 * nothing if its flag fell, and otherwise up to 15 seconds less than after its last move,
 * which was two plies before. (No game of a career is shorter than that.)
 */
function finalClock(g: SimGame, clocks: readonly number[]): number {
  if (flaggedSide(g)) return 0;
  const last = clocks[g.plies - 2];
  return Math.max(0, last - makeRng(`${g.clockSeed}:final`).int(Math.min(last, 1500) + 1));
}

interface Rating {
  /** The rating before the game. */
  rating: number;
  /** What the game did to it. Absent when the game is not rated. */
  diff?: number;
}

/**
 * Both ratings as Lichess gives them. A career holds the ratings after each game, which is
 * what chess.com shows, and for a standard game the ratings before it too, in its `truth`.
 * A variant game has no `truth`, so what it did to the ratings is made up here: a few points
 * up for the winner and down for the loser.
 */
function ratingsOf(g: SimGame): { mine: Rating; theirs: Rating } {
  if (g.truth) {
    const side = (before: number, after: number): Rating =>
      g.rated ? { rating: before, diff: after - before } : { rating: before };
    return {
      mine: side(g.truth.ratingBefore, g.ratingAfter),
      theirs: side(g.truth.opponentBefore, g.opponent.ratingAfter),
    };
  }
  const rng = makeRng(`${g.clockSeed}:rating`);
  const won = g.result === 1 ? 1 : -1;
  const side = (after: number, diff: number): Rating =>
    g.rated ? { rating: after - diff, diff } : { rating: after };
  return {
    mine: side(g.ratingAfter, won * rng.between(1, 12)),
    theirs: side(g.opponent.ratingAfter, -won * rng.between(1, 12)),
  };
}

/**
 * What computer analysis says of one side. The career holds an accuracy score for each side
 * of some games and nothing else, so the counts and the average loss are made up: drawn from
 * the seeded generator, higher where the accuracy is lower.
 */
function analysisOf(g: SimGame, white: boolean, accuracy: number): LichessPlayerAnalysis {
  const rng = makeRng(`${g.clockSeed}:analysis:${white ? 'w' : 'b'}`);
  const moves = white ? Math.ceil(g.plies / 2) : Math.floor(g.plies / 2);
  const lost = 100 - accuracy;
  const some = (each: number): number => Math.min(moves, rng.int(2 + Math.round(lost / each)));
  const inaccuracy = some(5);
  const mistake = some(9);
  const blunder = some(14);
  const acpl = Math.max(4, Math.round(lost * 2.4 + 6 * rng.normal()));
  return { inaccuracy, mistake, blunder, acpl, accuracy: Math.round(accuracy) };
}

/**
 * The opening of a game that has a name. The book gives every line an ECO code, so none is
 * made up here. The few games that chess.com's rendering leaves unnamed are unnamed here too.
 */
function openingOf(g: SimGame): LichessOpening | undefined {
  if (g.line < 0 || !g.named) return undefined;
  const line = BOOK[g.line];
  return { eco: line.eco, name: lichessOpeningName(line.slug), ply: line.moves.split(' ').length };
}

interface Side extends Rating {
  user: LichessLightUser;
}

/** Everything about a game that its JSON and its PGN both say. */
interface Facts {
  id: string;
  createdAt: number;
  lastMoveAt: number;
  /** True for a game that has not ended by the moment it is looked at. */
  playing: boolean;
  /** The plies made so far: all of them, unless the game is still being played. */
  plies: number;
  status: Status;
  winner?: LichessColor;
  white: Side;
  black: Side;
  clock?: LichessClock;
  days?: number;
  /** The clock after each ply made so far. */
  clocks?: number[];
  opening?: LichessOpening;
}

function factsOf(g: SimGame, o: LichessOptions): Facts {
  const { createdAt, endsAt } = lichessTimes(g, o);
  const playing = o.now !== undefined && o.now < endsAt;
  // A game still being played has come as far as the time gone by, and has a move to make yet.
  const share = playing ? Math.max(0, (o.now! - createdAt) / (endsAt - createdAt)) : 1;
  const plies = playing ? Math.min(g.plies - 1, Math.floor(g.plies * share)) : g.plies;
  const c = control(g.timeControl);
  const r = ratingsOf(g);
  const me: Side = {
    user: { name: o.username, ...(o.title ? { title: o.title } : {}), id: o.id },
    rating: r.mine.rating,
    // A rating moves when the game ends, and not before.
    ...(r.mine.diff !== undefined && !playing ? { diff: r.mine.diff } : {}),
  };
  const them: Side = {
    user: { name: g.opponent.name, id: g.opponent.name.toLowerCase() },
    rating: r.theirs.rating,
    ...(r.theirs.diff !== undefined && !playing ? { diff: r.theirs.diff } : {}),
  };
  const white = g.color === 'w';
  const facts: Facts = {
    id: lichessGameId(o.id, g.index),
    createdAt,
    lastMoveAt: playing ? createdAt + Math.round(((endsAt - createdAt) * plies) / g.plies) : endsAt,
    playing,
    plies,
    status: playing ? 'started' : STATUS[g.termination],
    white: white ? me : them,
    black: white ? them : me,
  };
  if (!playing && g.result !== 0.5) facts.winner = (g.result === 1) === white ? 'white' : 'black';
  if ('days' in c) facts.days = c.days;
  else {
    facts.clock = c.clock;
    facts.clocks = clocksOf(g, c.clock).slice(0, plies);
    if (o.finalClock && !playing && !ENDS_ON_A_MOVE.has(g.termination))
      facts.clocks.push(finalClock(g, facts.clocks));
  }
  const opening = openingOf(g);
  // While the game is still in its opening, the name it will have is not known yet.
  if (opening && plies >= opening.ply) facts.opening = opening;
  return facts;
}

/**
 * How the game was arranged. The career does not say, so this is made up: a rated game with
 * a clock comes from Lichess's quick pairing, a casual one from a challenge to a friend, and
 * the rest from the lobby.
 */
const sourceOf = (g: SimGame): string =>
  !g.rated ? 'friend' : g.rules === 'chess' && g.timeClass !== 'daily' ? 'pool' : 'lobby';

/** One game as a line of the export of a player's games, before it is written as JSON. */
export function renderLichessGame(g: SimGame, o: LichessOptions): LichessGame {
  const s = loadPool().all[g.skeleton];
  const f = factsOf(g, o);
  const analysed = o.accuracy && g.accuracies && !f.playing ? g.accuracies : undefined;
  const side = (p: Side, white: boolean): LichessGamePlayer => ({
    user: p.user,
    rating: p.rating,
    ...(p.diff !== undefined ? { ratingDiff: p.diff } : {}),
    ...(analysed ? { analysis: analysisOf(g, white, analysed[white ? 0 : 1]) } : {}),
  });
  const game: LichessGame = {
    id: f.id,
    rated: g.rated,
    variant: VARIANT[g.rules].key,
    speed: lichessGameSpeed(g),
    perf: lichessPerf(g),
    createdAt: f.createdAt,
    lastMoveAt: f.lastMoveAt,
    status: f.status,
    source: sourceOf(g),
    players: { white: side(f.white, true), black: side(f.black, false) },
  };
  if (s.fen) game.initialFen = s.fen;
  if (f.winner) game.winner = f.winner;
  if (o.opening && f.opening) game.opening = f.opening;
  if (o.moves !== false) game.moves = s.san.slice(0, f.plies).join(' ');
  if (o.clocks && f.clocks) game.clocks = f.clocks;
  if (o.pgnInJson) game.pgn = renderLichessPgn(g, o);
  if (f.days !== undefined) game.daysPerTurn = f.days;
  if (f.clock) game.clock = f.clock;
  if (o.lastFen) game.lastFen = boardAfter(s, f.plies).fen();
  return game;
}

const pad = (n: number): string => String(n).padStart(2, '0');
const pgnDate = (ms: number): string => {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}.${pad(d.getUTCMonth() + 1)}.${pad(d.getUTCDate())}`;
};
const pgnTime = (ms: number): string => {
  const d = new Date(ms);
  return `${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}:${pad(d.getUTCSeconds())}`;
};
/** 17915 to "0:02:59". A PGN from Lichess gives a clock in whole seconds. */
const pgnClock = (centis: number): string => {
  const s = Math.round(centis / 100);
  return `${Math.floor(s / 3600)}:${pad(Math.floor(s / 60) % 60)}:${pad(s % 60)}`;
};
const signed = (n: number): string => (n < 0 ? String(n) : `+${n}`);

/**
 * One game as PGN, with the tags Lichess writes. `tags: false` leaves them out, `moves: false`
 * leaves the moves out, and the clock comments are there only when `clocks` is asked for.
 */
export function renderLichessPgn(g: SimGame, o: LichessOptions): string {
  const s = loadPool().all[g.skeleton];
  const f = factsOf(g, o);
  const result = f.playing ? '*' : f.winner === 'white' ? '1-0' : f.winner === 'black' ? '0-1' : '1/2-1/2';
  let text = '';
  if (o.tags !== false) {
    const kind = g.rules === 'chess' ? SPEED_NAME[lichessGameSpeed(g)] : VARIANT[g.rules].name;
    const tags: [string, string][] = [
      ['Event', `${g.rated ? 'Rated' : 'Casual'} ${kind} game`],
      ['Site', `${o.site}/${f.id}`],
      ['Date', pgnDate(f.createdAt)],
      ['White', f.white.user.name],
      ['Black', f.black.user.name],
      ['Result', result],
      ['UTCDate', pgnDate(f.createdAt)],
      ['UTCTime', pgnTime(f.createdAt)],
      ['WhiteElo', String(f.white.rating)],
      ['BlackElo', String(f.black.rating)],
    ];
    if (f.white.diff !== undefined) tags.push(['WhiteRatingDiff', signed(f.white.diff)]);
    if (f.black.diff !== undefined) tags.push(['BlackRatingDiff', signed(f.black.diff)]);
    if (f.white.user.title) tags.push(['WhiteTitle', f.white.user.title]);
    if (f.black.user.title) tags.push(['BlackTitle', f.black.user.title]);
    tags.push(
      ['Variant', VARIANT[g.rules].name],
      ['TimeControl', f.clock ? `${f.clock.initial}+${f.clock.increment}` : '-'],
      // A game with no opening name has a question mark in its place.
      ['ECO', f.opening?.eco ?? '?'],
    );
    if (o.opening) tags.push(['Opening', f.opening?.name ?? '?']);
    tags.push(['Termination', TERMINATION[f.status]]);
    if (s.fen) tags.push(['FEN', s.fen], ['SetUp', '1']);
    text = tags.map(([k, v]) => `[${k} "${v.replace(/[\\"]/g, '\\$&')}"]`).join('\n') + '\n\n';
  }
  if (o.moves !== false) {
    const clocks = o.clocks ? f.clocks : undefined;
    for (let i = 0; i < f.plies; i++) {
      const n = Math.floor(i / 2) + 1;
      // After a comment, Black's move is numbered again.
      if (clocks) text += `${n}${i % 2 ? '...' : '.'} ${s.san[i]} { [%clk ${pgnClock(clocks[i])}] } `;
      else text += `${i % 2 ? '' : `${n}. `}${s.san[i]} `;
    }
  }
  return text + result + '\n';
}

/** The standing Lichess gives an account in a kind of game it has never played rated. */
const UNPLAYED: LichessPerf = { games: 0, rating: 1500, rd: 500, prog: 0, prov: true };
/** A profile lists these whether they were played or not, and anything else only once played. */
const ALWAYS: readonly LichessPerfType[] = ['bullet', 'blitz', 'rapid', 'classical', 'correspondence'];
/** `prog` is what this many of the latest rated games did to the rating. */
export const PROG_GAMES = 12;

/**
 * The player's public profile, as it stands at `o.now`: every count is of games that have
 * ended by then, and `count.all` is the number of games the export gives without `ongoing`.
 *
 * - `perfs` has, for each kind of game, the number of rated games, the rating after the last
 *   of them, and what the last twelve did to it. The uncertainty `rd` is made up: it falls
 *   as games are played, and the rating counts as unsettled (`prov`) while it is above 110.
 * - `seenAt` is the latest move in any game.
 * - `playTime` is the time spent in games that had a clock.
 */
export function renderLichessUser(career: Career, o: LichessOptions): LichessUser {
  const count = {
    all: 0,
    rated: 0,
    ai: 0,
    draw: 0,
    drawH: 0,
    loss: 0,
    lossH: 0,
    win: 0,
    winH: 0,
    bookmark: 0,
    playing: 0,
    import: 0,
    me: 0,
  };
  const diffs = new Map<LichessPerfType, { rating: number; diffs: number[] }>();
  const joined = (career.joined + o.shift) * 1000;
  let seenAt = joined;
  let total = 0;
  let inPlay: { g: SimGame; createdAt: number } | undefined;
  // In the order the career ended them, which is the order its ratings moved in.
  for (const g of career.games) {
    const { createdAt, endsAt } = lichessTimes(g, o);
    if (o.now !== undefined && o.now < createdAt) continue;
    if (o.now !== undefined && o.now < endsAt) {
      count.playing++;
      if (!inPlay || createdAt > inPlay.createdAt) inPlay = { g, createdAt };
      seenAt = Math.max(seenAt, factsOf(g, o).lastMoveAt);
      continue;
    }
    count.all++;
    if (g.rated) count.rated++;
    const key = g.result === 1 ? 'win' : g.result === 0 ? 'loss' : 'draw';
    count[key]++;
    // Every opponent in a career is a person.
    count[`${key}H`]++;
    seenAt = Math.max(seenAt, endsAt);
    if (g.timeClass !== 'daily') total += Math.floor((endsAt - createdAt) / 1000);
    const mine = ratingsOf(g).mine;
    if (mine.diff === undefined) continue;
    const perf = lichessPerf(g);
    let d = diffs.get(perf);
    if (!d) diffs.set(perf, (d = { rating: 0, diffs: [] }));
    d.rating = mine.rating + mine.diff;
    d.diffs.push(mine.diff);
  }
  const perfs: Partial<Record<LichessPerfType, LichessPerf>> = {};
  for (const perf of ALWAYS) perfs[perf] = { ...UNPLAYED };
  for (const [perf, d] of diffs) {
    const games = d.diffs.length;
    const rd = Math.max(45, Math.round(500 / Math.sqrt(1 + games)));
    perfs[perf] = {
      games,
      rating: d.rating,
      rd,
      prog: d.diffs.slice(-PROG_GAMES).reduce((a, x) => a + x, 0),
      ...(rd > 110 ? { prov: true } : {}),
    };
  }
  const user: LichessUser = { id: o.id, username: o.username, perfs };
  if (o.title) user.title = o.title;
  user.createdAt = joined;
  user.seenAt = seenAt;
  user.playTime = { total, tv: 0 };
  user.url = `${o.site}/@/${o.username}`;
  if (inPlay)
    user.playing = `${o.site}/${lichessGameId(o.id, inPlay.g.index)}/${inPlay.g.color === 'w' ? 'white' : 'black'}`;
  user.count = count;
  return user;
}
