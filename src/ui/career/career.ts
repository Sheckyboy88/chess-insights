// The career section in the page.
//
// The section's own worker works out the records and writes the section's markup (protocol.ts,
// src/worker/career.worker.ts). A career of 20,000 games takes it about a tenth of a second, which
// on the page's own thread would hold the page up. This file puts what the worker sends into the
// page, a piece at a time as the report's parts go in (src/ui/patch.ts), draws the picture and the
// streak chart at the size of their boxes, and listens to the pointer, the keyboard and the
// buttons.
//
// The app fetches this file when it draws its first report, so a first visit to the home page does
// not pay for it, and hands it every report it draws (`show`). While games arrive the section says
// that the career comes once every game is in. Once loading has ended it asks the worker that drew
// the report for every game of the career, hands them to the section's worker with the report's
// filters, and draws what comes back. The section's styles come inside this file and are put into
// the page the first time it is shown: one file, and no loader for a second one in the script
// every visit fetches.

import styles from './career.css?inline';
import { PAYMENTS, type Payments, type Polar } from '../../config/payments.ts';
import type { RatingStats } from '../../core/types.ts';
import { N } from '../../core/format.ts';
import { keyOf, type Account } from '../../data/accounts.ts';
import type { FromWorker, Lack } from '../../data/protocol.ts';
import { connect, type Connect, type WorkerLike } from '../../worker/connect.ts';
import { FIRST, PIECE } from '../app.ts';
import { esc } from '../esc.ts';
import { more, patch, type Rest } from '../patch.ts';
import { CAREER_MISSING_HTML } from '../status-html.ts';
import { streakChart } from './charts.ts';
import type { CareerData } from './data.ts';
import { devPayments } from '../../fixtures/mock-polar.ts';
import { keepHtml, palette, pngOf, reportFile, saveFile, type Pictures } from './keep.ts';
import { reportName, soldHtml } from './offer.ts';
import { compose, passMode, PASS_KEY, reportOf, sameReport, type PassMode, type Store } from './pass.ts';
import { draw, hit, layout, step, type Ctx, type Layout } from './picture.ts';
import { readouts } from './readout.ts';
import { inTime, POLAR_WAIT_MS, type Fetch } from './polar.ts';
import { noteOf, type FromCareer, type ToCareer } from './protocol.ts';
import { GONE, makeSale, type Sale, type SaleEnv } from './sale.ts';

/** The answer of the worker that loads games to `career` (src/data/protocol.ts). */
export type CareerGames = Extract<FromWorker, { type: 'career' }>;

/** A report, as the section hears of it. */
export interface ReportNote {
  /** The lookup it is a report of. The first career drawn for a lookup fills its picture in. */
  id: number;
  /** Loading has ended, with every game in or not. The career is worked out only then. */
  final: boolean;
  /** The rating card's time class, and its site when it names one: whose peak the section shows. */
  rating: Pick<RatingStats, 'cls' | 'site'> | null;
  /** The accounts it is a report of. A key opens the report it was bought on (pass.ts). */
  career: readonly Account[];
  /** Ask the worker that drew the report for every game of the career. Rejected when that worker fails. */
  games: () => Promise<CareerGames>;
  /**
   * Put the rest of the report in place now, where the page is still putting it in a piece at a
   * time, as it does after a filter: the copy to keep is made of the report whole. True when there
   * was any, and the page then draws what waited for it (the rating chart) in a task of its own.
   * Left out, the report is taken to be whole.
   */
  finish?: () => boolean;
}

/** What the section needs of the page. */
export interface SectionEnv {
  doc: Document;
  location: Pick<Location, 'search'>;
  setTimeout: (fn: () => void, ms: number) => unknown;
  /** Calls back when the page's width may have changed. */
  onResize: (fn: () => void) => void;
  /** Starts the section's worker. Left out, the page starts the one built from career.worker.ts. Tests give their own. */
  careerWorker?: () => WorkerLike<ToCareer, FromCareer>;
  /** How the pass is sold. Left out, as src/config/payments.ts says, or in development through the stand-in for Polar when the address asks (`pass=polar`). */
  payments?: Payments;
  /** What asks Polar about a key. Left out, the page's own fetch. */
  fetch?: Fetch;
  /** localStorage, where a key is kept: a function, because touching it can throw where storage is blocked. Left out, the page's own. */
  storage?: () => Store | null;
  /** Calls back when another tab changes a value in localStorage, with its key. Left out, the page's storage event. */
  onStorage?: (fn: (key: string | null) => void) => void;
  /** The visitor's clock (ms). Left out, Date.now. */
  now?: () => number;
  /** Hands a file to the browser to save. Left out, as a download (`saveFile` in keep.ts). Tests give their own. */
  save?: (name: string, html: string) => void;
}

/** How the pass is sold for the report showing: what the tests give, or what payments.ts says, or what development makes of it. */
const paymentsFor = (env: SectionEnv): Payments =>
  env.payments ??
  (import.meta.env.DEV
    ? devPayments(PAYMENTS, env.location.search, !!import.meta.env.VITE_API_BASE)
    : PAYMENTS);

// The development server serves a worker as the modules it is written in, and only a module
// worker can import those. The build bundles the worker into one classic script, which every
// browser the site supports can run, and drops the development branch (as src/main.ts does).
const careerWorker = (): WorkerLike<ToCareer, FromCareer> =>
  import.meta.env.DEV
    ? (new Worker(new URL('../../worker/career.worker.ts', import.meta.url), {
        type: 'module',
      }) as WorkerLike<ToCareer, FromCareer>)
    : (new Worker(new URL('../../worker/career.worker.ts', import.meta.url)) as WorkerLike<
        ToCareer,
        FromCareer
      >);

