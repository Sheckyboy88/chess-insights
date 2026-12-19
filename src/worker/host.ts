// The worker's side of the protocol: it holds the career, brings each account up to date, and
// writes the report. It takes its surroundings as arguments, so the same code runs in the loader
// worker, in the sample worker and in tests.
//
// A lookup goes like this. What this browser has kept of each account is read first, and drawn at
// once, so a returning visitor sees their report before anything is asked of a site. Then each
// account is brought up to date, newest month first. The report is drawn after the first month
// arrives, or the first second of a Lichess month that takes longer, and again every two seconds
// while more arrive, with its numbers but without the sentences that draw conclusions, and in full
// once nothing more is coming. The line above the report says how far it has got, what it is
// waiting for, and what went wrong.

import { replayTcn } from '../core/chess.ts';
import { collect } from '../core/collect.ts';
import { N } from '../core/format.ts';
import { filterGames } from '../core/filters.ts';
import { family } from '../core/openings.ts';
import { sessions } from '../core/sessions.ts';
import { filePool, type RatingPool } from '../core/stats.ts';
import type { Filters, GameDetail, GameRecord, Profile, SessionGame, Site } from '../core/types.ts';
import { keyOf, sameCareer, type Account } from '../data/accounts.ts';
import { PAUSE_MS, pauseOn, unpause, type Breaker } from '../data/breaker.ts';
import { syncChessCom } from '../data/chesscom.ts';
import { Failed, Paused, type Client, type Waiting } from '../data/client.ts';
import { syncLichess, type LichessSignIn } from '../data/lichess.ts';
import { readFile, type FilePlan } from '../data/pgn-upload.ts';
import {
  gameRows,
  REPORT_CHANGED,
  type EngineGame,
  type FromWorker,
  type Lack,
  type ToWorker,
} from '../data/protocol.ts';
import { cleanProfile, type Feed, type Outcome, type SourceEnv } from '../data/source.ts';
import type { MonthEntry, Store } from '../data/store.ts';
import { filtersView } from '../ui/filters-html.ts';
import { engineLosses, reportView } from '../ui/report-html.ts';
import { careerWhoHtml, type WhoAccount } from '../ui/who-html.ts';
import {
  absentNote,
  SIGNED_OUT,
  stripOf,
  troubleNote,
  troubleTitle,
  type AccountLine,
  type HeldState,
} from './words.ts';

export interface HostEnv {
  store: Store;
  client: Client;
  /** The clock, in ms. */
  now(): number;
  sleep(ms: number, signal: AbortSignal): Promise<void>;
  setTimeout(fn: () => void, ms: number): unknown;
  clearTimeout(id: unknown): void;
  /** chess.com's public API, or a stand-in for it. */
  chessCom: string;
  /** Lichess, or a stand-in for it. */
  lichess: string;
  /** The bytes from `start` up to `end` of a file. */
  read(file: Blob, start: number, end: number): Promise<ArrayBuffer>;
  /** The sample report: no one's career, so it offers no way to add an account. */
  sample?: boolean;
}

/** How often the report is drawn again while games arrive, in ms. */
export const REDRAW_MS = 2000;
/** The line above the report is sent at most this often, in ms, apart from changes of phase. */
export const STRIP_MS = 200;
/** An account brought up to date this recently, in this tab, is not asked again unless the visitor asks. */
export const FRESH_MS = 5 * 60 * 1000;

/** A career's games, put together, with what was left out of them. */
interface Together {
  version: number;
  career: string;
  games: SessionGame[];
  /** Variant games left out. */
  v: number;
  /** Games that could not be read. */
  x: number;
  /** Where each game was played: its account's site, and for a file the site its games name. */
  site: (g: GameRecord) => RatingPool;
  /** The same, for a career on more than one site, and otherwise left out: every rating is one site's. */
  pool?: (g: SessionGame) => RatingPool;
}

/** How many games a career has, and when the first and the last ended, as `version` had them. */
interface Counted {
  version: number;
  career: string;
  games: number;
  first: number;
  last: number;
}

