// A synthetic career, as facts: who played whom, when, with which colour, in which opening,
// for how long, with what result, and why that result was as likely as it was.
// render.ts turns these facts into chess.com's archive JSON.
//
// The order of decisions is the point. For every game the colour, the opponent, the opening,
// the length band and the time control are fixed FIRST. Then the result is drawn from a stated
// probability. How the game ended is chosen last and never changes the result. So every effect
// in the data is one that was put there on purpose, and the truth is kept beside each game.
//
// The player has a strength that the archive never shows: a smooth curve over the career.
// The rating the archive does show starts there and then moves only as ratings do, up after a
// win and down after a loss. Opponents are matched to the shown rating, and the result is drawn
// from the hidden strength. So a player who is improving wins more than half the time until the
// rating catches up, and a rating never moves except through results.

import { BOOK, firstMove, firstReply } from './book.ts';
import { planClocks } from './clocks.ts';
import { loadPool, traceOf, type Skeleton } from './pool.ts';
import { makeRng, type Rng } from './prng.ts';

export type TimeClass = 'bullet' | 'blitz' | 'rapid' | 'daily';
export type Termination =
  | 'checkmated'
  | 'resigned'
  | 'timeout'
  | 'abandoned'
  | 'agreed'
  | 'repetition'
  | 'stalemate'
  | 'insufficient'
  | '50move'
  | 'timevsinsufficient';
export type Side = 'w' | 'b';

/** What is planted in a career. Scores are on a scale of 0 to 1, so 0.06 is six points. */
export interface Effects {
  /** Added to the expected score when the two games before it in the session were both lost. */
  afterTwoLosses: number;
  /** Added from the sixth game of a session on. */
  lateSession: number;
  /** An opening the player really is better in, as White. */
  strongWhite: { slug: string; add: number };
  /** An opening the player really is worse in, as Black. */
  weakBlack: { slug: string; add: number };
  /** Added in games that last more than 60 moves. */
  longGames: number;
  /** How much faster than opponents the player's clock runs down. 1 is the same pace. */
  clockUse: number;
  /** The chance that a lost game ends on time is multiplied by this. */
  lossesOnTime: number;
}

export interface CareerSpec {
  seed: string;
  /** Exactly this many standard games, live and daily together. */
  games: number;
  /** About when the last game ends, in seconds since 1970. */
  end: number;
  /** How long the career is. */
  years: number;
  /** What is planted. null gives a career in which nothing but the rating gap and the colour matters. */
  effects: Effects | null;
  /** The share of the standard games that are daily games. */
  dailyShare: number;
  /** The share of live games that are unrated. */
  unratedShare: number;
  /** Variant games, as a share of the live games. They come on top of `games`. */
  variantShare: number;
  /** Strength at blitz at the start of the career and near its end. The rating follows it. */
  ratingFrom: number;
  ratingTo: number;
}

/** Why a result was as likely as it was. */
export interface Truth {
  /** The expected score the result was drawn from. */
  p: number;
  /** The part of it that comes from the player's strength, the opponent's rating and the colour. */
  elo: number;
  /** Each planted effect that applied to this game, and what it added. */
  effects: Partial<
    Record<'afterTwoLosses' | 'lateSession' | 'strongWhite' | 'weakBlack' | 'longGames', number>
  >;
  /** How strong the player really was that day, on the rating scale. The archive never shows it. */
  strength: number;
  /** Both ratings before the game. The archive carries the ratings after it. */
  ratingBefore: number;
  opponentBefore: number;
  /** Place in the sitting, from 1, and losses in a row just before. null for daily games. */
  session: { position: number; lossesBefore: number } | null;
  /** The length band: 0 is 20 moves or fewer, 4 is more than 60. */
  band: number;
}

