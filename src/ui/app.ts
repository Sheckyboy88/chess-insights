// The page: what it shows and what each press does. The worker holds the games and writes the
// report; the page puts the report in place, keeps the line above it, draws the rating chart,
// runs the engine, and looks after the address, the recent list and the Lichess sign-in. It takes
// its surroundings as arguments, so the same code runs in the browser and in tests.

import { blunders } from '../core/engine-math.ts';
import { defaultFilters } from '../core/filters.ts';
import { base } from '../core/timecontrol.ts';
import type { Filters, RatingStats } from '../core/types.ts';
import {
  askedFor,
  cleanName,
  isName,
  keyOf,
  MAX_ACCOUNTS,
  PARAM,
  queryOf,
  sameLichessName,
  type Account,
} from '../data/accounts.ts';
import { LEASE_MS } from '../data/lease.ts';
import {
  REPORT_CHANGED,
  type EngineGame,
  type FromWorker,
  type ReportParts,
  type Strip,
  type ToWorker,
} from '../data/protocol.ts';
import type { LichessSignIn } from '../data/lichess.ts';
import type { Engine } from '../engine/engine.ts';
import type { Connect } from '../worker/connect.ts';
import type * as CareerCode from './career/career.ts';
import { engineErrorHtml, enginePhaseHtml, engineResultHtml, type CheckedGame } from './engine-html.ts';
import { acceptUsername, formSite, paintLoading, paintRecent, showStatus, takePage } from './first-paint.ts';
import { ratingChart } from './rating-chart.ts';
import { more, named, nameOf, patch, type Rest } from './patch.ts';
import { labelOf, remember } from './recent.ts';
import { sampleBannerHtml, sampleLookupHtml } from './sample-html.ts';
import { authorize, PKCE_KEY, readPending, readSignIn, returned, signInText, TOKEN_KEY } from './sign-in.ts';
import {
  badUsernameHtml,
  CAREER_MISSING_HTML,
  loadErrorHtml,
  lookingUpHtml,
  PART_MISSING,
  stoppedHtml,
} from './status-html.ts';

export type { Connect };

export interface AppEnv {
  doc: Document;
  location: Pick<Location, 'href' | 'search'>;
  history: Pick<History, 'replaceState'>;
  /** localStorage. A function, because touching it can throw where storage is blocked. */
  storage: () => Storage;
  /** sessionStorage, for the Lichess sign-in. A function for the same reason. */
  session: () => Storage;
  /** navigator.clipboard, or undefined where there is none. */
  clipboard: () => Pick<Clipboard, 'writeText'> | undefined;
  /** The browser's crypto, for the Lichess sign-in. */
  crypto: () => Crypto;
  /** Go to another address: Lichess, to sign in. */
  navigate: (url: string) => void;
  /** Lichess's address, or the stand-in's in development. */
  lichess: string;
  /** The current time in milliseconds. */
  now: () => number;
  setTimeout: (fn: () => void, ms: number) => unknown;
  /** Calls back when the page's width may have changed. */
  onResize: (fn: () => void) => void;
  log: (line: string) => void;
  /** The worker that loads real accounts. It is started with the page. */
  loader: Connect;
  /** The worker that writes the sample. It is started the first time the sample is asked for. */
  sampleLoader: Connect;
  /**
   * The career section's code, fetched when the first report is drawn, so that a first visit to
   * the home page does not pay for it. Left out, the page has no career section.
   */
  career?: () => Promise<Pick<typeof CareerCode, 'show'>>;
  /** Starts the career section's worker: left out, the section starts its own (src/ui/career/career.ts). */
  careerWorker?: CareerCode.SectionEnv['careerWorker'];
  engine: Engine;
  /**
   * Calls back when the page goes away (pagehide): closed, reloaded, or left for another. `kept`
   * when the browser keeps it to come back to, in its back-forward cache (the event's `persisted`).
   */
  onHide: (fn: (kept: boolean) => void) => void;
  /** Calls back when another tab changes a value in localStorage, with its key (the storage event). */
  onStorage: (fn: (key: string | null) => void) => void;
}

/**
 * Under this key in localStorage: the loader workers of pages that have gone for good (closed,
 * reloaded, or left and not kept in the back-forward cache), each with when it went, for as long
 * as a turn it held could still be running. A reload carries on at once, where it would otherwise
 * wait for its own old page's turn to ask chess.com to run out.
 */
export const GONE_KEY = 'ci-gone';

/**
 * Where the keyboard goes in a part of the report that is written again without the element it
 * was on, or one of the same name, in order of preference: the button that adds an account, or
 * else the heading, and never another account's "Remove"; the chip for every game; the engine
 * check's button, which is the only other control in the body of a report.
 */
const NEAREST: Record<string, string[]> = {
  '#who': ['#add-open', 'h2'],
  '#filters': ['[data-cls="all"]'],
  '#body': ['#eng-go'],
};

/** The parts of the report the worker writes. */
const PARTS = ['#who', '#filters', '#body'];

/**
 * How many elements of a part of the report are put in the page, or brought up to date, in one
 * task. A large part, whether written from nothing (the first report of a lookup) or written again
 * while games arrive, is done a piece at a time, each laid out in its own task, so that no task
 * lays out the whole of a large report: on a phone that takes longer than a tenth of a second. A
 * report of a few games is one piece.
 */
export const PIECE = 150;

/**
 * How many go in with the message that brings a part written from nothing, when the part is
 * larger than a piece. The browser lays the first of a report out more slowly than the rest,
 * choosing its fonts as it goes.
 */
export const FIRST = 40;

/** Said when the page comes back from Lichess with a sign-in this tab did not start, or could not keep. */
export const SIGN_IN_LOST =
  '<div class="err"><p>The Lichess sign-in couldn\'t be finished in this tab. Enter the username again: the games load without a sign-in, more slowly.</p></div>';

/** Said, and shown under the line above the report, when the visitor said no at Lichess. */
const NOT_SIGNED_IN = 'Not signed in with Lichess. The games load without it, more slowly.';
/** The same, when the worker that was to finish the sign-in failed and "Try again" opened the report without it. */
const SIGN_IN_UNFINISHED = "The Lichess sign-in wasn't finished. The games load without it, more slowly.";

