// Reading a PGN file that a visitor uploads: where its games begin and end, what is read from
// each, and that the pieces the text arrives in make no difference.

import { describe, expect, it } from 'vitest';
import { moves } from '../../../src/core/pgn.ts';
import { MAX_PLIES, PgnReader, readPgn, type PgnGame } from '../../../src/core/pgn-file.ts';
import type { ArchiveGame } from '../../../src/core/types.ts';
import { awkwardGames } from '../../../src/fixtures/awkward.ts';
import { makeRng, type Rng } from '../../../src/fixtures/prng.ts';
import { archiveMonths, renderMonth } from '../../../src/fixtures/render.ts';
import { FIXTURES, careerOf } from '../../../src/fixtures/standard.ts';
import { heldBy, MB } from '../../support/memory.ts';

/** The byte-order mark some programs put at the start of a file. */
const BOM = String.fromCharCode(0xfeff);

/** A game as the reader gives it: nothing in it but what a test names. */
const game = (over: Partial<PgnGame> = {}): PgnGame => ({
  tags: {},
  san: [],
  clk: [],
  result: '*',
  ...over,
});

/** The one game of a text. */
function only(text: string): PgnGame {
  const games = readPgn(text);
  expect(games).toHaveLength(1);
  return games[0];
}

/** The games of a text that arrives in these pieces. */
function fed(pieces: readonly string[]): PgnGame[] {
  const reader = new PgnReader();
  const games: PgnGame[] = [];
  for (const piece of pieces) games.push(...reader.push(piece));
  games.push(...reader.end());
  return games;
}

/** A text in pieces of no more than `longest` characters, some of them empty. */
function pieces(rng: Rng, text: string, longest: number): string[] {
  const out: string[] = [];
  for (let at = 0; at < text.length;) {
    const n = rng.between(0, longest);
    out.push(text.slice(at, at + n));
    at += n;
  }
  return out;
}

const withLineEnds = (text: string, end: string): string => text.split('\n').join(end);

/**
 * A file with something of everything in it: a byte-order mark, tags that are hard to read, clocks,
 * marks, variations, a comment over several lines with a tag and moves in it, a rest-of-line
 * comment, a hidden line, a game with no result, a line that is not chess, a game of tags and a
 * result, moves with no tags, a null move, two games on one line, and a variation that never closes.
 */
const AWKWARD = [
  BOM + '[Event "Rated [Blitz] game"]',
  '[Site "C:\\\\games\\\\mine.pgn"]',
  '[White "Dr. \\"No\\""]',
  '[ Black\t"Nobody"  ]',
  '[Result "1-0"]',
  '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58.4]} 2.Nf3!? $1 (2. f4?! exf4 {[%clk 0:00:01]} (2... d5 3. exd5) 3. Nf3) 2... Nc6',
  '{ a comment over three lines, with a tag in it:',
  '[Event "not a game"]',
  'and 3. Bb5 a6 for moves ) }',
  '3. Bb5 ; the Spanish, and 3... a6 is next',
  '% a line for another program: 3... Nf6',
  '3... a6 4. Ba4 Nf6 5. 0-0 Be7',
  '1-0',
  '[Event "second"]',
  '',
  '1. d4 d5 2. c4',
  '',
  'this line is not chess',
  '',
  '[Event "third"]',
  '[Result "1/2-1/2"]',
  '',
  '1/2-1/2',
  '1. c4 c5 2. -- Nf6 *[Event "fifth"] 1. g3 { [%clk 0:10:00] } (1. b3',
].join('\n');

const AWKWARD_GAMES: PgnGame[] = [
  game({
    tags: {
      Event: 'Rated [Blitz] game',
      Site: 'C:\\games\\mine.pgn',
      White: 'Dr. "No"',
      Black: 'Nobody',
      Result: '1-0',
    },
    san: ['e4', 'e5', 'Nf3', 'Nc6', 'Bb5', 'a6', 'Ba4', 'Nf6', '0-0', 'Be7'],
    clk: [17990, 17840],
    result: '1-0',
  }),
  game({ tags: { Event: 'second' }, san: ['d4', 'd5', 'c4'], bad: 'this' }),
  game({ tags: { Event: 'third', Result: '1/2-1/2' }, result: '1/2-1/2' }),
  game({ san: ['c4', 'c5'], bad: '--' }),
  game({ tags: { Event: 'fifth' }, san: ['g3'], clk: [60000], bad: '(' }),
];

describe('a game in a file', () => {
  it('is given as its tags, its moves, the clock after each move and its result', () => {
    const text =
      '[Event "Live Chess"]\n[White "A"]\n[Black "B"]\n[Result "1-0"]\n\n' +
      '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58.4]} 2. Nf3 {[%clk 0:02:55]} 1-0\n';
    // Exactly this: no `bad`, and nothing else beside the four.
    expect(readPgn(text)).toStrictEqual([
      {
        tags: { Event: 'Live Chess', White: 'A', Black: 'B', Result: '1-0' },
        san: ['e4', 'e5', 'Nf3'],
        clk: [17990, 17840, 17500],
        result: '1-0',
      },
    ]);
  });

  it('is read with everything that can be awkward about a file around it', () => {
    expect(readPgn(AWKWARD)).toEqual(AWKWARD_GAMES);
  });

  it('has tags that share no memory with the text they were read from, so that a value kept from them does not keep the file', () => {
    // Sixteen pieces of a megabyte, as a file is read: in each, a game, then lines the format hides.
    // Read that way, V8 can keep a value as a view of the piece it was found in, and the tags
    // would keep all 16 MB.
    const held = heldBy(() => {
      const reader = new PgnReader();
      const tags: Record<string, string>[] = [];
      for (let i = 0; i < 16; i++) {
        const hidden = Array.from({ length: 1023 }, (_, j) => `%${i} ${j}`.padEnd(1023, 'x') + '\n');
        const piece =
          `[Event "Rated Blitz game"]\n[Site "https://lichess.org/AbCd${String(i).padStart(4, '0')}"]\n` +
          `[White "A player with a long name"]\n\n1. e4 e5 1-0\n${hidden.join('')}`;
        for (const g of reader.push(piece)) tags.push(g.tags);
      }
      for (const g of reader.end()) tags.push(g.tags);
      expect(tags).toHaveLength(16);
      return tags;
    });
    expect(held).toBeLessThan(MB);
  });
});