export interface SimGame {
  /** Place in the career, by when the game ended. */
  index: number;
  /** The number in the game's address. */
  id: number;
  rules: 'chess' | 'chess960' | 'kingofthehill' | 'threecheck';
  timeClass: TimeClass;
  /** As chess.com writes it: "300", "180+2", "1/86400". */
  timeControl: string;
  rated: boolean;
  /** The colour the player had. */
  color: Side;
  /** Seconds since 1970. */
  start: number;
  end: number;
  /** 1 the player won, 0.5 a draw, 0 the player lost. */
  result: 0 | 0.5 | 1;
  termination: Termination;
  /** The pool game this one is cut from, and how many of its plies were played. */
  skeleton: number;
  plies: number;
  /** Index of the opening line in the book. -1 for Chess960. */
  line: number;
  /** A few games carry no opening name, as happens in real archives. */
  named: boolean;
  opponent: { name: string; ratingAfter: number };
  ratingAfter: number;
  /** Seed for the clocks, so that they can be worked out again when the game is written. */
  clockSeed: string;
  /** How fast each side used its time. */
  useW: number;
  useB: number;
  /** Accuracy scores, on the few games that have them: White's, then Black's. */
  accuracies?: [number, number];
  /** Absent on variant games, which the site leaves out. */
  truth?: Truth;
}

export interface Career {
  spec: CareerSpec;
  /** Every game, standard and variant, in the order they ended. */
  games: SimGame[];
  standard: number;
  variants: number;
  /** When the account was opened, in seconds since 1970. */
  joined: number;
}

const DAY = 86400;
const YEAR = 365.25 * DAY;
/** White's edge, in rating points. */
export const WHITE_EDGE = 12;
/** The share of games that are drawn. */
export const DRAW_RATE = 0.047;
/** The share of decisive live games that end on time when nothing is planted. */
export const TIMEOUT_RATE = 0.27;
/** How far a settled rating moves: a win over an equal opponent is worth half of this. */
const K = 16;
/**
 * A rating moves further when the player is new to a time class or has been away from it,
 * as chess.com's ratings do. Without this a seldom-played class would never catch up with a
 * player who is improving. `games` is the rated games played in the class so far.
 */
export const ratingStep = (games: number, idleDays: number): number =>
  Math.min(80, K + Math.max(48 * Math.exp(-games / 8), 4 * Math.sqrt(Math.max(0, idleDays))));

/** The length bands, in plies: 20 moves or fewer, 21 to 30, 31 to 40, 41 to 60, more than 60. */
export const BAND_PLIES: readonly (readonly [number, number])[] = [
  [14, 40],
  [41, 60],
  [61, 80],
  [81, 120],
  [121, 190],
];
const BAND_WEIGHTS = [0.15, 0.27, 0.25, 0.24, 0.09];
export const bandOfPlies = (plies: number): number => {
  const mv = Math.ceil(plies / 2);
  return mv <= 20 ? 0 : mv <= 30 ? 1 : mv <= 40 ? 2 : mv <= 60 ? 3 : 4;
};

const CONTROLS: Record<Exclude<TimeClass, 'daily'>, [string, number][]> = {
  bullet: [
    ['60', 0.7],
    ['60+1', 0.15],
    ['120+1', 0.15],
  ],
  blitz: [
    ['300', 0.5],
    ['180', 0.22],
    ['180+2', 0.18],
    ['300+5', 0.1],
  ],
  rapid: [
    ['600', 0.68],
    ['900+10', 0.22],
    ['1800', 0.1],
  ],
};
/** How the live time classes are mixed in the early, middle and late thirds of a career. */
const ERA_MIX: [number, number, number][] = [
  // bullet, blitz, rapid
  [0.04, 0.36, 0.6],
  [0.16, 0.64, 0.2],
  [0.24, 0.62, 0.14],
];
const LIVE: Exclude<TimeClass, 'daily'>[] = ['bullet', 'blitz', 'rapid'];
const CLASS_OFFSET: Record<TimeClass, number> = { bullet: -90, blitz: 0, rapid: 110, daily: 60 };

export const expectedScore = (ratingGap: number): number => 1 / (1 + Math.pow(10, -ratingGap / 400));

/** Share out `total` in proportion to the weights, in whole numbers that add up exactly. */
function allot(weights: readonly number[], total: number): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  const exact = weights.map((w) => (w / sum) * total);
  const out = exact.map(Math.floor);
  let left = total - out.reduce((a, b) => a + b, 0);
  const order = exact.map((x, i) => [x - Math.floor(x), i]).sort((a, b) => b[0] - a[0] || a[1] - b[1]);
  for (let i = 0; left > 0; i++, left--) out[order[i % order.length][1]]++;
  return out;
}

