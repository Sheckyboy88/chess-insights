// A PGN file as a source: read in this browser, never sent anywhere. The file is read twice, in
// pieces of a megabyte: once to find whose games they are (the name that plays in most of them)
// and to name the file by what is in it, and once to turn each of that player's games into a
// record. Holding every game of a 40 MB file between the two would take far more memory than
// reading it again does. The games are kept by month like an account's, so a reload, or the
// file added to another account, finds them in the store.

import { PgnReader, type PgnGame } from '../core/pgn-file.ts';
import { fromPgn } from '../core/record.ts';
import type { GameDetail, GameRecord } from '../core/types.ts';
import type { Account } from './accounts.ts';
import { monthOf } from './months.ts';
import type { MonthEntry, Store } from './store.ts';
import { inOrder } from './source.ts';

export interface FileEnv {
  store: Pick<Store, 'put' | 'putAccount'>;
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

/** Every game in the file, in order, read in pieces. Rejects with an AbortError when stopped. */
async function eachGame(
  file: Blob,
  env: FileEnv,
  signal: AbortSignal,
  onGame: (g: PgnGame) => void,
  onBytes: (bytes: Uint8Array, upTo: number) => void,
): Promise<void> {
  const reader = new PgnReader();
  const decoder = new TextDecoder();
  for (let at = 0; at < file.size; at += PIECE) {
    if (signal.aborted) throw new DOMException('The reading was stopped.', 'AbortError');
    const bytes = new Uint8Array(await env.read(file, at, Math.min(file.size, at + PIECE)));
    onBytes(bytes, Math.min(file.size, at + PIECE));
    for (const g of reader.push(decoder.decode(bytes, { stream: true }))) onGame(g);
    await env.breathe();
  }
  // A "stop" heard in the pause after the last piece counts too: for a file of under a megabyte,
  // that pause is the only one in the second reading.
  if (signal.aborted) throw new DOMException('The reading was stopped.', 'AbortError');
  for (const g of reader.push(decoder.decode())) onGame(g);
  for (const g of reader.end()) onGame(g);
}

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

  // The first reading: who plays in the most games, and what the file is.
  const hasher = new Hasher();
  const plays = new Map<string, { n: number; as: Map<string, number> }>();
  let total = 0;
  await eachGame(
    file,
    env,
    signal,
    (g) => {
      total++;
      for (const side of ['White', 'Black']) {
        const spelt = (g.tags[side] || '').trim();
        if (!spelt || spelt === '?') continue;
        const low = spelt.toLowerCase();
        let p = plays.get(low);
        if (!p) plays.set(low, (p = { n: 0, as: new Map() }));
        p.n++;
        p.as.set(spelt, (p.as.get(spelt) || 0) + 1);
      }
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
  const spellings = [...plays.get(me)!.as].sort((a, b) => b[1] - a[1]);
  const player = spellings[0][0];
  const account: Account = { site: 'file', name: hasher.hex(file.size) };
  const key = `file:${account.name}`;

  // The second reading: the player's games, by the month they ended in.
  const months = new Map<string, { g: GameRecord[]; d: GameDetail[] }>();
  let v = 0;
  let x = 0;
  let other = 0;
  let kept = 0;
  await eachGame(
    file,
    env,
    signal,
    (g) => {
      const k = fromPgn(g, me);
      if (k === 'variant') v++;
      else if (k === 'unreadable' || k === 'undated') x++;
      else if (k === 'other') other++;
      else if (typeof k !== 'string') {
        const ym = monthOf(k.rec.t);
        let m = months.get(ym);
        if (!m) months.set(ym, (m = { g: [], d: [] }));
        m.g.push(k.rec);
        m.d.push(k.det);
        kept++;
      }
    },
    (_bytes, upTo) => progress(0.5 + upTo / file.size / 2),
  );
  if (!kept)
    return {
      message: `None of the games in that file could be read as ${player}'s finished games of standard chess.`,
    };
  const at = env.now();
  const yms = [...months.keys()].sort();
  for (const ym of yms) {
    const m = months.get(ym)!;
    const sorted = inOrder(m.g, m.d);
    // The games left out are counted once, in the newest month.
    const newest = ym === yms[yms.length - 1];
    const entry: MonthEntry = { g: sorted.g, v: newest ? v : 0, x: newest ? x : 0, done: true, at };
    await env.store.put(key, ym, entry, sorted.d).catch(() => undefined);
  }
  const plan: FilePlan = { file: name, size: file.size, other };
  await env.store.putAccount(key, { profile: { username: player, name }, at, plan }).catch(() => undefined);
  return { account, player, games: kept };
}
