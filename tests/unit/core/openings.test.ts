// Naming an opening from chess.com's slug, and finding the line most of its games share.

import { describe, expect, it } from 'vitest';
import { commonLine, family, fmtLine } from '../../../src/core/openings.ts';

describe('the family an opening belongs to', () => {
  it.each([
    ['Italian-Game-Two-Knights-Defense-Modern-Bishops-Opening', 'Italian Game'],
    ['Sicilian-Defense-Open-Najdorf-Variation-6.Bg5', 'Sicilian Defense'],
    ['Ruy-Lopez-Opening-Morphy-Defense', 'Ruy Lopez Opening'],
    ['Scotch-Game-Schmidt-Variation', 'Scotch Game'],
    ['Philidor-Defense-Exchange-Variation', 'Philidor Defense'],
    ['French-Defense', 'French Defense'],
    ['Englund-Gambit', 'Englund Gambit'],
    ['Kings-Indian-Defense-Normal-Variation', "King's Indian Defense"],
    ['Queens-Gambit-Declined-Exchange-Variation', "Queen's Gambit Declined"],
    ['Queens-Gambit-Accepted', "Queen's Gambit Accepted"],
    ['Kings-Gambit-Accepted-Bishops-Gambit', "King's Gambit Accepted"],
    ['Queens-Pawn-Opening-Zukertort-Variation', "Queen's Pawn Opening"],
    ['Bishops-Opening', "Bishop's Opening"],
    ['Petrovs-Defense', "Petrov's Defense"],
    ['Alekhines-Defense-Modern-Variation', "Alekhine's Defense"],
    ['Owens-Defense', "Owen's Defense"],
    ['Birds-Opening-Dutch-Variation', "Bird's Opening"],
    ['Nimzowitsch-Larsen-Attack', 'Nimzowitsch Larsen Attack'],
    ['Caro-Kann-Defense-Advance-Variation', 'Caro-Kann Defense'],
    ['Nimzo-Indian-Defense-Normal-Variation', 'Nimzo-Indian Defense'],
    ['Bogo-Indian-Defense', 'Bogo-Indian Defense'],
    ['Semi-Slav-Defense-Meran-Variation', 'Semi-Slav Defense'],
    ['Blackmar-Diemer-Gambit', 'Blackmar-Diemer Gambit'],
    ['Elephant-Gambit', 'Elephant Gambit'],
    ['Scandinavian-Defense-Mieses-Kotrc-Variation', 'Scandinavian Defense'],
  ])('%s is the %s', (slug, name) => {
    expect(family(slug)).toBe(name);
  });

  it.each([
    ['London-System-Poisoned-Pawn-Variation', 'London System'],
    ['Queens-Pawn-Opening-Accelerated-London-System', 'London System'],
    ['Queens-Pawn-Opening-Jobava-London-System', 'Jobava London'],
    ['Colle-System', 'Colle System'],
    ['Queens-Pawn-Opening-Stonewall-Attack', 'Stonewall Attack'],
    ['Indian-Game-Torre-Attack', 'Torre Attack'],
    ['Trompowsky-Attack', 'Trompowsky Attack'],
    ['Queens-Pawn-Opening-Veresov-Attack', 'Veresov Attack'],
    ['Reti-Opening-Kings-Indian-Attack', "King's Indian Attack"],
  ])('%s goes by the name of its system: %s', (slug, name) => {
    expect(family(slug)).toBe(name);
  });

  it('stops at a move number in the slug', () => {
    expect(family('Kings-Pawn-Opening-1...e5')).toBe("King's Pawn Opening");
    expect(family('Four-Knights-Game-4.d4')).toBe('Four Knights Game');
  });

  it('keeps at most seven words when no word ends the name', () => {
    expect(family('One-Two-Three-Four-Five-Six-Seven-Eight-Nine')).toBe('One Two Three Four Five Six Seven');
  });

  it('gives the slug, with spaces, when nothing in it can be a name', () => {
    expect(family('1.e4-e5-2.Nf3')).toBe('1.e4 e5 2.Nf3');
  });

  it('has a name for an opening with no slug', () => {
    expect(family('')).toBe('Unnamed opening');
  });
});

describe('a line of moves', () => {
  it('is written with move numbers', () => {
    expect(fmtLine('e4 e5 Nf3 Nc6 Bc4')).toBe('1.e4 e5 2.Nf3 Nc6 3.Bc4');
    expect(fmtLine('d4')).toBe('1.d4');
    expect(fmtLine('')).toBe('');
    expect(fmtLine(undefined)).toBe('');
  });
});

describe('the line most games share', () => {
  const games = (...lines: string[]): { p: string }[] => lines.map((p) => ({ p }));

  it('is the longest start that at least half of the games have', () => {
    expect(
      commonLine(
        games('e4 e5 Nf3 Nc6 Bc4 Bc5', 'e4 e5 Nf3 Nc6 Bc4 Nf6', 'e4 e5 Nf3 Nc6 Bb5 a6', 'e4 c5 Nf3 d6'),
      ),
    ).toBe('e4 e5 Nf3 Nc6 Bc4');
  });

  it('counts exactly half as enough', () => {
    expect(commonLine(games('e4 e5', 'e4 c5', 'd4 d5', 'c4 e5'))).toBe('e4');
    expect(commonLine(games('e4 e5', 'e4 e5', 'd4 d5', 'd4 Nf6'))).toBe('e4 e5');
  });

  it('is empty when no first move is shared by half', () => {
    expect(commonLine(games('e4', 'd4', 'c4'))).toBe('');
    expect(commonLine([])).toBe('');
  });

  it('goes no further than eight plies, which is all a record keeps', () => {
    const line = 'e4 e5 Nf3 Nc6 Bb5 a6 Ba4 Nf6';
    expect(commonLine(games(line, line))).toBe(line);
    // Given more than a record keeps, it still stops at eight.
    expect(commonLine(games(`${line} O-O Be7`, `${line} O-O Be7`))).toBe(line);
  });

  it('stops where the games run out', () => {
    expect(commonLine(games('e4 e5 Nf3', 'e4 e5 Nf3', 'e4 e5 Nf3 Nc6'))).toBe('e4 e5 Nf3');
  });
});
