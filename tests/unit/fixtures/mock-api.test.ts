// The stand-in for api.chess.com: what it answers, and the ways it can be made to fail.

import { describe, expect, it } from 'vitest';
import type { ArchiveGame } from '../../../src/core/types.ts';
import { AWKWARD_USER, awkwardArchive } from '../../../src/fixtures/awkward.ts';
import { devMockApi, mockPlayers } from '../../../src/fixtures/dev-server.ts';
import {
  BLOCKED_BODY,
  createMockApi,
  type MockResponse,
  type WrittenArchive,
} from '../../../src/fixtures/mock-api.ts';
import { FIXTURES, careerOf } from '../../../src/fixtures/standard.ts';

const API = 'https://api.chess.com/pub';
const player = { ...FIXTURES[300], career: careerOf(FIXTURES[300].spec) };
const ok = (r: MockResponse | 'network'): MockResponse => {
  if (r === 'network') throw new Error('The connection dropped.');
  return r;
};
const body = <T>(r: MockResponse | 'network'): T => JSON.parse(ok(r).body) as T;

describe('the mock API', () => {
  it('answers for a profile, the list of archives and a month', () => {
    const api = createMockApi(API, [player]);
    const profile = body<{ username: string }>(api('/pub/player/synthetic-player-300-games'));
    expect(profile.username).toBe('synthetic-player-300-games');
    const { archives } = body<{ archives: string[] }>(
      api('/pub/player/synthetic-player-300-games/games/archives'),
    );
    expect(archives).toHaveLength(12);
    expect(archives[0]).toBe(`${API}/player/synthetic-player-300-games/games/2026/01`);
    let games = 0;
    for (const url of archives) {
      const r = ok(api(new URL(url).pathname));
      expect(r.status).toBe(200);
      expect(r.headers['content-type']).toContain('application/json');
      expect(r.headers['access-control-allow-origin']).toBe('*');
      games += (JSON.parse(r.body) as { games: unknown[] }).games.length;
    }
    expect(games).toBe(309);
  });

  it('takes the username in any case, as chess.com does', () => {
    const api = createMockApi(API, [player]);
    expect(ok(api('/pub/player/Synthetic-Player-300-Games')).status).toBe(200);
    expect(ok(api('/pub/player/SYNTHETIC-PLAYER-300-GAMES/games/archives')).status).toBe(200);
  });

  it('says "not found" for anyone else, and for an address that is not the API', () => {
    const api = createMockApi(API, [player]);
    const r = ok(api('/pub/player/nobody-at-all'));
    expect(r.status).toBe(404);
    expect(JSON.parse(r.body)).toEqual({ code: 0, message: 'User "nobody-at-all" not found.' });
    expect(ok(api('/pub/player/nobody-at-all/games/2026/01')).status).toBe(404);
    expect(ok(api('/pub/leaderboards')).status).toBe(404);
    expect(ok(api('/pub/player/synthetic-player-300-games/stats')).status).toBe(404);
  });

  it('answers an empty month with no games, as chess.com does', () => {
    const api = createMockApi(API, [player]);
    expect(body(api('/pub/player/synthetic-player-300-games/games/2019/07'))).toEqual({ games: [] });
  });

  it('gives the same answer, with the same ETag, every time, and 304 to a request that has it', () => {
    const api = createMockApi(API, [player]);
    const path = '/pub/player/synthetic-player-300-games/games/2026/05';
    const a = ok(api(path));
    const b = ok(api(path));
    expect(b.body).toBe(a.body);
    expect(a.headers.etag).toMatch(/^"[0-9a-f]+-[0-9a-f]+"$/);
    const again = ok(api(path, a.headers.etag));
    expect(again.status).toBe(304);
    expect(again.body).toBe('');
    expect(ok(api(path, '"something-else"')).status).toBe(200);
    // Another month has another ETag.
    expect(ok(api('/pub/player/synthetic-player-300-games/games/2026/06')).headers.etag).not.toBe(
      a.headers.etag,
    );
  });

  it('builds the same answers in a second copy of itself', () => {
    const path = '/pub/player/synthetic-player-300-games/games/2026/03';
    expect(ok(createMockApi(API, [player])(path)).body).toBe(ok(createMockApi(API, [player])(path)).body);
  });

  it('keeps a log of what was asked for, without query strings', () => {
    const api = createMockApi(API, [player]);
    api('/pub/player/synthetic-player-300-games?x=1');
    api('/pub/player/nobody-at-all');
    expect(api.log).toEqual(['/pub/player/synthetic-player-300-games', '/pub/player/nobody-at-all']);
  });

  it('stands in for whatever address it is given, and hands out archive addresses under it', () => {
    const api = createMockApi('http://localhost:8000/mock-api/pub', [player]);
    const { archives } = body<{ archives: string[] }>(
      api('/mock-api/pub/player/synthetic-player-300-games/games/archives'),
    );
    expect(archives[0]).toBe(
      'http://localhost:8000/mock-api/pub/player/synthetic-player-300-games/games/2026/01',
    );
    expect(ok(api(new URL(archives[0]).pathname)).status).toBe(200);
  });

  it("can be made to fail a request: a dropped connection, a status code, or chess.com's refusal", () => {
    const api = createMockApi(API, [
      {
        ...player,
        fault: (what, month, attempt) =>
          what === 'profile'
            ? null
            : what === 'archives'
              ? attempt === 1
                ? 'network'
                : null
              : month === '2026/02'
                ? 'blocked'
                : month === '2026/03'
                  ? 429
                  : month === '2026/04'
                    ? 503
                    : null,
      },
    ]);
    const base = '/pub/player/synthetic-player-300-games';
    expect(ok(api(base)).status).toBe(200);
    expect(api(base + '/games/archives')).toBe('network');
    expect(ok(api(base + '/games/archives')).status).toBe(200);
    const blocked = ok(api(base + '/games/2026/02'));
    expect(blocked.status).toBe(403);
    expect(blocked.body).toBe(BLOCKED_BODY);
    expect(blocked.headers['content-type']).toContain('text/plain');
    expect(ok(api(base + '/games/2026/03')).status).toBe(429);
    expect(ok(api(base + '/games/2026/04')).status).toBe(503);
    expect(ok(api(base + '/games/2026/05')).status).toBe(200);
  });

  it('can pretend the account has finished no games', () => {
    const api = createMockApi(API, [{ ...player, noGames: true }]);
    expect(body(api('/pub/player/synthetic-player-300-games/games/archives'))).toEqual({ archives: [] });
    expect(body(api('/pub/player/synthetic-player-300-games/games/2026/05'))).toEqual({ games: [] });
  });
});