interface Month {
  /** Start and end of the part of the month that lies inside the career. */
  from: number;
  to: number;
  weight: number;
}

/** The career's months, each with how active the player was in it. */
function calendar(spec: CareerSpec, rng: Rng): Month[] {
  const begin = spec.end - spec.years * YEAR;
  const months: Month[] = [];
  const d = new Date(begin * 1000);
  let y = d.getUTCFullYear();
  let m = d.getUTCMonth();
  for (;;) {
    const a = Date.UTC(y, m, 1) / 1000;
    const b = Date.UTC(y, m + 1, 1) / 1000;
    if (a >= spec.end) break;
    months.push({ from: Math.max(a, begin), to: Math.min(b, spec.end), weight: 0 });
    if (++m === 12) {
      m = 0;
      y++;
    }
  }
  // Activity comes in stretches of a few months to a year and a half, some of them breaks.
  let i = 0;
  while (i < months.length) {
    const len = rng.between(3, 16);
    const pause = i > 2 && i + len < months.length - 3 && rng.chance(0.1);
    const level = pause ? 0 : Math.exp(0.55 * rng.normal());
    for (let k = 0; k < (pause ? Math.min(len, 5) : len) && i < months.length; k++, i++) {
      const part = (months[i].to - months[i].from) / (31 * DAY);
      months[i].weight = level * part * Math.exp(0.25 * rng.normal());
    }
  }
  // The player is active now: the last three months are never a break.
  for (const mo of months.slice(-3)) mo.weight = Math.max(mo.weight, ((mo.to - mo.from) / (31 * DAY)) * 0.9);
  return months;
}

/** The player's strength over the career: a quick early rise, a plateau, some waves and one slump. */
function ratingCurve(spec: CareerSpec, rng: Rng, offset: number): (t: number) => number {
  const begin = spec.end - spec.years * YEAR;
  const waves = [0, 1, 2, 3].map(() => ({
    amp: 18 + 34 * rng.next(),
    period: (0.5 + 2.5 * rng.next()) * YEAR,
    phase: 2 * Math.PI * rng.next(),
  }));
  const slumpAt = 0.4 + 0.5 * rng.next();
  const slumpDepth = 50 + 50 * rng.next();
  return (t) => {
    const x = Math.min(1, Math.max(0, (t - begin) / (spec.end - begin)));
    let v =
      spec.ratingFrom +
      offset +
      ((spec.ratingTo - spec.ratingFrom) * (1 - Math.exp(-3.2 * x))) / (1 - Math.exp(-3.2));
    for (const w of waves) v += w.amp * Math.sin((2 * Math.PI * (t - begin)) / w.period + w.phase);
    v -= slumpDepth * Math.exp(-(((x - slumpAt) / 0.05) ** 2));
    return v;
  };
}

/** What the player plays: weights for every book line, as White and as Black, in each third of the career. */
function repertoire(spec: CareerSpec, rng: Rng): { w: number[]; b: number[] }[] {
  const taste = BOOK.map(() => Math.exp(0.45 * rng.normal()));
  // As White the first move is the player's choice. Most players have one.
  const firsts = [...new Set(BOOK.map(firstMove))];
  const main = rng.chance(0.72) ? 'e4' : 'd4';
  const eras: { w: number[]; b: number[] }[] = [];
  for (let era = 0; era < 3; era++) {
    // In the last third the player takes up a second first move.
    const second = era === 2 ? (main === 'e4' ? 'd4' : 'e4') : '';
    const pref = new Map(
      firsts.map((f) => [
        f,
        f === main ? 0.78 : f === second ? 0.14 : f === 'e4' || f === 'd4' ? 0.04 : 0.012,
      ]),
    );
    const popOfFirst = new Map<string, number>();
    for (const l of BOOK) popOfFirst.set(firstMove(l), (popOfFirst.get(firstMove(l)) ?? 0) + l.pop);
    const w = BOOK.map(
      (l, i) => (pref.get(firstMove(l))! * l.pop * taste[i]) / popOfFirst.get(firstMove(l))!,
    );
    // As Black the first move is the opponent's, and the reply is the player's.
    const replyTaste = new Map<string, number>();
    const b = BOOK.map((l, i) => {
      const key = firstMove(l) + ' ' + firstReply(l);
      if (!replyTaste.has(key)) replyTaste.set(key, Math.exp(0.9 * rng.normal()));
      return l.pop * replyTaste.get(key)! * taste[i];
    });
    eras.push({ w, b });
  }
  if (spec.effects) {
    // The planted openings must be played often enough to show.
    const sw = BOOK.findIndex((l) => l.slug === spec.effects!.strongWhite.slug);
    const wb = BOOK.findIndex((l) => l.slug === spec.effects!.weakBlack.slug);
    if (sw < 0 || wb < 0) throw new Error('A planted opening is not in the book.');
    for (const e of eras) {
      const tw = e.w.reduce((a, x) => a + x, 0);
      const tb = e.b.reduce((a, x) => a + x, 0);
      e.w[sw] = Math.max(e.w[sw], tw * 0.09);
      e.b[wb] = Math.max(e.b[wb], tb * 0.09);
    }
  }
  return eras;
}

