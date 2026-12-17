// A PGN file as a source: read in this browser, never sent anywhere. The file is read twice, in
// pieces of a megabyte. The first reading finds whose games they are (the name that plays in most
// of them), names the file by what is in it, and counts each name's games in every month. The
// second turns that player's games into records, and keeps each month in the store in the pause
// after its last game. What the reading holds at once is then a piece of text and the months whose
// games are not all in yet: in a file in order of date, as both sites export one, a month or two of
// games. A file whose months are mixed from end to end holds more of them, at worst all of its
// player's games until the end. The games are kept by month like an account's, so a reload, or the
// file added to another account, finds them in the store.

import { PgnReader, type PgnGame } from '../core/pgn-file.ts';
import { fromPgn, pgnEnd } from '../core/record.ts';
import type { GameDetail, GameRecord } from '../core/types.ts';
import type { Account } from './accounts.ts';
import { monthOf } from './months.ts';
import type { Store } from './store.ts';
import { inOrder } from './source.ts';

export interface FileEnv {
  store: Pick<Store, 'put' | 'putAccount' | 'account' | 'drop'>;
  now(): number;
  /** The bytes from `start` up to `end` of a file. */
  read(file: Blob, start: number, end: number): Promise<ArrayBuffer>;
  /** Let the worker hear a message between two pieces: a "stop", say. */
  breathe(): Promise<void>;
}

/** What is kept about a file besides its games. */
export interface FilePlan {
  file: string;
  size: number;
  /** Games in the file played by someone else. */
  other: number;
}

/** The largest file read. */
export const MAX_FILE = 200 * 1024 * 1024;
const PIECE = 1 << 20;

/** A running hash of bytes, as 16 hex digits: two 32-bit hashes, mixed at the end, after cyrb53 (public domain). */
class Hasher {
  private a = 0xdeadbeef;
  private b = 0x41c6ce57;
  add(bytes: Uint8Array): void {
    let { a, b } = this;
    for (const byte of bytes) {
      a = Math.imul(a ^ byte, 2654435761);
      b = Math.imul(b ^ byte, 1597334677);
    }
    this.a = a;
    this.b = b;
  }
  hex(size: number): string {
    let a = this.a ^ size;
    let b = this.b;
    a = Math.imul(a ^ (a >>> 16), 2246822507) ^ Math.imul(b ^ (b >>> 13), 3266489909);
    b = Math.imul(b ^ (b >>> 16), 2246822507) ^ Math.imul(a ^ (a >>> 13), 3266489909);
    return (a >>> 0).toString(16).padStart(8, '0') + (b >>> 0).toString(16).padStart(8, '0');
  }
}

const stopIf = (signal: AbortSignal): void => {
  if (signal.aborted) throw new DOMException('The reading was stopped.', 'AbortError');
};

/**
 * Every game in the file, in order, read in pieces. Rejects with an AbortError when stopped. In the
 * pause after each piece, once a "stop" has had its chance, `between` is waited for.
 */
async function eachGame(
  file: Blob,
  env: FileEnv,
  signal: AbortSignal,
  onGame: (g: PgnGame) => void,
  onBytes: (bytes: Uint8Array, upTo: number) => void,
  between: () => Promise<void> = () => Promise.resolve(),
): Promise<void> {
  const reader = new PgnReader();
  const decoder = new TextDecoder();
  for (let at = 0; at < file.size; at += PIECE) {
    stopIf(signal);
    await between();
    stopIf(signal);
    const bytes = new Uint8Array(await env.read(file, at, Math.min(file.size, at + PIECE)));
    onBytes(bytes, Math.min(file.size, at + PIECE));
    for (const g of reader.push(decoder.decode(bytes, { stream: true }))) onGame(g);
    await env.breathe();
  }
  // A "stop" heard in the pause after the last piece counts too: for a file of under a megabyte,
  // that pause is the only one in the second reading.
  stopIf(signal);
  for (const g of reader.push(decoder.decode())) onGame(g);
  for (const g of reader.end()) onGame(g);
}

/**
 * Whether what the reader gave is a game: it has tags or moves. Text that is no game's, a line of
 * notes say, comes from the reader as a game with neither, and is passed over.
 */
const isGame = (g: PgnGame): boolean => g.san.length > 0 || Object.keys(g.tags).length > 0;

/** The names on the two sides of a game, as spelt: none for a side whose name is missing or "?". */
function spelt(g: PgnGame): string[] {
  const out: string[] = [];
  for (const side of ['White', 'Black']) {
    const name = (g.tags[side] || '').trim();
    if (name && name !== '?') out.push(name);
  }
  return out;
}

/** The players of a game, in lower case, each once. */
function players(g: PgnGame): string[] {
  const lows = spelt(g).map((name) => name.toLowerCase());
  return lows.length === 2 && lows[0] === lows[1] ? [lows[0]] : lows;
}

/** The month a game ended in, as its record has it, or '' for a game with no date. */
function endedIn(g: PgnGame): string {
  const t = pgnEnd(g);
  return t === null ? '' : monthOf(t);
}

/**
 * Counts by key, the first key held without a map. A file names thousands of players, nearly all of
 * them with one spelling and in one month, and a map for each would take most of what the first
 * reading holds.
 */
class Tally {
  private first = '';
  private n = 0;
  private more: Map<string, number> | null = null;
  add(key: string): void {
    if (this.more) this.more.set(key, (this.more.get(key) || 0) + 1);
    else if (!this.n || key === this.first) {
      this.first = key;
      this.n++;
    } else
      this.more = new Map([
        [this.first, this.n],
        [key, 1],
      ]);
  }
  /** Every key and its count, in the order the keys came. */
  all(): Map<string, number> {
    return this.more || new Map(this.n ? [[this.first, this.n]] : []);
  }
}

