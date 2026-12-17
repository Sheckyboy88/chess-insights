// What the site keeps of one game, from any of the three places a game can come from: chess.com's
// monthly archive, Lichess's export of a player's games, and a PGN file a visitor uploads. Each
// gives the compact record the report reads (for chess.com, exactly what `parseGame` has always
// made) and the rest, which is stored apart (`GameDetail`): every move, the clock after every ply,
// the final position, and how the game ended for each side.
//
// The same game read from any of them gives the same record, in every field the sources write
// alike, so that a career read from two places is one career. Where a source says less than the
// others, the comments say what is lost.
//
// Nothing here throws. A game comes from the network or from a file, and any part of it can be
// missing or of the wrong type. A game that is not kept comes back as the reason (`Skip`).

import { replaySan, replayTcn, START_FEN, type Replay } from './chess.ts';
import type { LichessGame, LichessGamePlayer } from './lichess-types.ts';
import { parseGame } from './parse.ts';
import { flat, type PgnGame } from './pgn-file.ts';
import { moves } from './pgn.ts';
import type { ArchiveGame, ArchivePlayer, Color, GameDetail, GameRecord, Result, Site } from './types.ts';

/** A game as the site keeps it: the compact record the report reads, and the rest. */
export interface Kept {
  rec: GameRecord;
  det: GameDetail;
}

/**
 * Why a game is not kept. other: not the player's game, or against the computer. unfinished: aborted,
 * not started, or still being played. variant: not standard chess. undated: a file's game with no date.
 * unreadable: what is there cannot be made into a record.
 */
export type Skip = 'other' | 'unfinished' | 'variant' | 'undated' | 'unreadable';

type Loose = Record<string, unknown>;
const isObj = (x: unknown): x is Loose => typeof x === 'object' && x !== null && !Array.isArray(x);
const text = (x: unknown): string => (typeof x === 'string' ? x : '');
const num = (x: unknown): x is number => typeof x === 'number' && isFinite(x);

/** The usual start without its two counters, so that a start written without them is still the usual one. */
const USUAL = START_FEN.split(' ').slice(0, 4).join(' ');
const usual = (fen: string): boolean => fen.trim().split(/\s+/).slice(0, 4).join(' ') === USUAL;

const replayed = (r: ReturnType<typeof replaySan>): Replay | null => (r.ok ? r : null);

/** The start of a Lichess game's address, which is the key of a game read from Lichess. */
const LICHESS = 'https://lichess.org/';

/** How a replayed game ended, as chess.com names a draw. A mate is no draw, and nothing is ''. */
const drawnAt = (end: Replay['end'] | ''): string =>
  end === 'fifty' ? '50move' : end === 'checkmate' ? '' : end;

/**
 * Clock readings to what is kept of them: the seconds that `ck` is made from, rounded to a tenth as
 * parse.ts rounds them, with a hole where a ply has none; and the tenths of the detail, one for each
 * ply, -1 where there is none, and nothing at all when the game has no reading. A reading past the
 * last ply is not one of the game's (Lichess may give the clock of the side that was to move).
 */
function readings(
  values: readonly unknown[],
  n: number,
  hundredths: boolean,
): { secs: (number | undefined)[]; cl: number[] } {
  const secs: (number | undefined)[] = [];
  const cl: number[] = [];
  let any = false;
  for (let i = 0; i < n; i++) {
    const v = values[i];
    if (typeof v === 'number' && v >= 0 && v < Infinity) {
      const t = hundredths ? Math.round(v / 10) : Math.round(v * 10);
      secs[i] = t / 10;
      cl.push(t);
      any = true;
    } else cl.push(-1);
  }
  return { secs, cl: any ? cl : [] };
}

/**
 * The eight clock readings of a record, by the rules of parse.ts, line for line, so that the same
 * readings give the same numbers from any source: the player's clock after their moves 10, 20 and
 * 30, the opponent's after theirs, then each side's last reading, and 0 for a side that lost on
 * time. `how` is the loser's code. Like parse.ts, it takes the first ply for White's, also in a
 * game set up with Black to move.
 */
