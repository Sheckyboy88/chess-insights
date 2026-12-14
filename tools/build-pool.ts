// Builds the pool of legal games the fixtures are cut from, and writes src/fixtures/pool.data.ts.
//
//   npm run fixtures:pool
//
// The fixtures need thousands of legal games that open with a named line, last a chosen
// number of moves and end a chosen way. Playing them out needs a chess library, and the
// site must not ship one. So this script plays a few hundred games once, with chess.js,
// and the generator cuts and dresses those at run time.
//
// The play is not good chess and does not need to be. It is legal, it starts from the book,
// it stays roughly level until one side "collapses" and starts to move at random, and the
// other side then wins material and mates. That gives control over who wins and about when.
// The run is seeded: the same script and the same chess.js give the same file.

import { writeFileSync } from 'node:fs';
import { Chess, type Color, type Move, type PieceSymbol, type Square } from 'chess.js';
import { BOOK, LONGEST_AT_LEAST } from '../src/fixtures/book.ts';
import { makeRng, type Rng } from '../src/fixtures/prng.ts';
import { tcnEncode } from '../src/fixtures/tcn.ts';

const VAL: Record<PieceSymbol, number> = { p: 1, n: 3, b: 3, r: 5, q: 9, k: 0 };
const other = (c: Color): Color => (c === 'w' ? 'b' : 'w');

interface Skeleton {
  /** Index of the book line, or -1 for a Chess960 game. */
  o: number;
  /** W or B: that side mates. R repetition, S stalemate, I insufficient material, F fifty-move rule. */
  end: string;
  /** The ply at which one side starts to play at random, or -1. */
  collapse: number;
  san: string[];
  uci: string[];
  /** Start position, for Chess960 games only. */
  fen?: string;
}

/** How a side chooses its moves. */
type Mode = 'solid' | 'weak' | 'convert' | 'stalemate' | 'suicide';

function material(chess: Chess): { w: number; b: number; wBare: boolean; bBare: boolean } {
  let w = 0;
  let b = 0;
  let wn = 0;
  let bn = 0;
  for (const row of chess.board())
    for (const p of row)
      if (p && p.type !== 'k') {
        if (p.color === 'w') {
          w += VAL[p.type];
          wn++;
        } else {
          b += VAL[p.type];
          bn++;
        }
      }
  return { w, b, wBare: wn === 0, bBare: bn === 0 };
}

const kingDistance = (chess: Chess): number => {
  let wk = '';
  let bk = '';
  for (const row of chess.board())
    for (const p of row)
      if (p?.type === 'k') {
        if (p.color === 'w') wk = p.square;
        else bk = p.square;
      }
  return Math.max(
    Math.abs(wk.charCodeAt(0) - bk.charCodeAt(0)),
    Math.abs(wk.charCodeAt(1) - bk.charCodeAt(1)),
  );
};

/** What the move gains or loses in material, looking one exchange ahead. */
function exchange(chess: Chess, m: Move, us: Color): number {
  const them = other(us);
  const v = VAL[m.promotion ?? m.piece];
  let loss = 0;
  const enemy = chess.attackers(m.to, them);
  if (enemy.length) {
    let lowest = 100;
    for (const sq of enemy) {
      const p = chess.get(sq);
      if (p && p.type !== 'k') lowest = Math.min(lowest, VAL[p.type]);
    }
    const defended = chess.attackers(m.to, us).some((sq) => sq !== m.from);
    loss = defended ? Math.max(0, v - lowest) : v;
  }
  return (m.captured ? VAL[m.captured] : 0) + (m.promotion ? VAL[m.promotion] - 1 : 0) - loss;
}

const CENTRE = new Set(['e4', 'd4', 'e5', 'd5', 'c4', 'c5']);