describe('the text of a file', () => {
  const text = [
    '[Event "A"]',
    '[Result "1-0"]',
    '',
    "1. e4 ; the king's pawn, and not 1. d4",
    '% 1... c5',
    '1... e5 {a comment',
    'on two lines} 2. Nf3 1-0',
    '',
    '[Event "B"]',
    '',
    '1. d4 *',
    '',
  ].join('\n');
  const games = [
    game({ tags: { Event: 'A', Result: '1-0' }, san: ['e4', 'e5', 'Nf3'], result: '1-0' }),
    game({ tags: { Event: 'B' }, san: ['d4'] }),
  ];

  it.each([
    ['a line feed', '\n'],
    ['a carriage return and a line feed', '\r\n'],
    ['a carriage return', '\r'],
  ])('is read the same when its lines end in %s', (_what, end) => {
    expect(readPgn(withLineEnds(text, end))).toEqual(games);
    expect(readPgn(withLineEnds(AWKWARD, end))).toEqual(AWKWARD_GAMES);
  });

  it('may begin with a byte-order mark', () => {
    expect(readPgn(BOM + text)).toEqual(games);
    // Even before a line that the format hides.
    expect(readPgn(BOM + '% written by some program\n' + text)).toEqual(games);
    // And so may a file that was added to the end of another.
    expect(readPgn(BOM + text + BOM + text)).toEqual([...games, ...games]);
  });

  it('has no games when it is empty, or only space, or only a byte-order mark', () => {
    expect(readPgn('')).toEqual([]);
    expect(readPgn(' \n\t\r\n\n  ')).toEqual([]);
    expect(readPgn(BOM)).toEqual([]);
    expect(readPgn(BOM + '\r\n')).toEqual([]);
  });

  it('may be one long line', () => {
    expect(readPgn(text.split('\n').slice(8).join(' ') + ' [Event "C"] 1. c4 c5 0-1')).toEqual([
      games[1],
      game({ tags: { Event: 'C' }, san: ['c4', 'c5'], result: '0-1' }),
    ]);
  });

  it('may be one line of many megabytes, whose games are given back as it arrives and not held to its end', () => {
    // Twelve pieces of a megabyte, and not one line end among them.
    const reader = new PgnReader();
    const given: PgnGame[] = [];
    let n = 0;
    for (let piece = 0; piece < 12; piece++) {
      const parts: string[] = [];
      for (let length = 0; length < MB; n++) {
        parts.push(`[Event "${n}"] 1. e4 e5 1-0 `);
        length += parts[parts.length - 1].length;
      }
      for (const g of reader.push(parts.join(''))) given.push(g);
    }
    // Games come back long before the line ends, and the reader holds a few megabytes at most.
    expect(given.length).toBeGreaterThan(n / 2);
    expect(heldBy(() => reader)).toBeLessThan(6 * MB);
    for (const g of reader.end()) given.push(g);
    // A line is cut where it has a space, so that no game is cut through here.
    expect(given.map((g) => g.tags.Event)).toEqual(Array.from({ length: n }, (_, i) => String(i)));
    expect(given.every((g) => g.bad === undefined && g.result === '1-0')).toBe(true);
  });
});

describe('a file that arrives in pieces', () => {
  const flavours = ['\n', '\r\n', '\r'].map((end) => withLineEnds(AWKWARD, end));

  it('gives the same games one character at a time as all at once', () => {
    for (const text of flavours) expect(fed(text.split(''))).toStrictEqual(readPgn(text));
  });

  it('gives the same games wherever it is cut in two', () => {
    for (const text of flavours) {
      const whole = readPgn(text);
      for (let i = 0; i <= text.length; i++)
        expect(fed([text.slice(0, i), text.slice(i)]), `cut at ${i}`).toStrictEqual(whole);
    }
  });

  it.each([
    [
      'a tag',
      ['[Event "Live ', 'Chess"]\n\n1. e4 *\n'],
      [game({ tags: { Event: 'Live Chess' }, san: ['e4'] })],
    ],
    ['an escaped quote', ['[White "Dr. \\', '"No\\""]\n*\n'], [game({ tags: { White: 'Dr. "No"' } })]],
    [
      'a comment',
      ['1. e4 {[%clk 0:0', '2:59.9]} e5 {[%clk 0:02:58]} *\n'],
      [game({ san: ['e4', 'e5'], clk: [17990, 17800] })],
    ],
    [
      'a comment, three times, and once at a line end inside it',
      ['1. e4 {one [', '%clk 0:01:00]\n', 'two (', 'three} e5 *'],
      [game({ san: ['e4', 'e5'], clk: [6000] })],
    ],
    [
      'a comment, just before the brace that closes it',
      ['1. e4 {no clock here\n', '} 1... e5 {[%clk 0:01:00]} *\n'],
      [game({ san: ['e4', 'e5'], clk: [undefined, 6000] })],
    ],
    [
      'a comment, at a line end before its clock, with a move hard against its end',
      ['1. e4 {wait\n', '[%clk 0:01:00]}e5 *\n'],
      [game({ san: ['e4', 'e5'], clk: [6000] })],
    ],
    ['a move', ['1. e4 e5 2. N', 'f3 Nc6 *\n'], [game({ san: ['e4', 'e5', 'Nf3', 'Nc6'] })]],
    ['a move number', ['1. e4 e5 2', '. Nf3 2..', '. Nc6 *\n'], [game({ san: ['e4', 'e5', 'Nf3', 'Nc6'] })]],
    [
      'a result',
      ['1. e4 e5 1/2-', '1/2\n1. d4 0', '-1'],
      [game({ san: ['e4', 'e5'], result: '1/2-1/2' }), game({ san: ['d4'], result: '0-1' })],
    ],
    [
      'a line end of two characters',
      ['[Event "A"]\r', '\n\r', '\n1. e4 ; a comment\r', '\n1... e5 *\r', '\n'],
      [game({ tags: { Event: 'A' }, san: ['e4', 'e5'] })],
    ],
    ['a hidden line', ['1. e4\n% 1...', ' c5 {\n1... e5 *\n'], [game({ san: ['e4', 'e5'] })]],
    ['a variation', ['1. e4 (1. d4 d5', ' 2. c4) 1... e5 *'], [game({ san: ['e4', 'e5'] })]],
    [
      'the space between two games',
      ['[Event "A"]\n\n1. e4 1-0\n', '\n', '[Event "B"]\n\n1. d4 0-1\n'],
      [
        game({ tags: { Event: 'A' }, san: ['e4'], result: '1-0' }),
        game({ tags: { Event: 'B' }, san: ['d4'], result: '0-1' }),
      ],
    ],
  ])('is read the same when it is cut in the middle of %s', (_what, parts, games) => {
    expect(fed(parts)).toEqual(games);
    expect(readPgn(parts.join(''))).toEqual(games);
  });

  it('gives a game back as soon as the line that ends it has arrived', () => {
    const reader = new PgnReader();
    const events = (games: PgnGame[]): string[] => games.map((g) => g.tags.Event);
    expect(reader.push('[Event "A"]\n\n1. e4 e5 1-0')).toEqual([]);
    expect(events(reader.push('\n'))).toEqual(['A']);
    // A game with no result ends where the next one's tags begin.
    expect(reader.push('\n[Event "B"]\n\n1. d4 d5\n\n')).toEqual([]);
    expect(events(reader.push('[Event "C"]\n\n*\n[Event "D"]\n1. c4'))).toEqual(['B', 'C']);
    // The last line of a file may have no end.
    expect(reader.push(' c5 0-1')).toEqual([]);
    expect(reader.end()).toEqual([game({ tags: { Event: 'D' }, san: ['c4', 'c5'], result: '0-1' })]);
  });

  it.each([['\n'], ['\r\n'], ['\r']])(
    'gives a game back at the end of its last line, whichever way lines end: %j',
    (end) => {
      const reader = new PgnReader();
      expect(reader.push(`[Event "A"]${end}${end}1. e4 1-0`)).toEqual([]);
      expect(reader.push(end)).toEqual([game({ tags: { Event: 'A' }, san: ['e4'], result: '1-0' })]);
      expect(reader.end()).toEqual([]);
    },
  );

  it('leaves the reader ready for another file at the end of one', () => {
    const reader = new PgnReader();
    expect(reader.push('[Event "A"]\n\n1. e4 (1. d4 {a comment that never closes')).toEqual([]);
    expect(reader.end()).toEqual([game({ tags: { Event: 'A' }, san: ['e4'], bad: '{' })]);
    expect(reader.end()).toEqual([]);
    expect(reader.push('[Event "B"]\n\n1. d4 d5 *\n')).toEqual([
      game({ tags: { Event: 'B' }, san: ['d4', 'd5'] }),
    ]);
    expect(reader.end()).toEqual([]);
  });
});