const ADJECTIVES = [
  'Quiet',
  'Rapid',
  'Lucky',
  'Sleepy',
  'Bold',
  'Calm',
  'Stormy',
  'Clever',
  'Rusty',
  'Patient',
  'Brave',
  'Silent',
  'Wild',
  'Amber',
  'Frosty',
  'Mellow',
];
const NOUNS = [
  'Rook',
  'Knight',
  'Bishop',
  'Pawn',
  'Gambit',
  'Castle',
  'Endgame',
  'Fork',
  'Pin',
  'Tempo',
  'Skewer',
  'Outpost',
  'Zugzwang',
  'Fianchetto',
  'Blunder',
  'Kingside',
];
/**
 * An opponent's name. It has spaces in it, which no chess.com username can have,
 * so a synthetic opponent can never share a name with a real account.
 */
const opponentName = (rng: Rng): string =>
  `${rng.pick(ADJECTIVES)} ${rng.pick(NOUNS)} ${rng.between(10, 9999)}`;

interface LineIndex {
  all: Skeleton[];
  longest: number;
  /** mates[colour][band] */
  mates: Record<Side, Skeleton[][]>;
  /** The drawn endings, by band. */
  drawn: Record<'R' | 'S' | 'I' | 'F', Skeleton[][]>;
}

let lineIndex: LineIndex[] | undefined;
function indexPool(): LineIndex[] {
  if (lineIndex) return lineIndex;
  const bands = (): Skeleton[][] => [[], [], [], [], []];
  lineIndex = loadPool().byLine.map((all) => {
    const ix: LineIndex = {
      all,
      longest: all.reduce((a, s) => Math.max(a, s.plies), 0),
      mates: { w: bands(), b: bands() },
      drawn: { R: bands(), S: bands(), I: bands(), F: bands() },
    };
    for (const s of all) {
      const band = bandOfPlies(s.plies);
      if (s.end === 'W') ix.mates.w[band].push(s);
      else if (s.end === 'B') ix.mates.b[band].push(s);
      else ix.drawn[s.end][band].push(s);
    }
    return ix;
  });
  return lineIndex;
}

interface Ending {
  termination: Termination;
  skeleton: Skeleton;
  plies: number;
  /** The side that ran out of time, when the game ended that way. */
  flagged: Side | null;
}

/**
 * Choose how the game ended, and the pool game and length that fit. The line, the length band,
 * the result and the colour are already fixed. Nothing here can move the game out of its band.
 */