/** One account, as this worker holds it. */
interface Held {
  account: Account;
  key: string;
  profile: Profile | null;
  /** Every month in: kept, or arrived. */
  months: Map<string, MonthEntry>;
  /**
   * Months the report had nothing of when they began to arrive in part, and has not had whole
   * since: still arriving, or stopped part-way. They are not counted among the months that are in.
   */
  part: Set<string>;
  /**
   * Months that have come whole to this worker. A month this browser kept unfinished on an earlier
   * visit, the month then being played or one cut short, lacks what came after it was kept, and is
   * part of a whole career only once it has come whole again.
   */
  fresh: Set<string>;
  /** Every month the account can have, once the source has said. */
  plan: string[] | null;
  /** Whether the site has listed the account's months to this worker: `plan` may be an earlier visit's list. */
  listed: boolean;
  failed: Set<string>;
  state: HeldState;
  pause: Breaker | null;
  offline: boolean;
  wait: Waiting | null;
  /** When it was last brought up to date, in ms. 0: never, in this worker. */
  synced: number;
  /** Months that were already in the store when it was first read. */
  stored: number;
  read: Promise<void> | null;
  /** The lookup bringing it up to date: only that lookup writes its state. */
  by: Job | null;
  file?: FilePlan;
}

interface Job {
  id: number;
  career: Account[];
  f: Filters;
  /** The visitor's clock when last asked, in ms: the filters' periods count back from it. */
  now: number;
  force: boolean;
  /** The visitor's Lichess sign-in, for the account it was signed in for (`syncLichess` keeps to that). */
  signedIn?: LichessSignIn;
  ac: AbortController;
  /** One controller per site, stopped when that site is paused, so its other accounts stop too. */
  sites: Map<Site, AbortController>;
  running: boolean;
  drawn: boolean;
  firstSaid: boolean;
  lastDraw: number;
  dirty: boolean;
  timer: unknown;
  stripTimer: unknown;
  stripAt: number;
  say: string;
  /** Lichess stopped taking the visitor's sign-in during this lookup. */
  signedOut: boolean;
  /**
   * It carries on the career of the lookup before it in this worker ("Resume", "Try now"), so
   * any report on the page is this career's.
   */
  same: boolean;
}

const isAbort = (e: unknown): boolean => (e as { name?: string } | null)?.name === 'AbortError';

/** What an account is once its site has said there is nothing more to send. */
const SENDS_NOTHING: ReadonlySet<HeldState> = new Set(['missing', 'closed', 'empty']);

const SITE_NAME: Readonly<Record<Site, string>> = {
  'chess.com': 'chess.com',
  lichess: 'Lichess',
  file: 'a file',
};