/** Score every legal move the way a careful beginner would, with some noise. */
function scored(
  chess: Chess,
  moves: Move[],
  us: Color,
  ply: number,
  sigma: number,
  rng: Rng,
): [Move, number][] {
  const them = other(us);
  const threatened = new Map<Square, number>();
  const inDanger = (sq: Square, type: PieceSymbol): number => {
    let t = threatened.get(sq);
    if (t === undefined) {
      t = 0;
      const enemy = chess.attackers(sq, them);
      if (enemy.length && type !== 'k') {
        let lowest = 100;
        for (const e of enemy) {
          const p = chess.get(e);
          if (p && p.type !== 'k') lowest = Math.min(lowest, VAL[p.type]);
        }
        const defended = chess.attackers(sq, us).length > 0;
        t = defended ? Math.max(0, VAL[type] - lowest) : VAL[type];
      }
      threatened.set(sq, t);
    }
    return t;
  };
  return moves.map((m): [Move, number] => {
    if (m.san.endsWith('#')) return [m, 1e6];
    let s = exchange(chess, m, us);
    s += 0.7 * inDanger(m.from, m.piece);
    if (m.san.startsWith('O-O')) s += 0.9;
    else if (m.piece === 'k' && ply < 60) s -= 0.6;
    if (ply < 24) {
      if ((m.piece === 'n' || m.piece === 'b') && (m.from[1] === '1' || m.from[1] === '8')) s += 0.35;
      if (m.piece === 'p' && CENTRE.has(m.to)) s += 0.25;
      if (m.piece === 'q') s -= 0.25;
      if (m.piece === 'r') s -= 0.15;
      if (m.piece === 'p' && (m.to.startsWith('a') || m.to.startsWith('h'))) s -= 0.1;
    }
    if (m.piece === 'p') {
      const rank = us === 'w' ? +m.to[1] - 2 : 7 - +m.to[1];
      s += 0.03 * rank + (ply > 70 ? 0.08 * rank : 0);
    }
    if (m.san.endsWith('+')) s += 0.25;
    return [m, s + sigma * rng.normal()];
  });
}

/** Would this move end the game in a draw, or (when mates are unwanted) in mate? */
function ends(chess: Chess, m: Move, allowMate: boolean): boolean {
  if (m.san.endsWith('#')) return !allowMate;
  chess.move({ from: m.from, to: m.to, promotion: m.promotion });
  const over = chess.isDraw() || chess.isThreefoldRepetition();
  chess.undo();
  return over;
}

function choose(chess: Chess, mode: Mode, ply: number, rng: Rng): Move | null {
  const us = chess.turn();
  const moves = chess.moves({ verbose: true });
  if (!moves.length) return null;
  if (mode === 'weak') {
    // Mostly random, and never a move that ends the game.
    const pool = rng.chance(0.3)
      ? scored(chess, moves, us, ply, 1.5, rng)
          .sort((a, b) => b[1] - a[1])
          .map((x) => x[0])
      : shuffled(moves, rng);
    for (const m of pool) if (!ends(chess, m, false)) return m;
    return pool[0];
  }
  if (mode === 'suicide') {
    // Take anything that can be taken, and otherwise walk into trouble.
    const ranked = moves
      .map((m): [Move, number] => [
        m,
        (m.captured ? 10 + VAL[m.captured] : 0) +
          (m.promotion ? -5 : 0) +
          (chess.isAttacked(m.to, other(us)) ? 2 : 0) +
          rng.next(),
      ])
      .sort((a, b) => b[1] - a[1]);
    for (const [m] of ranked) if (!m.san.endsWith('#') && !endsEarly(chess, m)) return m;
    return ranked[0][0];
  }
  const mat = material(chess);
  const lead = us === 'w' ? mat.w - mat.b : mat.b - mat.w;
  const oppBare = us === 'w' ? mat.bBare : mat.wBare;
  const ranked = scored(chess, moves, us, ply, mode === 'solid' ? 0.35 : 0.15, rng);
  if (mode === 'convert' || mode === 'stalemate') {
    const mopUp = lead >= 8 && (oppBare || (us === 'w' ? mat.b : mat.w) <= 3);
    if (mopUp || mode === 'stalemate') {
      // Box the king in: fewer replies is better, and the kings should meet.
      for (const x of ranked) {
        const m = x[0];
        if (m.san.endsWith('#')) continue;
        chess.move({ from: m.from, to: m.to, promotion: m.promotion });
        const replies = chess.moves().length;
        const stale = chess.isStalemate();
        const d = kingDistance(chess);
        chess.undo();
        if (mode === 'stalemate') {
          if (stale) x[1] = 1e6;
          else if (m.san.endsWith('+')) x[1] -= 50;
          else if (oppBare) x[1] += -0.5 * replies - 0.2 * d;
        } else x[1] += -0.5 * replies - 0.2 * d;
      }
    }
    ranked.sort((a, b) => b[1] - a[1]);
    for (const [m] of ranked) {
      if (mode === 'stalemate') {
        if (m.san.endsWith('#')) continue;
        chess.move({ from: m.from, to: m.to, promotion: m.promotion });
        const bad = !chess.isStalemate() && (chess.isDraw() || chess.isThreefoldRepetition());
        chess.undo();
        if (!bad) return m;
      } else if (!ends(chess, m, true)) return m;
    }
    return ranked[0][0];
  }
  // solid
  ranked.sort((a, b) => b[1] - a[1]);
  for (const [m] of ranked) if (!ends(chess, m, false)) return m;
  return ranked[0][0];
}

