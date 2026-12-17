// The stand-in for Lichess: what it answers for a profile, for the export of a player's games
// and for signing in, how its clock decides what has happened yet, and the ways it can be
// made to fail.

import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { moves } from '../../../src/core/index.ts';
import type {
  LichessError,
  LichessGame,
  LichessOAuthError,
  LichessToken,
  LichessUser,
} from '../../../src/core/lichess-types.ts';
import type { ArchiveGame } from '../../../src/core/types.ts';
import { isUsername } from '../../../src/core/username.ts';
import type { SimGame } from '../../../src/fixtures/career.ts';
import { devMockLichess, lichessPlayers } from '../../../src/fixtures/dev-server.ts';
import {
  lichessGameId,
  lichessPerf,
  lichessTimes,
  renderLichessGame,
  renderLichessPgn,
  renderLichessUser,
  type LichessOptions,
} from '../../../src/fixtures/lichess.ts';
import {
  OTHER_READING,
  PLAYING_ENDS_EVERY,
  base64url,
  createMockLichess,
  pkceChallenge,
  sha256,
  utf8,
  type LichessAsk,
  type LichessFault,
  type LichessPlayer,
  type LichessReply,
  type LichessRequest,
  type MockLichess,
  type MockLichessOptions,
} from '../../../src/fixtures/mock-lichess.ts';
import { makeRng } from '../../../src/fixtures/prng.ts';
import { FIXTURES, careerOf, seededFixture } from '../../../src/fixtures/standard.ts';
import { download, standardPlayer } from '../../support/archives.ts';

const SITE = 'https://lichess.org';
const NDJSON = { Accept: 'application/x-ndjson' };
const small = careerOf(FIXTURES[300].spec);
const ME: LichessPlayer = {
  id: 'synthetic-lichess-player',
  username: 'Synthetic-Lichess-Player',
  career: small,
};
/** How the mock writes this player's games when nothing is asked for. */
const WRITTEN: LichessOptions = { id: ME.id, username: ME.username, site: SITE, shift: 0 };
const GAMES = `/api/games/user/${ME.id}`;
const USER = `/api/user/${ME.id}`;

const ok = (r: LichessReply | 'network'): LichessReply => {
  if (r === 'network') throw new Error('The connection dropped.');
  return r;
};
const get = (mock: MockLichess, url: string, headers?: Record<string, string>): LichessReply =>
  ok(mock({ method: 'GET', url, ...(headers ? { headers } : {}) }));
const body = <T>(r: LichessReply): T => JSON.parse(r.body) as T;
/** The games in an export, read a line at a time, as a reader of the stream has to. */
const lines = (r: LichessReply): LichessGame[] =>
  r.body
    .split('\n')
    .filter((line) => line !== '')
    .map((line) => JSON.parse(line) as LichessGame);
/** A player's games as the export gives them for this query. */
function games(mock: MockLichess, query = '', who = ME.id): LichessGame[] {
  const r = get(mock, `/api/games/user/${who}${query}`, NDJSON);
  expect(r.status).toBe(200);
  expect(r.cut).toBeUndefined();
  return lines(r);
}
/** The games of a PGN export, each without the empty lines that follow it. */
function pgns(r: LichessReply): string[] {
  expect(r.status).toBe(200);
  expect(r.headers['content-type']).toBe('application/x-chess-pgn');
  if (r.body === '') return [];
  expect(r.body.endsWith('\n\n\n')).toBe(true);
  return r.body.slice(0, -3).split('\n\n\n');
}

interface Listed {
  g: SimGame;
  createdAt: number;
  endsAt: number;
}
/** Every game of the small career with its times, in the order they began. */
const LISTED: Listed[] = small.games
  .map((g) => ({ g, ...lichessTimes(g, { shift: 0 }) }))
  .sort((a, b) => a.createdAt - b.createdAt);
const idOf = (g: SimGame, who = ME.id): string => lichessGameId(who, g.index);
const ids = (list: readonly LichessGame[]): string[] => list.map((x) => x.id);
/** The ids the export should give for these games, which are in the order they began: newest first. */
const newestFirst = (list: readonly Listed[], who = ME.id): string[] =>
  list.map((x) => idOf(x.g, who)).reverse();
const byId = new Map(LISTED.map((x) => [idOf(x.g), x.g]));
/** A game as the fixtures write it, once it has been through JSON as a reader receives it. */
const asRead = (g: SimGame, o: LichessOptions): LichessGame =>
  JSON.parse(JSON.stringify(renderLichessGame(g, o))) as LichessGame;

const hex = (bytes: readonly number[]): string => bytes.map((b) => b.toString(16).padStart(2, '0')).join('');
const ascii = (text: string): number[] => [...text].map((c) => c.charCodeAt(0));

describe('SHA-256, as the fixtures work it out', () => {
  it('gives the digests published with the standard: of nothing, of "abc" and of a message of 448 bits', () => {
    expect(hex(sha256([]))).toBe('e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855');
    expect(hex(sha256(ascii('abc')))).toBe(
      'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad',
    );
    expect(hex(sha256(ascii('abcdbcdecdefdefgefghfghighijhijkijkljklmklmnlmnomnopnopq')))).toBe(
      '248d6a61d20638b8e5c026930c3e6039a33ce45964ff2167f6ecedd419db06c1',
    );
  });

  it('gives the published digest of a million letters "a"', () => {
    expect(hex(sha256(new Array<number>(1_000_000).fill(0x61)))).toBe(
      'cdc76e5c9914fb9281a1c7e284d73e67f1809a48a497200e046d39ccc7112cd0',
    );
  });

  it("agrees with the platform's own for every length from nothing to 200 bytes", () => {
    const rng = makeRng('sha-256');
    for (let n = 0; n <= 200; n++) {
      const bytes = Array.from({ length: n }, () => rng.int(256));
      const digest = sha256(bytes);
      expect(digest).toHaveLength(32);
      expect(hex(digest), `${n} bytes`).toBe(
        createHash('sha256').update(Uint8Array.from(bytes)).digest('hex'),
      );
    }
  });
});

describe('base64 for an address', () => {
  it('gives the encodings published in RFC 4648, without their padding', () => {
    const published = [
      ['', ''],
      ['f', 'Zg'],
      ['fo', 'Zm8'],
      ['foo', 'Zm9v'],
      ['foob', 'Zm9vYg'],
      ['fooba', 'Zm9vYmE'],
      ['foobar', 'Zm9vYmFy'],
    ];
    for (const [text, encoded] of published) expect(base64url(ascii(text)), text).toBe(encoded);
  });

  it('writes "-" and "_" where ordinary base64 writes "+" and "/"', () => {
    expect(base64url([0xfb, 0xff])).toBe('-_8');
    expect(base64url([0xfb, 0xef, 0xbe])).toBe('----');
    expect(base64url([0xff, 0xff, 0xff])).toBe('____');
  });

  it("agrees with the platform's own for every length from nothing to 100 bytes", () => {
    const rng = makeRng('base64url');
    for (let n = 0; n <= 100; n++) {
      const bytes = Array.from({ length: n }, () => rng.int(256));
      expect(base64url(bytes), `${n} bytes`).toBe(Buffer.from(bytes).toString('base64url'));
    }
  });
});

describe('a string as bytes', () => {
  it('follows UTF-8, for characters of one, two, three and four bytes', () => {
    expect(utf8('A')).toEqual([0x41]);
    expect(utf8('é')).toEqual([0xc3, 0xa9]);
    expect(utf8('€')).toEqual([0xe2, 0x82, 0xac]);
    expect(utf8('𝄞')).toEqual([0xf0, 0x9d, 0x84, 0x9e]);
    const text = 'Mieses-Kotrč, Réti, Grünfeld, 東京, 𝄞♞ and plain letters';
    expect(utf8(text)).toEqual([...new TextEncoder().encode(text)]);
  });
});

describe('the challenge that goes with a verifier', () => {
  it('is the one RFC 7636 works out in its appendix B, digest and all', () => {
    const verifier = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
    expect(sha256(utf8(verifier))).toEqual([
      19, 211, 30, 150, 26, 26, 216, 236, 47, 22, 177, 12, 76, 152, 46, 8, 118, 168, 120, 173, 109, 241, 68,
      86, 110, 225, 137, 74, 203, 112, 249, 195,
    ]);
    expect(pkceChallenge(verifier)).toBe('E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM');
  });

  it("is what the platform's own SHA-256 and base64 make of the verifier, 43 characters long", () => {
    const rng = makeRng('verifiers');
    const unreserved = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
    for (const length of [43, 44, 64, 96, 128]) {
      let verifier = '';
      while (verifier.length < length) verifier += unreserved[rng.int(unreserved.length)];
      expect(pkceChallenge(verifier)).toBe(createHash('sha256').update(verifier).digest('base64url'));
      expect(pkceChallenge(verifier)).toMatch(/^[A-Za-z0-9_-]{43}$/);
    }
  });
});

describe('the stand-in for Lichess, asked for a profile', () => {
  it('answers with the profile the fixtures write for the career, as JSON', () => {
    const mock = createMockLichess(SITE, [ME]);
    const r = get(mock, USER);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/json');
    const user = body<LichessUser>(r);
    expect(user).toEqual(JSON.parse(JSON.stringify(renderLichessUser(small, { ...WRITTEN, now: mock.now }))));
    expect(user.id).toBe(ME.id);
    expect(user.username).toBe(ME.username);
    expect(user.url).toBe(`${SITE}/@/${ME.username}`);
    expect(user.count!.all).toBe(309);
    expect(user.count!.playing).toBe(0);
    expect(user.disabled).toBeUndefined();
  });

  it('takes the username in any case, as Lichess does', () => {
    const mock = createMockLichess(SITE, [ME]);
    const asked = body<LichessUser>(get(mock, USER));
    expect(body(get(mock, '/api/user/Synthetic-Lichess-Player'))).toEqual(asked);
    expect(body(get(mock, '/api/user/SYNTHETIC-LICHESS-PLAYER'))).toEqual(asked);
    expect(games(mock, '', 'SYNTHETIC-Lichess-player')).toHaveLength(309);
  });

  it('finds a player whose id was given with capitals', () => {
    const mock = createMockLichess(SITE, [{ ...ME, id: 'Synthetic-Lichess-Player' }]);
    expect(get(mock, USER).status).toBe(200);
  });

  it('says "not found" for anyone else, and for an address that is not one it answers', () => {
    const mock = createMockLichess(SITE, [ME]);
    for (const url of [
      '/api/user/nobody-at-all',
      '/api/games/user/nobody-at-all',
      '/api/user',
      `${USER}/activity`,
      `/api/games/${ME.id}`,
      `/api/users/${ME.id}`,
      `/@/${ME.username}`,
      '/api/user/%E0%A4%A',
      '/',
    ]) {
      const r = get(mock, url, NDJSON);
      expect(r.status, url).toBe(404);
      expect(r.headers['content-type']).toBe('application/json');
      expect(body<LichessError>(r)).toEqual({ error: 'Not found' });
    }
    // Only the token is ever posted to or deleted.
    expect(ok(mock({ method: 'POST', url: USER })).status).toBe(404);
    expect(ok(mock({ method: 'DELETE', url: USER })).status).toBe(404);
  });

  it('is served wherever it is put, and hands out addresses that begin there', () => {
    const base = 'http://localhost:8000/mock-lichess';
    const mock = createMockLichess(base, [ME]);
    const user = body<LichessUser>(get(mock, `/mock-lichess${USER}`));
    expect(user.url).toBe(`${base}/@/${ME.username}`);
    expect(body(get(mock, `${base}${USER}`))).toEqual(user);
    // A path without the prefix is taken too: whoever serves the mock may have removed it.
    expect(body(get(mock, USER))).toEqual(user);
    const first = lines(get(mock, `/mock-lichess${GAMES}?max=1&pgnInJson=true`, NDJSON))[0];
    expect(first.pgn).toContain(`[Site "${base}/${first.id}"]`);
    // A trailing slash on the address changes nothing.
    const slashed = createMockLichess(`${base}/`, [ME]);
    expect(body(get(slashed, `/mock-lichess${USER}`))).toEqual(user);
  });

  it('says a closed account is closed and nothing more, and does not find its games', () => {
    const mock = createMockLichess(SITE, [{ ...ME, closed: true }]);
    const r = get(mock, USER);
    expect(r.status).toBe(200);
    expect(JSON.parse(r.body)).toEqual({ id: ME.id, username: ME.username, disabled: true });
    for (const headers of [NDJSON, undefined]) {
      const export_ = get(mock, GAMES, headers);
      expect(export_.status).toBe(404);
      expect(body<LichessError>(export_)).toEqual({ error: 'Not found' });
    }
  });

  it('carries a title for a player who has one, in the profile and in every game', () => {
    const mock = createMockLichess(SITE, [{ ...ME, title: 'NM' }]);
    expect(body<LichessUser>(get(mock, USER)).title).toBe('NM');
    for (const l of games(mock, '?max=20')) {
      const mine = l.players.white.user!.id === ME.id ? l.players.white : l.players.black;
      expect(mine.user).toEqual({ name: ME.username, title: 'NM', id: ME.id });
    }
  });

  it('moves every time by the shift a player is given', () => {
    const week = 7 * 86400;
    const plain = createMockLichess(SITE, [ME]);
    const moved = createMockLichess(SITE, [{ ...ME, shift: 3 * week }]);
    expect(moved.now).toBe(plain.now + 3 * week * 1000);
    const was = games(plain);
    const is = games(moved);
    expect(is).toEqual(
      was.map((l) => ({
        ...l,
        createdAt: l.createdAt + 3 * week * 1000,
        lastMoveAt: l.lastMoveAt + 3 * week * 1000,
      })),
    );
    expect(body<LichessUser>(get(moved, USER)).createdAt).toBe(
      body<LichessUser>(get(plain, USER)).createdAt! + 3 * week * 1000,
    );
  });
});

