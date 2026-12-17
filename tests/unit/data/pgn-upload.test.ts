// A PGN file as a source of games: whose games it holds, the name it is kept under, the months it
// fills, what it counts and what it refuses, what it holds in memory while it reads, and that it
// is read in this browser and sent nowhere. The files are written by hand or from the fixtures,
// and read as the worker reads them, a megabyte at a time.

import { afterEach, describe, expect, it, vi } from 'vitest';
import { readPgn } from '../../../src/core/pgn-file.ts';
import { fromPgn } from '../../../src/core/record.ts';
import type { GameDetail, GameRecord } from '../../../src/core/types.ts';
import { monthOf } from '../../../src/data/months.ts';
import { MAX_FILE, readFile, type FileEnv, type FileRead } from '../../../src/data/pgn-upload.ts';
import { inOrder } from '../../../src/data/source.ts';
import { memoryStore, type Store } from '../../../src/data/store.ts';
import { renderGame, type RenderOptions } from '../../../src/fixtures/render.ts';
import { FIXTURES, careerOf } from '../../../src/fixtures/standard.ts';
import { MB, heapNow } from '../../support/memory.ts';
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

  it('leave out a line of text that is no game, which is not counted as a game someone else played', async () => {
    const env = fileEnv();
    const file = new Blob([
      'Downloaded from the club website.\n\n',
      pgn({ white: 'Someone', black: 'Ann', date: '2026.10.02' }),
      'eggs, milk\n\n',
      pgn({ white: 'Someone', black: 'Bob', date: '2026.11.20' }),
      pgn({ white: 'Gus', black: 'Hal', date: '2026.10.06' }),
    ]);
    const r = ok(await read(file, env));
    expect(r.games).toBe(2);
    const months = await env.store.months(keyOf(r));
    expect(months.get('2026/11')).toMatchObject({ v: 0, x: 0 });
    expect(((await env.store.account(keyOf(r)))?.plan as { other: number }).other).toBe(1);
  });

  it('count a game of more than 12,000 plies with the games that cannot be read, and keep none of it', async () => {
    const knights = ['Nf3', 'Nf6', 'Ng1', 'Ng8'];
    const plies = (n: number): string =>
      Array.from({ length: n }, (_, i) => `${i % 2 ? '' : `${i / 2 + 1}. `}${knights[i % 4]}`).join(' ');
    const env = fileEnv();
    const file = new Blob([
      pgn({ white: 'Someone', black: 'Ann', date: '2026.10.02', result: '1/2-1/2', moves: plies(12000) }),
      pgn({ white: 'Someone', black: 'Bob', date: '2026.11.20', result: '1/2-1/2', moves: plies(12001) }),
    ]);
    const r = ok(await read(file, env));
    expect(r.games).toBe(1);
    const months = await env.store.months(keyOf(r));
    expect([...months.keys()]).toEqual(['2026/10']);
    expect(months.get('2026/10')).toMatchObject({ v: 0, x: 1 });
    expect(months.get('2026/10')!.g[0].n).toBe(12000);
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

  it('stops between two megabytes of one game that goes on for several', async () => {
    const env = fileEnv();
    const stop = new AbortController();
    // The second reading's first pause: the first reading paused after each of its three megabytes.
    env.breathe = () => {
      if (++env.breaths === 4) stop.abort();
      return Promise.resolve();
    };
    const reading = readFile(
      new Blob([knightsFor(2.5 * PIECE)]),
      'long.pgn',
      env,
      stop.signal,
      () => undefined,
    );
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(env.reads.slice(3)).toEqual([[0, PIECE]]);
  });

  it('reads one game that goes on for megabytes to its end, and counts it with the games that cannot be read', async () => {
    // About 300,000 plies. Played through, it would hold the reading up for a second or more.
    const env = fileEnv();
    expect(await read(new Blob([knightsFor(1.2 * PIECE)]), env)).toEqual({
      message: "None of the games in that file could be read as Someone's finished games of standard chess.",
    });
    expect(env.reads).toHaveLength(4);
  });
});

/** One of the player's games, a draw of knights going back and forth, written over at least `bytes` bytes. */
function knightsFor(bytes: number): string {
  const moves: string[] = [];
  let written = 0;
  for (let i = 0; written < bytes; i++) {
    const line = `${2 * i + 1}. Nf3 Nf6 ${2 * i + 2}. Ng1 Ng8\n`;
    moves.push(line);
    written += line.length;
  }
  return pgn({ white: 'Someone', black: 'Ann', result: '1/2-1/2', moves: moves.join('') });
}

/** The fixtures' games as chess.com writes them in a PGN file. */
const AS_CHESS_COM: Omit<RenderOptions, 'user' | 'username'> = {
  api: 'https://api.chess.com/pub',
  shift: 0,
  naming: 'fixture',
};

type Order = 'oldest first' | 'newest first' | 'in no order' | 'before another player’s';

/**
 * A fixture's career as one PGN file, its games in an order. "before another player’s": as it is,
 * then the first two thirds of the same career under another name, so that the other player's games
 * come after the player's in every month. With `pad`, a run of hidden lines that many bytes long
 * after every 25 games, so that a small career spans several megabytes.
 */