function ending(
  rng: Rng,
  line: number,
  band: number,
  result: 0 | 0.5 | 1,
  color: Side,
  timeoutShare: number,
  live: boolean,
): Ending {
  const ix = indexPool()[line];
  const [lo, hiBand] = BAND_PLIES[band];
  const bookPlies = BOOK[line].moves.split(' ').length;
  const floor = Math.max(lo, bookPlies + 2);
  const hi = Math.min(hiBand, ix.longest - 1);
  if (hi < floor) throw new Error(`The pool has no game of ${BOOK[line].slug} that reaches band ${band}.`);

  /** Cut a pool game short. `toMove` fixes who is to move at the end. `ahead` prefers a game that side is winning. */
  const cut = (toMove: Side | null, ahead: Side | null): { skeleton: Skeleton; plies: number } => {
    let p = rng.between(floor, hi);
    if (toMove && (p % 2 === 0) !== (toMove === 'w')) p += p < hi ? 1 : -1;
    const fits = ix.all.filter((s) => s.plies > p);
    const winning = ahead
      ? fits.filter((s) => s.end === (ahead === 'w' ? 'W' : 'B') && s.collapse >= 0 && s.collapse <= p - 6)
      : [];
    return { skeleton: rng.pick(winning.length ? winning : fits), plies: p };
  };

  if (result !== 0.5) {
    const winner: Side = result === 1 ? color : color === 'w' ? 'b' : 'w';
    const loser: Side = winner === 'w' ? 'b' : 'w';
    const mates = ix.mates[winner][band];
    const x = rng.next();
    if (x < timeoutShare) return { termination: 'timeout', ...cut(loser, null), flagged: loser };
    const rest = (x - timeoutShare) / (1 - timeoutShare);
    if (rest < 0.03) return { termination: 'abandoned', ...cut(null, winner), flagged: null };
    if (rest < 0.38 && mates.length) {
      const s = rng.pick(mates);
      return { termination: 'checkmated', skeleton: s, plies: s.plies, flagged: null };
    }
    return { termination: 'resigned', ...cut(rng.chance(0.75) ? loser : null, winner), flagged: null };
  }

  const x = rng.next();
  const whole = (kind: 'R' | 'S' | 'I' | 'F', termination: Termination): Ending | null => {
    const s = ix.drawn[kind][band];
    if (!s.length) return null;
    const g = rng.pick(s);
    return { termination, skeleton: g, plies: g.plies, flagged: null };
  };
  let e: Ending | null = null;
  if (x < 0.45) e = whole('R', 'repetition');
  else if (x < 0.57) e = whole('S', 'stalemate');
  else if (x < 0.67) e = whole('I', 'insufficient');
  else if (x < 0.69) e = whole('F', '50move');
  else if (x < 0.76 && live) {
    // The side with the pieces runs out of time against a bare king.
    const options: { skeleton: Skeleton; plies: number; flagged: Side }[] = [];
    for (const s of ix.all) {
      if (s.end !== 'W' && s.end !== 'B') continue;
      const t = traceOf(s);
      const bare = s.end === 'W' ? t.bareB : t.bareW;
      const strong: Side = s.end === 'W' ? 'w' : 'b';
      for (let p = floor; p <= Math.min(hi, s.plies - 1); p++)
        if (bare[p] && (p % 2 === 0) === (strong === 'w')) {
          options.push({ skeleton: s, plies: p, flagged: strong });
          break;
        }
    }
    if (options.length) e = { termination: 'timevsinsufficient', ...rng.pick(options) };
  }
  return e ?? { termination: 'agreed', ...cut(null, null), flagged: null };
}

/** The sitting the player is in, by the site's own rule: live games less than 30 minutes apart. */
interface Sitting {
  lastEnd: number;
  position: number;
  losses: number;
}

