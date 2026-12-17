// A stand-in for Lichess's API. One function takes a request and gives back what Lichess
// would: a player's profile, the export of a player's games as a stream of JSON lines or as
// PGN, the steps of signing in, or one of the ways a request fails. It serves tests and the
// development server, so that nothing here or there ever sends Lichess a request.
//
//   GET    /api/user/{name}         the public profile
//   GET    /api/games/user/{name}   the player's games, newest first
//   GET    /oauth                   the consent screen: answered with the redirect that follows it
//   POST   /api/token               an authorisation code exchanged for a token
//   DELETE /api/token               the token given up
//   GET    /api/account             the profile of whoever the token belongs to
//
// The mock has a clock of its own, `now`, which stands still until a test moves it. A game
// that begins after `now` is not there yet, and one that has begun and not ended is still
// being played. So a test can load a career, let time pass, and load what has happened since.
//
// The export honours `since`, `until`, `max`, `rated`, `perfType`, `color`, `ongoing`,
// `finished`, `sort`, `moves`, `tags`, `clocks`, `opening`, `accuracy`, `lastFen` and
// `pgnInJson`. It accepts `vs`, `analysed`, `evals`, `division`, `literate` and anything else,
// and takes no notice of them: every game comes back whatever they say.
//
// What it leaves out: it answers no preflight request, it does not hold a reader to one
// request at a time, and it does not keep the moves of a game still being played a few
// seconds behind, as Lichess does.

import type {
  LichessError,
  LichessOAuthError,
  LichessPerfType,
  LichessToken,
  LichessUser,
} from '../core/lichess-types.ts';
import type { Career, SimGame } from './career.ts';
import {
  lichessPerf,
  lichessTimes,
  renderLichessGame,
  renderLichessPgn,
  renderLichessUser,
  type LichessIdentity,
  type LichessOptions,
} from './lichess.ts';
import { makeRng } from './prng.ts';

export interface LichessRequest {
  method: 'GET' | 'POST' | 'DELETE';
  /** Absolute URL, or path with query. */
  url: string;
  /** Names are matched without regard to case. */
  headers?: Record<string, string>;
  body?: string;
}

export interface LichessReply {
  status: number;
  /** Names are in lower case. */
  headers: Record<string, string>;
  body: string;
  /** The connection drops after this body has been sent: the stream ends in an error, not cleanly. */
  cut?: boolean;
  /**
   * On the export of games: the most games a second Lichess sends such a stream at. 25 with no
   * token, 30 with one, 60 when the games are the token owner's own. The mock hands the whole
   * body over at once. Whoever serves it may pace it by this.
   */
  gamesPerSecond?: number;
}

/** A way a request can go wrong. */
export type LichessFault =
  /** The reply never comes: fetch rejects. */
  | 'network'
  /** A status code. 429 comes with Lichess's words. Anything else comes with a page that is not JSON. */
  | number
  /**
   * The export starts, and the connection drops once this many games have been sent. With
   * `midLine`, it drops halfway through the next game, as a real connection is free to. A
   * stream that has no more games than this ends as it should. On a request that is not for
   * games, the connection drops before anything is sent.
   */
  | { cutAfter: number; midLine?: boolean };

/** What a request asks about a player. */
export type LichessAsk = 'user' | 'games' | 'account';

/** A career, who its player is on Lichess, and what should go wrong. */
export interface LichessPlayer extends LichessIdentity {
  career: Career;
  /** Seconds added to every time. */
  shift?: number;
  /** Make a request fail. `attempt` counts this player's requests of the same kind, from 1. */
  fault?: (what: LichessAsk, attempt: number) => LichessFault | null;
  /** The account is closed: its profile says so and nothing else, and its games are not found. */
  closed?: boolean;
  /**
   * This many of the newest games are still being played when the mock's clock starts. They
   * end one after another, PLAYING_ENDS_EVERY apart, the newest first. So for a while an older
   * game is still going after a newer one has ended, and when it does end it turns up in the
   * export behind games a reader already has.
   */
  playing?: number;
}