/** The username the sample's games are filed under. It has a space, so it can never be a real one. */
export const SAMPLE_USER = 'sample player';
const SAMPLE_CAREER: Account[] = [{ site: 'chess.com', name: SAMPLE_USER }];

/** A lookup: a career being loaded or shown, or a file being read for a report of its own. */
interface Look {
  id: number;
  career: Account[];
  sample: boolean;
  send: (m: ToWorker) => void;
  /** When it was asked for, for the console line. */
  asked: number;
  /**
   * A file being read for a report of its own, which "Try again" reads again if its worker
   * fails. A file added to the report showing is not a lookup: see `adding`.
   */
  file?: Blob;
  /** The last line the worker sent above the report. */
  strip: Strip | null;
  /** The worker has said its last word on it. */
  ended: boolean;
}

export function startApp(env: AppEnv): void {
  const { doc } = env;
  const $ = <T extends Element = HTMLElement>(s: string): T | null => doc.querySelector<T>(s);
  const store: Pick<Storage, 'getItem' | 'setItem'> = {
    getItem: (k) => env.storage().getItem(k),
    setItem: (k, v) => env.storage().setItem(k, v),
  };
  const session = {
    get: (k: string): string | null => {
      try {
        return env.session().getItem(k);
      } catch {
        return null;
      }
    },
    set: (k: string, v: string | null): void => {
      try {
        if (v === null) env.session().removeItem(k);
        else env.session().setItem(k, v);
      } catch {
        // Storage is blocked: the sign-in lasts as long as this page does.
      }
    },
  };

  /** The career showing, its filters and the numbers the page draws itself. */
  const state = {
    career: [] as Account[],
    sample: false,
    f: defaultFilters(),
    rating: null as RatingStats | null,
    final: false,
  };
  /** What was last written into each part of the report, so that an unchanged part is left alone. */
  const written = new Map<string, string>();
  /** Parts of the report still being put in place, a piece at a time, with what is left of each. */
  const unlaid = new Map<string, Rest>();
  /** The task that puts the next piece in place, by number: a newer number forgets an older task. */
  let laying = 0;
  /**
   * How many times the body of the report has been written. A part written again keeps its elements
   * where it can, so an engine check knows its card was drawn again by this count, not by the card.
   */
  let bodyDrawn = 0;
  /**
   * The lookup whose report is on the page, by id. Once another lookup has started, the report
   * stays on the page until that lookup's first report takes its place.
   */
  let shown = 0;
  /**
   * The newest line above the report that came while the report was being put in place, drawn once
   * it is whole, with the last thing a line among them had to say.
   */
  let heldStrip: { id: number; strip: Strip } | null = null;
  /** The width the rating chart was last drawn at. */
  let chartWidth = 0;
  /** Whether what the last message put in place has been laid out. */
  let laidOut = true;

  let look: Look | null = null;
  /**
   * A PGN file being read to add to the report showing. It has an id of its own and is kept off
   * `look`, which stays the report's lookup: the report goes on loading, its filters work, and it
   * is as it was whatever becomes of the file. The form that adds an account shows the reading and
   * says what went wrong, and it stays open until the file is in.
   */
  let adding: { id: number } | null = null;
  let seq = 0;
  let req = 0;
  const waiting = new Map<
    number,
    { sample: boolean; res: (v: EngineGame[] | CareerCode.CareerGames) => void; rej: (e: Error) => void }
  >();
  /** Lichess sign-ins being finished, by request: the account signed in for, and the report to open. */
  const signingIn = new Map<number, { name: string; career: Account[] }>();
  /**
   * The report a Lichess sign-in was for, once the worker that was to finish it has failed before
   * it answered: "Try again" opens it, without the sign-in.
   */
  let unfinished: Account[] | null = null;
  /**
   * A sentence of the page's own on why the games load without a Lichess sign-in, for the line
   * above the report while lookup `id` loads.
   */
  let signNote: { id: number; text: string } | null = null;
  /**
   * The worker that loads games has said it is ready. Until then its connection holds what is
   * sent to it, and takes back a lookup that is stopped meanwhile (src/worker/connect.ts), which
   * the worker then never hears of. A worker that fails is started afresh by the next message.
   */
  let ready = false;

  // ---------- the worker ----------
  const onMessage =
    (sample: boolean) =>
    (m: FromWorker): void => {
      if (m.type === 'moves' || m.type === 'moves-error' || m.type === 'career') {
        // Taken only from the worker that was asked. The engine check or the career section that
        // asked decides whether it still wants the answer: its report may have been replaced since.
        const w = waiting.get(m.req);
        if (!w || w.sample !== sample) return;
        waiting.delete(m.req);
        if (m.type === 'moves-error') w.rej(new Error(m.message));
        else w.res(m.type === 'moves' ? m.games : m);
        return;
      }
      if (m.type === 'signed-in') {
        signedIn(m.req, m.token, m.message);
        return;
      }
      if (m.type === 'signed-out') {
        // Lichess no longer takes the token, so there is nothing to give back. A token the visitor
        // has got since is kept.
        if (heldSignIn()?.token === m.token) session.set(TOKEN_KEY, null);
        return;
      }
      if (m.type === 'ready') {
        if (!sample) {
          ready = true;
          if (m.tab) mine.push(m.tab);
        }
        return;
      }
      // A file being read to add to the report says only what became of it, next to the form.
      if (!sample && adding && m.id === adding.id) {
        if (m.type === 'file') fileAdded(m.account, m.message);
        return;
      }
      // Anything about a lookup that a newer one has replaced, or from the other worker, is dropped.
      if (!look || look.sample !== sample || m.id !== look.id) return;
      // While the report is still being put in place, the line above it waits: it would say that
      // every game is in, and go, before the report has all of them on the page. Only the newest
      // is kept, as drawing each in turn would end the same way: in a tab in the background, whose
      // timers the browser slows, lines can pile up for minutes.
      if (m.type === 'strip') {
        if (unlaid.size) {
          const say = m.strip.say || (heldStrip?.id === m.id ? heldStrip.strip.say : '');
          heldStrip = { id: m.id, strip: { ...m.strip, say } };
        } else drawStrip(m.strip);
      } else if (m.type === 'no-report') noReport();
      else if (m.type === 'report') {
        try {
          showReport(m);
        } catch (e) {
          showStatus(doc, loadErrorHtml((e as Error).message || String(e)));
        }
      } else if (m.type === 'error') {
        look.ended = true;
        forgetPieces();
        hideStrip();
        $('#report')!.hidden = true;
        showStatus(doc, loadErrorHtml(m.message));
      } else if (m.type === 'file') fileRead(m.account, m.message);
    };

  /**
   * A worker could not start, or stopped on an error of its own. It will answer nothing it was
   * asked, so everything that waits on it ends here. `why` is the browser's text, and is empty
   * when the worker's file did not arrive.
   */
  const onFailure =
    (sample: boolean) =>
    (why: string): void => {
      if (!sample) ready = false;
      const message = why || PART_MISSING;
      for (const [id, w] of waiting)
        if (w.sample === sample) {
          waiting.delete(id);
          w.rej(new Error(message));
        }
      if (!sample && signingIn.size) {
        // Back from Lichess, the sign-in was waiting for this worker, which will never finish it.
        // "Try again" opens the report it was for, without it.
        const [{ career }] = [...signingIn.values()];
        signingIn.clear();
        unfinished = career;
        showStatus(doc, loadErrorHtml(message));
      }
      if (look && look.sample === sample && !look.ended) {
        look.ended = true;
        hideStrip();
        showStatus(doc, loadErrorHtml(message));
      }
      // A file being read to add to the report is said not to have been read, next to the form.
      if (!sample && adding) fileAdded(null, message);
    };
  const sendLoader = env.loader(onMessage(false), onFailure(false));
  let sendSample: ((m: ToWorker) => void) | null = null;

  // ---------- turns held by pages that have gone ----------
  /** This page's loader workers, by the name each gave when it was ready. */
  const mine: string[] = [];
  const goneList = (): { t: string; at: number }[] => {
    try {
      const v: unknown = JSON.parse(store.getItem(GONE_KEY) || '[]');
      const now = env.now();
      return Array.isArray(v)
        ? v.filter(
            (x: { t?: unknown; at?: unknown } | null): x is { t: string; at: number } =>
              !!x &&
              typeof x.t === 'string' &&
              typeof x.at === 'number' &&
              x.at <= now &&
              now - x.at < LEASE_MS,
          )
        : [];
    } catch {
      return [];
    }
  };
  const writeGone = (list: { t: string; at: number }[]): void => {
    try {
      store.setItem(GONE_KEY, JSON.stringify(list));
    } catch {
      // Storage is blocked: a turn that a gone page held runs out on its own.
    }
  };
  /** Tell the worker which pages have gone, so that a turn one of them still holds is free. */
  const forgetGone = (): void => {
    const tabs = goneList()
      .map((x) => x.t)
      .filter((t) => !mine.includes(t));
    if (tabs.length) sendLoader({ type: 'gone', tabs });
  };
  // Only a page that goes for good names its worker. One the browser keeps in its back-forward
  // cache may come back, and its worker with it, to a turn it still holds: given back for it, the
  // turn would go to another tab while this one carries on. Its lease runs out on its own.
  env.onHide((kept) => {
    if (!kept) writeGone([...goneList(), ...mine.map((t) => ({ t, at: env.now() }))]);
  });
  env.onStorage((key) => {
    if (key === GONE_KEY) forgetGone();
  });
  forgetGone();

  // ---------- the Lichess sign-in this tab holds ----------
  /** The sign-in this tab holds: a token, and the Lichess account it was signed in for. */
  function heldSignIn(): LichessSignIn | null {
    return readSignIn(session.get(TOKEN_KEY));
  }

  /** The sign-in, for a career that has the Lichess account it was signed in for. */
  function signInFor(career: readonly Account[]): LichessSignIn | undefined {
    const s = heldSignIn();
    return s && career.some((a) => a.site === 'lichess' && sameLichessName(a.name, s.name)) ? s : undefined;
  }

  /** Give the token this tab holds back to Lichess, and forget it, with anything else kept there. */
  function giveBack(): void {
    const s = heldSignIn();
    session.set(TOKEN_KEY, null);
    if (s) sendLoader({ type: 'sign-out', token: s.token });
  }

  /** Keep a new sign-in. One this tab held already is given back: nothing will use it now. */
  function keepSignIn(s: LichessSignIn): void {
    const old = heldSignIn();
    if (old && old.token !== s.token) sendLoader({ type: 'sign-out', token: old.token });
    session.set(TOKEN_KEY, signInText(s));
  }

  /**
   * Something else is looked up, or read, while a sign-in is being finished, or after the worker
   * that was to finish it failed: the report it was for is not opened, and a token that comes for
   * it is given back (see signedIn).
   */
  function forgetSignIn(): void {
    signingIn.clear();
    unfinished = null;
  }

  /**
   * Open a career. `keep` leaves the report showing while the new one comes (an account added or
   * taken out, "Resume", "Try now"); without it the page folds away as for a new lookup. `force`
   * asks a site that said to wait.
   */
  function start(career: Account[], sample: boolean, opts: { keep?: boolean; force?: boolean } = {}): void {
    if (look && !look.ended && look.sample !== sample) look.send({ type: 'stop', id: look.id });
    forgetSignIn();
    // The sign-in goes with a career that has the account it was signed in for, and is given back
    // as soon as the report showing has no such account.
    const signedIn = sample ? undefined : signInFor(career);
    if (!signedIn) giveBack();
    // A new lookup stops a file that is being read to add to the report.
    stopAdding();
    // What was said of the last lookup is said again when this one has the same to say.
    $('#say')!.textContent = '';
    const send = sample ? (sendSample ??= env.sampleLoader(onMessage(true), onFailure(true))) : sendLoader;
    const same = !!look && look.sample === sample && queryOf(look.career) === queryOf(career);
    look = { id: ++seq, career, sample, send, asked: env.now(), strip: null, ended: false };
    if (!opts.keep || !same) state.f = defaultFilters();
    if (!opts.keep) {
      paintLoading(doc, sample ? sampleLookupHtml() : lookingUpHtml(labelOf(career)));
      written.clear();
      forgetPieces();
      // The form that adds an account belongs to the report it was opened from.
      if ($('#add')?.hidden === false) showAdd(false);
      const said = $('#add-out');
      if (said) said.textContent = '';
    } else $('#status')!.hidden = true;
    state.career = career;
    state.sample = sample;
    send({
      type: 'open',
      id: look.id,
      career,
      now: env.now(),
      f: { ...state.f },
      force: opts.force,
      signedIn,
    });
  }

  /** Read a PGN file for a report of its own, which takes the place of the lookup showing. */
  function readFile(file: Blob): void {
    stopAdding();
    if (look && !look.ended) look.send({ type: 'stop', id: look.id });
    forgetSignIn();
    // A file read for a report of its own folds away the report showing, and its sign-in with it.
    giveBack();
    $('#say')!.textContent = '';
    look = {
      id: ++seq,
      career: [],
      sample: false,
      send: sendLoader,
      asked: env.now(),
      file,
      strip: null,
      ended: false,
    };
    paintLoading(doc, lookingUpHtml('your file'));
    sendLoader({ type: 'file', id: look.id, file, now: env.now() });
  }

  function fileRead(account: Account | null, message: string): void {
    look!.ended = true;
    if (!account) {
      hideStrip();
      $('#report')!.hidden = true;
      showStatus(doc, fileErrorHtml(message));
      return;
    }
    open([account]);
  }

  /**
   * Read a PGN file to add to the report showing. The report goes on as it is meanwhile, and the
   * form stays open, saying that the file is being read. A fifth account is refused as a name is.
   */
  function addFile(file: Blob): void {
    const out = $('#add-out')!;
    stopAdding();
    if (state.career.length >= MAX_ACCOUNTS) {
      out.textContent = FULL;
      return;
    }
    adding = { id: ++seq };
    out.textContent = `Reading ${(file as Partial<File>).name || 'the file'}…`;
    sendLoader({ type: 'file', id: adding.id, file, now: env.now() });
  }

  /** A file to add has been read: the bigger report opens over the one showing, or the form says why not. */
  function fileAdded(account: Account | null, message: string): void {
    adding = null;
    const out = $('#add-out')!;
    if (!account) {
      out.innerHTML = fileErrorHtml(message);
      return;
    }
    const career = [...state.career.filter((a) => keyOf(a) !== keyOf(account)), account];
    if (career.length > MAX_ACCOUNTS) {
      out.textContent = FULL;
      return;
    }
    out.textContent = '';
    showAdd(false);
    open(career, true);
  }

  /** Stop a file being read to add to the report, and say nothing more of it. */
  function stopAdding(): void {
    if (!adding) return;
    sendLoader({ type: 'stop', id: adding.id });
    adding = null;
    $('#add-out')!.textContent = '';
  }

  /**
   * The lookup has no games to draw yet. A report still on the page is another career's (an
   * account has just been taken out of it), so it goes, and the keyboard goes to the line above,
   * which says what is being loaded.
   */
  function noReport(): void {
    const box = $('#report')!;
    const inside = !!doc.activeElement && box.contains(doc.activeElement);
    box.hidden = true;
    $('#add')!.hidden = true;
    if (inside && !$('#strip')!.hidden) focusOn($('#strip-title')!);
  }

  // ---------- the line above the report ----------
  const hideStrip = (): void => {
    $('#strip')!.hidden = true;
  };

  /** Keep focus on a button that is being hidden by moving it to the one that replaces it. */
  function swapButtons(show: string): void {
    const ids = ['strip-cancel', 'strip-resume', 'strip-try'];
    const had = ids.some((id) => doc.activeElement?.id === id);
    for (const id of ids) $(`#${id}`)!.hidden = id !== show;
    if (had && show) $<HTMLButtonElement>(`#${show}`)!.focus();
  }

  function drawStrip(s: Strip): void {
    look!.strip = s;
    $('#status')!.hidden = true;
    const box = $('#strip')!;
    const inside = !!doc.activeElement && box.contains(doc.activeElement);
    box.hidden = s.phase === 'done';
    $('#strip-title')!.textContent = s.title;
    $('#strip-line')!.textContent = s.line;
    const note = $('#strip-note')!;
    // Beside what the worker says, the page's own word on why the games load without a sign-in,
    // while the games of the lookup it is about load.
    const own = s.phase === 'loading' && signNote?.id === look!.id ? signNote.text : '';
    const said = [s.note, own].filter(Boolean).join(' ');
    note.textContent = said;
    note.hidden = !said;
    const bar = $('#strip-bar')!;
    // While loading, a bar with no total yet is a bar of unknown length. Once loading has ended
    // with nothing known, there is nothing to measure.
    bar.hidden = !s.total && s.phase !== 'loading';
    if (s.total) {
      bar.setAttribute('aria-valuemax', String(s.total));
      bar.setAttribute('aria-valuenow', String(s.done));
      bar.setAttribute('aria-valuetext', s.valuetext);
      (bar.firstElementChild as HTMLElement).style.width = `${(s.done / s.total) * 100}%`;
    } else {
      bar.removeAttribute('aria-valuenow');
      bar.removeAttribute('aria-valuetext');
      (bar.firstElementChild as HTMLElement).style.width = '0';
    }
    swapButtons(
      s.phase === 'loading'
        ? 'strip-cancel'
        : s.phase === 'stopped'
          ? 'strip-resume'
          : s.phase === 'trouble'
            ? 'strip-try'
            : '',
    );
    const sign = $('#strip-sign')!;
    const signHad = doc.activeElement?.id === 'sign-in';
    sign.hidden = !s.signIn;
    sign.dataset.name = s.signIn;
    // The offer names the account its button signs in for, which in a report of two Lichess
    // accounts may be the other player's: in its words, and in the button's name.
    $('#sign-name')!.textContent = s.signIn;
    $('#sign-in')!.setAttribute('aria-label', `Sign in with Lichess as ${s.signIn}`);
    // The offer goes with the keyboard on its button: the keyboard goes to the line's own button.
    // When the whole line goes, it goes to the top of the report, below.
    if (sign.hidden && signHad && !box.hidden)
      $<HTMLButtonElement>('#strip .acts button:not([hidden])')?.focus();
    if (s.say) $('#say')!.textContent = s.say;
    // The line goes once every game is in. A keyboard on its "Cancel" goes to the top of the report.
    if (box.hidden && inside) focusReport();
    if (s.phase !== 'loading') look!.ended = true;
    // The download is over: a Lichess sign-in it used is given back.
    if (s.phase === 'done') signOut();
  }

  // ---------- the report ----------
  /** Forget the pieces still to be put in place, and the line above the report that waits for them. */
  function forgetPieces(): void {
    unlaid.clear();
    laying++;
    heldStrip = null;
  }

  /**
   * Write a part of the report when it has changed, keeping what is still there (src/ui/patch.ts)
   * and the keyboard where it was. A part too large for one task is finished in later ones.
   */
  function write(sel: string, html: string): void {
    if (written.get(sel) === html) return;
    written.set(sel, html);
    if (sel === '#body') bodyDrawn++;
    const box = $(sel)!;
    const keep = keyboardIn(sel, box);
    unlaid.delete(sel);
    const rest = patch(box, html, PIECE, box.firstChild ? PIECE : FIRST);
    if (rest.length) {
      unlaid.set(sel, rest);
      layLater();
    }
    keep();
  }

  /**
   * Note where the keyboard is in a part of the report that is about to be written, and give back
   * what puts it back once the part is written: on the same element if it is still there.
   */
  function keyboardIn(sel: string, box: HTMLElement): () => void {
    const active = doc.activeElement as HTMLElement | null;
    const had = active && active !== box && box.contains(active) ? active : null;
    if (!had) return () => undefined;
    const name = nameOf(had);
    return () => {
      // The element the keyboard was on is still there, so the keyboard is too.
      if (box.contains(had)) {
        if (doc.activeElement !== had) focusOn(had);
        return;
      }
      // It has gone. The keyboard goes to the element with its name (the same account's "Remove",
      // the same chip), or else to the nearest thing that does no harm, and never to nowhere.
      const again = (name && named(box, name)) || nearest(box, sel);
      if (again) focusOn(again);
      else focusReport();
    };
  }

  function nearest(box: Element, sel: string): HTMLElement | null {
    for (const s of NEAREST[sel] || []) {
      const el = box.querySelector<HTMLElement>(s);
      if (el) return el;
    }
    return null;
  }

  function layLater(): void {
    const mine = ++laying;
    env.setTimeout(() => {
      if (mine === laying) layPiece();
    }, 0);
  }

  /**
   * Put the next piece of a part in place, and lay it out. What the message itself put in place
   * is laid out first, in a task of its own. Once every part is whole, draw the lines that waited.
   */
  function layPiece(): void {
    if (laidOut)
      for (const [sel, rest] of unlaid) {
        const keep = keyboardIn(sel, $(sel)!);
        const left = more(rest, PIECE);
        if (left.length) unlaid.set(sel, left);
        else unlaid.delete(sel);
        keep();
        break;
      }
    laidOut = true;
    layOut();
    // The rating card may have come in with this piece. Its width is known now the page is laid out.
    const svg = $('#rchart svg');
    if (state.rating && svg && !svg.firstChild) drawRating();
    if (unlaid.size) layLater();
    else whole();
  }

  /**
   * Have the browser lay out what has just been put in place, in this task. Left to the next
   * frame, the layout of every piece put in place before it would come in one task.
   */
  function layOut(): void {
    $('#report')!.getBoundingClientRect();
  }

  /**
   * In a task of its own, have the browser lay out the report as it now is, and draw the chart if
   * it is not drawn yet, or again if its box is no longer the width it was drawn at.
   */
  function fitChart(): void {
    env.setTimeout(() => {
      const box = $('#rchart');
      if (!state.rating || !box || $('#report')!.hidden) return;
      if (!box.querySelector('svg')?.firstChild || box.clientWidth !== chartWidth) drawRating();
    }, 0);
  }

  /** Put in place now every piece still to come. True when there were any. */
  function finishPieces(): boolean {
    if (!unlaid.size) return false;
    for (const [sel, rest] of unlaid) {
      const keep = keyboardIn(sel, $(sel)!);
      more(rest, Infinity);
      keep();
    }
    unlaid.clear();
    laying++;
    laidOut = true;
    whole();
    return true;
  }

  /** The report is whole: draw the line above it that waited, and fit the chart. */
  function whole(): void {
    const held = heldStrip;
    heldStrip = null;
    if (held && look && held.id === look.id) drawStrip(held.strip);
    fitChart();
  }

  /** Put the keyboard on an element, making a heading able to take it first. */
  function focusOn(el: HTMLElement): void {
    if (!el.matches('a[href],button,input,select,textarea,[tabindex]')) el.setAttribute('tabindex', '-1');
    el.focus();
  }

  /** Put the keyboard at the top of the report: its headline, or whose report it is. */
  function focusReport(): void {
    const to = $('#headline') || $('#who h2');
    if (to && !$('#report')!.hidden) focusOn(to);
  }

  function showReport(m: ReportParts & { id: number }): void {
    $('#status')!.hidden = true;
    const report = $('#report')!;
    if (report.hidden) {
      // A report that was hidden is laid out afresh when it is shown, whatever it holds. So it is
      // written afresh, which puts a large one in place a piece at a time.
      for (const sel of PARTS) {
        $(sel)!.textContent = '';
        written.delete(sel);
      }
      unlaid.clear();
    }
    report.hidden = false;
    // The note above a sample counts its games, which grow while it is being built.
    const note = $('#sample-note');
    if (!state.sample) note?.remove();
    else if (!note) $('#who')!.insertAdjacentHTML('beforebegin', sampleBannerHtml(m.games));
    else if (note.outerHTML !== sampleBannerHtml(m.games)) note.outerHTML = sampleBannerHtml(m.games);
    write('#who', m.who);
    // The worker writes the button that opens the form as closed: say whether it is open.
    $('#add-open')?.setAttribute('aria-expanded', String($('#add')?.hidden === false));
    write('#filters', m.filters);
    state.f.tc = m.tc;
    // The body is always the body of the report on the page, an engine check's card with it. A
    // check running in the card stops once the body is written again (runEngine). A body drawn
    // while games arrive has no card to check in, only a note that the check opens once every
    // game is in.
    write('#body', m.body);
    shown = look!.id;
    state.rating = m.rating;
    state.final = m.final;
    // Drawn again at the width it had, which needs no layout: the layout of what was just written
    // is left to a task of its own (layPiece, fitChart). A chart not drawn before is drawn there.
    if (m.rating && chartWidth) drawRating(chartWidth);
    toCareer(look!, m);
    // The first final report ends the lookup. Drawn again for a filter, it is the same lookup.
    if (m.final && !look!.ended) {
      look!.ended = true;
      env.log(`[CI] ${m.games} games in ${((env.now() - look!.asked) / 1000).toFixed(1)}s`);
      if (!state.sample) rememberCareer(state.career);
    }
    if (unlaid.size) laidOut = false;
    else whole();
  }

  // ---------- the career section (src/ui/career/career.ts) ----------
  let careerCode: ReturnType<NonNullable<AppEnv['career']>> | undefined;

  /**
   * Hand the career section the report just drawn, fetching its code the first time. Once loading
   * has ended the section asks the worker that drew the report for its games, which answers as it
   * answers an engine check. A fetch that fails is tried again by the next report.
   */
  function toCareer(from: Look, m: ReportParts): void {
    if (!env.career) return;
    const games = (): Promise<CareerCode.CareerGames> =>
      new Promise((res, rej) => {
        const r = ++req;
        waiting.set(r, { sample: from.sample, res: res as (v: unknown) => void, rej });
        from.send({ type: 'career', id: from.id, req: r });
      });
    (careerCode ??= env.career()).then(
      (c) =>
        c.show(env, {
          id: from.id,
          final: m.final,
          rating: m.rating,
          career: from.career,
          games,
          finish: finishPieces,
        }),
      () => {
        careerCode = undefined;
        const box = $('#career')!;
        box.innerHTML = CAREER_MISSING_HTML;
        box.hidden = false;
      },
    );
  }

  function rememberCareer(career: readonly Account[]): void {
    const dropped = remember(store, career);
    if (dropped.length) sendLoader({ type: 'drop', keys: dropped });
    paintRecent(doc, store);
  }

  /** Draw the report again for the filters now set. */
  function redraw(): void {
    if (!look) return;
    look.send({ type: 'view', id: look.id, f: { ...state.f }, now: env.now() });
  }

  /**
   * Draw the rating chart, at `width`, or at the width its box has now. Reading that width has the
   * browser lay out at once whatever has changed in the page.
   */
  function drawRating(width = 0): void {
    const R = state.rating;
    const box = $('#rchart');
    if (!R || !box) return;
    const svg = box.querySelector('svg')!;
    const tip = $('#rtip')!;
    chartWidth = width || box.clientWidth;
    // While games arrive, the peak is the peak of the months that are in.
    const chart = ratingChart(R, chartWidth, !state.final);
    const { W, H } = chart;
    svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
    svg.setAttribute('height', String(H));
    svg.innerHTML = chart.markup;
    const hit = svg.querySelector('#rhit');
    const rx = svg.querySelector('#rx');
    // A chart of ratings that are not numbers to draw is empty, and has no pointer.
    if (!hit || !rx) return;
    hit.addEventListener('pointermove', (ev) => {
      const rect = svg.getBoundingClientRect();
      const t = chart.tipAt(((ev as PointerEvent).clientX - rect.left) * (W / rect.width));
      rx.setAttribute('x1', String(t.cx));
      rx.setAttribute('x2', String(t.cx));
      rx.setAttribute('opacity', '.35');
      tip.textContent = t.text;
      tip.style.left = Math.min(Math.max((t.cx / W) * rect.width, 120), rect.width - 120) + 'px';
      tip.style.top = (t.y / H) * rect.height + 'px';
      tip.style.opacity = '1';
    });
    hit.addEventListener('pointerleave', () => {
      tip.style.opacity = '0';
      rx.setAttribute('opacity', '0');
    });
  }

  // ---------- engine ----------
  /**
   * The engine's answer to the last position a check asked about. The engine answers whoever
   * asked last, so a check waits for this before it asks anything: a check whose card has gone
   * can still have a position with the engine, and its answer would be taken for the new check's.
   */
  let engineBusy: Promise<unknown> = Promise.resolve();

  /**
   * Check the newest losses of the report showing. The check belongs to that report's lookup and
   * to the card it was started in. It writes its progress and its result into that card, and only
   * while its lookup is the newest, its report is the one on the page, and the card is there. Once
   * any of these is no longer so it stops, at its next step, and a card still on the page says why.
   */
  async function runEngine(): Promise<void> {
    const box = $('#eng');
    // The card went with the last piece of a report put in place just now (finishPieces).
    if (!box) return;
    const drawn = bodyDrawn;
    const want = Number($<HTMLSelectElement>('#eng-n')?.value) || 10;
    // A report is on the page, so a lookup has been started: the newest one is asked.
    const from = look!;
    /** Whether the check is still the report's to make. When it is not, a card still on the page says so. */
    const goOn = (): boolean => {
      // The card is the check's until the body around it is written again, even where the card
      // itself is kept in place (patch.ts) and given the new report's own card.
      const mine = drawn === bodyDrawn && box.isConnected;
      // A report that another lookup is replacing stays on the page until that lookup's first
      // report comes. A check started in it meanwhile would read the games of the other lookup.
      if (look === from && shown === from.id && mine) return true;
      if (mine) box.innerHTML = engineErrorHtml(REPORT_CHANGED);
      return false;
    };
    const say = (t: string, pct?: number): void => {
      box.innerHTML = enginePhaseHtml(t, pct);
    };
    try {
      if (!goOn()) return;
      say(env.engine.loaded ? 'Starting the engine…' : 'Downloading the engine (7 MB, first time only)…', 2);
      await env.engine.load();
      if (!goOn()) return;
      say('Reading the games…', 4);
      const full = await new Promise<EngineGame[]>((res, rej) => {
        const r = ++req;
        waiting.set(r, { sample: from.sample, res: res as (v: unknown) => void, rej });
        from.send({ type: 'moves', id: from.id, req: r, want, f: { ...state.f }, now: env.now() });
      });
      if (!goOn()) return;
      if (!full.length) throw new Error("Couldn't read the moves of these games.");
      const totalPos = full.reduce((a, x) => a + x.uci.length + 1, 0);
      let doneP = 0;
      const out: CheckedGame[] = [];
      for (const x of full) {
        await engineBusy;
        if (!goOn()) return;
        env.engine.newGame();
        const ev: number[] = [];
        for (let i = 0; i <= x.uci.length; i++) {
          const answer = env.engine.evalPos(x.uci.slice(0, i), 12);
          engineBusy = answer.catch(() => undefined);
          ev.push(await answer);
          if (!goOn()) return;
          doneP++;
          if (doneP % 8 === 0)
            say(
              `Analyzing game ${out.length + 1} of ${full.length}: move ${Math.floor(i / 2) + 1}…`,
              5 + (doneP / totalPos) * 95,
            );
        }
        out.push({
          g: x.g,
          san: x.san,
          opp: x.opp,
          fam: x.fam,
          an: blunders(ev, x.g.c, x.clk, base(x.g.tc)),
        });
      }
      box.innerHTML = engineResultHtml(out);
    } catch (e) {
      if (!goOn()) return;
      box.innerHTML = engineErrorHtml((e as Error).message || String(e));
    }
  }

  // ---------- Lichess sign-in ----------
  async function signIn(name: string): Promise<void> {
    const { url, pending } = await authorize(
      env.crypto(),
      env.location.href,
      env.lichess,
      name,
      queryOf(state.career),
    );
    session.set(PKCE_KEY, JSON.stringify(pending));
    if (look && !look.ended) look.send({ type: 'stop', id: look.id });
    env.navigate(url);
  }

  function signedIn(r: number, token: string, message: string): void {
    const sign = signingIn.get(r);
    signingIn.delete(r);
    if (!sign) {
      // The visitor pressed "Cancel", or looked something else up, while it was being finished:
      // nothing will use this token.
      if (token) sendLoader({ type: 'sign-out', token });
      return;
    }
    if (token) keepSignIn({ token, name: sign.name });
    open(sign.career);
    if (message) sayAboutSignIn(message);
  }

  /**
   * Say why the games load without the sign-in the visitor went to Lichess for: to a screen
   * reader at once, and under the line above the report while the lookup just started loads.
   */
  function sayAboutSignIn(text: string): void {
    $('#say')!.textContent = text;
    if (look) signNote = { id: look.id, text };
  }

  /** A Lichess token that a finished download used is given back, and forgotten. */
  function signOut(): void {
    if (signInFor(state.career)) giveBack();
  }

  /** Back from Lichess: exchange the code, then open the report that was showing. */
  function finishSignIn(back: NonNullable<ReturnType<typeof returned>>): boolean {
    const pending = readPending(session.get(PKCE_KEY));
    session.set(PKCE_KEY, null);
    const asked = pending && pending.state === back.state ? askedFor(pending.q) : null;
    if (!pending || !asked || !('career' in asked)) {
      // Started in another tab, or this tab could not keep what it needs, or what it kept is not
      // what it wrote: nothing to finish here.
      setAddress('');
      showStatus(doc, SIGN_IN_LOST);
      return true;
    }
    setAddress(pending.q);
    if ('error' in back) {
      open(asked.career);
      sayAboutSignIn(NOT_SIGNED_IN);
      return true;
    }
    const r = ++req;
    signingIn.set(r, { name: pending.name, career: asked.career });
    paintLoading(doc, lookingUpHtml('your Lichess sign-in'));
    sendLoader({
      type: 'sign-in',
      req: r,
      code: back.code,
      verifier: pending.verifier,
      redirect: pending.redirect,
      client: pending.client,
    });
    return true;
  }

  // ---------- events ----------
  /** Put a report's query in the address, keeping anything else the address says. */
  function setAddress(q: string): void {
    try {
      const url = new URL(env.location.href);
      for (const k of ['sample', 'code', 'state', 'error', 'error_description', ...Object.values(PARAM)])
        url.searchParams.delete(k);
      const rest = url.searchParams.toString();
      url.search = q + (rest ? (q ? '&' : '') + rest : '');
      env.history.replaceState(null, '', url);
    } catch {
      // The address could not be changed. The report still loads.
    }
  }

  /** Open a career, and put it in the address. */
  function open(career: Account[], keep = false): void {
    setAddress(queryOf(career));
    start(career, false, { keep });
  }

  /** The address that opens the report on the page now. */
  function reportLink(): string {
    let link = env.location.href;
    try {
      const url = new URL(env.location.href);
      if (state.sample) {
        url.search = '?sample';
        url.hash = '';
      } else {
        // A link to share opens the report as anyone sees it, without the preview of the pass.
        for (const k of [...Object.values(PARAM), 'pass']) url.searchParams.delete(k);
        const rest = url.searchParams.toString();
        url.search = queryOf(state.career) + (rest ? '&' + rest : '');
      }
      link = url.toString();
    } catch {
      // Keep the address as it is.
    }
    return link;
  }

  /** The form that adds an account to the report showing. Closed, it stops a file it was reading. */
  function showAdd(show: boolean): void {
    if (!show) stopAdding();
    const form = $('#add')!;
    // A form hidden with the keyboard in it would leave the keyboard nowhere: give it back to its button.
    const inside = !show && !!doc.activeElement && form.contains(doc.activeElement);
    form.hidden = !show;
    $('#add-open')?.setAttribute('aria-expanded', String(show));
    if (show) $<HTMLInputElement>('#add-user')!.focus();
    else if (inside) $<HTMLButtonElement>('#add-open')?.focus();
  }

  function addAccount(): void {
    const site = $<HTMLSelectElement>('#add-site')!.value === 'lichess' ? 'lichess' : 'chess.com';
    const name = cleanName(site, $<HTMLInputElement>('#add-user')!.value);
    const out = $('#add-out')!;
    if (!isName(site, name)) {
      out.innerHTML = badUsernameHtml(site);
      return;
    }
    const a: Account = { site, name };
    if (state.career.some((x) => keyOf(x) === keyOf(a))) {
      out.textContent = 'That account is in this report already.';
      return;
    }
    if (state.career.length >= MAX_ACCOUNTS) {
      out.textContent = FULL;
      return;
    }
    out.textContent = '';
    showAdd(false);
    open([...state.career, a], true);
  }

  // The page is the app's from here on. Had anything above failed, the page would still be
  // held, and the lines that hold it would say that it did not finish loading. Nothing above
  // could fail on the old page. What can fail below failed there too, with the form working.
  const held = takePage(doc);
  $('#go')!.addEventListener('submit', (e) => {
    e.preventDefault();
    const site = formSite(doc);
    const u = acceptUsername(doc, $<HTMLInputElement>('#user')!.value, false, site);
    if (u) open([{ site, name: u }]);
  });
  $('#site')?.addEventListener('change', () => {
    $<HTMLInputElement>('#user')!.placeholder =
      `${formSite(doc) === 'lichess' ? 'Lichess' : 'chess.com'} username`;
  });
  $('#add')?.addEventListener('submit', (e) => {
    e.preventDefault();
    addAccount();
  });
  doc.addEventListener('click', (e) => {
    const t = (e.target as Element).closest('button');
    if (!t) return;
    if ((t.id === 'cancel' || t.id === 'strip-cancel') && look && !look.ended) {
      look.send({ type: 'stop', id: look.id });
      if (!look.strip) {
        showStatus(doc, stoppedHtml());
        // A lookup the worker has not heard of is taken back, and no line with "Resume" will come:
        // nothing on the page can use a Lichess sign-in.
        if (!ready) giveBack();
      }
    } else if (t.id === 'cancel' && !look && signingIn.size) {
      // Stopped while the Lichess sign-in is being finished: the report it was for is not opened,
      // and a token that arrives after this is given back to Lichess (see signedIn), as is one the
      // tab held from before.
      signingIn.clear();
      giveBack();
      showStatus(doc, stoppedHtml());
    } else if (t.id === 'strip-resume' && look) start(look.career, look.sample, { keep: true });
    else if (t.id === 'strip-try' && look) start(look.career, look.sample, { keep: true, force: true });
    else if (t.id === 'retry') {
      // A file whose worker failed is read again: the page still has it.
      if (look?.file) readFile(look.file);
      else if (look?.sample) start(SAMPLE_CAREER, true, { force: true });
      else if (look && look.career.length) start(look.career, false, { force: true });
      else if (unfinished) {
        // Back from Lichess, the worker that was to finish the sign-in failed: the report opens without it.
        open(unfinished);
        sayAboutSignIn(SIGN_IN_UNFINISHED);
      } else {
        const site = formSite(doc);
        const u = acceptUsername(doc, $<HTMLInputElement>('#user')!.value, false, site);
        if (u) open([{ site, name: u }]);
      }
    } else if (t.id === 'sign-in') void signIn($('#strip-sign')!.dataset.name || '');
    else if (t.id === 'add-open') showAdd(!!$<HTMLFormElement>('#add')?.hidden);
    else if (t.id === 'add-close') showAdd(false);
    else if (t.dataset.drop) {
      const career = state.career.filter((a) => keyOf(a) !== t.dataset.drop);
      if (career.length) open(career, true);
    } else if (t.dataset.q) {
      const asked = askedFor(t.dataset.q);
      if (asked && 'career' in asked) open(asked.career);
      // An entry that is not a name (anything on this site's origin can write the list) is said to be one.
      else if (asked && 'bad' in asked) showStatus(doc, badUsernameHtml(asked.bad));
    } else if (t.dataset.cls) {
      state.f.cls = t.dataset.cls;
      redraw();
    } else if (t.id === 'eng-go') {
      // The check writes into the report, so the report is put in place whole first: a piece of
      // it still to come would write over the check.
      finishPieces();
      void runEngine();
    } else if (t.id === 'copy') {
      const link = reportLink();
      // A file's games never leave this browser, so a link that names a file opens them only here.
      const file = state.career.some((a) => a.site === 'file');
      const copied = file ? "Link copied. The file's games open only in this browser." : 'Link copied';
      const done = (ok: boolean): void => {
        t.textContent = ok ? copied : link;
        if (ok) $('#say')!.textContent = copied;
        env.setTimeout(
          () => {
            t.textContent = 'Copy link to this report';
          },
          file ? 5000 : 2500,
        );
      };
      try {
        env
          .clipboard()!
          .writeText(link)
          .then(
            () => done(true),
            () => done(false),
          );
      } catch {
        done(false);
      }
    }
  });
  doc.addEventListener('change', (e) => {
    const t = e.target as HTMLInputElement;
    if (t.id === 'f-tc') state.f.tc = t.value;
    else if (t.id === 'f-per') state.f.per = t.value;
    else if (t.id === 'f-rated') state.f.rated = t.checked;
    else if ((t.id === 'pgn' || t.id === 'add-pgn') && t.files?.length) {
      const file = t.files[0];
      t.value = '';
      if (t.id === 'add-pgn') addFile(file);
      else {
        showAdd(false);
        readFile(file);
      }
      return;
    } else return;
    redraw();
  });
  let rw = 0;
  env.onResize(() => {
    const w = doc.body.clientWidth;
    if (w !== rw) {
      rw = w;
      drawRating();
    }
  });
  // Whether the address says the visitor is back from Lichess, read before opening what was asked
  // for below rewrites the address.
  const back = returned(env.location.search);
  // What the visitor asked of the page before this script arrived comes before whatever the
  // address asks for. A report is opened even when drawing the recent list throws on what the
  // browser has stored. When "Cancel" was pressed, nothing is looked up: what the address asks
  // for stays stopped.
  try {
    paintRecent(doc, store);
  } finally {
    if (held && 'q' in held) {
      const asked = askedFor(held.q);
      if (asked && 'career' in asked) open(asked.career);
    }
  }
  if (held) {
    // Back from Lichess, the visitor stopped the sign-in or moved on before this script arrived:
    // it is left unfinished. Its secret is forgotten, and the address no longer says the visitor
    // is back, so that a reload does not finish it after all.
    if (back) {
      session.set(PKCE_KEY, null);
      if (returned(env.location.search)) setAddress('');
    }
    // "Cancel" was pressed: the page says "Stopped", and nothing on it can use a Lichess sign-in.
    if (!look) giveBack();
    return;
  }
  if (back && finishSignIn(back)) return;
  const asked = askedFor(env.location.search);
  // A page that opens on no report has no use for a Lichess sign-in this tab holds.
  if (!asked || 'bad' in asked) giveBack();
  if (!asked) return;
  if ('sample' in asked) start(SAMPLE_CAREER, true);
  else if ('bad' in asked) showStatus(doc, badUsernameHtml(asked.bad));
  // The address is written as the names were read, as the page before step 3 wrote it.
  else open(asked.career);
}

const esc = (s: string): string =>
  s.replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c]!);

/** What the form that adds an account says to a fifth, whether it is a name or a file. */
const FULL = `A report takes up to ${MAX_ACCOUNTS} accounts.`;

/** Why a file could not be read: in the status area for a file of its own, beside the form for one to add. */
const fileErrorHtml = (message: string): string =>
  `<div class="err"><p><b>Couldn't read that file.</b> ${esc(message)}</p></div>`;

export type { Filters };