describe('the reader', () => {
  const A = '[Event "A"]\n[Result "1-0"]\n\n1. e4 e5 1-0';
  const B = '[Event "B"]\n[Result "0-1"]\n\n1. d4 d5 0-1\n';
  const a = game({ tags: { Event: 'A', Result: '1-0' }, san: ['e4', 'e5'], result: '1-0' });
  const b = game({ tags: { Event: 'B', Result: '0-1' }, san: ['d4', 'd5'], result: '0-1' });

  it.each([
    ['two blank lines', '\n\n\n'],
    ['a blank line', '\n\n'],
    ['one line end', '\n'],
    ['a space', ' '],
    ['nothing', ''],
  ])('reads two games with %s between them', (_what, between) => {
    expect(readPgn(A + between + B)).toEqual([a, b]);
  });

  it('reads a game with no blank line between its tags and its moves', () => {
    expect(readPgn('[Event "A"]\n[Result "1-0"]\n1. e4 e5 1-0\n' + B)).toEqual([a, b]);
  });

  it('reads a game that is tags and a result, with no moves', () => {
    expect(readPgn('[Event "A"]\n[Result "0-1"]\n\n0-1\n\n' + B)).toEqual([
      game({ tags: { Event: 'A', Result: '0-1' }, result: '0-1' }),
      b,
    ]);
  });

  it('gives moves that have no tags before them a game with no tags', () => {
    expect(readPgn(A + '\n\n1. c4 c5 1/2-1/2\n\n' + B)).toEqual([
      a,
      game({ san: ['c4', 'c5'], result: '1/2-1/2' }),
      b,
    ]);
    expect(readPgn('1. e4 *\n1. d4 *')).toEqual([game({ san: ['e4'] }), game({ san: ['d4'] })]);
  });

  it('ends a game that has lost its result at the next tag, and takes its result from its own tag', () => {
    expect(readPgn('[Event "A"]\n[Result "1-0"]\n\n1. e4 e5\n\n' + B)).toEqual([a, b]);
    expect(readPgn('[Event "A"]\n[Result "1-0"]\n\n1. e4 e5 [Event "B"]\n[Result "0-1"]\n1. d4 d5')).toEqual([
      a,
      b,
    ]);
  });

  it.each([['1-0'], ['0-1'], ['1/2-1/2'], ['*']])(
    'takes the result from the tag when the moves give none: %s',
    (result) => {
      expect(only(`[Result "${result}"]\n\n1. e4 e5\n`).result).toBe(result);
    },
  );

  it.each([['[Result "?"]'], ['[Result "1-O"]'], ['[Result ""]'], ['[White "A"]']])(
    'takes "*" for the result when the moves give none and the tags say %s',
    (tag) => {
      expect(only(`${tag}\n\n1. e4 e5\n`).result).toBe('*');
    },
  );

  it('takes the result the moves end with over the one in the tag', () => {
    expect(only('[Result "1-0"]\n\n1. e4 e5 0-1\n').result).toBe('0-1');
    expect(only('[Result "1-0"]\n\n1. e4 e5 *\n').result).toBe('*');
    expect(only('[Result "*"]\n\n1. e4 e5 1/2-1/2\n').result).toBe('1/2-1/2');
  });

  it('does not end a game at a blank line', () => {
    expect(readPgn('[Event "A"]\n\n\n1. e4 e5\n\n2. Nf3\n\n\n1-0\n')).toEqual([
      game({ tags: { Event: 'A' }, san: ['e4', 'e5', 'Nf3'], result: '1-0' }),
    ]);
  });

  it('takes tags that follow tags for the same game, whatever space is between them', () => {
    expect(readPgn('[Event "A"]\n\n[Site "x"]\n\n\n[Round "1"]\n1. e4 *')).toEqual([
      game({ tags: { Event: 'A', Site: 'x', Round: '1' }, san: ['e4'] }),
    ]);
  });

  it('does not take a result with nothing before it for a game', () => {
    expect(readPgn('*\n1-0\n\n' + B + '\n0-1 1/2-1/2 *\n')).toEqual([b]);
  });

  it('makes a game with no tags, and bad, of text between two games that is not chess', () => {
    const text = [A, '', 'Downloaded from a website', '=========================', '', B].join('\n');
    expect(readPgn(text)).toEqual([a, game({ bad: 'Downloaded' }), b]);
    // And of such text before the first game and after the last.
    expect(readPgn('My games\n\n' + A + '\n\nThe end')).toEqual([
      game({ bad: 'My' }),
      a,
      game({ bad: 'The' }),
    ]);
  });

  it('takes text that is not chess for part of the game before it when that game has no result', () => {
    expect(readPgn('[Event "A"]\n[Result "1-0"]\n\n1. e4 e5\n\nnot chess\n\n' + B)).toEqual([
      { ...a, bad: 'not' },
      b,
    ]);
  });

  it('keeps the tags of a game together when a line among them cannot be read', () => {
    expect(readPgn('[Event "A"]\nnot a tag\n[Result "1-0"]\n\n1. e4 e5 1-0\n' + B)).toEqual([
      game({ tags: { Event: 'A', Result: '1-0' }, result: '1-0', bad: 'not' }),
      b,
    ]);
  });
});

