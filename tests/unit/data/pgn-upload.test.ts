// A PGN file as a source of games: whose games it holds, the name it is kept under, the months it
// fills, what it counts and what it refuses, and that it is read in this browser and sent nowhere.
// The files are written by hand, and read as the worker reads them, a megabyte at a time.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { MAX_FILE, readFile, type FileEnv, type FileRead } from '../../../src/data/pgn-upload.ts';
import { memoryStore, type Store } from '../../../src/data/store.ts';
import { watchedStore } from '../../support/stand-ins.ts';

const PIECE = 1024 * 1024;

interface Game {
  white: string;
  black: string;
  result?: string;
  /** "YYYY.MM.DD", or null for none. */
  date?: string | null;
  time?: string;
  /** When the game ended, as chess.com writes it: "YYYY.MM.DD HH:MM:SS". */
  ended?: string;
  variant?: string;
  moves?: string;
}

/** One game as chess.com exports it. */
function pgn(g: Game): string {
  const result = g.result ?? '1-0';
  const date = g.date === undefined ? '2026.11.05' : g.date;
  const tags: [string, string][] = [
    ['Event', 'Live Chess'],
    ['Site', 'Chess.com'],
  ];
  if (date) tags.push(['Date', date]);
  tags.push(['White', g.white], ['Black', g.black], ['Result', result]);
  if (date) tags.push(['UTCDate', date], ['UTCTime', g.time ?? '10:00:00']);
  if (g.variant) tags.push(['Variant', g.variant]);
  tags.push(['TimeControl', '300']);
  if (g.ended) {
    const [d, t] = g.ended.split(' ');
    tags.push(['EndDate', d], ['EndTime', t]);
  }
  const head = tags.map(([k, v]) => `[${k} "${v}"]`).join('\n');
  return `${head}\n\n${g.moves ?? '1. e4 e5 2. Nf3 Nc6 3. Bb5 a6'} ${result}\n\n`;
}

/** What readFile is given, as the worker gives it, with a store in memory. Writes down every piece read and every pause. */
function fileEnv(store: Store = memoryStore()): FileEnv & {
  store: Store;
  reads: [number, number][];
  breaths: number;
} {
  const env = {
    store,
    reads: [] as [number, number][],
    breaths: 0,
    now: () => Date.UTC(2026, 11, 13, 12),
    read: (file: Blob, start: number, end: number): Promise<ArrayBuffer> => {
      env.reads.push([start, end]);
      return file.slice(start, end).arrayBuffer();
    },
    breathe: (): Promise<void> => {
      env.breaths++;
      return Promise.resolve();
    },
  };
  return env;
}

/** Read a file to the end, with nothing stopping it. */
async function read(
  file: Blob,
  env = fileEnv(),
  name = 'my-games.pgn',
  progress: (share: number) => void = () => undefined,
): Promise<FileRead> {
  return readFile(file, name, env, new AbortController().signal, progress);
}

const ok = (r: FileRead): Extract<FileRead, { account: unknown }> => {
  if ('message' in r) throw new Error(r.message);
  return r;
};
const keyOf = (r: FileRead): string => `file:${ok(r).account.name}`;

/** Lines the PGN format hides ("%" first), making up `bytes` bytes, to push a file past the edge of a piece. */
function hidden(bytes: number): string {
  let text = '';
  while (bytes - text.length > 101) text += '%' + 'x'.repeat(98) + '\n';
  return text + '%' + 'x'.repeat(bytes - text.length - 2) + '\n';
}
const size = (text: string): number => new TextEncoder().encode(text).length;