describe('a mock that serves an archive written out in full', () => {
  const game = (n: number): ArchiveGame => ({ url: `https://www.chess.com/game/live/${n}`, end_time: n });
  const written: WrittenArchive = {
    profile: { username: 'someone', anything: ['else', 1] },
    months: new Map([
      ['2024/03', [game(3)]],
      ['2023/11', [game(1), game(2)]],
    ]),
  };
  const someone = { user: 'someone', username: 'Someone', naming: 'fixture' as const, written };

  it('serves the profile and the months exactly as they were written', () => {
    const api = createMockApi(API, [someone]);
    expect(body(api('/pub/player/someone'))).toEqual({ username: 'someone', anything: ['else', 1] });
    expect(body(api('/pub/player/someone/games/2023/11'))).toEqual({ games: [game(1), game(2)] });
    expect(body(api('/pub/player/someone/games/2024/03'))).toEqual({ games: [game(3)] });
    expect(body(api('/pub/player/someone/games/2024/04'))).toEqual({ games: [] });
  });

  it('lists the months oldest first, whatever order they were written in', () => {
    const api = createMockApi(API, [someone]);
    expect(body(api('/pub/player/someone/games/archives'))).toEqual({
      archives: [`${API}/player/someone/games/2023/11`, `${API}/player/someone/games/2024/03`],
    });
  });

  it('can still be made to fail, or to have no games', () => {
    const api = createMockApi(API, [
      { ...someone, fault: (what) => (what === 'month' ? 502 : null), noGames: true },
    ]);
    expect(ok(api('/pub/player/someone/games/2023/11')).status).toBe(502);
    expect(body(api('/pub/player/someone/games/archives'))).toEqual({ archives: [] });
  });

  it('refuses a player with no games to serve, or with two sets of them', () => {
    const { written: _w, ...nobody } = someone;
    expect(() => createMockApi(API, [nobody])).toThrow(/needs a career or a written archive/);
    expect(() => createMockApi(API, [{ ...someone, career: player.career }])).toThrow(/and not both/);
  });
});

describe('two mocks for the same games', () => {
  it('share what they have written, and nothing else', () => {
    const faulty = {
      ...player,
      fault: (_w: string, _m: string | null, attempt: number) => (attempt === 1 ? 500 : null),
    };
    const a = createMockApi(API, [faulty]);
    const b = createMockApi(API, [faulty]);
    const path = '/pub/player/synthetic-player-300-games/games/2026/05';
    expect(ok(a(path)).status).toBe(500);
    const first = ok(a(path));
    expect(first.status).toBe(200);
    // The second mock counts its own requests: its first one fails too.
    expect(ok(b(path)).status).toBe(500);
    // And then it hands out the very answer the first mock wrote.
    expect(ok(b(path))).toBe(first);
    expect(a.log).toEqual([path, path]);
    expect(b.log).toEqual([path, path]);
  });

  it('do not share an answer when anything that shapes it differs', () => {
    const path = '/pub/player/synthetic-player-300-games/games/2026/05';
    const plain = ok(createMockApi(API, [player])(path));
    const moved = ok(createMockApi(API, [{ ...player, shift: 7 * 86400 }])(path));
    const elsewhere = ok(createMockApi('http://localhost:5173/mock-api/pub', [player])(`/mock-api${path}`));
    const sample = ok(createMockApi(API, [{ ...player, naming: 'sample' }])(path));
    expect(moved.body).not.toBe(plain.body);
    expect(elsewhere.body).not.toBe(plain.body);
    expect(sample.body).not.toBe(plain.body);
    expect(ok(createMockApi(API, [player])(path))).toBe(plain);
  });
});