export interface MockLichessOptions {
  /**
   * Where the mock's clock starts, in milliseconds. Left out, it starts at the moment the
   * last of the players' games ended.
   */
  now?: number;
  /**
   * Leave out a game whose `createdAt` equals `since`. Lichess's documentation does not say
   * whether such a game is included, so a reader has to be right both ways.
   */
  sinceExclusive?: boolean;
  /** The same for a game whose `createdAt` equals `until`. */
  untilExclusive?: boolean;
  /** One more clock reading than plies for a game that ended in the middle of a turn: see lichess.ts. */
  finalClock?: boolean;
  /** The player says no at the consent screen. */
  refuse?: boolean;
}

export interface MockLichess {
  (req: LichessRequest): LichessReply | 'network';
  /** Every request it has been sent, in order. */
  readonly requests: readonly LichessRequest[];
  /** The mock's clock, in milliseconds. Set it to let time pass. */
  now: number;
  /** Whether the player says no at the consent screen. */
  refuse: boolean;
}

/**
 * How long after the mock's clock starts the first of a player's `playing` games ends, and how
 * long after that each of the others does.
 */
export const PLAYING_ENDS_EVERY = 10 * 60 * 1000;

/**
 * The three things Lichess's documentation leaves open, each read the other way from the way
 * the mock reads it when nothing is said: a game that began at the very millisecond of `since`
 * or of `until` is left out, and a game that ended in the middle of a turn has one more clock
 * reading than plies. As far as Lichess's source code is remembered here, this is what Lichess
 * does, and no machine this was written on could ask it. So a reader should pass its tests
 * against a mock made without these options and against one made with them.
 */
export const OTHER_READING: Readonly<MockLichessOptions> = {
  sinceExclusive: true,
  untilExclusive: true,
  finalClock: true,
};

const SHA_K = [
  0x428a2f98, 0x71374491, 0xb5c0fbcf, 0xe9b5dba5, 0x3956c25b, 0x59f111f1, 0x923f82a4, 0xab1c5ed5, 0xd807aa98,
  0x12835b01, 0x243185be, 0x550c7dc3, 0x72be5d74, 0x80deb1fe, 0x9bdc06a7, 0xc19bf174, 0xe49b69c1, 0xefbe4786,
  0x0fc19dc6, 0x240ca1cc, 0x2de92c6f, 0x4a7484aa, 0x5cb0a9dc, 0x76f988da, 0x983e5152, 0xa831c66d, 0xb00327c8,
  0xbf597fc7, 0xc6e00bf3, 0xd5a79147, 0x06ca6351, 0x14292967, 0x27b70a85, 0x2e1b2138, 0x4d2c6dfc, 0x53380d13,
  0x650a7354, 0x766a0abb, 0x81c2c92e, 0x92722c85, 0xa2bfe8a1, 0xa81a664b, 0xc24b8b70, 0xc76c51a3, 0xd192e819,
  0xd6990624, 0xf40e3585, 0x106aa070, 0x19a4c116, 0x1e376c08, 0x2748774c, 0x34b0bcb5, 0x391c0cb3, 0x4ed8aa4a,
  0x5b9cca4f, 0x682e6ff3, 0x748f82ee, 0x78a5636f, 0x84c87814, 0x8cc70208, 0x90befffa, 0xa4506ceb, 0xbef9a3f7,
  0xc67178f2,
];
const rotr = (x: number, n: number): number => (x >>> n) | (x << (32 - n));

/**
 * SHA-256 of some bytes, as 32 bytes. Written out here because the fixtures are pure: they
 * may not use the browser's own, which answers later and not at once.
 */
