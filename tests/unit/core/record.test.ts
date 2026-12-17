// What the site keeps of a game, from chess.com's archive, from Lichess's export and from a PGN
// file: that chess.com's record is the one parse.ts has always made, that the same game read from
// any source is the same game in every field the sources write alike, that each rule of each
// source holds on games written by hand, and that nothing a source can send makes a reading throw.

import { describe, expect, it } from 'vitest';
import { replaySan, replayTcn, START_FEN, type Replay } from '../../../src/core/chess.ts';
import type { LichessGame, LichessGamePlayer } from '../../../src/core/lichess-types.ts';
import { family } from '../../../src/core/openings.ts';
import { parseGame } from '../../../src/core/parse.ts';
import { MAX_PLIES, readPgn, type PgnGame } from '../../../src/core/pgn-file.ts';
import { moves } from '../../../src/core/pgn.ts';
import {
  fromChessCom,
  fromLichess,
  fromPgn,
  openingSlug,
  pgnEnd,
  type Kept,
  type Skip,
} from '../../../src/core/record.ts';
import type { ArchiveGame, GameDetail, GameRecord } from '../../../src/core/types.ts';
import { AWKWARD_USER, awkwardGames, awkwardNotes } from '../../../src/fixtures/awkward.ts';
import { BOOK } from '../../../src/fixtures/book.ts';
import type { SimGame } from '../../../src/fixtures/career.ts';
import {
  lichessGameSpeed,
  lichessOpeningName,
  renderLichessGame,
  renderLichessPgn,
  type LichessOptions,
} from '../../../src/fixtures/lichess.ts';
import { makeRng, type Rng } from '../../../src/fixtures/prng.ts';
import {
  DAILY_CLOCKS_FROM,
  archiveMonths,
  renderGame,
  renderMonth,
  type RenderOptions,
} from '../../../src/fixtures/render.ts';
import { FIXTURES, careerOf } from '../../../src/fixtures/standard.ts';
import { heldBy } from '../../support/memory.ts';

const API = 'https://api.chess.com/pub';
/** Every switch of Lichess's export that adds something to a game. */
const EVERYTHING = { clocks: true, opening: true, accuracy: true, lastFen: true, pgnInJson: true };
const SKIPS: readonly Skip[] = ['other', 'unfinished', 'variant', 'undated', 'unreadable'];

/** A game as it arrives from the network: through JSON, so that nothing JSON cannot carry gets past. */
const wire = <T>(x: T): T => JSON.parse(JSON.stringify(x)) as T;

/** The game as it was kept. A game that was skipped fails the test, with the reason. */
function kept(x: Kept | Skip): Kept {
  if (typeof x === 'string') throw new Error(`The game was not kept: ${x}.`);
  return x;
}

/** A game played through by the rules, or the test fails. */
function played(san: string, fen?: string): Replay {
  const r = replaySan(san.split(' '), fen);
  if (!r.ok) throw new Error(`"${san}" does not play through.`);
  return r;
}

/** A value made once, when a test first asks for it. */
function once<T>(make: () => T): () => T {
  let made: { v: T } | undefined;
  return () => (made ??= { v: make() }).v;
}

type Size = 300 | 3000 | 20000;

/** A fixture, and how each site's stand-in writes it under the fixture's own name. */
function fixture(size: Size): { me: string; games: SimGame[]; cc: RenderOptions; li: LichessOptions } {
  const f = FIXTURES[size];
  return {
    me: f.user,
    games: careerOf(f.spec).games,
    cc: { user: f.user, username: f.username, naming: 'fixture', api: API, shift: 0 },
    li: { id: f.user, username: f.username, site: 'https://lichess.org', shift: 0, ...EVERYTHING },
  };
}

/** Every game of a fixture as chess.com's monthly archives give it, oldest month first. */
function archive(size: Size): ArchiveGame[] {
  const { cc } = fixture(size);
  const career = careerOf(FIXTURES[size].spec);
  return archiveMonths(career, cc).flatMap((ym) => wire(renderMonth(career, ym, cc)).games);
}

interface Pair {
  g: SimGame;
  /** As chess.com's archive has the game. */
  a: ArchiveGame;
  /** As Lichess's export has it. */
  l: LichessGame;
}

/** Games of a fixture written both ways. */
function pairs(
  size: Size,
  which: (g: SimGame) => boolean = () => true,
  extra: Partial<LichessOptions> = {},
): Pair[] {
  const { games, cc, li } = fixture(size);
  return games
    .filter(which)
    .map((g) => ({ g, a: wire(renderGame(g, cc)), l: wire(renderLichessGame(g, { ...li, ...extra })) }));
}

const pick = <T extends object, K extends keyof T>(x: T, keys: readonly K[]): Pick<T, K> => {
  const out = {} as Pick<T, K>;
  for (const k of keys) out[k] = x[k];
  return out;
};

/** The fields of a record that Lichess and chess.com write alike. */
const ALIKE = ['s', 't', 'c', 'r', 'm', 'tc', 'ra', 'me', 'op', 'n', 'p'] as const;
/** And of the rest. */
const ALIKE_DETAIL = ['mv', 'f', 'rs', 'o'] as const;
/** A PGN without its clock comments. */
const noClocks = (pgn: string): string => pgn.replace(/ \{\[%clk [^\]]*\]\}/g, '');

/**
 * One game, read from Lichess and from chess.com, is the same game. A correspondence game has no
 * clock on Lichess, so its record is chess.com's without the clock comments.
 */
function expectSameGame({ g, a, l }: Pair, me: string): void {
  const at = `game ${g.index}`;
  const c = fromChessCom(a, me);
  const li = fromLichess(l, me);
  if (typeof c === 'string') {
    expect(li, at).toBe(c);
    return;
  }
  const x = kept(li);
  expect(pick(x.rec, ALIKE), at).toEqual(pick(c.rec, ALIKE));
  expect(pick(x.det, ALIKE_DETAIL), at).toEqual(pick(c.det, ALIKE_DETAIL));
  if (g.timeClass === 'daily') {
    expect(x.rec.ck, at).toEqual((parseGame({ ...a, pgn: noClocks(a.pgn!) }, me) as GameRecord).ck);
    expect(x.det.cl, at).toEqual([]);
  } else {
    expect(x.rec.ck, at).toEqual(c.rec.ck);
    expect(x.det.cl, at).toEqual(c.det.cl);
  }
}

// ---------- chess.com ----------

describe.each([300, 3000] as const)('every game of the %s-game fixture, from chess.com', (size) => {
  const me = FIXTURES[size].user;
  const games = once(() => archive(size));
  const read = once(() => games().map((g) => fromChessCom(g, me)));
  /** The games that were kept, beside the archive's own. */
  const both = once(() =>
    games().flatMap((a, i) => {
      const k = read()[i];
      return typeof k === 'string' ? [] : [{ a, k }];
    }),
  );

  it('keeps exactly the record parse.ts makes, and leaves out the variants it leaves out', () => {
    games().forEach((g, i) => {
      const rec = parseGame(g, me);
      if (rec === 0) expect(read()[i]).toBe('variant');
      else expect(kept(read()[i]).rec).toEqual(rec);
    });
    expect(both()).toHaveLength(size);
    expect(read().filter((x) => x === 'variant')).toHaveLength(careerOf(FIXTURES[size].spec).variants);
  });

  it("keeps every move, replayed from the PGN to the PGN's own moves", () => {
    for (const { a, k } of both()) {
      const back = replayTcn(k.det.mv, k.det.sf);
      expect(back.ok && back.san, a.url).toEqual(moves(a.pgn!, true).san);
      // The archive's own move code is the same game, castling read as the king's move of two squares.
      expect(k.det.mv, a.url).toBe((replayTcn(a.tcn!) as Replay).tcn);
      expect(k.det.sf, a.url).toBeUndefined();
    }
  });

  it('ends on the position the archive gives', () => {
    for (const { a, k } of both()) expect(k.det.f, a.url).toBe(a.fen);
  });

  it('keeps the clock after every ply in tenths of a second', () => {
    for (const { a, k } of both()) {
      const m = moves(a.pgn!, true);
      expect(m.clk.length, a.url).toBe(m.n);
      expect(k.det.cl, a.url).toEqual(m.clk.map((s) => Math.round(s! * 10)));
    }
  });

  it('names the opponent, the result for each side, the opening and the accuracies where there are any', () => {
    let scored = 0;
    for (const { a, k } of both()) {
      const white = a.white!.username!.toLowerCase() === me;
      expect(k.det.u).toBe(a.url);
      expect(k.det.site).toBe('chess.com');
      expect(k.det.o).toBe((white ? a.black : a.white)!.username);
      expect(k.det.rs).toEqual([a.white!.result, a.black!.result]);
      expect(k.det.op).toBe(a.eco ?? '');
      if (!a.accuracies) expect(k.det.ac).toBeUndefined();
      else {
        const { white: w, black: b } = a.accuracies;
        expect(k.det.ac).toEqual(white ? [w, b] : [b, w]);
        scored++;
      }
    }
    expect(scored).toBeGreaterThan(size / 20);
  });
});

describe('a daily game from chess.com', () => {
  it('keeps no clock for a game from before chess.com wrote clocks into daily games', () => {
    const { me } = fixture(20000);
    const old = pairs(20000, (g) => g.timeClass === 'daily' && g.end < DAILY_CLOCKS_FROM);
    let chess = 0;
    for (const p of old) {
      const k = fromChessCom(p.a, me);
      expect(k, p.a.url).toEqual(fromChessCom(p.a, me));
      if (typeof k === 'string') continue;
      chess++;
      expect(k.rec).toEqual(parseGame(p.a, me));
      expect(k.det.cl, p.a.url).toEqual([]);
      expect(k.rec.ck.slice(0, 6), p.a.url).toEqual([-1, -1, -1, -1, -1, -1]);
      expect(k.det.mv).toHaveLength(2 * k.rec.n);
      expectSameGame(p, me);
    }
    expect(chess).toBeGreaterThan(50);
  });

  it("keeps castling as the king's move of two squares, where the archive's move code has the king take its rook", () => {
    const { me } = fixture(3000);
    let castled = 0;
    for (const a of archive(3000)) {
      if (a.time_class !== 'daily' || a.rules !== 'chess') continue;
      const k = kept(fromChessCom(a, me));
      if (k.det.mv === a.tcn) continue;
      castled++;
      expect(k.det.mv).toBe((replayTcn(a.tcn!) as Replay).tcn);
      expect(k.det.mv).toHaveLength(a.tcn!.length);
    }
    expect(castled).toBeGreaterThan(20);
  });
});