/**
 * The sale, with what it needs of the page. Only a build that sells calls this, so a build that
 * does not leaves it, and everything it calls, out.
 */
function saleFor(
  env: SectionEnv,
  win: Window & typeof globalThis,
  view: Pick<SaleEnv, 'redraw' | 'say' | 'lost'> & {
    changed: () => void;
    /** The report on the page, as a key keeps it. */
    report: () => readonly string[];
  },
): Sale {
  let store: Store | null = null;
  try {
    store = env.storage ? env.storage() : win.localStorage;
  } catch {
    // The browser refuses localStorage: a key unlocks its report until the page goes.
  }
  const sale = makeSale({
    payments: () => paymentsFor(env),
    // The page's own fetch, called as itself, so that a test of the build counts it.
    fetch: inTime(env.fetch ?? ((url, init) => fetch(url, init)), POLAR_WAIT_MS, env.setTimeout),
    store,
    now: env.now ?? Date.now,
    userAgent: win.navigator.userAgent,
    redraw: view.redraw,
    say: view.say,
    name: reportName,
    lost: view.lost,
  });
  // A key kept or forgotten in another tab unlocks or locks the report it opens here too. Another
  // tab's daily check rewrites the keys too, and that changes nothing here, so nothing is drawn again.
  const heard = (key: string | null): void => {
    if (key !== PASS_KEY && key !== null) return;
    const was = sale.unlocked(view.report());
    sale.changed();
    if (sale.polar() && sale.unlocked(view.report()) !== was) view.changed();
  };
  if (env.onStorage) env.onStorage(heard);
  else win.addEventListener('storage', (e) => heard(e.key));
  return sale;
}

/** Hold a button while Polar is asked, or let it go: marked, and left where the keyboard can stay on it. */
function hold(b: Element, busy: boolean): void {
  if (busy) b.setAttribute('aria-disabled', 'true');
  else b.removeAttribute('aria-disabled');
}

/** Whether the keyboard is where a visitor waits for Polar: in the box for a key, or nowhere. */
function waiting(box: HTMLElement): boolean {
  const doc = box.ownerDocument;
  const at = doc.activeElement;
  return !at || at === doc.body || !!box.querySelector('#cr-key')?.contains(at);
}

/** The section of each page, made the first time the page draws a report, with its worker. */
const sections = new WeakMap<Document, Section>();

/** Show a report's career in the page's section, or say that it comes once every game is in. */
export function show(env: SectionEnv, r: ReportNote): void {
  const box = env.doc.getElementById('career');
  if (!box) return;
  let s = sections.get(env.doc);
  if (!s) sections.set(env.doc, (s = new Section(box, env, connect(env.careerWorker ?? careerWorker))));
  s.show(r);
}

/** The reports whose preview has been unlocked in this tab, as `reportOf` keeps them. Never stored. */
const previewed: string[][] = [];

/** What the open part says on the sample report, once reports are sold: its career is open to show what one report unlocks. */
const SAMPLE_LINE = `<p class="cr-kept">The sample's full career is open, to show what one report unlocks.</p>`;

/** The keys that move the picture's cursor. */
const NAV = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

/** The font of the years beside the picture. */
const FONT = '500 12px Inter, system-ui, sans-serif';

/**
 * Pixels between a game's square and its note. The stylesheet's `.cr-tip::before` spans them, so
 * that the pointer can go from the square onto the note without crossing another game.
 */
const TIP_GAP = 10;

/** What the section says while games arrive. As the report's headline does, it waits for every game. */
export const WAITING =
  '<header class="cr-head"><h2 id="cr-h">The whole career</h2><p class="cr-sub">The picture of every game and the records come once every game is in.</p></header>';

/**
 * What the section says once loading has ended with games missing. A record of part of a career can
 * run across a month that is missing, so the section is drawn only from every game.
 */
export function lackHtml(l: Lack): string {
  const said: string[] = [];
  if (l.months && !l.unknown)
    said.push(`${N(l.months)} month${l.months > 1 ? "s haven't" : " hasn't"} loaded`);
  else if (l.unknown || !(l.gone || l.stale)) said.push("some haven't loaded");
  if (l.stale)
    said.push(
      `${N(l.stale)} month${l.stale > 1 ? "s haven't" : " hasn't"} been brought up to date since an earlier visit`,
    );
  if (l.gone) said.push(`chess.com no longer has ${N(l.gone)} month${l.gone > 1 ? 's' : ''} of them`);
  return `<header class="cr-head"><h2 id="cr-h">The whole career</h2><p class="cr-sub">The picture of every game and the records need every game, and ${said.join(', and ')}.</p></header>`;
}

/** Said when the worker that loads games no longer holds the report: it was started again after failing. */
export const LOST = 'Reload the page to try again.';

/** Said under the button when the report a file was asked on is replaced before the file is made. */
export const CHANGED = 'The report changed before the file was made.';

/** What the section says when its career could not be worked out, with the browser's own words. */
const failedHtml = (message: string): string =>
  `<header class="cr-head"><h2 id="cr-h">The whole career</h2></header><div class="err"><p><b>Couldn't draw the career.</b> ${esc(message)}</p></div>`;