function checkpoints(
  clk: readonly (number | undefined)[],
  n: number,
  c: Color,
  r: Result,
  how: string,
): number[] {
  const off = c === 'w' ? 0 : 1;
  const at = (i: number): number => {
    const v = clk[i];
    return v === undefined ? -1 : v;
  };
  const ck: number[] = [];
  for (const N of [10, 20, 30]) ck.push(at(2 * N - 2 + off));
  for (const N of [10, 20, 30]) ck.push(at(2 * N - 1 - off));
  let myF = -1;
  let opF = -1;
  for (let i = n - 1; i >= 0 && (myF < 0 || opF < 0); i--) {
    const v = clk[i];
    if (v === undefined) continue;
    if (i % 2 === off) {
      if (myF < 0) myF = v;
    } else if (opF < 0) opF = v;
  }
  if (r === 0 && how === 'timeout') myF = 0;
  if (r === 1 && how === 'timeout') opF = 0;
  ck.push(myF, opF);
  return ck;
}

/** "300", "180+2": a clock as chess.com writes it, which leaves out an increment of nothing. */
const clockText = (initial: number, inc: number): string => (inc ? `${initial}+${inc}` : `${initial}`);

/**
 * How fast a game is, from the length each site expects of it: the starting time and 40
 * increments, in seconds. Lichess has five speeds. chess.com has three, and its lines fall on
 * every time control the fixtures have.
 */
function speed(initial: number, inc: number, lichess: boolean): string {
  const t = initial + 40 * inc;
  if (!lichess) return t < 180 ? 'bullet' : t < 600 ? 'blitz' : 'rapid';
  return t < 30 ? 'ultrabullet' : t < 180 ? 'bullet' : t < 480 ? 'blitz' : t < 1500 ? 'rapid' : 'classical';
}

/**
 * A Lichess speed as the site names a kind of game: in lower case, and correspondence as daily,
 * which is how the sittings know a game that is not live.
 */
const speedName = (s: string): string => (s.toLowerCase() === 'correspondence' ? 'daily' : s.toLowerCase());

/**
 * A slug in chess.com's form from an opening's name: "Queen's Gambit Declined: Exchange Variation" to
 * "Queens-Gambit-Declined-Exchange-Variation", so that `family()` names it as it names chess.com's.
 * chess.com's addresses leave out apostrophes, punctuation and accents ("Grünfeld" is "Grunfeld"),
 * and so does this. It cannot make one site's name for an opening into the other's, where the two differ.
 */
export function openingSlug(name: string): string {
  if (typeof name !== 'string') return '';
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f'’`]/g, '')
    .split(/[^A-Za-z0-9]+/)
    .filter(Boolean)
    .join('-');
}

// ---------- chess.com ----------

/** `me` is the player's username in lower case, as everywhere in the site. None of these throws. */
export function fromChessCom(g: ArchiveGame, me: string): Kept | Skip {
  try {
    return chessCom(g, me);
  } catch {
    // parseGame throws on some archive entries it cannot read, such as a PGN that is not text.
    return 'unreadable';
  }
}

const ECO_URL = /\[ECOUrl "([^"]*)"\]/;

function chessCom(g: ArchiveGame, me: string): Kept | Skip {
  const rec = parseGame(g, me);
  // parseGame gives null both for another player's game and for an aborted one, and cannot tell the
  // two apart. Neither is a game the player finished, and both are 'other' here.
  if (rec === null) return 'other';
  if (rec === 0) return 'variant';
  const w: ArchivePlayer = isObj(g.white) ? g.white : {};
  const b: ArchivePlayer = isObj(g.black) ? g.black : {};
  const pgn = text(g.pgn);
  const mv = moves(pgn, true);
  const setup = text(g.initial_setup);
  const sf = setup && !usual(setup) ? setup : undefined;
  // The PGN is the archive's own account of the moves, and its replay is what is kept: castling is
  // then a king's move of two squares, also in the daily games whose move code (tcn) writes it as the
  // king taking its own rook. The move code is read only when the PGN has no moves at all. Where both
  // have moves and disagree, the code is not kept: it may be another game's, and it would put that
  // game's moves under this one's name.
  const rp = mv.san.length
    ? replayed(replaySan(mv.san, sf))
    : g.tcn && typeof g.tcn === 'string'
      ? replayed(replayTcn(g.tcn, sf))
      : null;
  const det: GameDetail = {
    u: rec.u,
    site: 'chess.com',
    o: text((rec.c === 'w' ? b : w).username),
    mv: rp ? flat(rp.tcn) : '',
    cl: readings(mv.clk, mv.n, false).cl,
    f: text(g.fen) || (rp ? flat(rp.fen) : ''),
    rs: [text(w.result), text(b.result)],
    op: text(g.eco) || flat((ECO_URL.exec(pgn) || [])[1] || ''),
  };
  if (sf) det.sf = sf;
  const acc: unknown = g.accuracies;
  if (isObj(acc) && num(acc.white) && num(acc.black))
    det.ac = rec.c === 'w' ? [acc.white, acc.black] : [acc.black, acc.white];
  return { rec, det };
}