export function sha256(bytes: readonly number[]): number[] {
  const h = [0x6a09e667, 0xbb67ae85, 0x3c6ef372, 0xa54ff53a, 0x510e527f, 0x9b05688c, 0x1f83d9ab, 0x5be0cd19];
  // The message, a one bit, zeros up to 8 bytes short of a block, and the length in bits.
  const m = [...bytes, 0x80];
  while (m.length % 64 !== 56) m.push(0);
  const bits = bytes.length * 8;
  for (const word of [Math.floor(bits / 2 ** 32), bits])
    m.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
  const w = new Array<number>(64);
  for (let at = 0; at < m.length; at += 64) {
    for (let t = 0; t < 16; t++)
      w[t] = (m[at + 4 * t] << 24) | (m[at + 4 * t + 1] << 16) | (m[at + 4 * t + 2] << 8) | m[at + 4 * t + 3];
    for (let t = 16; t < 64; t++) {
      const s0 = rotr(w[t - 15], 7) ^ rotr(w[t - 15], 18) ^ (w[t - 15] >>> 3);
      const s1 = rotr(w[t - 2], 17) ^ rotr(w[t - 2], 19) ^ (w[t - 2] >>> 10);
      w[t] = (w[t - 16] + s0 + w[t - 7] + s1) | 0;
    }
    let [a, b, c, d, e, f, g, k] = h;
    for (let t = 0; t < 64; t++) {
      const t1 = (k + (rotr(e, 6) ^ rotr(e, 11) ^ rotr(e, 25)) + ((e & f) ^ (~e & g)) + SHA_K[t] + w[t]) | 0;
      const t2 = ((rotr(a, 2) ^ rotr(a, 13) ^ rotr(a, 22)) + ((a & b) ^ (a & c) ^ (b & c))) | 0;
      k = g;
      g = f;
      f = e;
      e = (d + t1) | 0;
      d = c;
      c = b;
      b = a;
      a = (t1 + t2) | 0;
    }
    [a, b, c, d, e, f, g, k].forEach((x, i) => (h[i] = (h[i] + x) | 0));
  }
  const out: number[] = [];
  for (const word of h) out.push((word >>> 24) & 255, (word >>> 16) & 255, (word >>> 8) & 255, word & 255);
  return out;
}

const BASE64URL = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-_';
/** Bytes in the base64 that is safe in an address: "-" and "_" for "+" and "/", and no padding. */
export function base64url(bytes: readonly number[]): string {
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const two = i + 1 < bytes.length;
    const three = i + 2 < bytes.length;
    const n = (bytes[i] << 16) | ((two ? bytes[i + 1] : 0) << 8) | (three ? bytes[i + 2] : 0);
    out += BASE64URL[n >> 18] + BASE64URL[(n >> 12) & 63];
    if (two) out += BASE64URL[(n >> 6) & 63];
    if (three) out += BASE64URL[n & 63];
  }
  return out;
}