describe('the awkward archive, from chess.com', () => {
  const games = once(() => awkwardGames(API).map(wire));
  const notes = awkwardNotes();
  const game = (what: string): ArchiveGame => {
    expect(notes).toContain(what);
    return games()[notes.indexOf(what)];
  };
  const read = (what: string): Kept | Skip => fromChessCom(game(what), AWKWARD_USER);

  it('keeps exactly the record parse.ts makes of every game it keeps', () => {
    let n = 0;
    for (const g of games()) {
      const rec = parseGame(g, AWKWARD_USER);
      const k = fromChessCom(g, AWKWARD_USER);
      if (rec === null) expect(k).toBe('other');
      else if (rec === 0) expect(k).toBe('variant');
      else {
        expect(kept(k).rec).toEqual(rec);
        expect(kept(k).det.u).toBe(rec.u);
        n++;
      }
    }
    expect(n).toBe(games().length - 5);
  });

  it("takes an aborted game for another player's, which parse.ts cannot tell it from", () => {
    expect(read("somebody else's game, filed here by mistake")).toBe('other');
    expect(read('aborted by the player')).toBe('other');
    expect(read('aborted by the opponent')).toBe('other');
  });

  it('leaves out the variants', () => {
    expect(read('a variant: left out and counted')).toBe('variant');
    expect(read('another variant')).toBe('variant');
  });

  it('reads the moves from the move code when there is no PGN, and keeps no clock for them', () => {
    for (const what of ['no PGN at all', 'no PGN, and a win']) {
      const g = game(what);
      const k = kept(read(what));
      expect(k.rec.n).toBe(0);
      expect(k.det.mv).not.toBe('');
      expect(k.det.mv).toBe((replayTcn(g.tcn!) as Replay).tcn);
      expect(k.det.cl).toEqual([]);
      expect(k.det.f).toBe(g.fen);
    }
  });

  it('keeps a game with no clocks with none, and marks each ply that has no clock', () => {
    expect(kept(read('no clocks anywhere')).det.cl).toEqual([]);
    const holes = (what: string): boolean[] => kept(read(what)).det.cl.map((t) => t < 0);
    // The player has White, so the plies with no clock are the even ones.
    const own = holes("no clocks on the player's own moves");
    expect(own.length).toBeGreaterThan(40);
    own.forEach((hole, i) => expect(hole, `ply ${i}`).toBe(i % 2 === 0));
    holes('clocks stop after move 12').forEach((hole, i) => expect(hole, `ply ${i}`).toBe(i >= 24));
    holes('clocks only from move 15 on').forEach((hole, i) => expect(hole, `ply ${i}`).toBe(i < 28));
  });

  it('reads the moves through annotations, glyphs and comments', () => {
    const g = game('annotations, glyphs and a comment in the moves');
    const k = kept(read('annotations, glyphs and a comment in the moves'));
    expect(k.det.mv).toHaveLength(2 * k.rec.n);
    expect((replayTcn(k.det.mv) as Replay).san).toEqual(moves(g.pgn!, true).san);
    expect(k.det.cl).toHaveLength(k.rec.n);
    expect(k.det.cl.every((t) => t >= 0)).toBe(true);
  });

  it('takes the opening from the PGN when the archive gives none, and keeps what the archive gives as it is', () => {
    const tag = /\[ECOUrl "([^"]*)"\]/.exec(
      game('no eco field: the opening comes from the PGN tag').pgn!,
    )![1];
    expect(kept(read('no eco field: the opening comes from the PGN tag')).det.op).toBe(tag);
    expect(kept(read('no opening named anywhere')).det.op).toBe('');
    expect(kept(read('an eco field that is not an opening address, and no tag')).det.op).toBe(
      'https://www.chess.com/explorer',
    );
    expect(kept(read('an opening name with characters that mean something in HTML')).det.op).toBe(
      'https://www.chess.com/openings/Kings-<i>Gambit</i>-&-"Friends"',
    );
  });

  it('names nobody for a side that is missing, and gives that side no result', () => {
    const noWhite = kept(read('no White player object: the player is Black'));
    expect(noWhite.det.o).toBe('');
    expect(noWhite.det.rs).toEqual(['', 'win']);
    const noBlack = kept(
      read('a loss with no opponent object, at a control of its own: the engine check cannot say who won'),
    );
    expect(noBlack.det.o).toBe('');
    expect(noBlack.det.rs).toEqual(['resigned', '']);
  });

  it('keeps names and result codes as the archive writes them', () => {
    expect(kept(read('an opponent whose name means something in HTML')).det.o).toBe('<b>Opp</b> & "Co"');
    expect(kept(read('a result code the site has no name for')).det.rs).toContain('lose');
    expect(kept(read('another unknown result code, on a win')).det.rs).toContain('bughousepartnerlose');
  });

  it('keeps a game with no address with none, as its record has none', () => {
    expect(kept(read('no address: it can never be told from another game')).det.u).toBe('');
  });

  it('keeps a game whose PGN calls it unfinished, as parse.ts does', () => {
    expect(game('a game still marked unfinished').pgn).toMatch(/ \*\n$/);
    expect(kept(read('a game still marked unfinished')).det.mv).not.toBe('');
  });
});

describe('a chess.com game written by hand', () => {
  const MOVES = 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6';
  const PGN =
    '[Event "Live Chess"]\n[Site "Chess.com"]\n[White "Hero"]\n[Black "Villain"]\n[Result "1-0"]\n' +
    '[ECOUrl "https://www.chess.com/openings/Italian-Game"]\n[UTCDate "2024.03.05"]\n[UTCTime "18:30:07"]\n\n' +
    '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:55.3]} 2... Nc6 3. Bc4 ' +
    '3... Bc5 4. O-O 4... Nf6 1-0\n';
  const game = (over: Partial<ArchiveGame> = {}): ArchiveGame => ({
    url: 'https://www.chess.com/game/live/123',
    pgn: PGN,
    time_control: '180',
    end_time: 1709663777,
    rated: true,
    tcn: played(MOVES).tcn,
    initial_setup: START_FEN,
    fen: played(MOVES).fen,
    time_class: 'blitz',
    rules: 'chess',
    white: { username: 'Hero', rating: 1510, result: 'win' },
    black: { username: 'Villain', rating: 1490, result: 'resigned' },
    ...over,
  });

  it('becomes the record parse.ts makes and the rest', () => {
    expect(kept(fromChessCom(game(), 'hero'))).toEqual({
      rec: parseGame(game(), 'hero'),
      det: {
        u: 'https://www.chess.com/game/live/123',
        site: 'chess.com',
        o: 'Villain',
        mv: played(MOVES).tcn,
        cl: [1799, 1780, 1753, -1, -1, -1, -1, -1],
        f: played(MOVES).fen,
        rs: ['win', 'resigned'],
        op: 'https://www.chess.com/openings/Italian-Game',
      },
    });
  });

  it("keeps the PGN's moves where the move code disagrees: a code that is not the PGN's may be another game's", () => {
    const other = played('d4 d5 c4 e6 Nc3 Nf6 Bg5 Be7').tcn;
    expect(kept(fromChessCom(game({ tcn: other }), 'hero')).det.mv).toBe(played(MOVES).tcn);
  });

  it('keeps no moves when the PGN has moves that cannot be played, even if the move code can be', () => {
    const k = kept(fromChessCom(game({ pgn: PGN.replace('2. Nf3', '2. Ke3') }), 'hero'));
    expect(k.det.mv).toBe('');
    expect(k.det.f).toBe(played(MOVES).fen);
    expect(
      kept(fromChessCom(game({ pgn: PGN.replace('2. Nf3', '2. Ke3'), fen: undefined }), 'hero')).det.f,
    ).toBe('');
  });

  it("reads the move code when the PGN has no moves, castling as the king's move of two squares", () => {
    // In a daily game chess.com writes castling as the king taking its own rook: e1 to h1 is "eh".
    const daily = played(MOVES).tcn.slice(0, 12) + 'eh' + played(MOVES).tcn.slice(14);
    expect(daily).not.toBe(played(MOVES).tcn);
    const k = kept(
      fromChessCom(game({ pgn: PGN.slice(0, PGN.indexOf('\n\n') + 2) + '1-0\n', tcn: daily }), 'hero'),
    );
    expect(k.det.mv).toBe(played(MOVES).tcn);
    expect(k.det.cl).toEqual([]);
    expect(kept(fromChessCom(game({ pgn: undefined, tcn: daily }), 'hero')).det.mv).toBe(played(MOVES).tcn);
    // A move code that cannot be played is not kept either.
    expect(kept(fromChessCom(game({ pgn: undefined, tcn: 'zz' }), 'hero')).det.mv).toBe('');
  });

  it('plays a game set up from a position, and keeps that position', () => {
    const fen = '8/8/8/4k3/8/8/4K3/4R3 w - - 99 60';
    const pgn = PGN.slice(0, PGN.indexOf('\n\n') + 2) + '1. Rd1 1/2-1/2\n';
    const k = kept(fromChessCom(game({ pgn, initial_setup: fen, tcn: undefined, fen: undefined }), 'hero'));
    expect(k.det.sf).toBe(fen);
    expect(k.det.mv).toBe(played('Rd1', fen).tcn);
    expect(k.det.f).toBe(played('Rd1', fen).fen);
  });

  it('takes the usual start for the usual start, with or without its counters', () => {
    for (const initial_setup of [START_FEN, START_FEN.replace(' 0 1', ''), '', undefined])
      expect(kept(fromChessCom(game({ initial_setup }), 'hero')).det.sf).toBeUndefined();
  });

  it('takes the final position from the replay when the archive gives none', () => {
    expect(kept(fromChessCom(game({ fen: undefined }), 'hero')).det.f).toBe(played(MOVES).fen);
  });

  it("keeps the accuracies only when both are numbers, the player's first", () => {
    const ac = (accuracies: unknown, me = 'hero'): GameDetail['ac'] =>
      kept(fromChessCom(game({ accuracies } as Partial<ArchiveGame>), me)).det.ac;
    expect(ac({ white: 80.5, black: 70.1 })).toEqual([80.5, 70.1]);
    expect(ac({ white: 80.5, black: 70.1 }, 'villain')).toEqual([70.1, 80.5]);
    expect(ac({ white: 80.5 })).toBeUndefined();
    expect(ac({ white: '80.5', black: 70.1 })).toBeUndefined();
    expect(ac({ white: 80.5, black: null })).toBeUndefined();
    expect(ac([80.5, 70.1])).toBeUndefined();
  });

  it('says a game is unreadable when parse.ts cannot read it', () => {
    expect(fromChessCom(game({ pgn: 5 } as unknown as Partial<ArchiveGame>), 'hero')).toBe('unreadable');
    expect(fromChessCom(null as unknown as ArchiveGame, 'hero')).toBe('unreadable');
  });

  it("leaves out another player's game, an aborted one and a variant, as parse.ts does", () => {
    expect(fromChessCom(game(), 'someone-else')).toBe('other');
    expect(fromChessCom(game({ black: { username: 'Villain', result: 'aborted' } }), 'hero')).toBe('other');
    expect(fromChessCom(game({ rules: 'chess960' }), 'hero')).toBe('variant');
  });
});

// ---------- Lichess ----------

/** A Lichess speed as the site names a kind of game. */
const kindOf = (speed: string): string => (speed === 'correspondence' ? 'daily' : speed.toLowerCase());