// ---------- Lichess ----------

export function fromLichess(g: LichessGame, me: string): Kept | Skip {
  try {
    return lichess(g, me);
  } catch {
    return 'unreadable';
  }
}

/** The lower-case username of one side of a Lichess game, or '' when it has none. */
const idOf = (p: LichessGamePlayer): string => (isObj(p.user) ? text(p.user.id).toLowerCase() : '');

/**
 * Whether a number is a whole one of up to four digits, as a rating is, or with `signed` a change
 * of one. A rating from anywhere is held to that, so that one absurd number cannot reach the chart.
 */
const fourDigits = (x: unknown, signed: boolean): x is number =>
  num(x) && Math.floor(x) === x && x <= 9999 && x >= (signed ? -9999 : 0);

/** Rating after the game: Lichess gives the one before it and the change, chess.com the one after. */
const ratingAfter = (p: LichessGamePlayer): number =>
  fourDigits(p.rating, false) ? p.rating + (fourDigits(p.ratingDiff, true) ? p.ratingDiff : 0) : 0;

/** chess.com's code for the side that lost, from Lichess's status. */
function lostBy(status: string): string {
  switch (status) {
    case 'mate':
      return 'checkmated';
    case 'resign':
      return 'resigned';
    // A flag fall. chess.com calls it "timeout", and Lichess calls something else that.
    case 'outoftime':
      return 'timeout';
    // On Lichess "timeout" is a player who left the game and did not come back.
    case 'timeout':
      return 'abandoned';
    // cheat, unknownFinish, and any status Lichess adds later: chess.com's word for a loss it has
    // no name for.
    default:
      return 'lose';
  }
}

/**
 * chess.com's code for both sides of a Lichess game with no winner. Lichess's "draw" does not say
 * which kind, so the replayed game does: material, repetition, fifty moves, and otherwise an
 * agreement. A status that should have a winner and has none is read the same way.
 */
function drawnBy(status: string, end: Replay['end'] | ''): string {
  if (status === 'stalemate') return 'stalemate';
  // A flag fall against a side that had nothing left to mate with.
  if (status === 'outoftime') return 'timevsinsufficient';
  if (status === 'insufficientMaterialClaim') return 'insufficient';
  return drawnAt(end) || 'agreed';
}