function endsEarly(chess: Chess, m: Move): boolean {
  chess.move({ from: m.from, to: m.to, promotion: m.promotion });
  const over = chess.isStalemate() || chess.isThreefoldRepetition() || chess.isDrawByFiftyMoves();
  chess.undo();
  return over;
}

function shuffled<T>(items: T[], rng: Rng): T[] {
  const a = items.slice();
  for (let i = a.length - 1; i > 0; i--) {
    const j = rng.int(i + 1);
    [a[i], a[j]] = [a[j], a[i]];
  }
  return a;
}

class Game {
  chess: Chess;
  san: string[] = [];
  uci: string[] = [];
  constructor(fen?: string) {
    this.chess = fen ? new Chess(fen) : new Chess();
  }
  get ply(): number {
    return this.san.length;
  }
  play(m: Move | string): void {
    const done =
      typeof m === 'string'
        ? this.chess.move(m)
        : this.chess.move({ from: m.from, to: m.to, promotion: m.promotion });
    this.san.push(done.san);
    this.uci.push(done.from + done.to + (done.promotion ?? ''));
  }
  over(): boolean {
    return this.chess.isGameOver() || this.chess.isThreefoldRepetition();
  }
}

function opening(o: number, fen?: string): Game {
  const g = new Game(fen);
  if (o >= 0) for (const m of BOOK[o].moves.split(' ')) g.play(m);
  return g;
}

/** Level play until `collapse`, then `loser` moves at random and the other side converts. */
function playMate(
  o: number,
  winner: Color,
  collapse: number,
  cap: number,
  rng: Rng,
  fen?: string,
): Skeleton | null {
  const g = opening(o, fen);
  while (!g.over() && g.ply < cap) {
    const us = g.chess.turn();
    const mode: Mode = g.ply < collapse ? 'solid' : us === winner ? 'convert' : 'weak';
    const m = choose(g.chess, mode, g.ply, rng);
    if (!m) break;
    g.play(m);
  }
  if (!g.chess.isCheckmate() || g.chess.turn() === winner) return null;
  return { o, end: winner === 'w' ? 'W' : 'B', collapse, san: g.san, uci: g.uci, fen };
}