class Section {
  private readonly box: HTMLElement;
  private readonly env: SectionEnv;
  private readonly win: Window & typeof globalThis;
  private readonly send: (m: ToCareer) => void;
  /** Bumped by every report, so that what was asked for an older one is dropped when it comes. */
  private gen = 0;
  private seq = 0;
  /**
   * What the section's worker has been asked and not yet answered: its number, the report and the
   * lookup it is for, that report's accounts as a key keeps them, and whether it is the sample.
   */
  private want: { seq: number; gen: number; id: number; report: string[]; sample: boolean } | null = null;
  /** The career on the page, or null, and the lookup it is of. */
  private d: CareerData | null = null;
  private id = -1;
  /** Whether the picture fills in when it is next drawn: the first career drawn for a lookup. */
  private fresh = false;
  /** Whether the picture of the markup on the page has been drawn. The markup is new with every writing. */
  private pictured = false;
  private stepNow: 'offer' | 'key' = 'offer';
  /** The record shown on the picture, or ''. */
  private pressed = '';
  private only: Uint8Array | null = null;
  private L: Layout | null = null;
  private ctx: Ctx | null = null;
  private cursor = -1;
  private pinned = false;
  /** The game the note is about while it shows, or -1. */
  private tipAt = -1;
  /** The width of the picture's box when it was last laid out. */
  private laidOut = -1;
  /** Bumped by every drawing, so that a picture still filling in stops when another is begun. */
  private drawing = 0;
  /** How many games the picture shows while it fills in, from the first. All of them once it has. */
  private upTo = Infinity;
  /** What is still to be put in place, and the task that puts the next piece in, by number: a newer number forgets an older task. */
  private unlaid: Rest = [];
  private laying = 0;
  /** An element to put the keyboard on once it is in the page. */
  private focusNext = '';
  /** Selling the pass, in a build that sells (`VITE_SELLS`), else null. */
  private readonly sale: Sale | null;
  /**
   * What the box for a key says, through every drawing of it (the section's worker writes it
   * empty), and whether its button waits for Polar.
   */
  private words = '';
  private busy = false;
  /** Said while the career was away: the next career comes with the box for a key, which says it. */
  private unseen = false;
  /** The box's live region that holds its words, and the last one that came, which is written a moment later. */
  private wrote: Element | null = null;
  private soon: Element | null = null;
  /** The report Unlock was last pressed in (`gen`): Polar's answer moves the keyboard only while it shows. */
  private unlockGen = -1;
  /** The report on the page, as a key keeps it (`reportOf` in pass.ts), and whether it is the sample. */
  private report: string[] = [];
  private sample = false;
  /** The accounts of a key Polar no longer accepts, said when a report it opened is next drawn. */
  private lostFor: readonly string[] | null = null;
  /** What the line of the download says, through every drawing of it, and whether a file is being made. */
  private keepWords = '';
  private keeping = false;
  /**
   * The lookup a file was asked for before its career was drawn whole: the page then shows two
   * reports at once, or part of one, so the file is made once it is (`next`). -1 for none.
   */
  private fileFor = -1;
  /** The lookup whose career the section holds. */
  private drawnGen = -1;
  /** Puts the rest of the newest report in place (`finish` in ReportNote). */
  private finish: (() => boolean) | undefined;
  /** Takes away the note of a chart that reads out a month or an hour (`readouts`). */
  private readonly unread: () => void;

  constructor(box: HTMLElement, env: SectionEnv, worker: Connect<ToCareer, FromCareer>) {
    this.box = box;
    this.env = env;
    this.win = box.ownerDocument.defaultView!;
    const doc = box.ownerDocument;
    if (!doc.getElementById('career-styles')) {
      const el = doc.createElement('style');
      el.id = 'career-styles';
      el.textContent = styles;
      doc.head.appendChild(el);
    }
    box.addEventListener('click', (e) => this.onClick(e));
    box.addEventListener('keydown', (e) => this.onKey(e));
    box.addEventListener('pointermove', (e) => this.onPointer(e));
    box.addEventListener('pointerleave', () => {
      if (!this.pinned) this.hideTip();
    });
    box.addEventListener('submit', (e) => this.onSubmit(e));
    this.unread = readouts(box, () => this.d?.reads ?? null);
    // A tip that hovering put up goes away with Escape, wherever the focus is (WCAG 1.4.13).
    doc.addEventListener('keydown', (e) => {
      if (e.key === 'Escape' && !this.pinned) this.hideTip();
    });
    // Colours come from the stylesheet, which changes with the visitor's light or dark setting.
    // Safari before 14 has only the older addListener.
    const scheme = this.win.matchMedia?.('(prefers-color-scheme: dark)');
    const repaint = (): void => this.paint();
    if (scheme?.addEventListener) scheme.addEventListener('change', repaint);
    else (scheme as { addListener?: (f: () => void) => void } | undefined)?.addListener?.(repaint);
    void doc.fonts?.ready.then(() => this.paint());
    env.onResize(() => this.resize());
    // Made only in a build that sells: a build that does not holds none of the code (`VITE_SELLS`).
    this.sale = import.meta.env.VITE_SELLS
      ? saleFor(env, this.win, {
          redraw: (step, focus) => {
            this.stepNow = step;
            // With no career on the page, the visitor has moved on: the keyboard stays where it is.
            if (!this.d) return;
            // It stays too once another report has come, or once it has left the box for a key:
            // Polar's answer moves it only from where the visitor waits, on the report Unlock was
            // pressed in.
            if (focus && this.gen === this.unlockGen && waiting(this.box)) this.focusNext = focus;
            this.draw();
          },
          say: (words, busy) => this.say(words, busy),
          // A key Polar no longer accepts locks the report it opened where that report shows, and
          // is said there; with no career on the page, it is said when one it opened comes.
          lost: (accounts) => {
            if (!this.d) {
              this.lostFor = accounts;
              return;
            }
            if (!sameReport(accounts, this.report) || this.sale!.unlocked(this.report)) return;
            // Said first, so that the box for a key comes with it.
            this.say(GONE, false);
            this.stepNow = 'key';
            this.draw();
          },
          changed: () => {
            if (this.d) this.draw();
          },
          report: () => this.report,
        })
      : null;
    // Started now, with the first report, so that its file has arrived by the time loading ends.
    this.send = worker(
      (m) => this.heard(m),
      (why) => this.lost(why),
    );
  }