describe('tags', () => {
  const tags = (...lines: string[]): Record<string, string> => only(lines.join('\n') + '\n\n*\n').tags;

  it('have a quote and a backslash unescaped in a value, and any other backslash left alone', () => {
    expect(
      tags(
        '[White "Dr. \\"No\\""]',
        '[Site "C:\\\\games\\\\"]',
        '[Event "a\\b \\\\\\" c"]',
        '[Round "\\\\\\\\"]',
      ),
    ).toEqual({ White: 'Dr. "No"', Site: 'C:\\games\\', Event: 'a\\b \\" c', Round: '\\\\' });
  });

  it('may have brackets, braces, parentheses and semicolons in a value', () => {
    expect(
      tags(
        '[Event "Rated [Blitz] game"]',
        '[Opening "King\'s Gambit [C30] {old}"]',
        '[Annotator "(a); %b] $1"]',
      ),
    ).toEqual({
      Event: 'Rated [Blitz] game',
      Opening: "King's Gambit [C30] {old}",
      Annotator: '(a); %b] $1',
    });
  });

  it('may be spaced in any way, and share a line', () => {
    expect(
      tags('  [ Event\t "x"\t]  ', '[Site"y"]', '[White "A"][Black "B"] [Round ""]', '[WhiteElo "1500" ]'),
    ).toEqual({ Event: 'x', Site: 'y', White: 'A', Black: 'B', Round: '', WhiteElo: '1500' });
  });

  it('may have digits and an underscore in a name, and must begin with a letter or a digit', () => {
    expect(tags('[WhiteElo2 "1500"]', '[White_Team "x"]', '[2nd "y"]')).toEqual({
      WhiteElo2: '1500',
      White_Team: 'x',
      '2nd': 'y',
    });
    expect(only('[_Event "x"]\n\n1. e4 *')).toEqual(game({ bad: '[' }));
  });

  it('keep the later value when a name comes twice', () => {
    expect(tags('[Event "one"]', '[Site "x"]', '[Event "two"]')).toEqual({ Event: 'two', Site: 'x' });
  });

  it('may have a quote in a value that the program did not escape', () => {
    expect(tags('[Event "The "Big" Open"]', '[White "<b>Opp</b> & "Co""]', '[Black "5" tall"]')).toEqual({
      Event: 'The "Big" Open',
      White: '<b>Opp</b> & "Co"',
      Black: '5" tall',
    });
  });

  it('have an escaped quote for part of the value, even one that a bracket follows', () => {
    // The format's own reading comes first: the value ends at the quote that closes the tag.
    expect(tags('[Event "array[\\"x\\"]"]', '[Site "a \\" ] b"]')).toEqual({
      Event: 'array["x"]',
      Site: 'a " ] b',
    });
  });

  it('may end in a backslash that the program did not escape', () => {
    expect(tags('[Site "C:\\games\\"]', '[Event "Arena /o\\"]', '[Round "\\"]')).toEqual({
      Site: 'C:\\games\\',
      Event: 'Arena /o\\',
      Round: '\\',
    });
    // Escaped as the format asks, the same values read the same.
    expect(tags('[Site "C:\\\\games\\\\"]', '[Event "Arena /o\\\\"]', '[Round "\\\\"]')).toEqual({
      Site: 'C:\\games\\',
      Event: 'Arena /o\\',
      Round: '\\',
    });
  });

  it('may have a value of 4,000 characters, and do not close when it is longer', () => {
    const long = 'x'.repeat(4000);
    expect(tags(`[Event "${long}"]`)).toEqual({ Event: long });
    expect(only(`[Event "${long}x"]\n\n1. e4 *`)).toEqual(game({ bad: '[' }));
  });

  it('do not stop the reader when a line of many megabytes has the start of one in it', () => {
    // With no limit on a value, this is more than a regular expression is given room for.
    const text = '[Event "A"]\n\n1. e4 1-0\n[Site "' + 'x'.repeat(1 << 24) + '\n[Event "B"]\n\n1. d4 0-1\n';
    expect(readPgn(text)).toEqual([
      game({ tags: { Event: 'A' }, san: ['e4'], result: '1-0' }),
      game({ bad: '[' }),
      game({ tags: { Event: 'B' }, san: ['d4'], result: '0-1' }),
    ]);
  });

  it('make the game bad when one never closes, and the games after it are still read', () => {
    // The rest of its line goes with it: nothing there is read, not a result and not a brace.
    const text =
      '[Event "A"]\n[Site "never closed] 0-1 {\n[White "W"]\n\n1. e4 e5 1-0\n\n[Event "B"]\n\n1. d4 *\n';
    expect(readPgn(text)).toEqual([
      game({ tags: { Event: 'A', White: 'W' }, result: '1-0', bad: '[' }),
      game({ tags: { Event: 'B' }, san: ['d4'] }),
    ]);
  });

  it('are not found in brackets that hold anything else', () => {
    expect(only('1. e4 [sic] e5 *')).toEqual(game({ san: ['e4'], bad: '[' }));
    expect(only('1. e4 [%clk 0:03:00] e5 *')).toEqual(game({ san: ['e4'], bad: '[' }));
    expect(only('1. e4 ] e5 *')).toEqual(game({ san: ['e4'], bad: ']' }));
  });
});

describe('comments', () => {
  it('in braces are passed over, over as many lines as they take and whatever is in them', () => {
    const text =
      "1. e4 {The king's pawn.\n\nA second paragraph, with 1... c5 2. Nf3 in it,\n" +
      'and [brackets], (a parenthesis, a ; and a $1, and 1-0.} 1... e5 {another}{and another} 2. Nf3 *';
    expect(only(text)).toEqual(game({ san: ['e4', 'e5', 'Nf3'] }));
  });

  it('do not start a game with a line that looks like a tag', () => {
    const text = '[Event "A"]\n\n1. e4 {He wrote:\n[Event "B"]\n[Result "0-1"]\n\n1. d4 d5 0-1\n} e5 1-0\n';
    expect(readPgn(text)).toEqual([game({ tags: { Event: 'A' }, san: ['e4', 'e5'], result: '1-0' })]);
  });

  it('end at the first closing brace, as the format says, however many were opened', () => {
    expect(only('1. e4 {one {two} e5 *')).toEqual(game({ san: ['e4', 'e5'] }));
    expect(only('1. e4 {one {two} three} e5 *')).toEqual(game({ san: ['e4'], bad: 'three' }));
    expect(only('1. e4 } e5 *')).toEqual(game({ san: ['e4'], bad: '}' }));
  });

  it('after a semicolon run to the end of the line', () => {
    const text = '1. e4 ; and not 1. d4 {which is not a comment\n1... e5 ;} 2. f4\n2. Nf3 *;1-0';
    expect(only(text)).toEqual(game({ san: ['e4', 'e5', 'Nf3'] }));
    // Inside braces a semicolon is only a semicolon.
    expect(only('1. e4 {a; b} e5 *')).toEqual(game({ san: ['e4', 'e5'] }));
  });

  it('make the game bad when one never closes, and take the rest of the file with it', () => {
    const text = '[Event "A"]\n\n1. e4 e5 {this never closes\n\n[Event "B"]\n\n1. d4 *\n';
    expect(readPgn(text)).toEqual([game({ tags: { Event: 'A' }, san: ['e4', 'e5'], bad: '{' })]);
  });

  it('are held no further than their first 64 KB, however much of the file one that never closes takes', () => {
    // 16 MB of lines, a kilobyte each, after a brace that never closes: given a line at a time, and
    // a megabyte at a time, as a file is read.
    const line = (i: number): string => `${i} `.padEnd(1023, 'x') + '\n';
    const heldAfter = (lines: number): number =>
      heldBy(() => {
        const reader = new PgnReader();
        reader.push('[Event "A"]\n\n1. e4 {');
        for (let i = 0; i < 16 * 1024; i += lines)
          reader.push(Array.from({ length: lines }, (_, j) => line(i + j)).join(''));
        return reader;
      });
    expect(heldAfter(1)).toBeLessThan(MB / 4);
    expect(heldAfter(1024)).toBeLessThan(MB / 4);
  });

  it('give a clock from their first 64 KB, and none from further on', () => {
    const words = (n: number): string => 'a word '.repeat(Math.ceil(n / 7)).slice(0, n);
    expect(only(`1. e4 {${words(65000)} [%clk 0:03:00]} *`).clk).toEqual([18000]);
    expect(only(`1. e4 {${words(66000)} [%clk 0:03:00]} *`).clk).toEqual([]);
    // The same over many lines that arrive one at a time, which the reader holds until the comment closes.
    const lines = (n: number): string[] =>
      `1. e4 {${words(n).replace(/ /g, '\n')} [%clk 0:03:00]} *`.split(/(?<=\n)/);
    expect(fed(lines(65000)).map((g) => g.clk)).toEqual([[18000]]);
    expect(fed(lines(66000)).map((g) => g.clk)).toEqual([[]]);
  });

  it('are not games, alone or between games', () => {
    expect(readPgn('{nothing here}\n; nor here\n% nor here\n$1 12. ...')).toEqual([]);
    expect(readPgn('{a file of games}\n[Event "A"]\n\n1. e4 1-0 {White won}\n; the end\n')).toEqual([
      game({ tags: { Event: 'A' }, san: ['e4'], result: '1-0' }),
    ]);
  });
});