describe('the accounts the development server and the end-to-end tests know', () => {
  const names = mockPlayers(API).map((p) => p.user);

  it('are the three fixtures, six accounts that misbehave and an archive written by hand', () => {
    expect(names).toEqual([
      'synthetic-player-300-games',
      'synthetic-player-3000-games',
      'synthetic-player-20000-games',
      'synthetic-no-games-yet',
      'synthetic-two-months-fail',
      'synthetic-archives-refused',
      'synthetic-rate-limited-once',
      'synthetic-connection-drops',
      'synthetic-never-answers',
      'synthetic-awkward-archive-1',
    ]);
  });

  it('all pass for usernames on the site, and the fixtures are too long to be real chess.com names', () => {
    for (const n of names) expect(n).toMatch(/^[a-z0-9_-]{2,30}$/);
    // chess.com allows 25 characters at most.
    for (const n of names.slice(0, 3)) expect(n.length).toBeGreaterThan(25);
  });

  it('misbehave as described', () => {
    const api = devMockApi('https://api.chess.com/pub');
    const month = (name: string, ym: string): MockResponse | 'network' =>
      api(`/pub/player/${name}/games/${ym}`);
    expect(body(api('/pub/player/synthetic-no-games-yet/games/archives'))).toEqual({ archives: [] });
    expect(ok(month('synthetic-two-months-fail', '2026/06')).status).toBe(500);
    expect(ok(month('synthetic-two-months-fail', '2026/06')).status).toBe(500);
    expect(ok(month('synthetic-two-months-fail', '2026/07')).status).toBe(200);
    expect(ok(month('synthetic-archives-refused', '2026/07')).status).toBe(403);
    expect(ok(api('/pub/player/synthetic-archives-refused')).status).toBe(200);
    expect(ok(month('synthetic-rate-limited-once', '2026/07')).status).toBe(429);
    expect(ok(month('synthetic-rate-limited-once', '2026/07')).status).toBe(200);
    expect(month('synthetic-connection-drops', '2026/07')).toBe('network');
    expect(ok(month('synthetic-connection-drops', '2026/07')).status).toBe(200);
    // Every request, every time: the profile, the list of months and a month.
    for (let attempt = 1; attempt <= 5; attempt++) {
      expect(api('/pub/player/synthetic-never-answers')).toBe('network');
      expect(api('/pub/player/synthetic-never-answers/games/archives')).toBe('network');
      expect(month('synthetic-never-answers', '2026/07')).toBe('network');
    }
  });

  it('serve the hand-written archive as it was written', () => {
    const api = devMockApi(API);
    const written = awkwardArchive(API);
    const { archives } = body<{ archives: string[] }>(api(`/pub/player/${AWKWARD_USER}/games/archives`));
    expect(archives).toEqual(
      [...written.months.keys()].sort().map((ym) => `${API}/player/${AWKWARD_USER}/games/${ym}`),
    );
    for (const [ym, games] of written.months)
      expect(body(api(`/pub/player/${AWKWARD_USER}/games/${ym}`))).toEqual(
        JSON.parse(JSON.stringify({ games })),
      );
    expect(body(api(`/pub/player/${AWKWARD_USER}`))).toEqual(written.profile);
  });

  it('names no picture the page would draw, so that a development browser asks chess.com for nothing', () => {
    const api = devMockApi(API);
    const withPicture = mockPlayers(API).filter((p) => p.profile?.avatar);
    // The tests do see a picture: one fixture's profile names one on chess.com's image host.
    expect(withPicture.map((p) => p.user)).toEqual(['synthetic-player-300-games']);
    for (const p of mockPlayers(API)) {
      const r = api(`/pub/player/${p.user}`);
      // An account that never answers has no profile to show.
      if (r === 'network' && p.user === 'synthetic-never-answers') continue;
      const text = ok(r).body;
      // The page draws a picture only from an https address.
      expect((JSON.parse(text) as { avatar?: string }).avatar ?? '').not.toMatch(/^https:/);
      expect(text).not.toContain('chesscomfiles');
    }
  });

  it('is one mock per address, however often it is asked for', () => {
    expect(devMockApi('http://localhost:8000/mock-api/pub')).toBe(
      devMockApi('http://localhost:8000/mock-api/pub'),
    );
  });
});