  show(r: ReportNote): void {
    const gen = ++this.gen;
    this.want = null;
    this.finish = r.finish;
    this.box.hidden = false;
    if (!r.final) {
      this.clear(WAITING);
      return;
    }
    // The worker writes the part the pass unlocks, open and locked, only for a visitor who can see
    // it. Which of them shows is decided when it is drawn.
    const pass = this.mode();
    r.games().then(
      (a) => {
        // A newer report has come, or the lookup has been replaced: the newer one asks for itself.
        if (gen !== this.gen || a.newer) return;
        if (a.lack) return this.clear(lackHtml(a.lack));
        if (!a.games || !a.f || a.now === undefined) return this.clear(failedHtml(LOST));
        const seq = ++this.seq;
        this.want = { seq, gen, id: r.id, report: reportOf(r.career.map(keyOf)), sample: !!a.sample };
        this.send({
          type: 'show',
          seq,
          games: a.games,
          f: a.f,
          now: a.now,
          main: r.rating?.cls ?? null,
          site: r.rating?.site ?? null,
          paid: pass.mode !== 'off',
          preview: pass.preview,
          sold: !!pass.sold,
          sample: !!a.sample,
        });
      },
      (e: unknown) => {
        if (gen === this.gen) this.clear(failedHtml((e as Error)?.message || String(e)));
      },
    );
  }

  /** What the section's worker answers. Only the answer to the newest asking is drawn. */
  private heard(m: FromCareer): void {
    const w = this.want;
    if (m.type === 'ready' || !w || m.seq !== w.seq || w.gen !== this.gen) return;
    this.want = null;
    if (m.type === 'failed') this.clear(failedHtml(m.message));
    else this.render(m.data, w);
  }

  /**
   * The section's worker could not start, or stopped on an error of its own: what it was asked
   * goes unanswered. The next report asks a new one. `why` is empty when its file did not arrive.
   */
  private lost(why: string): void {
    if (!this.want) return;
    this.want = null;
    this.clear(why ? failedHtml(why) : CAREER_MISSING_HTML);
  }

  /** Put `html` in place of the career, which is forgotten. */
  private clear(html: string): void {
    this.d = null;
    this.L = null;
    this.drawing++;
    this.forget();
    this.write(html);
  }

  /** Forget the record shown, the cursor and the note. */
  private forget(): void {
    this.pressed = '';
    this.only = null;
    this.cursor = -1;
    this.pinned = false;
    this.tipAt = -1;
  }

  private render(d: CareerData, w: { id: number; gen: number; report: string[]; sample: boolean }): void {
    this.fresh = w.id !== this.id;
    this.drawnGen = w.gen;
    this.report = w.report;
    this.sample = w.sample;
    if (this.fresh) {
      // A new lookup starts at the offer, unless Polar answered while the career was away: the
      // box for a key then comes back and says what. A key Polar no longer accepts is said on the
      // next report it opened, and on no other.
      const lost = import.meta.env.VITE_SELLS && !!this.lostFor && sameReport(this.lostFor, w.report);
      this.lostFor = null;
      if (lost && !this.sale?.unlocked(w.report)) {
        this.words = GONE;
        this.stepNow = 'key';
      } else if (!(import.meta.env.VITE_SELLS && this.unseen)) this.stepNow = 'offer';
      // What the download said was about the report before.
      if (!this.keeping) this.keepWords = '';
    }
    // A file asked for on a report that has since been replaced is not made of this one, and the
    // line says so.
    if (this.fileFor !== -1 && this.fileFor !== w.gen) this.keepSay(CHANGED, false);
    this.d = d;
    this.id = w.id;
    this.forget();
    this.draw();
  }

  /** Write the section for the career on the page, with the part the pass unlocks as it shows now. */
  private draw(): void {
    // The markup is new, so no game has the cursor or a note, and no chart a note. The record
    // shown stays shown.
    this.cursor = -1;
    this.pinned = false;
    this.tipAt = -1;
    this.pictured = false;
    this.unread();
    const pass = this.mode();
    const p = import.meta.env.VITE_SELLS ? pass.sold : null;
    this.write(
      compose(
        this.d!,
        pass.mode,
        this.stepNow,
        p ? (this.sample ? SAMPLE_LINE : this.sale!.keptLine(this.report)) : '',
        p && pass.mode === 'locked' ? soldHtml(this.stepNow, p, reportName(this.report)) : '',
        keepHtml(this.keepWords, this.keeping),
      ),
    );
    if (p && !this.sample) this.sale!.check(this.report);
  }

  /**
   * Whether the part a payment unlocks shows, locked or open, and how reports are sold when they
   * are. The sample's is open once they are: it shows what one report unlocks, and is never sold.
   */
  private mode(): { mode: PassMode; preview: boolean; sold: Polar | null } {
    const p = import.meta.env.VITE_SELLS && this.sale?.polar();
    if (p)
      return {
        mode: this.sample || this.sale!.unlocked(this.report) ? 'open' : 'locked',
        preview: false,
        sold: p,
      };
    return {
      ...passMode(
        paymentsFor(this.env),
        this.env.location.search,
        previewed.some((r) => sameReport(r, this.report)),
      ),
      sold: null,
    };
  }

