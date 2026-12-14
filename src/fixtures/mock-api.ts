// A stand-in for api.chess.com. One function takes a request path and gives back what
// chess.com would: the profile, the list of archives, a month of games, or one of the
// ways it fails. It serves the development server, the end-to-end tests and the sample report.

import type { ArchiveGame, Profile } from '../core/types.ts';
import type { Career, SimGame } from './career.ts';
import { hashSeed } from './prng.ts';
import {
  monthKey,
  renderArchives,
  renderGame,
  renderProfile,
  type Identity,
  type RenderOptions,
} from './render.ts';

/** A way a request can go wrong. */
export type Fault =
  /** The connection drops: fetch rejects. */
  | 'network'
  /** chess.com's refusal to cloud machines: 403 and a line of text. */
  | 'blocked'
  /** A status code with an empty JSON body. */
  | number;

/** An archive written out in full, by hand or by a test. It is served exactly as it is. */
export interface WrittenArchive {
  profile: Profile & Record<string, unknown>;
  /** Games by the month they are filed in, "YYYY/MM". */
  months: Map<string, ArchiveGame[]>;
}

export interface MockPlayer extends Identity {
  /** A career the generator wrote. A player has this or `written`. */
  career?: Career;
  /** An archive written out in full. `shift` does not apply to it. */
  written?: WrittenArchive;
  /** Seconds added to every time. */
  shift?: number;
  /** Make a request fail. `attempt` counts requests for the same address, from 1. */
  fault?: (what: 'profile' | 'archives' | 'month', month: string | null, attempt: number) => Fault | null;
  /** Pretend the account has finished no games. */
  noGames?: boolean;
}

export interface MockResponse {
  readonly status: number;
  readonly headers: Readonly<Record<string, string>>;
  readonly body: string;
}

/** The text chess.com sent with its 403 to a cloud machine, as recorded in the playbook. */
export const BLOCKED_BODY =
  'Blocked: Archive crawl was too heavy for this API. Use If-None-Match, gzip, and a much lower rate — or ask on the Chess.com developer forum for bulk access.';

const JSON_HEADERS = {
  'content-type': 'application/json; charset=utf-8',
  'access-control-allow-origin': '*',
  'cache-control': 'public, max-age=0',
};

export interface MockApi {
  /** Answer a GET for a path such as "/pub/player/name/games/2024/03". 'network' means the connection dropped. */
  (path: string, ifNoneMatch?: string): MockResponse | 'network';
  /** Every path asked for, in order. */
  log: string[];
}

// Answers are written once for the whole process and shared by every mock that serves the same
// games: a 20,000-game career is 70 MB of JSON, and a test may run an old page and a new one
// side by side, each against a mock of its own. A mock keeps to itself only what differs
// between two visitors: how often each address was asked for, and the log.
const answers = new WeakMap<object, Map<string, MockResponse>>();
const filed = new WeakMap<Career, Map<number, Map<string, SimGame[]>>>();

/** A career's games by the month they are filed in. */
function monthsOf(career: Career, shift: number): Map<string, SimGame[]> {
  let byShift = filed.get(career);
  if (!byShift) filed.set(career, (byShift = new Map<number, Map<string, SimGame[]>>()));
  let m = byShift.get(shift);
  if (!m) {
    m = new Map();
    for (const g of career.games) {
      const ym = monthKey(g.end + shift);
      const list = m.get(ym);
      if (list) list.push(g);
      else m.set(ym, [g]);
    }
    byShift.set(shift, m);
  }
  return m;
}

const json = (status: number, data: unknown, etag = true): MockResponse => {
  const body = JSON.stringify(data);
  return {
    status,
    headers: {
      ...JSON_HEADERS,
      ...(etag ? { etag: `"${hashSeed(body).toString(16)}-${body.length.toString(16)}"` } : {}),
    },
    body,
  };
};