describe('whose games a file holds', () => {
  it('is the name that plays in most of its games, spelt as most of them spell it', async () => {
    // Someone plays in three games, spelt "Someone" in two of them. Ann and Bob play in two each.
    const file = new Blob([
      pgn({ white: 'someone', black: 'Ann' }),
      pgn({ white: 'Bob', black: 'Someone', result: '0-1' }),
      pgn({ white: 'Someone', black: 'Cy' }),
      pgn({ white: 'Ann', black: 'Bob' }),
    ]);
    const r = ok(await read(file));
    expect(r.player).toBe('Someone');
    expect(r.games).toBe(3);
  });

  it('is the name that comes first in the file when two play in as many games', async () => {
    const first = ok(
      await read(new Blob([pgn({ white: 'Ann', black: 'Bob' }), pgn({ white: 'Bob', black: 'Ann' })])),
    );
    expect(first.player).toBe('Ann');
    const second = ok(
      await read(new Blob([pgn({ white: 'Bob', black: 'Ann' }), pgn({ white: 'Ann', black: 'Bob' })])),
    );
    expect(second.player).toBe('Bob');
  });

  it('is never "?", which names nobody, and is read without the spaces around it', async () => {
    const r = ok(
      await read(
        new Blob([
          pgn({ white: ' Someone ', black: '?' }),
          pgn({ white: '?', black: 'Someone', result: '0-1' }),
          pgn({ white: '?', black: 'Ann' }),
        ]),
      ),
    );
    expect(r.player).toBe('Someone');
    expect(r.games).toBe(2);
  });
});

describe('the name a file is kept under', () => {
  const text = pgn({ white: 'Someone', black: 'Jürgen' });

  it('is 16 hex digits made from its bytes alone, the same whenever the same bytes are read and whatever the file is called', async () => {
    const one = ok(await read(new Blob([text]), fileEnv(), 'games.pgn'));
    const two = ok(await read(new Blob([text]), fileEnv(), 'the same games, renamed.pgn'));
    expect(one.account).toEqual({ site: 'file', name: expect.stringMatching(/^[0-9a-f]{16}$/) as string });
    expect(two.account).toEqual(one.account);
  });

  it('does not change from one release to the next, so that a link to a report of a file keeps working', async () => {
    // Worked out apart from the site's code, by another program that follows the comment in
    // pgn-upload.ts: cyrb53's two hashes over the bytes, the size mixed into the first.
    expect(size(text)).toBe(211);
    expect(ok(await read(new Blob([text]))).account.name).toBe('1f09c04d47e770d7');
  });

  it('changes when one byte of the file does, and when the file grows by one', async () => {
    const others = [
      text.replace('10:00:00', '10:00:01'),
      text.replace('Bb5 a6', 'Bb5 a5'),
      text.replace('a6 1-0', 'a6  1-0'),
    ];
    expect(others.map(size)).toEqual([211, 211, 212]);
    const names = [text, ...others].map(async (t) => ok(await read(new Blob([t]))).account.name);
    expect(new Set(await Promise.all(names)).size).toBe(4);
  });

  it('keeps the same months when the same file is read twice', async () => {
    const env = fileEnv();
    const file = new Blob([text, pgn({ white: 'Someone', black: 'Ann', date: '2026.10.02' })]);
    const one = await read(file, env);
    const months = await env.store.months(keyOf(one));
    const two = await read(file, env, 'again.pgn');
    expect(keyOf(two)).toBe(keyOf(one));
    expect(await env.store.months(keyOf(two))).toEqual(months);
  });
});

