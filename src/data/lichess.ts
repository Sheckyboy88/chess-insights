// Lichess as a source: the profile, then the player's games, streamed newest first as lines of
// JSON, one request at a time.
//
// Lichess has no monthly archives. Its export takes `since` and `until`, which filter by when a
// game was created, so a month here is the month a game was created in, and the games this
// browser lacks are asked for as runs of months: one request per run, usually one in all. As the
// stream passes from one month to an older one, the newer is complete and is kept at once. A month
// can take minutes to arrive, so while it does, what has come of it is kept and told as it grows,
// as a month not finished (`PART_MS`). A stream that is cut off, stopped or reloaded loses only what
// came of the month it was in since that was last kept, and that month is asked for again.
//
// Another tab may be loading the same account: before a run is asked for, this tab takes its turn
// at Lichess and looks in the store again, uses the months the other tab has finished since, and
// asks only for the rest.
// Every month of a run is kept before the turn is given back, and so is a pause when Lichess is in
// trouble. A stream is one request, which can be long: when another tab is waiting for Lichess,
// the stream is let go between two months and the turn given back, and the rest of the run is
// asked for at this tab's next turn. So is a stream whose turn was lost, because the browser held
// this tab still for longer than its lease and another tab took Lichess: that is no trouble of
// Lichess's, and is not counted as a cut. A turn refused because another tab has paused Lichess
// ends the lookup at once (Paused).
//
// A month is finished, and never asked for again, once it is over and no game created in it is
// still being played: a correspondence game can last for months, so the export is asked for
// games still in progress too, only to know which months to leave open.
//
// Lichess asks for one request at a time and, after a 429, a minute's wait. The client keeps to
// both. Its export sends a set number of games a second, more of a player's own games to a player
// who has signed in (docs/DATA.md has Lichess's figures), so a token is used when there is one, for
// the account it was signed in for and no other: a token sent with another player's requests would
// tell Lichess whose account looked that player up. A token Lichess no longer takes (a 401) is
// dropped at once, and the request made again without it.

import type { LichessGame, LichessUser } from '../core/lichess-types.ts';
import { fromLichess } from '../core/record.ts';
import type { GameDetail, GameRecord, Profile } from '../core/types.ts';
import { sameLichessName } from './accounts.ts';
import { Failed, type Hold, type Waiting } from './client.ts';
import { firstOpen, monthIndex, monthStart, ymOf } from './months.ts';
import type { MonthEntry } from './store.ts';
import { inOrder, keep, trouble, type Feed, type Outcome, type SourceEnv } from './source.ts';

export { LICHESS } from './accounts.ts';

/** The visitor's sign-in with Lichess: a token, and the account it was signed in for. */
export interface LichessSignIn {
  token: string;
  /** The username the visitor signed in for, as the page had it. */
  name: string;
}

/**
 * The earliest time Lichess's export takes for `since` and `until`, in ms: 70 ms after the start
 * of 2013 (UTC), as its reference gives it. Lichess began in 2010, so an account can have games
 * from before it: a run that begins before it is asked for with no `since`, and one that ends
 * before it with this `until`, and the games from outside the run are left out.
 */
export const EARLIEST = 1356998400070;

/** How often a stream cut off in the middle is asked for again, from where it stopped. */
const CUT_RETRIES = [1000, 2000, 4000];

/**
 * How long, in ms, after the stream begins or the report is last told of a month, the report is
 * told what has come of a month still arriving, and told again. Only when the month has a quarter
 * more games than the report has of it, so that the report never has fewer, and a month of
 * thousands is kept a few dozen times and not thousands.
 */
const PART_MS = 1000;

/** When Lichess began: no account is older, whatever a profile says. */
const FIRST_YEAR = Date.UTC(2010, 0);

/** When the account was opened, in ms, when the profile says so with a number that can be a date. */
const createdOf = (u: LichessUser): number | undefined =>
  typeof u.createdAt === 'number' && isFinite(u.createdAt) ? u.createdAt : undefined;

/**
 * The profile's fields the report shows, each only with the type it should have. `name` is the
 * name the visitor asked for, the username when the profile gives none that can be shown.
 */