describe('a percent sign', () => {
  it('hides its line when it is the first thing on it', () => {
    const text = '% for another program [Event "X"] 1. d4\n1. e4 e5\n%\n%2. f4 {\n2. Nf3 *';
    expect(only(text)).toEqual(game({ san: ['e4', 'e5', 'Nf3'] }));
  });

  it('hides nothing inside a comment in braces, where a line may start with anything', () => {
    expect(only('1. e4 {a comment\n% that goes on} e5 *')).toEqual(game({ san: ['e4', 'e5'] }));
    expect(only('1. e4 {a comment\n% [%clk 0:01:00]} e5 *').clk).toEqual([6000]);
  });

  it('hides nothing when anything stands before it on its line, even a space', () => {
    expect(only('1. e4\n %e5 *')).toEqual(game({ san: ['e4'], bad: '%e5' }));
    expect(only('1. e4 % e5 *')).toEqual(game({ san: ['e4'], bad: '%' }));
  });
});

describe('side variations', () => {
  it('are passed over, one inside another, with their comments and their move numbers', () => {
    const text =
      '1. e4 e5 (1... c5 2. Nf3 (2. c3 {the Alapin} d5 $5 (2... Nf6 3. e5)) 2... d6 {with a ( in it} 3. d4) ' +
      '2. Nf3 (2. f4 exf4)(2. Bc4 ; and a ) here\n) 2... Nc6 *';
    expect(only(text)).toEqual(game({ san: ['e4', 'e5', 'Nf3', 'Nc6'] }));
  });

  it('keep their clocks to themselves', () => {
    const text =
      '1. e4 {[%clk 0:03:00]} (1. d4 {[%clk 0:01:00]} d5 {[%clk 0:00:59]}) ' +
      '1... e5 (1... c5 {[%clk 0:00:30]}) 2. Nf3 {[%clk 0:02:50]} *';
    const g = only(text);
    expect(g.san).toEqual(['e4', 'e5', 'Nf3']);
    expect(g.clk).toEqual([18000, undefined, 17000]);
  });

  it('leave a clock that comes after one closes to the move before it opened', () => {
    expect(only('1. e4 (1. d4 d5) {[%clk 0:03:00]} 1... e5 *').clk).toEqual([18000]);
  });

  it('may hold what would be bad in the main line: a null move, a result, text', () => {
    expect(only('1. e4 e5 (1... -- 2. d4 Z0 1/2-1/2) (1... c5 * unclear [sic]) 2. Nf3 1-0')).toEqual(
      game({ san: ['e4', 'e5', 'Nf3'], result: '1-0' }),
    );
  });

  it('make the game bad when one never closes, and the game ends at the next tag', () => {
    const text = '[Event "A"]\n[Result "1-0"]\n\n1. e4 e5 (1... c5 2. Nf3 1-0\n\n[Event "B"]\n\n1. d4 *\n';
    expect(readPgn(text)).toEqual([
      // The result is the tag's: the one in the text was inside the variation.
      game({ tags: { Event: 'A', Result: '1-0' }, san: ['e4', 'e5'], result: '1-0', bad: '(' }),
      game({ tags: { Event: 'B' }, san: ['d4'] }),
    ]);
    expect(only('1. e4 e5 (1... c5 (2. Nf3) 1-0')).toEqual(game({ san: ['e4', 'e5'], bad: '(' }));
    // Before any move, too, and before any tag.
    expect(readPgn('[Event "A"]\n\n(1. e4 e5\n\n[Event "B"]\n\n1. d4 *\n')).toEqual([
      game({ tags: { Event: 'A' }, bad: '(' }),
      game({ tags: { Event: 'B' }, san: ['d4'] }),
    ]);
    expect(readPgn('(see below\n[Event "B"]\n\n1. d4 *\n')).toEqual([
      game({ bad: '(' }),
      game({ tags: { Event: 'B' }, san: ['d4'] }),
    ]);
  });

  it('make the game bad when one closes that never opened', () => {
    expect(only('1. e4 e5) 2. Nf3 1-0')).toEqual(game({ san: ['e4', 'e5'], result: '1-0', bad: ')' }));
  });
});