describe('the games a file gives', () => {
  it('are the player’s, kept by the month they ended in, every month finished and dated by the reading', async () => {
    const env = fileEnv();
    const file = new Blob([
      pgn({ white: 'Someone', black: 'Ann', date: '2026.11.20' }),
      // Begun on the last evening of October, ended in November.
      pgn({
        white: 'Bob',
        black: 'Someone',
        result: '0-1',
        date: '2026.10.31',
        time: '23:58:00',
        ended: '2026.11.01 00:05:00',
      }),
      pgn({ white: 'Someone', black: 'Cy', date: '2026.10.02', result: '1/2-1/2' }),
    ]);
    const r = ok(await read(file, env));
    expect(r.games).toBe(3);
    const months = await env.store.months(keyOf(r));
    expect([...months.keys()]).toEqual(['2026/10', '2026/11']);
    for (const m of months.values()) expect([m.done, m.at]).toEqual([true, env.now()]);
    expect(months.get('2026/10')!.g.map((g) => g.r)).toEqual([0.5]);
    // In November, in the order they ended: the game against Bob, then the one against Ann.
    expect(months.get('2026/11')!.g.map((g) => [g.c, g.r])).toEqual([
      ['b', 1],
      ['w', 1],
    ]);
    const details = await env.store.details(keyOf(r), ['2026/11']);
    expect(details.get('2026/11')!.map((d) => d.o)).toEqual(['Bob', 'Ann']);
  });

  it('leave out variants and games that cannot be read, counted once in the newest month, and other people’s games, counted with the file', async () => {
    const env = fileEnv();
    const file = new Blob([
      pgn({ white: 'Someone', black: 'Ann', date: '2026.10.02' }),
      pgn({ white: 'Someone', black: 'Bob', date: '2026.11.20' }),
      pgn({ white: 'Someone', black: 'Cy', date: '2026.10.03', variant: 'Chess960' }),
      // A null move, which no game of chess has.
      pgn({ white: 'Someone', black: 'Dee', date: '2026.10.04', moves: '1. e4 -- 2. d4' }),
      pgn({ white: 'Someone', black: 'Eve', date: null }),
      // Not over, so neither kept nor counted.
      pgn({ white: 'Someone', black: 'Fay', date: '2026.10.05', result: '*' }),
      pgn({ white: 'Gus', black: 'Hal', date: '2026.10.06' }),
      pgn({ white: 'Ivy', black: 'Jo', date: '2026.10.07' }),
    ]);
    const r = ok(await read(file, env));
    expect(r.games).toBe(2);
    const months = await env.store.months(keyOf(r));
    expect(months.get('2026/10')).toMatchObject({ v: 0, x: 0 });
    expect(months.get('2026/11')).toMatchObject({ v: 1, x: 2 });
    expect(((await env.store.account(keyOf(r)))?.plan as { other: number }).other).toBe(2);
  });

  it('are kept with the file’s name, its size and the player, so that a reload can show them before reading anything', async () => {
    const env = fileEnv();
    const text = pgn({ white: 'Someone', black: 'Ann' });
    const r = await read(new Blob([text]), env, 'my-games.pgn');
    expect(await env.store.account(keyOf(r))).toEqual({
      profile: { username: 'Someone', name: 'my-games.pgn' },
      at: env.now(),
      plan: { file: 'my-games.pgn', size: size(text), other: 0 },
    });
  });

  it('are counted all the same when the browser cannot keep them', async () => {
    const store = watchedStore(undefined, { put: true, putAccount: true });
    const r = ok(await read(new Blob([pgn({ white: 'Someone', black: 'Ann' })]), fileEnv(store)));
    expect(r.games).toBe(1);
    expect(store.puts).toEqual([`${keyOf(r)}|2026/11`, keyOf(r)]);
  });
});

describe('reading a megabyte at a time', () => {
  it('reads a game that the edge of a megabyte cuts in two, even inside a letter of two bytes, as one game', async () => {
    const game = pgn({ white: 'Someone', black: 'Jürgen' });
    // The "ü" is two bytes. The first is the last byte of the first megabyte.
    const before = size(game.slice(0, game.indexOf('ü')));
    const file = new Blob([hidden(PIECE - 1 - before), game]);
    const env = fileEnv();
    const r = ok(await read(file, env));
    expect(env.reads).toEqual([
      [0, PIECE],
      [PIECE, file.size],
      [0, PIECE],
      [PIECE, file.size],
    ]);
    expect(r.games).toBe(1);
    const details = await env.store.details(keyOf(r), ['2026/11']);
    expect(details.get('2026/11')!.map((d) => d.o)).toEqual(['Jürgen']);
  });

  it('tells how far it has got: the first reading fills the first half, the second the second half', async () => {
    const file = new Blob([hidden(PIECE * 2 + PIECE / 2), pgn({ white: 'Someone', black: 'Ann' })]);
    const shares: number[] = [];
    await read(file, fileEnv(), 'big.pgn', (x) => shares.push(x));
    const n = file.size;
    expect(shares).toEqual([
      PIECE / n / 2,
      (2 * PIECE) / n / 2,
      0.5,
      0.5 + PIECE / n / 2,
      0.5 + (2 * PIECE) / n / 2,
      1,
    ]);
  });

  it('lets the worker hear a message after every megabyte, in both readings', async () => {
    const env = fileEnv();
    await read(new Blob([hidden(PIECE * 2 + PIECE / 2), pgn({ white: 'Someone', black: 'Ann' })]), env);
    expect(env.breaths).toBe(6);
  });

  it('stops before the next megabyte when told to, and keeps nothing', async () => {
    const store = watchedStore();
    const env = fileEnv(store);
    const stop = new AbortController();
    env.breathe = () => {
      stop.abort();
      return Promise.resolve();
    };
    const file = new Blob([hidden(PIECE * 2), pgn({ white: 'Someone', black: 'Ann' })]);
    const reading = readFile(file, 'big.pgn', env, stop.signal, () => undefined);
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(env.reads).toEqual([[0, PIECE]]);
    expect(store.puts).toEqual([]);
  });

  it('stops when told in the pause after the last megabyte too, so that a small file can be stopped in its second reading', async () => {
    // A file of less than a megabyte pauses twice, once after each reading. The second pause is
    // the only moment the worker can hear a "stop" in the second reading.
    const store = watchedStore();
    const env = fileEnv(store);
    const stop = new AbortController();
    env.breathe = () => {
      if (++env.breaths === 2) stop.abort();
      return Promise.resolve();
    };
    const file = new Blob([pgn({ white: 'Someone', black: 'Ann' })]);
    const reading = readFile(file, 'small.pgn', env, stop.signal, () => undefined);
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(store.puts).toEqual([]);
  });
});