function profileOf(u: LichessUser, name: string): Profile {
  const s = (x: unknown): string => (typeof x === 'string' ? x : '');
  const p: Profile = { username: s(u.username) || s(u.id) || name };
  if (s(u.title)) p.title = u.title;
  if (s(u.url).startsWith('https://lichess.org/')) p.url = u.url;
  const created = createdOf(u);
  if (created !== undefined) p.joined = Math.floor(created / 1000);
  return p;
}

/** Runs of months to ask for, newest first: each run newest month first, as [newest, oldest]. */
export function runsOf(months: readonly number[]): [number, number][] {
  const runs: [number, number][] = [];
  for (const m of [...months].sort((a, b) => b - a)) {
    const last = runs[runs.length - 1];
    if (last?.[1] === m + 1) last[1] = m;
    else runs.push([m, m]);
  }
  return runs;
}

/** Lines of text from a body as it arrives. A last line with no end is given too. */
async function* lines(body: ReadableStream<Uint8Array>): AsyncGenerator<string> {
  const reader = body.getReader();
  const decoder = new TextDecoder();
  let rest = '';
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      rest += decoder.decode(value, { stream: true });
      const parts = rest.split('\n');
      rest = parts.pop()!;
      for (const p of parts) yield p;
    }
    rest += decoder.decode();
    if (rest) yield rest;
  } finally {
    // Left before the end (a line that is not JSON): the rest of the answer is not wanted, and an
    // answer left open would still be a request to the site while the next one is made.
    reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

/**
 * Bring an account up to date. `name` is the username in lower case; `site` is Lichess's address
 * or a stand-in's. `have` holds the months this browser has. `signedIn` is the visitor's sign-in,
 * if any: its token goes with the requests only when this is the account it was signed in for.
 * Rejects with an AbortError when the signal stops it.
 */
export async function syncLichess(
  name: string,
  site: string,
  have: ReadonlyMap<string, MonthEntry>,
  env: SourceEnv,
  signal: AbortSignal,
  feed: Feed,
  signedIn?: LichessSignIn,
): Promise<Outcome> {
  const account = `lichess:${name}`;
  let auth: Record<string, string> =
    signedIn?.token && sameLichessName(signedIn.name, name)
      ? { Authorization: `Bearer ${signedIn.token}` }
      : {};
  /**
   * Make a request, and when Lichess answers 401 to one that carried the token, forget the token
   * and make it again at once without it. A 401 to a request without a token is an error, as before.
   */
  const asking = async <T>(request: () => Promise<T>): Promise<T> => {
    try {
      return await request();
    } catch (e) {
      if (!(e instanceof Failed) || e.status !== 401 || !auth.Authorization) throw e;
      auth = {};
      feed.signedOut();
      return request();
    }
  };
  const onWait = (w: Waiting): void => feed.waiting(w);
  /** This tab's turn at Lichess. Rejects with Paused when a tab has paused it. */
  const turn = async (url: string): Promise<Hold> => {
    let waited = false;
    try {
      return await env.client.hold(url, signal, (w) => {
        waited = true;
        onWait(w);
      });
    } finally {
      if (waited) feed.waiting(null);
    }
  };
  const who = `${site}/api/user/${encodeURIComponent(name)}`;
  const games = `${site}/api/games/user/${encodeURIComponent(name)}`;
  // The profile and the first run of months are asked for in one turn, so that a tab that has
  // waited for Lichess has games to show at the end of its first turn.
  const asked = await turn(who);
  try {
    let user: LichessUser;
    try {
      user = (await asking(() =>
        env.client.json(who, { signal, fresh: true, headers: auth, onWait, within: asked }),
      )) as LichessUser;
    } catch (e) {
      if (!(e instanceof Failed)) throw e;
      if (e.trouble === 'not-found') return { end: 'missing' };
      return await trouble(env, 'lichess', e.trouble, e);
    } finally {
      feed.waiting(null);
    }
    if (typeof user !== 'object' || user === null) return { end: 'missing' };
    if (user.disabled) return { end: 'closed' };
    const profile = profileOf(user, name);
    feed.profile(profile);

    const now = env.now();
    const last = monthIndex(now);
    // An account's games are no older than the account, and no account is older than Lichess or
    // opened later than now. Without a date, Lichess's first year.
    const first = monthIndex(Math.min(now, Math.max(createdOf(user) ?? FIRST_YEAR, FIRST_YEAR)));
    const open = firstOpen(now);
    const all: number[] = [];
    for (let i = last; i >= first; i--) all.push(i);
    const plan = all.map(ymOf);
    feed.plan(plan);
    // The month list is kept too, so that a reload can say "12 of 39 months" before Lichess answers.
    await env.store.putAccount(account, { profile, at: now, plan }).catch(() => undefined);
    // The months this visit need not ask for: finished in this browser, or brought in by this visit.
    const settled = new Set(all.filter((i) => have.get(ymOf(i))?.done));
    // How many games of each month the report has: what this browser held of it, then what this
    // visit told it. A month still arriving is told again only with more.
    const shown = new Map([...have].map(([ym, m]) => [ym, m.g.length] as const));
    // One run of months at a time, newest first, each in a turn of this tab's at Lichess: the first
    // in the profile's turn.
    let pending: Hold | null = asked;
    for (;;) {
      if (all.every((i) => settled.has(i))) break;
      const held = pending ?? (await turn(games));
      pending = null;
      try {
        // This tab has its turn: months another tab has finished since this one began are used as
        // they are, and only the rest are asked for.
        const unsettled = all.filter((i) => !settled.has(i));
        const kept = await env.store
          .months(account, unsettled.map(ymOf))
          .catch(() => new Map<string, MonthEntry>());
        for (const i of unsettled) {
          const m = kept.get(ymOf(i));
          if (!m?.done) continue;
          settled.add(i);
          feed.month(ymOf(i), m);
        }
        const [run] = runsOf(all.filter((i) => !settled.has(i)));
        if (!run) break;
        const [newest, oldest] = run;
        // The newest month in this run that is not complete yet: where a stream that was cut picks up.
        let top = newest;
        for (let cut = 0; top >= oldest; cut++) {
          const q = new URLSearchParams({
            moves: 'true',
            clocks: 'true',
            opening: 'true',
            accuracy: 'true',
            lastFen: 'true',
            ongoing: 'true',
            finished: 'true',
            sort: 'dateDesc',
          });
          // A millisecond before the month, and the first millisecond of the next: whether Lichess counts
          // its bounds in or out, every game of the run's months is sent. One from a month either side
          // can come too, and is left out below. An account's first month needs no `since`, its newest no `until`.
          // Neither is ever earlier than Lichess takes: before 2013 there is no `since`, and the
          // `until` is the earliest there is.
          const since = monthStart(oldest) - 1;
          if (oldest > first && since >= EARLIEST) q.set('since', String(since));
          if (top < last) q.set('until', String(Math.max(EARLIEST, monthStart(top + 1))));
          let reading: {
            answer: { body: ReadableStream<Uint8Array> | null; text(): Promise<string> };
            done(): void;
          };
          try {
            reading = await asking(() =>
              env.client.open(`${games}?${q.toString()}`, {
                signal,
                fresh: true,
                headers: { Accept: 'application/x-ndjson', ...auth },
                onWait,
                within: held,
              }),
            );
          } catch (e) {
            if (!(e instanceof Failed)) throw e;
            if (e.trouble === 'not-found') return { end: 'missing' };
            return await trouble(env, 'lichess', e.trouble, e);
          } finally {
            feed.waiting(null);
          }

          // The month being read, and what it has so far.
          let at = top;
          let g: GameRecord[] = [];
          let d: GameDetail[] = [];
          let v = 0;
          let x = 0;
          let playing = false;
          // When the report was last told of a month, or this stream began.
          let toldAt = env.now();
          const seen = new Set<string>();
          /** Stopped: nothing more is read, kept or told, not even what has already arrived. */
          const checkStop = (): void => {
            if (signal.aborted) throw new DOMException('The request was stopped.', 'AbortError');
          };
          /**
           * Keep the month being read, then tell the report of it: whole, or with what has come of it,
           * as a month not finished, so that a stream cut off or stopped leaves it to be asked for again.
           * What has come of it is kept only over less of it, never over the month another tab has
           * finished meanwhile: a tab the browser held still reads on before it finds its turn lost.
           */
          const tell = async (whole: boolean): Promise<void> => {
            checkStop();
            const ym = ymOf(at);
            const sorted = inOrder(g, d);
            const entry: MonthEntry = {
              g: sorted.g,
              v,
              x,
              done: whole && at < open && !playing,
              at: env.now(),
            };
            await keep(env, account, ym, entry, sorted.d, !whole);
            feed.month(ym, entry, !whole);
            shown.set(ym, g.length);
            toldAt = env.now();
          };
          /** The month being read is complete: keep it, and move to the one before. */
          const finish = async (): Promise<void> => {
            await tell(true);
            settled.add(at);
            at--;
            top = at;
            g = [];
            d = [];
            v = 0;
            x = 0;
            playing = false;
            seen.clear();
          };
          let broken = false;
          // Let go between two months for another tab: the rest of the run waits for the next turn.
          let yielded = false;
          // Let go because the turn was lost on the way: this tab was held still for longer than
          // its lease, and another took Lichess. Nothing is wrong with Lichess, so nothing is waited
          // for, counted or said, and the rest is asked for at this tab's next turn, as after a yield.
          let lost = false;
          try {
            const body = reading.answer.body;
            const source = body
              ? lines(body)
              : (async function* () {
                  yield* (await reading.answer.text()).split('\n');
                })();
            for await (const line of source) {
              checkStop();
              if (!line.trim()) continue;
              let game: LichessGame;
              try {
                game = JSON.parse(line) as LichessGame;
              } catch {
                // A line cut off by a dropped connection is the end of what arrived.
                broken = true;
                break;
              }
              const created = typeof game?.createdAt === 'number' ? monthIndex(game.createdAt) : NaN;
              // The games come newest first: one from before the run, and the run is complete. Lichess
              // is not kept sending the rest, which a run with no `since` would be.
              if (created < oldest) break;
              if (!(created <= at && created >= oldest)) continue;
              if (at > created) {
                await finish();
                if (held.wanted()) {
                  yielded = true;
                  break;
                }
              }
              while (at > created) await finish();
              if (typeof game.id === 'string') {
                if (seen.has(game.id)) continue;
                seen.add(game.id);
              }
              if (game.status === 'started' || game.status === 'created') {
                playing = true;
                continue;
              }
              const k = fromLichess(game, name);
              if (k === 'variant') v++;
              else if (k === 'unreadable' || k === 'undated') x++;
              else if (typeof k !== 'string') {
                g.push(k.rec);
                d.push(k.det);
                // A second on, what has come of the month is told, if that is a quarter more games
                // than the report has of it.
                if (env.now() - toldAt >= PART_MS && 4 * g.length > 5 * (shown.get(ymOf(at)) || 0))
                  await tell(false);
              }
            }
          } catch {
            if (signal.aborted) throw new DOMException('The request was stopped.', 'AbortError');
            if (held.lost()) lost = true;
            else broken = true;
          } finally {
            reading.done();
          }
          if (yielded || lost) break;
          if (!broken) {
            while (at >= oldest) await finish();
            break;
          }
          if (cut >= CUT_RETRIES.length)
            return await trouble(env, 'lichess', 'no-answer', new Failed('no-answer', 200, games));
          feed.waiting({ trouble: 'no-answer', ms: CUT_RETRIES[cut], attempt: cut + 1 });
          try {
            await env.sleep(CUT_RETRIES[cut], signal);
          } finally {
            feed.waiting(null);
          }
        }
      } finally {
        // Every month this turn finished is kept by now, so a tab that looks once it has the turn finds them.
        held.done();
      }
    }
    return { end: 'done' };
  } finally {
    // The profile's turn, when it ended before a run was asked for. A second time does nothing.
    asked.done();
  }
}