describe("the export of a player's games", () => {
  it('gives every game of the career, the newest first by when it began', () => {
    const mock = createMockLichess(SITE, [ME]);
    const r = get(mock, GAMES, NDJSON);
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/x-ndjson');
    const all = lines(r);
    expect(all).toHaveLength(309);
    expect(ids(all)).toEqual(newestFirst(LISTED));
    for (let i = 1; i < all.length; i++) expect(all[i].createdAt).toBeLessThan(all[i - 1].createdAt);
    expect(new Set(ids(all)).size).toBe(309);
  });

  it('is not in the order the games ended, which is the order chess.com files them in', () => {
    const all = games(createMockLichess(SITE, [ME]));
    const late = all.filter((l, i) => i > 0 && l.lastMoveAt > all[i - 1].lastMoveAt);
    // Each of these ended after a game that began after it: a daily game, outlasting quicker ones.
    expect(late.length).toBeGreaterThan(5);
    for (const l of late) expect(l.speed).toBe('correspondence');
  });

  it('writes one JSON object on each line, and ends the last line as it ends the others', () => {
    const r = get(createMockLichess(SITE, [ME]), GAMES, NDJSON);
    expect(r.body.endsWith('}\n')).toBe(true);
    const written = r.body.slice(0, -1).split('\n');
    expect(written).toHaveLength(309);
    for (const line of written) {
      expect(line.startsWith('{"id":"')).toBe(true);
      expect(line.endsWith('}')).toBe(true);
      const parsed: unknown = JSON.parse(line);
      expect(parsed !== null && typeof parsed === 'object' && !Array.isArray(parsed)).toBe(true);
    }
  });

  it('writes each game as the fixtures write it, with its moves and nothing that has to be asked for', () => {
    for (const l of games(createMockLichess(SITE, [ME]))) {
      expect(l).toEqual(asRead(byId.get(l.id)!, WRITTEN));
      expect(typeof l.moves).toBe('string');
      for (const key of ['clocks', 'opening', 'lastFen', 'pgn', 'analysis', 'division'])
        expect(key in l, key).toBe(false);
      expect('analysis' in l.players.white || 'analysis' in l.players.black).toBe(false);
    }
  });

  it('is JSON lines only when the request accepts them, whatever the case of the header, and PGN otherwise', () => {
    const mock = createMockLichess(SITE, [ME]);
    const asJson = get(mock, `${GAMES}?max=3`, NDJSON);
    const asking: Record<string, string>[] = [
      { accept: 'application/x-ndjson' },
      { ACCEPT: 'application/x-ndjson' },
      { Accept: 'Application/X-NDJSON' },
      { Accept: 'application/x-ndjson, */*;q=0.1' },
    ];
    for (const headers of asking) {
      const r = get(mock, `${GAMES}?max=3`, headers);
      expect(r.headers['content-type']).toBe('application/x-ndjson');
      expect(r.body).toBe(asJson.body);
    }
    const asPgn = get(mock, `${GAMES}?max=3`);
    expect(asPgn.headers['content-type']).toBe('application/x-chess-pgn');
    for (const headers of [
      { Accept: 'application/x-chess-pgn' },
      { Accept: '*/*' },
      { Accept: 'application/json' },
    ])
      expect(get(mock, `${GAMES}?max=3`, headers).body).toBe(asPgn.body);
    expect(asPgn.body.startsWith('[Event "')).toBe(true);
  });

  it('gives the oldest first when asked to sort by date ascending', () => {
    const mock = createMockLichess(SITE, [ME]);
    expect(ids(games(mock, '?sort=dateAsc'))).toEqual(LISTED.map((x) => idOf(x.g)));
    expect(ids(games(mock, '?sort=dateDesc'))).toEqual(newestFirst(LISTED));
  });

  it('stops at `max` games: the newest of them, or the oldest when the oldest come first', () => {
    const mock = createMockLichess(SITE, [ME]);
    expect(ids(games(mock, '?max=1'))).toEqual(newestFirst(LISTED).slice(0, 1));
    expect(ids(games(mock, '?max=25'))).toEqual(newestFirst(LISTED).slice(0, 25));
    expect(ids(games(mock, '?max=25&sort=dateAsc'))).toEqual(LISTED.slice(0, 25).map((x) => idOf(x.g)));
    expect(games(mock, '?max=309')).toHaveLength(309);
    expect(games(mock, '?max=5000')).toHaveLength(309);
  });

  it('gives with `since` the games that began at that millisecond or after it, as the mock is made', () => {
    const mock = createMockLichess(SITE, [ME]);
    const at = LISTED[200].createdAt;
    expect(ids(games(mock, `?since=${at}`))).toEqual(newestFirst(LISTED.slice(200)));
    expect(ids(games(mock, `?since=${at + 1}`))).toEqual(newestFirst(LISTED.slice(201)));
    expect(ids(games(mock, `?since=${at - 1}`))).toEqual(newestFirst(LISTED.slice(200)));
    expect(games(mock, `?since=${LISTED[308].createdAt + 1}`)).toEqual([]);
    expect(games(mock, '?since=0')).toHaveLength(309);
    // It goes by when a game began, whenever it ended.
    for (const l of games(mock, `?since=${at}`)) expect(l.createdAt).toBeGreaterThanOrEqual(at);
  });

  it('leaves out the game that began at `since` itself when it is made to read `since` the other way', () => {
    const mock = createMockLichess(SITE, [ME], { sinceExclusive: true });
    const at = LISTED[200].createdAt;
    expect(ids(games(mock, `?since=${at}`))).toEqual(newestFirst(LISTED.slice(201)));
    // Away from a game's own millisecond the two readings agree.
    expect(ids(games(mock, `?since=${at - 1}`))).toEqual(newestFirst(LISTED.slice(200)));
    expect(ids(games(mock, `?since=${at + 1}`))).toEqual(newestFirst(LISTED.slice(201)));
    // `until` is read as it was.
    expect(ids(games(mock, `?until=${at}`))).toEqual(newestFirst(LISTED.slice(0, 201)));
  });

  it('gives with `until` the games that began at that millisecond or before it, as the mock is made', () => {
    const mock = createMockLichess(SITE, [ME]);
    const at = LISTED[200].createdAt;
    expect(ids(games(mock, `?until=${at}`))).toEqual(newestFirst(LISTED.slice(0, 201)));
    expect(ids(games(mock, `?until=${at - 1}`))).toEqual(newestFirst(LISTED.slice(0, 200)));
    expect(ids(games(mock, `?until=${at + 1}`))).toEqual(newestFirst(LISTED.slice(0, 201)));
    expect(games(mock, `?until=${LISTED[0].createdAt - 1}`)).toEqual([]);
  });

  it('leaves out the game that began at `until` itself when it is made to read `until` the other way', () => {
    const mock = createMockLichess(SITE, [ME], { untilExclusive: true });
    const at = LISTED[200].createdAt;
    expect(ids(games(mock, `?until=${at}`))).toEqual(newestFirst(LISTED.slice(0, 200)));
    // Away from a game's own millisecond the two readings agree.
    expect(ids(games(mock, `?until=${at - 1}`))).toEqual(newestFirst(LISTED.slice(0, 200)));
    expect(ids(games(mock, `?until=${at + 1}`))).toEqual(newestFirst(LISTED.slice(0, 201)));
    // `since` is read as it was.
    expect(ids(games(mock, `?since=${at}`))).toEqual(newestFirst(LISTED.slice(200)));
  });

  it('gives a window with `since` and `until` together, by each reading of each, and counts `max` inside it', () => {
    const from = LISTED[100].createdAt;
    const to = LISTED[199].createdAt;
    const between = (options: MockLichessOptions): string[] =>
      ids(games(createMockLichess(SITE, [ME], options), `?since=${from}&until=${to}`));
    expect(between({})).toEqual(newestFirst(LISTED.slice(100, 200)));
    expect(between({ sinceExclusive: true })).toEqual(newestFirst(LISTED.slice(101, 200)));
    expect(between({ untilExclusive: true })).toEqual(newestFirst(LISTED.slice(100, 199)));
    expect(between({ sinceExclusive: true, untilExclusive: true })).toEqual(
      newestFirst(LISTED.slice(101, 199)),
    );
    const mock = createMockLichess(SITE, [ME]);
    expect(ids(games(mock, `?since=${from}&until=${to}&max=10`))).toEqual(
      newestFirst(LISTED.slice(190, 200)),
    );
    expect(ids(games(mock, `?since=${from}&until=${to}&max=10&sort=dateAsc`))).toEqual(
      LISTED.slice(100, 110).map((x) => idOf(x.g)),
    );
    // A window that ends before it begins has nothing in it.
    expect(games(mock, `?since=${to}&until=${from}`)).toEqual([]);
  });

  it('names the other reading of all three things the documentation leaves open, to make a mock with', () => {
    expect(OTHER_READING).toEqual({ sinceExclusive: true, untilExclusive: true, finalClock: true });
    const plain = createMockLichess(SITE, [ME]);
    const other = createMockLichess(SITE, [ME], OTHER_READING);
    const at = LISTED[200].createdAt;
    expect(games(plain, `?since=${at}&until=${at}`)).toHaveLength(1);
    expect(games(other, `?since=${at}&until=${at}`)).toEqual([]);
    const resigned = LISTED.find((x) => x.g.termination === 'resigned' && x.g.timeClass === 'blitz')!;
    const only = `?since=${resigned.createdAt - 1}&until=${resigned.createdAt + 1}&clocks=true`;
    expect(games(plain, only)[0].clocks).toHaveLength(resigned.g.plies);
    expect(games(other, only)[0].clocks).toHaveLength(resigned.g.plies + 1);
  });

  it('loses no game to a reader that pages from the last game it has and drops what it has met, however the bounds are read', () => {
    for (const options of [{}, { sinceExclusive: true }, { untilExclusive: true }, OTHER_READING]) {
      const mock = createMockLichess(SITE, [ME], options);
      for (const [bound, order] of [
        // Back from the newest game, asking each time for games until the oldest in hand.
        ['until', ''],
        // Forward from the oldest, asking each time for games since the newest in hand.
        ['since', '&sort=dateAsc'],
      ]) {
        const seen = new Set<string>();
        let from: number | undefined;
        let pages = 0;
        for (; pages < 40; pages++) {
          const got = games(mock, `?max=50${order}${from === undefined ? '' : `&${bound}=${from}`}`);
          const fresh = got.filter((l) => !seen.has(l.id));
          if (!fresh.length) break;
          for (const l of fresh) seen.add(l.id);
          from = got[got.length - 1].createdAt;
        }
        expect(seen.size, `${bound} ${JSON.stringify(options)}`).toBe(309);
        expect(pages).toBeLessThan(10);
      }
    }
  });

  it('takes no notice of a bound or a limit that is not a whole number', () => {
    const mock = createMockLichess(SITE, [ME]);
    const all = get(mock, GAMES, NDJSON).body;
    for (const query of [
      'since=yesterday',
      'since=',
      'since=1e30',
      'since=1790000000000.5',
      'until=now',
      'until=-1',
      'until=0x10',
      'max=all',
      'max=',
      'max=-5',
      'max=2.5',
      'max=0',
    ])
      expect(get(mock, `${GAMES}?${query}`, NDJSON).body, query).toBe(all);
  });

  it('gives only rated games, or only casual ones, when told which', () => {
    const mock = createMockLichess(SITE, [ME]);
    const rated = games(mock, '?rated=true');
    const casual = games(mock, '?rated=false');
    expect(ids(rated)).toEqual(newestFirst(LISTED.filter((x) => x.g.rated)));
    expect(ids(casual)).toEqual(newestFirst(LISTED.filter((x) => !x.g.rated)));
    expect(rated.every((l) => l.rated)).toBe(true);
    expect(casual.every((l) => !l.rated)).toBe(true);
    expect(casual.length).toBeGreaterThan(0);
    expect(rated.length + casual.length).toBe(309);
  });

  it('gives only the games played with one colour when told which', () => {
    const mock = createMockLichess(SITE, [ME]);
    const white = games(mock, '?color=white');
    const black = games(mock, '?color=black');
    expect(ids(white)).toEqual(newestFirst(LISTED.filter((x) => x.g.color === 'w')));
    expect(ids(black)).toEqual(newestFirst(LISTED.filter((x) => x.g.color === 'b')));
    expect(white.every((l) => l.players.white.user!.id === ME.id)).toBe(true);
    expect(black.every((l) => l.players.black.user!.id === ME.id)).toBe(true);
    expect(white.length).toBeGreaterThan(100);
    expect(black.length).toBeGreaterThan(100);
    expect(white.length + black.length).toBe(309);
  });

  it('gives only the kinds of game named in `perfType`, one or several', () => {
    const mock = createMockLichess(SITE, [ME]);
    const of = (...perfs: string[]): string[] =>
      newestFirst(LISTED.filter((x) => perfs.includes(lichessPerf(x.g))));
    const kinds = [...new Set(LISTED.map((x) => lichessPerf(x.g)))];
    expect([...kinds].sort()).toEqual(
      ['blitz', 'bullet', 'chess960', 'classical', 'correspondence', 'kingOfTheHill', 'rapid'].sort(),
    );
    let total = 0;
    for (const kind of kinds) {
      const got = games(mock, `?perfType=${kind}`);
      expect(ids(got), kind).toEqual(of(kind));
      expect(got.every((l) => l.perf === kind)).toBe(true);
      expect(got.length).toBeGreaterThan(0);
      total += got.length;
    }
    expect(total).toBe(309);
    expect(ids(games(mock, '?perfType=bullet,rapid'))).toEqual(of('bullet', 'rapid'));
    expect(ids(games(mock, '?perfType=blitz,chess960,classical'))).toEqual(
      of('blitz', 'chess960', 'classical'),
    );
    // A variant game is not among the games of its speed.
    expect(games(mock, '?perfType=blitz').every((l) => l.variant === 'standard')).toBe(true);
    expect(games(mock, '?perfType=chess960').every((l) => l.variant === 'chess960')).toBe(true);
    // A kind the player never played, and one Lichess does not have.
    expect(games(mock, '?perfType=ultraBullet')).toEqual([]);
    expect(games(mock, '?perfType=lightning')).toEqual([]);
  });

  it('applies every filter that is given, together', () => {
    const mock = createMockLichess(SITE, [ME]);
    const since = LISTED[40].createdAt;
    const wanted = LISTED.filter(
      (x) => x.createdAt >= since && x.g.rated && x.g.color === 'b' && lichessPerf(x.g) === 'blitz',
    );
    expect(wanted.length).toBeGreaterThan(20);
    expect(ids(games(mock, `?since=${since}&rated=true&color=black&perfType=blitz&max=15`))).toEqual(
      newestFirst(wanted).slice(0, 15),
    );
  });

  it('answers with nothing at all, and no error, when no game is asked for', () => {
    const mock = createMockLichess(SITE, [ME]);
    for (const headers of [NDJSON, undefined]) {
      const r = get(mock, `${GAMES}?perfType=ultraBullet`, headers);
      expect(r.status).toBe(200);
      expect(r.body).toBe('');
      expect(r.cut).toBeUndefined();
    }
  });

  it.each([
    ['clocks', 'clocks'],
    ['opening', 'opening'],
    ['lastFen', 'lastFen'],
    ['pgnInJson', 'pgn'],
  ] as const)('adds what `%s` asks for to each game that has it, and nothing else', (name, field) => {
    const mock = createMockLichess(SITE, [ME]);
    const plain = games(mock);
    const asked = games(mock, `?${name}=true`);
    let having = 0;
    asked.forEach((l, i) => {
      const g = byId.get(l.id)!;
      expect(l).toEqual(asRead(g, { ...WRITTEN, [name]: true }));
      if (field in l) having++;
      const { [field]: _added, ...rest } = l;
      expect(rest).toEqual(plain[i]);
    });
    // A daily game has no clock, and a game off the book no opening. Every game has the rest.
    const expected = {
      clocks: LISTED.filter((x) => x.g.timeClass !== 'daily').length,
      opening: LISTED.filter((x) => x.g.named).length,
      lastFen: 309,
      pgn: 309,
    }[field];
    expect(having).toBe(expected);
    expect(having).toBeGreaterThan(280);
  });

  it('adds what the analysis says of each side, on the games that have been analysed, when `accuracy` is asked for', () => {
    const mock = createMockLichess(SITE, [ME]);
    const plain = games(mock);
    const asked = games(mock, '?accuracy=true');
    let analysed = 0;
    asked.forEach((l, i) => {
      const g = byId.get(l.id)!;
      expect(l).toEqual(asRead(g, { ...WRITTEN, accuracy: true }));
      const { analysis: white, ...restOfWhite } = l.players.white;
      const { analysis: black, ...restOfBlack } = l.players.black;
      expect({ ...l, players: { white: restOfWhite, black: restOfBlack } }).toEqual(plain[i]);
      expect(white === undefined).toBe(g.accuracies === undefined);
      expect(black === undefined).toBe(g.accuracies === undefined);
      if (white) analysed++;
    });
    expect(analysed).toBe(LISTED.filter((x) => x.g.accuracies).length);
    expect(analysed).toBeGreaterThan(10);
    expect(analysed).toBeLessThan(309);
  });

  it('leaves the moves out when `moves` is false, and changes nothing else', () => {
    const mock = createMockLichess(SITE, [ME]);
    const plain = games(mock);
    const without = games(mock, '?moves=false');
    without.forEach((l, i) => {
      expect('moves' in l).toBe(false);
      const { moves: _moves, ...rest } = plain[i];
      expect(l).toEqual(rest);
    });
  });

  it('obeys all the switches at once', () => {
    const mock = createMockLichess(SITE, [ME]);
    const everything = { clocks: true, opening: true, accuracy: true, lastFen: true, pgnInJson: true };
    const query = '?clocks=true&opening=true&accuracy=true&lastFen=true&pgnInJson=true&evals=true';
    for (const l of games(mock, query))
      expect(l).toEqual(asRead(byId.get(l.id)!, { ...WRITTEN, ...everything }));
  });

  it('reads a switch from "true" and "false", and from the other ways a query spells them', () => {
    const mock = createMockLichess(SITE, [ME]);
    const on = get(mock, `${GAMES}?clocks=true&max=30`, NDJSON).body;
    const off = get(mock, `${GAMES}?max=30`, NDJSON).body;
    expect(on).not.toBe(off);
    for (const yes of ['1', 'yes', 'on'])
      expect(get(mock, `${GAMES}?clocks=${yes}&max=30`, NDJSON).body).toBe(on);
    for (const no of ['false', '0', 'no', 'off'])
      expect(get(mock, `${GAMES}?clocks=${no}&max=30`, NDJSON).body).toBe(off);
    // Anything else leaves the switch where Lichess starts it: clocks off, moves on.
    expect(get(mock, `${GAMES}?clocks=perhaps&moves=perhaps&max=30`, NDJSON).body).toBe(off);
    expect(get(mock, `${GAMES}?clocks=&max=30`, NDJSON).body).toBe(off);
  });

  it('accepts the parameters it does not act on, and answers as if they were not there', () => {
    const mock = createMockLichess(SITE, [ME]);
    const plain = get(mock, GAMES, NDJSON).body;
    const ignored =
      'vs=some-opponent&analysed=true&evals=true&division=true&literate=true&withBookmarked=true&nothing=at-all';
    expect(get(mock, `${GAMES}?${ignored}`, NDJSON).body).toBe(plain);
    expect(get(mock, `${GAMES}?analysed=false`, NDJSON).body).toBe(plain);
    const pgn = get(mock, GAMES).body;
    expect(get(mock, `${GAMES}?${ignored}`).body).toBe(pgn);
  });

  it('takes a whole address as well as a path, and a name written as an address writes it', () => {
    const mock = createMockLichess(SITE, [ME]);
    const plain = get(mock, `${GAMES}?max=12&rated=true`, NDJSON).body;
    expect(get(mock, `${SITE}${GAMES}?max=12&rated=true`, NDJSON).body).toBe(plain);
    expect(
      get(mock, `/api/games/user/${encodeURIComponent('Synthetic-Lichess-Player')}?max=12&rated=true`, NDJSON)
        .body,
    ).toBe(plain);
    expect(get(mock, '/api/games/user/synthetic%2Dlichess%2Dplayer?max=12&rated=true', NDJSON).body).toBe(
      plain,
    );
  });

  it('gives the same answer every time it is asked, and so does another mock of the same career', () => {
    const mock = createMockLichess(SITE, [ME]);
    const query = `${GAMES}?clocks=true&opening=true&max=120`;
    expect(get(mock, query, NDJSON).body).toBe(get(mock, query, NDJSON).body);
    expect(get(mock, query).body).toBe(get(mock, query).body);
    const other = createMockLichess(SITE, [ME]);
    expect(get(other, query, NDJSON).body).toBe(get(mock, query, NDJSON).body);
    expect(get(other, query).body).toBe(get(mock, query).body);
  });

  it('gives two players who share a career the same games under different ids and names', () => {
    const other = { ...ME, id: 'synthetic-lichess-other', username: 'Synthetic-Lichess-Other' };
    const mock = createMockLichess(SITE, [ME, other]);
    const mine = games(mock, '?clocks=true');
    const theirs = games(mock, '?clocks=true', other.id);
    expect(ids(theirs)).toEqual(newestFirst(LISTED, other.id));
    expect(ids(theirs).filter((id) => byId.has(id))).toEqual([]);
    theirs.forEach((l, i) => {
      expect(l.moves).toBe(mine[i].moves);
      expect(l.clocks).toEqual(mine[i].clocks);
      expect(l.createdAt).toBe(mine[i].createdAt);
      const side = byId.get(mine[i].id)!.color === 'w' ? 'white' : 'black';
      expect(l.players[side].user).toEqual({ name: other.username, id: other.id });
    });
  });

  it('says how fast Lichess would send the stream: 25 games a second, 30 with a token, 60 for one’s own games', () => {
    const other = { ...ME, id: 'synthetic-lichess-other', username: 'Synthetic-Lichess-Other' };
    const mock = createMockLichess(SITE, [ME, other]);
    expect(get(mock, GAMES, NDJSON).gamesPerSecond).toBe(25);
    const token = signIn(mock);
    const signed = { ...NDJSON, Authorization: `Bearer ${token}` };
    expect(get(mock, GAMES, signed).gamesPerSecond).toBe(60);
    expect(get(mock, `/api/games/user/${ME.username}`, signed).gamesPerSecond).toBe(60);
    expect(get(mock, `/api/games/user/${other.id}`, signed).gamesPerSecond).toBe(30);
    // Nothing else is a stream, and nothing else says so.
    expect(get(mock, USER).gamesPerSecond).toBeUndefined();
  });
});