export function simulate(spec: CareerSpec): Career {
  const root = makeRng(spec.seed);
  const pool = loadPool();
  const fx = spec.effects;
  const begin = spec.end - spec.years * YEAR;
  const months = calendar(spec, root.fork('calendar'));
  const eras = repertoire(spec, root.fork('repertoire'));
  const eraOf = (t: number): number => Math.min(2, Math.floor(((t - begin) / (spec.end - begin)) * 3));
  const curves: Record<TimeClass, (t: number) => number> = {
    bullet: ratingCurve(spec, root.fork('curve-bullet'), CLASS_OFFSET.bullet),
    blitz: ratingCurve(spec, root.fork('curve-blitz'), CLASS_OFFSET.blitz),
    rapid: ratingCurve(spec, root.fork('curve-rapid'), CLASS_OFFSET.rapid),
    daily: ratingCurve(spec, root.fork('curve-daily'), CLASS_OFFSET.daily),
  };
  // A class's rating starts, at the first game played in it, near the strength of that day.
  const rating: Partial<Record<TimeClass, number>> = {};
  const ratedGames: Record<TimeClass, number> = { bullet: 0, blitz: 0, rapid: 0, daily: 0 };
  const lastRated: Record<TimeClass, number> = { bullet: begin, blitz: begin, rapid: begin, daily: begin };
  const rivalRng = root.fork('rivals');
  const rivals = Array.from({ length: 14 }, () => ({
    name: opponentName(rivalRng),
    gap: Math.round(45 * rivalRng.normal()),
  }));
  const strongWhite = fx ? BOOK.findIndex((l) => l.slug === fx.strongWhite.slug) : -1;
  const weakBlack = fx ? BOOK.findIndex((l) => l.slug === fx.weakBlack.slug) : -1;

  const nDaily = Math.round(spec.games * spec.dailyShare);
  const nLive = spec.games - nDaily;
  const nVariant = Math.round(nLive * spec.variantShare);
  const games: SimGame[] = [];
  let serial = 0;

  /** One standard game: everything but when it is played. */
  const play = (
    g: Rng,
    timeClass: TimeClass,
    timeControl: string,
    start: number,
    sitting: Sitting | null,
  ): SimGame => {
    const live = timeClass !== 'daily';
    const color: Side = g.chance(0.5) ? 'w' : 'b';
    const rated = !g.chance(spec.unratedShare);
    const rival = g.chance(0.05) ? g.pick(rivals) : null;
    const strength = curves[timeClass](start);
    const before = (rating[timeClass] ??= Math.max(100, Math.round(strength + 35 * g.normal())));
    const opponentBefore = Math.max(100, before + (rival ? rival.gap : 0) + Math.round(28 * g.normal()));
    const era = eras[eraOf(start)];
    const line = g.weighted(color === 'w' ? era.w : era.b);
    const band = g.weighted(BAND_WEIGHTS);

    const elo = expectedScore(strength - opponentBefore + (color === 'w' ? WHITE_EDGE : -WHITE_EDGE));
    const effects: Truth['effects'] = {};
    if (fx) {
      if (sitting && sitting.losses >= 2) effects.afterTwoLosses = fx.afterTwoLosses;
      if (sitting && sitting.position >= 6) effects.lateSession = fx.lateSession;
      if (color === 'w' && line === strongWhite) effects.strongWhite = fx.strongWhite.add;
      if (color === 'b' && line === weakBlack) effects.weakBlack = fx.weakBlack.add;
      if (band === 4) effects.longGames = fx.longGames;
    }
    let p = elo;
    for (const v of Object.values(effects)) p += v;
    p = Math.min(1 - DRAW_RATE / 2 - 0.01, Math.max(DRAW_RATE / 2 + 0.01, p));
    const x = g.next();
    const result: 0 | 0.5 | 1 = x < p - DRAW_RATE / 2 ? 1 : x < p + DRAW_RATE / 2 ? 0.5 : 0;

    const base = live ? TIMEOUT_RATE : 0.12;
    const timeoutShare = Math.min(0.9, fx && live && result === 0 ? base * fx.lossesOnTime : base);
    const e = ending(g, line, band, result, color, timeoutShare, live);

    const [b, inc] = timeControl.split('+');
    const mine = fx ? fx.clockUse : 1;
    const useW = color === 'w' ? mine : 1;
    const useB = color === 'b' ? mine : 1;
    const clockSeed = `${spec.seed}:clock:${serial}`;
    let duration: number;
    if (live)
      duration = planClocks(makeRng(clockSeed), {
        base: +b,
        inc: +(inc || 0),
        plies: e.plies,
        flagged: e.flagged,
        useW,
        useB,
      }).duration;
    else duration = Math.round(e.plies * (3 + 13 * g.next()) * 3600);
    if (e.termination === 'abandoned') duration += g.between(30, 75);

    let after = before;
    let opponentAfter = opponentBefore;
    if (rated) {
      const plain = expectedScore(before - opponentBefore);
      const step = ratingStep(ratedGames[timeClass], (start - lastRated[timeClass]) / DAY);
      after = Math.max(100, Math.round(before + step * (result - plain)));
      ratedGames[timeClass]++;
      // A daily game is handed in with the moment it ends, and is moved back afterwards.
      lastRated[timeClass] = live ? start + duration : start;
      opponentAfter = Math.max(100, Math.round(opponentBefore + K * (plain - result)));
      rating[timeClass] = after;
    }
    const game: SimGame = {
      index: 0,
      id: (live ? 900_000_000_000_000 : 800_000_000_000_000) + Math.round((start - begin) * 37) + serial,
      rules: 'chess',
      timeClass,
      timeControl,
      rated,
      color,
      start,
      end: start + duration,
      result,
      termination: e.termination,
      skeleton: e.skeleton.id,
      plies: e.plies,
      line,
      named: !g.chance(0.01),
      opponent: { name: rival ? rival.name : opponentName(g), ratingAfter: opponentAfter },
      ratingAfter: after,
      clockSeed,
      useW,
      useB,
      truth: {
        p,
        elo,
        effects,
        strength,
        ratingBefore: before,
        opponentBefore,
        session: sitting ? { position: sitting.position, lossesBefore: sitting.losses } : null,
        band,
      },
    };
    if (g.chance(0.14))
      game.accuracies = [
        Math.round((55 + 40 * g.next()) * 10) / 10,
        Math.round((55 + 40 * g.next()) * 10) / 10,
      ];
    serial++;
    return game;
  };

  /** A variant game. The site leaves these out, so they carry no truth and plant nothing. */
  const playVariant = (g: Rng, timeClass: TimeClass, timeControl: string, start: number): SimGame => {
    const color: Side = g.chance(0.5) ? 'w' : 'b';
    const kind = g.next();
    let rules: SimGame['rules'] = 'chess960';
    let skeleton = g.pick(pool.chess960);
    let plies = skeleton.plies;
    let result: 0 | 1 = (skeleton.end === 'W') === (color === 'w') ? 1 : 0;
    let termination: Termination = 'checkmated';
    let flagged: Side | null = null;
    if (kind < 0.3) {
      // A standard game cut short enough that neither variant's own way of winning has come up:
      // no king has reached the middle and neither side has given three checks.
      const s = g.pick(pool.byLine[g.int(BOOK.length)]);
      const upTo = Math.min(s.plies - 1, g.between(16, 24));
      const checks = [0, 0];
      const hill = new Set(['Kd4', 'Ke4', 'Kd5', 'Ke5', 'Kxd4', 'Kxe4', 'Kxd5', 'Kxe5']);
      let ok = true;
      for (let i = 0; i < upTo && ok; i++) {
        if (s.san[i].includes('+')) checks[i % 2]++;
        if (hill.has(s.san[i].replace(/[+#]/, '')) || checks[i % 2] >= 3) ok = false;
      }
      if (ok) {
        rules = kind < 0.15 ? 'kingofthehill' : 'threecheck';
        skeleton = s;
        plies = upTo;
        result = g.chance(0.5) ? 1 : 0;
        termination = 'resigned';
      }
    } else if (kind < 0.75) {
      plies = g.between(Math.min(24, skeleton.plies - 1), skeleton.plies - 1);
      result = g.chance(0.5) ? 1 : 0;
      termination = g.chance(0.3) ? 'timeout' : 'resigned';
    }
    const loser: Side = (result === 1) === (color === 'w') ? 'b' : 'w';
    if (termination === 'timeout') {
      flagged = loser;
      if ((plies % 2 === 0) !== (loser === 'w')) plies += plies < skeleton.plies - 1 ? 1 : -1;
    }
    const [b, inc] = timeControl.split('+');
    const clockSeed = `${spec.seed}:clock:${serial}`;
    const duration = planClocks(makeRng(clockSeed), {
      base: +b,
      inc: +(inc || 0),
      plies,
      flagged,
      useW: 1,
      useB: 1,
    }).duration;
    const mine = 1200 + Math.round(60 * g.normal());
    const game: SimGame = {
      index: 0,
      id: 900_000_000_000_000 + Math.round((start - begin) * 37) + serial,
      rules,
      timeClass,
      timeControl,
      rated: true,
      color,
      start,
      end: start + duration,
      result,
      termination,
      skeleton: skeleton.id,
      plies,
      line: skeleton.o,
      named: false,
      opponent: { name: opponentName(g), ratingAfter: mine + Math.round(40 * g.normal()) },
      ratingAfter: mine,
      clockSeed,
      useW: 1,
      useB: 1,
    };
    serial++;
    return game;
  };

  // ---------- live games, sitting by sitting ----------
  const liveRng = root.fork('live');
  const slots = allot(
    months.map((m) => m.weight),
    nLive + nVariant,
  );
  // Which of the live slots are variant games.
  const variantAt = new Set<number>();
  {
    const v = root.fork('variants');
    while (variantAt.size < nVariant) variantAt.add(v.int(nLive + nVariant));
  }
  let slot = 0;
  let free = begin;
  const sitting: Sitting = { lastEnd: -Infinity, position: 0, losses: 0 };
  months.forEach((month, mi) => {
    let left = slots[mi];
    if (!left) return;
    // How many games each sitting of the month has, and when it starts.
    const sizes: number[] = [];
    while (left > 0) {
      let n = 1;
      while (n < 24 && liveRng.chance(0.76)) n++;
      n = Math.min(n, left);
      sizes.push(n);
      left -= n;
    }
    const starts = sizes
      .map(() => {
        const day = month.from + liveRng.next() * Math.max(DAY, month.to - month.from - DAY);
        const midnight = Math.floor(day / DAY) * DAY;
        // Most play is in the evening, some at lunch.
        const hour = liveRng.chance(0.25) ? 12.5 + 0.7 * liveRng.normal() : 20.5 + 1.4 * liveRng.normal();
        return midnight + Math.round(Math.min(23.5, Math.max(0, hour)) * 3600) + liveRng.int(600);
      })
      .sort((a, b) => a - b);
    sizes.forEach((size, si) => {
      // A new sitting starts at least 45 minutes after the last one ended.
      let t = Math.max(starts[si], free + 2700 + liveRng.int(1800));
      const mix = ERA_MIX[eraOf(t)];
      let timeClass = LIVE[liveRng.weighted(mix)];
      let control = CONTROLS[timeClass][liveRng.weighted(CONTROLS[timeClass].map((c) => c[1]))][0];
      for (let k = 0; k < size; k++, slot++) {
        const g = liveRng.fork('game' + slot);
        if (k && g.chance(0.08)) {
          timeClass = LIVE[g.weighted(mix)];
          control = CONTROLS[timeClass][g.weighted(CONTROLS[timeClass].map((c) => c[1]))][0];
        }
        let game: SimGame;
        if (variantAt.has(slot)) game = playVariant(g, timeClass, control, t);
        else {
          if (t - sitting.lastEnd > 1800) {
            sitting.position = 1;
            sitting.losses = 0;
          } else sitting.position++;
          game = play(g, timeClass, control, t, { ...sitting });
          sitting.losses = game.result === 0 ? sitting.losses + 1 : 0;
          sitting.lastEnd = game.end;
        }
        games.push(game);
        free = game.end;
        // The next game of the sitting starts seconds later, or now and then after a short break.
        t = game.end + (g.chance(0.06) ? g.between(300, 1500) : 6 + Math.round(-45 * Math.log(1 - g.next())));
      }
    });
  });

  // ---------- daily games ----------
  const dailyRng = root.fork('daily');
  const dailySlots = allot(
    months.map((m, i) => m.weight * (i < months.length / 3 ? 2 : 1)),
    nDaily,
  );
  const daily: { g: Rng; end: number; control: string }[] = [];
  months.forEach((month, mi) => {
    for (let k = 0; k < dailySlots[mi]; k++) {
      const g = dailyRng.fork(`game${mi}:${k}`);
      daily.push({
        g,
        end: Math.round(month.from + g.next() * (month.to - month.from - 1)),
        control: g.chance(0.7) ? '1/86400' : '1/259200',
      });
    }
  });
  daily.sort((a, b) => a.end - b.end);
  for (const d of daily) {
    // The game is played first, to learn how long it lasted, and then placed so that it ends at `end`.
    const game = play(d.g, 'daily', d.control, d.end, null);
    const duration = game.end - game.start;
    game.end = d.end;
    game.start = d.end - duration;
    games.push(game);
  }

  games.sort((a, b) => a.end - b.end || a.id - b.id);
  games.forEach((g, i) => (g.index = i));
  const first = games.reduce((a, g) => Math.min(a, g.start), Infinity);
  return {
    spec,
    games,
    standard: games.filter((g) => g.rules === 'chess').length,
    variants: games.filter((g) => g.rules !== 'chess').length,
    joined: Math.round(first - (3 + 20 * root.fork('joined').next()) * DAY),
  };
}