describe('moves', () => {
  it.each([
    ['1. e4 e5 2. Nf3 Nc6'],
    ['1. e4 1... e5 2. Nf3 2... Nc6'],
    ['1.e4 e5 2.Nf3 Nc6'],
    ['1.e4 1...e5 2.Nf3 2...Nc6'],
    ['1. e4 1. ... e5 2. Nf3 2. ... Nc6'],
    ['1 . e4 1 ... e5 2 . Nf3 2 ... Nc6'],
    ['1 e4 e5 2 Nf3 Nc6'],
    ['e4 e5 Nf3 Nc6'],
    ['12. e4 12... e5 13.Nf3 13. ... Nc6'],
  ])('are read without their numbers from %j', (movetext) => {
    expect(only(movetext + ' *')).toEqual(game({ san: ['e4', 'e5', 'Nf3', 'Nc6'] }));
  });

  it('are read without the numbers an annotator gives them', () => {
    expect(only('1. e4 $1 e5 $142 2. Nf3$6 $ Nc6$10$13 *')).toEqual(
      game({ san: ['e4', 'e5', 'Nf3', 'Nc6'] }),
    );
  });

  it.each([
    ['e4!', 'e4'],
    ['e5??', 'e5'],
    ['Nf3!?', 'Nf3'],
    ['Bb5+?!', 'Bb5+'],
    ['Qxf7#!!', 'Qxf7#'],
    ['O-O!', 'O-O'],
    ['exd8=Q+??', 'exd8=Q+'],
  ])('are read without the marks glued to them: %s is %s', (written, san) => {
    expect(only(`1. ${written} *`)).toEqual(game({ san: [san] }));
  });

  it('are read without marks that stand on their own', () => {
    expect(only('1. e4 !! e5 ? 2. Nf3 !? *')).toEqual(game({ san: ['e4', 'e5', 'Nf3'] }));
  });

  it('are read without the "e.p." after a capture in passing', () => {
    expect(only('1. e4 e6 2. e5 d5 3. exd6 e.p. Bxd6 *').san).toEqual([
      'e4',
      'e6',
      'e5',
      'd5',
      'exd6',
      'Bxd6',
    ]);
    expect(only('3. exd6e.p. Bxd6 4. dxc7e.p.! *')).toEqual(game({ san: ['exd6', 'Bxd6', 'dxc7'] }));
  });

  it.each([['O-O'], ['O-O-O'], ['0-0'], ['0-0-0'], ['O-O+'], ['0-0-0#']])(
    'keep castling as it is written: %s',
    (castle) => {
      expect(only(`1. ${castle} *`)).toEqual(game({ san: [castle] }));
    },
  );

  it.each([['e8=Q'], ['e8Q'], ['exd8=N+'], ['a1=R#'], ['bxa1B+']])(
    'keep a promotion as it is written: %s',
    (promotion) => {
      expect(only(`1. ${promotion} *`)).toEqual(game({ san: [promotion] }));
    },
  );

  it.each([['Nbd7'], ['R1e2'], ['Qh4xe1+'], ['exd5'], ['Kxf7'], ['Bb5+'], ['Qh7#'], ['a3']])(
    'keep a move as it is written: %s',
    (move) => {
      expect(only(`1. ${move} *`)).toEqual(game({ san: [move] }));
    },
  );

  it.each([['--'], ['Z0']])('stop at the null move %s, which makes the game bad', (nothing) => {
    expect(only(`1. e4 e5 2. ${nothing} Nc6 3. Nf3 1-0`)).toEqual(
      game({ san: ['e4', 'e5'], result: '1-0', bad: nothing }),
    );
  });

  it.each([
    ['xyz'],
    ['e9'],
    ['Pe4'],
    ['N@f3'],
    ['e2-e4'],
    ['o-o'],
    ['½-½'],
    ['+-'],
    ['Nf3,'],
    ['e4"'],
    ['1-0-1'],
  ])('stop at %s, which has not the shape of a move and makes the game bad', (word) => {
    expect(only(`1. e4 e5 2. ${word} Nc6 3. Nf3 0-1`)).toEqual(
      game({ san: ['e4', 'e5'], result: '0-1', bad: word }),
    );
  });
});

describe('a game that is bad', () => {
  it('says what was found first, and no more than 40 characters of it', () => {
    expect(only('1. e4 first second -- 1-0').bad).toBe('first');
    expect(only('1. e4 ' + 'x'.repeat(100) + ' *').bad).toBe('x'.repeat(40));
  });

  it('keeps what was found as text of its own, so that a bad game that is kept does not keep the file', () => {
    // Sixteen pieces of a megabyte, as a file is read: in each, a game with a word that is no move,
    // then lines the format hides.
    const held = heldBy(() => {
      const reader = new PgnReader();
      const found: (string | undefined)[] = [];
      for (let i = 0; i < 16; i++) {
        const hidden = Array.from({ length: 1023 }, (_, j) => `%${i} ${j}`.padEnd(1023, 'x') + '\n');
        const piece = `[Event "A"]\n\n1. e4 this-is-no-move-${i} e5 1-0\n${hidden.join('')}`;
        for (const g of reader.push(piece)) found.push(g.bad);
      }
      for (const g of reader.end()) found.push(g.bad);
      expect(found).toEqual(Array.from({ length: 16 }, (_, i) => `this-is-no-move-${i}`));
      return found;
    });
    expect(held).toBeLessThan(MB);
  });

  it('has its moves and its clocks up to that place and none from after it, and has its result', () => {
    const g = only('1. e4 {[%clk 0:01:00]} -- {[%clk 0:00:59]} 2. Nf3 {[%clk 0:00:58]} 2... Nc6 0-1');
    expect(g).toEqual(game({ san: ['e4'], clk: [6000], result: '0-1', bad: '--' }));
  });

  it('leaves the game after it as it is', () => {
    expect(readPgn('1. e4 -- e5 1-0\n1. d4 {[%clk 0:01:00]} d5 0-1')).toEqual([
      game({ san: ['e4'], result: '1-0', bad: '--' }),
      game({ san: ['d4', 'd5'], clk: [6000], result: '0-1' }),
    ]);
  });

  it('is one that goes on past 12,000 plies: it has the first 12,000, and the move after them is what was found', () => {
    // Knights out and back, with a clock after each move.
    const knights = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    const plies = (n: number): string =>
      Array.from(
        { length: n },
        (_, i) => `${i % 2 ? '' : `${i / 2 + 1}. `}${knights[i % 4]} {[%clk 0:01:00]}`,
      ).join(' ');
    expect(MAX_PLIES).toBe(12000);
    const long = only(`[Event "A"]\n\n${plies(MAX_PLIES)} 1/2-1/2`);
    expect(long.bad).toBeUndefined();
    expect([long.san.length, long.clk.length]).toEqual([MAX_PLIES, MAX_PLIES]);
    const longer = readPgn(`[Event "A"]\n\n${plies(MAX_PLIES + 50)} 1/2-1/2\n[Event "B"]\n\n1. d4 0-1\n`);
    expect(longer).toHaveLength(2);
    expect(longer[0].bad).toBe('Nf3');
    expect([longer[0].san.length, longer[0].clk.length, longer[0].result]).toEqual([
      MAX_PLIES,
      MAX_PLIES,
      '1/2-1/2',
    ]);
    expect(longer[1]).toEqual(game({ tags: { Event: 'B' }, san: ['d4'], result: '0-1' }));
  });
});