  /**
   * Say how a key went in the box for it, now or once the box is in the page, and hold its button
   * while Polar is asked. The button is held with aria-disabled and not disabled, which would take
   * the keyboard off it: pressed again, it says Polar is still being asked.
   */
  private say(words: string, busy: boolean): void {
    this.words = words;
    this.busy = busy;
    const msg = this.$('#cr-key-msg');
    this.unseen = !msg && !!words && !this.d;
    if (msg) msg.textContent = words;
    // Unlock waits for the answer, and so does the way back to the offer: the answer is said in
    // the box, where the buyer waits for it.
    for (const b of this.box.querySelectorAll('#cr-key button')) hold(b, busy);
  }

  private $<T extends Element = HTMLElement>(sel: string): T | null {
    return this.box.querySelector<T>(sel);
  }

  // ---------- putting it in place ----------

  /**
   * Make the section hold `html`, keeping every element that is still there, a piece at a time
   * (src/ui/patch.ts): a career that unlocks every record is over 7,000 elements, which laid out
   * in one task would hold a phone up for longer than a tenth of a second.
   */
  private write(html: string): void {
    const doc = this.box.ownerDocument;
    const had = this.box.contains(doc.activeElement) ? doc.activeElement : null;
    const mine = ++this.laying;
    this.unlaid = patch(this.box, html, PIECE, this.box.firstChild ? PIECE : FIRST);
    this.placed();
    // The element the keyboard was on has gone: it goes to the section's heading, never to nowhere.
    if (had && !had.isConnected && !this.box.contains(doc.activeElement)) {
      const h = this.$('#cr-h');
      h?.setAttribute('tabindex', '-1');
      h?.focus();
    }
    this.next(mine);
  }

  /** Put the next piece in place, and have the browser lay it out in this task. */
  private lay(mine: number): void {
    if (mine !== this.laying) return;
    this.unlaid = more(this.unlaid, PIECE);
    this.box.getBoundingClientRect();
    this.placed();
    this.next(mine);
  }

  /**
   * Ask for the next piece, or, with every piece in place, forget an element the keyboard was to
   * go to that the drawing did not bring: a later drawing that brings it was not asked to.
   */
  private next(mine: number): void {
    if (this.unlaid.length) this.env.setTimeout(() => this.lay(mine), 0);
    else {
      this.focusNext = '';
      // The career a file waited for is drawn whole.
      if (this.fileFor !== -1 && this.whole()) void this.make();
    }
  }

  /** A piece has gone in: draw what came with it, mark the record shown, and put the keyboard where it was asked for. */
  private placed(): void {
    if (!this.d) return;
    if (!this.pictured && this.$('#cr-c')) {
      this.pictured = true;
      this.caption(this.pressed ? this.d.marks[this.pressed].say : '');
      this.mountPicture();
    }
    const streaks = this.$('#cr-streaks-box');
    if (streaks && !streaks.firstChild) this.mountStreaks();
    this.fitNames();
    // The line of the download came with the markup as it was written: what it says may have
    // changed while the pieces went in.
    this.showKeep();
    for (const b of this.box.querySelectorAll<HTMLButtonElement>('button.cr-show'))
      b.setAttribute('aria-pressed', String(b.dataset.show === this.pressed));
    const to = this.focusNext && this.$(this.focusNext);
    if (to) {
      this.focusNext = '';
      to.focus();
    }
    if (import.meta.env.VITE_SELLS) {
      const msg = this.$('#cr-key-msg');
      if (msg) {
        this.unseen = false;
        if (msg === this.wrote) {
          // The same box, drawn again: the worker writes it empty, so its words go back at once.
          if (msg.textContent !== this.words) msg.textContent = this.words;
        } else if (msg !== this.soon) {
          // A box that has just come, with its live region. Written in the task that put it in
          // the page, a screen reader may not say it, so its words are written a moment later.
          this.soon = msg;
          this.env.setTimeout(() => {
            this.wrote = msg;
            if (msg.textContent !== this.words) msg.textContent = this.words;
          }, 100);
        }
      }
      if (this.busy) for (const b of this.box.querySelectorAll('#cr-key button')) hold(b, true);
    }
  }

  private resize(): void {
    this.fitNames();
    if (!this.d || !this.pictured) return;
    // Nothing changed for the section when its box kept its width: a scrollbar elsewhere, say.
    if (this.$('#cr-pic-box')?.clientWidth === this.laidOut) return;
    // Laid out again at the new width. A picture still filling in carries on filling in.
    this.sizePicture();
    this.paint();
    if (this.pinned && this.cursor >= 0) this.showTip(this.cursor);
    else this.hideTip();
    this.mountStreaks();
  }

  /**
   * Show each band's name inside the river where the river is wide enough for its pill to keep
   * inside the band, as the section's worker worked out (`data-w`, in CSS pixels).
   */
  private fitNames(): void {
    const names = this.box.querySelectorAll<HTMLElement>('.cr-in[data-w]');
    if (!names.length) return;
    const w = names[0].parentElement!.clientWidth;
    for (const name of names) {
      const fits = w >= Number(name.dataset.w);
      if (name.hidden === fits) name.hidden = !fits;
    }
  }

  private mountStreaks(): void {
    const at = this.$('#cr-streaks-box');
    if (at && this.d) at.innerHTML = streakChart(this.d.runs, at.clientWidth);
  }

  // ---------- the picture ----------

  /** Lay the picture out at the width of its box, and size the canvas to it. False when there is no room. */
  private sizePicture(): boolean {
    const canvas = this.$<HTMLCanvasElement>('#cr-c');
    const wrap = this.$('#cr-pic-box');
    if (!canvas || !wrap || !this.d) return false;
    this.laidOut = wrap.clientWidth;
    this.L = layout(this.d.months, wrap.clientWidth);
    canvas.hidden = !this.L;
    if (!this.L) return false;
    const ratio = this.win.devicePixelRatio || 1;
    canvas.style.width = `${this.L.W}px`;
    canvas.style.height = `${this.L.H}px`;
    canvas.width = Math.round(this.L.W * ratio);
    canvas.height = Math.round(this.L.H * ratio);
    this.ctx = canvas.getContext('2d');
    this.ctx?.setTransform(ratio, 0, 0, ratio, 0, 0);
    return true;
  }