export function createHost(
  envOf: (now: number) => HostEnv,
  post: (m: FromWorker) => void,
): (m: ToWorker) => void {
  let env: HostEnv | null = null;
  const held = new Map<string, Held>();
  let job: Job | null = null;
  /** Bumped whenever a month comes in, so the career's games are put together again. */
  let version = 0;
  let together: Together | null = null;
  let counted: Counted | null = null;
  /** The file being read, with the id the page gave it: a "stop" with that id stops it, and so does a lookup. */
  let reading: { id: number; ac: AbortController } | null = null;

  const useEnv = (now: number): HostEnv => {
    const e = envOf(now);
    if (e !== env) {
      env = e;
      held.clear();
      together = null;
      version++;
    }
    return e;
  };

  const heldFor = (a: Account): Held => {
    const key = keyOf(a);
    let h = held.get(key);
    if (!h)
      held.set(
        key,
        (h = {
          account: a,
          key,
          profile: null,
          months: new Map(),
          part: new Set(),
          fresh: new Set(),
          plan: null,
          listed: false,
          failed: new Set(),
          state: 'new',
          pause: null,
          offline: false,
          wait: null,
          synced: 0,
          stored: 0,
          read: null,
          by: null,
        }),
      );
    return h;
  };

  /** The career's games, each once, in the order they ended, numbered into sittings. */
  function gamesOf(j: Job): Together {
    const career = j.career.map(keyOf).join(' ');
    if (together?.version === version && together.career === career) return together;
    const lists: GameRecord[][] = [];
    let v = 0;
    let x = 0;
    // Whose rating each game carries, when the career is on more than one site: an account's own
    // site, and for a file the site its games name. A game in two accounts is the first one's.
    const pools = new Map<string, RatingPool>();
    for (const a of j.career) {
      const h = held.get(keyOf(a));
      if (!h) continue;
      for (const m of h.months.values()) {
        lists.push(m.g);
        v += m.v;
        x += m.x;
        for (const g of m.g)
          if (!pools.has(g.u))
            pools.set(
              g.u,
              a.site === 'file' ? filePool(g.u) : a.site === 'lichess' ? 'Lichess' : 'chess.com',
            );
      }
    }
    const games = sessions(collect(lists)).games;
    const mixed = new Set(pools.values()).size > 1;
    const site = (g: GameRecord): RatingPool => pools.get(g.u) ?? 'file';
    together = { version, career, games, v, x, site, pool: mixed ? site : undefined };
    return together;
  }

  /**
   * How many games the career has, and when the first and the last ended: what the line above the
   * report says of them. Counted from the months as they are, each game once, as `gamesOf` would
   * count them. Putting the games together takes many times longer, and is done only to draw the
   * report, at most every REDRAW_MS. The line goes out up to ten times as often (STRIP_MS).
   */
  function countOf(j: Job): Counted {
    const career = j.career.map(keyOf).join(' ');
    if (together?.version === version && together.career === career) {
      const g = together.games;
      return {
        version,
        career,
        games: g.length,
        first: g.length ? g[0].t : 0,
        last: g.length ? g[g.length - 1].t : 0,
      };
    }
    if (counted?.version === version && counted.career === career) return counted;
    const seen = new Set<string>();
    let games = 0;
    let first = Infinity;
    let last = -Infinity;
    for (const a of j.career)
      for (const m of held.get(keyOf(a))?.months.values() ?? [])
        for (const g of m.g) {
          if (g.u && seen.has(g.u)) continue;
          seen.add(g.u);
          games++;
          if (g.t < first) first = g.t;
          if (g.t > last) last = g.t;
        }
    counted = { version, career, games, first: games ? first : 0, last: games ? last : 0 };
    return counted;
  }

  const display = (h: Held): string =>
    h.account.site === 'file' ? h.file?.file || 'a PGN file' : h.profile?.username || h.account.name;

  /** Whether a month counts among those that are in: arrived, and not only in part. */
  const isIn = (h: Held, ym: string): boolean => h.months.has(ym) && !h.part.has(ym);

  function lines(j: Job): AccountLine[] {
    return j.career.map((a) => {
      const h = held.get(keyOf(a))!;
      const months = h.plan ? h.plan.filter((ym) => isIn(h, ym)).length : h.months.size;
      return {
        site: a.site,
        name: display(h),
        state: h.state,
        months,
        total: h.plan ? h.plan.length : 0,
        stored: h.stored,
        wait: h.wait,
        pause: h.pause,
        offline: h.offline,
      };
    });
  }

  /** Forget a strip that is waiting to go. */
  function forgetStrip(j: Job): void {
    if (j.stripTimer === null) return;
    env!.clearTimeout(j.stripTimer);
    j.stripTimer = null;
  }

  function sendStrip(j: Job): void {
    if (j !== job) return;
    forgetStrip(j);
    j.stripAt = env!.now();
    const { games, first, last } = countOf(j);
    const signIn = j.running
      ? (j.career.find((a) => a.site === 'lichess' && held.get(keyOf(a))?.state === 'loading' && !j.signedIn)
          ?.name ?? '')
      : '';
    post({
      type: 'strip',
      id: j.id,
      strip: stripOf({
        sample: !!env!.sample,
        running: j.running,
        accounts: lines(j),
        first,
        last,
        games,
        say: j.say,
        signIn,
        signedOut: j.signedOut,
        now: env!.now(),
      }),
    });
    j.say = '';
  }

  function stripSoon(j: Job): void {
    if (j !== job || j.stripTimer !== null) return;
    j.stripTimer = env!.setTimeout(
      () => {
        j.stripTimer = null;
        sendStrip(j);
      },
      Math.max(0, j.stripAt + STRIP_MS - env!.now()),
    );
  }

  /** Months that could not be loaded, for the note under the headline. */
  function failedOf(j: Job): string[] {
    const all = new Set<string>();
    for (const a of j.career) for (const ym of held.get(keyOf(a))?.failed ?? []) all.add(ym);
    return [...all].sort();
  }

  /** Months chess.com no longer has, for the same note. Only chess.com marks a month gone. */
  function goneOf(j: Job): string[] {
    const all = new Set<string>();
    for (const a of j.career) for (const [ym, m] of held.get(keyOf(a))?.months ?? []) if (m.gone) all.add(ym);
    return [...all].sort();
  }

  /**
   * What the career lacks, for the career section, which is drawn only from a whole career: a
   * record of part of one can run across a month that is missing. An account is judged by the
   * months its site has listed to this worker, because it may have played since the list kept on an
   * earlier visit. A month is whole once it is finished, or once it has come whole to this worker,
   * and not failed since. An account with no such player, a closed account, or one with no games,
   * has nothing more to send: it leaves the rest whole, unless it holds games from an earlier
   * visit, which are judged by the list kept then.
   */
  function lackOf(j: Job): Lack {
    const months = new Set<string>();
    const stale = new Set<string>();
    let unknown = j.running;
    for (const a of j.career) {
      const h = held.get(keyOf(a))!;
      const over = SENDS_NOTHING.has(h.state);
      if (a.site === 'file') unknown ||= h.state !== 'done';
      else if (over && !h.months.size) continue;
      else if (h.plan && (h.listed || over))
        for (const ym of h.plan) {
          if (!isIn(h, ym) || h.failed.has(ym)) months.add(ym);
          else if (!h.months.get(ym)!.done && !h.fresh.has(ym)) stale.add(ym);
        }
      else unknown = true;
    }
    return { months: months.size, stale: stale.size, gone: goneOf(j).length, unknown };
  }

  /** What the report should say is missing from it, once loading has ended. */
  function notesOf(j: Job, final: boolean): string[] {
    const notes: string[] = [];
    for (const a of j.career) {
      const h = held.get(keyOf(a))!;
      if (final && (h.state === 'stopped' || h.state === 'trouble') && h.plan) {
        const left = h.plan.filter((ym) => !isIn(h, ym) && !h.failed.has(ym)).length;
        if (left)
          notes.push(
            `${left} month${left > 1 ? 's' : ''} of ${display(h)} on ${SITE_NAME[a.site]} ${left > 1 ? "haven't" : "hasn't"} loaded, so ${left > 1 ? 'their' : 'its'} games are missing.`,
          );
      }
      if (j.career.length > 1) {
        const absent = absentNote({ ...lines(j).find((l) => l.site === a.site && l.name === display(h))! });
        if (absent) notes.push(absent);
      }
      if (h.file?.other)
        notes.push(
          `${N(h.file.other)} game${h.file.other > 1 ? 's' : ''} in ${h.file.file} ${h.file.other > 1 ? 'were' : 'was'} played by others, so ${h.file.other > 1 ? 'they are' : 'it is'} left out.`,
        );
    }
    return notes;
  }

  /** Why there is no report, once loading has ended with no games. */
  function emptyMessage(j: Job): string {
    const said: string[] = [];
    for (const a of j.career) {
      const h = held.get(keyOf(a))!;
      const name = display(h);
      const s = SITE_NAME[a.site];
      if (h.state === 'missing')
        said.push(
          a.site === 'file'
            ? "This file's games aren't in this browser. Add the file again to see them."
            : `There's no ${s} player called "${a.name}". Check the spelling and try again.`,
        );
      else if (h.state === 'closed') said.push(`${name}'s ${s} account has been closed.`);
      else if (h.state === 'empty') said.push(`${name} hasn't finished any games on ${s} yet.`);
      else if (h.state === 'trouble') {
        const l = lines(j).find((x) => x.site === a.site && x.name === name)!;
        said.push(`${troubleTitle(l)}. ${troubleNote(l, env!.now())}`);
      } else said.push(`No standard chess games found for ${name}.`);
    }
    return said.join(' ');
  }

  /**
   * Whose report it is: every account of the career, whatever became of it, so that each can be
   * taken out and the count of accounts is the career's.
   */
  function whoOf(j: Job, games: readonly GameRecord[]): string {
    const list: WhoAccount[] = j.career.map((a) => {
      const h = held.get(keyOf(a))!;
      return {
        key: h.key,
        site: h.account.site,
        name: h.account.name,
        profile: h.profile,
        file: h.file?.file,
        noGames: ![...h.months.values()].some((m) => m.g.length),
      };
    });
    return careerWhoHtml(list, games, !env!.sample);
  }

  /** Draw the report, partial while the job runs. With no games, and loading over, say why. */
  function draw(j: Job): void {
    if (j !== job) return;
    const e = env!;
    if (j.timer !== null) {
      e.clearTimeout(j.timer);
      j.timer = null;
    }
    j.dirty = false;
    j.lastDraw = e.now();
    const final = !j.running;
    const { games, v, x, pool } = gamesOf(j);
    // With no games there is no report: the line above it says why (run, at the end).
    if (!games.length) return;
    j.drawn = true;
    const f = j.f;
    const fv = filtersView(games, f);
    f.tc = fv.tc;
    const view = reportView({
      F: filterGames(games, f, j.now / 1000),
      f,
      variants: v,
      failed: failedOf(j),
      gone: goneOf(j),
      partial: !final,
      unreadable: x,
      notes: notesOf(j, final),
      pool,
      // The store could not be used, or has stopped being usable: the footer's "kept in your
      // browser" is then not true, and the report says so. Not of the sample, which keeps nothing
      // by design, nor of files alone, which no site sends again. Read at every drawing, since a
      // store can stop keeping part-way, and says it keeps until its database has answered.
      notKept: !e.sample && !e.store.kept && j.career.some((a) => a.site !== 'file'),
    });
    post({
      type: 'report',
      id: j.id,
      final,
      who: whoOf(j, games),
      filters: fv.html,
      tc: fv.tc,
      body: view.html,
      rating: view.S?.rating ?? null,
      games: games.length,
    });
    if (!final && !j.firstSaid) {
      j.firstSaid = true;
      j.say = `First report: ${N(games.length)} game${games.length === 1 ? '' : 's'} so far.`;
      sendStrip(j);
    }
  }

  /** A month came in: draw now if nothing has been drawn, else within REDRAW_MS of the last drawing. */
  function changed(j: Job): void {
    if (j !== job) return;
    j.dirty = true;
    if (j.timer !== null) return;
    const e = env!;
    j.timer = e.setTimeout(
      () => {
        j.timer = null;
        if (j === job && j.dirty && j.running) draw(j);
      },
      j.drawn ? Math.max(0, j.lastDraw + REDRAW_MS - e.now()) : 0,
    );
  }

  function feedFor(j: Job, h: Held): Feed {
    const mine = (): boolean => h.by === j;
    return {
      profile: (p) => {
        if (!mine()) return;
        h.profile = p;
      },
      plan: (months) => {
        if (!mine()) return;
        h.plan = months;
        h.listed = true;
        stripSoon(j);
      },
      month: (ym, m, part) => {
        // A month the report had nothing of is not in until it has come whole. One this browser
        // kept before, read again, stays in meanwhile: the count never goes back.
        if (!part) {
          h.part.delete(ym);
          h.fresh.add(ym);
        } else if (!h.months.has(ym)) h.part.add(ym);
        h.months.set(ym, m);
        h.failed.delete(ym);
        version++;
        changed(j);
        stripSoon(j);
      },
      failed: (ym) => {
        if (!mine()) return;
        h.failed.add(ym);
        stripSoon(j);
      },
      waiting: (w) => {
        if (!mine()) return;
        h.wait = w;
        if (w) sendStrip(j);
        else stripSoon(j);
      },
      signedOut: () => {
        // Said once a lookup, however many of its accounts find it out.
        if (!j.signedIn) return;
        post({ type: 'signed-out', token: j.signedIn.token });
        j.signedIn = undefined;
        j.signedOut = true;
        j.say = SIGNED_OUT;
        sendStrip(j);
      },
    };
  }

  /**
   * What the browser kept of an account: read once per worker. `again` reads it once more, for a
   * file that has just been read again: its name is the one it was read under this time, and its
   * games may be in this browser now where they were missing before.
   */
  function readStored(h: Held, again = false): Promise<void> {
    const e = env!;
    if (again) h.read = null;
    return (h.read ??= (async () => {
      const [months, acct] = await Promise.all([
        e.store.months(h.key).catch(() => new Map<string, MonthEntry>()),
        e.store.account(h.key).catch(() => undefined),
      ]);
      for (const [ym, m] of months)
        if (!h.months.has(ym)) {
          h.months.set(ym, m);
          h.stored++;
        }
      if (acct) {
        h.profile ??= cleanProfile(acct.profile);
        if (!h.plan && Array.isArray(acct.plan) && acct.plan.every((x) => typeof x === 'string'))
          h.plan = acct.plan;
        if (h.account.site === 'file' && typeof acct.plan === 'object' && acct.plan !== null)
          h.file = acct.plan as FilePlan;
      }
      if (again && h.state === 'missing' && h.months.size) h.state = 'done';
      version++;
    })());
  }

  /** A signal that stops when the job stops or its site is paused. */
  function siteSignal(j: Job, site: Site): AbortController {
    let c = j.sites.get(site);
    if (!c) {
      const made = new AbortController();
      j.sites.set(site, made);
      if (j.ac.signal.aborted) made.abort();
      else j.ac.signal.addEventListener('abort', () => made.abort());
      c = made;
    }
    return c;
  }

  async function sync(j: Job, h: Held): Promise<void> {
    const e = env!;
    const site = h.account.site;
    if (site === 'file') {
      if (!h.months.size) h.state = 'missing';
      else if (h.state === 'new') h.state = 'done';
      return;
    }
    if (h.state === 'done' && h.synced && e.now() - h.synced < FRESH_MS && !j.force) return;
    if (j.force) await unpause(e.store, site);
    else {
      const p = await pauseOn(e.store, site, e.now());
      if (p) {
        if (j !== job) return;
        h.by = j;
        h.state = 'trouble';
        h.pause = p;
        h.offline = false;
        return;
      }
    }
    if (j !== job || j.ac.signal.aborted) {
      if (h.by === null || h.by === j) h.state = 'stopped';
      return;
    }
    h.by = j;
    h.state = 'loading';
    h.pause = null;
    h.offline = false;
    h.wait = null;
    h.failed.clear();
    stripSoon(j);
    const site$ = siteSignal(j, site);
    const senv: SourceEnv = {
      client: e.client,
      store: e.store,
      now: () => e.now(),
      sleep: (ms, s) => e.sleep(ms, s),
    };
    let out: Outcome;
    try {
      out =
        site === 'chess.com'
          ? await syncChessCom(h.account.name, e.chessCom, h.months, senv, site$.signal, feedFor(j, h))
          : await syncLichess(
              h.account.name,
              e.lichess,
              h.months,
              senv,
              site$.signal,
              feedFor(j, h),
              j.signedIn,
            );
    } catch (err) {
      if (h.by !== j) return;
      h.wait = null;
      if (err instanceof Paused) {
        // A tab paused the site while this lookup ran: it is refused its next turn, and waits with
        // the site, every account of it.
        h.state = 'trouble';
        h.pause = err.pause;
        h.offline = false;
        site$.abort();
        return;
      }
      if (isAbort(err) && !j.ac.signal.aborted) {
        // Its site was paused because of another account: it waits with the site.
        const p = await pauseOn(e.store, site, e.now());
        h.state = 'trouble';
        h.pause = p;
        return;
      }
      h.state = isAbort(err) ? 'stopped' : 'trouble';
      // Said as a site's error would be. Nothing is kept: the next lookup asks again.
      if (!isAbort(err)) h.pause = { until: e.now() + PAUSE_MS.server, why: 'server' };
      return;
    }
    if (h.by !== j) return;
    h.wait = null;
    if (out.end === 'done') {
      h.state = 'done';
      h.synced = e.now();
    } else if (out.end === 'trouble') {
      h.state = 'trouble';
      // The source has paused the site for every tab, unless the browser seems to be offline.
      h.offline = out.pause === null;
      h.pause = out.pause;
      // Ask the site no more for any account.
      if (out.pause) site$.abort();
    } else h.state = out.end;
  }

  async function run(j: Job): Promise<void> {
    j.running = true;
    for (const a of j.career) heldFor(a);
    sendStrip(j);
    await Promise.all(j.career.map((a) => readStored(heldFor(a))));
    if (j !== job) return;
    if (countOf(j).games) draw(j);
    // Nothing to draw yet. The page may still show the report of another career (an account
    // taken out of it), which has games this one has not: the page is told to put it away.
    else if (!j.same) post({ type: 'no-report', id: j.id });
    await Promise.all(j.career.map((a) => sync(j, heldFor(a))));
    if (j !== job) return;
    j.running = false;
    const { games } = gamesOf(j);
    const lines$ = lines(j);
    // Nothing loaded, and nothing to try again later or resume: say why, as an error with "Try again".
    if (!games.length && !lines$.some((l) => l.state === 'trouble' || l.state === 'stopped')) {
      // The error is the last word: a strip still waiting to go would take its place on the page.
      forgetStrip(j);
      post({ type: 'error', id: j.id, message: emptyMessage(j) });
      return;
    }
    j.say = lines$.some((l) => l.state === 'trouble')
      ? troubleTitle(lines$.find((l) => l.state === 'trouble')!) + '.'
      : lines$.some((l) => l.state === 'stopped')
        ? 'Stopped.'
        : games.length
          ? `Report ready: ${N(games.length)} game${games.length === 1 ? '' : 's'}.`
          : '';
    draw(j);
    sendStrip(j);
  }

  function open(m: ToWorker & { type: 'open' }): void {
    // A lookup stops a file still being read: the page has moved on from it.
    reading?.ac.abort();
    const cur = job;
    if (cur && env && sameCareer(cur.career, m.career) && cur.running && !cur.ac.signal.aborted && !m.force) {
      // The same lookup, asked for again (a reload of the page's state, a second "Resume"): carry on.
      // One that was stopped is winding down, and would end in "Stopped": it is started again below.
      cur.id = m.id;
      cur.f = { ...m.f };
      cur.now = m.now;
      if (m.signedIn) cur.signedIn = m.signedIn;
      sendStrip(cur);
      if (cur.drawn) draw(cur);
      return;
    }
    if (cur) {
      cur.ac.abort();
      if (cur.timer !== null) env!.clearTimeout(cur.timer);
      if (cur.stripTimer !== null) env!.clearTimeout(cur.stripTimer);
    }
    useEnv(m.now);
    job = {
      id: m.id,
      career: m.career.map((a) => ({ ...a })),
      f: { ...m.f },
      now: m.now,
      force: !!m.force,
      signedIn: m.signedIn,
      ac: new AbortController(),
      sites: new Map(),
      running: false,
      drawn: false,
      firstSaid: false,
      lastDraw: 0,
      dirty: false,
      timer: null,
      stripTimer: null,
      stripAt: 0,
      say: '',
      signedOut: false,
      same: !!cur && sameCareer(cur.career, m.career),
    };
    const j = job;
    run(j).catch((e: unknown) => {
      if (j !== job) return;
      j.running = false;
      forgetStrip(j);
      post({ type: 'error', id: j.id, message: (e as Error)?.message || String(e) });
    });
  }

  async function moves(m: ToWorker & { type: 'moves' }): Promise<void> {
    const j = job;
    const e = env;
    if (!j || !e) throw new Error('There is no report to check.');
    // Only the newest lookup is read: the page's report is of that one, or on its way to it.
    if (j.id !== m.id) throw new Error(REPORT_CHANGED);
    const { games } = gamesOf(j);
    const picked = engineLosses(filterGames(games, m.f, m.now / 1000))
      .slice(-m.want)
      .reverse();
    const wanted = new Set(picked.map((g) => g.u));
    const where = new Map<string, { h: Held; ym: string; i: number }>();
    for (const a of j.career) {
      const h = held.get(keyOf(a));
      if (!h) continue;
      for (const [ym, month] of h.months)
        month.g.forEach((g, i) => {
          if (wanted.has(g.u) && !where.has(g.u)) where.set(g.u, { h, ym, i });
        });
    }
    const asked = new Map<Held, Set<string>>();
    for (const w of where.values()) {
      let s = asked.get(w.h);
      if (!s) asked.set(w.h, (s = new Set()));
      s.add(w.ym);
    }
    const details = new Map<string, GameDetail[]>();
    for (const [h, yms] of asked)
      for (const [ym, list] of await e.store.details(h.key, [...yms])) details.set(`${h.key}|${ym}`, list);
    // Another lookup was asked for while the moves were being read.
    if (j !== job || j.id !== m.id) throw new Error(REPORT_CHANGED);
    const out: EngineGame[] = [];
    for (const g of picked) {
      const w = where.get(g.u);
      const det = w && details.get(`${w.h.key}|${w.ym}`)?.[w.i];
      if (det?.u !== g.u || !det.mv) continue;
      const r = replayTcn(det.mv, det.sf);
      if (!r.ok) continue;
      out.push({
        g,
        san: r.san,
        uci: r.uci,
        clk: r.san.map((_, i) => (det.cl[i] >= 0 ? det.cl[i] / 10 : undefined)),
        opp: { username: det.o, rating: g.op },
        fam: family(g.e),
      });
    }
    post({ type: 'moves', req: m.req, games: out });
  }

  async function file(m: ToWorker & { type: 'file' }): Promise<void> {
    const e = env ?? useEnv(m.now);
    reading?.ac.abort();
    const ac = new AbortController();
    const mine = { id: m.id, ac };
    reading = mine;
    const name = (m.file as Partial<File>).name || 'a PGN file';
    let last = -1;
    const progress = (share: number): void => {
      const pct = Math.floor(share * 100);
      if (pct === last) return;
      last = pct;
      post({
        type: 'strip',
        id: m.id,
        strip: {
          phase: 'loading',
          title: `Reading ${name}`,
          line: `${pct}% read`,
          note: 'The file is read in this browser. Nothing in it is sent anywhere.',
          done: pct,
          total: 100,
          valuetext: `${pct}% read`,
          say: pct ? '' : `Reading ${name}.`,
          signIn: '',
        },
      });
    };
    progress(0);
    try {
      const res = await readFile(
        m.file,
        name,
        {
          store: e.store,
          now: () => e.now(),
          read: (f, a, b) => e.read(f, a, b),
          breathe: () => new Promise((res) => e.setTimeout(res, 0)),
        },
        ac.signal,
        progress,
      );
      if ('message' in res) post({ type: 'file', id: m.id, account: null, message: res.message });
      else {
        // The same file read again is the same account, with the same games. What this worker
        // holds of it is read again in place, so that a lookup that has the file carries on with
        // it: one that is loading the career's other accounts goes on sending the line above the
        // report, which names every account, before the page has heard of the file.
        const h = held.get(keyOf(res.account));
        if (h) await readStored(h, true);
        version++;
        post({ type: 'file', id: m.id, account: res.account, message: '' });
      }
    } catch (err) {
      post({
        type: 'file',
        id: m.id,
        account: null,
        message: isAbort(err)
          ? 'Stopped.'
          : `That file couldn't be read: ${(err as Error)?.message || String(err)}`,
      });
    } finally {
      if (reading === mine) reading = null;
    }
  }

  async function signIn(m: ToWorker & { type: 'sign-in' }): Promise<void> {
    const e = env ?? useEnv(0);
    try {
      const body = new URLSearchParams({
        grant_type: 'authorization_code',
        code: m.code,
        code_verifier: m.verifier,
        redirect_uri: m.redirect,
        client_id: m.client,
      }).toString();
      const t = (await e.client.json(`${e.lichess}/api/token`, {
        signal: new AbortController().signal,
        // The visitor's own sign-in, which a pause on the site's games is not about.
        whilePaused: true,
        // Lichess takes a code once. Sent again it is refused, and a token issued for an attempt
        // whose answer was lost would be held by nobody.
        once: true,
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body,
      })) as { access_token?: unknown } | null;
      if (typeof t?.access_token !== 'string' || !t.access_token) throw new Error('no token');
      post({ type: 'signed-in', req: m.req, token: t.access_token, message: '' });
    } catch (err) {
      // A 4xx but a 429 is Lichess saying no to the code. Anything else (no answer, trouble at
      // Lichess, a wait it asked for, an answer with no token) left the sign-in unfinished.
      const refused = err instanceof Failed && err.status >= 400 && err.status < 500 && err.status !== 429;
      post({
        type: 'signed-in',
        req: m.req,
        token: '',
        message: refused
          ? "Lichess didn't accept the sign-in. The games still load without it, more slowly."
          : "The Lichess sign-in couldn't be finished. The games still load without it, more slowly.",
      });
    }
  }

  return (m) => {
    if (m.type === 'open') open(m);
    else if (m.type === 'stop') {
      // A stop is for one thing: the lookup, or the file being read, that has its id.
      if (reading?.id === m.id) reading.ac.abort();
      if (job?.id === m.id) job.ac.abort();
    } else if (m.type === 'view') {
      if (job?.id !== m.id) return;
      job.f = { ...m.f };
      job.now = m.now;
      draw(job);
    } else if (m.type === 'career') {
      const j = job;
      const lack = j?.id === m.id && j.drawn ? lackOf(j) : null;
      if (lack && !lack.months && !lack.stale && !lack.gone && !lack.unknown) {
        const t = gamesOf(j!);
        post({
          type: 'career',
          req: m.req,
          games: gameRows(t.games, t.site),
          f: j!.f,
          now: j!.now,
          sample: !!env!.sample,
        });
      } else
        post({
          type: 'career',
          req: m.req,
          games: '',
          ...(lack && { lack }),
          ...(j && j.id > m.id && { newer: true }),
        });
    } else if (m.type === 'moves')
      moves(m).catch((e: unknown) =>
        post({ type: 'moves-error', req: m.req, message: (e as Error)?.message || String(e) }),
      );
    else if (m.type === 'file') void file(m);
    else if (m.type === 'sign-in') void signIn(m);
    else if (m.type === 'sign-out') {
      const e = env ?? useEnv(0);
      // Lichess answers 204 with no body, so the answer is not read as JSON: an empty body would be
      // "unreadable", and the request sent again.
      e.client
        .open(`${e.lichess}/api/token`, {
          signal: new AbortController().signal,
          whilePaused: true,
          method: 'DELETE',
          headers: { Authorization: `Bearer ${m.token}` },
        })
        .then((r) => r.done())
        .catch(() => undefined);
    } else if (m.type === 'drop') {
      const e = env ?? useEnv(0);
      const showing = new Set(job ? job.career.map(keyOf) : []);
      const keys = m.keys.filter((k) => !showing.has(k));
      for (const k of keys) held.delete(k);
      version++;
      void e.store.drop(keys).catch(() => undefined);
    }
  };
}