function careerFile(size: 300 | 3000, order: Order, pad = 0): string {
  const f = FIXTURES[size];
  const games = careerOf(f.spec).games;
  const written = (user: string, username: string, n = games.length): string[] =>
    games.slice(0, n).map((g) => renderGame(g, { ...AS_CHESS_COM, user, username }).pgn + '\n\n');
  let parts = written(f.user, f.username);
  if (order === 'newest first') parts.reverse();
  if (order === 'in no order') {
    let seed = 12345;
    for (let i = parts.length - 1; i > 0; i--) {
      seed = (Math.imul(seed, 1103515245) + 12345) >>> 0;
      const j = Math.floor((seed / 2 ** 32) * (i + 1));
      [parts[i], parts[j]] = [parts[j], parts[i]];
    }
  }
  if (order === 'before another player’s')
    parts = parts.concat(written('someone-else', 'Someone-Else', Math.floor((games.length * 2) / 3)));
  return parts.map((p, i) => (pad && i % 25 === 24 ? p + hidden(pad) : p)).join('');
}

interface KeptMonth {
  g: GameRecord[];
  d: GameDetail[];
  v: number;
  x: number;
}

/**
 * What a file should keep, worked out apart from the reading: the whole text read at once, the
 * player's games put in the month they ended in and in the order they ended, and the variants and
 * the games that cannot be read counted in the newest month.
 */
function wholeFile(text: string, me: string): Map<string, KeptMonth> {
  const months = new Map<string, { g: GameRecord[]; d: GameDetail[] }>();
  let v = 0;
  let x = 0;
  for (const game of readPgn(text)) {
    const k = fromPgn(game, me);
    if (k === 'variant') v++;
    else if (k === 'unreadable' || k === 'undated') x++;
    else if (typeof k !== 'string') {
      const ym = monthOf(k.rec.t);
      const m = months.get(ym) ?? { g: [], d: [] };
      months.set(ym, m);
      m.g.push(k.rec);
      m.d.push(k.det);
    }
  }
  const yms = [...months.keys()].sort();
  const newest = yms[yms.length - 1];
  return new Map(
    yms.map((ym) => {
      const { g, d } = inOrder(months.get(ym)!.g, months.get(ym)!.d);
      return [ym, { g, d, v: ym === newest ? v : 0, x: ym === newest ? x : 0 }];
    }),
  );
}

/** What the store holds of a file: every month with its details and counts, and whether each is finished. */
async function keptOf(
  store: Store,
  key: string,
): Promise<{ months: Map<string, KeptMonth>; done: boolean[] }> {
  const months = await store.months(key);
  const details = await store.details(key, [...months.keys()]);
  return {
    months: new Map([...months].map(([ym, m]) => [ym, { g: m.g, d: details.get(ym)!, v: m.v, x: m.x }])),
    done: [...months.values()].map((m) => m.done),
  };
}

/** Three of Someone's games, one in each of these months, each followed by a megabyte the format hides. */
const threeMonths = (days: string[]): Blob =>
  new Blob(days.flatMap((date) => [pgn({ white: 'Someone', black: 'Ann', date }), hidden(PIECE)]));