/** Level play until `until`, then both sides move a piece out and back until the position has come up three times. */
function playRepetition(o: number, until: number, rng: Rng): Skeleton | null {
  const g = opening(o);
  while (!g.over() && g.ply < until) {
    const m = choose(g.chess, 'solid', g.ply, rng);
    if (!m) return null;
    g.play(m);
  }
  if (g.over()) return null;
  const quiet = (): Move[] =>
    shuffled(
      g.chess
        .moves({ verbose: true })
        .filter(
          (m) =>
            !m.captured &&
            m.piece !== 'p' &&
            m.piece !== 'k' &&
            !/[+#]/.test(m.san) &&
            !g.chess.isAttacked(m.to, other(g.chess.turn())),
        ),
      rng,
    ).slice(0, 6);
  const back = (m: Move): Move | undefined =>
    g.chess.moves({ verbose: true }).find((x) => x.from === m.to && x.to === m.from && !/[+#]/.test(x.san));
  for (const a of quiet()) {
    g.chess.move({ from: a.from, to: a.to });
    for (const b of quiet()) {
      g.chess.move({ from: b.from, to: b.to });
      const a2 = back(a);
      if (a2) {
        g.chess.move({ from: a2.from, to: a2.to });
        const b2 = back(b);
        g.chess.undo();
        if (b2) {
          g.chess.undo();
          g.chess.undo();
          const cycle = [a, b, a2, b2];
          for (let i = 0; i < 16 && !g.chess.isThreefoldRepetition(); i++) {
            const c = cycle[i % 4];
            const m = g.chess.moves({ verbose: true }).find((x) => x.from === c.from && x.to === c.to);
            if (!m || m.san.includes('#')) return null;
            g.play(m);
          }
          if (!g.chess.isThreefoldRepetition() || g.chess.isCheckmate()) return null;
          return { o, end: 'R', collapse: -1, san: g.san, uci: g.uci };
        }
      }
      g.chess.undo();
    }
    g.chess.undo();
  }
  return null;
}

/** One side collapses, and the other takes everything and then leaves the king no move. */
function playStalemate(o: number, winner: Color, collapse: number, rng: Rng): Skeleton | null {
  const g = opening(o);
  while (!g.over() && g.ply < 260) {
    const us = g.chess.turn();
    const mat = material(g.chess);
    const loserBare = winner === 'w' ? mat.bBare : mat.wBare;
    const mode: Mode =
      g.ply < collapse ? 'solid' : us === winner ? (loserBare ? 'stalemate' : 'convert') : 'weak';
    let m = choose(g.chess, mode, g.ply, rng);
    if (!m) break;
    // The converting side must not mate before the stalemate is there to be had.
    if (us === winner && m.san.endsWith('#')) {
      const alt = g.chess.moves({ verbose: true }).filter((x) => !x.san.endsWith('#'));
      if (!alt.length) return null;
      m = rng.pick(alt);
    }
    g.play(m);
  }
  if (!g.chess.isStalemate()) return null;
  return { o, end: 'S', collapse, san: g.san, uci: g.uci };
}

/** Both sides take whatever they can until neither can mate. */
function playInsufficient(o: number, from: number, rng: Rng): Skeleton | null {
  const g = opening(o);
  while (!g.over() && g.ply < 300) {
    const m = choose(g.chess, g.ply < from ? 'solid' : 'suicide', g.ply, rng);
    if (!m) break;
    g.play(m);
  }
  if (!g.chess.isInsufficientMaterial()) return null;
  return { o, end: 'I', collapse: from, san: g.san, uci: g.uci };
}

/** One side wins everything and then wanders for fifty moves without mating. */
function playFifty(o: number, winner: Color, collapse: number, rng: Rng): Skeleton | null {
  const g = opening(o);
  while (!g.over() && g.ply < 400) {
    const us = g.chess.turn();
    const mat = material(g.chess);
    const loserBare = winner === 'w' ? mat.bBare : mat.wBare;
    let m: Move | null;
    if (g.ply >= collapse && loserBare) {
      const them = other(us);
      const all = g.chess.moves({ verbose: true });
      const safe = shuffled(all, rng).filter(
        (x) =>
          !x.captured &&
          x.piece !== 'p' &&
          !x.san.endsWith('#') &&
          (us !== winner || !g.chess.isAttacked(x.to, them)),
      );
      m = null;
      for (const x of safe.length ? safe : shuffled(all, rng)) {
        g.chess.move({ from: x.from, to: x.to, promotion: x.promotion });
        const bad =
          g.chess.isStalemate() ||
          g.chess.isThreefoldRepetition() ||
          g.chess.isCheckmate() ||
          g.chess.isInsufficientMaterial();
        g.chess.undo();
        if (!bad) {
          m = x;
          break;
        }
      }
      if (!m) return null;
    } else m = choose(g.chess, g.ply < collapse ? 'solid' : us === winner ? 'convert' : 'weak', g.ply, rng);
    if (!m) break;
    if (us === winner && m.san.endsWith('#')) return null;
    g.play(m);
  }
  if (!g.chess.isDrawByFiftyMoves() || g.chess.isCheckmate()) return null;
  return { o, end: 'F', collapse, san: g.san, uci: g.uci };
}

// ---------- what to build ----------

const moveCount = (s: Skeleton): number => Math.ceil(s.san.length / 2);
/** Move-count ranges: the site's length bands, with the last one capped. */
const BANDS: [number, number][] = [
  [12, 20],
  [21, 30],
  [31, 40],
  [41, 60],
  [61, 82],
];
/** The one very long game of a line: for a much played line, and for the others. */
const LONG: [number, number] = [84, 115];
const LONG_SHORTER: [number, number] = [68, 92];

function findMate(
  o: number,
  winner: Color,
  band: [number, number],
  label: string,
  fen?: string,
): Skeleton | null {
  const [lo, hi] = band;
  // A mate comes some 15 to 30 moves after the collapse. Start there and adjust.
  let collapse = Math.max(o >= 0 ? BOOK[o].moves.split(' ').length : 0, lo + hi - 44);
  for (let attempt = 0; attempt < 40; attempt++) {
    const rng = makeRng(`${label}:${attempt}`);
    const s = playMate(o, winner, collapse, hi * 2 + 2, rng, fen);
    if (s) {
      const n = moveCount(s);
      if (n >= lo && n <= hi) return s;
      collapse += n > hi ? -6 : 6;
    } else collapse -= 6;
    collapse = Math.max(o >= 0 ? BOOK[o].moves.split(' ').length : 0, collapse);
  }
  return null;
}

function retry<T>(label: string, tries: number, f: (rng: Rng, attempt: number) => T | null): T | null {
  for (let attempt = 0; attempt < tries; attempt++) {
    const r = f(makeRng(`${label}:${attempt}`), attempt);
    if (r) return r;
  }
  return null;
}

// Chess960 start positions, without castling rights, so that ordinary move rules cover them.
const START_960 = [
  'bnrqkbnr/pppppppp/8/8/8/8/PPPPPPPP/BNRQKBNR w - - 0 1',
  'rkbnqbnr/pppppppp/8/8/8/8/PPPPPPPP/RKBNQBNR w - - 0 1',
  'nrbkqbrn/pppppppp/8/8/8/8/PPPPPPPP/NRBKQBRN w - - 0 1',
  'rnbkrqnb/pppppppp/8/8/8/8/PPPPPPPP/RNBKRQNB w - - 0 1',
];

function build(): Skeleton[] {
  const out: Skeleton[] = [];
  const t0 = Date.now();
  const missing: string[] = [];
  BOOK.forEach((line, o) => {
    const full = line.pop >= 3;
    const bands = full ? [0, 1, 2, 3, 4] : [1, 3];
    for (const winner of ['w', 'b'] as Color[]) {
      for (const b of bands) {
        const s = findMate(o, winner, BANDS[b], `mate:${line.slug}:${winner}:${b}`);
        if (s) out.push(s);
        else missing.push(`${line.slug} ${winner} band ${b}`);
      }
    }
    // One very long game per line, for games that are cut late. The colours take turns.
    const longWinner: Color = o % 2 ? 'b' : 'w';
    const long =
      (full ? findMate(o, longWinner, LONG, `long:${line.slug}`) : null) ??
      findMate(o, longWinner, LONG_SHORTER, `long-shorter:${line.slug}`);
    if (long) out.push(long);
    else missing.push(`${line.slug} long`);
    // A draw by repetition, at a length that changes from line to line.
    if (full || o % 2 === 0) {
      const target = [16, 26, 36, 50, 70][o % 5];
      const rep = retry(`rep:${line.slug}`, 30, (rng, a) =>
        playRepetition(o, Math.max(12, (target - (a >> 2) * 4) * 2), rng),
      );
      if (rep) out.push(rep);
      else missing.push(`${line.slug} repetition`);
    }
    console.info(
      `${String(o + 1).padStart(2)}/${BOOK.length} ${line.slug}: ${out.length} games, ${((Date.now() - t0) / 1000).toFixed(0)}s`,
    );
  });
  // The rare endings, on the most played lines.
  const popular = BOOK.map((l, o) => [l.pop, o])
    .sort((a, b) => b[0] - a[0])
    .map((x) => x[1]);
  let n = 0;
  for (const o of popular) {
    if (n >= 10) break;
    const s = retry(`stale:${BOOK[o].slug}`, 30, (rng, a) =>
      playStalemate(o, a % 2 ? 'b' : 'w', 30 + (a % 5) * 8, rng),
    );
    if (s) {
      out.push(s);
      n++;
    }
  }
  console.info(`stalemates: ${n}`);
  n = 0;
  for (const o of popular) {
    if (n >= 10) break;
    const s = retry(`insuf:${BOOK[o].slug}`, 40, (rng, a) => playInsufficient(o, 16 + (a % 4) * 10, rng));
    if (s) {
      out.push(s);
      n++;
    }
  }
  console.info(`insufficient: ${n}`);
  n = 0;
  for (const o of popular) {
    if (n >= 4) break;
    const s = retry(`fifty:${BOOK[o].slug}`, 20, (rng, a) =>
      playFifty(o, a % 2 ? 'b' : 'w', 30 + (a % 4) * 10, rng),
    );
    if (s) {
      out.push(s);
      n++;
    }
  }
  console.info(`fifty-move: ${n}`);
  n = 0;
  START_960.forEach((fen, i) => {
    for (const winner of ['w', 'b'] as Color[]) {
      const s = findMate(-1, winner, i % 2 ? BANDS[2] : BANDS[3], `960:${i}:${winner}`, fen);
      if (s) {
        out.push(s);
        n++;
      } else missing.push(`960 ${i} ${winner}`);
    }
  });
  console.info(`chess960: ${n}`);
  if (missing.length) console.warn(`Not found (${missing.length}):\n  ${missing.join('\n  ')}`);
  return out;
}

const skeletons = build();
// Refuse to write a pool the generator cannot use.
const tooShort = BOOK.filter(
  (_, o) =>
    skeletons.filter((s) => s.o === o).reduce((a, s) => Math.max(a, s.san.length), 0) < LONGEST_AT_LEAST,
).map((l) => l.slug);
if (tooShort.length) {
  console.error(
    `No game of ${LONGEST_AT_LEAST} plies or more for: ${tooShort.join(', ')}. Nothing was written.`,
  );
  process.exit(1);
}
const plies = skeletons.reduce((a, s) => a + s.san.length, 0);
const lines = skeletons.map((s) =>
  [s.o, s.end, s.collapse, s.san.join(' '), tcnEncode(s.uci), ...(s.fen ? [s.fen] : [])].join(';'),
);
const body = `// Written by tools/build-pool.ts. Do not edit: run "npm run fixtures:pool" to rebuild it.
// ${skeletons.length} legal games, ${plies} plies. One game per entry:
// book line; ending; collapse ply; moves in SAN; moves in tcn; start position (Chess960 only).

export const POOL_DATA: readonly string[] = [
${lines.map((l) => '  ' + JSON.stringify(l) + ',').join('\n')}
];
`;
writeFileSync(new URL('../src/fixtures/pool.data.ts', import.meta.url), body);
console.info(`${skeletons.length} games, ${plies} plies, ${(body.length / 1024).toFixed(0)} KB`);