const failed = (f: Fault): MockResponse | 'network' => {
  if (f === 'network') return 'network';
  if (f === 'blocked')
    return {
      status: 403,
      headers: { 'content-type': 'text/plain; charset=utf-8', 'access-control-allow-origin': '*' },
      body: BLOCKED_BODY,
    };
  return json(f, { code: 0, message: f === 429 ? 'Rate limit exceeded' : 'Error' }, false);
};

/**
 * `api` is the address the mock stands in for, without a trailing slash. Its path is where
 * requests are expected, and the whole of it appears in the archive addresses the mock hands out.
 */
export function createMockApi(api: string, players: readonly MockPlayer[]): MockApi {
  const root = new URL(api, 'http://localhost').pathname.replace(/\/$/, '');
  const byName = new Map(players.map((p) => [p.user, p]));
  for (const p of players)
    if (!p.career === !p.written)
      throw new Error(`The mock player ${p.user} needs a career or a written archive, and not both.`);
  const attempts = new Map<string, number>();
  /** What an answer depends on, apart from which one it is. */
  const kind = new Map(
    players.map((p) => [
      p.user,
      JSON.stringify([api, p.shift ?? 0, p.user, p.username, p.naming, p.profile ?? null, !!p.noGames]),
    ]),
  );
  const archiveUrl = (p: MockPlayer, ym: string): string =>
    `${api}/player/${encodeURIComponent(p.user)}/games/${ym}`;

  const write = (
    p: MockPlayer,
    what: 'profile' | 'archives' | 'month',
    month: string | null,
  ): MockResponse => {
    if (p.written) {
      if (what === 'profile') return json(200, p.written.profile);
      if (what === 'archives')
        return json(200, {
          archives: p.noGames ? [] : [...p.written.months.keys()].sort().map((ym) => archiveUrl(p, ym)),
        });
      return json(200, { games: (p.noGames ? undefined : p.written.months.get(month!)) ?? [] });
    }
    const career = p.career!;
    const o: RenderOptions = {
      api,
      shift: p.shift ?? 0,
      user: p.user,
      username: p.username,
      naming: p.naming,
      profile: p.profile,
    };
    if (what === 'profile') return json(200, renderProfile(career, o));
    if (what === 'archives') return json(200, p.noGames ? { archives: [] } : renderArchives(career, o));
    const games = p.noGames ? undefined : monthsOf(career, o.shift).get(month!);
    return json(200, { games: (games ?? []).map((g) => renderGame(g, o)) });
  };

  const handle = (path: string, ifNoneMatch?: string): MockResponse | 'network' => {
    const clean = path.split('?')[0];
    handle.log.push(clean);
    const rest = clean.startsWith(root + '/') ? clean.slice(root.length) : clean;
    const m = /^\/player\/([^/]+)(?:\/(games\/archives|games\/(\d{4})\/(\d\d)))?$/.exec(rest);
    if (!m) return json(404, { code: 0, message: `Data provider not found for key "${rest}".` }, false);
    const name = decodeURIComponent(m[1]).toLowerCase();
    const p = byName.get(name);
    if (!p) return json(404, { code: 0, message: `User "${name}" not found.` }, false);
    const what = !m[2] ? 'profile' : m[2] === 'games/archives' ? 'archives' : 'month';
    const month = what === 'month' ? `${m[3]}/${m[4]}` : null;
    const attempt = (attempts.get(clean) ?? 0) + 1;
    attempts.set(clean, attempt);
    const fault = p.fault?.(what, month, attempt);
    if (fault != null) return failed(fault);
    const source = (p.written ?? p.career)!;
    let kept = answers.get(source);
    if (!kept) answers.set(source, (kept = new Map<string, MockResponse>()));
    const key = `${kind.get(p.user)}|${what}|${month ?? ''}`;
    let r = kept.get(key);
    if (!r) kept.set(key, (r = write(p, what, month)));
    if (ifNoneMatch && ifNoneMatch === r.headers.etag) return { status: 304, headers: r.headers, body: '' };
    return r;
  };
  handle.log = [] as string[];
  return handle;
}
