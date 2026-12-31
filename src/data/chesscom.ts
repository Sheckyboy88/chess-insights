// chess.com as a source: the profile, the list of monthly archives, then each month this browser
// does not have, newest first, one request at a time.
//
// A finished month never changes, so once it is kept it is never asked for again. The month in
// progress is asked for again on each visit. Another tab may be loading the same account: before a
// month is asked for, this tab takes its turn at the site and looks in the store again, and a month
// the other tab has finished since is used as it is. A month is kept before the turn is given
// back, so a tab that looks once it has its turn finds every month that was finished before it.
// So is a pause, when chess.com is in trouble: the profile and the list of months are asked for in
// one turn, and each month in one, and no tab is given the turn between the trouble and the pause.
// A turn refused because another tab has paused chess.com ends the lookup at once (Paused).
//
// Every request is asked for conditionally: `fresh` makes the browser revalidate the copy it has
// (If-None-Match, from its own cache), which chess.com answers with a 304 and no body when nothing
// has changed. A hand-set If-None-Match header would make the browser ask chess.com's permission
// first (a CORS preflight), which chess.com may not answer.
//
// A finished month is asked for the same way, though it never changes: the copy the browser holds
// may be one it kept while the month was still being played, and that copy, handed back without
// asking, would be kept for good as the finished month. The profile and the list of months are
// asked for the same way too: they change, but rarely.
//
// chess.com limits how many monthly archives one browser may download in a short time, serial
// requests included (LIMIT_MS). Its refusal carries no CORS header, so the page sees no answer at
// all. A month that gets no answer while this site's own server answers is asked for once more,
// after a wait that outlasts the limit, before it counts as failed.

import { fromChessCom } from '../core/record.ts';
import type { ArchiveGame, GameDetail, GameRecord } from '../core/types.ts';
import { Failed, type Hold, type Waiting } from './client.ts';
import { planMonths } from './months.ts';
import type { MonthEntry } from './store.ts';
import { cleanProfile, inOrder, keep, trouble, type Feed, type Outcome, type SourceEnv } from './source.ts';

/**
 * How long a month that got no answer waits, in ms, before it is asked for once more. Seen from a
 * browser on 31 December 2026: after about 75 months asked for in under 40 seconds, one at a time,
 * chess.com answers every month 429, "Too Many Requests — PubAPI monthly game archives allow serial
 * requests; please back off and retry.", with a `Retry-After` that ends about 60 seconds after its
 * first refusal. The answer carries no Access-Control-Allow-Origin, where its 200s carry `*`, so a
 * page on another origin can read neither the status nor the wait: to the page it is no answer at
 * all. The client has asked four times by then, over 7 seconds (`CHESS_COM_POLICY`), so this wait
 * ends past the minute. The turn is kept through it, so no other tab asks chess.com meanwhile.
 */
export const LIMIT_MS = 60 * 1000;

/**
 * Whether a lookup still waits for a month that gets no answer (LIMIT_MS), by the signal the
 * lookup gives chess.com: the host gives every chess.com account of a lookup the same one
 * (`siteSignal` in host.ts), and each lookup its own, "Try now" and "Resume" included. Lost once a
 * wait has been in vain, until chess.com answers a request for a month with anything, a month or
 * an error: it is then silent for longer than its limit, and two months in a row end each download
 * as before, a minute later in all and not a minute later for each account.
 */
const patience = new WeakMap<AbortSignal, { patient: boolean }>();

function patienceOf(signal: AbortSignal): { patient: boolean } {
  let p = patience.get(signal);
  if (!p) patience.set(signal, (p = { patient: true }));
  return p;
}

/**
 * A month as chess.com sent it, read into records and details. Games that are not the player's, or
 * not finished, are not counted. null for a body with no list of games, which says nothing about
 * the month: a month with no games comes as an empty list.
 */
export function readMonth(
  body: unknown,
  me: string,
  done: boolean,
  at: number,
): { m: MonthEntry; d: GameDetail[] } | null {
  const list: unknown =
    typeof body === 'object' && body !== null ? (body as { games?: unknown }).games : null;
  if (!Array.isArray(list)) return null;
  const g: GameRecord[] = [];
  const d: GameDetail[] = [];
  let v = 0;
  let x = 0;
  for (const raw of list as unknown[]) {
    const k = fromChessCom(raw as ArchiveGame, me);
    if (k === 'variant') v++;
    else if (k === 'unreadable' || k === 'undated') x++;
    else if (typeof k !== 'string') {
      g.push(k.rec);
      d.push(k.det);
    }
  }
  const sorted = inOrder(g, d);
  return { m: { g: sorted.g, v, x, done, at }, d: sorted.d };
}

/**
 * Bring an account up to date. `name` is the username in lower case. `api` is chess.com's public
 * API ("https://api.chess.com/pub"), or a stand-in for it. `have` holds the months this browser
 * has already. Rejects with an AbortError when the signal stops it.
 */