describe('clocks', () => {
  it('are read as chess.com writes them', () => {
    const g = only(
      '1. e4 {[%clk 0:02:59.9]} 1... e5 {[%clk 0:02:58.4]} 2. Nf3 {[%clk 0:02:55.1][%timestamp 28]} *',
    );
    expect(g.clk).toEqual([17990, 17840, 17510]);
  });

  it('are read as Lichess writes them, with or without an evaluation beside them', () => {
    const text =
      '1. e4 { [%clk 0:03:00] } 1... e5 { [%clk 0:03:00] } 2. Nf3 { [%eval 0.17] [%clk 0:02:58] } ' +
      '2... Nc6 { [%clk 0:02:57] [%eval #-3] } 3. Bb5 { A good move. [%clk 0:02:50] } *';
    expect(only(text).clk).toEqual([18000, 18000, 17800, 17700, 17000]);
  });

  it.each([
    ['0:00:00', 0],
    ['0:00:00.1', 10],
    ['0:00:09.87', 987],
    ['0:00:05.123', 512],
    ['0:04:59.9', 29990],
    ['1:23:45.6', 502560],
    ['9:59:59', 3599900],
    ['12:00:00', 4320000],
    ['100:00:00', 36000000],
  ])('are in hundredths of a second: %s is %d', (written, hundredths) => {
    expect(only(`1. e4 {[%clk ${written}]} *`).clk).toEqual([hundredths]);
  });

  it('are taken from whichever comment after the move has one', () => {
    const text =
      '1. e4 {[%emt 0:00:05]} {[%clk 0:02:55]} 1... e5 {[%clk 0:02:50]} {[%emt 0:00:10]} ' +
      '2. Nf3 {a thought} $1 {[%clk 0:02:40]} 2... Nc6 {[%emt 0:00:01]} *';
    const g = only(text);
    expect(g.clk).toEqual([17500, 17000, 16000]);
    // The time a move took is not a clock.
    expect(3 in g.clk).toBe(false);
  });

  it('are not read from a comment before the first move', () => {
    expect(only('{[%clk 0:05:00]} 1. e4 {[%clk 0:04:58]} *').clk).toEqual([29800]);
    expect(only('[Event "A"]\n\n{[%clk 0:05:00]} *').clk).toEqual([]);
  });

  it('leave a hole at a ply that has none', () => {
    const g = only('1. e4 {[%clk 0:05:00]} 1... e5 2. Nf3 {[%clk 0:04:50]} 2... Nc6 *');
    expect(g.clk).toHaveLength(3);
    expect(g.clk[0]).toBe(30000);
    expect(1 in g.clk).toBe(false);
    expect(g.clk[2]).toBe(29000);
    expect(only('1. e4 e5 *').clk).toStrictEqual([]);
  });

  it('are read when a program has broken the line inside the comment', () => {
    const g = only(
      '1. e4 {[%clk\n0:03:00]} 1... e5 {a long comment\nthat ends with a clock [%clk\r\n 0:02:59]\n} *',
    );
    expect(g.clk).toEqual([18000, 17900]);
  });

  it.each([
    ['[%clk 5:00]'],
    ['[%clk 300]'],
    ['[%clk 0:5:00]'],
    ['[%clk 0:05:0]'],
    ['[%clk 0:05:001]'],
    ['[%clk 0:05:00'],
    ['[%clk]'],
    ['%clk 0:05:00'],
    ['[%clock 0:05:00]'],
  ])('are not read from %s, which is not hours, minutes and seconds', (written) => {
    expect(only(`1. e4 {${written}} *`).clk).toEqual([]);
  });

  it('are not read from a comment that runs to the end of its line', () => {
    expect(only('1. e4 ; [%clk 0:03:00]\n*').clk).toEqual([]);
  });
});

describe('a Lichess export', () => {
  // Written by hand in the shape of Lichess's own export, with clocks, evaluations and the
  // comments and variations its analysis adds. Lichess puts the whole of the moves on one line.
  const tags = {
    Event: 'Rated Blitz game',
    Site: 'https://lichess.org/abcd1234',
    Date: '2024.03.05',
    White: 'synthetic_white',
    Black: 'synthetic_black',
    Result: '1-0',
    UTCDate: '2024.03.05',
    UTCTime: '18:30:07',
    WhiteElo: '1612',
    BlackElo: '1598',
    WhiteRatingDiff: '+6',
    BlackRatingDiff: '-6',
    Variant: 'Standard',
    TimeControl: '300+3',
    ECO: 'C23',
    Opening: "Bishop's Opening",
    Termination: 'Normal',
  };
  const movetext =
    '1. e4 { [%eval 0.17] [%clk 0:05:00] } 1... e5 { [%eval 0.19] [%clk 0:05:00] } ' +
    '2. Bc4 { [%eval -0.02] [%clk 0:05:01] } 2... Nc6 { [%eval 0.1] [%clk 0:05:02] } ' +
    '3. Qh5?! { (0.10 → -0.42) Inaccuracy. Nf3 was best. } { [%eval -0.42] [%clk 0:04:58] } (3. Nf3 Nf6 4. d3 Bc5) ' +
    '3... Nf6?? { (-0.42 → Mate in 1) Checkmate is now unavoidable. Qe7 was best. } { [%eval #1] [%clk 0:04:49] } ' +
    '(3... Qe7 4. Nf3 Nf6) 4. Qxf7# { [%clk 0:05:00] } 1-0';
  const text =
    Object.entries(tags)
      .map(([name, value]) => `[${name} "${value}"]`)
      .join('\n') +
    '\n\n' +
    movetext +
    '\n\n\n';

  it('is read: its tags, its moves without the analysis, its clocks and its result', () => {
    const g = only(text);
    expect(g).toStrictEqual({
      tags,
      san: ['e4', 'e5', 'Bc4', 'Nc6', 'Qh5', 'Nf6', 'Qxf7#'],
      clk: [30000, 30000, 30100, 30200, 29800, 28900, 30000],
      result: '1-0',
    });
    expect(Object.keys(g.tags)).toEqual(Object.keys(tags));
  });

  it('is read game after game, with the two blank lines Lichess puts after each', () => {
    const games = readPgn(text + text.replace('abcd1234', 'efgh5678') + text.replace('abcd1234', 'ijkl9012'));
    expect(games.map((g) => g.tags.Site)).toEqual([
      'https://lichess.org/abcd1234',
      'https://lichess.org/efgh5678',
      'https://lichess.org/ijkl9012',
    ]);
    for (const g of games) expect({ ...g, tags }).toEqual(only(text));
  });
});