  private mountPicture(): void {
    // A picture that was still filling in stops here.
    const id = ++this.drawing;
    const fresh = this.fresh;
    this.fresh = false;
    if (!this.sizePicture()) return;
    const canvas = this.$<HTMLCanvasElement>('#cr-c')!;
    const n = this.d!.results.length;
    if (!fresh || !!this.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches) {
      this.upTo = Infinity;
      this.paint();
      return;
    }
    // The picture fills in, oldest game first, in about two thirds of a second. Whatever else
    // draws it meanwhile (the fonts arriving, a record shown) draws as much as has filled in.
    this.upTo = 0;
    const begun = this.win.performance.now();
    const frame = (): void => {
      if (id !== this.drawing) return;
      const done = Math.min(1, (this.win.performance.now() - begun) / 650);
      this.upTo = done < 1 ? Math.ceil(n * (1 - (1 - done) ** 3)) : Infinity;
      this.paint();
      if (done < 1) this.win.requestAnimationFrame(frame);
    };
    canvas.dataset.drawn = '';
    this.win.requestAnimationFrame(frame);
  }

  /** Draw the picture as it stands: the games filled in so far, with the record shown and the cursor. */
  private paint(): void {
    const canvas = this.$<HTMLCanvasElement>('#cr-c');
    if (!this.L || !this.ctx || !canvas || !this.d) return;
    const upTo = this.upTo;
    const css = this.win.getComputedStyle(this.box);
    const v = (name: string, fallback: string): string => css.getPropertyValue(name).trim() || fallback;
    draw(this.ctx, this.L, this.d.results, {
      fill: [v('--cl', '#ec5e1a'), v('--cd', '#858b9c'), v('--cw', '#036639')],
      rule: v('--line', '#e2e0d7'),
      label: v('--mute', '#555b74'),
      bg: v('--bg', '#fff'),
      ring: v('--ink', '#141a3a'),
      font: FONT,
      only: this.only,
      cursor: this.cursor,
      upTo,
    });
    if (upTo >= this.d.results.length) canvas.dataset.drawn = '1';
  }

  private showTip(i: number): void {
    const tip = this.$('#cr-tip');
    const wrap = this.$('#cr-pic-box');
    const L = this.L;
    if (!tip || !wrap || !L || !this.d || i < 0) return;
    const { link, lines } = noteOf(this.d, i);
    // Writing the note again takes away what the focus was on in it.
    const had = this.focusIn(tip);
    tip.innerHTML =
      `<p class="cr-tip-t">${esc(lines[0])}</p>${lines
        .slice(1)
        .map((l) => `<p>${esc(l)}</p>`)
        .join('')}` +
      (this.pinned
        ? `<p class="cr-tip-acts"><button type="button" data-tip="prev" aria-label="Previous game"${i === 0 ? ' disabled' : ''}>&lsaquo;</button>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">Open the game</a>` : ''}<button type="button" data-tip="next" aria-label="Next game"${i === this.d.results.length - 1 ? ' disabled' : ''}>&rsaquo;</button><button type="button" data-tip="close" aria-label="Close">&times;</button></p>`
        : '');
    tip.hidden = false;
    this.tipAt = i;
    tip.classList.toggle('pinned', this.pinned);
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const cx = L.x[i] + L.s / 2;
    const left = Math.min(Math.max(cx, w / 2 + 4), Math.max(w / 2 + 4, wrap.clientWidth - w / 2 - 4));
    const above = L.y[i] - h - TIP_GAP >= 0;
    tip.classList.toggle('below', !above);
    tip.style.left = `${left}px`;
    tip.style.top = `${above ? L.y[i] - h - TIP_GAP : L.y[i] + L.s + TIP_GAP}px`;
    if (had) this.refocus(had);
  }

  private hideTip(): void {
    const tip = this.$('#cr-tip');
    if (tip) tip.hidden = true;
    this.tipAt = -1;
  }

  /** What the focus is on in `el`: a button of the note by its `data-tip`, "open" for its link, or ''. */
  private focusIn(el: Element): string {
    const at = el.ownerDocument.activeElement as HTMLElement | null;
    if (!at || at === el || !el.contains(at)) return '';
    return at.dataset.tip ?? (at.tagName === 'A' ? 'open' : '');
  }

  /** Put the focus back on the note's button or link, or on the picture when it is disabled or gone. */
  private refocus(which: string): void {
    const el =
      which === 'open'
        ? this.$<HTMLElement>('#cr-tip a')
        : this.$<HTMLButtonElement>(`#cr-tip button[data-tip="${which}"]`);
    (el && !(el as HTMLButtonElement).disabled ? el : this.$('#cr-c'))?.focus();
  }

  /** Put the cursor on a game, show it, and say it. */
  private place(i: number): void {
    this.cursor = i;
    this.pinned = true;
    this.paint();
    this.showTip(i);
    const say = this.$('#cr-say');
    if (say && this.d)
      say.textContent = `Game ${(i + 1).toLocaleString('en-US')} of ${this.d.results.length.toLocaleString('en-US')}. ${noteOf(this.d, i).lines.join('. ')}.`;
  }

  private unplace(): void {
    this.cursor = -1;
    this.pinned = false;
    this.hideTip();
    this.paint();
  }