export async function syncChessCom(
  name: string,
  api: string,
  have: ReadonlyMap<string, MonthEntry>,
  env: SourceEnv,
  signal: AbortSignal,
  feed: Feed,
): Promise<Outcome> {
  const account = `chess.com:${name}`;
  const base = `${api}/player/${encodeURIComponent(name)}`;
  const onWait = (w: Waiting): void => feed.waiting(w);
  /** This tab's turn at chess.com. Rejects with Paused when a tab has paused it. */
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
  const get = async (url: string, within: Hold): Promise<unknown> => {
    try {
      return await env.client.json(url, { signal, fresh: true, onWait, within });
    } finally {
      feed.waiting(null);
    }
  };
  /** Whether this lookup still waits for a month that gets no answer (`patience`). */
  const calm = patienceOf(signal);
  /**
   * A month, asked for once more after LIMIT_MS when it gets no answer while this site's own
   * server answers (`Failed.connection` not false): most likely chess.com's limit, which a page
   * cannot see. Anything else is thrown as it comes.
   */
  const getMonth = async (url: string, within: Hold): Promise<unknown> => {
    /** Ask, and note whether chess.com answered at all. */
    const ask = async (): Promise<unknown> => {
      try {
        const body = await get(url, within);
        calm.patient = true;
        return body;
      } catch (e) {
        // An answer, if not the one asked for: chess.com is not silent.
        if (e instanceof Failed && e.trouble !== 'no-answer') calm.patient = true;
        throw e;
      }
    };
    try {
      return await ask();
    } catch (e) {
      if (!(e instanceof Failed) || e.trouble !== 'no-answer' || e.connection === false || !calm.patient)
        throw e;
      calm.patient = false;
      try {
        feed.waiting({ trouble: 'limit', ms: LIMIT_MS, attempt: 0 });
        await env.sleep(LIMIT_MS, signal);
      } finally {
        feed.waiting(null);
      }
      return await ask();
    }
  };

  let profile: unknown;
  let list: unknown;
  const first = await turn(base);
  try {
    profile = await get(base, first);
    feed.profile(cleanProfile(profile));
    list = ((await get(`${base}/games/archives`, first)) as { archives?: unknown } | null)?.archives;
  } catch (e) {
    if (!(e instanceof Failed)) throw e;
    if (e.trouble === 'not-found') return { end: 'missing' };
    return await trouble(env, 'chess.com', e.trouble, e);
  } finally {
    first.done();
  }
  const archives = Array.isArray(list)
    ? (list as unknown[]).filter((u): u is string => typeof u === 'string')
    : [];
  // A month is asked for at the address the account's own list would give it, and only a month
  // that list names: an entry that does not end in a month is not asked for at all.
  const months = planMonths(archives, name, new Date(env.now()))
    .filter((m) => /^\d{4}\/\d\d$/.test(m.ym))
    .sort((a, b) => b.idx - a.idx);
  if (!months.length) return { end: 'empty' };
  feed.plan(months.map((m) => m.ym));
  // The list of months is kept too, so that a reload can say how many there are before it asks.
  await env.store
    .putAccount(account, { profile: cleanProfile(profile), at: env.now(), plan: months.map((m) => m.ym) })
    .catch(() => undefined);

  let inARow = 0;
  for (const m of months) {
    if (have.get(m.ym)?.done) continue;
    const url = `${base}/games/${m.ym}`;
    const held = await turn(url);
    try {
      // This tab has its turn: a month another tab has finished since this one began is used as it is.
      const kept = (await env.store.months(account, [m.ym]).catch(() => undefined))?.get(m.ym);
      if (kept?.done) {
        feed.month(m.ym, kept);
        continue;
      }
      let body: unknown;
      try {
        body = await getMonth(url, held);
      } catch (e) {
        if (!(e instanceof Failed)) throw e;
        // A refusal, or a request to slow down that every wait has not answered, is about the site
        // and not the month: stop at once.
        if (
          e.trouble === 'refused' ||
          e.trouble === 'blocked' ||
          e.trouble === 'slow-down' ||
          e.trouble === 'later'
        )
          return await trouble(env, 'chess.com', e.trouble, e);
        // No answer, and none from the page's own server either: the browser is offline. That is no
        // fault of chess.com's or of the month's, and every month after it would go the same way.
        if (e.trouble === 'no-answer' && e.connection === false)
          return await trouble(env, 'chess.com', 'no-answer', e);
        // 410 Gone: chess.com no longer has the month, and says there will never be data there.
        // That is an answer, not a failure, and a lasting one: the month is kept finished, with no
        // games, marked, and never asked for again, even the month in progress. A 404 says less,
        // and is still a failure: the month is asked for next time.
        if (e.status === 410) {
          inARow = 0;
          const entry: MonthEntry = { g: [], v: 0, x: 0, done: true, at: env.now(), gone: true };
          await keep(env, account, m.ym, entry, []);
          feed.month(m.ym, entry);
          continue;
        }
        feed.failed(m.ym);
        if (++inARow >= 2) return await trouble(env, 'chess.com', 'twice', e);
        continue;
      }
      const read = readMonth(body, name, m.cache, env.now());
      // A body with no list of games is no answer about the month. Kept, it would stand for a month
      // with no games for good: it fails as a month that did not arrive does, and is asked for again
      // next time.
      if (!read) {
        feed.failed(m.ym);
        if (++inARow >= 2)
          return await trouble(env, 'chess.com', 'twice', new Failed('unreadable', 200, url));
        continue;
      }
      inARow = 0;
      await keep(env, account, m.ym, read.m, read.d);
      feed.month(m.ym, read.m);
    } finally {
      held.done();
    }
  }
  return { end: 'done' };
}