describe('games as chess.com writes them', () => {
  const API = 'https://api.chess.com/pub';
  const f = FIXTURES[300];
  const o = { ...f, api: API, shift: 0 };
  const year = careerOf(f.spec);
  // Half of these are daily games of 2015, which the fixtures write as chess.com did then:
  // with no clocks, and with a number before White's moves only.
  const early = careerOf({
    ...f.spec,
    seed: 'pgn-file-2015',
    games: 80,
    end: Date.UTC(2015, 5, 1) / 1000,
    years: 0.4,
    dailyShare: 0.5,
  });
  const generated: ArchiveGame[] = [
    ...archiveMonths(year, o).flatMap((ym) => renderMonth(year, ym, o).games),
    ...archiveMonths(early, o).flatMap((ym) => renderMonth(early, ym, o).games),
  ];
  // And the archive written by hand, for clocks with holes, marks, comments, a game left
  // unfinished and a name with quotes in it that nothing escaped.
  const source = [...generated, ...awkwardGames(API).filter((g) => g.pgn !== undefined)];
  const pgns = source.map((g) => g.pgn!);
  // One file, as a download of many games is: each game ends its last line, and a blank line follows.
  const file = pgns.join('\n');
  const games = readPgn(file);

  /**
   * A game of the generator's, written as another program might write it. Nothing that a reader
   * should take notice of has changed: the numbers are spaced another way or left out, marks are
   * glued to moves, comments, variations and hidden lines stand between them, and lines are
   * broken anywhere there was a space, inside a clock comment too.
   */
  function rewritten(rng: Rng, pgn: string): string {
    const [head, movetext] = pgn.split('\n\n');
    const extras = [
      '$1',
      '$142',
      '{a remark, with [brackets] and 1. e4 in it}',
      '{over\ntwo lines}',
      '(1. d4 {[%clk 0:00:01]} d5 (1... Nf6 $2) 2. c4)',
      '(1... -- 2. Z0 1-0)',
      '; to the end of the line\n',
      '\n% a line for another program\n',
    ];
    let moves = '';
    for (const token of movetext.trim().split(' ')) {
      // In these games a move starts with a letter, and nothing else does.
      const move = /^[A-Za-z]/.test(token);
      const number = /^\d+\.+$/.test(token);
      let written = token;
      if (token.endsWith('...')) written = rng.pick([token, token, token.replace('...', '. ...'), '']);
      if (move && rng.chance(0.1)) written += rng.pick(['!', '?', '!!', '??', '!?', '?!']);
      moves += written;
      if (move && rng.chance(0.15)) moves += ' ' + rng.pick(extras);
      // A number may be hard against its move. Anything else is followed by space of some kind.
      moves +=
        number && written && rng.chance(0.3) ? '' : rng.pick([' ', ' ', ' ', '\n', '\r\n', '  ', '\t']);
    }
    const tags = head.split('\n');
    return (
      rng.pick([
        tags.join('\n') + '\n\n',
        tags.join('\n') + '\n',
        tags.join('\r\n') + '\r\n\r\n',
        tags.join(' ') + ' ',
        tags.map((tag) => tag.replace(' "', '"').replace(/^\[/, '[ ').replace(/\]$/, '\t]')).join(''),
      ]) + moves.trimEnd()
    );
  }
  const other = makeRng('pgn-file: other programs');
  // Each with what the program puts after a game: a blank line, a line end, or nothing at all.
  const others = generated.map((g) => rewritten(other, g.pgn!) + other.pick(['\n\n', '\n', '']));
  const rewrittenFile = others.join('');

  it('are read one for one, and none is bad', () => {
    expect(pgns.length).toBeGreaterThan(450);
    expect(games).toHaveLength(pgns.length);
    expect(games.filter((g) => g.bad !== undefined)).toEqual([]);
  });

  it('have every tag as it was written, in the order it was written', () => {
    games.forEach((g, i) => {
      const written: [string, string][] = [];
      for (const [, name, value] of pgns[i].split('\n\n')[0].matchAll(/^\[(\w+) "(.*)"\]$/gm))
        written.push([name, value]);
      expect(written.length).toBeGreaterThan(15);
      expect(Object.entries(g.tags)).toEqual(written);
    });
  });

  it('have the tags that the archive gives as fields of their own', () => {
    generated.forEach((a, i) => {
      const { tags } = games[i];
      expect(tags.White).toBe(a.white!.username);
      expect(tags.Black).toBe(a.black!.username);
      expect(tags.WhiteElo).toBe(String(a.white!.rating));
      expect(tags.BlackElo).toBe(String(a.black!.rating));
      expect(tags.TimeControl).toBe(a.time_control);
      expect(tags.Link).toBe(a.url);
      expect(tags.ECOUrl).toBe(a.eco);
    });
  });

  it('have the moves and the clocks that the reader of one game finds', () => {
    const seen = { everyPly: 0, somePlies: 0, noPly: 0 };
    games.forEach((g, i) => {
      const old = moves(pgns[i], true);
      expect(g.san).toEqual(old.san);
      expect(g.san).toHaveLength(old.n);
      // Seconds to a tenth there, hundredths of a second here. A hole there is a hole here.
      expect(g.clk).toStrictEqual(old.clk.map((s) => (s === undefined ? s : Math.round(s * 100))));
      const clocks = Object.keys(g.clk).length;
      if (clocks === g.san.length) seen.everyPly++;
      else if (clocks) seen.somePlies++;
      else seen.noPly++;
    });
    // The file has games of all three kinds.
    expect(seen.everyPly).toBeGreaterThan(300);
    expect(seen.somePlies).toBeGreaterThan(2);
    expect(seen.noPly).toBeGreaterThan(30);
  });

  it('have the result their moves end with', () => {
    games.forEach((g, i) => {
      expect(g.result).toBe(/(\S+)\n$/.exec(pgns[i])![1]);
    });
    // Which, in a career the generator wrote, is the result the archive gives beside the PGN.
    generated.forEach((a, i) => {
      const result = a.white!.result === 'win' ? '1-0' : a.black!.result === 'win' ? '0-1' : '1/2-1/2';
      expect(games[i].result).toBe(result);
    });
  });

  it('are read the same when another program has written them its own way', () => {
    // The file is not the one above: most of its games have something added.
    expect(rewrittenFile.length).toBeGreaterThan(file.length * 0.9);
    for (const added of ['$142', '{over\n', '(1... -- 2. Z0 1-0)', '; to the end', '\n% a line', '\t]['])
      expect(rewrittenFile.split(added).length).toBeGreaterThan(20);
    expect(readPgn(rewrittenFile)).toStrictEqual(games.slice(0, generated.length));
  });

  it('are read the same when the file is cut into pieces at random, small pieces and large', () => {
    const rng = makeRng('pgn-file: a download in pieces');
    // Three files: the download, the download with the line ends of Windows, and the other program's.
    const files = (every: number): [string, PgnGame[]][] => {
      const some = <T>(all: readonly T[]): T[] => all.filter((_, i) => i % every === 0);
      const download = some(pgns).join('\n');
      return [
        [download, some(games)],
        [withLineEnds(download, '\r\n'), some(games)],
        [some(others).join(''), some(games.slice(0, generated.length))],
      ];
    };
    const whole = files(1);
    // The smallest pieces are the slowest to feed, and get every eighth game: some of each kind.
    const part = files(8);
    for (const [text, expected] of [...whole, ...part]) expect(readPgn(text)).toStrictEqual(expected);
    // From pieces of a character or two to pieces that hold several games.
    for (const longest of [2, 7, 40, 300, 2500, 20000])
      for (const [i, [text, expected]] of (longest < 40 ? part : whole).entries())
        expect(fed(pieces(rng, text, longest)), `file ${i} in pieces of up to ${longest}`).toStrictEqual(
          expected,
        );
  });

  it('are read the same one character at a time', () => {
    // A quarter of a megabyte in a quarter of a million pieces: a reader that looked again at
    // what it already had, each time, would not finish this.
    const text = pgns.slice(0, 100).join('\n');
    expect(fed(text.split(''))).toStrictEqual(games.slice(0, 100));
  });
});

describe('a file cut into pieces at random', () => {
  it('gives the same games as the whole file, time after time', () => {
    const rng = makeRng('pgn-file: pieces');
    for (const end of ['\n', '\r\n', '\r']) {
      const text = withLineEnds(AWKWARD, end);
      const whole = readPgn(text);
      expect(whole).toEqual(AWKWARD_GAMES);
      for (let round = 0; round < 300; round++) {
        const parts = pieces(rng, text, [1, 2, 3, 5, 8, 13, 40, 200][round % 8]);
        expect(fed(parts), `in pieces of ${parts.map((p) => p.length).join(', ')}`).toStrictEqual(whole);
      }
    }
  });
});
