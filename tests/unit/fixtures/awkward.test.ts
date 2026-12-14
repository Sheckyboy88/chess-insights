// The archive written by hand: that each awkward game is as awkward as its note says.
// What the site makes of them is pinned in tests/characterisation.

import { describe, expect, it } from 'vitest';
import { parseGame } from '../../../src/core/parse.ts';
import { sessions } from '../../../src/core/sessions.ts';
import type { ArchiveGame, GameRecord } from '../../../src/core/types.ts';
import {
  AWKWARD_USER,
  AWKWARD_USERNAME,
  awkwardArchive,
  awkwardGames,
  awkwardNotes,
} from '../../../src/fixtures/awkward.ts';
import { FIXTURE_NOW } from '../../../src/fixtures/standard.ts';

const API = 'https://api.chess.com/pub';
const archive = awkwardArchive(API);
const notes = awkwardNotes();
/** The games in the order they were written. The one filed twice appears once. */
const games = awkwardGames(API);
const game = (note: string | RegExp): ArchiveGame => {
  const i = notes.findIndex((n) => (typeof note === 'string' ? n === note : note.test(n)));
  if (i < 0) throw new Error(`No awkward game is described as ${String(note)}.`);
  return games[i];
};
const read = (note: string | RegExp): GameRecord => {
  const r = parseGame(game(note), AWKWARD_USER);
  if (!r) throw new Error(`The game described as ${String(note)} was not kept.`);
  return r;
};
const clocks = (g: ArchiveGame): number => (g.pgn!.match(/%clk/g) ?? []).length;