function lichess(g: LichessGame, me: string): Kept | Skip {
  if (!isObj(g) || !isObj(g.players) || !isObj(g.players.white) || !isObj(g.players.black))
    return 'unreadable';
  const { white, black } = g.players;
  const c: Color | null = !me ? null : idOf(white) === me ? 'w' : idOf(black) === me ? 'b' : null;
  if (!c) return 'other';
  const [my, op] = c === 'w' ? [white, black] : [black, white];
  // Lichess's computer has a level and no account.
  if (op.aiLevel != null && !isObj(op.user)) return 'other';
  const status: unknown = g.status;
  if (typeof status !== 'string') return 'unreadable';
  if (status === 'created' || status === 'started' || status === 'aborted' || status === 'noStart')
    return 'unfinished';
  // A game that names no variant is taken for standard chess, as parse.ts takes a game that names no rules.
  const variant: unknown = g.variant;
  if ((variant != null && variant !== 'standard' && variant !== 'fromPosition') || status === 'variantEnd')
    return 'variant';
  const id: unknown = g.id;
  // The id becomes the game's address, so it is held to the letters and digits Lichess uses.
  if (typeof id !== 'string' || !/^[A-Za-z0-9]+$/.test(id) || !num(g.createdAt) || !num(g.lastMoveAt))
    return 'unreadable';

  // The moves are played from the position the game was set up in, when it was. Without `moves`
  // (an export that left them out), nothing is replayed and nothing is made up.
  const fen = text(g.initialFen);
  const sf = fen && !usual(fen) ? fen : undefined;
  const tokens = typeof g.moves === 'string' ? g.moves.split(/\s+/).filter(Boolean) : null;
  const rp = tokens ? replayed(replaySan(tokens, sf)) : null;
  // The replay writes the moves as chess.com's PGN does. Moves that do not play through are kept as
  // Lichess wrote them.
  const san = rp ? rp.san : tokens || [];
  const n = san.length;

  const won: Color | null = g.winner === 'white' ? 'w' : g.winner === 'black' ? 'b' : null;
  const r: Result = !won ? 0.5 : won === c ? 1 : 0;
  // The loser's code, or the one both sides of a draw share, as chess.com gives them.
  const how = won ? lostBy(status) : drawnBy(status, rp ? rp.end : '');
  const rs: [string, string] = !won ? [how, how] : won === 'w' ? ['win', how] : [how, 'win'];
  const { secs, cl } = readings(Array.isArray(g.clocks) ? g.clocks : [], n, true);

  const clock: Loose = isObj(g.clock) ? g.clock : {};
  const initial = clock.initial;
  const inc = clock.increment;
  const timed = num(initial) && initial >= 0 && num(inc) && inc >= 0;
  const days: unknown = g.daysPerTurn;
  // A correspondence game as chess.com writes a daily one: a move in so many seconds.
  const tc = timed ? clockText(initial, inc) : num(days) && days > 0 ? `1/${days * 86400}` : '';
  const k =
    typeof g.speed === 'string' ? speedName(g.speed) : timed ? speed(initial, inc, true) : tc ? 'daily' : '';

  const opening: Loose = isObj(g.opening) ? g.opening : {};
  const name = text(opening.name).trim();
  const eco = text(opening.eco).trim();
  const rec: GameRecord = {
    u: LICHESS + id,
    t: Math.floor(g.lastMoveAt / 1000),
    s: Math.floor(g.createdAt / 1000),
    c,
    r,
    m: how,
    k,
    tc,
    ra: !!g.rated,
    me: ratingAfter(my),
    op: ratingAfter(op),
    e: name ? openingSlug(name) : '',
    p: san.slice(0, 8).join(' '),
    n,
    ck: checkpoints(secs, n, c, r, how),
  };
  const det: GameDetail = {
    u: rec.u,
    site: 'lichess',
    // A player with no account has a name and no user.
    o: isObj(op.user) ? text(op.user.name) : text(op.name),
    mv: rp ? flat(rp.tcn) : '',
    cl,
    f: text(g.lastFen) || (rp ? flat(rp.fen) : ''),
    rs,
    op: eco && name ? `${eco} ${name}` : name || eco,
  };
  if (sf) det.sf = sf;
  const mine = isObj(my.analysis) ? my.analysis.accuracy : undefined;
  const theirs = isObj(op.analysis) ? op.analysis.accuracy : undefined;
  if (num(mine) && num(theirs)) det.ac = [mine, theirs];
  return { rec, det };
}

// ---------- a PGN file ----------

export function fromPgn(g: PgnGame, me: string): Kept | Skip {
  try {
    return pgnFile(g, me);
  } catch {
    return 'unreadable';
  }
}