describe('a file it will not read', () => {
  it('is one over 200 MB, refused before a byte of it is read; one of 200 MB is read', async () => {
    expect(MAX_FILE).toBe(200 * 1024 * 1024);
    const env = fileEnv();
    const big = { size: MAX_FILE + 1 } as Blob;
    expect(await read(big, env)).toEqual({
      message: 'That file is over 200 MB, which is more than this page reads.',
    });
    expect(env.reads).toEqual([]);
    // A file of exactly the limit is read: the reading is stopped once it has begun.
    const stop = new AbortController();
    const reading = readFile(
      { size: MAX_FILE } as Blob,
      'limit.pgn',
      {
        ...env,
        read: () => {
          stop.abort();
          return Promise.resolve(new ArrayBuffer(0));
        },
      },
      stop.signal,
      () => undefined,
    );
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
  });

  it('is an empty file, or one with no game in it', async () => {
    expect(await read(new Blob([]))).toEqual({ message: 'That file is empty.' });
    for (const text of ['   \n\n', '; a comment and nothing else\n', '{a comment}\n1-0\n'])
      expect(await read(new Blob([text]))).toEqual({
        message:
          'That file has no games in it that this page can read. It reads PGN, the format chess sites export.',
      });
  });

  it('is one whose games name no players', async () => {
    for (const text of ['[Event "Casual game"]\n\n1. e4 e5 1-0\n', 'Some words that are not PGN\n'])
      expect(await read(new Blob([text]))).toEqual({
        message: "The games in that file don't name their players, so there is no telling whose they are.",
      });
  });

  it('is one with none of the player’s finished games of standard chess', async () => {
    const file = new Blob([
      pgn({ white: 'Someone', black: 'Ann', variant: 'Chess960' }),
      pgn({ white: 'Someone', black: 'Bob', result: '*' }),
    ]);
    expect(await read(file)).toEqual({
      message: "None of the games in that file could be read as Someone's finished games of standard chess.",
    });
  });
});

describe('privacy', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it('reads a file without sending a single request: its games go to the browser’s own store and nowhere else', async () => {
    const sent = vi.fn(() => {
      throw new Error('A request was made.');
    });
    vi.stubGlobal('fetch', sent);
    vi.stubGlobal('XMLHttpRequest', sent);
    vi.stubGlobal('WebSocket', sent);
    vi.stubGlobal('EventSource', sent);
    vi.stubGlobal('navigator', { sendBeacon: sent });
    const env = fileEnv();
    const r = ok(await read(new Blob([pgn({ white: 'Someone', black: 'Ann' })]), env));
    expect(sent).not.toHaveBeenCalled();
    expect((await env.store.months(keyOf(r))).size).toBe(1);
  });
});