describe('what a reading holds, and when it keeps a month', () => {
  it('keeps the same months as the whole file read at once would, whatever order its games come in', async () => {
    for (const order of ['oldest first', 'newest first', 'in no order', 'before another player’s'] as const) {
      const text = careerFile(300, order, PIECE / 4);
      const env = fileEnv();
      const r = ok(await read(new Blob([text]), env));
      expect(r.player, order).toBe(FIXTURES[300].username);
      const { months, done } = await keptOf(env.store, keyOf(r));
      const whole = wholeFile(text, FIXTURES[300].user);
      expect(months.size, order).toBeGreaterThan(8);
      expect(months, order).toEqual(whole);
      expect(done.every(Boolean), order).toBe(true);
      expect(r.games, order).toBe([...whole.values()].reduce((n, m) => n + m.g.length, 0));
    }
  });

  it('keeps each month in the pause after its last game, while the rest of the file is still to be read, and the newest month last', async () => {
    for (const [days, second] of [
      [
        ['2026.09.05', '2026.10.05', '2026.11.05'],
        ['read 0', 'read 1', 'put 2026/09', 'read 2', 'put 2026/10', 'read 3', 'put 2026/11', 'account'],
      ],
      [
        ['2026.11.05', '2026.10.05', '2026.09.05'],
        ['read 0', 'read 1', 'put 2026/10', 'read 2', 'put 2026/09', 'read 3', 'put 2026/11', 'account'],
      ],
    ]) {
      const store = watchedStore();
      const env = fileEnv(store);
      const events: string[] = [];
      env.read = (file, start, end) => {
        events.push(`read ${start / PIECE}`);
        return file.slice(start, end).arrayBuffer();
      };
      const put = store.put.bind(store);
      store.put = (a, ym, m, d) => {
        events.push(`put ${ym}`);
        return put(a, ym, m, d);
      };
      const putAccount = store.putAccount.bind(store);
      store.putAccount = (a, entry) => {
        events.push('account');
        return putAccount(a, entry);
      };
      ok(await read(threeMonths(days), env));
      expect(events).toEqual(['read 0', 'read 1', 'read 2', 'read 3', ...second]);
    }
  });

  it('holds a month or two of games whenever it keeps one, and not every game: the 3,000-game fixture in order of date, either way, holds under 3.5 MB', async () => {
    // Before, every game was held until the end of the second reading: 44 MB for this file of
    // 7.6 MB, and 6 to 7 MB even once the games were made of strings of their own. Now 1.5 MB.
    for (const order of ['newest first', 'before another player’s'] as const) {
      const file = new Blob([careerFile(3000, order)]);
      let most = 0;
      let puts = 0;
      const base = heapNow();
      // A store that keeps nothing in this heap, as IndexedDB keeps nothing in the worker's.
      const store = {
        put: () => {
          puts++;
          most = Math.max(most, heapNow() - base);
          return Promise.resolve();
        },
        putAccount: () => Promise.resolve(),
        account: () => Promise.resolve(undefined),
        drop: () => Promise.resolve(),
      };
      const r = ok(
        await readFile(
          file,
          'games.pgn',
          { ...fileEnv(), store },
          new AbortController().signal,
          () => undefined,
        ),
      );
      expect(r.games, order).toBeGreaterThan(2500);
      expect(puts, order).toBeGreaterThan(40);
      expect(most, order).toBeLessThan(3.5 * MB);
    }
  }, 60_000);

  it('keeps nothing of a file it is stopped in, though it had begun to keep its months', async () => {
    const file = threeMonths(['2026.09.05', '2026.10.05', '2026.11.05']);
    const key = keyOf(await read(file));
    const store = watchedStore();
    const stop = new AbortController();
    const put = store.put.bind(store);
    store.put = async (a, ym, m, d) => {
      await put(a, ym, m, d);
      stop.abort();
    };
    const reading = readFile(file, 'three.pgn', fileEnv(store), stop.signal, () => undefined);
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(store.puts).toEqual([`${key}|2026/09`]);
    expect((await store.months(key)).size).toBe(0);
    expect(await store.account(key)).toBeUndefined();
  });

  it('leaves a file it has kept as it was when it is read again and stopped part of the way', async () => {
    const file = threeMonths(['2026.09.05', '2026.10.05', '2026.11.05']);
    const store = watchedStore();
    const key = keyOf(await read(file, fileEnv(store)));
    const before = [await keptOf(store, key), await store.account(key)];
    const stop = new AbortController();
    const put = store.put.bind(store);
    store.put = async (a, ym, m, d) => {
      await put(a, ym, m, d);
      stop.abort();
    };
    const reading = readFile(file, 'three.pgn', fileEnv(store), stop.signal, () => undefined);
    await expect(reading).rejects.toMatchObject({ name: 'AbortError' });
    expect(store.puts).toEqual([`${key}|2026/09`, `${key}|2026/10`, `${key}|2026/11`, key, `${key}|2026/09`]);
    expect([await keptOf(store, key), await store.account(key)]).toEqual(before);
  });

  it('does not take away what a newer reading of the same file keeps, when it is stopped after that reading has begun', async () => {
    const file = threeMonths(['2026.09.05', '2026.10.05', '2026.11.05']);
    const store = memoryStore();
    // The first reading is held at its third megabyte, after it has kept September.
    let release = (): void => undefined;
    const held = new Promise<void>((go) => (release = go));
    let atThird = (): void => undefined;
    const third = new Promise<void>((there) => (atThird = there));
    const first = fileEnv(store);
    let reads = 0;
    first.read = async (f, start, end) => {
      if (++reads === 7) {
        atThird();
        await held;
      }
      return f.slice(start, end).arrayBuffer();
    };
    const stop = new AbortController();
    const stopped = readFile(file, 'three.pgn', first, stop.signal, () => undefined);
    await third;
    // The visitor stops it and chooses the same file again. The second reading ends before the
    // first has heard that it was stopped.
    stop.abort();
    const key = keyOf(await read(file, fileEnv(store)));
    const second = await keptOf(store, key);
    release();
    await expect(stopped).rejects.toMatchObject({ name: 'AbortError' });
    expect(await keptOf(store, key)).toEqual(second);
    expect([...second.months.keys()]).toEqual(['2026/09', '2026/10', '2026/11']);
    expect(await store.account(key)).toBeDefined();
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

  it('is one with no chess in it at all, which has no games, and not games that name no players', async () => {
    for (const text of [
      'Shopping: eggs, milk.\nCall the club about Tuesday.\n',
      'Some words that are not PGN\n',
      'eggs 1-0\n',
    ])
      expect(await read(new Blob([text]))).toEqual({
        message:
          'That file has no games in it that this page can read. It reads PGN, the format chess sites export.',
      });
  });

  it('is one whose games name no players', async () => {
    for (const text of ['[Event "Casual game"]\n\n1. e4 e5 1-0\n', '1. e4 e5 1-0\n'])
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