const DATE = /^(\d{4})\.(\d\d)\.(\d\d)$/;
const TIME = /^([01]?\d|2[0-3]):([0-5]\d):([0-5]\d)/;
/** A Lichess game's address: eight letters and digits, then perhaps four more that name a side. */
const LICHESS_GAME = /^https?:\/\/(?:www\.)?lichess\.org\/([A-Za-z0-9]{8})(?:[A-Za-z0-9]{4})?(?:[/?#]|$)/i;
/** The Event tag of a game in Lichess's own export: "Rated Blitz game", "Casual Correspondence game". */
const LICHESS_EVENT = /^(?:rated|casual) (ultrabullet|bullet|blitz|rapid|classical|correspondence) game$/i;

/**
 * A PGN date and time read as UTC, in seconds: null without a whole date, and midnight for a time
 * that cannot be read.
 */
function when(date: string, time: string): number | null {
  const d = DATE.exec(date);
  if (!d || +d[2] < 1 || +d[2] > 12 || +d[3] < 1 || +d[3] > 31) return null;
  const t = TIME.exec(time) || [];
  return Date.UTC(+d[1], +d[2] - 1, +d[3], +(t[1] || 0), +(t[2] || 0), +(t[3] || 0)) / 1000;
}

/** A file's game's tags, each read trimmed, and as '' when it is missing or "?", which says it is not known. */
function tagsOf(g: PgnGame): (name: string) => string {
  const tags: Loose = isObj(g) && isObj(g.tags) ? g.tags : {};
  return (name) => {
    const v = text(tags[name]).trim();
    return v === '?' ? '' : v;
  };
}

/** When a file's game began and ended, in seconds: null when it has no whole date to begin on. */
function dates(tag: (name: string) => string): { s: number; t: number } | null {
  // Both sites write the start in UTCDate and UTCTime. Another program's Date and Time are read as UTC.
  const time = TIME.test(tag('UTCTime')) ? tag('UTCTime') : tag('Time');
  const s = when(tag('UTCDate'), time) ?? when(tag('Date'), time);
  if (s === null) return null;
  // chess.com writes when the game ended. Lichess does not, and its games end when they start here.
  const t = (TIME.test(tag('EndTime')) ? when(tag('EndDate'), tag('EndTime')) : null) ?? s;
  return { s, t };
}

/**
 * When a file's game ended, in seconds, as its record has it (`t`), whoever played it: null for a
 * game with no date. A file is read twice, and the first reading counts the games of each month
 * with this, before it is known whose games are kept. It never throws.
 */
export function pgnEnd(g: PgnGame): number | null {
  try {
    const d = dates(tagsOf(g));
    return d ? d.t : null;
  } catch {
    return null;
  }
}

/**
 * The kind of game and its time control, from a TimeControl tag. "-" is Lichess's correspondence
 * and "1/86400" chess.com's daily. A control of several stages ("40/5400+30:1800+30") is no
 * online game's, and is left unread: it is not a daily game, whatever its slash suggests.
 */
function control(tc: string, lichess: boolean): [string, string] {
  if (tc === '-') return ['daily', ''];
  if (/^1\/\d+$/.test(tc)) return ['daily', tc];
  const m = /^(\d+)(?:\+(\d+))?$/.exec(tc);
  if (!m) return ['', ''];
  return [speed(+m[1], +(m[2] || 0), lichess), clockText(+m[1], +(m[2] || 0))];
}

/**
 * Two 32-bit hashes side by side, mixed into each other at the end, as 16 hex digits: after cyrb53,
 * which is in the public domain. 20,000 games share a key by chance about once in 10^11 files.
 */
function hash(s: string): string {
  let a = 0xdeadbeef;
  let b = 0x41c6ce57;
  for (let i = 0; i < s.length; i++) {
    const ch = s.charCodeAt(i);
    a = Math.imul(a ^ ch, 2654435761);
    b = Math.imul(b ^ ch, 1597334677);
  }
  a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
  b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
  return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
}

/**
 * chess.com's code for a PGN game's ending: the loser's, or both sides' in a draw. The board
 * decides what it can show, checkmate and the draws the rules declare. The rest is in the
 * Termination tag, with the winner's name taken off the front of chess.com's ("<name> won on time").
 * Lichess writes "Normal", "Time forfeit", "Abandoned" and "Rules infraction", and its "Time
 * forfeit" is also a player who left, which its JSON calls "timeout": a file cannot tell those apart.
 */
function ended(decisive: boolean, how: string, rp: Replay | null): string {
  if (decisive) {
    // Without a board, chess.com's own words are the best evidence of a mate there is.
    if (rp ? rp.end === 'checkmate' : /checkmate/.test(how)) return 'checkmated';
    if (/time/.test(how)) return 'timeout';
    if (/abandon/.test(how)) return 'abandoned';
    // Lichess's "Rules infraction" is its JSON's "cheat", which chess.com has no name for: "lose".
    if (/infraction/.test(how)) return 'lose';
    return 'resigned';
  }
  const board = rp ? drawnAt(rp.end) : '';
  if (board) return board;
  if (/time/.test(how)) return 'timevsinsufficient';
  if (!rp) {
    const said = /stalemate|repetition|insufficient/.exec(how);
    if (said) return said[0];
    if (/50|fifty/.test(how)) return '50move';
  }
  return 'agreed';
}

function pgnFile(g: PgnGame, me: string): Kept | Skip {
  const tags: Loose = isObj(g) && isObj(g.tags) ? g.tags : {};
  const tag = tagsOf(g);
  const white = tag('White');
  const black = tag('Black');
  const c: Color | null = !me
    ? null
    : white.toLowerCase() === me
      ? 'w'
      : black.toLowerCase() === me
        ? 'b'
        : null;
  if (!c) return 'other';
  const result: unknown = g.result;
  if (result === '*') return 'unfinished';
  const variant = tag('Variant').replace(/\s+/g, '').toLowerCase();
  if (variant && variant !== 'standard' && variant !== 'fromposition') return 'variant';
  if (g.bad !== undefined || (result !== '1-0' && result !== '0-1' && result !== '1/2-1/2'))
    return 'unreadable';
  const d = dates(tag);
  if (!d) return 'undated';
  const { s, t } = d;

  const fen = tag('FEN');
  const sf = fen && tag('SetUp') !== '0' && !usual(fen) ? fen : undefined;
  const moved: readonly string[] = Array.isArray(g.san) ? g.san : [];
  const rp = replayed(replaySan(moved, sf));
  const san = rp ? rp.san : moved;
  const n = moved.length;

  const r: Result = result === '1/2-1/2' ? 0.5 : (result === '1-0') === (c === 'w') ? 1 : 0;
  const winner = result === '1-0' ? white : result === '0-1' ? black : '';
  const term = tag('Termination').toLowerCase();
  const lead = winner.toLowerCase() + ' ';
  const how = ended(
    result !== '1/2-1/2',
    winner && term.startsWith(lead) ? term.slice(lead.length) : term,
    rp,
  );
  const rs: [string, string] = result === '1-0' ? ['win', how] : result === '0-1' ? [how, 'win'] : [how, how];
  const { secs, cl } = readings(Array.isArray(g.clk) ? g.clk : [], n, true);

  const site = tag('Site');
  const link = tag('Link');
  const lichessGame = LICHESS_GAME.exec(site);
  const onLichess = /\blichess\.org\b/i.test(site);
  const event = tag('Event');
  const said = LICHESS_EVENT.exec(event);
  const [kind, tc] = control(tag('TimeControl'), onLichess);
  const rating = (side: string): number => {
    const elo = tag(`${side}Elo`);
    const diff = tag(`${side}RatingDiff`);
    // Lichess writes the rating before the game and the change. chess.com writes the rating after.
    // Each is held to four digits, as a rating from Lichess is.
    return /^\d{1,4}$/.test(elo) ? +elo + (/^[+-]?\d{1,4}$/.test(diff) ? +diff : 0) : 0;
  };
  const ecoUrl = tag('ECOUrl');
  const opening = tag('Opening');
  const eco = tag('ECO');
  // A game that is in a file and online is counted once: its key is the game's own address. A game
  // from anywhere else is known by its tags and moves, so that the same file read twice gives the
  // same keys. Two exports of one game with different tags are two games to the site.
  let u = /^https?:\/\//i.test(link) ? link : lichessGame ? LICHESS + lichessGame[1] : '';
  if (!u) {
    let all = '';
    for (const key of Object.keys(tags).sort()) all += `${key}\u0001${String(tags[key])}\u0002`;
    u = `pgn:${hash(`${all}${moved.join(' ')}\u0002${result}`)}`;
  }
  const rec: GameRecord = {
    u,
    t,
    s,
    c,
    r,
    m: how,
    k: said ? speedName(said[1]) : kind,
    tc,
    ra: !/\b(?:casual|unrated)\b/i.test(event),
    me: rating(c === 'w' ? 'White' : 'Black'),
    op: rating(c === 'w' ? 'Black' : 'White'),
    e: ecoUrl.split('/openings/')[1] || (opening ? openingSlug(opening) : ''),
    p: san.slice(0, 8).join(' '),
    n,
    ck: checkpoints(secs, n, c, r, how),
  };
  const where: Site =
    /\bchess\.com\b/i.test(link) || /\bchess\.com\b/i.test(site)
      ? 'chess.com'
      : onLichess
        ? 'lichess'
        : 'file';
  const det: GameDetail = {
    u,
    site: where,
    o: c === 'w' ? black : white,
    mv: rp ? flat(rp.tcn) : '',
    cl,
    // The board, as for the ending. chess.com's file also writes the final position, which stands in
    // when the moves cannot be played, as the archive's does.
    f: rp ? flat(rp.fen) : tag('CurrentPosition'),
    rs,
    op: ecoUrl || (eco && opening ? `${eco} ${opening}` : opening || eco),
  };
  if (sf) det.sf = sf;
  return { rec, det };
}