describe('the archive written by hand', () => {
  it('has one game for every note, and one of them filed in two months', () => {
    expect(notes.length).toBeGreaterThan(70);
    expect(new Set(notes).size).toBeGreaterThan(notes.length - 6);
    expect(games).toHaveLength(notes.length);
    expect([...archive.months.keys()].sort()).toEqual(['2026/10', '2026/11', '2026/12']);
    const copy = archive.months.get('2026/10')!;
    expect(copy).toHaveLength(1);
    expect(copy[0]).toBe(game('filed in two months: counted once'));
    expect(archive.months.get('2026/11')).toContain(copy[0]);
    expect([...archive.months.values()].flat()).toHaveLength(notes.length + 1);
  });

  it('has two finished months and one game in the month the tests call the present', () => {
    const now = new Date(FIXTURE_NOW);
    expect(`${now.getUTCFullYear()}/${now.getUTCMonth() + 1}`).toBe('2026/12');
    const current = archive.months.get('2026/12')!;
    expect(current).toEqual([game(/^a daily game at three days a move/)]);
    expect(current[0].end_time).toBeLessThan(FIXTURE_NOW / 1000);
    for (const g of games) if (g.end_time) expect(g.end_time).toBeLessThan(FIXTURE_NOW / 1000);
  });

  it('is written once for each address it is served at', () => {
    expect(awkwardArchive(API)).toBe(archive);
    const local = awkwardArchive('http://localhost:5173/mock-api/pub');
    expect(local).not.toBe(archive);
    expect(local.profile['@id']).toBe(`http://localhost:5173/mock-api/pub/player/${AWKWARD_USER}`);
  });

  it('belongs to a player whose name is too long to be an account, with a profile that must not be trusted', () => {
    expect(AWKWARD_USER.length).toBeGreaterThan(25);
    expect(AWKWARD_USER).toMatch(/^[a-z0-9_-]{2,30}$/);
    expect(AWKWARD_USERNAME.toLowerCase()).toBe(AWKWARD_USER);
    expect(archive.profile.url).not.toMatch(/^https:\/\/www\.chess\.com\//);
    expect(archive.profile.avatar).not.toMatch(/^https:\/\//);
    expect(archive.profile.name).toContain('<');
    expect(archive.profile.title).toBe('NM');
  });

  it('puts gaps on both sides of the 30-minute rule', () => {
    const numbered = sessions(
      games.map((g) => parseGame(g, AWKWARD_USER)).filter((r): r is GameRecord => !!r),
    );
    const at = (note: string): { sn: number; lb: number; pv: number } =>
      numbered.games.find((g) => g.u === game(note).url)!;
    expect(at('starts exactly 30 minutes after the last ended: the same sitting').sn).toBe(2);
    expect(at('starts 30 minutes and a second after: a new sitting')).toMatchObject({ sn: 1, pv: -1, lb: 0 });
    expect(at('after two losses')).toMatchObject({ sn: 3, lb: 2, pv: 0 });
    expect(at('after a draw')).toMatchObject({ pv: 0.5, lb: 0 });
    expect(at('seventh game: two losses in a row before it')).toMatchObject({ sn: 7, lb: 2 });
    expect(at('eighth game: three losses in a row before it')).toMatchObject({ sn: 8, lb: 3, pv: 0 });
  });

  it('has a game on each side of every edge of the length bands', () => {
    const plies = (note: RegExp): number => read(note).n;
    expect(plies(/^20 moves exactly/)).toBe(40);
    expect(plies(/^20 moves, White moved last/)).toBe(39);
    expect(plies(/^21 moves/)).toBe(41);
    expect(plies(/^30 moves/)).toBe(60);
    expect(plies(/^31 moves/)).toBe(61);
    expect(plies(/^40 moves/)).toBe(80);
    expect(plies(/^41 moves/)).toBe(81);
    expect(plies(/^60 moves/)).toBe(120);
    expect(plies(/^61 moves/)).toBe(121);
    expect(plies(/^fewer than 8 moves/)).toBe(14);
    expect(plies(/^exactly 8 moves/)).toBe(16);
    expect(plies(/^under 10 moves/)).toBe(18);
    expect(plies(/^exactly 10 moves each/)).toBe(20);
  });

  it('has time controls that tie for the most played', () => {
    const count = new Map<string, number>();
    for (const g of games) {
      const r = parseGame(g, AWKWARD_USER);
      if (r && r.k === 'rapid') count.set(r.tc, (count.get(r.tc) ?? 0) + 1);
    }
    expect([...count]).toEqual([
      ['600', 2],
      ['900+10', 2],
    ]);
  });

  it('really is missing what the notes say is missing', () => {
    expect(game('no PGN at all').pgn).toBeUndefined();
    expect(game(/^no start time in the PGN/).pgn).not.toMatch(/UTCDate|UTCTime/);
    expect(read(/^no start time in the PGN/).s).toBe(0);
    expect(game(/^no eco field/).eco).toBeUndefined();
    expect(read(/^no eco field/).e).not.toBe('');
    expect(read('no opening named anywhere').e).toBe('');
    expect(read(/^an eco field that is not an opening address/).e).toBe('');
    expect(read(/^an opening name with characters/).e).toBe('Kings-<i>Gambit</i>-&-"Friends"');
    expect(clocks(game('no clocks anywhere'))).toBe(0);
    expect(read('no clocks anywhere').ck).toEqual([-1, -1, -1, -1, -1, -1, -1, -1]);
    const own = read("no clocks on the player's own moves");
    expect(own.ck.slice(0, 3)).toEqual([-1, -1, -1]);
    expect(own.ck[3]).toBeGreaterThan(0);
    expect(clocks(game('clocks stop after move 12'))).toBe(24);
    expect(read('clocks only from move 15 on').ck[0]).toBe(-1);
    expect(read('clocks only from move 15 on').ck[1]).toBeGreaterThan(0);
    expect(game(/^no rules field/).rules).toBeUndefined();
    expect(game('no rated field').rated).toBeUndefined();
    expect(read('unrated').ra).toBe(false);
    expect(read('no time class').k).toBe('');
    expect(read('no time control').tc).toBe('');
    expect(read(/^no address/).u).toBe('');
    expect(read(/^a second game with no address/).u).toBe('');
    expect(read('no rating for the player').me).toBe(0);
    expect(typeof game('ratings as text').white!.rating).toBe('string');
    expect(read('ratings as text').me).toBeGreaterThan(1000);
    expect(read(/^a daily game with no end time/).t).toBe(0);
    expect(game(/^no White player object/).white).toBeUndefined();
    expect(read(/^no White player object/).c).toBe('b');
    expect(game(/^a loss with no opponent object/).black).toBeUndefined();
    expect(read(/^a loss with no opponent object/)).toMatchObject({ c: 'w', r: 0, op: 0, tc: '420' });
  });

  it('has result codes the site does not know, variants, and games that are not counted', () => {
    expect(read('a result code the site has no name for')).toMatchObject({ r: 0, m: 'lose' });
    expect(read('another unknown result code, on a win')).toMatchObject({ r: 1, m: 'bughousepartnerlose' });
    expect(parseGame(game('a variant: left out and counted'), AWKWARD_USER)).toBe(0);
    expect(parseGame(game('another variant'), AWKWARD_USER)).toBe(0);
    expect(parseGame(game("somebody else's game, filed here by mistake"), AWKWARD_USER)).toBeNull();
    expect(parseGame(game('aborted by the player'), AWKWARD_USER)).toBeNull();
    expect(parseGame(game('aborted by the opponent'), AWKWARD_USER)).toBeNull();
    expect(game('the username in capitals').pgn).toBeDefined();
    expect(read('the username in capitals').c).toMatch(/[wb]/);
    const kept = games.map((g) => parseGame(g, AWKWARD_USER));
    expect(kept.filter((r) => r === 0)).toHaveLength(2);
    expect(kept.filter((r) => r === null)).toHaveLength(3);
  });

  it('has moves with annotations, glyphs and comments, and a game still marked unfinished', () => {
    const pgn = game('annotations, glyphs and a comment in the moves').pgn!;
    expect(pgn).toContain('{An opening comment.} 1. ');
    expect(pgn).toMatch(/ 2\.\.\. \S+!\? \$6 /);
    expect(pgn).toMatch(/ 4\. \S+\?\? \{a comment with no clock\} /);
    const r = read('annotations, glyphs and a comment in the moves');
    expect(r.p.split(' ')).toHaveLength(8);
    expect(r.p).not.toMatch(/[!?$]/);
    expect(game('a game still marked unfinished').pgn).toMatch(/ \*\n$/);
    expect(read('a game still marked unfinished').n).toBeGreaterThan(20);
  });

  it('ends games in every way a game can end', () => {
    const endings = new Set(games.map((g) => parseGame(g, AWKWARD_USER)).flatMap((r) => (r ? [r.m] : [])));
    for (const m of [
      'checkmated',
      'resigned',
      'timeout',
      'abandoned',
      'agreed',
      'repetition',
      'stalemate',
      'insufficient',
      '50move',
      'timevsinsufficient',
    ])
      expect(endings).toContain(m);
  });

  it('has an opponent whose name would be markup if it were not escaped', () => {
    const g = game('an opponent whose name means something in HTML');
    expect([g.white!.username, g.black!.username]).toContain('<b>Opp</b> & "Co"');
  });
});