describe('the 3,000-game fixture, from Lichess and from chess.com', () => {
  const { me } = fixture(3000);
  const all = once(() => pairs(3000));
  const read = once(() => all().map(({ a, l }) => ({ c: fromChessCom(a, me), li: fromLichess(l, me) })));
  const keptBoth = once(() =>
    all().flatMap((p, i) => {
      const { c, li } = read()[i];
      return typeof c === 'string' ? [] : [{ ...p, c, li: kept(li) }];
    }),
  );

  it('is the same games in every field the two sites write alike, and leaves out the same variants', () => {
    for (const p of all()) expectSameGame(p, me);
    expect(keptBoth()).toHaveLength(3000);
    expect(read().filter(({ li }) => li === 'variant')).toHaveLength(86);
  });

  it("gives a correspondence game no clock, as Lichess's export has none for one", () => {
    let daily = 0;
    let clocked = 0;
    for (const { a, li } of keptBoth()) {
      if (a.time_class !== 'daily') continue;
      daily++;
      if (a.pgn!.includes('%clk')) clocked++;
      expect(li.det.cl).toEqual([]);
      expect(li.rec.ck.slice(0, 6)).toEqual([-1, -1, -1, -1, -1, -1]);
    }
    expect(daily).toBeGreaterThan(100);
    // chess.com writes clocks into its later daily games, so those differ from Lichess's.
    expect(clocked).toBeGreaterThan(50);
  });

  it('addresses each game on Lichess', () => {
    for (const { l, li } of keptBoth()) {
      expect(li.rec.u).toBe(`https://lichess.org/${l.id}`);
      expect(li.det.u).toBe(li.rec.u);
      expect(li.det.site).toBe('lichess');
    }
  });

  it("names the kind of game by Lichess's rule, which puts two of the fixtures' controls in another class", () => {
    const differ = new Map<string, string>();
    for (const { g, c, li } of keptBoth()) {
      expect(li.rec.k).toBe(kindOf(lichessGameSpeed(g)));
      if (li.rec.k !== c.rec.k) differ.set(g.timeControl, `${c.rec.k} to ${li.rec.k}`);
    }
    expect([...differ].sort()).toEqual([
      ['1800', 'rapid to classical'],
      ['300+5', 'blitz to rapid'],
    ]);
  });

  it("names the opening from Lichess's own name, in the family of chess.com's", () => {
    let named = 0;
    for (const { l, c, li } of keptBoth()) {
      if (!l.opening) {
        expect(li.rec.e).toBe('');
        expect(li.det.op).toBe('');
        continue;
      }
      named++;
      expect(li.rec.e).toBe(openingSlug(l.opening.name));
      expect(family(li.rec.e)).toBe(family(c.rec.e));
      expect(li.det.op).toBe(`${l.opening.eco} ${l.opening.name}`);
    }
    expect(named).toBeGreaterThan(2900);
  });

  it('keeps the accuracies Lichess gives, which are whole numbers', () => {
    let scored = 0;
    for (const { c, li } of keptBoth()) {
      if (!c.det.ac) expect(li.det.ac).toBeUndefined();
      else {
        expect(li.det.ac).toEqual(c.det.ac.map(Math.round));
        scored++;
      }
    }
    expect(scored).toBeGreaterThan(300);
  });

  it('reads a game the same with one clock reading more than it has plies', () => {
    const more = pairs(3000, (g) => g.timeClass !== 'daily', { finalClock: true });
    let longer = 0;
    for (const { g, l } of more) {
      if (l.clocks!.length > g.plies) longer++;
      expect(fromLichess(l, me), `game ${g.index}`).toEqual(read()[g.index].li);
    }
    expect(longer).toBeGreaterThan(1000);
  });
});

describe('the endings the 3,000-game fixture has too few of, from the 20,000-game one', () => {
  const RARE = ['repetition', 'stalemate', 'insufficient', '50move', 'timevsinsufficient'];

  it('are each read from Lichess as chess.com names them, with every other field alike', () => {
    const { me } = fixture(20000);
    const rare = pairs(20000, (g) => RARE.includes(g.termination));
    expect([...new Set(rare.map(({ g }) => g.termination))].sort()).toEqual([...RARE].sort());
    for (const p of rare) {
      expectSameGame(p, me);
      expect(kept(fromLichess(p.l, me)).rec.m).toBe(p.g.termination);
    }
  });

  it('with the endings of the 3,000-game fixture, are all ten', () => {
    const met = new Set([
      ...fixture(3000).games,
      ...pairs(20000, (g) => RARE.includes(g.termination)).map((p) => p.g),
    ]);
    expect(new Set([...met].map((g) => g.termination)).size).toBe(10);
  });
});

describe('the 300-game fixture from Lichess, looked at half way through the career', () => {
  it('leaves out every game that has not ended, from the export and from its PGN, and reads the rest as before', () => {
    const { me, games, li } = fixture(300);
    // The games after this one have not ended yet, and some have not started.
    const now = games[150].end * 1000;
    let playing = 0;
    for (const g of games) {
      const l = wire(renderLichessGame(g, { ...li, now }));
      const file = only(renderLichessPgn(g, { ...li, now }));
      if (l.status === 'started') {
        playing++;
        expect(fromLichess(l, me), `game ${g.index}`).toBe('unfinished');
        expect(fromPgn(file, me), `game ${g.index}`).toBe('unfinished');
      } else {
        expect(fromLichess(l, me), `game ${g.index}`).toEqual(
          fromLichess(wire(renderLichessGame(g, li)), me),
        );
        expect(fromPgn(file, me), `game ${g.index}`).toEqual(fromPgn(only(renderLichessPgn(g, li)), me));
      }
    }
    expect(playing).toBeGreaterThan(100);
  });
});