describe('the export as PGN', () => {
  it('is every game as the fixtures write its PGN, the newest first, each followed by two empty lines', () => {
    const mock = createMockLichess(SITE, [ME]);
    const written = pgns(get(mock, GAMES));
    expect(written).toHaveLength(309);
    const expected = [...LISTED].reverse();
    written.forEach((text, i) => {
      expect(`${text}\n`).toBe(renderLichessPgn(expected[i].g, WRITTEN));
      expect(text).toContain(`[Site "${SITE}/${idOf(expected[i].g)}"]`);
      // Without `clocks`, there is no comment, and without `opening` no name.
      expect(text).not.toContain('{');
      expect(text).not.toContain('[Opening "');
    });
  });

  it('reads back to the same moves as the JSON, and with `clocks` to the same clocks to the second', () => {
    const mock = createMockLichess(SITE, [ME]);
    const asJson = games(mock, '?clocks=true');
    const asPgn = pgns(get(mock, `${GAMES}?clocks=true`));
    expect(asPgn).toHaveLength(309);
    let clocked = 0;
    asJson.forEach((l, i) => {
      const read = moves(asPgn[i], true);
      expect(read.san.join(' '), l.id).toBe(l.moves);
      if (!l.clocks) {
        expect(asPgn[i]).not.toContain('%clk');
        return;
      }
      clocked++;
      expect(read.n).toBe(l.clocks.length);
      for (let ply = 0; ply < read.n; ply++)
        expect(read.clk[ply], `${l.id} ply ${ply}`).toBe(Math.round(l.clocks[ply] / 100));
    });
    expect(clocked).toBe(LISTED.filter((x) => x.g.timeClass !== 'daily').length);
  });

  it('says in its tags what the JSON says: who played, the result, the ratings and when it began', () => {
    const mock = createMockLichess(SITE, [ME]);
    const asJson = games(mock);
    const tag = (text: string, name: string): string | undefined =>
      new RegExp(`\\[${name} "([^"]*)"\\]`).exec(text)?.[1];
    pgns(get(mock, GAMES)).forEach((text, i) => {
      const l = asJson[i];
      expect(tag(text, 'Site')).toBe(`${SITE}/${l.id}`);
      expect(tag(text, 'White')).toBe(l.players.white.user!.name);
      expect(tag(text, 'Black')).toBe(l.players.black.user!.name);
      expect(tag(text, 'WhiteElo')).toBe(String(l.players.white.rating));
      expect(tag(text, 'BlackElo')).toBe(String(l.players.black.rating));
      expect(tag(text, 'Result')).toBe(
        l.winner === 'white' ? '1-0' : l.winner === 'black' ? '0-1' : '1/2-1/2',
      );
      const began = Date.parse(`${tag(text, 'UTCDate')!.replace(/\./g, '-')}T${tag(text, 'UTCTime')!}Z`);
      expect(began).toBe(Math.floor(l.createdAt / 1000) * 1000);
    });
  });

  it('obeys the switches a PGN has: the tags, the moves, the clocks and the name of the opening', () => {
    const mock = createMockLichess(SITE, [ME]);
    const expected = [...LISTED].reverse();
    for (const [query, o] of [
      ['tags=false', { tags: false }],
      ['moves=false', { moves: false }],
      ['clocks=true', { clocks: true }],
      ['opening=true', { opening: true }],
      ['tags=false&clocks=true', { tags: false, clocks: true }],
      // These two are for JSON alone, and a PGN is the same with them.
      ['lastFen=true&accuracy=true&pgnInJson=true', {}],
    ] as const) {
      const written = pgns(get(mock, `${GAMES}?${query}`));
      expect(written).toHaveLength(309);
      written.forEach((text, i) =>
        expect(`${text}\n`, query).toBe(renderLichessPgn(expected[i].g, { ...WRITTEN, ...o })),
      );
    }
    expect(pgns(get(mock, `${GAMES}?tags=false&max=4`)).every((text) => text.startsWith('1. '))).toBe(true);
    expect(pgns(get(mock, `${GAMES}?opening=true&max=40`)).every((text) => text.includes('[Opening "'))).toBe(
      true,
    );
  });

  it('is the text the JSON carries in `pgn` when asked to, for the same switches', () => {
    const mock = createMockLichess(SITE, [ME]);
    const query = '?clocks=true&opening=true&max=60';
    const asPgn = pgns(get(mock, `${GAMES}${query}`));
    const asJson = games(mock, `${query}&pgnInJson=true`);
    expect(asJson).toHaveLength(60);
    asJson.forEach((l, i) => expect(l.pgn).toBe(`${asPgn[i]}\n`));
  });

  it('filters and orders as the JSON does', () => {
    const mock = createMockLichess(SITE, [ME]);
    const query = `?since=${LISTED[50].createdAt}&until=${LISTED[250].createdAt}&rated=true&color=white&perfType=blitz,rapid&sort=dateAsc&max=30`;
    const asJson = games(mock, query);
    expect(asJson).toHaveLength(30);
    const asPgn = pgns(get(mock, `${GAMES}${query}`));
    expect(asPgn.map((text) => /\[Site "[^"]*\/(\w{8})"\]/.exec(text)?.[1])).toEqual(ids(asJson));
  });
});

/** The player, with requests that go wrong as `fault` says. */
const failing = (fault: (what: LichessAsk, attempt: number) => LichessFault | null): MockLichess =>
  createMockLichess(SITE, [{ ...ME, fault }]);

describe('the stand-in, made to fail', () => {
  it('answers 429 on the requests it is told to, in JSON, and answers the next as it should', () => {
    const mock = failing((what, attempt) => (what === 'games' && attempt <= 2 ? 429 : null));
    // The profile is another kind of request, and does not count as an attempt at the games.
    expect(get(mock, USER).status).toBe(200);
    for (let attempt = 1; attempt <= 2; attempt++) {
      const r = get(mock, GAMES, NDJSON);
      expect(r.status).toBe(429);
      expect(r.headers['content-type']).toBe('application/json');
      expect(body<LichessError>(r)).toEqual({ error: 'Too many requests. Try again later.' });
      expect(r.cut).toBeUndefined();
    }
    expect(games(mock)).toHaveLength(309);
    expect(games(mock)).toHaveLength(309);
    expect(get(mock, USER).status).toBe(200);
  });

  it('limits a PGN export as it limits a JSON one, and whatever the export was asked for', () => {
    const mock = failing((what, attempt) => (what === 'games' && attempt % 2 === 1 ? 429 : null));
    expect(get(mock, GAMES).status).toBe(429);
    expect(pgns(get(mock, `${GAMES}?max=3`))).toHaveLength(3);
    expect(get(mock, `${GAMES}?max=3&since=${LISTED[300].createdAt}`, NDJSON).status).toBe(429);
    expect(games(mock, '?max=3')).toHaveLength(3);
  });

  it('counts the attempts of each player, and of each kind of request, apart', () => {
    const asked: string[] = [];
    const noting =
      (who: string) =>
      (what: LichessAsk, attempt: number): null => {
        asked.push(`${who} ${what} ${attempt}`);
        return null;
      };
    const other = { ...ME, id: 'synthetic-lichess-other', username: 'Synthetic-Lichess-Other' };
    const mock = createMockLichess(SITE, [
      { ...ME, fault: noting('first') },
      { ...other, fault: noting('second') },
    ]);
    const token = signIn(mock);
    get(mock, USER);
    get(mock, GAMES, NDJSON);
    get(mock, `/api/user/${other.id}`);
    get(mock, GAMES);
    get(mock, `/api/games/user/${other.id}`, NDJSON);
    get(mock, '/api/account', { Authorization: `Bearer ${token}` });
    get(mock, `/api/user/${ME.username}`);
    get(mock, '/api/user/nobody-at-all');
    expect(asked).toEqual([
      'first user 1',
      'first games 1',
      'second user 1',
      'first games 2',
      'second games 1',
      'first account 1',
      'first user 2',
    ]);
  });

  it('drops the connection once it has sent the games it is told to, and the lines it sent are whole', () => {
    const mock = failing((what, attempt) => (what === 'games' && attempt === 1 ? { cutAfter: 40 } : null));
    const first = get(mock, GAMES, NDJSON);
    expect(first.status).toBe(200);
    expect(first.headers['content-type']).toBe('application/x-ndjson');
    expect(first.cut).toBe(true);
    expect(first.body.endsWith('}\n')).toBe(true);
    expect(ids(lines(first))).toEqual(newestFirst(LISTED).slice(0, 40));
    // The next attempt is not cut, and begins with what the first one sent.
    const second = get(mock, GAMES, NDJSON);
    expect('cut' in second).toBe(false);
    expect(lines(second)).toHaveLength(309);
    expect(second.body.startsWith(first.body)).toBe(true);
  });

  it('can drop it halfway through a line, and what is left of that line cannot be read', () => {
    const mock = failing((what, attempt) =>
      what === 'games' && attempt === 1 ? { cutAfter: 40, midLine: true } : null,
    );
    const first = get(mock, GAMES, NDJSON);
    expect(first.cut).toBe(true);
    const parts = first.body.split('\n');
    expect(parts).toHaveLength(41);
    expect(parts.slice(0, 40).map((line) => (JSON.parse(line) as LichessGame).id)).toEqual(
      newestFirst(LISTED).slice(0, 40),
    );
    const rest = parts[40];
    expect(() => JSON.parse(rest) as unknown).toThrow();
    // It is the first half of the line the next game would have been.
    const whole = get(mock, GAMES, NDJSON).body.split('\n')[40];
    expect(whole.startsWith(rest)).toBe(true);
    expect(rest.length).toBe(Math.floor((whole.length + 1) / 2));
    expect(rest.length).toBeGreaterThan(50);
  });

  it('ends the stream as it should when there are no more games than the cut allows', () => {
    for (const midLine of [false, true]) {
      const mock = failing((what) => (what === 'games' ? { cutAfter: 40, midLine } : null));
      const exact = get(mock, `${GAMES}?max=40`, NDJSON);
      expect('cut' in exact).toBe(false);
      expect(lines(exact)).toHaveLength(40);
      expect(exact.body.endsWith('}\n')).toBe(true);
      expect(games(mock, '?max=7')).toHaveLength(7);
      expect(games(mock, '?perfType=ultraBullet')).toEqual([]);
      // One game more, and it is cut.
      const over = get(mock, `${GAMES}?max=41`, NDJSON);
      expect(over.cut).toBe(true);
      expect(over.body.split('\n').filter((line) => line.endsWith('}'))).toHaveLength(40);
    }
    const never = failing((what) => (what === 'games' ? { cutAfter: 309 } : null));
    expect(games(never)).toHaveLength(309);
  });

  it('cuts the games the request asked for, in the order it asked for them', () => {
    const mock = failing((what) => (what === 'games' ? { cutAfter: 10 } : null));
    const wanted = LISTED.filter((x) => x.g.color === 'w');
    const r = get(mock, `${GAMES}?color=white&sort=dateAsc`, NDJSON);
    expect(r.cut).toBe(true);
    expect(ids(lines(r))).toEqual(wanted.slice(0, 10).map((x) => idOf(x.g)));
  });

  it('cuts a PGN export too: whole games, and then with `midLine` half of the next', () => {
    const whole = pgns(get(createMockLichess(SITE, [ME]), GAMES));
    const clean = get(
      failing((what) => (what === 'games' ? { cutAfter: 6 } : null)),
      GAMES,
    );
    expect(clean.cut).toBe(true);
    expect(pgns(clean)).toEqual(whole.slice(0, 6));
    const torn = get(
      failing((what) => (what === 'games' ? { cutAfter: 6, midLine: true } : null)),
      GAMES,
    );
    expect(torn.cut).toBe(true);
    expect(torn.body.startsWith(clean.body)).toBe(true);
    const rest = torn.body.slice(clean.body.length);
    expect(rest.length).toBe(Math.floor((whole[6].length + 3) / 2));
    expect(whole[6].startsWith(rest)).toBe(true);
  });

  it.each([500, 502, 503, 504])('answers %i with a page that is not JSON', (status) => {
    const mock = failing((what, attempt) => (what === 'games' && attempt === 1 ? status : null));
    const r = get(mock, GAMES, NDJSON);
    expect(r.status).toBe(status);
    expect(r.headers['content-type']).toBe('text/html');
    expect(r.body).toContain(`<h1>${status}</h1>`);
    expect(() => JSON.parse(r.body) as unknown).toThrow();
    expect(r.cut).toBeUndefined();
    expect(games(mock)).toHaveLength(309);
  });

  it('drops the connection before anything is sent, on the requests it is told to', () => {
    const mock = failing((what, attempt) => (what === 'games' && attempt === 2 ? 'network' : null));
    expect(games(mock, '?max=5')).toHaveLength(5);
    expect(mock({ method: 'GET', url: GAMES, headers: NDJSON })).toBe('network');
    expect(games(mock, '?max=5')).toHaveLength(5);
    expect(mock.requests).toHaveLength(3);
  });

  it('can fail the profile and leave the games alone, or the other way about', () => {
    const profile = failing((what) => (what === 'user' ? 503 : null));
    expect(get(profile, USER).status).toBe(503);
    expect(games(profile, '?max=5')).toHaveLength(5);
    const dropped = failing((what) => (what === 'user' ? 'network' : null));
    expect(dropped({ method: 'GET', url: USER })).toBe('network');
    const limited = failing((what) => (what === 'user' ? 429 : null));
    expect(body<LichessError>(get(limited, USER))).toEqual({ error: 'Too many requests. Try again later.' });
    const export_ = failing((what) => (what === 'games' ? 500 : null));
    expect(get(export_, USER).status).toBe(200);
    expect(get(export_, GAMES, NDJSON).status).toBe(500);
  });

  it('can fail the request for whoever is signed in', () => {
    const mock = failing((what, attempt) => (what === 'account' && attempt === 1 ? 502 : null));
    const signed = { Authorization: `Bearer ${signIn(mock)}` };
    expect(get(mock, '/api/account', signed).status).toBe(502);
    expect(body<LichessUser>(get(mock, '/api/account', signed)).id).toBe(ME.id);
  });

  it('drops the connection before anything is sent when a cut is asked of a request that is no stream', () => {
    const mock = failing((what) => (what === 'games' ? null : { cutAfter: 3 }));
    expect(mock({ method: 'GET', url: USER })).toBe('network');
    const token = signIn(mock);
    expect(mock({ method: 'GET', url: '/api/account', headers: { Authorization: `Bearer ${token}` } })).toBe(
      'network',
    );
    expect(games(mock, '?max=5')).toHaveLength(5);
  });

  it('fails a closed account as it is told to, before it says the games are not found', () => {
    const mock = createMockLichess(SITE, [
      { ...ME, closed: true, fault: (what, attempt) => (what === 'games' && attempt === 1 ? 429 : null) },
    ]);
    expect(get(mock, GAMES, NDJSON).status).toBe(429);
    expect(get(mock, GAMES, NDJSON).status).toBe(404);
  });
});

describe('the clock of the stand-in', () => {
  /** A blitz game well inside the career, and the middle of it. */
  const X = LISTED.filter((x) => x.g.timeClass === 'blitz' && x.g.plies > 30)[80];
  const during = Math.round((X.createdAt + X.endsAt) / 2);
  const begun = LISTED.filter((x) => x.createdAt <= during);
  const ended = begun.filter((x) => x.endsAt <= during);
  const going = begun.filter((x) => during < x.endsAt);

  it('starts at the moment the last game ended, so that every game has been played', () => {
    const mock = createMockLichess(SITE, [ME]);
    expect(mock.now).toBe(Math.max(...LISTED.map((x) => x.endsAt)));
    expect(games(mock)).toHaveLength(309);
    expect(games(mock, '?ongoing=true')).toHaveLength(309);
    expect(games(mock, '?ongoing=true&finished=false')).toEqual([]);
    expect(games(mock, '?ongoing=true').every((l) => l.status !== 'started')).toBe(true);
  });

  it('starts when the last game of any of its players ended', () => {
    const long = careerOf(FIXTURES[3000].spec);
    const other = { id: 'synthetic-lichess-other', username: 'Synthetic-Lichess-Other', career: long };
    const lastOf = (career: typeof long, shift: number): number =>
      Math.max(...career.games.map((g) => lichessTimes(g, { shift }).endsAt));
    // The small career ends later than the long one.
    expect(lastOf(small, 0)).toBeGreaterThan(lastOf(long, 0));
    expect(createMockLichess(SITE, [other, ME]).now).toBe(lastOf(small, 0));
    expect(createMockLichess(SITE, [other]).now).toBe(lastOf(long, 0));
    const week = 7 * 86400;
    expect(createMockLichess(SITE, [{ ...other, shift: week }, ME]).now).toBe(lastOf(long, week));
  });

  it('can be started at any moment, and then has only the games that had begun by then', () => {
    const mock = createMockLichess(SITE, [ME], { now: during });
    expect(mock.now).toBe(during);
    expect(begun.length).toBeLessThan(309);
    expect(going.length).toBeGreaterThanOrEqual(1);
    expect(going).toContain(X);
    // What has ended, by default.
    expect(ids(games(mock))).toEqual(newestFirst(ended));
    expect(games(mock).every((l) => l.status !== 'started')).toBe(true);
    // With `ongoing`, what is still being played as well, each in its place by when it began.
    const withGoing = games(mock, '?ongoing=true');
    expect(ids(withGoing)).toEqual(newestFirst(begun));
    const goingIds = new Set(going.map((x) => idOf(x.g)));
    for (const l of withGoing) expect(l.status === 'started', l.id).toBe(goingIds.has(l.id));
    // Without `finished`, those alone. And with neither, nothing.
    expect(ids(games(mock, '?ongoing=true&finished=false'))).toEqual(newestFirst(going));
    expect(games(mock, '?finished=false')).toEqual([]);
    expect(games(mock, '?finished=false&ongoing=false')).toEqual([]);
    // Nothing that begins later is anywhere, whatever is asked.
    for (const query of ['?ongoing=true', `?ongoing=true&since=${during}`, '?ongoing=true&sort=dateAsc'])
      for (const l of games(mock, query)) expect(l.createdAt).toBeLessThanOrEqual(during);
    expect(games(mock, `?ongoing=true&since=${during}`)).toEqual([]);
  });

  it('writes a game still being played as Lichess does: started, nobody has won, no rating has moved', () => {
    const mock = createMockLichess(SITE, [ME], { now: during });
    const l = games(mock, '?ongoing=true&finished=false&clocks=true&opening=true&lastFen=true').find(
      (x) => x.id === idOf(X.g),
    )!;
    expect(l.status).toBe('started');
    expect('winner' in l).toBe(false);
    expect('ratingDiff' in l.players.white || 'ratingDiff' in l.players.black).toBe(false);
    // Half of its moves have been made, rounded down, and the last of them was made before now.
    expect(l.moves!.split(' ')).toHaveLength(Math.floor(X.g.plies / 2));
    expect(l.clocks).toHaveLength(Math.floor(X.g.plies / 2));
    expect(l.lastMoveAt).toBeLessThanOrEqual(during);
    expect(l.lastMoveAt).toBeGreaterThan(l.createdAt);
    expect(l).toEqual(asRead(X.g, { ...WRITTEN, now: during, clocks: true, opening: true, lastFen: true }));
    const pgn = pgns(get(mock, `${GAMES}?ongoing=true&finished=false`)).find((text) =>
      text.includes(`/${l.id}"]`),
    )!;
    expect(pgn).toContain('[Result "*"]');
    expect(pgn).toContain('[Termination "Unterminated"]');
    expect(pgn.endsWith(' *')).toBe(true);
  });

  it('has a game from the millisecond it begins, and not before', () => {
    const mock = createMockLichess(SITE, [ME], { now: X.createdAt - 1 });
    expect(ids(games(mock, '?ongoing=true'))).not.toContain(idOf(X.g));
    mock.now = X.createdAt;
    const l = games(mock, '?ongoing=true').find((x) => x.id === idOf(X.g))!;
    expect(l.status).toBe('started');
    expect(l.moves).toBe('');
    expect(l.lastMoveAt).toBe(l.createdAt);
  });

  it('moves when it is set, and a game that has ended by then is in the export with its result', () => {
    const mock = createMockLichess(SITE, [ME], { now: during });
    expect(ids(games(mock))).not.toContain(idOf(X.g));
    mock.now = X.endsAt - 1;
    expect(ids(games(mock))).not.toContain(idOf(X.g));
    expect(games(mock, '?ongoing=true&finished=false').map((l) => l.id)).toContain(idOf(X.g));
    mock.now = X.endsAt;
    const l = games(mock)[0];
    expect(l.id).toBe(idOf(X.g));
    expect(l).toEqual(asRead(X.g, WRITTEN));
    expect(l.status).not.toBe('started');
    expect(l.lastMoveAt).toBe(X.endsAt);
    expect(ids(games(mock, '?ongoing=true&finished=false'))).not.toContain(idOf(X.g));
    // And it can be set back.
    mock.now = during;
    expect(ids(games(mock))).toEqual(newestFirst(ended));
  });

  it('counts in the profile what has ended by now, and names the newest game still being played', () => {
    const mock = createMockLichess(SITE, [ME], { now: during });
    const user = body<LichessUser>(get(mock, USER));
    expect(user.count!.all).toBe(ended.length);
    expect(user.count!.all).toBe(games(mock).length);
    expect(user.count!.playing).toBe(going.length);
    const newest = going[going.length - 1];
    expect(user.playing).toBe(`${SITE}/${idOf(newest.g)}/${newest.g.color === 'w' ? 'white' : 'black'}`);
    expect(user.seenAt).toBeLessThanOrEqual(during);
    mock.now = Math.max(...LISTED.map((x) => x.endsAt));
    const later = body<LichessUser>(get(mock, USER));
    expect(later.count!.all).toBe(309);
    expect(later.count!.playing).toBe(0);
    expect('playing' in later).toBe(false);
  });

  it('gives a game that ended on a move no clock reading more than its plies, and with `finalClock` one more to a game that did not', () => {
    const plain = games(createMockLichess(SITE, [ME]), '?clocks=true');
    const more = games(createMockLichess(SITE, [ME], { finalClock: true }), '?clocks=true');
    const onAMove = new Set(['checkmated', 'stalemate', 'insufficient', '50move']);
    let longer = 0;
    plain.forEach((l, i) => {
      const g = byId.get(l.id)!;
      if (!l.clocks) return;
      expect(l.clocks).toHaveLength(g.plies);
      const extra = onAMove.has(g.termination) ? 0 : 1;
      expect(more[i].clocks).toHaveLength(g.plies + extra);
      expect(more[i].clocks!.slice(0, g.plies)).toEqual(l.clocks);
      longer += extra;
    });
    expect(longer).toBeGreaterThan(100);
    expect(longer).toBeLessThan(plain.length);
  });
});

describe('a player with games still being played', () => {
  const playing = (n: number): MockLichess => createMockLichess(SITE, [{ ...ME, playing: n }]);
  const [older, newer] = LISTED.slice(-2);
  const start = Math.max(...LISTED.map((x) => x.endsAt));

  it('has that many of the newest games going when the clock starts, and every other game ended', () => {
    const mock = playing(2);
    expect(mock.now).toBe(start);
    expect(ids(games(mock))).toEqual(newestFirst(LISTED.slice(0, 307)));
    const going = games(mock, '?ongoing=true&finished=false');
    expect(ids(going)).toEqual([idOf(newer.g), idOf(older.g)]);
    for (const l of going) {
      expect(l.status).toBe('started');
      expect('winner' in l).toBe(false);
      // Neither has made all its moves, and both have made some.
      const g = byId.get(l.id)!;
      expect(l.moves!.split(' ').length).toBeLessThan(g.plies);
      expect(l.moves).not.toBe('');
    }
    expect(ids(games(mock, '?ongoing=true'))).toEqual(newestFirst(LISTED));
    const user = body<LichessUser>(get(mock, USER));
    expect(user.count!.all).toBe(307);
    expect(user.count!.playing).toBe(2);
    expect(user.playing).toBe(`${SITE}/${idOf(newer.g)}/${newer.g.color === 'w' ? 'white' : 'black'}`);
  });

  it('sees them end ten minutes apart, the newest first, so the older one ends after a game that began later', () => {
    expect(PLAYING_ENDS_EVERY).toBe(600_000);
    const mock = playing(2);
    mock.now = start + PLAYING_ENDS_EVERY - 1;
    expect(games(mock, '?ongoing=true&finished=false')).toHaveLength(2);
    mock.now = start + PLAYING_ENDS_EVERY;
    expect(ids(games(mock, '?ongoing=true&finished=false'))).toEqual([idOf(older.g)]);
    const first = games(mock)[0];
    expect(first.id).toBe(idOf(newer.g));
    expect(first.lastMoveAt).toBe(start + PLAYING_ENDS_EVERY);
    // It ended as the career says it does, only later.
    const { lastMoveAt: _later, ...asPlayed } = first;
    const { lastMoveAt: _sooner, ...asPlanned } = asRead(newer.g, WRITTEN);
    expect(asPlayed).toEqual(asPlanned);
    mock.now = start + 2 * PLAYING_ENDS_EVERY - 1;
    expect(ids(games(mock, '?ongoing=true&finished=false'))).toEqual([idOf(older.g)]);
    mock.now = start + 2 * PLAYING_ENDS_EVERY;
    expect(games(mock, '?ongoing=true&finished=false')).toEqual([]);
    const all = games(mock);
    expect(ids(all)).toEqual(newestFirst(LISTED));
    expect(all[1].lastMoveAt).toBe(start + 2 * PLAYING_ENDS_EVERY);
    expect(all[1].lastMoveAt).toBeGreaterThan(all[0].lastMoveAt);
    expect(body<LichessUser>(get(mock, USER)).count).toEqual(
      body<LichessUser>(get(createMockLichess(SITE, [ME]), USER)).count,
    );
  });

  it('has the older game end unseen by a reader that asks only for games since the newest one it has', () => {
    const mock = playing(2);
    // A first visit: everything that has ended.
    const have = new Map(games(mock).map((l) => [l.id, l]));
    let newest = Math.max(...[...have.values()].map((l) => l.createdAt));
    expect(have.size).toBe(307);
    const visit = (): void => {
      for (const l of games(mock, `?since=${newest}`)) have.set(l.id, l);
      newest = Math.max(...[...have.values()].map((l) => l.createdAt));
    };
    mock.now = start + PLAYING_ENDS_EVERY;
    visit();
    expect(have.size).toBe(308);
    expect(have.has(idOf(newer.g))).toBe(true);
    // The older game ends now, behind the newest game the reader has, and `since` passes it by.
    mock.now = start + 2 * PLAYING_ENDS_EVERY;
    visit();
    expect(have.size).toBe(308);
    expect(have.has(idOf(older.g))).toBe(false);
    // It is in the export all the same, for a reader that asks from far enough back.
    expect(ids(games(mock, `?since=${older.createdAt}`))).toEqual([idOf(newer.g), idOf(older.g)]);
  });

  it('has no more games put off than have begun, and none when none are asked for', () => {
    expect(games(playing(0))).toHaveLength(309);
    const now = LISTED[40].endsAt;
    const begun = LISTED.filter((x) => x.createdAt <= now);
    expect(begun.length).toBeGreaterThan(40);
    expect(begun.length).toBeLessThan(60);
    const early = createMockLichess(SITE, [{ ...ME, playing: 500 }], { now });
    expect(ids(games(early, '?ongoing=true&finished=false'))).toEqual(newestFirst(begun));
    expect(games(early)).toEqual([]);
    const user = body<LichessUser>(get(early, USER));
    expect(user.count!.all).toBe(0);
    expect(user.count!.playing).toBe(begun.length);
  });

  it('has a game being played written afresh each time, with more of its moves as time passes', () => {
    const mock = playing(1);
    const at = (ms: number): number => {
      mock.now = ms;
      return games(mock, '?ongoing=true&finished=false')[0].moves!.split(' ').length;
    };
    const early = at(start + 60_000);
    const late = at(start + 540_000);
    expect(late).toBeGreaterThan(early);
    expect(late).toBeLessThan(newer.g.plies);
  });
});

const VERIFIER = 'dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk';
const OTHER_VERIFIER = 'another-verifier-of-the-right-length.0123456789';
const CLIENT = 'example.com';
const REDIRECT = 'https://example.com/signed-in';

/** The request that opens the consent screen. A value of null leaves the parameter out. */
function authorise(mock: MockLichess, change: Record<string, string | null> = {}): LichessReply {
  const q = new URLSearchParams();
  const all: Record<string, string | null> = {
    response_type: 'code',
    client_id: CLIENT,
    redirect_uri: REDIRECT,
    code_challenge_method: 'S256',
    code_challenge: pkceChallenge(VERIFIER),
    state: 'a-state-of-the-test',
    ...change,
  };
  for (const [k, v] of Object.entries(all)) if (v !== null) q.set(k, v);
  return get(mock, `/oauth?${q.toString()}`);
}
/** Where the consent screen sends the browser. */
const landed = (r: LichessReply): URL => {
  expect(r.status).toBe(302);
  return new URL(r.headers.location);
};
const codeOf = (r: LichessReply): string => landed(r).searchParams.get('code')!;
/** The code exchanged for a token. A value of null leaves the field out. */
function exchange(mock: MockLichess, code: string, change: Record<string, string | null> = {}): LichessReply {
  const form = new URLSearchParams();
  const all: Record<string, string | null> = {
    grant_type: 'authorization_code',
    code,
    code_verifier: VERIFIER,
    redirect_uri: REDIRECT,
    client_id: CLIENT,
    ...change,
  };
  for (const [k, v] of Object.entries(all)) if (v !== null) form.set(k, v);
  return ok(
    mock({
      method: 'POST',
      url: '/api/token',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: form.toString(),
    }),
  );
}
/** The whole of signing in, down to the token. */
function signIn(mock: MockLichess, change: Record<string, string | null> = {}): string {
  const r = exchange(mock, codeOf(authorise(mock, change)));
  expect(r.status).toBe(200);
  return body<LichessToken>(r).access_token;
}
/**
 * A code or a token of the right shape that no mock ever gave. It is put together here and
 * not written out, so that no file of this public repository holds a string that a scanner
 * for leaked secrets could take for a real one.
 */
const neverGiven = (prefix: 'liu_' | 'lio_'): string => prefix + 'NeverGivenToAnyone'.padEnd(32, '0');
const refusedWith = (r: LichessReply, error: string): void => {
  expect(r.status).toBe(400);
  expect(r.headers['content-type']).toBe('application/json');
  const said = body<LichessOAuthError>(r);
  expect(said.error).toBe(error);
  expect(typeof said.error_description).toBe('string');
  expect(Object.keys(said).sort()).toEqual(['error', 'error_description']);
};

describe('signing in', () => {
  it('sends the browser back to the redirect address with a code and the state it was given', () => {
    const mock = createMockLichess(SITE, [ME]);
    const r = authorise(mock);
    expect(r.status).toBe(302);
    expect(r.body).toBe('');
    const back = landed(r);
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect([...back.searchParams.keys()]).toEqual(['code', 'state']);
    expect(back.searchParams.get('state')).toBe('a-state-of-the-test');
    expect(back.searchParams.get('code')).toMatch(/^liu_[A-Za-z0-9]{32}$/);
  });

  it('keeps what the redirect address already asks, and sends no state when none was given', () => {
    const mock = createMockLichess(SITE, [ME]);
    const back = landed(
      authorise(mock, { redirect_uri: 'http://localhost:8000/?u=someone&lichess=1', state: null }),
    );
    expect(`${back.origin}${back.pathname}`).toBe('http://localhost:8000/');
    expect([...back.searchParams.keys()]).toEqual(['u', 'lichess', 'code']);
    expect(back.searchParams.get('u')).toBe('someone');
    // A state comes back exactly as it went, whatever is in it.
    const odd = 'a state & more = 100% / ü';
    expect(landed(authorise(mock, { state: odd })).searchParams.get('state')).toBe(odd);
  });

  it('shows a page and sends the browser nowhere when it is not told who asks, or where to send the browser back', () => {
    const mock = createMockLichess(SITE, [ME]);
    for (const [change, says] of [
      [{ client_id: null }, 'client_id required'],
      [{ client_id: '' }, 'client_id required'],
      [{ redirect_uri: null }, 'redirect_uri required'],
      [{ redirect_uri: '/signed-in' }, 'redirect_uri invalid'],
    ] as const) {
      const r = authorise(mock, change);
      expect(r.status, says).toBe(400);
      expect(r.headers['content-type']).toBe('text/html');
      expect(r.body).toContain(`<h1>${says}</h1>`);
      expect('location' in r.headers).toBe(false);
    }
  });

  it('sends the browser back with the error, and the state, when anything else is wrong with the request', () => {
    const mock = createMockLichess(SITE, [ME]);
    for (const [change, error, says] of [
      [{ response_type: null }, 'invalid_request', 'response_type required'],
      [{ response_type: 'token' }, 'unsupported_response_type', 'supported response types: code'],
      [{ code_challenge_method: null }, 'invalid_request', 'code_challenge_method required'],
      [{ code_challenge_method: 'plain' }, 'invalid_request', 'supported code challenge methods: S256'],
      [{ code_challenge: null }, 'invalid_request', 'code_challenge required'],
    ] as const) {
      const back = landed(authorise(mock, change));
      expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
      expect([...back.searchParams.keys()], says).toEqual(['error', 'error_description', 'state']);
      expect(back.searchParams.get('error')).toBe(error);
      expect(back.searchParams.get('error_description')).toBe(says);
      expect(back.searchParams.get('state')).toBe('a-state-of-the-test');
    }
    // No code was made for any of them: the next one is the first.
    const first = codeOf(authorise(createMockLichess(SITE, [ME])));
    expect(codeOf(authorise(mock))).toBe(first);
  });

  it('gives a token for the code when the verifier is the one the challenge was made from', () => {
    const mock = createMockLichess(SITE, [ME]);
    const r = exchange(mock, codeOf(authorise(mock)));
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/json');
    const token = body<LichessToken>(r);
    expect(Object.keys(token)).toEqual(['token_type', 'access_token', 'expires_in']);
    expect(token.token_type).toBe('Bearer');
    expect(token.access_token).toMatch(/^lio_[A-Za-z0-9]{32}$/);
    // About a year, in seconds.
    expect(token.expires_in).toBeGreaterThan(360 * 86400);
    expect(token.expires_in).toBeLessThanOrEqual(366 * 86400);
  });

  it('refuses a verifier that the challenge was not made from', () => {
    const mock = createMockLichess(SITE, [ME]);
    refusedWith(exchange(mock, codeOf(authorise(mock)), { code_verifier: OTHER_VERIFIER }), 'invalid_grant');
    // One character out is as wrong as any.
    const near = `${VERIFIER.slice(0, -1)}j`;
    refusedWith(exchange(mock, codeOf(authorise(mock)), { code_verifier: near }), 'invalid_grant');
    // The challenge is the hash of the verifier. The verifier itself will not do in its place.
    const plain = codeOf(authorise(mock, { code_challenge: VERIFIER }));
    refusedWith(exchange(mock, plain), 'invalid_grant');
    // Nor will the challenge do for the verifier.
    refusedWith(
      exchange(mock, codeOf(authorise(mock)), { code_verifier: pkceChallenge(VERIFIER) }),
      'invalid_grant',
    );
    expect(mock.requests.filter((req) => req.method === 'POST')).toHaveLength(4);
  });

  it('holds a verifier to the length and the characters RFC 7636 allows', () => {
    const mock = createMockLichess(SITE, [ME]);
    const made = (verifier: string): string =>
      codeOf(authorise(mock, { code_challenge: pkceChallenge(verifier) }));
    for (const verifier of ['a'.repeat(42), 'a'.repeat(129), `${'a'.repeat(42)}+`, `${'a'.repeat(42)} `])
      refusedWith(exchange(mock, made(verifier), { code_verifier: verifier }), 'invalid_request');
    for (const verifier of ['a'.repeat(43), 'a'.repeat(128), `${'-._~'.repeat(11)}0`])
      expect(exchange(mock, made(verifier), { code_verifier: verifier }).status).toBe(200);
  });

  it('gives a token for a code once, and never again', () => {
    const mock = createMockLichess(SITE, [ME]);
    const code = codeOf(authorise(mock));
    expect(exchange(mock, code).status).toBe(200);
    refusedWith(exchange(mock, code), 'invalid_grant');
    refusedWith(exchange(mock, code), 'invalid_grant');
  });

  it('spends a code on an attempt that fails, so the right verifier is too late afterwards', () => {
    const mock = createMockLichess(SITE, [ME]);
    const code = codeOf(authorise(mock));
    refusedWith(exchange(mock, code, { code_verifier: OTHER_VERIFIER }), 'invalid_grant');
    refusedWith(exchange(mock, code), 'invalid_grant');
  });

  it('refuses a redirect address or a client that is not the one the code was asked for with', () => {
    const mock = createMockLichess(SITE, [ME]);
    refusedWith(
      exchange(mock, codeOf(authorise(mock)), { redirect_uri: 'https://example.com/elsewhere' }),
      'invalid_grant',
    );
    // To the letter: a slash more is another address.
    refusedWith(exchange(mock, codeOf(authorise(mock)), { redirect_uri: `${REDIRECT}/` }), 'invalid_grant');
    refusedWith(exchange(mock, codeOf(authorise(mock)), { client_id: 'example.org' }), 'invalid_grant');
    expect(exchange(mock, codeOf(authorise(mock))).status).toBe(200);
  });

  it('refuses a code it never gave', () => {
    const mock = createMockLichess(SITE, [ME]);
    expect(neverGiven('liu_')).toMatch(/^liu_[A-Za-z0-9]{32}$/);
    refusedWith(exchange(mock, neverGiven('liu_')), 'invalid_grant');
    // Nor one that another mock gave.
    const elsewhere = createMockLichess('https://lichess.dev', [ME]);
    refusedWith(exchange(mock, codeOf(authorise(elsewhere))), 'invalid_grant');
  });

  it('refuses an exchange that leaves something out, and one that asks for another kind of grant', () => {
    const mock = createMockLichess(SITE, [ME]);
    for (const field of ['grant_type', 'code', 'code_verifier', 'redirect_uri', 'client_id']) {
      const r = exchange(mock, codeOf(authorise(mock)), { [field]: null });
      refusedWith(r, 'invalid_request');
      expect(body<LichessOAuthError>(r).error_description).toContain(field);
    }
    refusedWith(
      exchange(mock, codeOf(authorise(mock)), { grant_type: 'refresh_token' }),
      'unsupported_grant_type',
    );
    refusedWith(ok(mock({ method: 'POST', url: '/api/token' })), 'invalid_request');
    // Leaving something out does not spend the code: Lichess never looked at it.
    const code = codeOf(authorise(mock));
    refusedWith(exchange(mock, code, { client_id: null }), 'invalid_request');
    expect(exchange(mock, code).status).toBe(200);
  });

  it('sends the browser back with "access_denied" and the state when the player says no', () => {
    const mock = createMockLichess(SITE, [ME], { refuse: true });
    expect(mock.refuse).toBe(true);
    const back = landed(authorise(mock));
    expect(`${back.origin}${back.pathname}`).toBe(REDIRECT);
    expect([...back.searchParams.keys()]).toEqual(['error', 'error_description', 'state']);
    expect(back.searchParams.get('error')).toBe('access_denied');
    expect(back.searchParams.get('error_description')).toBe('user cancelled authorization');
    expect(back.searchParams.get('state')).toBe('a-state-of-the-test');
    // The player can change their mind, and change it back.
    mock.refuse = false;
    expect(landed(authorise(mock)).searchParams.get('code')).toMatch(/^liu_/);
    mock.refuse = true;
    expect(landed(authorise(mock)).searchParams.has('code')).toBe(false);
    expect(createMockLichess(SITE, [ME]).refuse).toBe(false);
  });

  it('signs in the player the request hints at, in any case, or else the first', () => {
    const other = { ...ME, id: 'synthetic-lichess-other', username: 'Synthetic-Lichess-Other' };
    const mock = createMockLichess(SITE, [ME, other]);
    const account = (token: string): LichessUser =>
      body<LichessUser>(get(mock, '/api/account', { Authorization: `Bearer ${token}` }));
    expect(account(signIn(mock)).id).toBe(ME.id);
    expect(account(signIn(mock, { username: other.id })).id).toBe(other.id);
    expect(account(signIn(mock, { username: 'SYNTHETIC-Lichess-Other' })).id).toBe(other.id);
    expect(account(signIn(mock, { username: 'nobody-at-all' })).id).toBe(ME.id);
  });

  it('says who is signed in: the profile that anyone can read, for the token it is asked with', () => {
    const mock = createMockLichess(SITE, [ME]);
    const token = signIn(mock);
    const r = get(mock, '/api/account', { Authorization: `Bearer ${token}` });
    expect(r.status).toBe(200);
    expect(r.headers['content-type']).toBe('application/json');
    expect(body(r)).toEqual(body(get(mock, USER)));
    // The header's name and the word "Bearer" are read in any case.
    expect(get(mock, '/api/account', { authorization: `bearer ${token}` }).status).toBe(200);
    expect(get(mock, '/api/account', { AUTHORIZATION: `Bearer  ${token}` }).status).toBe(200);
  });

  it('answers 401 to a request for whoever is signed in that comes with no token', () => {
    const r = get(createMockLichess(SITE, [ME]), '/api/account');
    expect(r.status).toBe(401);
    expect(r.headers['content-type']).toBe('application/json');
    expect(body<LichessError>(r)).toEqual({ error: 'Missing authorization header' });
  });

  it('answers 401 to a token it never gave, whatever the request is for', () => {
    const mock = createMockLichess(SITE, [ME]);
    signIn(mock);
    for (const authorization of [`Bearer ${neverGiven('lio_')}`, 'Bearer ', 'Basic abc', 'nonsense']) {
      for (const url of ['/api/account', USER, GAMES, '/api/user/nobody-at-all']) {
        const r = get(mock, url, { ...NDJSON, Authorization: authorization });
        expect(r.status, `${authorization} ${url}`).toBe(401);
        expect(body<LichessError>(r)).toEqual({ error: 'No such token' });
      }
      expect(
        ok(mock({ method: 'DELETE', url: '/api/token', headers: { Authorization: authorization } })).status,
      ).toBe(401);
    }
  });

  it('reads public things with a token as it does without one', () => {
    const mock = createMockLichess(SITE, [ME]);
    const signed = { Authorization: `Bearer ${signIn(mock)}` };
    expect(body(get(mock, USER, signed))).toEqual(body(get(mock, USER)));
    expect(get(mock, `${GAMES}?max=20`, { ...NDJSON, ...signed }).body).toBe(
      get(mock, `${GAMES}?max=20`, NDJSON).body,
    );
  });

  it('gives up a token when asked, and refuses it from then on', () => {
    const mock = createMockLichess(SITE, [ME]);
    const token = signIn(mock);
    const kept = signIn(mock);
    const signed = { Authorization: `Bearer ${token}` };
    expect(get(mock, '/api/account', signed).status).toBe(200);
    const r = ok(mock({ method: 'DELETE', url: '/api/token', headers: signed }));
    expect(r.status).toBe(204);
    expect(r.body).toBe('');
    expect('content-type' in r.headers).toBe(false);
    for (const url of ['/api/account', USER, GAMES]) {
      const after = get(mock, url, { ...NDJSON, ...signed });
      expect(after.status, url).toBe(401);
      expect(body<LichessError>(after)).toEqual({ error: 'No such token' });
    }
    // It cannot be given up twice, and no other token went with it.
    expect(ok(mock({ method: 'DELETE', url: '/api/token', headers: signed })).status).toBe(401);
    expect(get(mock, '/api/account', { Authorization: `Bearer ${kept}` }).status).toBe(200);
    // Without the token, everything public is as it was.
    expect(games(mock, '?max=5')).toHaveLength(5);
  });

  it('answers 401 to a request to give up a token that names none', () => {
    const r = ok(createMockLichess(SITE, [ME])({ method: 'DELETE', url: '/api/token' }));
    expect(r.status).toBe(401);
    expect(body<LichessError>(r)).toEqual({ error: 'Missing authorization header' });
  });

  it('hands out the same codes and tokens on every run, and never the same one twice', () => {
    const run = (): string[] => {
      const mock = createMockLichess(SITE, [ME]);
      const given: string[] = [];
      for (let i = 0; i < 20; i++) {
        const code = codeOf(authorise(mock));
        given.push(code, body<LichessToken>(exchange(mock, code)).access_token);
      }
      return given;
    };
    const given = run();
    expect(run()).toEqual(given);
    expect(new Set(given).size).toBe(40);
    // Lichess's own description of a token: these characters, and nothing to rely on in the prefix.
    for (const secret of given) expect(secret).toMatch(/^[A-Za-z0-9_]+$/);
  });
});

describe('every answer of the stand-in', () => {
  it('lets a page on any site read it, and names its headers in lower case', () => {
    const mock = createMockLichess(SITE, [
      ME,
      {
        ...ME,
        id: 'synthetic-lichess-failing',
        username: 'Synthetic-Lichess-Failing',
        fault: (what, attempt) =>
          what === 'user'
            ? attempt === 1
              ? 429
              : 503
            : attempt === 1
              ? { cutAfter: 3, midLine: true }
              : null,
      },
      { ...ME, id: 'synthetic-lichess-closed', username: 'Synthetic-Lichess-Closed', closed: true },
    ]);
    const code = codeOf(authorise(mock));
    const token = signIn(mock);
    const signed = { Authorization: `Bearer ${token}` };
    const replies: [string, LichessReply][] = [
      ['a profile', get(mock, USER)],
      ['an export as JSON', get(mock, `${GAMES}?max=2`, NDJSON)],
      ['an export as PGN', get(mock, `${GAMES}?max=2`)],
      ['an export of nothing', get(mock, `${GAMES}?perfType=ultraBullet`, NDJSON)],
      ['nobody', get(mock, '/api/user/nobody-at-all')],
      ['no such address', get(mock, '/api/elsewhere')],
      ['a limit', get(mock, '/api/user/synthetic-lichess-failing')],
      ['a server error', get(mock, '/api/user/synthetic-lichess-failing')],
      ['a stream that is cut', get(mock, '/api/games/user/synthetic-lichess-failing', NDJSON)],
      ['a closed account', get(mock, '/api/user/synthetic-lichess-closed')],
      ['the games of a closed account', get(mock, '/api/games/user/synthetic-lichess-closed', NDJSON)],
      ['the consent screen', authorise(mock)],
      ['a consent screen that cannot open', authorise(mock, { client_id: null })],
      ['a token', exchange(mock, code)],
      ['a token refused', exchange(mock, code)],
      ['the account', get(mock, '/api/account', signed)],
      ['the account with no token', get(mock, '/api/account')],
      ['a token given up', ok(mock({ method: 'DELETE', url: '/api/token', headers: signed }))],
      ['a token that was given up', get(mock, '/api/account', signed)],
    ];
    expect(replies.map(([, r]) => r.status)).toEqual([
      200, 200, 200, 200, 404, 404, 429, 503, 200, 200, 404, 302, 400, 200, 400, 200, 401, 204, 401,
    ]);
    for (const [what, r] of replies) {
      expect(r.headers['access-control-allow-origin'], what).toBe('*');
      for (const name of Object.keys(r.headers)) expect(name, what).toBe(name.toLowerCase());
      expect(typeof r.body, what).toBe('string');
    }
  });
});

describe('what the stand-in was asked', () => {
  it('is kept, every request in order, as it was sent', () => {
    const mock = createMockLichess(SITE, [
      { ...ME, fault: (what, attempt) => (what === 'games' && attempt === 2 ? 'network' : null) },
    ]);
    expect(mock.requests).toEqual([]);
    const sent: LichessRequest[] = [
      { method: 'GET', url: USER },
      {
        method: 'GET',
        url: `${SITE}${GAMES}?max=5&since=1700000000000`,
        headers: { Accept: 'application/x-ndjson', 'User-Agent': 'a test' },
      },
      { method: 'GET', url: GAMES, headers: { accept: 'application/x-ndjson' } },
      {
        method: 'POST',
        url: '/api/token',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: 'grant_type=authorization_code&code=liu_none',
      },
      { method: 'GET', url: '/api/user/nobody-at-all' },
      { method: 'DELETE', url: '/api/token', headers: { Authorization: 'Bearer lio_none' } },
      { method: 'GET', url: '/api/account' },
    ];
    const answers = sent.map((req) => mock(req));
    expect(answers.map((r) => (r === 'network' ? r : r.status))).toEqual([
      200,
      200,
      'network',
      400,
      404,
      401,
      401,
    ]);
    expect(mock.requests).toEqual(sent);
    expect(mock.requests).toHaveLength(7);
    // What a test most often asks: how many times was Lichess sent a request for games?
    expect(mock.requests.filter((req) => req.url.includes('/api/games/user/'))).toHaveLength(2);
  });

  it('is a copy, so a request that is changed after it was sent is kept as it was', () => {
    const mock = createMockLichess(SITE, [ME]);
    const req: LichessRequest = { method: 'GET', url: `${GAMES}?max=1`, headers: { ...NDJSON } };
    mock(req);
    req.url = '/api/user/somebody-else';
    req.headers!.Accept = 'text/plain';
    expect(mock.requests).toEqual([{ method: 'GET', url: `${GAMES}?max=1`, headers: NDJSON }]);
  });

  it('is kept by each mock for itself', () => {
    const one = createMockLichess(SITE, [ME]);
    const two = createMockLichess(SITE, [ME]);
    get(one, USER);
    expect(one.requests).toHaveLength(1);
    expect(two.requests).toHaveLength(0);
  });
});

describe('the accounts of the development server', () => {
  const NAMES = [
    'synthetic-lichess-800-games',
    'synthetic-lichess-3000-games',
    'synthetic-lichess-limited-once',
    'synthetic-lichess-rate-limited',
    'synthetic-lichess-stream-cut',
    'synthetic-lichess-two-playing',
    'synthetic-lichess-closed',
  ];
  const dev = (): MockLichess => createMockLichess(SITE, lichessPlayers());
  const YEAR = 365.25 * 86400;

  it('are these seven, each spelt with capitals by its player', () => {
    const players = lichessPlayers();
    expect(players.map((p) => p.id)).toEqual(NAMES);
    expect(players.map((p) => p.username)).toEqual([
      'Synthetic-Lichess-800-Games',
      'Synthetic-Lichess-3000-Games',
      'Synthetic-Lichess-Limited-Once',
      'Synthetic-Lichess-Rate-Limited',
      'Synthetic-Lichess-Stream-Cut',
      'Synthetic-Lichess-Two-Playing',
      'Synthetic-Lichess-Closed',
    ]);
    for (const p of players) expect(p.username.toLowerCase()).toBe(p.id);
    // A username on either site has 2 to 30 characters, so a longer one could never be typed into the form.
    for (const p of players) expect(isUsername(p.id)).toBe(true);
  });

  it('each have a profile, and nobody else has: any other name is not found', () => {
    const mock = dev();
    for (const name of NAMES) {
      const user = body<LichessUser>(get(mock, `/api/user/${name}`));
      expect(user.id).toBe(name);
      expect(user.username.toLowerCase()).toBe(name);
    }
    for (const name of [
      'synthetic-player-300-games',
      'synthetic-lichess-300-games',
      'synthetic-lichess',
      'lichess',
    ]) {
      expect(get(mock, `/api/user/${name}`).status, name).toBe(404);
      expect(get(mock, `/api/games/user/${name}`, NDJSON).status, name).toBe(404);
    }
  });

  it('give synthetic-lichess-800-games a career of its own: 800 standard games and 23 variant games, all ended within three years', () => {
    const { career } = lichessPlayers()[0];
    expect(career).toBe(careerOf(seededFixture('lichess', 800).spec));
    expect(career.games.filter((g) => g.rules === 'chess')).toHaveLength(800);
    expect(career.games.filter((g) => g.rules !== 'chess')).toHaveLength(23);
    const ends = career.games.map((g) => g.end);
    expect(Math.max(...ends)).toBeLessThanOrEqual(career.spec.end);
    expect(Math.min(...ends)).toBeGreaterThanOrEqual(career.spec.end - 3 * YEAR);
    // And they fill the three years: the first and the last end more than 2.9 years apart.
    expect((Math.max(...ends) - Math.min(...ends)) / YEAR).toBeGreaterThan(2.9);
    // It is no other account's career.
    for (const size of [300, 3000, 20000] as const) expect(career).not.toBe(careerOf(FIXTURES[size].spec));
    const all = games(dev(), '', NAMES[0]);
    expect(all).toHaveLength(823);
    expect(all.filter((l) => l.variant === 'standard')).toHaveLength(800);
    expect(body<LichessUser>(get(dev(), `/api/user/${NAMES[0]}`)).count!.all).toBe(823);
  });

  it('give synthetic-lichess-3000-games the games chess.com’s stand-in gives synthetic-player-3000-games', () => {
    expect(lichessPlayers()[1].career).toBe(careerOf(FIXTURES[3000].spec));
    const tag = (pgn: string, name: string): string => new RegExp(`\\[${name} "([^"]*)"\\]`).exec(pgn)![1];
    const began = (a: ArchiveGame): number =>
      Date.parse(`${tag(a.pgn!, 'UTCDate').replace(/\./g, '-')}T${tag(a.pgn!, 'UTCTime')}Z`) / 1000;
    // chess.com files a game under the month it ended in. Lichess goes by when it began.
    const there = download(standardPlayer(3000))
      .months.flatMap((m) => m.games)
      .sort((a, b) => began(a) - began(b));
    const here = games(dev(), '?sort=dateAsc&clocks=true', NAMES[1]);
    expect(here).toHaveLength(3086);
    expect(there).toHaveLength(3086);
    const name = (n: string): string =>
      n === 'Synthetic-Lichess-3000-Games' ? 'Synthetic-Player-3000-Games' : n;
    here.forEach((l, i) => {
      const a = there[i];
      const read = moves(a.pgn!, true);
      expect(l.moves, l.id).toBe(read.san.join(' '));
      expect(Math.floor(l.createdAt / 1000)).toBe(began(a));
      expect(Math.floor(l.lastMoveAt / 1000)).toBe(a.end_time);
      expect(name(l.players.white.user!.name)).toBe(a.white!.username);
      expect(name(l.players.black.user!.name)).toBe(a.black!.username);
      expect(l.winner).toBe(
        a.white!.result === 'win' ? 'white' : a.black!.result === 'win' ? 'black' : undefined,
      );
      expect(l.rated).toBe(a.rated);
      // The rating chess.com shows is the one after the game.
      expect(l.players.white.rating! + (l.players.white.ratingDiff ?? 0)).toBe(a.white!.rating);
      expect(l.players.black.rating! + (l.players.black.ratingDiff ?? 0)).toBe(a.black!.rating);
      // chess.com writes a clock to the tenth of a second, and Lichess to the hundredth.
      if (l.clocks) expect(l.clocks).toEqual(read.clk.map((seconds) => Math.round(seconds! * 100)));
    });
  });

  it('limit synthetic-lichess-limited-once on its first request for games, and never again', () => {
    const mock = dev();
    expect(get(mock, `/api/user/${NAMES[2]}`).status).toBe(200);
    const first = get(mock, `/api/games/user/${NAMES[2]}`, NDJSON);
    expect(first.status).toBe(429);
    expect(body<LichessError>(first)).toEqual({ error: 'Too many requests. Try again later.' });
    for (let attempt = 2; attempt <= 4; attempt++) expect(games(mock, '', NAMES[2])).toHaveLength(309);
    // Nobody else was limited.
    expect(games(mock, '?max=3', NAMES[1])).toHaveLength(3);
  });

  it('limit synthetic-lichess-rate-limited on every request for games, and still show its profile', () => {
    const mock = dev();
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(get(mock, `/api/games/user/${NAMES[3]}`, NDJSON).status).toBe(429);
      expect(get(mock, `/api/games/user/${NAMES[3]}?max=1`).status).toBe(429);
    }
    const user = body<LichessUser>(get(mock, `/api/user/${NAMES[3]}`));
    expect(user.count!.all).toBe(309);
  });

  it('drop the first export of synthetic-lichess-stream-cut after 150 games, halfway through the next, and complete the second', () => {
    const mock = dev();
    const first = get(mock, `/api/games/user/${NAMES[4]}`, NDJSON);
    expect(first.status).toBe(200);
    expect(first.cut).toBe(true);
    const parts = first.body.split('\n');
    expect(parts).toHaveLength(151);
    const whole = parts.slice(0, 150).map((line) => JSON.parse(line) as LichessGame);
    expect(ids(whole)).toEqual(newestFirst(LISTED, NAMES[4]).slice(0, 150));
    expect(parts[150]).not.toBe('');
    expect(() => JSON.parse(parts[150]) as unknown).toThrow();
    const second = get(mock, `/api/games/user/${NAMES[4]}`, NDJSON);
    expect('cut' in second).toBe(false);
    expect(ids(lines(second))).toEqual(newestFirst(LISTED, NAMES[4]));
    expect(second.body.split('\n')[150].startsWith(parts[150])).toBe(true);
    expect(games(mock, '', NAMES[4])).toHaveLength(309);
    // A first request that asks for no more than 150 games is not cut, and it was the first all the same.
    const again = dev();
    expect(games(again, '?max=150', NAMES[4])).toHaveLength(150);
    expect(games(again, '', NAMES[4])).toHaveLength(309);
    // One more game, and it is.
    expect(get(dev(), `/api/games/user/${NAMES[4]}?max=151`, NDJSON).cut).toBe(true);
  });

  it('have the two newest games of synthetic-lichess-two-playing still being played', () => {
    const mock = dev();
    const going = games(mock, '?ongoing=true&finished=false', NAMES[5]);
    expect(ids(going)).toEqual(newestFirst(LISTED.slice(-2), NAMES[5]));
    expect(going.every((l) => l.status === 'started')).toBe(true);
    expect(games(mock, '', NAMES[5])).toHaveLength(307);
    const user = body<LichessUser>(get(mock, `/api/user/${NAMES[5]}`));
    expect(user.count!.playing).toBe(2);
    expect(user.count!.all).toBe(307);
    expect(user.playing).toContain(going[0].id);
    // Nobody else has a game going.
    for (const name of NAMES.filter((n) => n !== NAMES[5] && n !== NAMES[6]))
      expect(body<LichessUser>(get(mock, `/api/user/${name}`)).count!.playing, name).toBe(0);
    // They end when the clock is moved on, and not before.
    mock.now += 2 * PLAYING_ENDS_EVERY;
    expect(games(mock, '?ongoing=true&finished=false', NAMES[5])).toEqual([]);
    expect(games(mock, '', NAMES[5])).toHaveLength(309);
  });

  it('say synthetic-lichess-closed is closed', () => {
    const mock = dev();
    expect(JSON.parse(get(mock, `/api/user/${NAMES[6]}`).body)).toEqual({
      id: NAMES[6],
      username: 'Synthetic-Lichess-Closed',
      disabled: true,
    });
    expect(get(mock, `/api/games/user/${NAMES[6]}`, NDJSON).status).toBe(404);
  });

  it('give the last five the 309 games of synthetic-player-300-games', () => {
    const players = lichessPlayers();
    expect(players).toHaveLength(7);
    for (const p of players.slice(2)) {
      expect(p.career, p.id).toBe(small);
      expect(p.career.games).toHaveLength(309);
    }
    expect(players[0].career).not.toBe(small);
    expect(players[1].career).not.toBe(small);
    expect(FIXTURES[300].user).toBe('synthetic-player-300-games');
  });

  it('start the clock when the last game of them all ended, on the evening of 8 December 2026', () => {
    const mock = devMockLichess('http://localhost:8000/mock-lichess-clock');
    const last = Math.max(
      ...lichessPlayers().map((p) =>
        Math.max(...p.career.games.map((g) => lichessTimes(g, { shift: 0 }).endsAt)),
      ),
    );
    expect(mock.now).toBe(last);
    expect(new Date(mock.now).toISOString()).toMatch(/^2026-12-08T21:07:50\.\d{3}Z$/);
    // Until someone moves it, the two games are never finished.
    expect(games(mock, '?ongoing=true&finished=false', NAMES[5])).toHaveLength(2);
    expect(games(mock, '?ongoing=true&finished=false', NAMES[5])).toHaveLength(2);
  });

  it('are served by one stand-in for each address, which keeps what has happened to it', () => {
    const base = 'http://localhost:8000/mock-lichess';
    const mock = devMockLichess(base);
    expect(devMockLichess(base)).toBe(mock);
    expect(devMockLichess('http://127.0.0.1:8000/mock-lichess')).not.toBe(mock);
    expect(body<LichessUser>(get(mock, `/mock-lichess/api/user/${NAMES[0]}`)).url).toBe(
      `${base}/@/Synthetic-Lichess-800-Games`,
    );
    // The first request for these games was limited, and it stays the first for as long as the server runs.
    expect(get(devMockLichess(base), `/mock-lichess/api/games/user/${NAMES[2]}`, NDJSON).status).toBe(429);
    expect(get(devMockLichess(base), `/mock-lichess/api/games/user/${NAMES[2]}`, NDJSON).status).toBe(200);
    expect(devMockLichess(base).requests).toHaveLength(3);
  });
});