/** A string as the bytes UTF-8 gives it. */
export function utf8(text: string): number[] {
  const out: number[] = [];
  for (const char of text) {
    const c = char.codePointAt(0)!;
    if (c < 0x80) out.push(c);
    else if (c < 0x800) out.push(0xc0 | (c >> 6), 0x80 | (c & 63));
    else if (c < 0x10000) out.push(0xe0 | (c >> 12), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
    else out.push(0xf0 | (c >> 18), 0x80 | ((c >> 12) & 63), 0x80 | ((c >> 6) & 63), 0x80 | (c & 63));
  }
  return out;
}

/** The `code_challenge` that goes with a `code_verifier`: BASE64URL(SHA256(verifier)). */
export const pkceChallenge = (verifier: string): string => base64url(sha256(utf8(verifier)));

const CORS = { 'access-control-allow-origin': '*' };
const json = (
  status: number,
  data: LichessUser | LichessToken | LichessOAuthError | LichessError,
): LichessReply => ({
  status,
  headers: { 'content-type': 'application/json', ...CORS },
  body: JSON.stringify(data),
});
/** A page for a person to read, where Lichess has nothing that a program could. */
const page = (status: number, says: string): LichessReply => ({
  status,
  headers: { 'content-type': 'text/html', ...CORS },
  body: `<html>\n<head><title>${says}</title></head>\n<body><h1>${says}</h1></body>\n</html>\n`,
});
// The words of these errors are from memory of Lichess's source code, which no machine this
// was written on could check. A reader should go by the status alone.
const notFound = (): LichessReply => json(404, { error: 'Not found' });
/** A request that needs a token and has none. */
const noHeader = (): LichessReply => json(401, { error: 'Missing authorization header' });
/** A token that does not work: never given, or given up. */
const noToken = (): LichessReply => json(401, { error: 'No such token' });

function failed(f: LichessFault): LichessReply | 'network' {
  if (typeof f !== 'number') return 'network';
  if (f === 429) return json(429, { error: 'Too many requests. Try again later.' });
  // What a server in front of an application sends when the application does not answer:
  // a page, which a reader that expects JSON cannot read.
  return page(f, String(f));
}

const TRUE = new Set(['true', '1', 'yes', 'on']);
const FALSE = new Set(['false', '0', 'no', 'off']);
const SECRET_CHARS = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';

/** One game of a player, with what the export orders and filters by. */
interface Listed {
  g: SimGame;
  createdAt: number;
  endsAt: number;
  perf: LichessPerfType;
}

interface Account {
  p: LichessPlayer;
  /** What every answer about this player is written with. */
  o: LichessOptions;
  /** Every game, in the order they began. */
  games: Listed[];
  /** The games whose end `playing` has put off. They are written afresh each time. */
  putOff: Set<number>;
  attempts: Map<LichessAsk, number>;
}

// A game that has ended is written once for the whole process and shared by every mock that
// serves the same career in the same way, as mock-api.ts shares its months. A test may ask
// for a career of 20,000 games many times over.
const written = new WeakMap<Career, Map<string, (string | undefined)[]>>();

/**
 * `base` is the address the mock stands in for, without a trailing slash: "https://lichess.org",
 * or wherever a development server puts it. Its path is where requests are expected, and the
 * whole of it appears in the addresses the mock hands out.
 */
export function createMockLichess(
  base: string,
  players: readonly LichessPlayer[],
  options: MockLichessOptions = {},
): MockLichess {
  const site = base.replace(/\/$/, '');
  const root = new URL(site, 'http://localhost').pathname.replace(/\/$/, '');
  const accounts = new Map<string, Account>();
  for (const p of players) {
    const o: LichessOptions = {
      id: p.id,
      username: p.username,
      title: p.title,
      site,
      shift: p.shift ?? 0,
      finalClock: options.finalClock,
    };
    const games = p.career.games
      .map((g): Listed => ({ g, ...lichessTimes(g, o), perf: lichessPerf(g) }))
      .sort((a, b) => a.createdAt - b.createdAt || a.g.index - b.g.index);
    accounts.set(p.id.toLowerCase(), { p, o, games, putOff: new Set(), attempts: new Map() });
  }
  let now =
    options.now ??
    [...accounts.values()].reduce((latest, a) => a.games.reduce((l, x) => Math.max(l, x.endsAt), latest), 0);
  for (const a of accounts.values()) {
    if (!a.p.playing) continue;
    const begun = a.games.filter((x) => x.createdAt <= now);
    const ends = new Map<number, number>();
    for (let k = 1; k <= a.p.playing && k <= begun.length; k++) {
      const x = begun[begun.length - k];
      x.endsAt = Math.max(x.endsAt, now + k * PLAYING_ENDS_EVERY);
      ends.set(x.g.index, x.endsAt);
      a.putOff.add(x.g.index);
    }
    a.o = { ...a.o, ends };
  }

  const requests: LichessRequest[] = [];
  let refuse = !!options.refuse;
  /** Authorisation codes that have been handed out and not yet exchanged. */
  const codes = new Map<string, { client: string; redirect: string; challenge: string; user: string }>();
  /** Tokens that work, and whose each is. */
  const tokens = new Map<string, string>();
  const secrets = makeRng(`mock-lichess:${site}`);
  /** A code or a token: Lichess's prefix, then 32 letters and digits. The same ones on every run. */
  const secret = (prefix: string): string => {
    let text = prefix;
    for (let i = 0; i < 32; i++) text += SECRET_CHARS[secrets.int(SECRET_CHARS.length)];
    return text;
  };

  /**
   * The consent screen. The mock has no screen, so it answers with where the screen would send
   * the browser once the player has said yes or no. A request with something wrong in it is sent
   * back too, with the error in the address, which is where Lichess's documentation puts a failure.
   */
  const authorise = (q: URLSearchParams): LichessReply => {
    const client = q.get('client_id');
    const redirect = q.get('redirect_uri');
    // Without these two there is nowhere to send the browser back to, and all Lichess can do is say so.
    if (!client) return page(400, 'client_id required');
    if (!redirect) return page(400, 'redirect_uri required');
    let back: URL;
    try {
      back = new URL(redirect);
    } catch {
      return page(400, 'redirect_uri invalid');
    }
    const type = q.get('response_type');
    const method = q.get('code_challenge_method');
    const challenge = q.get('code_challenge');
    // The player who signs in: the one the request hints at, or else the first.
    const who = accounts.get((q.get('username') ?? '').toLowerCase()) ?? [...accounts.values()][0];
    // Anything else that is wrong goes back to the application, as the player's "no" does.
    const fail = (error: string, description: string): void => {
      back.searchParams.set('error', error);
      back.searchParams.set('error_description', description);
    };
    if (!type) fail('invalid_request', 'response_type required');
    else if (type !== 'code') fail('unsupported_response_type', 'supported response types: code');
    else if (!method) fail('invalid_request', 'code_challenge_method required');
    else if (method !== 'S256') fail('invalid_request', 'supported code challenge methods: S256');
    else if (!challenge) fail('invalid_request', 'code_challenge required');
    else if (refuse || !who) fail('access_denied', 'user cancelled authorization');
    else {
      const code = secret('liu_');
      codes.set(code, { client, redirect, challenge, user: who.p.id.toLowerCase() });
      back.searchParams.set('code', code);
    }
    const state = q.get('state');
    if (state !== null) back.searchParams.set('state', state);
    return { status: 302, headers: { location: back.toString(), ...CORS }, body: '' };
  };

  /** An authorisation code exchanged for a token. */
  const exchange = (body: string): LichessReply => {
    const form = new URLSearchParams(body);
    const refused = (error: string, description: string): LichessReply =>
      json(400, { error, error_description: description });
    const grant = form.get('grant_type');
    const code = form.get('code');
    const verifier = form.get('code_verifier');
    const redirect = form.get('redirect_uri');
    const client = form.get('client_id');
    if (!grant) return refused('invalid_request', 'grant_type required');
    if (grant !== 'authorization_code') return refused('unsupported_grant_type', 'grant_type not supported');
    if (!code) return refused('invalid_request', 'code required');
    if (!verifier) return refused('invalid_request', 'code_verifier required');
    // RFC 7636 asks for 43 to 128 letters, digits, "-", ".", "_" and "~". Whether Lichess holds a
    // verifier to that is not known here. The mock does, so that a reader that passes is in the right.
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier))
      return refused('invalid_request', 'code_verifier must be 43 to 128 unreserved characters');
    if (!redirect) return refused('invalid_request', 'redirect_uri required');
    if (!client) return refused('invalid_request', 'client_id required');
    const pending = codes.get(code);
    // A code is good for one attempt, whether or not the attempt succeeds.
    codes.delete(code);
    if (!pending) return refused('invalid_grant', 'authorization code invalid, expired or already used');
    if (pending.redirect !== redirect)
      return refused('invalid_grant', 'authorization code was issued for a different redirect_uri');
    if (pending.client !== client)
      return refused('invalid_grant', 'authorization code was issued for a different client_id');
    if (pkceChallenge(verifier) !== pending.challenge)
      return refused('invalid_grant', 'hash of code_verifier does not match code_challenge');
    const token = secret('lio_');
    tokens.set(token, pending.user);
    return json(200, { token_type: 'Bearer', access_token: token, expires_in: 31535999 });
  };

  /** One game as it goes into the body of an export: a line of JSON, or a PGN and two empty lines. */
  const unit = (a: Account, x: Listed, o: LichessOptions, ndjson: boolean, key: string): string => {
    const write = (): string =>
      ndjson ? JSON.stringify(renderLichessGame(x.g, o)) + '\n' : renderLichessPgn(x.g, o) + '\n\n';
    // Only a game that has ended, and ended when the career says, reads the same whenever it is asked for.
    if (now < x.endsAt || a.putOff.has(x.g.index)) return write();
    let kept = written.get(a.p.career);
    if (!kept) written.set(a.p.career, (kept = new Map<string, (string | undefined)[]>()));
    let units = kept.get(key);
    if (!units) kept.set(key, (units = []));
    return (units[x.g.index] ??= write());
  };

  /** The export of a player's games. */
  const exported = (
    a: Account,
    q: URLSearchParams,
    ndjson: boolean,
    gamesPerSecond: number,
    fault: LichessFault | null,
  ): LichessReply => {
    /** A switch as the request sets it, or null where it does not. */
    const choice = (name: string): boolean | null => {
      const v = q.get(name) ?? '';
      return TRUE.has(v) ? true : FALSE.has(v) ? false : null;
    };
    const flag = (name: string, otherwise: boolean): boolean => choice(name) ?? otherwise;
    const whole = (name: string): number | undefined => {
      const v = q.get(name) ?? '';
      return /^\d+$/.test(v) ? Number(v) : undefined;
    };
    const since = whole('since');
    const until = whole('until');
    const max = whole('max');
    const rated = choice('rated');
    const perfs = q.get('perfType') ? new Set((q.get('perfType') ?? '').split(',')) : null;
    const color = q.get('color') === 'white' ? 'w' : q.get('color') === 'black' ? 'b' : null;
    const ongoing = flag('ongoing', false);
    const finished = flag('finished', true);
    let list = a.games.filter(
      (x) =>
        // A game that has not begun is not there yet.
        x.createdAt <= now &&
        (now < x.endsAt ? ongoing : finished) &&
        (since === undefined || (options.sinceExclusive ? x.createdAt > since : x.createdAt >= since)) &&
        (until === undefined || (options.untilExclusive ? x.createdAt < until : x.createdAt <= until)) &&
        (rated === null || x.g.rated === rated) &&
        (perfs === null || perfs.has(x.perf)) &&
        (color === null || x.g.color === color),
    );
    if (q.get('sort') !== 'dateAsc') list.reverse();
    if (max) list = list.slice(0, max);

    const o: LichessOptions = {
      ...a.o,
      now,
      moves: flag('moves', true),
      tags: flag('tags', true),
      clocks: flag('clocks', false),
      opening: flag('opening', false),
      accuracy: flag('accuracy', false),
      lastFen: flag('lastFen', false),
      pgnInJson: flag('pgnInJson', false),
    };
    const key = JSON.stringify([
      ndjson,
      o.site,
      o.shift,
      o.id,
      o.username,
      o.title ?? null,
      !!o.finalClock,
      o.moves,
      o.tags,
      o.clocks,
      o.opening,
      o.accuracy,
      o.lastFen,
      o.pgnInJson,
    ]);
    const cut = typeof fault === 'object' && fault !== null && list.length > fault.cutAfter ? fault : null;
    let body = '';
    for (const x of cut ? list.slice(0, cut.cutAfter) : list) body += unit(a, x, o, ndjson, key);
    if (cut?.midLine) {
      const next = unit(a, list[cut.cutAfter], o, ndjson, key);
      body += next.slice(0, Math.floor(next.length / 2));
    }
    return {
      status: 200,
      headers: { 'content-type': ndjson ? 'application/x-ndjson' : 'application/x-chess-pgn', ...CORS },
      body,
      ...(cut ? { cut: true } : {}),
      gamesPerSecond,
    };
  };

  const profile = (a: Account): LichessReply =>
    json(
      200,
      a.p.closed
        ? { id: a.o.id, username: a.o.username, disabled: true }
        : renderLichessUser(a.p.career, { ...a.o, now }),
    );

  /** What the player's `fault` says of this request, counting it. */
  const faultOf = (a: Account, what: LichessAsk): LichessFault | null => {
    const attempt = (a.attempts.get(what) ?? 0) + 1;
    a.attempts.set(what, attempt);
    return a.p.fault?.(what, attempt) ?? null;
  };

  const handle = (req: LichessRequest): LichessReply | 'network' => {
    requests.push({ ...req, ...(req.headers ? { headers: { ...req.headers } } : {}) });
    const header = (name: string): string | undefined => {
      for (const [k, v] of Object.entries(req.headers ?? {})) if (k.toLowerCase() === name) return v;
      return undefined;
    };
    const url = new URL(req.url, 'http://localhost');
    const path = url.pathname.startsWith(root + '/') ? url.pathname.slice(root.length) : url.pathname;
    if (req.method === 'GET' && path === '/oauth') return authorise(url.searchParams);
    if (req.method === 'POST' && path === '/api/token') return exchange(req.body ?? '');

    // Everything else may come with a token, and a token that does not work is refused whatever it is for.
    const authorization = header('authorization');
    const token = /^Bearer\s+(\S+)$/i.exec(authorization?.trim() ?? '')?.[1];
    const signedIn = token === undefined ? undefined : tokens.get(token);
    if (authorization !== undefined && signedIn === undefined) return noToken();
    if (req.method === 'DELETE' && path === '/api/token') {
      if (token === undefined) return noHeader();
      tokens.delete(token);
      return { status: 204, headers: { ...CORS }, body: '' };
    }
    if (req.method !== 'GET') return notFound();
    if (path === '/api/account') {
      const a = signedIn === undefined ? undefined : accounts.get(signedIn);
      if (!a) return noHeader();
      const fault = faultOf(a, 'account');
      return fault === null ? profile(a) : failed(fault);
    }
    const m = /^\/api\/(user|games\/user)\/([^/]+)$/.exec(path);
    if (!m) return notFound();
    let name: string;
    try {
      name = decodeURIComponent(m[2]).toLowerCase();
    } catch {
      return notFound();
    }
    const a = accounts.get(name);
    if (!a) return notFound();
    if (m[1] === 'user') {
      const fault = faultOf(a, 'user');
      return fault === null ? profile(a) : failed(fault);
    }
    const fault = faultOf(a, 'games');
    if (fault === 'network' || typeof fault === 'number') return failed(fault);
    if (a.p.closed) return notFound();
    return exported(
      a,
      url.searchParams,
      (header('accept') ?? '').toLowerCase().includes('application/x-ndjson'),
      signedIn === undefined ? 25 : signedIn === name ? 60 : 30,
      fault,
    );
  };

  return Object.defineProperties(handle as MockLichess, {
    requests: { value: requests, enumerable: true },
    now: {
      get: () => now,
      set: (ms: number) => {
        now = ms;
      },
      enumerable: true,
    },
    refuse: {
      get: () => refuse,
      set: (value: boolean) => {
        refuse = value;
      },
      enumerable: true,
    },
  });
}