  private onPointer(e: PointerEvent): void {
    if ((e.target as Element).id !== 'cr-c' || e.pointerType !== 'mouse' || this.pinned || !this.L) return;
    const rect = (e.target as Element).getBoundingClientRect();
    const i = hit(this.L, e.clientX - rect.left, e.clientY - rect.top);
    if (i >= 0) this.showTip(i);
    else this.hideTip();
  }

  // ---------- the keyboard ----------

  private onKey(e: KeyboardEvent): void {
    // Escape on the buttons of a game's tip closes it, and the picture has the focus again.
    if (e.key === 'Escape' && (e.target as Element).closest('#cr-tip')) {
      this.unplace();
      this.$('#cr-c')?.focus();
      e.preventDefault();
      return;
    }
    if ((e.target as Element).id !== 'cr-c' || !this.L || !this.d) return;
    if (e.key === 'Escape') {
      if (this.cursor >= 0) {
        this.unplace();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'Enter' && this.cursor >= 0) {
      const { link } = noteOf(this.d, this.cursor);
      if (link) this.win.open(link, '_blank', 'noopener');
      e.preventDefault();
      return;
    }
    if (!NAV.includes(e.key)) return;
    e.preventDefault();
    // The first key puts the cursor on the record being shown, or on the latest game.
    if (this.cursor < 0 && e.key !== 'Home' && e.key !== 'End') {
      const first = this.only ? this.only.indexOf(1) : -1;
      this.place(first >= 0 ? first : this.d.results.length - 1);
    } else this.place(step(this.L, Math.max(0, this.cursor), e.key));
  }

  // ---------- buttons ----------

  private onClick(e: MouseEvent): void {
    const t = e.target as Element;
    if (t.id === 'cr-c' && this.L) {
      const rect = t.getBoundingClientRect();
      const i = hit(this.L, e.clientX - rect.left, e.clientY - rect.top);
      if (i >= 0) this.place(i);
      else this.unplace();
      return;
    }
    if (import.meta.env.VITE_SELLS && this.stepNow === 'offer' && t.closest('a#cr-buy')) {
      // The checkout opens in a new tab as the link's own action, which a link taken out of the
      // page would not take. The box for a key takes the offer's place after it, ready for when
      // the buyer comes back with one.
      this.env.setTimeout(() => this.toKey(), 0);
      return;
    }
    const b = t.closest('button');
    // A note the mouse put up, pressed anywhere: it stays, with its buttons, as a tap would leave it.
    if (!b && !this.pinned && this.tipAt >= 0 && t.closest('#cr-tip')) {
      this.place(this.tipAt);
      return;
    }
    if (!b || !this.d) return;
    if (b.id === 'cr-dl') {
      this.download();
      return;
    }
    if (b.dataset.tip) {
      const which = b.dataset.tip;
      if (which === 'close') {
        this.unplace();
        this.$('#cr-c')?.focus();
        return;
      }
      this.place(Math.min(this.d.results.length - 1, Math.max(0, this.cursor + (which === 'next' ? 1 : -1))));
      // The note was written again, so the focus goes to the same button in it, or to the
      // picture when that button is now disabled at the first or last game. A browser that
      // does not focus a button it clicks (Safari) is brought there too.
      this.refocus(which);
      return;
    }
    if (b.dataset.show !== undefined) {
      // "Show every game" goes away once pressed, so the focus goes to the picture.
      const gone = !!b.closest('#cr-hl');
      this.toggle(b.dataset.show === this.pressed ? '' : b.dataset.show);
      if (gone) this.$('#cr-c')?.focus();
    } else if (import.meta.env.VITE_SELLS && b.id === 'cr-offer') {
      // From the box for a key back to the offer, the one way to the checkout: its plain line
      // comes before the link. Held while Polar is asked about a key, as Unlock is.
      if (this.busy) return;
      this.stepNow = 'offer';
      this.focusNext = '#cr-buy';
      this.draw();
    } else if (b.id === 'cr-buy' || b.id === 'cr-have') this.toKey();
  }

  /** From the offer to the box for a key. */
  private toKey(): void {
    if (!this.d) return;
    this.stepNow = 'key';
    this.focusNext = '#cr-key-in';
    // The box opens empty, unless Polar is still being asked about a key: what came back while
    // the offer showed was about a key pasted on another report, since the way back to the offer
    // is held while Polar is asked.
    if (import.meta.env.VITE_SELLS && !this.busy) this.words = '';
    this.draw();
  }

  /** Show one record on the picture, or every game again with ''. */
  private toggle(key: string): void {
    const d = this.d!;
    const m = key ? d.marks[key] : undefined;
    this.pressed = m ? key : '';
    this.only = null;
    if (m) {
      this.only = new Uint8Array(d.results.length);
      for (const i of m.at) this.only[i] = 1;
    }
    for (const b of this.box.querySelectorAll<HTMLButtonElement>('button.cr-show'))
      b.setAttribute('aria-pressed', String(b.dataset.show === this.pressed));
    this.caption(m ? m.say : '');
    if (this.cursor >= 0 && m) this.cursor = m.at.length ? m.at[0] : -1;
    if (this.pinned && this.cursor >= 0) this.showTip(this.cursor);
    this.paint();
    const say = this.$('#cr-say');
    if (say) say.textContent = m ? m.say : 'Showing every game.';
    // Bring the picture into view when it is off the screen.
    const pic = this.$('#cr-pic-box');
    if (m && pic) {
      const r = pic.getBoundingClientRect();
      if (r.bottom < 0 || r.top > this.win.innerHeight)
        pic.scrollIntoView({
          block: 'center',
          behavior: this.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        });
    }
  }

  /** The line above the picture that says which record it is showing, or nothing. */
  private caption(say: string): void {
    const hl = this.$('#cr-hl');
    if (!hl) return;
    hl.hidden = !say;
    hl.innerHTML = say
      ? `<span>${esc(say)}</span> <button type="button" class="cr-link" data-show="">Show every game</button>`
      : '';
  }

  private onSubmit(e: Event): void {
    if ((e.target as Element).id !== 'cr-key') return;
    e.preventDefault();
    const key = this.$<HTMLInputElement>('#cr-key-in')?.value.trim() ?? '';
    if (!key)
      return this.say(
        import.meta.env.VITE_SELLS && this.sale?.polar()
          ? 'Paste the key Polar gave you first.'
          : 'Paste the key from your receipt first.',
        this.busy,
      );
    if (import.meta.env.VITE_SELLS && this.sale?.polar()) {
      this.unlockGen = this.gen;
      return this.sale.submit(key, this.report);
    }
    // With payments off, only the preview can be unlocked (src/config/payments.ts), and only for
    // the report it is unlocked on, as a key would be.
    if (this.d && passMode(paymentsFor(this.env), this.env.location.search, false).preview) {
      previewed.push(this.report);
      this.focusNext = '#cr-full-h';
      this.draw();
    }
  }

  // ---------- the copy to keep ----------

  /** "Download this report" was pressed: one file at a time. */
  private download(): void {
    if (this.keeping || !this.d) return;
    void this.make();
  }

  /** Whether the section holds the newest report's career, every piece of it in place. */
  private whole(): boolean {
    return !!this.d && this.drawnGen === this.gen && !this.unlaid.length;
  }

  /**
   * Make the file of the report on the page and hand it to the browser, saying how it went. Until
   * the newest report's career is drawn whole, it waits (`fileFor`). A picture the browser could not
   * make is left out, and the line says so: the rest of the report is still worth keeping.
   */
  private async make(): Promise<void> {
    const gen = this.gen;
    if (!this.whole()) {
      this.fileFor = gen;
      return this.keepSay('Making the file once this report is drawn…', true);
    }
    this.fileFor = -1;
    this.keepSay('Making the file…', true);
    try {
      // The report above the section may still be going in a piece at a time, as it does after a
      // filter: the rest goes in now, in one long task on a press of the button, and the file
      // waits a task for what the page draws once it is whole, the rating chart.
      if (this.finish?.()) await new Promise((go) => this.env.setTimeout(() => go(0), 0));
      let pictures: Pictures | null = null;
      let missing = '';
      try {
        pictures = await this.pictures();
      } catch (e) {
        missing = (e as Error)?.message || String(e);
      }
      // Another report has come meanwhile: no file is made of it, and the line says so once that
      // report's career is drawn (render), or now when it is. Its own file is made when asked for.
      if (gen !== this.gen) {
        if (this.drawnGen === this.gen) return this.keepSay(CHANGED, false);
        this.fileFor = gen;
        return;
      }
      // The section was drawn again meanwhile, and is still going in: the file is made once it is.
      if (!this.whole()) {
        this.fileFor = gen;
        return;
      }
      const file = reportFile(this.env.doc, new Date((this.env.now ?? Date.now)()), pictures);
      if (this.env.save) this.env.save(file.name, file.html);
      else saveFile(this.win, file.name, file.html);
      this.keepSay(
        missing
          ? `Handed to your browser to save: ${file.name}, without the picture of every game. ${missing}`
          : `Handed to your browser to save: ${file.name}.`,
        false,
      );
    } catch (e) {
      this.keepSay(`Couldn't make the file. ${(e as Error)?.message || String(e)}`, false);
    }
  }

  /** Say how the download goes, in its line, and hold its button while the file is made. */
  private keepSay(words: string, busy: boolean): void {
    if (!busy) this.fileFor = -1;
    this.keepWords = words;
    this.keeping = busy;
    this.showKeep();
  }

  /** Make the line and the button on the page say what the download is doing. */
  private showKeep(): void {
    const msg = this.$('#cr-keep-msg');
    if (msg && msg.textContent !== this.keepWords) msg.textContent = this.keepWords;
    const b = this.$('#cr-dl');
    if (b) hold(b, this.keeping);
  }

  /**
   * The picture of every game as the file shows it: drawn again, whole, with no record shown and no
   * cursor, at the size it has on the page, once in the colours of a light setting and once in
   * dark. Null when the box was too narrow for a picture.
   */
  private async pictures(): Promise<Pictures | null> {
    const L = this.L;
    const d = this.d;
    if (!L || !d) return null;
    const ratio = Math.min(2, this.win.devicePixelRatio || 1);
    const image = (dark: boolean): Promise<string> => {
      const c = this.env.doc.createElement('canvas');
      c.width = Math.round(L.W * ratio);
      c.height = Math.round(L.H * ratio);
      const ctx = c.getContext('2d');
      if (!ctx) throw new Error('The browser could not draw the picture.');
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      const v = palette(this.env.doc, dark);
      draw(ctx, L, d.results, {
        fill: [v('--cl', '#ec5e1a'), v('--cd', '#858b9c'), v('--cw', '#036639')],
        rule: v('--line', '#e2e0d7'),
        label: v('--mute', '#555b74'),
        bg: v('--bg', '#fff'),
        ring: v('--ink', '#141a3a'),
        font: FONT,
        only: null,
        cursor: -1,
        upTo: Infinity,
      });
      return pngOf(c, this.win);
    };
    const light = await image(false);
    const dark = await image(true);
    // The picture's name, less what it says of the keyboard, which an image has no use for.
    const alt = (this.$('#cr-c')?.getAttribute('aria-label') ?? '').split('. ')[0];
    return { light, dark, alt: alt ? `${alt}.` : 'Every game, one square each.', width: L.W, height: L.H };
  }
}