describe('a Lichess game written by hand', () => {
  const MOVES = 'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6';
  const START = Date.UTC(2024, 2, 5, 18, 30, 7, 456);
  const END = Date.UTC(2024, 2, 5, 18, 36, 40, 999);
  const HERO: LichessGamePlayer = { user: { name: 'Hero', id: 'hero' }, rating: 1500, ratingDiff: 8 };
  const VILLAIN: LichessGamePlayer = {
    user: { name: 'Villain', id: 'villain' },
    rating: 1490,
    ratingDiff: -8,
  };
  /** Hero, with White, beats Villain by resignation. */
  const game = (over: Partial<LichessGame> = {}): LichessGame => ({
    id: 'AbCdEfGh',
    rated: true,
    variant: 'standard',
    speed: 'blitz',
    perf: 'blitz',
    createdAt: START,
    lastMoveAt: END,
    status: 'resign',
    players: { white: HERO, black: VILLAIN },
    winner: 'white',
    opening: { eco: 'C50', name: 'Italian Game: Giuoco Piano', ply: 6 },
    moves: MOVES,
    clocks: [18000, 17990, 17550, 17420, 17110, 16980, 16620, 16500],
    clock: { initial: 180, increment: 2, totalTime: 260 },
    ...over,
  });
  const read = (over: Partial<LichessGame> = {}, me = 'hero'): Kept | Skip =>
    fromLichess(wire(game(over)), me);
  const rec = (over: Partial<LichessGame> = {}, me = 'hero'): GameRecord => kept(read(over, me)).rec;
  const det = (over: Partial<LichessGame> = {}, me = 'hero'): GameDetail => kept(read(over, me)).det;

  it('becomes a record as chess.com would write the same game, and the rest', () => {
    expect(kept(read())).toEqual({
      rec: {
        u: 'https://lichess.org/AbCdEfGh',
        t: Math.floor(END / 1000),
        s: Math.floor(START / 1000),
        c: 'w',
        r: 1,
        m: 'resigned',
        k: 'blitz',
        tc: '180+2',
        ra: true,
        me: 1508,
        op: 1482,
        e: 'Italian-Game-Giuoco-Piano',
        p: MOVES,
        n: 8,
        // No move 10. Then my last clock, after my fourth move, and theirs.
        ck: [-1, -1, -1, -1, -1, -1, 166.2, 165],
      },
      det: {
        u: 'https://lichess.org/AbCdEfGh',
        site: 'lichess',
        o: 'Villain',
        mv: played(MOVES).tcn,
        cl: [1800, 1799, 1755, 1742, 1711, 1698, 1662, 1650],
        f: played(MOVES).fen,
        rs: ['win', 'resigned'],
        op: 'C50 Italian Game: Giuoco Piano',
      },
    });
  });

  it('is read from the other side of the board for Black', () => {
    const k = kept(read({}, 'villain'));
    expect(pick(k.rec, ['c', 'r', 'm', 'me', 'op', 'ck'])).toEqual({
      c: 'b',
      r: 0,
      m: 'resigned',
      me: 1482,
      op: 1508,
      ck: [-1, -1, -1, -1, -1, -1, 165, 166.2],
    });
    expect(k.det.o).toBe('Hero');
    expect(k.det.rs).toEqual(['win', 'resigned']);
  });

  it("leaves out a game that is not the player's, and one against Lichess's computer", () => {
    expect(read({}, 'someone-else')).toBe('other');
    expect(read({ players: { white: HERO, black: { aiLevel: 5 } } })).toBe('other');
    expect(read({ players: { white: { aiLevel: 8 }, black: HERO } })).toBe('other');
    // The player's id is matched whatever its case.
    expect(
      rec({ players: { white: { ...HERO, user: { name: 'Hero', id: 'Hero' } }, black: VILLAIN } }).c,
    ).toBe('w');
  });

  it('names an opponent who has no account by the name the game gives', () => {
    expect(det({ players: { white: HERO, black: { name: 'Anonymous' } } }).o).toBe('Anonymous');
  });

  it.each(['created', 'started', 'aborted', 'noStart'] as const)(
    'leaves out a game that is %s as unfinished',
    (status) => {
      expect(read({ status, winner: undefined })).toBe('unfinished');
    },
  );

  it.each([
    'chess960',
    'crazyhouse',
    'antichess',
    'atomic',
    'horde',
    'kingOfTheHill',
    'racingKings',
    'threeCheck',
    'somethingNew',
  ] as const)('leaves out a game of %s as a variant', (variant) => {
    expect(read({ variant: variant as LichessGame['variant'] })).toBe('variant');
  });

  it('leaves out a game a variant ended, and keeps standard chess, a game from a position, and a game that names no variant', () => {
    expect(read({ status: 'variantEnd' })).toBe('variant');
    expect(rec({ variant: 'fromPosition' }).n).toBe(8);
    expect(rec({ variant: undefined }).n).toBe(8);
  });

  it.each([
    ['mate', 'white', 1, ['win', 'checkmated']],
    ['mate', 'black', 0, ['checkmated', 'win']],
    ['resign', 'black', 0, ['resigned', 'win']],
    ['outoftime', 'white', 1, ['win', 'timeout']],
    ['outoftime', 'black', 0, ['timeout', 'win']],
    // On Lichess "timeout" is a player who left, which chess.com calls abandoned.
    ['timeout', 'white', 1, ['win', 'abandoned']],
    ['cheat', 'black', 0, ['lose', 'win']],
    ['unknownFinish', 'white', 1, ['win', 'lose']],
    ['stalemate', undefined, 0.5, ['stalemate', 'stalemate']],
    // A flag fall against a side with nothing left to mate with.
    ['outoftime', undefined, 0.5, ['timevsinsufficient', 'timevsinsufficient']],
    ['insufficientMaterialClaim', undefined, 0.5, ['insufficient', 'insufficient']],
    ['draw', undefined, 0.5, ['agreed', 'agreed']],
  ] as const)('reads %s with %s winning as chess.com would', (status, winner, r, rs) => {
    const k = kept(read({ status, winner }));
    expect(k.det.rs).toEqual(rs);
    expect(k.rec.r).toBe(r);
    // The loser's code, or the one both sides of a draw share.
    expect(k.rec.m).toBe(r === 1 ? rs[1] : rs[0]);
  });

  it('names a draw by how the replayed game ended', () => {
    const drawn = { status: 'draw', winner: undefined, clocks: undefined } as const;
    expect(rec({ ...drawn, moves: 'Nf3 Nf6 Ng1 Ng8 Nf3 Nf6 Ng1 Ng8' }).m).toBe('repetition');
    const fifty = '8/8/8/4k3/8/8/4K3/4R3 w - - 99 60';
    expect(rec({ ...drawn, variant: 'fromPosition', initialFen: fifty, moves: 'Rd1' }).m).toBe('50move');
    const bare = '8/8/8/8/8/4k3/6r1/7K w - - 0 1';
    expect(rec({ ...drawn, variant: 'fromPosition', initialFen: bare, moves: 'Kxg2' }).m).toBe(
      'insufficient',
    );
    expect(rec({ ...drawn, moves: MOVES }).m).toBe('agreed');
  });

  it('puts the last clock of the side that lost on time at zero, as parse.ts does', () => {
    expect(rec({ status: 'outoftime', winner: 'black' }).ck.slice(6)).toEqual([0, 165]);
    expect(rec({ status: 'outoftime', winner: 'white' }).ck.slice(6)).toEqual([166.2, 0]);
    // A player who left did not lose on time.
    expect(rec({ status: 'timeout', winner: 'white' }).ck.slice(6)).toEqual([166.2, 165]);
  });

  it('plays a game set up from a position, and keeps that position', () => {
    const fen = '8/8/8/4k3/8/8/4K3/4R3 w - - 99 60';
    const d = det({
      variant: 'fromPosition',
      initialFen: fen,
      moves: 'Rd1',
      status: 'draw',
      winner: undefined,
    });
    expect(d.sf).toBe(fen);
    expect(d.mv).toBe(played('Rd1', fen).tcn);
    expect(d.f).toBe(played('Rd1', fen).fen);
    expect(det({ variant: 'fromPosition', initialFen: START_FEN }).sf).toBeUndefined();
  });

  it("counts the first ply as White's, as parse.ts does, also from a position with Black to move", () => {
    // A defect kept on purpose: parse.ts reads every clock this way, and the sources agree with it.
    const fen = '8/8/8/4k3/8/8/4K3/4R3 b - - 0 1';
    const k = kept(
      read(
        {
          variant: 'fromPosition',
          initialFen: fen,
          moves: 'Kd5 Kd3',
          clocks: [1000, 2000],
          status: 'resign',
        },
        'villain',
      ),
    );
    expect(k.det.mv).toBe(played('Kd5 Kd3', fen).tcn);
    expect(k.det.cl).toEqual([100, 200]);
    // Black's own clock, after Kd5, is 10 seconds. The record takes 20, which is White's.
    expect(k.rec.ck.slice(6)).toEqual([20, 10]);
  });

  it('keeps a game whose moves do not play through, with the moves as Lichess wrote them', () => {
    const k = kept(
      read({ moves: 'e4 e5 Ke3 Nc6 Bc4', status: 'draw', winner: undefined, clocks: undefined }),
    );
    expect(pick(k.rec, ['p', 'n', 'm', 'r'])).toEqual({ p: 'e4 e5 Ke3 Nc6 Bc4', n: 5, m: 'agreed', r: 0.5 });
    expect(pick(k.det, ['mv', 'f', 'rs'])).toEqual({ mv: '', f: '', rs: ['agreed', 'agreed'] });
    expect(det({ moves: 'e4 e5 Ke3', lastFen: 'the position' }).f).toBe('the position');
  });

  it('writes its first plies as the replay writes them, and keeps the clocks of the plies it has', () => {
    expect(rec({ moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 0-0 Nf6 c3' }).p).toBe(MOVES);
    expect(rec({ moves: 'e4 e5 Nf3 Nc6 Bc4 Bc5 0-0 Nf6 c3' }).n).toBe(9);
  });

  it('reads a game whose moves were left out of the export: nothing is replayed and nothing is made up', () => {
    const k = kept(read({ moves: undefined }));
    expect(pick(k.rec, ['p', 'n'])).toEqual({ p: '', n: 0 });
    expect(pick(k.det, ['mv', 'f', 'cl'])).toEqual({ mv: '', f: '', cl: [] });
    expect(det({ moves: undefined, lastFen: 'the position' }).f).toBe('the position');
  });

  it('writes a correspondence game as chess.com writes a daily one, with no clock', () => {
    const k = kept(
      read({
        speed: 'correspondence',
        perf: 'correspondence',
        daysPerTurn: 3,
        clock: undefined,
        clocks: undefined,
      }),
    );
    expect(pick(k.rec, ['k', 'tc', 'ck'])).toEqual({
      k: 'daily',
      tc: '1/259200',
      ck: [-1, -1, -1, -1, -1, -1, -1, -1],
    });
    expect(k.det.cl).toEqual([]);
  });

  it('writes a time control as chess.com does, without an increment of nothing', () => {
    expect(rec({ clock: { initial: 300, increment: 0, totalTime: 300 } }).tc).toBe('300');
    expect(rec({ speed: 'ultraBullet', clock: { initial: 15, increment: 0, totalTime: 15 } })).toMatchObject({
      k: 'ultrabullet',
      tc: '15',
    });
    expect(rec({ clock: { initial: 0, increment: 1, totalTime: 40 } }).tc).toBe('0+1');
    expect(rec({ clock: undefined }).tc).toBe('');
  });

  it("takes the kind of game from the clock, by Lichess's rule, when the game does not say", () => {
    const kind = (clock?: [number, number], daysPerTurn?: number): string =>
      rec({
        speed: undefined,
        clock: clock && { initial: clock[0], increment: clock[1], totalTime: clock[0] + 40 * clock[1] },
        daysPerTurn,
      }).k;
    expect(kind([15, 0])).toBe('ultrabullet');
    expect(kind([60, 2])).toBe('bullet');
    expect(kind([300, 3])).toBe('blitz');
    expect(kind([300, 5])).toBe('rapid');
    expect(kind([1800, 0])).toBe('classical');
    expect(kind(undefined, 1)).toBe('daily');
    expect(kind()).toBe('');
  });

  it('gives the rating after the game, from the rating before it and the change', () => {
    expect(pick(rec(), ['me', 'op'])).toEqual({ me: 1508, op: 1482 });
    // A casual game changes no rating, and Lichess gives no change for it.
    const casual = {
      white: { ...HERO, ratingDiff: undefined },
      black: { ...VILLAIN, ratingDiff: undefined },
    };
    expect(pick(rec({ rated: false, players: casual }), ['ra', 'me', 'op'])).toEqual({
      ra: false,
      me: 1500,
      op: 1490,
    });
    const missing = { white: { user: HERO.user }, black: { ...VILLAIN, ratingDiff: '-8' } };
    expect(pick(rec({ players: missing as unknown as LichessGame['players'] }), ['me', 'op'])).toEqual({
      me: 0,
      op: 1490,
    });
  });

  it('takes a rating of up to four digits and a change of up to four, as from a file, and nothing else as a rating', () => {
    const hero = (rating: unknown, ratingDiff?: unknown): LichessGame['players'] =>
      ({ white: { ...HERO, rating, ratingDiff }, black: VILLAIN }) as unknown as LichessGame['players'];
    expect(rec({ players: hero(9999, 0) }).me).toBe(9999);
    expect(rec({ players: hero(0, 0) }).me).toBe(0);
    for (const rating of [10000, 99999999, -1500, 1500.5])
      expect(rec({ players: hero(rating, 8) }).me).toBe(0);
    for (const ratingDiff of [10000, -10000, 8.5])
      expect(rec({ players: hero(1500, ratingDiff) }).me).toBe(1500);
    expect(rec({ players: hero(1500, -9999) }).me).toBe(1500 - 9999);
  });

  it('keeps no clock reading past the last ply, and marks a reading that is not a number as missing', () => {
    expect(det({ clocks: [18000, 17990, 17550, 17420, 17110, 16980, 16620, 16500, 15000] }).cl).toHaveLength(
      8,
    );
    expect(det({ clocks: [18000, 'x', 17550, -5, null] as unknown as number[] }).cl).toEqual([
      1800, -1, 1755, -1, -1, -1, -1, -1,
    ]);
    expect(det({ clocks: [] }).cl).toEqual([]);
    expect(rec({ clocks: undefined }).ck).toEqual([-1, -1, -1, -1, -1, -1, -1, -1]);
  });

  it("keeps the accuracies when both sides have them, the player's first", () => {
    const analysed = (white?: number, black?: number): LichessGame['players'] => ({
      white: { ...HERO, analysis: { inaccuracy: 1, mistake: 0, blunder: 0, acpl: 20, accuracy: white } },
      black: { ...VILLAIN, analysis: { inaccuracy: 3, mistake: 1, blunder: 1, acpl: 60, accuracy: black } },
    });
    expect(det({ players: analysed(91, 82) }).ac).toEqual([91, 82]);
    expect(det({ players: analysed(91, 82) }, 'villain').ac).toEqual([82, 91]);
    expect(det({ players: analysed(91) }).ac).toBeUndefined();
    expect(det().ac).toBeUndefined();
  });

  it('names the opening by its code and its name, or by whichever of the two there is', () => {
    expect(det({ opening: { eco: 'B90', name: 'Sicilian Defense: Najdorf Variation', ply: 10 } }).op).toBe(
      'B90 Sicilian Defense: Najdorf Variation',
    );
    expect(rec({ opening: { eco: 'B90', name: 'Sicilian Defense: Najdorf Variation', ply: 10 } }).e).toBe(
      'Sicilian-Defense-Najdorf-Variation',
    );
    expect(det({ opening: { name: 'Sicilian Defense' } as LichessGame['opening'] }).op).toBe(
      'Sicilian Defense',
    );
    expect(det({ opening: { eco: 'B90' } as LichessGame['opening'] }).op).toBe('B90');
    expect(pick(kept(read({ opening: undefined })).rec, ['e'])).toEqual({ e: '' });
    expect(det({ opening: undefined }).op).toBe('');
  });

  it("takes the final position Lichess gives, and the replay's when it gives none", () => {
    expect(det({ lastFen: 'the position' }).f).toBe('the position');
    expect(det({ lastFen: undefined }).f).toBe(played(MOVES).fen);
  });

  it.each([
    ['no id', { id: undefined }],
    ['an id that is a number', { id: 12345678 }],
    ['an id that is not letters and digits', { id: 'ab/../cd' }],
    ['an empty id', { id: '' }],
    ['no start', { createdAt: undefined }],
    ['a start that is text', { createdAt: '1709663407456' }],
    ['no last move', { lastMoveAt: null }],
    ['no status', { status: undefined }],
    ['a status that is a number', { status: 3 }],
    ['no players', { players: undefined }],
    ['no White', { players: { black: HERO } }],
    ['players that are a list', { players: [HERO, VILLAIN] }],
  ])('says a game with %s is unreadable', (_, over) => {
    expect(read(over as unknown as Partial<LichessGame>)).toBe('unreadable');
  });
});

// ---------- a PGN file ----------

describe('the fixtures as PGN files', () => {
  it("read as chess.com's archive does, less what a PGN does not say: whether the game was rated, and the accuracies", () => {
    const { me } = fixture(3000);
    let unrated = 0;
    for (const a of archive(3000)) {
      const games = readPgn(a.pgn!);
      expect(games).toHaveLength(1);
      if (!a.rated) unrated++;
      expect(fromPgn(games[0], me), a.url).toEqual(
        fromChessCom({ ...a, rated: true, accuracies: undefined }, me),
      );
    }
    expect(unrated).toBeGreaterThan(20);
  });

  it('read as one file, give each game the key chess.com gives it', () => {
    const { me } = fixture(300);
    const games = archive(300);
    const read = readPgn(games.map((a) => a.pgn).join('\n')).map((p) => fromPgn(p, me));
    expect(read.map((k) => (typeof k === 'string' ? k : k.rec.u))).toEqual(
      games.map((a) => (a.rules === 'chess' ? a.url : 'variant')),
    );
  });

  it("read as Lichess's export does, less what a PGN does not say: when the game ended, the days for a move, a clock's tenths, a player who left, and the accuracies", () => {
    const { me, li } = fixture(3000);
    const whole = (centis: number): number => Math.round(centis / 100) * 100;
    let left = 0;
    for (const { g, l } of pairs(3000)) {
      const games = readPgn(renderLichessPgn(g, li));
      expect(games).toHaveLength(1);
      if (l.status === 'timeout') left++;
      const less: LichessGame = {
        ...l,
        lastMoveAt: l.createdAt,
        // "Time forfeit" is both a flag fall and a player who left.
        status: l.status === 'timeout' ? 'outoftime' : l.status,
        clocks: l.clocks?.map(whole),
        daysPerTurn: undefined,
        players: {
          white: { ...l.players.white, analysis: undefined },
          black: { ...l.players.black, analysis: undefined },
        },
      };
      expect(fromPgn(games[0], me), `game ${g.index}`).toEqual(fromLichess(wire(less), me));
    }
    expect(left).toBeGreaterThan(20);
  });
});

describe('what a kept game holds in memory', () => {
  it('is its moves and its final position as strings of their own, from any source, and not chains of the pieces they were made from', () => {
    // A thousand games of the 3,000-game fixture, about 80 plies each: 160 letters of move code
    // and a position of about 60, which take about 250 bytes a game as strings of their own (less
    // where the archive gives the position). Built a move at a time, the move code would take
    // about 4 KB a game, and a position built a piece at a time about 300 bytes more.
    const { me } = fixture(3000);
    const some = pairs(3000).slice(0, 1000);
    const files = some.map(({ a }) => readPgn(a.pgn!)[0]);
    const sources: [string, () => (Kept | Skip)[]][] = [
      ['chess.com', () => some.map(({ a }) => fromChessCom(a, me))],
      ['Lichess', () => some.map(({ l }) => fromLichess(l, me))],
      ['a PGN file', () => files.map((g) => fromPgn(g, me))],
    ];
    for (const [from, read] of sources) {
      const held = heldBy(() => read().flatMap((k) => (typeof k === 'string' ? [] : [k.det.mv, k.det.f])));
      expect(held, from).toBeLessThan(1000 * 400);
    }
  });
});

/** The one game of a text. */
function only(text: string): PgnGame {
  const games = readPgn(text);
  expect(games).toHaveLength(1);
  return games[0];
}

describe('a PGN file written by hand', () => {
  const PLAIN = '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5';
  const SCHOLAR = '1. e4 e5 2. Bc4 Nc6 3. Qh5 Nf6 4. Qxf7#';
  const REPEAT = '1. Nf3 Nf6 2. Ng1 Ng8 3. Nf3 Nf6 4. Ng1 Ng8';
  const LOYD =
    '1. e3 a5 2. Qh5 Ra6 3. Qxa5 h5 4. h4 Rah6 5. Qxc7 f6 6. Qxd7+ Kf7 7. Qxb7 Qd3 8. Qxb8 Qh7 9. Qxc8 Kg6 10. Qe6';
  /** Moves that are written as moves and cannot be played: the king does not go two squares. */
  const ILLEGAL = '1. e4 e5 2. Ke3';
  const FIFTY = { SetUp: '1', FEN: '8/8/8/4k3/8/8/4K3/4R3 w - - 99 60' };
  const BARE = { SetUp: '1', FEN: '8/8/8/8/8/4k3/6r1/7K w - - 0 1' };
  /** A file from a program that is neither site's. */
  const FILE: Record<string, string> = {
    Event: 'Club match',
    Site: 'Somewhere',
    Date: '2024.03.05',
    White: 'Hero',
    Black: 'Villain',
    Result: '1-0',
  };
  /** A game of a file: its tags, with any of FILE's left out that is given as null, and its moves. */
  const text = (over: Record<string, string | null> = {}, movetext = PLAIN): string => {
    const tags = { ...FILE, ...over };
    const result = tags.Result ?? '';
    return (
      Object.entries(tags)
        .filter((e): e is [string, string] => e[1] !== null)
        .map(([k, v]) => `[${k} "${v}"]`)
        .join('\n') + `\n\n${movetext} ${result}\n`
    );
  };
  const read = (over: Record<string, string | null> = {}, movetext = PLAIN, me = 'hero'): Kept | Skip =>
    fromPgn(only(text(over, movetext)), me);
  const rec = (over: Record<string, string | null> = {}, movetext = PLAIN, me = 'hero'): GameRecord =>
    kept(read(over, movetext, me)).rec;
  const det = (over: Record<string, string | null> = {}, movetext = PLAIN, me = 'hero'): GameDetail =>
    kept(read(over, movetext, me)).det;

  it("becomes a record from a chess.com file's tags and moves, and the rest", () => {
    const tags = {
      Event: 'Live Chess',
      Site: 'Chess.com',
      Date: '2024.03.05',
      Result: '0-1',
      ECO: 'C50',
      ECOUrl: 'https://www.chess.com/openings/Italian-Game',
      UTCDate: '2024.03.05',
      UTCTime: '18:30:07',
      WhiteElo: '1510',
      BlackElo: '1490',
      TimeControl: '180+2',
      Termination: 'Villain won on time',
      EndDate: '2024.03.05',
      EndTime: '18:36:40',
      Link: 'https://www.chess.com/game/live/123',
    };
    const moves = '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:55.3]} 2... Nc6';
    expect(kept(read(tags, moves))).toEqual({
      rec: {
        u: 'https://www.chess.com/game/live/123',
        t: Date.UTC(2024, 2, 5, 18, 36, 40) / 1000,
        s: Date.UTC(2024, 2, 5, 18, 30, 7) / 1000,
        c: 'w',
        r: 0,
        m: 'timeout',
        k: 'blitz',
        tc: '180+2',
        ra: true,
        me: 1510,
        op: 1490,
        e: 'Italian-Game',
        p: 'e4 e5 Nf3 Nc6',
        n: 4,
        ck: [-1, -1, -1, -1, -1, -1, 0, 178],
      },
      det: {
        u: 'https://www.chess.com/game/live/123',
        site: 'chess.com',
        o: 'Villain',
        mv: played('e4 e5 Nf3 Nc6').tcn,
        cl: [1799, 1780, 1753, -1],
        f: played('e4 e5 Nf3 Nc6').fen,
        rs: ['timeout', 'win'],
        op: 'https://www.chess.com/openings/Italian-Game',
      },
    });
  });

  it("becomes a record from a Lichess file's tags and moves, and the rest", () => {
    const tags = {
      Event: 'Casual Rapid game',
      Site: 'https://lichess.org/AbCdEfGh',
      Date: '2024.03.05',
      White: 'Villain',
      Black: 'Hero',
      Result: '1/2-1/2',
      UTCDate: '2024.03.05',
      UTCTime: '18:30:07',
      WhiteElo: '1490',
      BlackElo: '1500',
      Variant: 'Standard',
      TimeControl: '600+0',
      ECO: 'C50',
      Opening: 'Italian Game: Giuoco Piano',
      Termination: 'Normal',
    };
    const moves = '1. e4 { [%clk 0:10:00] } 1... e5 { [%clk 0:09:58] } 2. Nf3 { [%clk 0:09:55] }';
    expect(kept(read(tags, moves))).toEqual({
      rec: {
        u: 'https://lichess.org/AbCdEfGh',
        t: Date.UTC(2024, 2, 5, 18, 30, 7) / 1000,
        s: Date.UTC(2024, 2, 5, 18, 30, 7) / 1000,
        c: 'b',
        r: 0.5,
        m: 'agreed',
        k: 'rapid',
        tc: '600',
        ra: false,
        me: 1500,
        op: 1490,
        e: 'Italian-Game-Giuoco-Piano',
        p: 'e4 e5 Nf3',
        n: 3,
        ck: [-1, -1, -1, -1, -1, -1, 598, 595],
      },
      det: {
        u: 'https://lichess.org/AbCdEfGh',
        site: 'lichess',
        o: 'Villain',
        mv: played('e4 e5 Nf3').tcn,
        cl: [6000, 5980, 5950],
        f: played('e4 e5 Nf3').fen,
        rs: ['agreed', 'agreed'],
        op: 'C50 Italian Game: Giuoco Piano',
      },
    });
  });

  it("is known by its own address: chess.com's Link, or the Lichess game its Site names", () => {
    expect(rec({ Link: 'https://www.chess.com/game/daily/456' }).u).toBe(
      'https://www.chess.com/game/daily/456',
    );
    for (const site of [
      'https://lichess.org/AbCdEfGh',
      'https://lichess.org/AbCdEfGh1234',
      'https://lichess.org/AbCdEfGh/black',
      'http://lichess.org/AbCdEfGh',
    ])
      expect(rec({ Site: site }).u, site).toBe('https://lichess.org/AbCdEfGh');
    // Neither a study nor a tournament is a game.
    expect(rec({ Site: 'https://lichess.org/study/AbCdEfGh' }).u).toMatch(/^pgn:/);
    expect(rec({ Site: 'https://lichess.org/tournament/AbCdEfGh' }).u).toMatch(/^pgn:/);
    expect(rec({ Link: 'not an address' }).u).toMatch(/^pgn:/);
  });

  it('is known by a key made from its tags and moves when it has no address: the same for the same game, and another for another', () => {
    const key = rec().u;
    expect(key).toMatch(/^pgn:[0-9a-f]{16}$/);
    expect(rec().u).toBe(key);
    expect(fromPgn(readPgn(text())[0], 'hero')).toEqual(fromPgn(readPgn(text())[0], 'hero'));
    // The order of the tags is no part of the game.
    const reordered = only(
      '[White "Hero"]\n[Black "Villain"]\n[Result "1-0"]\n[Site "Somewhere"]\n[Event "Club match"]\n[Date "2024.03.05"]\n\n' +
        `${PLAIN} 1-0\n`,
    );
    expect(kept(fromPgn(reordered, 'hero')).rec.u).toBe(key);
    expect(rec({}, '1. e4 e5 2. Nf3 Nc6 3. Bc4 Nf6').u).not.toBe(key);
    expect(rec({ Date: '2024.03.06' }).u).not.toBe(key);
    expect(rec({ Round: '2' }).u).not.toBe(key);
    expect(rec({ Result: '0-1' }).u).not.toBe(key);
  });

  it('gives every game of a large file a key of its own, and the same keys when it is read again', () => {
    const { me } = fixture(3000);
    // The fixture's games without their addresses, as another program might write them.
    const file = archive(3000)
      .map((a) => a.pgn!.replace(/\[(Link|Site) "[^"]*"\]\n/g, ''))
      .join('\n');
    const keys = (): string[] =>
      readPgn(file).flatMap((p) => {
        const k = fromPgn(p, me);
        return typeof k === 'string' ? [] : [k.rec.u];
      });
    const first = keys();
    expect(first).toHaveLength(3000);
    expect(new Set(first).size).toBe(3000);
    expect(keys()).toEqual(first);
  });

  it("leaves out a game that is not the player's, and matches the player's name whatever its case", () => {
    expect(read({}, PLAIN, 'someone-else')).toBe('other');
    expect(rec({ White: 'HERO' }).c).toBe('w');
    expect(rec({ Black: 'hero', White: 'Villain' }).c).toBe('b');
    expect(read({ White: null, Black: null })).toBe('other');
  });

  it('leaves out a game that has not finished', () => {
    expect(read({ Result: '*' })).toBe('unfinished');
    // No result anywhere is no result.
    expect(
      fromPgn(only('[White "Hero"]\n[Black "Villain"]\n[Date "2024.03.05"]\n\n1. e4 e5\n'), 'hero'),
    ).toBe('unfinished');
  });

  it.each([
    ['Chess960', 'variant'],
    ['Crazyhouse', 'variant'],
    ['King of the Hill', 'variant'],
    ['Three-check', 'variant'],
    ['Standard', 'kept'],
    ['standard', 'kept'],
    ['From Position', 'kept'],
    ['FROM POSITION', 'kept'],
    ['', 'kept'],
  ])('reads a game whose Variant is "%s" as %s', (Variant, as) => {
    const k = read({ Variant });
    expect(typeof k === 'string' ? k : 'kept').toBe(as);
  });

  it('says a game is unreadable when the reader found something in it that is not a move', () => {
    expect(only(text({}, '1. e4 e5 2. Zz9')).bad).toBe('Zz9');
    expect(read({}, '1. e4 e5 2. Zz9')).toBe('unreadable');
  });

  it.each([
    ['no date at all', { Date: null }],
    ['a date of question marks', { Date: '????.??.??' }],
    ['a year alone', { Date: '2024.??.??' }],
    ['no day', { Date: '2024.03.??' }],
    ['a month that is not one', { Date: '2024.13.05' }],
    ['a date in another shape', { Date: '05/03/2024' }],
  ])('leaves out a game with %s as undated', (_, over) => {
    expect(read(over)).toBe('undated');
  });

  it('starts at UTCDate and UTCTime, else at Date and Time read as UTC, and ends at EndDate and EndTime', () => {
    const at = (...t: number[]): number =>
      Date.UTC(t[0], t[1] - 1, t[2], t[3] ?? 0, t[4] ?? 0, t[5] ?? 0) / 1000;
    expect(pick(rec(), ['s', 't'])).toEqual({ s: at(2024, 3, 5), t: at(2024, 3, 5) });
    expect(rec({ Time: '10:11:12' }).s).toBe(at(2024, 3, 5, 10, 11, 12));
    expect(rec({ UTCDate: '2024.03.04', UTCTime: '23:59:58', Time: '10:11:12' }).s).toBe(
      at(2024, 3, 4, 23, 59, 58),
    );
    expect(rec({ UTCDate: '2024.??.??', UTCTime: '23:59:58' }).s).toBe(at(2024, 3, 5, 23, 59, 58));
    expect(rec({ Date: null, UTCDate: '2024.03.04' }).s).toBe(at(2024, 3, 4));
    expect(rec({ Time: '25:00:00' }).s).toBe(at(2024, 3, 5));
    expect(rec({ EndDate: '2024.03.06', EndTime: '01:02:03' }).t).toBe(at(2024, 3, 6, 1, 2, 3));
    // Without the time it ended, the game ends when it starts.
    expect(rec({ EndDate: '2024.03.06' }).t).toBe(at(2024, 3, 5));
  });

  it('plays a game set up from a position, and keeps that position', () => {
    const k = kept(read({ ...FIFTY, Result: '1/2-1/2' }, '60. Rd1'));
    expect(k.det.sf).toBe(FIFTY.FEN);
    expect(k.det.mv).toBe(played('Rd1', FIFTY.FEN).tcn);
    expect(k.det.f).toBe(played('Rd1', FIFTY.FEN).fen);
    expect(k.rec.m).toBe('50move');
    // A position given without SetUp is still the one the moves are played from.
    expect(det({ FEN: FIFTY.FEN, Result: '1/2-1/2' }, '60. Rd1').sf).toBe(FIFTY.FEN);
    // SetUp "0" says the game starts as usual, whatever FEN says.
    expect(det({ SetUp: '0', FEN: FIFTY.FEN }).mv).toBe(played('e4 e5 Nf3 Nc6 Bc4 Bc5').tcn);
    expect(det({ SetUp: '1', FEN: START_FEN }).sf).toBeUndefined();
  });

  it('reads both ways of writing a rating: after the game, and before it with the change', () => {
    expect(pick(rec({ WhiteElo: '1510', BlackElo: '1490' }), ['me', 'op'])).toEqual({ me: 1510, op: 1490 });
    const lichess = { WhiteElo: '1500', BlackElo: '1490', WhiteRatingDiff: '+8', BlackRatingDiff: '-8' };
    expect(pick(rec(lichess), ['me', 'op'])).toEqual({ me: 1508, op: 1482 });
    expect(pick(rec(lichess, PLAIN, 'villain'), ['me', 'op'])).toEqual({ me: 1482, op: 1508 });
    expect(pick(rec({ WhiteElo: '?', BlackElo: '1490', WhiteRatingDiff: '+8' }), ['me', 'op'])).toEqual({
      me: 0,
      op: 1490,
    });
    expect(pick(rec(), ['me', 'op'])).toEqual({ me: 0, op: 0 });
  });

  it('reads a rating of up to four digits and a change of up to four, and nothing longer as a rating', () => {
    // A file can give a player any number. The rating chart draws what it is given, so a rating of
    // 99999999999 must not reach it.
    expect(pick(rec({ WhiteElo: '99999999999', BlackElo: '1490' }), ['me', 'op'])).toEqual({
      me: 0,
      op: 1490,
    });
    expect(rec({ WhiteElo: '10000' }).me).toBe(0);
    expect(rec({ WhiteElo: '9999' }).me).toBe(9999);
    expect(rec({ WhiteElo: '1500', WhiteRatingDiff: '+10000' }).me).toBe(1500);
    expect(rec({ WhiteElo: '1500', WhiteRatingDiff: '-9999' }).me).toBe(1500 - 9999);
  });

  it('dates the end of a game as its record does, whoever played it, and gives no date to a game that has none', () => {
    const dated: Record<string, string>[] = [
      {},
      { UTCDate: '2024.03.05', UTCTime: '23:58:00', EndDate: '2024.03.06', EndTime: '00:05:00' },
      { Date: '2024.03.05', Time: '10:00:00' },
    ];
    for (const over of dated) {
      // The same for the player's game and for a game the file holds that is someone else's.
      expect(read(over, PLAIN, 'somebody else')).toBe('other');
      expect(pgnEnd(only(text(over)))).toBe(rec(over).t);
    }
    expect(rec(dated[1]).t).toBe(Date.UTC(2024, 2, 6, 0, 5) / 1000);
    expect(pgnEnd(only(text({ Date: null })))).toBeNull();
    expect(pgnEnd(only(text({ Date: '2024.??.??' })))).toBeNull();
    for (const x of ODD) expect(pgnEnd(x as PgnGame)).toBeNull();
    // Nor to a game whose date throws when it is read, which its record cannot read either.
    const game = only(text());
    const throws = Object.defineProperty({ ...game.tags }, 'Date', {
      enumerable: true,
      get() {
        throw new Error('A tag that throws.');
      },
    });
    expect(fromPgn({ ...game, tags: throws }, 'hero')).toBe('unreadable');
    expect(pgnEnd({ ...game, tags: throws })).toBeNull();
  });

  it('is not kept when it goes on past 12,000 plies: it cannot be read', () => {
    const knights = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    const plies = (n: number): string =>
      Array.from({ length: n }, (_, i) => `${i % 2 ? '' : `${i / 2 + 1}. `}${knights[i % 4]}`).join(' ');
    expect(rec({ Result: '1/2-1/2' }, plies(MAX_PLIES)).n).toBe(MAX_PLIES);
    expect(read({ Result: '1/2-1/2' }, plies(MAX_PLIES + 1))).toBe('unreadable');
  });

  it.each([
    // chess.com's words.
    ['Hero won by checkmate', '1-0', SCHOLAR, {}, 'checkmated'],
    ['Hero won by resignation', '1-0', PLAIN, {}, 'resigned'],
    ['Hero won on time', '1-0', PLAIN, {}, 'timeout'],
    ['Hero won - game abandoned', '1-0', PLAIN, {}, 'abandoned'],
    ['Game drawn by agreement', '1/2-1/2', PLAIN, {}, 'agreed'],
    ['Game drawn by repetition', '1/2-1/2', REPEAT, {}, 'repetition'],
    ['Game drawn by stalemate', '1/2-1/2', LOYD, {}, 'stalemate'],
    ['Game drawn by insufficient material', '1/2-1/2', '1. Kxg2', BARE, 'insufficient'],
    ['Game drawn by 50-move rule', '1/2-1/2', '60. Rd1', FIFTY, '50move'],
    ['Game drawn by timeout vs insufficient material', '1/2-1/2', PLAIN, {}, 'timevsinsufficient'],
    // Lichess's.
    ['Normal', '1-0', SCHOLAR, {}, 'checkmated'],
    ['Normal', '1-0', PLAIN, {}, 'resigned'],
    ['Normal', '1/2-1/2', PLAIN, {}, 'agreed'],
    ['Normal', '1/2-1/2', REPEAT, {}, 'repetition'],
    ['Normal', '1/2-1/2', LOYD, {}, 'stalemate'],
    ['Time forfeit', '1-0', PLAIN, {}, 'timeout'],
    ['Time forfeit', '1/2-1/2', PLAIN, {}, 'timevsinsufficient'],
    ['Abandoned', '1-0', PLAIN, {}, 'abandoned'],
    ['Rules infraction', '1-0', PLAIN, {}, 'lose'],
    // And none.
    [null, '1-0', PLAIN, {}, 'resigned'],
    [null, '1/2-1/2', PLAIN, {}, 'agreed'],
  ] as const)(
    'reads the ending "%s", %s, as chess.com would',
    (Termination, Result, movetext, tags, code) => {
      const k = kept(read({ Termination, Result, ...tags }, movetext));
      expect(k.rec.m).toBe(code);
      expect(k.det.rs).toEqual(Result === '1-0' ? ['win', code] : [code, code]);
    },
  );

  it('trusts the board over the words, where the board can show how the game ended', () => {
    expect(rec({ Termination: 'Hero won by checkmate' }).m).toBe('resigned');
    expect(rec({ Termination: 'Game drawn by repetition', Result: '1/2-1/2' }).m).toBe('agreed');
    expect(rec({ Termination: 'Game drawn by stalemate', Result: '1/2-1/2' }).m).toBe('agreed');
  });

  it('takes the words alone when the moves cannot be played', () => {
    const m = (Termination: string, Result = '1/2-1/2'): string => rec({ Termination, Result }, ILLEGAL).m;
    expect(m('Hero won by checkmate', '1-0')).toBe('checkmated');
    expect(m('Hero won by resignation', '1-0')).toBe('resigned');
    expect(m('Game drawn by repetition')).toBe('repetition');
    expect(m('Game drawn by stalemate')).toBe('stalemate');
    expect(m('Game drawn by insufficient material')).toBe('insufficient');
    expect(m('Game drawn by 50-move rule')).toBe('50move');
    expect(m('Game drawn by timeout vs insufficient material')).toBe('timevsinsufficient');
    expect(m('Game drawn by agreement')).toBe('agreed');
  });

  it("does not take a winner's name for how the game ended", () => {
    expect(
      rec({ White: 'Timekeeper', Termination: 'Timekeeper won by resignation' }, PLAIN, 'timekeeper').m,
    ).toBe('resigned');
    expect(
      rec({ Black: 'Abandon-Ship', Result: '0-1', Termination: 'Abandon-Ship won by resignation' }).m,
    ).toBe('resigned');
  });

  it("gives the loser the code and the winner 'win', from either side of the board", () => {
    const won = rec({ Termination: 'Hero won on time' });
    expect(pick(won, ['c', 'r', 'm'])).toEqual({ c: 'w', r: 1, m: 'timeout' });
    const lost = kept(read({ Result: '0-1', Termination: 'Villain won on time' }));
    expect(pick(lost.rec, ['c', 'r', 'm'])).toEqual({ c: 'w', r: 0, m: 'timeout' });
    expect(lost.det.rs).toEqual(['timeout', 'win']);
    expect(pick(rec({ Result: '0-1' }, PLAIN, 'villain'), ['c', 'r'])).toEqual({ c: 'b', r: 1 });
  });

  it('puts the last clock of the side that lost on time at zero, as parse.ts does', () => {
    const clocked =
      '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58]} 2. Nf3 {[%clk 0:02:55.3]} 2... Nc6 {[%clk 0:02:50]}';
    const ck = (Result: string, Termination: string): number[] =>
      rec({ Result, Termination }, clocked).ck.slice(6);
    expect(ck('0-1', 'Time forfeit')).toEqual([0, 170]);
    expect(ck('1-0', 'Time forfeit')).toEqual([175.3, 0]);
    expect(ck('1-0', 'Normal')).toEqual([175.3, 170]);
  });

  it('keeps each clock reading in tenths of a second, and makes the eight of the record as parse.ts does', () => {
    const tags = { Event: 'Live Chess', Termination: 'Villain won on time', Result: '0-1' };
    const clocked =
      '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58]} 2. Nf3 2... Nc6 {[%clk 0:02:50]} 3. Bc4 {[%clk 0:00:00.4]} 3... Bc5';
    const k = kept(read(tags, clocked));
    expect(k.det.cl).toEqual([1799, 1780, -1, 1700, 4, -1]);
    const archived = parseGame(
      {
        pgn: text(tags, clocked),
        white: { username: 'Hero', result: 'timeout' },
        black: { username: 'Villain', result: 'win' },
      },
      'hero',
    ) as GameRecord;
    expect(k.rec.ck).toEqual(archived.ck);
    // Hundredths are read, and rounded to tenths as the record keeps them.
    expect(det({}, '1. e4 {[%clk 0:02:59.97]} 1... e5 {[%clk 0:02:59.94]}').cl).toEqual([1800, 1799]);
    expect(det({}, PLAIN).cl).toEqual([]);
  });

  it.each([
    ['Rated UltraBullet game', 'https://lichess.org/AbCdEfGh', '15+0', 'ultrabullet', '15'],
    ['Rated Bullet game', 'https://lichess.org/AbCdEfGh', '60+0', 'bullet', '60'],
    ['Casual Correspondence game', 'https://lichess.org/AbCdEfGh', '-', 'daily', ''],
    // An arena's name says nothing of the speed, so the clock does, by Lichess's rule.
    ['Hourly Rapid Arena', 'https://lichess.org/AbCdEfGh', '300+5', 'rapid', '300+5'],
    ['Hourly Rapid Arena', 'https://lichess.org/AbCdEfGh', '1800+0', 'classical', '1800'],
    // chess.com's rule, for any other site.
    ['Live Chess', 'Chess.com', '300+5', 'blitz', '300+5'],
    ['Live Chess', 'Chess.com', '1800', 'rapid', '1800'],
    ['Live Chess', 'Chess.com', '120+1', 'bullet', '120+1'],
    ["Let's Play!", 'Chess.com', '1/86400', 'daily', '1/86400'],
    ['Club match', 'Somewhere', '600+0', 'rapid', '600'],
    ['Club match', 'Somewhere', '15', 'bullet', '15'],
    // A control of several stages is no online game's.
    ['Club match', 'Somewhere', '40/5400+30:1800+30', '', ''],
    ['Club match', 'Somewhere', '?', '', ''],
    ['Club match', 'Somewhere', null, '', ''],
  ])('reads the event "%s" at %s with the time control %s as %s, %s', (Event, Site, TimeControl, k, tc) => {
    expect(pick(rec({ Event, Site, TimeControl }), ['k', 'tc'])).toEqual({ k, tc });
  });

  it('is rated unless its event says it is casual or unrated', () => {
    expect(rec({ Event: 'Rated Blitz game' }).ra).toBe(true);
    expect(rec({ Event: 'Live Chess' }).ra).toBe(true);
    expect(rec({ Event: null }).ra).toBe(true);
    expect(rec({ Event: 'Casual Blitz game' }).ra).toBe(false);
    expect(rec({ Event: 'Unrated friendly' }).ra).toBe(false);
  });

  it('says where it was played: chess.com, Lichess, or a file that does not say', () => {
    expect(det({ Link: 'https://www.chess.com/game/live/123' }).site).toBe('chess.com');
    expect(det({ Site: 'Chess.com' }).site).toBe('chess.com');
    expect(det({ Site: 'https://lichess.org/AbCdEfGh' }).site).toBe('lichess');
    expect(det().site).toBe('file');
  });

  it("takes the opening from chess.com's address, else from its name, as chess.com's slug", () => {
    const url = 'https://www.chess.com/openings/Sicilian-Defense-Open-Najdorf-Variation';
    const both = { ECO: 'B90', Opening: 'Sicilian Defense: Najdorf Variation' };
    expect(pick(kept(read({ ...both, ECOUrl: url })).rec, ['e'])).toEqual({
      e: 'Sicilian-Defense-Open-Najdorf-Variation',
    });
    expect(det({ ...both, ECOUrl: url }).op).toBe(url);
    expect(rec(both).e).toBe('Sicilian-Defense-Najdorf-Variation');
    expect(det(both).op).toBe('B90 Sicilian Defense: Najdorf Variation');
    expect(pick(kept(read({ ECO: 'B90' })), ['det']).det.op).toBe('B90');
    expect(rec({ ECO: 'B90' }).e).toBe('');
    // Lichess writes a question mark for an opening it has no name for.
    expect(det({ ECO: '?', Opening: '?' }).op).toBe('');
    expect(rec({ ECO: '?', Opening: '?' }).e).toBe('');
  });

  it('names the opponent by their tag, and writes the first plies as the replay writes them', () => {
    expect(det().o).toBe('Villain');
    expect(det({}, PLAIN, 'villain').o).toBe('Hero');
    expect(rec({}, '1. e4 e5 2. Nf3 Nc6 3. Bc4 Bc5 4. 0-0 Nf6 5. c3').p).toBe(
      'e4 e5 Nf3 Nc6 Bc4 Bc5 O-O Nf6',
    );
    // Moves that cannot be played are kept as the file writes them.
    expect(rec({}, ILLEGAL).p).toBe('e4 e5 Ke3');
    expect(pick(det({}, ILLEGAL), ['mv', 'f'])).toEqual({ mv: '', f: '' });
  });

  it("ends on the board's position, or on the one chess.com's file writes when the moves cannot be played", () => {
    expect(det({ CurrentPosition: 'the position' }).f).toBe(played('e4 e5 Nf3 Nc6 Bc4 Bc5').fen);
    expect(det({ CurrentPosition: 'the position' }, ILLEGAL).f).toBe('the position');
    expect(det({ CurrentPosition: '?' }, ILLEGAL).f).toBe('');
  });
});

// ---------- the opening's slug ----------

describe("an opening's name as a slug", () => {
  it("gives every opening of the book, named as Lichess names it, chess.com's own slug and so its family", () => {
    for (const { slug } of BOOK) {
      const name = lichessOpeningName(slug);
      // chess.com ends some slugs with moves ("-3...cxd4-4.Nxd4"), which a name never has.
      expect(openingSlug(name), name).toBe(slug.replace(/-[^-]*\d.*$/, ''));
      expect(family(openingSlug(name)), name).toBe(family(slug));
    }
  });

  it("leaves out apostrophes, accents and punctuation, as chess.com's addresses do", () => {
    expect(openingSlug("Queen's Gambit Declined: Exchange Variation")).toBe(
      'Queens-Gambit-Declined-Exchange-Variation',
    );
    expect(openingSlug('Grünfeld Defense')).toBe('Grunfeld-Defense');
    expect(openingSlug('Réti Opening')).toBe('Reti-Opening');
    expect(openingSlug('Scandinavian Defense: Mieses-Kotrč Variation')).toBe(
      'Scandinavian-Defense-Mieses-Kotrc-Variation',
    );
    expect(openingSlug("Van 't Kruijs Opening")).toBe('Van-t-Kruijs-Opening');
    expect(openingSlug('King’s Indian Attack')).toBe('Kings-Indian-Attack');
    expect(openingSlug('Sicilian Defense: Najdorf Variation, English Attack')).toBe(
      'Sicilian-Defense-Najdorf-Variation-English-Attack',
    );
    expect(family(openingSlug('St. George Defense'))).toBe('St. George Defense');
    expect(openingSlug('  ')).toBe('');
    expect(openingSlug(undefined as unknown as string)).toBe('');
  });
});

// ---------- games that are not what they should be ----------

type Place = [Record<string, unknown> | unknown[], string | number];
const isRecord = (x: unknown): x is Record<string, unknown> =>
  typeof x === 'object' && x !== null && !Array.isArray(x);

/** Every place in a game where a value sits: the object or list that holds it, and its key. */
function places(x: unknown, out: Place[] = []): Place[] {
  if (Array.isArray(x))
    x.forEach((v: unknown, i) => {
      out.push([x, i]);
      places(v, out);
    });
  else if (isRecord(x))
    for (const k of Object.keys(x)) {
      out.push([x, k]);
      places(x[k], out);
    }
  return out;
}

/** Values of every type, put where another type belongs. */
const ODD: readonly unknown[] = [
  null,
  undefined,
  0,
  -1,
  0.5,
  1e21,
  NaN,
  -Infinity,
  '',
  'x',
  '<b>',
  '1-0',
  'e4 e5',
  true,
  false,
  [],
  ['a', 1],
  {},
  { a: 1 },
];

const copy = (x: unknown): unknown => (typeof x === 'object' && x !== null ? wire(x) : x);

/**
 * A copy of a game with a few things spoiled: a field deleted, a value of another type put in its
 * place, a text cut short.
 */
function spoil(rng: Rng, game: unknown, hits: number): unknown {
  const holder: Record<string, unknown> = { game: wire(game) };
  for (let i = 0; i < hits; i++) {
    const all = places(holder);
    // Nothing is left once the game itself is gone.
    if (!all.length) break;
    const [where, key] = rng.pick(all);
    const was: unknown = Array.isArray(where) ? where[key as number] : where[key];
    const how = rng.int(3);
    if (how === 0) {
      if (Array.isArray(where)) where.splice(key as number, 1);
      else delete where[key];
    } else {
      // A list or an object from ODD is copied, so that no two places share one and no game holds itself.
      const now =
        how === 2 && typeof was === 'string' ? was.slice(0, rng.int(was.length)) : copy(rng.pick(ODD));
      if (Array.isArray(where)) where[key as number] = now;
      else where[key] = now;
    }
  }
  return holder.game;
}

/** What a kept game holds, whatever it was made from. */
function expectShape(k: Kept, from: 'chess.com' | 'lichess' | 'file'): void {
  const { rec, det } = k;
  if (from !== 'chess.com') {
    // chess.com's record is parse.ts's, which keeps what the archive gives, of whatever type.
    expect(typeof rec.u).toBe('string');
    for (const n of [rec.t, rec.s, rec.me, rec.op]) expect(Number.isFinite(n)).toBe(true);
    expect(['w', 'b']).toContain(rec.c);
    expect([0, 0.5, 1]).toContain(rec.r);
    for (const s of [rec.m, rec.k, rec.tc, rec.e, rec.p]) expect(typeof s).toBe('string');
    expect(typeof rec.ra).toBe('boolean');
    expect(Number.isInteger(rec.n) && rec.n >= 0).toBe(true);
    expect(rec.ck).toHaveLength(8);
    for (const c of rec.ck) expect(Number.isFinite(c)).toBe(true);
    expect(det.u).toBe(rec.u);
    if (from === 'lichess') expect(det.site).toBe('lichess');
    // What is kept goes into IndexedDB as it is: nothing in it that a copy would lose. A record
    // from chess.com is parse.ts's, which can hold what JSON cannot (an address that is NaN).
    expect(wire(k)).toStrictEqual(k);
  }
  expect(['chess.com', 'lichess', 'file']).toContain(det.site);
  for (const s of [det.o, det.mv, det.f, det.op, ...det.rs]) expect(typeof s).toBe('string');
  expect(det.rs).toHaveLength(2);
  expect(det.mv.length % 2).toBe(0);
  for (const t of det.cl) expect(Number.isInteger(t) && t >= -1).toBe(true);
  if (det.sf !== undefined) expect(typeof det.sf).toBe('string');
  if (det.ac !== undefined) for (const a of det.ac) expect(Number.isFinite(a)).toBe(true);
}

/** The reason a Lichess game is not kept, by the rules for Lichess, or 'kept'. */
function lichessReason(x: unknown, me: string): Skip | 'kept' {
  if (!isRecord(x) || !isRecord(x.players)) return 'unreadable';
  const { white, black } = x.players;
  if (!isRecord(white) || !isRecord(black)) return 'unreadable';
  const id = (p: Record<string, unknown>): string =>
    isRecord(p.user) && typeof p.user.id === 'string' ? p.user.id.toLowerCase() : '';
  const op = id(white) === me ? black : id(black) === me ? white : null;
  if (!op) return 'other';
  if (op.aiLevel != null && !isRecord(op.user)) return 'other';
  if (typeof x.status !== 'string') return 'unreadable';
  if (['created', 'started', 'aborted', 'noStart'].includes(x.status)) return 'unfinished';
  if (x.variant != null && x.variant !== 'standard' && x.variant !== 'fromPosition') return 'variant';
  if (x.status === 'variantEnd') return 'variant';
  if (typeof x.id !== 'string' || !/^[A-Za-z0-9]+$/.test(x.id)) return 'unreadable';
  if (!Number.isFinite(x.createdAt) || !Number.isFinite(x.lastMoveAt)) return 'unreadable';
  return 'kept';
}

/** The reason a game of a PGN file is not kept, by the rules for a file, or 'kept'. */
function pgnReason(x: unknown, me: string): Skip | 'kept' {
  const tags = isRecord(x) && isRecord(x.tags) ? x.tags : {};
  const tag = (k: string): string => {
    const v = tags[k];
    return typeof v === 'string' && v.trim() !== '?' ? v.trim() : '';
  };
  if (tag('White').toLowerCase() !== me && tag('Black').toLowerCase() !== me) return 'other';
  const result = isRecord(x) ? x.result : undefined;
  if (result === '*') return 'unfinished';
  const variant = tag('Variant').replace(/\s/g, '').toLowerCase();
  if (variant && variant !== 'standard' && variant !== 'fromposition') return 'variant';
  if (!isRecord(x) || x.bad !== undefined) return 'unreadable';
  if (result !== '1-0' && result !== '0-1' && result !== '1/2-1/2') return 'unreadable';
  const whole = /^\d{4}\.(0[1-9]|1[0-2])\.(0[1-9]|[12]\d|3[01])$/;
  if (!whole.test(tag('UTCDate')) && !whole.test(tag('Date'))) return 'undated';
  return 'kept';
}

describe('a game that is not what it should be', () => {
  const rng = makeRng('record-fuzz');
  const TIMES = 3000;

  it('from chess.com, is read as parse.ts reads it, or is unreadable where parse.ts throws', () => {
    const { me } = fixture(300);
    const base = [...archive(300), ...awkwardGames(API).map(wire)];
    const seen = new Map<string, number>();
    for (let i = 0; i < TIMES; i++) {
      const x = spoil(rng, base[i % base.length], 1 + rng.int(4)) as ArchiveGame;
      const k = fromChessCom(x, me);
      let rec: ReturnType<typeof parseGame> | 'throws';
      try {
        rec = parseGame(x, me);
      } catch {
        rec = 'throws';
      }
      const expected =
        rec === 'throws' ? 'unreadable' : rec === null ? 'other' : rec === 0 ? 'variant' : 'kept';
      expect(typeof k === 'string' ? k : 'kept', `spoiled game ${i}`).toBe(expected);
      seen.set(expected, (seen.get(expected) ?? 0) + 1);
      if (typeof k !== 'string') {
        expect(k.rec).toEqual(rec);
        expectShape(k, 'chess.com');
      }
    }
    // Every way out is taken, and most games are still read.
    expect([...seen.keys()].sort()).toEqual(['kept', 'other', 'unreadable', 'variant']);
    expect(seen.get('kept')).toBeGreaterThan(TIMES / 2);
  });

  it('from Lichess, is skipped for the reasons Lichess has, and is otherwise kept whole', () => {
    const { me, li } = fixture(300);
    const base = fixture(300).games.map((g) => wire(renderLichessGame(g, li)));
    const seen = new Map<string, number>();
    for (let i = 0; i < TIMES; i++) {
      const x = spoil(rng, base[i % base.length], 1 + rng.int(4));
      const k = fromLichess(x as LichessGame, me);
      const expected = lichessReason(x, me);
      expect(typeof k === 'string' ? k : 'kept', `spoiled game ${i}`).toBe(expected);
      seen.set(expected, (seen.get(expected) ?? 0) + 1);
      if (typeof k !== 'string') expectShape(k, 'lichess');
    }
    // A game that has not finished needs a status only such a game has, which no spoiling writes.
    // The games written by hand above have each of them.
    expect([...seen.keys()].sort()).toEqual(['kept', 'other', 'unreadable', 'variant']);
    expect(seen.get('kept')).toBeGreaterThan(TIMES / 2);
  });

  it('from a PGN file, is skipped for the reasons a file has, and is otherwise kept whole', () => {
    const { me, li } = fixture(300);
    const texts = [
      ...archive(300).map((a) => a.pgn!),
      ...fixture(300).games.map((g) => renderLichessPgn(g, li)),
    ];
    const base = readPgn(texts.join('\n'));
    const seen = new Map<string, number>();
    for (let i = 0; i < TIMES; i++) {
      // Half the time the game is spoiled after it is read, and half the time its text is cut short before.
      const t = texts[i % texts.length];
      const games =
        i % 2 ? [spoil(rng, base[i % base.length], 1 + rng.int(4))] : readPgn(t.slice(0, rng.int(t.length)));
      for (const x of games) {
        const k = fromPgn(x as PgnGame, me);
        const expected = pgnReason(x, me);
        expect(typeof k === 'string' ? k : 'kept', `spoiled game ${i}`).toBe(expected);
        seen.set(expected, (seen.get(expected) ?? 0) + 1);
        if (typeof k !== 'string') expectShape(k, 'file');
      }
    }
    // A game with no date needs both of its dates spoiled, which is too rare to count on. The games
    // written by hand above have no date in each of the ways a file can have none.
    expect([...seen.keys()].sort()).toEqual(['kept', 'other', 'unfinished', 'unreadable', 'variant']);
    expect(seen.get('kept')).toBeGreaterThan(TIMES / 4);
  });

  it('is never more than a reason, whatever is in place of the game', () => {
    for (const x of ODD) {
      for (const k of [
        fromChessCom(x as ArchiveGame, 'hero'),
        fromLichess(x as LichessGame, 'hero'),
        fromPgn(x as PgnGame, 'hero'),
      ])
        expect(SKIPS).toContain(k);
    }
  });

  it('does not throw on values that cannot be turned into text, or that throw when they are read', () => {
    // JSON can carry an object whose toString is not a function, and nothing can turn it into text.
    const text = JSON.parse('{ "toString": 5 }') as unknown;
    const throws = Object.defineProperty({}, 'players', {
      get() {
        throw new Error('A field that throws.');
      },
    });
    expect(fromChessCom({ pgn: text, white: { username: 'hero' } } as unknown as ArchiveGame, 'hero')).toBe(
      'unreadable',
    );
    expect(fromLichess(throws as LichessGame, 'hero')).toBe('unreadable');
    const game = only('[White "Hero"]\n[Black "Villain"]\n[Date "2024.03.05"]\n\n1. e4 e5 1-0\n');
    expect(fromPgn({ ...game, san: ['e4', text] } as unknown as PgnGame, 'hero')).toBe('unreadable');
    expect(fromPgn({ ...game, tags: { ...game.tags, Extra: text } } as unknown as PgnGame, 'hero')).toBe(
      'unreadable',
    );
  });
});