/**
 * The readings of a file under way in this worker, by the key its games are kept under. A reading
 * that is stopped takes away what it kept only while it is the newest reading of its file: the
 * visitor may have chosen the same file again, and the newer reading keeps the same months.
 */
const latest = new Map<string, object>();

export type FileRead = { account: Account; player: string; games: number } | { message: string };

/**
 * Read a file and keep its games. `name` is the file's name, shown in the report. `progress` is
 * told how far the reading has got, from 0 to 1.
 */
export async function readFile(
  file: Blob,
  name: string,
  env: FileEnv,
  signal: AbortSignal,
  progress: (share: number) => void,
): Promise<FileRead> {
  if (!file.size) return { message: 'That file is empty.' };
  if (file.size > MAX_FILE)
    return { message: 'That file is over 200 MB, which is more than this page reads.' };

  // The first reading: who plays in the most games, what the file is, and how many games each
  // player has in each month, a game counted once in the month it ended in.
  const hasher = new Hasher();
  const plays = new Map<string, { n: number; as: Tally; months: Tally }>();
  let total = 0;
  await eachGame(
    file,
    env,
    signal,
    (g) => {
      if (!isGame(g)) return;
      total++;
      for (const name of spelt(g)) {
        const low = name.toLowerCase();
        let p = plays.get(low);
        if (!p) plays.set(low, (p = { n: 0, as: new Tally(), months: new Tally() }));
        p.n++;
        p.as.add(name);
      }
      const ym = endedIn(g);
      if (ym) for (const low of players(g)) plays.get(low)!.months.add(ym);
    },
    (bytes, upTo) => {
      hasher.add(bytes);
      progress(upTo / file.size / 2);
    },
  );
  if (!total)
    return {
      message:
        'That file has no games in it that this page can read. It reads PGN, the format chess sites export.',
    };
  let me = '';
  let most = 0;
  for (const [low, p] of plays)
    if (p.n > most) {
      me = low;
      most = p.n;
    }
  if (!me)
    return {
      message: "The games in that file don't name their players, so there is no telling whose they are.",
    };
  const spellings = [...plays.get(me)!.as.all()].sort((a, b) => b[1] - a[1]);
  const player = spellings[0][0];
  // The player's games still to come in each month. Everyone else's counts are let go.
  const due = plays.get(me)!.months.all();
  plays.clear();
  const account: Account = { site: 'file', name: hasher.hex(file.size) };
  const key = `file:${account.name}`;

  // The second reading: the player's games, by the month they ended in. A month is kept once its
  // last game has been read, except the newest of those, which is kept back so that the games left
  // out can be counted in it at the end, as they are in an account's newest month.
  const at = env.now();
  const held = new Map<string, { g: GameRecord[]; d: GameDetail[] }>();
  let complete: string[] = [];
  let newest = '';
  let v = 0;
  let x = 0;
  let other = 0;
  let kept = 0;
  const put = async (ym: string, counts: boolean): Promise<void> => {
    const m = held.get(ym)!;
    held.delete(ym);
    const sorted = inOrder(m.g, m.d);
    const entry = { g: sorted.g, v: counts ? v : 0, x: counts ? x : 0, done: true, at };
    await env.store.put(key, ym, entry, sorted.d).catch(() => undefined);
  };
  const keepComplete = async (): Promise<void> => {
    const yms = complete;
    complete = [];
    for (const ym of yms) {
      // A month with none of the player's games kept, only variants say, has nothing to keep.
      if (!held.has(ym)) continue;
      if (ym > newest) {
        const before = newest;
        newest = ym;
        if (before) await put(before, false);
      } else await put(ym, false);
    }
  };

  const mine = {};
  latest.set(key, mine);
  const keptBefore = await env.store.account(key).catch(() => undefined);
  try {
    await eachGame(
      file,
      env,
      signal,
      (g) => {
        if (!isGame(g)) return;
        const k = fromPgn(g, me);
        if (k === 'other') {
          other++;
          return;
        }
        if (k === 'variant') v++;
        else if (k === 'unreadable' || k === 'undated') x++;
        else if (typeof k !== 'string') {
          const ym = monthOf(k.rec.t);
          let m = held.get(ym);
          if (!m) held.set(ym, (m = { g: [], d: [] }));
          m.g.push(k.rec);
          m.d.push(k.det);
          kept++;
        }
        // The first reading counted this game in its month for each of its players, by the same
        // two functions, so the player's count goes down by one here, whatever became of the game.
        const ym = endedIn(g);
        if (!ym || !players(g).includes(me)) return;
        const left = (due.get(ym) || 0) - 1;
        if (left > 0) due.set(ym, left);
        else {
          due.delete(ym);
          complete.push(ym);
        }
      },
      (_bytes, upTo) => progress(0.5 + upTo / file.size / 2),
      keepComplete,
    );
    if (!kept)
      return {
        message: `None of the games in that file could be read as ${player}'s finished games of standard chess.`,
      };
    // Every month is complete by now. Those not kept yet are kept oldest first, and the games
    // left out are counted once, in the newest.
    const rest = [...held.keys()].sort();
    for (const ym of rest) await put(ym, ym === rest[rest.length - 1]);
    const plan: FilePlan = { file: name, size: file.size, other };
    await env.store.putAccount(key, { profile: { username: player, name }, at, plan }).catch(() => undefined);
    return { account, player, games: kept };
  } catch (err) {
    // A file kept before keeps what it had: what this reading kept of it was the same. Of a file
    // that is new, nothing is left behind.
    if (!keptBefore && latest.get(key) === mine) await env.store.drop([key]).catch(() => undefined);
    throw err;
  } finally {
    if (latest.get(key) === mine) latest.delete(key);
  }
}
