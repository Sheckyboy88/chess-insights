// The career section in a page (src/ui/career/career.ts), with its worker's work done here by the
// worker's own code (src/ui/career/work.ts): what it says while games arrive, how it asks for the
// games once loading has ended and puts the answer in place a piece at a time, and what it says
// when something fails; then the picture, filled in and drawn, the keyboard, the pointer and the
// buttons, and the preview of the lock. How the app hands it each report, with the worker that
// loads games on the other side, is in career-app.test.ts.
//
// jsdom lays nothing out and has no canvas. Every box is given a width here, and a canvas a
// context that writes down what is drawn on it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { defaultFilters } from '../../../src/core/filters.ts';
import { career, dateOf, localDay, type Tz } from '../../../src/core/records.ts';
import { filePool, type RatingPool } from '../../../src/core/stats.ts';
import type { Filters, GameRecord } from '../../../src/core/types.ts';
import type { Polar } from '../../../src/config/payments.ts';
import type { Account } from '../../../src/data/accounts.ts';
import { gameRows, type Lack } from '../../../src/data/protocol.ts';
import {
  activationOf,
  devPayments,
  MOCK_KEY,
  MOCK_KEY_2,
  mockPolar,
  STAND_IN,
} from '../../../src/fixtures/mock-polar.ts';
import type * as CareerCode from '../../../src/ui/career/career.ts';
import { keepAll, PASS_KEY, readKept, type Kept, type Store } from '../../../src/ui/career/pass.ts';
import { label, REFUSED, type Fetch } from '../../../src/ui/career/polar.ts';
import { elsewhere, GONE, RECHECK_MS, RETRY_MS } from '../../../src/ui/career/sale.ts';
import { cellBox, cellMid, cellPath, SIZE } from '../../../src/ui/career/clock.ts';
import { layout, monthKey } from '../../../src/ui/career/picture.ts';
import type { FromCareer, ToCareer } from '../../../src/ui/career/protocol.ts';
import { careerWork } from '../../../src/ui/career/work.ts';
import { CAREER_MISSING } from '../../../src/ui/status-html.ts';
import type { WorkerLike } from '../../../src/worker/connect.ts';
import { fillPage } from '../../../tools/page.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { record } from '../../support/records.ts';

/** Where each game was played, as the worker that loads games says of these games: their addresses name their sites. */
const BY_ADDRESS = (g: GameRecord): RatingPool => filePool(g.u);

type CareerModule = typeof CareerCode;

const PAGE = fillPage(
  readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8'),
  '',
);
const SITE = 'https://example.test/chess-insights/';
const UTC: Tz = () => 0;
const GAMES = loadNew(download(standardPlayer(300))).games;
/** The visitor's clock: the filters' periods count back from it. */
const NOW = Date.UTC(2026, 11, 17, 12);
/** Whose report the tests show, unless they say: one chess.com account. */
const ME: readonly Account[] = [{ site: 'chess.com', name: 'synthetic-player-300-games' }];
/** Another player's report. */
const BEN: readonly Account[] = [{ site: 'lichess', name: 'ben' }];

/** The career section's code, fetched afresh: what it remembers lasts as long as a page would. */
async function fresh(): Promise<CareerModule> {
  vi.resetModules();
  return import('../../../src/ui/career/career.ts');
}

afterEach(() => {
  vi.resetModules();
});

interface Drawn {
  /** Squares drawn, in all. */
  squares: number;
  /** Fills made faded, for games a record does not cover. */
  faded: number;
  /** Rings drawn round the cursor. */
  rings: number;
  /** Each transform the canvas was given. */
  transforms: number[][];
}

/** A report as the app hands it to the section, with the games the worker that loads them would send. */
interface Report {
  id: number;
  final: boolean;
  games: readonly GameRecord[];
  f: Partial<Filters>;
  rating: { cls: string; site?: 'chess.com' | 'Lichess' | 'file' } | null;
  /** Whose report it is: its accounts. */
  career: readonly Account[];
  /** The worker that loads games fails before it answers, with these words. */
  fails: string;
  /** What the worker that loads games answers in place of the games, or beside them. */
  answer?: Partial<CareerCode.CareerGames>;
  /** The answer waits for this. */
  until?: Promise<void>;
  /** What the page does when the copy to keep asks for the rest of the report (`finish` in ReportNote). */
  finish?: () => boolean;
}

interface Page {
  window: JSDOM['window'];
  doc: Document;
  box: HTMLElement;
  drawn: Drawn;
  opened: string[];
  /** The width every box has. */
  width: number;
  /** Hand the section a report, by default the 300-game fixture's, final, of lookup 1. */
  show: (over?: Partial<Report>) => void;
  /** Run what is waiting, a task at a time, until nothing is: the workers' answers and the pieces. */
  settle: () => Promise<void>;
  /** Run the next task that is waiting, after the promises before it. False when there is none. */
  step: () => Promise<boolean>;
  /** Put a task at the end of the line, as the page's own setTimeout does. */
  task: (fn: () => void) => void;
  /** Run the timers set for a second or more, which wait for the test: Polar's time to answer. */
  late: () => void;
  /** The page's width may have changed. */
  resize: () => void;
  /** What the section's worker was asked, and how many workers were started. */
  asked: ToCareer[];
  started: () => number;
  /** How the next start of the section's worker goes: its file does not arrive, or it throws. */
  breakWorker: (how: 'missing' | 'throws') => void;
  /** Run the animation frames asked for, with the clock this many milliseconds on. */
  frame: (ms: number) => void;
  key: (key: string) => void;
  /** The mouse (or another pointer) over the picture, at a point on it. */
  hover: (at: { x: number; y: number }, pointerType?: string) => void;
  /** The mouse leaving the section. */
  leave: () => void;
  /** The mouse moving over an element. */
  over: (el: Element) => void;
  click: (el: Element | null, at?: { x: number; y: number }) => void;
  submitKey: () => void;
  text: (selector: string) => string;
  $: <T extends Element = HTMLElement>(selector: string) => T | null;
}

function page(
  m: CareerModule,
  search = '',
  opts: { reducedMotion?: boolean; env?: Partial<CareerCode.SectionEnv> } = {},
): Page {
  const { window } = new JSDOM(PAGE, { url: SITE + search, pretendToBeVisual: true });
  const doc = window.document;
  // The section is drawn into a report that is showing, as in the app.
  doc.getElementById('report')!.hidden = false;
  const drawn: Drawn = { squares: 0, faded: 0, rings: 0, transforms: [] };
  const opened: string[] = [];
  const p = { width: 700 } as Page;
  Object.defineProperty(window.HTMLElement.prototype, 'clientWidth', {
    configurable: true,
    get: () => p.width,
  });
  const ctx = {
    globalAlpha: 1,
    clearRect: () => undefined,
    fillRect: () => undefined,
    fillText: () => undefined,
    beginPath: () => undefined,
    setTransform: (...a: number[]) => drawn.transforms.push(a),
    rect: () => drawn.squares++,
    fill: () => {
      if (ctx.globalAlpha < 1) drawn.faded++;
    },
    strokeRect: () => drawn.rings++,
  };
  window.HTMLCanvasElement.prototype.getContext = (() => ctx) as never;
  // jsdom has no canvas to make a picture of: a canvas gives a PNG of three bytes.
  window.HTMLCanvasElement.prototype.toBlob = function (done: BlobCallback) {
    done(new window.Blob(['png'], { type: 'image/png' }));
  };
  window.open = (url?: string | URL) => {
    opened.push(String(url));
    return null;
  };
  if (opts.reducedMotion)
    window.matchMedia = ((q: string) => ({
      matches: q.includes('reduce'),
      addEventListener: () => undefined,
    })) as never;
  const Pointer = window.PointerEvent as typeof PointerEvent;
  let now = 1000;
  let frames: FrameRequestCallback[] = [];
  window.requestAnimationFrame = (cb: FrameRequestCallback) => frames.push(cb);
  window.performance.now = () => now;

  // The section's timers and its worker's messages, each a task of its own, in order. A timer of a
  // second or more waits until the test runs it (`late`).
  const tasks: (() => void)[] = [];
  const held: (() => void)[] = [];
  const asked: ToCareer[] = [];
  let started = 0;
  let broken: 'missing' | 'throws' | null = null;
  const work = careerWork(UTC);
  const careerWorker = (): WorkerLike<ToCareer, FromCareer> => {
    started++;
    const how = broken;
    broken = null;
    const w: WorkerLike<ToCareer, FromCareer> = {
      onmessage: null,
      onerror: null,
      terminate: () => undefined,
      postMessage: (msg) => {
        asked.push(msg);
        // A worker that throws does so on the first thing it is asked.
        if (how === 'throws')
          tasks.push(() => w.onerror?.({ message: 'Uncaught RangeError: Out of memory' }));
        else tasks.push(() => w.onmessage?.({ data: structuredClone(work(structuredClone(msg))) }));
      },
    };
    tasks.push(() => (how === 'missing' ? w.onerror?.({}) : w.onmessage?.({ data: { type: 'ready' } })));
    return w;
  };
  let resized: () => void = () => undefined;
  const env: CareerCode.SectionEnv = {
    doc,
    location: window.location,
    setTimeout: (fn, ms) => (ms >= 1000 ? held.push(fn) : tasks.push(fn)),
    onResize: (fn) => {
      resized = fn;
    },
    careerWorker,
    ...opts.env,
  };
  const step = async (): Promise<boolean> => {
    // The promises a task leaves behind settle before the next task, as in a browser.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    const t = tasks.shift();
    t?.();
    return !!t;
  };
  return Object.assign(p, {
    window,
    doc,
    box: doc.getElementById('career')!,
    drawn,
    opened,
    show: (over: Partial<Report> = {}) => {
      const r: Report = {
        id: 1,
        final: true,
        games: GAMES,
        f: {},
        rating: null,
        career: ME,
        fails: '',
        ...over,
      };
      m.show(env, {
        id: r.id,
        final: r.final,
        rating: r.rating,
        career: r.career,
        finish: r.finish,
        games: async () => {
          await r.until;
          if (r.fails) throw new Error(r.fails);
          return {
            type: 'career' as const,
            req: 0,
            games: gameRows(r.games, BY_ADDRESS),
            f: { ...defaultFilters(), ...r.f },
            now: NOW,
            ...r.answer,
          };
        },
      });
    },
    settle: async () => {
      while (await step());
      for (let i = 0; i < 5; i++) await Promise.resolve();
      if (tasks.length) await p.settle();
    },
    step,
    task: (fn: () => void) => {
      tasks.push(fn);
    },
    late: () => {
      for (const fn of held.splice(0)) fn();
    },
    resize: () => resized(),
    asked,
    started: () => started,
    breakWorker: (how: 'missing' | 'throws') => {
      broken = how;
    },
    frame: (ms: number) => {
      now += ms;
      const run = frames;
      frames = [];
      for (const cb of run) cb(now);
    },
    key: (key: string) => {
      doc
        .getElementById('cr-c')!
        .dispatchEvent(new window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true }));
    },
    hover: (at: { x: number; y: number }, pointerType = 'mouse') => {
      doc
        .getElementById('cr-c')!
        .dispatchEvent(
          new Pointer('pointermove', { bubbles: true, pointerType, clientX: at.x, clientY: at.y }),
        );
    },
    over: (el: Element) => {
      el.dispatchEvent(new Pointer('pointermove', { bubbles: true, pointerType: 'mouse' }));
    },
    leave: () => {
      doc.getElementById('career')!.dispatchEvent(new Pointer('pointerleave', { pointerType: 'mouse' }));
    },
    click: (el: Element | null, at?: { x: number; y: number }) => {
      if (!el) throw new Error('Nothing to click.');
      el.dispatchEvent(
        new window.MouseEvent('click', {
          bubbles: true,
          cancelable: true,
          clientX: at?.x ?? 0,
          clientY: at?.y ?? 0,
        }),
      );
    },
    submitKey: () => {
      doc
        .getElementById('cr-key')!
        .dispatchEvent(new window.Event('submit', { bubbles: true, cancelable: true }));
    },
    text: (selector: string) => doc.querySelector(selector)?.textContent ?? '',
    $: <T extends Element = HTMLElement>(selector: string) => doc.querySelector<T>(selector),
  });
}

/** A page with the section's code fetched afresh, and a career drawn in it, its picture filled in. */
async function drawnPage(
  search = '',
  over: Partial<Report> = {},
  env?: Partial<CareerCode.SectionEnv>,
): Promise<Page> {
  const p = page(await fresh(), search, { env });
  p.show(over);
  await p.settle();
  p.frame(1000);
  return p;
}

/** Somewhere on the square of game `i` in a layout. */
const on = (L: ReturnType<typeof pictureOf>, i: number) => ({ x: L.x[i] + L.s / 2, y: L.y[i] + L.s / 2 });

/** Escape pressed with the focus on `el`. */
const escape = (p: Page, el: Element) =>
  el.dispatchEvent(new p.window.KeyboardEvent('keydown', { key: 'Escape', bubbles: true, cancelable: true }));

/** The picture's layout, as the view makes it for a box `W` wide. */
const pictureOf = (games: readonly GameRecord[], W: number) =>
  layout(
    Int32Array.from(
      [...games].sort((a, b) => a.t - b.t || (a.u < b.u ? -1 : 1)),
      (g) => {
        const [y, m] = dateOf(localDay(g.t, UTC));
        return monthKey(y, m);
      },
    ),
    W,
  )!;

describe('the section', () => {
  it('says that the career comes once every game is in, while games arrive, and starts its worker', async () => {
    const p = page(await fresh());
    expect(p.box.hidden).toBe(true);
    p.show({ final: false });
    expect(p.box.hidden).toBe(false);
    expect(p.text('#cr-h')).toBe('The whole career');
    expect(p.text('.cr-sub')).toBe('The picture of every game and the records come once every game is in.');
    expect(p.$('#cr-c')).toBeNull();
    // Started with the first report, so that its file has arrived by the time loading ends.
    expect(p.started()).toBe(1);
    await p.settle();
    expect(p.asked).toEqual([]);
    p.show({ final: false });
    await p.settle();
    expect(p.started()).toBe(1);
  });

  it('fills its box once loading has ended, and brings its stylesheet once', async () => {
    const p = page(await fresh());
    p.show({ final: false });
    p.show();
    await p.settle();
    p.show();
    await p.settle();
    expect(p.doc.querySelectorAll('#career-styles')).toHaveLength(1);
    expect(p.text('#cr-h')).toMatch(/^300 games, /);
    expect(p.doc.querySelectorAll('.cr-free .cr-rec')).toHaveLength(3);
  });

  it("hands its worker every game, the report's filters and clock, and whose peak it shows", async () => {
    const p = page(await fresh());
    p.show({ f: { rated: true }, rating: { cls: 'rapid', site: 'Lichess' } });
    await p.settle();
    expect(p.asked).toHaveLength(1);
    expect(p.asked[0]).toEqual({
      type: 'show',
      seq: 1,
      games: gameRows(GAMES, BY_ADDRESS),
      f: { ...defaultFilters(), rated: true },
      now: NOW,
      main: 'rapid',
      site: 'Lichess',
      paid: false,
      preview: false,
      sold: false,
      sample: false,
    });
    p.show({ rating: { cls: 'blitz' } });
    await p.settle();
    expect(p.asked[1]).toMatchObject({ seq: 2, main: 'blitz', site: null });
  });

  it('follows the filters: drawn again with fewer games, it says so', async () => {
    const p = await drawnPage();
    p.show({ f: { rated: true } });
    await p.settle();
    const rated = GAMES.filter((g) => g.ra).length;
    expect(rated).toBeLessThan(300);
    expect(p.text('#cr-h')).toMatch(new RegExp(`^${rated.toLocaleString('en-US')} games, `));
    p.show({ f: { per: '2001' } });
    await p.settle();
    expect(p.text('#cr-h')).toBe('No games in this selection');
    expect(p.$('#cr-c')).toBeNull();
  });

  it('draws only the newest report, and nothing for one replaced while it was being worked out', async () => {
    const p = page(await fresh());
    p.show({ f: { rated: true } });
    p.show();
    await p.settle();
    expect(p.text('#cr-h')).toMatch(/^300 games, /);
    // A report replaced by a new lookup's first: the section waits for that lookup.
    p.show({ id: 1 });
    await p.step();
    p.show({ id: 2, final: false });
    await p.settle();
    expect(p.text('#cr-h')).toBe('The whole career');
    expect(p.$('#cr-c')).toBeNull();
    // The worker that loads games had nothing to send, for a newer lookup has taken this one's place:
    // a newer report comes, and asks for itself.
    const m = await fresh();
    const q = page(m);
    const posted: ToCareer[] = [];
    m.show(
      {
        doc: q.doc,
        location: q.window.location,
        setTimeout: (fn) => setTimeout(fn, 0),
        onResize: () => undefined,
        careerWorker: () => {
          const w: WorkerLike<ToCareer, FromCareer> = {
            onmessage: null,
            onerror: null,
            terminate: () => undefined,
            postMessage: (msg) => posted.push(msg),
          };
          setTimeout(() => w.onmessage?.({ data: { type: 'ready' } }), 0);
          return w;
        },
      },
      {
        id: 1,
        final: true,
        rating: null,
        career: ME,
        games: () => Promise.resolve({ type: 'career', req: 1, games: '', newer: true }),
      },
    );
    await new Promise((r) => setTimeout(r, 10));
    expect(posted).toEqual([]);
    expect(q.$('#cr-c')).toBeNull();
    expect(q.$('.err')).toBeNull();
  });

  it('draws the newest report when an older one’s games come after it', async () => {
    const p = page(await fresh());
    let come!: () => void;
    p.show({ games: GAMES.slice(0, 100), until: new Promise<void>((r) => (come = r)) });
    p.show();
    // The newer report's games are in, and its asking is on its way to the worker, when the older
    // report's games come.
    for (let i = 0; i < 5; i++) await Promise.resolve();
    come();
    await p.settle();
    expect(p.text('#cr-h')).toMatch(/^300 games, /);
    expect(p.asked).toHaveLength(1);
  });

  it('says how many months have not loaded, and draws nothing of part of a career', async () => {
    const p = await drawnPage();
    p.$<HTMLButtonElement>('button[data-show="win"]')!.focus();
    const said = (lack: Partial<Lack>): Promise<string> => {
      p.show({ answer: { games: '', lack: { months: 0, stale: 0, gone: 0, unknown: false, ...lack } } });
      return p.settle().then(() => p.text('#career'));
    };
    const head = 'The whole careerThe picture of every game and the records need every game, and ';
    expect(await said({ months: 2 })).toBe(`${head}2 months haven't loaded.`);
    expect(p.$('#cr-c')).toBeNull();
    // The keyboard was on a record's button, which has gone: it is on the section's heading.
    expect(p.doc.activeElement).toBe(p.$('#cr-h'));
    expect(await said({ months: 1 })).toBe(`${head}1 month hasn't loaded.`);
    expect(await said({ months: 3, unknown: true })).toBe(`${head}some haven't loaded.`);
    expect(await said({ gone: 1 })).toBe(`${head}chess.com no longer has 1 month of them.`);
    expect(await said({ months: 2, gone: 3 })).toBe(
      `${head}2 months haven't loaded, and chess.com no longer has 3 months of them.`,
    );
    // Months this browser kept unfinished on an earlier visit, that haven't come whole since.
    expect(await said({ stale: 1 })).toBe(
      `${head}1 month hasn't been brought up to date since an earlier visit.`,
    );
    expect(await said({ months: 2, stale: 3, gone: 1 })).toBe(
      `${head}2 months haven't loaded, and 3 months haven't been brought up to date since an earlier visit, and chess.com no longer has 1 month of them.`,
    );
    expect(await said({ stale: 2, unknown: true })).toBe(
      `${head}some haven't loaded, and 2 months haven't been brought up to date since an earlier visit.`,
    );
    // Nothing of it was asked of the section's worker. A whole career is drawn again.
    expect(p.asked).toHaveLength(1);
    p.show();
    await p.settle();
    expect(p.text('#cr-h')).toMatch(/^300 games, /);
  });

  it('says so when the worker that loads games no longer holds the report, as after it failed', async () => {
    const p = await drawnPage();
    p.show({ answer: { games: '' } });
    await p.settle();
    expect(p.text('.err')).toBe("Couldn't draw the career. Reload the page to try again.");
    expect(p.text('#cr-h')).toBe('The whole career');
    expect(p.asked).toHaveLength(1);
  });

  it('says that the sample’s ratings are as the generator wrote them', async () => {
    const p = await drawnPage('', { answer: { sample: true } });
    expect(p.asked[0].sample).toBe(true);
    expect(p.text('.cr-about')).toContain('Ratings are as the generator wrote them, after each game.');
    expect(p.text('.cr-about')).not.toContain('chess.com');
  });

  it('says what went wrong, as text, when the worker that loads games fails, or its own worker throws', async () => {
    const p = page(await fresh());
    p.show({ fails: '<b id="x">Broken</b>' });
    await p.settle();
    expect(p.text('.err')).toBe('Couldn\'t draw the career. <b id="x">Broken</b>');
    expect(p.$('#career #x')).toBeNull();
    expect(p.text('#cr-h')).toBe('The whole career');
    // The next report asks again, and draws.
    p.show();
    await p.settle();
    expect(p.text('#cr-h')).toMatch(/^300 games, /);
    // A worker that throws is said in the browser's words, and the next report starts another.
    const q = page(await fresh());
    q.breakWorker('throws');
    q.show();
    await q.settle();
    expect(q.text('.err')).toBe("Couldn't draw the career. Uncaught RangeError: Out of memory");
    q.show();
    await q.settle();
    expect(q.started()).toBe(2);
    expect(q.text('#cr-h')).toMatch(/^300 games, /);
  });

  it('says that part of the page did not download when its worker file does not arrive', async () => {
    const p = page(await fresh());
    p.breakWorker('missing');
    p.show({ final: false });
    // Nothing was asked of it yet, so nothing is said.
    await p.settle();
    expect(p.text('.cr-sub')).toMatch(/once every game is in/);
    p.breakWorker('missing');
    p.show();
    await p.settle();
    expect(p.text('#career .err')).toBe(CAREER_MISSING);
    // Under the section's heading, which names the section.
    expect(p.text('#cr-h')).toBe('The whole career');
    expect(p.started()).toBe(2);
    p.show();
    await p.settle();
    expect(p.text('#cr-h')).toMatch(/^300 games, /);
  });

  it('puts a large section in place a piece at a time, each laid out in a task of its own', async () => {
    const m = await fresh();
    const p = page(m, '?pass=preview');
    p.show();
    await p.settle();
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.submitKey();
    // Elements of the markup, without the streak chart the page draws into its box.
    const count = (): number =>
      p.box.getElementsByTagName('*').length -
      (p.$('#cr-streaks-box')?.getElementsByTagName('*').length ?? 0);
    // The unlocked section is hundreds of elements for 300 games, and more for a longer career:
    // the first piece goes in with the press, and the rest a piece at a time.
    const first = count();
    expect(p.doc.activeElement?.id).toBe('cr-full-h');
    const pieces: number[] = [];
    while (await p.step()) pieces.push(count());
    expect(pieces.length).toBeGreaterThan(3);
    const all = count();
    expect(all).toBeGreaterThan(600);
    for (const [i, n] of pieces.entries()) expect(n - (i ? pieces[i - 1] : first)).toBeLessThanOrEqual(150);
    // Whole, it is the section as its parts write it, with the streak chart drawn into its box.
    expect(p.$('#cr-streaks-box svg')).not.toBeNull();
    expect(p.$('.cr-about')).not.toBeNull();
  });

  it('keeps the keyboard in the section when what it was on goes', async () => {
    const p = await drawnPage();
    p.$<HTMLButtonElement>('button[data-show="win"]')!.focus();
    p.show({ id: 2, final: false });
    expect(p.doc.activeElement).toBe(p.$('#cr-h'));
    expect(p.$('#cr-h')!.getAttribute('tabindex')).toBe('-1');
  });
});

describe('the picture', () => {
  it('is drawn at once, every game, at the width of its box, when a report is drawn again', async () => {
    const p = await drawnPage();
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    const before = p.drawn.squares;
    // The same lookup drawn again, for its filters.
    p.show();
    await p.settle();
    expect(canvas.isConnected).toBe(true);
    expect(canvas.dataset.drawn).toBe('1');
    expect(canvas.style.width).toBe('700px');
    expect(canvas.width).toBe(700);
    expect(p.drawn.squares - before).toBe(300);
  });

  it('fills in, oldest game first, over two thirds of a second, for a new report', async () => {
    const p = page(await fresh());
    p.show();
    await p.settle();
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    expect(canvas.dataset.drawn).toBe('');
    p.frame(100);
    const early = p.drawn.squares;
    expect(early).toBeGreaterThan(0);
    expect(early).toBeLessThan(300);
    p.frame(200);
    expect(canvas.dataset.drawn).toBe('');
    p.frame(400);
    expect(canvas.dataset.drawn).toBe('1');
    // No frame is asked for once it is done.
    const before = p.drawn.squares;
    p.frame(100);
    expect(p.drawn.squares).toBe(before);
    // The next lookup's career fills in again.
    p.show({ id: 2 });
    await p.settle();
    expect(canvas.dataset.drawn).toBe('');
  });

  it('keeps filling in when the fonts arrive, or a record is shown, meanwhile', async () => {
    const p = page(await fresh());
    // The fonts were there already: a browser keeps the promise at once.
    Object.defineProperty(p.doc, 'fonts', { value: { ready: Promise.resolve() } });
    p.show();
    await p.settle();
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    expect(canvas.dataset.drawn).toBe('');
    p.frame(100);
    const early = p.drawn.squares;
    p.click(p.$('button[data-show="win"]'));
    // Drawn again with the record, as far as it had filled in.
    expect(p.drawn.squares - early).toBeLessThan(300);
    expect(canvas.dataset.drawn).toBe('');
    p.frame(600);
    expect(canvas.dataset.drawn).toBe('1');
  });

  it('is drawn at once when the visitor asks for less motion', async () => {
    const p = page(await fresh(), '', { reducedMotion: true });
    p.show();
    await p.settle();
    expect(p.$<HTMLCanvasElement>('#cr-c')!.dataset.drawn).toBe('1');
  });

  it('carries on filling in at a new width, and does nothing when the width is the same', async () => {
    const p = page(await fresh());
    p.show();
    await p.settle();
    p.frame(100);
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    // The same width, as when a scrollbar comes or goes elsewhere on the page: nothing to do.
    const mid = p.drawn.squares;
    p.resize();
    expect(p.drawn.squares).toBe(mid);
    // A new width: laid out again, drawn as far as it had filled in, and still filling in.
    p.width = 390;
    p.resize();
    expect(canvas.style.width).toBe('390px');
    expect(p.drawn.squares - mid).toBe(mid);
    expect(canvas.dataset.drawn).toBe('');
    p.frame(1000);
    expect(canvas.dataset.drawn).toBe('1');
  });

  it('stops filling in when it is drawn again, and is drawn whole at once', async () => {
    const p = page(await fresh());
    p.show();
    await p.settle();
    p.frame(100);
    p.show();
    await p.settle();
    expect(p.$<HTMLCanvasElement>('#cr-c')!.dataset.drawn).toBe('1');
    const after = p.drawn.squares;
    p.frame(1000);
    expect(p.drawn.squares).toBe(after);
  });

  it('is left out in a box too narrow for it, and comes back when the box is wide enough', async () => {
    const p = page(await fresh(), '', { reducedMotion: true });
    p.width = 100;
    p.show();
    await p.settle();
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    expect(canvas.hidden).toBe(true);
    expect(p.drawn.squares).toBe(0);
    p.width = 700;
    p.resize();
    expect(canvas.hidden).toBe(false);
    expect(p.drawn.squares).toBe(300);
    expect(canvas.dataset.drawn).toBe('1');
    p.width = 100;
    p.resize();
    expect(canvas.hidden).toBe(true);
  });

  it('is drawn sharp on a screen with more pixels than CSS pixels', async () => {
    const p = page(await fresh());
    Object.defineProperty(p.window, 'devicePixelRatio', { configurable: true, value: 2 });
    p.show();
    await p.settle();
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    const L = pictureOf(GAMES, 700);
    expect(canvas.style.width).toBe(`${L.W}px`);
    expect(canvas.style.height).toBe(`${L.H}px`);
    expect([canvas.width, canvas.height]).toEqual([L.W * 2, L.H * 2]);
    expect(p.drawn.transforms[p.drawn.transforms.length - 1]).toEqual([2, 0, 0, 2, 0, 0]);
  });

  it('is painted again when the visitor switches between light and dark, in older Safari too', async () => {
    for (const older of [false, true]) {
      const p = page(await fresh());
      const heard: (() => void)[] = [];
      const listen = (f: () => void): number => heard.push(f);
      p.window.matchMedia = ((q: string) => {
        const hook = q.includes('prefers-color-scheme') ? listen : () => undefined;
        return older
          ? { matches: q.includes('reduce'), addListener: hook }
          : { matches: q.includes('reduce'), addEventListener: (_type: string, f: () => void) => hook(f) };
      }) as never;
      p.show();
      await p.settle();
      expect(heard, older ? 'addListener' : 'addEventListener').toHaveLength(1);
      const before = p.drawn.squares;
      heard[0]();
      expect(p.drawn.squares).toBe(before + 300);
    }
  });

  it('moves a cursor from game to game with the keyboard, says each game, and opens it with Enter', async () => {
    const p = await drawnPage();
    const sorted = [...GAMES].sort((a, b) => a.t - b.t || (a.u < b.u ? -1 : 1));
    // The first key puts the cursor on the latest game.
    p.key('ArrowLeft');
    expect(p.text('#cr-say')).toMatch(/^Game 300 of 300\. /);
    expect(p.$('#cr-tip')!.hidden).toBe(false);
    p.key('Home');
    expect(p.text('#cr-say')).toMatch(/^Game 1 of 300\. (Win|Loss|Draw) as (White|Black)/);
    p.key('ArrowRight');
    expect(p.text('#cr-say')).toMatch(/^Game 2 of 300\. /);
    p.key('Enter');
    expect(p.opened).toEqual([sorted[1].u]);
    expect(p.drawn.rings).toBeGreaterThan(0);
    p.key('Escape');
    expect(p.$('#cr-tip')!.hidden).toBe(true);
    // A key the picture does not use does nothing.
    p.key('x');
    expect(p.$('#cr-tip')!.hidden).toBe(true);
  });

  it('pins a game when its square is pressed, with buttons to the games either side', async () => {
    const p = await drawnPage();
    const L = pictureOf(GAMES, 700);
    const i = 10;
    p.click(p.$('#cr-c'), on(L, i));
    expect(p.text('#cr-say')).toMatch(/^Game 11 of 300\. /);
    expect(p.$('#cr-tip')!.classList.contains('pinned')).toBe(true);
    p.click(p.$('[data-tip="next"]'));
    expect(p.text('#cr-say')).toMatch(/^Game 12 of 300\. /);
    p.click(p.$('[data-tip="prev"]'));
    p.click(p.$('[data-tip="prev"]'));
    expect(p.text('#cr-say')).toMatch(/^Game 10 of 300\. /);
    expect(p.$('#cr-tip a')!.getAttribute('href')).toMatch(/^https:\/\/www\.chess\.com\//);
    p.click(p.$('[data-tip="close"]'));
    expect(p.$('#cr-tip')!.hidden).toBe(true);
    expect(p.doc.activeElement?.id).toBe('cr-c');
    // Pressing between squares lets go of the game.
    p.click(p.$('#cr-c'), on(L, i));
    p.click(p.$('#cr-c'), { x: 2, y: 2 });
    expect(p.$('#cr-tip')!.hidden).toBe(true);
  });

  it('keeps the focus in the tip from game to game, and gives it to the picture at the end or on Escape', async () => {
    const p = await drawnPage();
    const L = pictureOf(GAMES, 700);
    p.click(p.$('#cr-c'), on(L, 297));
    // The tip is written again for each game, so the focus goes to the same button in the new one.
    p.click(p.$('[data-tip="next"]'));
    expect(p.text('#cr-say')).toMatch(/^Game 299 of 300\. /);
    expect(p.doc.activeElement).toBe(p.$('[data-tip="next"]'));
    // At the last game "next" is disabled, so the picture has the focus.
    p.click(p.$('[data-tip="next"]'));
    expect(p.$<HTMLButtonElement>('[data-tip="next"]')!.disabled).toBe(true);
    expect(p.doc.activeElement?.id).toBe('cr-c');
    p.click(p.$('[data-tip="prev"]'));
    expect(p.doc.activeElement).toBe(p.$('[data-tip="prev"]'));
    // The first game's "previous" is disabled the same way.
    p.key('Home');
    p.click(p.$('[data-tip="next"]'));
    p.click(p.$('[data-tip="prev"]'));
    expect(p.text('#cr-say')).toMatch(/^Game 1 of 300\. /);
    expect(p.doc.activeElement?.id).toBe('cr-c');
    // Escape on a button of the tip closes it.
    p.click(p.$('[data-tip="next"]'));
    escape(p, p.$('[data-tip="next"]')!);
    expect(p.$('#cr-tip')!.hidden).toBe(true);
    expect(p.doc.activeElement?.id).toBe('cr-c');
  });

  it('shows the game under the mouse, and takes it away with Escape wherever the focus is', async () => {
    const p = await drawnPage();
    const L = pictureOf(GAMES, 700);
    const tip = p.$('#cr-tip')!;
    // A finger or a pen does not hover.
    p.hover(on(L, 5), 'touch');
    expect(tip.hidden).toBe(true);
    p.hover(on(L, 5));
    expect(tip.hidden).toBe(false);
    expect(tip.classList.contains('pinned')).toBe(false);
    expect(tip.querySelector('button')).toBeNull();
    escape(p, p.doc.body);
    expect(tip.hidden).toBe(true);
    // Leaving the section takes it away too, and so does a point between squares.
    p.hover(on(L, 5));
    p.leave();
    expect(tip.hidden).toBe(true);
    p.hover(on(L, 5));
    p.hover({ x: 2, y: 2 });
    expect(tip.hidden).toBe(true);
    // A game that was pressed stays for the mouse, and for Escape elsewhere on the page.
    p.click(p.$('#cr-c'), on(L, 7));
    p.hover(on(L, 5));
    escape(p, p.doc.body);
    expect(tip.hidden).toBe(false);
    expect(p.text('#cr-say')).toMatch(/^Game 8 of 300\. /);
  });

  it('lets the pointer onto the note the mouse put up, and pins its game when the note is pressed', async () => {
    const p = await drawnPage();
    const L = pictureOf(GAMES, 700);
    const tip = p.$('#cr-tip')!;
    // The note is above its square when there is room, below it when not: its class says which,
    // for the strip in the stylesheet that spans the gap to the square.
    for (const i of [0, 200]) {
      p.hover(on(L, i));
      // jsdom lays nothing out, so the note has no height here.
      expect(tip.classList.contains('below'), String(i)).toBe(L.y[i] - 10 < 0);
    }
    // The pointer on the note itself leaves it as it is.
    const shown = tip.textContent;
    p.over(tip.querySelector('p')!);
    expect(tip.hidden).toBe(false);
    expect(tip.textContent).toBe(shown);
    // Pressed, the note stays with its buttons, as a tap on the square would leave it.
    p.click(tip.querySelector('p'));
    expect(tip.classList.contains('pinned')).toBe(true);
    expect(p.text('#cr-say')).toMatch(/^Game 201 of 300\. /);
    expect(tip.querySelector('[data-tip="next"]')).not.toBeNull();
  });

  it('keeps the focus on the same control in the note when the picture is laid out again', async () => {
    const p = await drawnPage();
    const L = pictureOf(GAMES, 700);
    p.click(p.$('#cr-c'), on(L, 10));
    p.$<HTMLButtonElement>('[data-tip="next"]')!.focus();
    p.width = 390;
    p.resize();
    expect(p.doc.activeElement).toBe(p.$('[data-tip="next"]'));
    p.$<HTMLAnchorElement>('#cr-tip a')!.focus();
    p.width = 700;
    p.resize();
    expect(p.doc.activeElement).toBe(p.$('#cr-tip a'));
    expect(p.text('#cr-say')).toMatch(/^Game 11 of 300\. /);
  });

  it('writes a game in its tip as text, and opens only a game on chess.com or Lichess', async () => {
    const t = Date.UTC(2024, 2, 4, 12) / 1000;
    const odd = [
      record({ t, k: '<b id="x">', u: 'javascript:alert(1)' }),
      record({ t: t + 600, u: 'https://www.chess.com/game/live/5' }),
      record({ t: t + 1200, u: 'https://lichess.org/abcdefgh', k: 'classical', tc: '1800+20' }),
      record({ t: t + 1800, u: 'pgn:0123456789abcdef', k: '', tc: '' }),
    ];
    const p = await drawnPage('', { games: odd });
    p.key('Home');
    expect(p.text('#cr-tip')).toContain('<b id="x">');
    expect(p.$('#cr-tip #x')).toBeNull();
    expect(p.$('#cr-tip a')).toBeNull();
    p.key('Enter');
    expect(p.opened).toEqual([]);
    p.key('ArrowRight');
    expect(p.$('#cr-tip a')!.getAttribute('href')).toBe('https://www.chess.com/game/live/5');
    p.key('Enter');
    p.key('ArrowRight');
    expect(p.text('#cr-tip')).toContain('Classical 30|20');
    expect(p.$('#cr-tip a')!.getAttribute('href')).toBe('https://lichess.org/abcdefgh');
    p.key('Enter');
    expect(p.opened).toEqual(['https://www.chess.com/game/live/5', 'https://lichess.org/abcdefgh']);
    // A game from a file has nowhere to open.
    p.key('ArrowRight');
    expect(p.text('#cr-say')).toMatch(/^Game 4 of 4\. /);
    expect(p.$('#cr-tip a')).toBeNull();
  });

  it('shows a record on the picture, fading every other game, and shows every game again', async () => {
    const p = await drawnPage();
    const button = p.$<HTMLButtonElement>('button[data-show="win"]')!;
    p.click(button);
    expect(button.getAttribute('aria-pressed')).toBe('true');
    // Its words stay as they were: being pressed is said by aria-pressed.
    expect(button.textContent).toBe('Show on the picture: Longest winning streak');
    expect(p.$('#cr-hl')!.hidden).toBe(false);
    expect(p.text('#cr-hl span')).toMatch(/^Showing longest winning streak: \d+ games\.$/);
    expect(p.text('#cr-say')).toBe(p.text('#cr-hl span'));
    expect(p.drawn.faded).toBeGreaterThan(0);
    // The keyboard then starts from the record's first game.
    p.key('ArrowRight');
    expect(p.text('#cr-say')).toMatch(/^Game \d+ of 300\. Win /);
    p.click(p.$('#cr-hl button'));
    expect(button.getAttribute('aria-pressed')).toBe('false');
    expect(p.$('#cr-hl')!.hidden).toBe(true);
    expect(p.text('#cr-say')).toBe('Showing every game.');
    // "Show every game" has gone, so the picture has the focus.
    expect(p.doc.activeElement?.id).toBe('cr-c');
  });

  it('keeps the record shown, its button pressed, when the section is written again for the key', async () => {
    const p = await drawnPage('?pass=preview');
    p.click(p.$('button[data-show="loss"]'));
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.submitKey();
    await p.settle();
    expect(p.$('button[data-show="loss"]')!.getAttribute('aria-pressed')).toBe('true');
    expect(p.text('#cr-hl span')).toMatch(/^Showing longest losing streak: /);
    expect(
      [...p.doc.querySelectorAll('button.cr-show[aria-pressed="true"]')].map((b) =>
        b.getAttribute('data-show'),
      ),
    ).toEqual(['loss']);
  });

  it('marks for a best or worst day only the rated games whose rating before is known', async () => {
    const t = Date.UTC(2024, 2, 4, 10) / 1000;
    // The first rapid game of all has no rating before it; the unrated one is not counted.
    const games = [
      record({ k: 'rapid', me: 1500, t }),
      record({ k: 'rapid', me: 1520, t: t + 3600 }),
      record({ k: 'rapid', me: 1530, t: t + 7200 }),
      record({ k: 'rapid', me: 1525, ra: false, t: t + 10800 }),
      record({ k: 'rapid', me: 1490, t: t + 86400 }),
    ];
    const p = await drawnPage('?sample&pass=preview', { games });
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.submitKey();
    await p.settle();
    p.click(p.$('button[data-show="best"]'));
    expect(p.text('#cr-hl span')).toBe('Showing best day: 2 games.');
    p.click(p.$('button[data-show="worst"]'));
    expect(p.text('#cr-hl span')).toBe('Showing worst day: 1 game.');
  });

  it('marks every game a record covers, and no other', async () => {
    const p = await drawnPage('?sample&pass=preview');
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.submitKey();
    await p.settle();
    const c = career(GAMES, GAMES, UTC, null);
    const r = c.records;
    let inDays = 0;
    for (let d = r.daysInARow!.from; d <= r.daysInARow!.to; d++) inDays += c.days.get(d)?.n ?? 0;
    const expected: Record<string, number> = {
      win: r.win!.n,
      loss: r.loss!.n,
      peak: 1,
      unbeaten: r.unbeaten!.n,
      days: inDays,
      upset: 1,
      mate: 1,
      longest: 1,
      busiest: r.busiest!.a.n,
      sitting: r.sitting!.at.length,
      best: r.bestDay!.at.length,
      worst: r.worstDay!.at.length,
      climb: c.games.slice(r.climb!.i0, r.climb!.i1 + 1).filter((g) => g.k === r.climb!.k).length,
      gap: 2,
    };
    const keys = [...p.doc.querySelectorAll<HTMLButtonElement>('button.cr-show')].map((b) => b.dataset.show!);
    expect(keys.sort()).toEqual(
      Object.keys(expected)
        .filter((k) => k !== 'gap' || r.gap)
        .sort(),
    );
    for (const k of keys) {
      p.click(p.$(`button[data-show="${k}"]`));
      const n = expected[k];
      expect(p.text('#cr-hl span'), k).toMatch(new RegExp(`: ${n} games?\\.$`));
      // Faded: every game but those, which the picture draws at full strength.
      p.click(p.$(`button[data-show="${k}"]`));
      expect(p.$('#cr-hl')!.hidden, k).toBe(true);
    }
  });

  it('marks a climb on one site only, in a career on two', async () => {
    const t = Date.UTC(2024, 2, 4, 10) / 1000;
    const at = (u: string, me: number, i: number): GameRecord =>
      record({ k: 'blitz', me, t: t + i * 600, u });
    const games = [
      at('https://www.chess.com/game/live/1', 1000, 0),
      at('https://lichess.org/aaaaaaaa', 1800, 1),
      at('https://www.chess.com/game/live/2', 1100, 2),
      at('https://lichess.org/bbbbbbbb', 1700, 3),
      at('https://www.chess.com/game/live/3', 1200, 4),
    ];
    const p = await drawnPage('?pass=preview', { games, rating: { cls: 'blitz', site: 'chess.com' } });
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.submitKey();
    await p.settle();
    expect(p.text('[data-rec="climb"] .cr-v')).toBe('+200 blitz rating on chess.com');
    expect(p.text('[data-rec="peak"] .cr-v')).toBe('1,200 blitz rating on chess.com');
    p.click(p.$('button[data-show="climb"]'));
    // From the low to the high on chess.com: its three games, and not the two on Lichess between them.
    expect(p.text('#cr-hl span')).toBe('Showing biggest climb: 3 games.');
    expect(p.text('.cr-about')).toMatch(
      /each site recorded them after each game, and a site's are compared only with its own\.$/,
    );
  });
});

/** A chart's box and its note given sizes on the screen, the box at the page's top left: jsdom lays nothing out. */
function sized(el: HTMLElement | null, w: number, h: number): HTMLElement {
  if (!el) throw new Error('No such chart.');
  el.getBoundingClientRect = () => ({
    left: 0,
    top: 0,
    right: w,
    bottom: h,
    width: w,
    height: h,
    x: 0,
    y: 0,
    toJSON: () => ({}),
  });
  Object.defineProperty(el, 'clientWidth', { configurable: true, value: w });
  Object.defineProperty(el, 'clientHeight', { configurable: true, value: h });
  const note = el.querySelector<HTMLElement>('.cr-rtip')!;
  Object.defineProperty(note, 'offsetWidth', { configurable: true, value: 150 });
  Object.defineProperty(note, 'offsetHeight', { configurable: true, value: 60 });
  return el;
}

/** A pointer event on `el`, at a point on the screen, going to `to` when it is a pointerout. */
const pointer = (
  p: Page,
  el: Element,
  type: string,
  pointerType: string,
  at = { x: 0, y: 0 },
  to: Element | null = null,
  button = 0,
) =>
  el.dispatchEvent(
    new (p.window.PointerEvent as typeof PointerEvent)(type, {
      bubbles: true,
      pointerType,
      clientX: at.x,
      clientY: at.y,
      relatedTarget: to,
      button,
    }),
  );

/** A pointer pressed on `el` and lifted again where it is: a click or a tap. */
const tap = (p: Page, el: Element, pointerType: string, at = { x: 0, y: 0 }) => {
  pointer(p, el, 'pointerdown', pointerType, at);
  pointer(p, el, 'pointerup', pointerType, at);
};

/** A key pressed with the focus on `el`, with Alt, Control or Command if asked: true when the page took it. */
const press = (p: Page, el: Element, key: string, mod: Partial<KeyboardEventInit> = {}): boolean =>
  !el.dispatchEvent(new p.window.KeyboardEvent('keydown', { key, bubbles: true, cancelable: true, ...mod }));

/** What a chart's note says, a line at a time, or nothing while it is hidden. */
const noteOf = (el: Element): string[] => {
  const tip = el.querySelector<HTMLElement>('.cr-rtip')!;
  return tip.hidden ? [] : [...tip.querySelectorAll('p')].map((q) => q.textContent ?? '');
};

/** The fixture's months, as year times 12 plus the month from 0, and its games in each, in the visitor's time zone. */
const MONTHS = (() => {
  const keys = GAMES.map((g) => {
    const [y, m] = dateOf(localDay(g.t, UTC));
    return y * 12 + m;
  });
  const m0 = Math.min(...keys);
  const per = new Array<number>(Math.max(...keys) - m0 + 1).fill(0);
  for (const k of keys) per[k - m0]++;
  /** "Dec 2026", written here as a visitor reads it, not by the code under test. */
  const name = (i: number) =>
    new Date(Date.UTC(Math.floor((m0 + i) / 12), (m0 + i) % 12)).toLocaleString('en-US', {
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  return { n: per.length, per, name };
})();

describe('the charts that read out a month or an hour', () => {
  it('shows the month under the mouse on the river, beside a line, and takes it away as the mouse leaves', async () => {
    const p = await drawnPage();
    const river = sized(p.$('.cr-river-box'), 700, 220);
    const { n, per, name } = MONTHS;
    expect(Number(river.dataset.n)).toBe(n);
    const tip = river.querySelector<HTMLElement>('.cr-rtip')!;
    const guide = river.querySelector<HTMLElement>('.cr-guide')!;
    expect(tip.hidden).toBe(true);
    // Over the first month the note says its games, to the right of the line.
    pointer(p, river.querySelector('svg')!, 'pointermove', 'mouse', { x: 1, y: 100 });
    expect(noteOf(river)[0]).toBe(`${name(0)}: ${per[0]} game${per[0] === 1 ? '' : 's'}`);
    const first = ((0.5 / n) * 700).toFixed(1);
    expect(guide.hidden).toBe(false);
    expect(guide.style.left).toBe(`${first}px`);
    expect(parseFloat(tip.style.left)).toBeGreaterThan(Number(first));
    // Over the last month the note goes to the left of the line, where there is room for it.
    pointer(p, river, 'pointermove', 'mouse', { x: 699, y: 100 });
    const last = n - 1;
    expect(noteOf(river)[0]).toBe(`${name(last)}: ${per[last]} game${per[last] === 1 ? '' : 's'}`);
    const x = ((last + 0.5) / n) * 700;
    expect(guide.style.left).toBe(`${x.toFixed(1)}px`);
    expect(parseFloat(tip.style.left) + 150).toBeLessThan(x);
    // A line for each class played that month, adding up to the month's games.
    const classes = noteOf(river).slice(1);
    expect(classes.length).toBeGreaterThan(0);
    expect(classes.reduce((a, l) => a + Number(l.split(': ')[1].replace(/,/g, '')), 0)).toBe(per[last]);
    // The mouse is not said to a screen reader: the chart's label and table are there for it.
    expect(p.text('[data-say="river"]')).toBe('');
    // Onto the note, it stays as it is, wherever the pointer is on it.
    pointer(p, river.querySelector('svg')!, 'pointerout', 'mouse', { x: 699, y: 100 }, tip);
    pointer(p, tip, 'pointermove', 'mouse', { x: 1, y: 100 });
    expect(noteOf(river)[0]).toMatch(new RegExp(`^${name(last)}: `));
    // Out of the chart, it goes, and its line with it.
    pointer(p, tip, 'pointerout', 'mouse', { x: 699, y: 300 }, p.$('#cr-h'));
    expect(tip.hidden).toBe(true);
    expect(guide.hidden).toBe(true);
    // Escape takes away a note the mouse put up, wherever the focus is (WCAG 1.4.13).
    pointer(p, river, 'pointermove', 'mouse', { x: 350, y: 100 });
    expect(tip.hidden).toBe(false);
    expect(press(p, p.doc.body, 'Escape')).toBe(false);
    expect(tip.hidden).toBe(true);
  });

  it('goes from month to month with the keyboard, says each, and lets go on Escape or as the focus leaves', async () => {
    const p = await drawnPage();
    const river = sized(p.$('.cr-river-box'), 700, 220);
    const { n, name } = MONTHS;
    const tip = river.querySelector<HTMLElement>('.cr-rtip')!;
    const say = p.$('[data-say="river"]')!;
    const at = () => noteOf(river)[0]?.split(':')[0];
    expect(river.tabIndex).toBe(0);
    river.focus();
    // A key the chart does not use is left to the page: up and down scroll it.
    expect(press(p, river, 'ArrowUp')).toBe(false);
    expect(tip.hidden).toBe(true);
    // The first arrow goes to the latest month, and each month is said.
    expect(press(p, river, 'ArrowLeft')).toBe(true);
    expect(at()).toBe(name(n - 1));
    expect(say.textContent).toBe(`${noteOf(river).join('. ')}.`);
    press(p, river, 'ArrowLeft');
    expect(at()).toBe(name(n - 2));
    expect(say.textContent).toMatch(new RegExp(`^${name(n - 2)}: `));
    press(p, river, 'Home');
    expect(at()).toBe(name(0));
    press(p, river, 'ArrowLeft');
    expect(at()).toBe(name(0));
    press(p, river, 'PageDown');
    expect(at()).toBe(name(Math.min(12, n - 1)));
    press(p, river, 'End');
    expect(at()).toBe(name(n - 1));
    // The same words said again, past the last month, change by a space that no screen reader
    // reads, so that they are read again: every press changes the text.
    const words = `${noteOf(river).join('. ')}.`;
    for (let k = 0; k < 2; k++) {
      const before = say.textContent;
      press(p, river, 'ArrowRight');
      expect(at()).toBe(name(n - 1));
      expect(say.textContent).not.toBe(before);
      expect([words, `${words}\u00a0`]).toContain(say.textContent);
    }
    // Escape takes the note away, and is left to the page once there is none.
    expect(press(p, river, 'Escape')).toBe(true);
    expect(tip.hidden).toBe(true);
    expect(river.querySelector<HTMLElement>('.cr-guide')!.hidden).toBe(true);
    expect(press(p, river, 'Escape')).toBe(false);
    // Home or End as the first key goes where it says.
    press(p, river, 'Home');
    expect(at()).toBe(name(0));
    // The focus moving onto the note keeps it, and leaving the chart takes it away.
    river.dispatchEvent(new p.window.FocusEvent('focusout', { bubbles: true, relatedTarget: tip }));
    expect(tip.hidden).toBe(false);
    river.dispatchEvent(new p.window.FocusEvent('focusout', { bubbles: true, relatedTarget: p.$('#cr-h') }));
    expect(tip.hidden).toBe(true);
  });

  it('holds the note for a tap, moves it with a finger drawn across, and lets go at a tap elsewhere', async () => {
    const p = await drawnPage();
    const river = sized(p.$('.cr-river-box'), 700, 220);
    const { n, name } = MONTHS;
    const tip = river.querySelector<HTMLElement>('.cr-rtip')!;
    const at = () => noteOf(river)[0]?.split(':')[0];
    // A pointer that is not pressed, a pen held over the screen, shows nothing.
    pointer(p, river, 'pointermove', 'pen', { x: 5, y: 100 });
    expect(tip.hidden).toBe(true);
    pointer(p, river, 'pointerdown', 'touch', { x: 5, y: 100 });
    expect(at()).toBe(name(0));
    pointer(p, river, 'pointermove', 'touch', { x: 699, y: 100 });
    expect(at()).toBe(name(n - 1));
    // The finger lifted, the note stays where it was lifted, and a tap on the note leaves it as it is.
    pointer(p, river, 'pointerup', 'touch', { x: 699, y: 100 });
    pointer(p, river, 'pointerout', 'touch', { x: 699, y: 100 }, null);
    expect(at()).toBe(name(n - 1));
    tap(p, tip, 'touch', { x: 5, y: 100 });
    pointer(p, tip, 'pointerout', 'touch', { x: 5, y: 100 }, null);
    expect(at()).toBe(name(n - 1));
    // A finger that scrolls the page holds nothing: the browser takes the touch, and the note goes
    // at once, before the pointer is said to leave.
    pointer(p, river, 'pointerdown', 'touch', { x: 5, y: 100 });
    expect(at()).toBe(name(0));
    pointer(p, river, 'pointercancel', 'touch', { x: 5, y: 100 });
    expect(tip.hidden).toBe(true);
    pointer(p, river, 'pointerout', 'touch', { x: 5, y: 100 }, null);
    expect(tip.hidden).toBe(true);
    // Nor is the next finger drawn across taken for the one before.
    pointer(p, river, 'pointermove', 'touch', { x: 699, y: 100 });
    pointer(p, river, 'pointerup', 'touch', { x: 699, y: 100 });
    expect(tip.hidden).toBe(true);
    // A pen is a pointer like a finger.
    tap(p, river, 'pen', { x: 5, y: 100 });
    pointer(p, river, 'pointerout', 'pen', { x: 5, y: 100 }, null);
    expect(at()).toBe(name(0));
    // A tap elsewhere on the page takes it away.
    pointer(p, p.$('#cr-h')!, 'pointerdown', 'touch');
    expect(tip.hidden).toBe(true);
  });

  it('holds the note for a click, so that the mouse can go onto it across other months', async () => {
    const p = await drawnPage();
    const river = sized(p.$('.cr-river-box'), 700, 220);
    const lines = sized(p.$('[data-read="rating-0"]'), 700, 240);
    const { n, name } = MONTHS;
    const tip = river.querySelector<HTMLElement>('.cr-rtip')!;
    const at = () => noteOf(river)[0]?.split(':')[0];
    pointer(p, river, 'pointermove', 'mouse', { x: 699, y: 100 });
    // Any button but the first leaves it to follow the mouse.
    pointer(p, river, 'pointerdown', 'mouse', { x: 699, y: 100 }, null, 2);
    pointer(p, river, 'pointerup', 'mouse', { x: 699, y: 100 }, null, 2);
    pointer(p, river, 'pointermove', 'mouse', { x: 1, y: 100 });
    expect(at()).toBe(name(0));
    tap(p, river, 'mouse', { x: 699, y: 100 });
    expect(at()).toBe(name(n - 1));
    // Held, it stays as the mouse crosses other months, and as it leaves the chart.
    pointer(p, river, 'pointermove', 'mouse', { x: 350, y: 30 });
    expect(at()).toBe(name(n - 1));
    pointer(p, river, 'pointerout', 'mouse', { x: 350, y: 300 }, p.$('#cr-h'));
    expect(at()).toBe(name(n - 1));
    // A click on another month holds that one.
    tap(p, river, 'mouse', { x: 1, y: 100 });
    expect(at()).toBe(name(0));
    // Pressed and drawn across, the note goes with the mouse, and is held where the button is let go.
    pointer(p, river, 'pointerdown', 'mouse', { x: 1, y: 100 });
    pointer(p, river, 'pointermove', 'mouse', { x: 699, y: 100 });
    expect(at()).toBe(name(n - 1));
    pointer(p, river, 'pointerup', 'mouse', { x: 699, y: 100 });
    pointer(p, river, 'pointermove', 'mouse', { x: 350, y: 30 });
    expect(at()).toBe(name(n - 1));
    // Pressed and drawn off the chart, its note goes as it leaves, and nothing is held.
    pointer(p, river, 'pointerdown', 'mouse', { x: 1, y: 100 });
    pointer(p, river, 'pointerout', 'mouse', { x: 1, y: 300 }, p.$('#cr-h'));
    expect(tip.hidden).toBe(true);
    pointer(p, p.$('#cr-h')!, 'pointerup', 'mouse', { x: 1, y: 300 });
    pointer(p, river, 'pointermove', 'mouse', { x: 699, y: 100 });
    pointer(p, river, 'pointerout', 'mouse', { x: 699, y: 300 }, p.$('#cr-h'));
    expect(tip.hidden).toBe(true);
    // Over another chart, the mouse shows that chart's note in its place.
    tap(p, river, 'mouse', { x: 1, y: 100 });
    pointer(p, lines, 'pointermove', 'mouse', { x: 699, y: 100 });
    expect(tip.hidden).toBe(true);
    expect(noteOf(lines)[0]).toBe(`End of ${name(n - 1)}`);
    // A click elsewhere on the page lets go of a held note.
    tap(p, lines, 'mouse', { x: 699, y: 100 });
    pointer(p, p.$('#cr-h')!, 'pointerdown', 'mouse');
    expect(noteOf(lines)).toEqual([]);
  });

  it('comes back to where the keyboard was on a chart, and leaves a key with Alt, Control or Command alone', async () => {
    const p = await drawnPage();
    const river = sized(p.$('.cr-river-box'), 700, 220);
    const lines = sized(p.$('[data-read="rating-0"]'), 700, 240);
    const { n, name } = MONTHS;
    const at = () => noteOf(river)[0]?.split(':')[0];
    river.focus();
    press(p, river, 'ArrowLeft');
    press(p, river, 'ArrowLeft');
    expect(at()).toBe(name(n - 2));
    for (const mod of [{ altKey: true }, { ctrlKey: true }, { metaKey: true }])
      for (const key of ['ArrowLeft', 'Home', 'PageUp']) expect(press(p, river, key, mod)).toBe(false);
    expect(at()).toBe(name(n - 2));
    // The focus leaves, and the note with it. Back on the chart, the first key shows the month the
    // keyboard was on, and the next goes on from there.
    river.dispatchEvent(new p.window.FocusEvent('focusout', { bubbles: true, relatedTarget: lines }));
    expect(noteOf(river)).toEqual([]);
    lines.focus();
    press(p, lines, 'Home');
    expect(noteOf(lines)[0]).toBe(`End of ${name(0)}`);
    river.focus();
    press(p, river, 'ArrowRight');
    expect(at()).toBe(name(n - 2));
    press(p, river, 'ArrowRight');
    expect(at()).toBe(name(n - 1));
    // So does Escape.
    press(p, river, 'PageUp');
    press(p, river, 'Escape');
    expect(noteOf(river)).toEqual([]);
    press(p, river, 'ArrowLeft');
    expect(at()).toBe(name(Math.max(0, n - 13)));
  });

  it('reads out each class’s rating at the end of a month, one chart’s note at a time', async () => {
    const p = await drawnPage();
    const river = sized(p.$('.cr-river-box'), 700, 220);
    const lines = sized(p.$('[data-read="rating-0"]'), 700, 240);
    const { n, name } = MONTHS;
    river.focus();
    press(p, river, 'End');
    expect(noteOf(river)).not.toEqual([]);
    // The mouse over the rating chart: the river's note goes, and this one says the ratings the
    // legend gives as each class's last.
    pointer(p, lines, 'pointermove', 'mouse', { x: 699, y: 100 });
    expect(noteOf(river)).toEqual([]);
    const said = noteOf(lines);
    expect(said[0]).toBe(`End of ${name(n - 1)}`);
    const legend = [...p.doc.querySelectorAll('#cr-ratings .cr-legend span')].map((s) =>
      (s.textContent ?? '').replace(/ last, peak .*$/, ''),
    );
    expect(legend.length).toBeGreaterThan(0);
    expect(said.slice(1)).toEqual(legend);
    pointer(p, lines, 'pointermove', 'mouse', { x: 1, y: 100 });
    expect(noteOf(lines)[0]).toBe(`End of ${name(0)}`);
    // The keyboard there goes on from the month the mouse showed, says the ratings in that chart's
    // own live region, and leaves the river's.
    const river1 = p.text('[data-say="river"]');
    lines.focus();
    press(p, lines, 'ArrowRight');
    expect(noteOf(lines)[0]).toBe(`End of ${name(1)}`);
    expect(p.text('[data-say="rating-0"]')).toBe(`${noteOf(lines).join('. ')}.`);
    expect(p.text('[data-say="river"]')).toBe(river1);
  });

  it('reads out the hour under the pointer on the clock, lights its cell, and goes day to day with the keyboard', async () => {
    const p = await drawnPage('?sample&pass=preview');
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.submitKey();
    await p.settle();
    const clock = sized(p.$('.cr-clock-box'), 320, 320);
    const tip = clock.querySelector<HTMLElement>('.cr-rtip')!;
    const hot = clock.querySelector('path.hot')!;
    /** Each hour of the week as the table under the clock gives it: "Monday, 9 PM" and its games. */
    const table = [...p.doc.querySelectorAll('#cr-week tbody td[title]')].map((td) => {
      const [when, games] = td.getAttribute('title')!.split(': ');
      return { when, games: Number(games.split(' ')[0].replace(/,/g, '')) };
    });
    expect(table).toHaveLength(168);
    const most = Math.max(...table.map((t) => t.games));
    const said = () => {
      const [when, games] = noteOf(clock)[0].split(': ');
      // "Mondays, 9 PM to 10 PM" is the table's "Monday, 9 PM".
      return {
        when: when.replace(/s, /, ', ').replace(/ to .*$/, ''),
        games: Number(games.split(' ')[0].replace(/,/g, '')),
      };
    };
    // The first key goes to the busiest hour, as the chart's label says, and lights its cell.
    const start = Number(clock.dataset.start);
    expect(table[start].games).toBe(most);
    clock.focus();
    expect(press(p, clock, 'ArrowRight')).toBe(true);
    expect(said()).toEqual(table[start]);
    expect(clock.getAttribute('aria-label')).toContain(noteOf(clock)[0]);
    expect(hot.getAttribute('d')).toBe(cellPath(Math.floor(start / 24), start % 24));
    expect(p.text('[data-say="clock"]')).toBe(`${noteOf(clock)[0]}.`);
    // Right is the next hour, and down the same hour of the next day, except from Sunday.
    press(p, clock, 'ArrowRight');
    expect(said()).toEqual(table[Math.min(167, start + 1)]);
    press(p, clock, 'Home');
    expect(said()).toEqual(table[0]);
    press(p, clock, 'ArrowUp');
    expect(said()).toEqual(table[0]);
    press(p, clock, 'ArrowDown');
    expect(said()).toEqual(table[24]);
    press(p, clock, 'End');
    press(p, clock, 'ArrowDown');
    expect(said()).toEqual(table[167]);
    // The keyboard holds its note while the mouse is over the clock, until Escape.
    pointer(p, clock, 'pointermove', 'mouse', { x: SIZE / 2, y: SIZE / 2 });
    expect(said()).toEqual(table[167]);
    press(p, clock, 'Escape');
    expect(tip.hidden).toBe(true);
    expect(hot.getAttribute('d')).toBe('');
    // The mouse over a cell shows that cell, in a note above it in the lower half of the clock and
    // below it in the upper half, so that the note never covers it.
    const [mx, my] = cellMid(3, 12);
    pointer(p, clock, 'pointermove', 'mouse', { x: mx, y: my });
    expect(said()).toEqual(table[3 * 24 + 12]);
    expect(hot.getAttribute('d')).toBe(cellPath(3, 12));
    expect(parseFloat(tip.style.top) + 60).toBeLessThan(cellBox(3, 12)[1]);
    const [ux, uy] = cellMid(5, 2);
    pointer(p, clock, 'pointermove', 'mouse', { x: ux, y: uy });
    expect(said()).toEqual(table[5 * 24 + 2]);
    expect(parseFloat(tip.style.top)).toBeGreaterThan(cellBox(5, 2)[3]);
    // At the side of the clock, where a cell is taller than it is wide, the note is still clear of it.
    const [sx, sy] = cellMid(6, 6);
    pointer(p, clock, 'pointermove', 'mouse', { x: sx, y: sy });
    const [, top6, , bottom6] = cellBox(6, 6);
    const y6 = parseFloat(tip.style.top);
    expect(y6 + 60 < top6 || y6 > bottom6).toBe(true);
    // In the middle, where no hour is, the mouse's note goes.
    pointer(p, clock, 'pointermove', 'mouse', { x: SIZE / 2, y: SIZE / 2 });
    expect(tip.hidden).toBe(true);
    expect(hot.getAttribute('d')).toBe('');
  });

  it('shows a band’s name inside the river only where the river is wide enough for it', async () => {
    const p = await drawnPage();
    const names = () =>
      [...p.doc.querySelectorAll<HTMLElement>('.cr-river-box .cr-in')].map((s) => ({
        name: s.textContent,
        w: Number(s.dataset.w),
        shown: !s.hidden,
      }));
    // Each asks for a width of its own: some fit the box, 700 pixels wide, and some do not.
    expect(names().length).toBeGreaterThan(1);
    expect(names().some((n) => n.w <= 700)).toBe(true);
    expect(names().some((n) => n.w > 700)).toBe(true);
    for (const n of names()) expect(n.shown, n.name ?? '').toBe(n.w <= 700);
    // The page narrower, fewer fit, and wider, they all do.
    p.width = Math.min(...names().map((n) => n.w)) - 1;
    p.resize();
    expect(names().every((n) => !n.shown)).toBe(true);
    p.width = Math.max(...names().map((n) => n.w));
    p.resize();
    expect(names().every((n) => n.shown)).toBe(true);
  });

  it('forgets its note when the section is drawn again, and starts from the latest month', async () => {
    const p = await drawnPage();
    let river = sized(p.$('.cr-river-box'), 700, 220);
    river.focus();
    press(p, river, 'Home');
    expect(noteOf(river)).not.toEqual([]);
    p.show({ id: 2, games: GAMES.slice(100) });
    await p.settle();
    river = sized(p.$('.cr-river-box'), 700, 220);
    expect(noteOf(river)).toEqual([]);
    press(p, river, 'ArrowRight');
    const n = Number(river.dataset.n);
    expect(noteOf(river)[0]).toMatch(new RegExp(`^${MONTHS.name(MONTHS.n - 1)}: `));
    expect(n).toBeLessThanOrEqual(MONTHS.n);
  });
});

describe('the lock', () => {
  it('is not there while payments are off: the free records, and no offer', async () => {
    const p = await drawnPage('?u=someone');
    expect(p.doc.querySelectorAll('.cr-free .cr-rec')).toHaveLength(3);
    expect(p.$('.cr-full')).toBeNull();
    expect(p.$('#cr-buy')).toBeNull();
    expect(p.$('.cr-terms')).toBeNull();
    // The worker is not asked to write it either.
    expect(p.asked[0]).toMatchObject({ paid: false, preview: false, sold: false });
  });

  it('can be tried with pass=preview: unlocked with the preview key, for its report, in this tab only', async () => {
    let p = await drawnPage('?sample&pass=preview');
    expect(p.asked[0]).toMatchObject({ paid: true, preview: true });
    expect(p.$('.cr-full.cr-locked')).not.toBeNull();
    p.click(p.$('#cr-buy'));
    await p.settle();
    const box = p.$<HTMLInputElement>('#cr-key-in')!;
    expect(p.doc.activeElement).toBe(box);
    expect(box.value).toBe('PREVIEW');
    box.value = '  ';
    p.submitKey();
    expect(p.text('#cr-key-msg')).toBe('Paste the key from your receipt first.');
    expect(p.$('.cr-locked')).not.toBeNull();
    box.value = 'PREVIEW';
    p.submitKey();
    await p.settle();
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.$('.cr-full')).not.toBeNull();
    expect(p.doc.activeElement?.id).toBe('cr-full-h');
    expect(p.text('.cr-preview')).toMatch(/^Preview: this report is unlocked in this tab only/);
    expect(p.doc.querySelectorAll('.cr-wall .cr-rec').length).toBeGreaterThan(8);
    // The streak chart is drawn at the width of its box, and again at a new width.
    expect(p.$('#cr-streaks-box svg')!.getAttribute('width')).toBe('700');
    p.width = 390;
    p.resize();
    expect(p.$('#cr-streaks-box svg')!.getAttribute('width')).toBe('390');
    // It stays open for the next report of the player in the tab, as a key would. A report with
    // an account added, or another player's, is locked...
    p.show({ id: 2, games: GAMES.slice(0, 100) });
    await p.settle();
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.$('.cr-full')).not.toBeNull();
    p.show({ id: 3, career: [...ME, ...BEN] });
    await p.settle();
    expect(p.$('.cr-locked')).not.toBeNull();
    p.show({ id: 4, career: BEN });
    await p.settle();
    expect(p.$('.cr-locked')).not.toBeNull();
    // ...and a new page starts locked again.
    p = await drawnPage('?sample&pass=preview');
    expect(p.$('.cr-locked')).not.toBeNull();
  });

  it('lets go of a pressed game when it writes the section again for the key', async () => {
    const p = await drawnPage('?sample&pass=preview');
    const L = pictureOf(GAMES, 700);
    p.click(p.$('#cr-c'), on(L, 3));
    expect(p.$('#cr-tip')!.classList.contains('pinned')).toBe(true);
    p.click(p.$('#cr-buy'));
    await p.settle();
    expect(p.$('#cr-tip')!.hidden).toBe(true);
    // The mouse shows games again, which it does not while a game is pressed.
    p.hover(on(L, 5));
    expect(p.$('#cr-tip')!.hidden).toBe(false);
    // And the keyboard starts from the latest game again.
    p.key('ArrowLeft');
    expect(p.text('#cr-say')).toMatch(/^Game 300 of 300\. /);
  });

  it('asks for the key with "I have a key" too, and starts at the offer again for a new report', async () => {
    const p = await drawnPage('?sample&pass=preview');
    p.click(p.$('#cr-have'));
    await p.settle();
    expect(p.$('#cr-key')).not.toBeNull();
    // The same lookup, drawn again for its filters, stays at the key.
    p.show({ f: { rated: true } });
    await p.settle();
    expect(p.$('#cr-key')).not.toBeNull();
    p.show({ id: 2 });
    await p.settle();
    expect(p.$('#cr-key')).toBeNull();
    expect(p.$('#cr-buy')).not.toBeNull();
  });
});

describe('the copy to keep', () => {
  /** What the line under the button says when the report a file was asked on is replaced first. */
  const CHANGED = 'The report changed before the file was made.';

  /** A page whose report is of Hikaru, with every file it hands the browser to save written down. */
  async function keeping(search = '?u=hikaru', env: Partial<CareerCode.SectionEnv> = {}) {
    const saved: { name: string; html: string }[] = [];
    const p = await drawnPage(
      search,
      {},
      { now: () => NOW, save: (name, html) => saved.push({ name, html }), ...env },
    );
    p.$('#who')!.innerHTML = '<h2>Hikaru <span class="tt">GM</span></h2>';
    return { p, saved };
  }

  it('is offered with every career: after it, or at the head of the full career once that is open', async () => {
    let p = await drawnPage('?u=someone');
    const row = p.$('#cr-keep')!;
    expect(p.text('#cr-dl')).toBe('Download this report');
    expect(p.$('#cr-dl')!.getAttribute('type')).toBe('button');
    expect(p.text('#cr-keep > span')).toBe(
      'One file with all of this report as it is now. It opens in any browser, without this site.',
    );
    // Its line is a live region, there before anything is said in it.
    expect(p.$('#cr-keep-msg')!.getAttribute('role')).toBe('status');
    expect(row.parentElement).toBe(p.box);
    expect(row.previousElementSibling?.id).toBe('cr-rest');
    expect(row.nextElementSibling?.className).toBe('cr-about');
    p = await drawnPage('?sample&pass=preview');
    expect(p.$('#cr-rest + #cr-keep')).not.toBeNull();
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.$<HTMLInputElement>('#cr-key-in')!.value = 'PREVIEW';
    p.submitKey();
    await p.settle();
    expect(p.$('.cr-full > .cr-preview + #cr-keep')).not.toBeNull();
    expect(p.box.querySelectorAll('#cr-keep')).toHaveLength(1);
    // There is nothing to keep while games arrive, or of part of a career.
    p.show({ id: 2, final: false });
    await p.settle();
    expect(p.$('#cr-keep')).toBeNull();
  });

  it('makes one file of the report on the page and hands it to the browser to save', async () => {
    const { p, saved } = await keeping();
    const button = p.$('#cr-dl')!;
    button.focus();
    p.click(button);
    expect(p.text('#cr-keep-msg')).toBe('Making the file…');
    // Held while the file is made, and marked so, but not disabled: the keyboard stays on it.
    expect(button.getAttribute('aria-disabled')).toBe('true');
    expect(p.doc.activeElement).toBe(button);
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    const [file] = saved;
    expect(file.name).toBe('one-long-game-hikaru-2026-12-17.html');
    expect(p.text('#cr-keep-msg')).toBe(`Handed to your browser to save: ${file.name}.`);
    expect(button.getAttribute('aria-disabled')).toBeNull();
    // The picture of every game is in it as two images, for a light setting and for dark.
    const d = new JSDOM(file.html).window.document;
    const img = d.querySelector('.cr-pic-box picture img')!;
    expect(img.getAttribute('src')).toBe('data:image/png;base64,cG5n');
    expect(d.querySelector('.cr-pic-box picture source')!.getAttribute('media')).toBe(
      '(prefers-color-scheme: dark)',
    );
    // Its name is the picture's, less what it says of the keyboard.
    expect(img.getAttribute('alt')).toBe(
      'Every game as one square, 300 games in the order they were played, one row a month.',
    );
    expect([img.getAttribute('width'), img.getAttribute('height')]).toEqual([
      String(pictureOf(GAMES, 700).W),
      String(pictureOf(GAMES, 700).H),
    ]);
    // Drawn whole twice more for it, once in each setting, and the picture on the page is as it was.
    expect(d.querySelectorAll('canvas, button, script')).toHaveLength(0);
    expect(p.$('#cr-c')).not.toBeNull();
  });

  it('makes one file at a time, and none for a report that has gone meanwhile', async () => {
    const { p, saved } = await keeping();
    p.click(p.$('#cr-dl'));
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    await new Promise((done) => setTimeout(done, 20));
    expect(saved).toHaveLength(1);
    // Asked for, and then another report comes before the file is made: nothing is saved, and the
    // line says why.
    p.click(p.$('#cr-dl'));
    p.show({ id: 2, games: GAMES.slice(0, 100) });
    await p.settle();
    await new Promise((done) => setTimeout(done, 20));
    await p.settle();
    expect(saved).toHaveLength(1);
    expect(p.text('#cr-keep-msg')).toBe(CHANGED);
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
    // That report can be kept in its turn.
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(saved).toHaveLength(2));
  });

  it('makes the file without the picture when the browser cannot draw it, and says so', async () => {
    const { p, saved } = await keeping();
    // The browser will not draw on another canvas, as when it is out of memory.
    p.window.HTMLCanvasElement.prototype.getContext = (() => null) as never;
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(p.text('#cr-keep-msg')).toBe(
      `Handed to your browser to save: ${saved[0].name}, without the picture of every game. The browser could not draw the picture.`,
    );
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
    const d = new JSDOM(saved[0].html).window.document;
    expect(d.querySelector('.cr-pic-box, img')).toBeNull();
    expect(d.querySelector('#cr-h')!.textContent).toMatch(/^300 games, /);
  });

  it('says why when the file cannot be made at all, and lets the button go', async () => {
    const { p, saved } = await keeping();
    // The page has lost what it reads the report from.
    p.doc.getElementById('report')!.id = 'gone';
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(p.text('#cr-keep-msg')).not.toBe('Making the file…'));
    expect(p.text('#cr-keep-msg')).toBe("Couldn't make the file. There is no report on the page.");
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
    expect(saved).toEqual([]);
  });

  it('waits, when pressed before the next report’s career is drawn, and makes the file of that one', async () => {
    const { p, saved } = await keeping();
    // The filters change: the page asks for the next report's career, and shows the one before
    // until it comes, beside the next report's cards.
    p.show({ f: { rated: true }, games: GAMES.slice(0, 100) });
    p.click(p.$('#cr-dl'));
    expect(p.text('#cr-keep-msg')).toBe('Making the file once this report is drawn…');
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBe('true');
    // Pressed again meanwhile, it asks for nothing more.
    p.click(p.$('#cr-dl'));
    await p.settle();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    const d = new JSDOM(saved[0].html).window.document;
    expect(d.querySelector('#cr-h')!.textContent).toMatch(/^100 games, /);
    expect(d.querySelector('.cr-pic-box img')!.getAttribute('height')).toBe(
      String(pictureOf(GAMES.slice(0, 100), 700).H),
    );
    expect(p.text('#cr-keep-msg')).toBe(`Handed to your browser to save: ${saved[0].name}.`);
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
    await new Promise((done) => setTimeout(done, 20));
    expect(saved).toHaveLength(1);
  });

  it('waits for the section to go in whole when it is drawn again while the file is made', async () => {
    const { p, saved } = await keeping('?sample&pass=preview');
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.click(p.$('#cr-dl'));
    // Unlocked in the preview while the pictures are made: the open part goes in a piece at a time.
    // The line moves to the head of the full career, which comes once the free part above it has
    // been brought up to date, a piece or two after the first.
    p.$<HTMLInputElement>('#cr-key-in')!.value = 'PREVIEW';
    p.submitKey();
    await new Promise((done) => setTimeout(done, 20));
    expect(saved).toEqual([]);
    let pieces = 0;
    while (!p.$('#cr-keep-msg') && (await p.step())) pieces++;
    expect(pieces).toBeLessThan(4);
    expect(saved).toEqual([]);
    expect(p.text('#cr-keep-msg')).toBe('Making the file…');
    // The open part is not all in yet.
    const partWay = p.box.getElementsByTagName('*').length;
    await p.settle();
    expect(partWay).toBeLessThan(p.box.getElementsByTagName('*').length);
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    const d = new JSDOM(saved[0].html).window.document;
    expect(d.querySelectorAll('.cr-wall .cr-rec')).toHaveLength(
      p.doc.querySelectorAll('.cr-wall .cr-rec').length,
    );
    expect(d.querySelectorAll('svg.cr-cal')).toHaveLength(p.doc.querySelectorAll('svg.cr-cal').length);
  });

  it('makes no file of a report that replaced the one it waited for', async () => {
    const { p, saved } = await keeping();
    p.show({ id: 2, games: GAMES.slice(0, 100) });
    p.click(p.$('#cr-dl'));
    expect(p.text('#cr-keep-msg')).toBe('Making the file once this report is drawn…');
    p.show({ id: 3, games: GAMES.slice(0, 50) });
    await p.settle();
    await new Promise((done) => setTimeout(done, 20));
    await p.settle();
    expect(saved).toEqual([]);
    expect(p.text('#cr-h')).toMatch(/^50 games, /);
    expect(p.text('#cr-keep-msg')).toBe(CHANGED);
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('says so when the filters change while the file is made, and makes the next report’s when asked', async () => {
    const { p, saved } = await keeping();
    p.click(p.$('#cr-dl'));
    expect(p.text('#cr-keep-msg')).toBe('Making the file…');
    // The same lookup, drawn again for a filter before the file is made.
    p.show({ f: { rated: true }, games: GAMES.slice(0, 100) });
    await p.settle();
    await new Promise((done) => setTimeout(done, 20));
    await p.settle();
    expect(saved).toEqual([]);
    expect(p.text('#cr-h')).toMatch(/^100 games, /);
    expect(p.text('#cr-keep-msg')).toBe(CHANGED);
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(new JSDOM(saved[0].html).window.document.querySelector('#cr-h')!.textContent).toMatch(
      /^100 games, /,
    );
  });

  it('says so on the next report when one replaces it before that report’s career is drawn', async () => {
    const { p, saved } = await keeping();
    p.click(p.$('#cr-dl'));
    p.show({ id: 2, games: GAMES.slice(0, 100) });
    // The pictures are done before the next report's career is drawn: no file, and the line on
    // that report says why.
    await new Promise((done) => setTimeout(done, 20));
    expect(p.text('#cr-keep-msg')).toBe('Making the file…');
    await p.settle();
    expect(saved).toEqual([]);
    expect(p.text('#cr-h')).toMatch(/^100 games, /);
    expect(p.text('#cr-keep-msg')).toBe(CHANGED);
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('has the page put the rest of the report in place first, and waits for what the page draws then', async () => {
    const { p, saved } = await keeping();
    // The page is still putting the report's cards in place: asked, it puts the rest in, and draws
    // the rating chart that waited for them in a task of its own.
    let asked = 0;
    p.show({
      f: { rated: true },
      finish: () => {
        asked++;
        p.$('#body')!.innerHTML = '<div class="card" id="c-rating"><svg id="rchart"></svg></div>';
        p.task(() => {
          p.$('#rchart')!.innerHTML = '<text>Peak 1,019</text>';
        });
        return true;
      },
    });
    await p.settle();
    p.click(p.$('#cr-dl'));
    // No file is made before the page's task has run.
    await new Promise((done) => setTimeout(done, 20));
    expect(saved).toEqual([]);
    expect(asked).toBe(1);
    await p.settle();
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    expect(asked).toBe(1);
    const d = new JSDOM(saved[0].html).window.document;
    expect(d.querySelector('#rchart')!.textContent).toBe('Peak 1,019');
  });

  it('says the report changed in a line that goes in after the file was given up', async () => {
    // Locked in the preview, the section is over 150 elements, and the line comes after the 150th:
    // it goes in with the second piece.
    const { p, saved } = await keeping('?sample&pass=preview');
    const all = [...p.box.querySelectorAll('*')];
    expect(all.findIndex((e) => e.id === 'cr-keep-msg')).toBeGreaterThan(150);
    p.click(p.$('#cr-dl'));
    expect(p.text('#cr-keep-msg')).toBe('Making the file…');
    // The filters change while the pictures are made, and the next career is drawn: its markup is
    // written while the file is still being made, and the first piece goes in.
    const before = p.text('#cr-h');
    p.show({ f: { rated: true } });
    while (p.text('#cr-h') === before) expect(await p.step()).toBe(true);
    // The pictures are done: no file, and the line says why, once it is in.
    await new Promise((done) => setTimeout(done, 20));
    await p.settle();
    expect(saved).toEqual([]);
    expect(p.text('#cr-keep-msg')).toBe(CHANGED);
    expect(p.$('#cr-dl')!.getAttribute('aria-disabled')).toBeNull();
  });

  it('keeps what its line says when the section is drawn again for the filters', async () => {
    const { p, saved } = await keeping();
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    p.show({ f: { rated: true } });
    await p.settle();
    expect(p.text('#cr-keep-msg')).toBe(`Handed to your browser to save: ${saved[0].name}.`);
  });

  it('holds the full career a buyer unlocked, and only what the report shows', async () => {
    const { p, saved } = await keeping('?sample&pass=preview');
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(saved).toHaveLength(1));
    let d = new JSDOM(saved[0].html).window.document;
    expect(d.querySelector('.cr-full')).toBeNull();
    expect(d.querySelector('.cr-locked, .cr-pass, #cr-buy')).toBeNull();
    p.click(p.$('#cr-buy'));
    await p.settle();
    p.$<HTMLInputElement>('#cr-key-in')!.value = 'PREVIEW';
    p.submitKey();
    await p.settle();
    p.click(p.$('#cr-dl'));
    await vi.waitFor(() => expect(saved).toHaveLength(2));
    d = new JSDOM(saved[1].html).window.document;
    expect(d.querySelector('.cr-full .cr-wall')).not.toBeNull();
    expect(d.querySelectorAll('.cr-wall .cr-rec').length).toBeGreaterThan(8);
    // The streak chart and the calendar are drawn in it, as they are on the page.
    expect(d.querySelector('#cr-streaks-box svg')).not.toBeNull();
    // What says how it was unlocked, and the preview's warning, are the page's, not the report's.
    expect(d.querySelector('.cr-preview, .cr-kept, #cr-keep')).toBeNull();
  });
});

describe('the pass, sold through Polar', () => {
  /** Polar as the tests sell through it: the stand-in's organisation and keys, at an address of its own. */
  const POLAR: Polar = {
    ...STAND_IN,
    api: 'https://polar.test',
    checkout: 'https://polar.test/checkout/abc',
  };
  const HOUR = 3600 * 1000;

  /** Everything a page sells with: Polar's stand-in as a fetch, a localStorage, a clock, and the storage events of other tabs. */
  interface Shop {
    fetch: Fetch;
    asked: { what: string; body: Record<string, unknown> }[];
    store: Store & { map: Map<string, string> };
    clock: { now: number };
    /** The storage events this page listens to. */
    tabs: ((key: string | null) => void)[];
    /** Polar answers nothing until `release`. */
    hold: () => void;
    release: () => void;
    env: () => Partial<CareerCode.SectionEnv>;
  }

  function shop(over: { refuses?: boolean; storage?: CareerCode.SectionEnv['storage'] } = {}): Shop {
    const map = new Map<string, string>();
    const store = {
      map,
      getItem: (k: string) => map.get(k) ?? null,
      setItem: (k: string, v: string) => {
        if (over.refuses) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
        map.set(k, v);
      },
      removeItem: (k: string) => void map.delete(k),
    };
    let gate: Promise<void> | null = null;
    let open = (): void => undefined;
    const sh: Shop = {
      asked: [],
      store,
      clock: { now: NOW },
      tabs: [],
      fetch: async (url, init) => {
        const path = url.slice(POLAR.api.length);
        sh.asked.push({
          what: path.split('/').pop()!,
          body: JSON.parse(init.body as string) as Record<string, unknown>,
        });
        if (gate) await gate;
        const r = mockPolar({ method: init.method ?? 'GET', path, body: init.body as string });
        if (r === 'network') throw new TypeError('Failed to fetch');
        return { status: r.status, json: () => Promise.resolve(JSON.parse(r.body) as unknown) };
      },
      hold: () => {
        gate = new Promise((done) => (open = done));
      },
      release: () => {
        gate = null;
        open();
      },
      env: () => ({
        payments: POLAR,
        fetch: sh.fetch,
        storage: over.storage ?? (() => store),
        now: () => sh.clock.now,
        onStorage: (fn) => sh.tabs.push(fn),
      }),
    };
    return sh;
  }

  /** Let Polar's answers arrive, and the section put what comes of them in place. */
  const answered = async (p: Page): Promise<void> => {
    await new Promise((done) => setTimeout(done, 0));
    await p.settle();
  };

  /** A key typed into the box and Unlock pressed. */
  const paste = (p: Page, key: string): void => {
    p.$<HTMLInputElement>('#cr-key-in')!.value = key;
    p.submitKey();
  };

  const kept = (sh: Shop) => readKept(sh.store);

  /** The key for the report of `career`, as this browser keeps it once Polar has activated it. */
  const keptFor = (key: string, checked: number, career: readonly Account[] = ME): Kept => ({
    key,
    activation: activationOf(key),
    accounts: career.map((a) => `${a.site}:${a.name}`).sort(),
    checked,
  });

  /** Keep these keys in the shop's localStorage, in place of any it keeps, as another visit or tab would. */
  const keep = (sh: Shop, ...keys: Kept[]): void => void keepAll(sh.store, keys);

  it('offers the report at its price, with Polar’s checkout as a link that opens in a new tab', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    expect(p.asked[0]).toMatchObject({ paid: true, preview: false, sold: true });
    const buy = p.$<HTMLAnchorElement>('#cr-buy')!;
    expect(buy.tagName).toBe('A');
    expect(buy.getAttribute('href')).toBe('https://polar.test/checkout/abc');
    expect(buy.target).toBe('_blank');
    expect(buy.rel).toBe('noopener');
    expect(buy.textContent).toBe('Unlock this report, $X');
    const notes = [...p.doc.querySelectorAll('.cr-locked .cr-pass-note')].map((n) => n.textContent);
    expect(notes).toEqual([
      "One report: synthetic-player-300-games on chess.com, in this browser. Pay once through Polar, paste the key it gives you here, and download a copy to keep. Add any other accounts of yours first: a key doesn't open a report with an account added.",
      "This site reads the games chess.com and Lichess share in public. Either can change or stop that at any time, and this site could then stop working. You're buying this report as it stands today, not updates. Refunds within 14 days of paying.",
    ]);
    expect(p.$('#cr-have')).not.toBeNull();
    // Nothing is asked of Polar, and nothing kept, until a key is pasted.
    expect(sh.asked).toEqual([]);
    expect(sh.store.map.size).toBe(0);
  });

  it('leaves the link to open the checkout, and has the box for the key ready for the buyer’s return, with a way back to the offer', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    const buy = p.$('#cr-buy')!;
    const click = new p.window.MouseEvent('click', { bubbles: true, cancelable: true });
    buy.dispatchEvent(click);
    // The link's own action opens the checkout: nothing stops it, and the link is still in the
    // page when the click is over, since a link taken out of the page opens nothing.
    expect(click.defaultPrevented).toBe(false);
    expect(buy.isConnected).toBe(true);
    await p.settle();
    expect(p.$('#cr-buy')).toBeNull();
    expect(p.$('.cr-pass-acts')).toBeNull();
    expect(p.doc.activeElement?.id).toBe('cr-key-in');
    expect(p.text('#cr-key > p')).toBe(
      "Polar shows your key in its customer portal once you've paid. Back to the offer",
    );
    // The box has no link to the checkout of its own: every way there passes the plain line.
    const checkout = (): Element[] =>
      [...p.doc.querySelectorAll('#career a')].filter(
        (a) => a.getAttribute('href') === 'https://polar.test/checkout/abc',
      );
    expect(checkout()).toEqual([]);
    expect(p.text('#cr-key .cr-pass-note')).toBe(
      "The key opens synthetic-player-300-games on chess.com in this browser. It's sent to Polar to be checked, and kept here.",
    );
    // The terms of sale are a step away from the box too.
    expect(p.$('#cr-key + .cr-terms')).not.toBeNull();
    // The input holds no key of its own.
    expect(p.$<HTMLInputElement>('#cr-key-in')!.value).toBe('');
    // "Back to the offer" brings the offer back, with the keyboard on the link to the checkout,
    // which its plain line comes before.
    p.click(p.$('#cr-offer'));
    await p.settle();
    expect(p.$('#cr-key')).toBeNull();
    expect(checkout()).toHaveLength(1);
    expect(p.doc.activeElement?.id).toBe('cr-buy');
    expect(
      p.$('#cr-plain')!.compareDocumentPosition(p.$('#cr-buy')!) & p.window.Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy();
    // And the box for a key opens again from there.
    p.click(p.$('#cr-have'));
    await p.settle();
    expect(p.doc.activeElement?.id).toBe('cr-key-in');
  });

  it('unlocks with a key that Polar activates, and keeps the key in this browser', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    const unlock = p.$<HTMLButtonElement>('#cr-key button[type="submit"]')!;
    unlock.focus();
    paste(p, `  ${MOCK_KEY} `);
    expect(p.text('#cr-key-msg')).toBe('Asking Polar about the key…');
    // Held while Polar answers, and marked so, but not disabled: the keyboard stays on it.
    expect(unlock.getAttribute('aria-disabled')).toBe('true');
    expect(unlock.disabled).toBe(false);
    expect(p.doc.activeElement).toBe(unlock);
    await answered(p);
    expect(sh.asked).toEqual([
      {
        what: 'activate',
        body: {
          key: MOCK_KEY,
          organization_id: POLAR.organization,
          label: label(p.window.navigator.userAgent, new Date(NOW)),
        },
      },
    ]);
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.$('#cr-streaks-box')).not.toBeNull();
    expect(p.text('.cr-kept')).toBe('Unlocked with your key, which this browser keeps.');
    expect(p.$('.cr-preview')).toBeNull();
    expect(p.doc.activeElement?.id).toBe('cr-full-h');
    expect(kept(sh)).toEqual([keptFor(MOCK_KEY, NOW)]);
    expect(JSON.parse(sh.store.map.get(PASS_KEY)!)).toEqual({
      v: 2,
      keys: [
        {
          key: MOCK_KEY,
          activation: activationOf(MOCK_KEY),
          accounts: ['chess.com:synthetic-player-300-games'],
          checked: NOW,
        },
      ],
    });
    // The next report of the player in the same visit is open too, and asks Polar nothing.
    p.show({ id: 2, games: GAMES.slice(0, 100) });
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(sh.asked).toHaveLength(1);
    // Another player's report is not, and its offer names that player.
    p.show({ id: 3, career: BEN });
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.text('.cr-pass-note')).toMatch(/^One report: ben on Lichess, in this browser\./);
    expect(sh.asked).toHaveLength(1);
  });

  it('opens the report a key was bought on and no other, not even one with an account added', async () => {
    const sh = shop();
    keep(sh, keptFor(MOCK_KEY, NOW));
    const p = await drawnPage('', {}, sh.env());
    expect(p.$('.cr-locked')).toBeNull();
    const cases: [readonly Account[], boolean][] = [
      // An account added is another report: the filters could leave out every game of the one
      // bought, and show the added account alone.
      [[...BEN, ...ME], false],
      // Another player, the same name on another site, and a file are other reports.
      [BEN, false],
      [[{ site: 'lichess', name: 'synthetic-player-300-games' }], false],
      [[{ site: 'file', name: '0123456789abcdef' }], false],
    ];
    let id = 1;
    for (const [career, open] of cases) {
      p.show({ id: ++id, career });
      await answered(p);
      expect(!p.$('.cr-locked'), JSON.stringify(career)).toBe(open);
    }
    // Shown, a report is asked of Polar again only once a day: none of these asked anything.
    expect(sh.asked).toEqual([]);
  });

  it('refuses a key kept for another report without asking Polar, and names that report', async () => {
    const sh = shop();
    keep(sh, keptFor(MOCK_KEY, NOW, BEN));
    const p = await drawnPage('', {}, sh.env());
    expect(p.$('.cr-locked')).not.toBeNull();
    p.click(p.$('#cr-have'));
    await p.settle();
    paste(p, ` ${MOCK_KEY} `);
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe(elsewhere('ben on Lichess'));
    expect(p.text('#cr-key-msg')).toBe(
      'This key opened another report: ben on Lichess. A key opens only the report it was bought for.',
    );
    expect(p.$('#cr-key button[type="submit"]')!.getAttribute('aria-disabled')).toBeNull();
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(sh.asked).toEqual([]);
    expect(kept(sh)).toEqual([keptFor(MOCK_KEY, NOW, BEN)]);
  });

  it('keeps a key for each report bought in the browser, and opens each with its own', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    paste(p, MOCK_KEY);
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    // Another player's report, bought with a key of its own.
    p.show({ id: 2, career: BEN });
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    p.click(p.$('#cr-have'));
    await p.settle();
    paste(p, MOCK_KEY_2);
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(kept(sh)).toEqual([keptFor(MOCK_KEY, NOW), keptFor(MOCK_KEY_2, NOW, BEN)]);
    // Each opens its own, on a later visit too.
    for (const career of [ME, BEN]) {
      const later = await drawnPage('', { career }, sh.env());
      expect(later.$('.cr-locked'), career[0].name).toBeNull();
    }
    expect(sh.asked.map((a) => a.what)).toEqual(['activate', 'activate']);
  });

  it('locks only the report whose key Polar no longer accepts, and says so only there', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    keep(sh, keptFor(refunded, NOW), keptFor(MOCK_KEY_2, NOW + RECHECK_MS, BEN));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    const p = await drawnPage('', {}, sh.env());
    await answered(p);
    expect(sh.asked.map((a) => a.what)).toEqual(['validate']);
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.text('#cr-key-msg')).toBe(GONE);
    expect(kept(sh)).toEqual([keptFor(MOCK_KEY_2, NOW + RECHECK_MS, BEN)]);
    // The box for a key came first, with no link to the checkout: buying again goes by the offer,
    // and its plain line.
    expect(p.$('#cr-buy')).toBeNull();
    expect(p.$('#cr-key a')).toBeNull();
    p.click(p.$('#cr-offer'));
    await p.settle();
    expect(p.doc.activeElement?.id).toBe('cr-buy');
    expect(p.$('#cr-plain')).not.toBeNull();
    // The other report is still open, and says nothing of it.
    p.show({ id: 2, career: BEN });
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.$('#cr-key-msg')).toBeNull();
    expect(sh.asked).toHaveLength(1);
  });

  it('says nothing on the report showing when the key Polar no longer accepts opened the one before', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    keep(sh, keptFor(refunded, NOW, BEN));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    sh.hold();
    const p = await drawnPage('', { career: BEN }, sh.env());
    expect(p.$('.cr-locked')).toBeNull();
    expect(sh.asked.map((a) => a.what)).toEqual(['validate']);
    // The visitor moves on to a report no key opens before Polar answers.
    p.show({ id: 2, career: ME });
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    sh.release();
    await answered(p);
    expect(kept(sh)).toEqual([]);
    // Its offer stays, with nothing said about a key it never had.
    expect(p.$('#cr-buy')).not.toBeNull();
    expect(p.$('#cr-key-msg')).toBeNull();
  });

  it('stays open, saying nothing, when Polar no longer accepts one of two keys that open the report', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    // Two keys bought on the same report, as two tabs that each paid at once would keep them: the
    // first is due to be asked about again.
    keep(sh, keptFor(refunded, NOW), keptFor(MOCK_KEY_2, NOW + RECHECK_MS));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    const p = await drawnPage('', {}, sh.env());
    await answered(p);
    expect(sh.asked.map((a) => a.body.key)).toEqual([refunded]);
    expect(kept(sh)).toEqual([keptFor(MOCK_KEY_2, NOW + RECHECK_MS)]);
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.text('.cr-kept')).toBe('Unlocked with your key, which this browser keeps.');
    // Once another tab forgets the other key too, the report locks at its offer: nothing was said
    // here about a key.
    keep(sh);
    for (const heard of sh.tabs) heard(PASS_KEY);
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.$('#cr-buy')).not.toBeNull();
    expect(p.$('#cr-key-msg')).toBeNull();
  });

  it('keeps a key once when another tab kept the same key for the report while Polar answered', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, MOCK_KEY);
    // The other tab's storage event has not reached this one yet.
    keep(sh, keptFor(MOCK_KEY, NOW - HOUR));
    sh.release();
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(kept(sh)).toEqual([keptFor(MOCK_KEY, NOW)]);
  });

  it('opens the sample’s full career, to show what one report unlocks, and asks Polar nothing', async () => {
    const sh = shop();
    const p = await drawnPage('?sample', { answer: { sample: true } }, sh.env());
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.$('.cr-full')).not.toBeNull();
    expect(p.text('.cr-kept')).toBe("The sample's full career is open, to show what one report unlocks.");
    expect(p.$('#cr-buy')).toBeNull();
    await answered(p);
    expect(sh.asked).toEqual([]);
    expect(sh.store.map.size).toBe(0);
  });

  it('says why Polar would not unlock, keeps nothing, and lets the visitor try again', async () => {
    const cases: [string, keyof typeof REFUSED][] = [
      ['NOT-A-KEY', 'unknown'],
      ['SYNTHETIC-PASS-FULL', 'refused'],
      ['SYNTHETIC-PASS-BUSY', 'busy'],
      ['SYNTHETIC-PASS-DOWN', 'trouble'],
      ['SYNTHETIC-PASS-OFFLINE', 'unreachable'],
    ];
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    for (const [key, why] of cases) {
      paste(p, key);
      await answered(p);
      expect(p.text('#cr-key-msg'), key).toBe(REFUSED[why](POLAR));
      expect(p.$('#cr-key button[type="submit"]')!.getAttribute('aria-disabled'), key).toBeNull();
      expect(p.$('.cr-locked'), key).not.toBeNull();
    }
    expect(sh.store.map.size).toBe(0);
    expect(sh.asked.map((a) => a.body.key)).toEqual(cases.map(([k]) => k));
    // An empty box asks Polar nothing, and says so, also once the section is drawn again.
    paste(p, '   ');
    expect(p.text('#cr-key-msg')).toBe('Paste the key Polar gave you first.');
    expect(sh.asked).toHaveLength(cases.length);
    p.show({ f: { rated: true } });
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe('Paste the key Polar gave you first.');
    // And a good key still unlocks.
    paste(p, MOCK_KEY);
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
  });

  it('asks Polar once however often Unlock is pressed while it answers', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, MOCK_KEY);
    await answered(p);
    paste(p, MOCK_KEY);
    expect(p.text('#cr-key-msg')).toBe('Still asking Polar about the key…');
    // Drawn again meanwhile, for the filters, the box still waits, its button held, and still says so.
    p.show({ f: { rated: true } });
    await answered(p);
    expect(p.$('#cr-key button[type="submit"]')!.getAttribute('aria-disabled')).toBe('true');
    expect(p.text('#cr-key-msg')).toBe('Still asking Polar about the key…');
    expect(sh.asked).toHaveLength(1);
    sh.release();
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(sh.asked).toHaveLength(1);
  });

  it('holds the way back to the offer while Polar is asked, and says its answer in the box', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, 'SYNTHETIC-PASS-FULL');
    await answered(p);
    // Held, as Unlock is: pressed, it leaves the buyer in the box, where the answer will be said.
    expect(p.$('#cr-offer')!.getAttribute('aria-disabled')).toBe('true');
    p.click(p.$('#cr-offer'));
    await p.settle();
    expect(p.$('#cr-key')).not.toBeNull();
    expect(p.$('#cr-buy')).toBeNull();
    // Drawn again meanwhile, for the filters, it is still held.
    p.show({ f: { rated: true } });
    await answered(p);
    expect(p.$('#cr-offer')!.getAttribute('aria-disabled')).toBe('true');
    sh.release();
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe(REFUSED.refused(POLAR));
    expect(p.$('#cr-offer')!.getAttribute('aria-disabled')).toBeNull();
    expect(p.$('#cr-key button[type="submit"]')!.getAttribute('aria-disabled')).toBeNull();
    // Let go with the answer, it goes back to the offer.
    p.click(p.$('#cr-offer'));
    await p.settle();
    expect(p.$('#cr-key')).toBeNull();
    expect(p.doc.activeElement?.id).toBe('cr-buy');
  });

  it('opens at once on a later visit with the key this browser kept, and asks Polar again only once a day', async () => {
    const sh = shop();
    keep(sh, keptFor(MOCK_KEY, NOW));
    sh.clock.now = NOW + RECHECK_MS - HOUR;
    let p = await drawnPage('', {}, sh.env());
    expect(p.asked[0]).toMatchObject({ paid: true });
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.text('.cr-kept')).toBe('Unlocked with your key, which this browser keeps.');
    await answered(p);
    expect(sh.asked).toEqual([]);
    // A day on, it asks whether the key still holds, with its activation, and stays open.
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    p = await drawnPage('', {}, sh.env());
    await answered(p);
    expect(sh.asked).toEqual([
      {
        what: 'validate',
        body: { key: MOCK_KEY, organization_id: POLAR.organization, activation_id: activationOf(MOCK_KEY) },
      },
    ]);
    expect(p.$('.cr-locked')).toBeNull();
    expect(kept(sh)[0]?.checked).toBe(NOW + RECHECK_MS + HOUR);
    // ...and not again that day, however often the section is drawn.
    p.show({ f: { rated: true } });
    await answered(p);
    expect(sh.asked).toHaveLength(1);
  });

  it('locks again when Polar no longer accepts the kept key, says why, and forgets it', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    keep(sh, keptFor(refunded, NOW));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    sh.hold();
    const p = await drawnPage('', {}, sh.env());
    // Open while Polar is asked: the buyer is not kept waiting for the answer.
    expect(p.$('.cr-locked')).toBeNull();
    p.$<HTMLCanvasElement>('#cr-c')!.focus();
    sh.release();
    // Polar's answer arrives, and the box for a key comes with its live region empty: written in
    // the task that put it in the page, a screen reader may not say it.
    await new Promise((done) => setTimeout(done, 0));
    while (!p.$('#cr-key-msg') && (await p.step()));
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.text('#cr-key-msg')).toBe('');
    await p.settle();
    expect(sh.asked.map((a) => a.what)).toEqual(['validate']);
    expect(p.text('#cr-key-msg')).toBe(GONE);
    expect(sh.store.map.size).toBe(0);
    // Nothing moves the keyboard: the visitor was looking at the picture.
    expect(p.doc.activeElement?.id).toBe('cr-c');
  });

  it('still says why it locked again once the section is drawn again for the filters', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    keep(sh, keptFor(refunded, NOW));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    const p = await drawnPage('', {}, sh.env());
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe(GONE);
    // The section's worker writes the box empty: what it says is the page's to keep.
    p.show({ f: { rated: true } });
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.text('#cr-key-msg')).toBe(GONE);
  });

  it('judges only the key it asked Polar about: one another tab kept meanwhile stays', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    keep(sh, keptFor(refunded, NOW));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    sh.hold();
    const p = await drawnPage('', {}, sh.env());
    expect(sh.asked.map((a) => a.what)).toEqual(['validate']);
    // While Polar answers about the refunded key, another tab keeps a good one, and its storage
    // event has not reached this tab yet.
    const fresh = keptFor(MOCK_KEY, sh.clock.now);
    keep(sh, fresh);
    sh.release();
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(kept(sh)).toEqual([fresh]);
    // The key now kept was checked a moment ago, so nothing more is asked.
    p.show({ f: { rated: true } });
    await answered(p);
    expect(sh.asked).toHaveLength(1);
    expect(p.$('.cr-locked')).toBeNull();
  });

  it('writes why it locked again a moment after the box for a key, for a career small enough to come whole', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    keep(sh, keptFor(refunded, NOW));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    sh.hold();
    // Three blitz games with no ratings, and so no chart of ratings and a river of one band: the
    // whole section goes into the page in the task that draws it, the terms of sale and all, a
    // piece of 150 elements at most.
    const unrated = GAMES.filter((g) => g.k === 'blitz')
      .slice(0, 3)
      .map((g) => ({ ...g, ra: false, me: 0, op: 0 }));
    const p = await drawnPage('', { games: unrated }, sh.env());
    expect(p.$('.cr-locked')).toBeNull();
    sh.release();
    await new Promise((done) => setTimeout(done, 0));
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.doc.querySelectorAll('#career *').length).toBeLessThanOrEqual(150);
    expect(p.$('#cr-key-msg')).not.toBeNull();
    expect(p.text('#cr-key-msg')).toBe('');
    await p.settle();
    expect(p.text('#cr-key-msg')).toBe(GONE);
  });

  it('says why the career locked again when Polar answers while the next report loads', async () => {
    const sh = shop();
    const refunded = 'SYNTHETIC-PASS-REFUNDED';
    keep(sh, keptFor(refunded, NOW));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    sh.hold();
    const p = await drawnPage('', {}, sh.env());
    // The visitor opens another report, and Polar answers while it loads.
    p.show({ id: 2, final: false });
    await p.settle();
    sh.release();
    await answered(p);
    expect(sh.store.map.size).toBe(0);
    p.show({ id: 2 });
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.text('#cr-key-msg')).toBe(GONE);
    // Said once: the report after it starts at the offer.
    p.show({ id: 3, final: false });
    await p.settle();
    p.show({ id: 3 });
    await answered(p);
    expect(p.$('#cr-have')).not.toBeNull();
    expect(p.$('#cr-key-msg')).toBeNull();
  });

  it('asks again about a key kept while the clock was ahead, at once', async () => {
    const sh = shop();
    keep(sh, keptFor(MOCK_KEY, NOW + 365 * 24 * HOUR));
    const p = await drawnPage('', {}, sh.env());
    await answered(p);
    expect(sh.asked.map((a) => a.what)).toEqual(['validate']);
    expect(kept(sh)).toEqual([keptFor(MOCK_KEY, NOW)]);
    expect(p.$('.cr-locked')).toBeNull();
  });

  it('leaves the keyboard where the visitor put it when Polar answers after they moved on', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, MOCK_KEY);
    // Another report is asked for, and the visitor types somewhere else while it loads.
    p.show({ id: 2, final: false });
    await p.settle();
    const elsewhere = p.doc.getElementById('user')!;
    elsewhere.focus();
    sh.release();
    await answered(p);
    p.show({ id: 2 });
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.doc.activeElement).toBe(elsewhere);
  });

  it('leaves the keyboard alone when Polar answers once the next report is drawn', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, MOCK_KEY);
    // Another report comes before Polar answers, at once, as one this browser keeps can, and the
    // visitor's last press left the keyboard on nothing.
    p.show({ id: 2, final: false });
    await p.settle();
    p.show({ id: 2 });
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    (p.doc.activeElement as HTMLElement | null)?.blur();
    sh.release();
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.doc.activeElement).toBe(p.doc.body);
  });

  it('leaves the keyboard where the visitor took it while Polar answered, on the same report', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, MOCK_KEY);
    p.$<HTMLCanvasElement>('#cr-c')!.focus();
    sh.release();
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.doc.activeElement?.id).toBe('cr-c');
  });

  it('shows the next report at its offer when a refusal came while a key from another tab had it open', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, 'NOT-A-KEY');
    // While Polar answers, a key kept in another tab opens the career, and the refusal comes then.
    keep(sh, keptFor(MOCK_KEY, NOW));
    for (const heard of sh.tabs) heard(PASS_KEY);
    await p.settle();
    sh.release();
    await answered(p);
    expect(p.$('.cr-locked')).toBeNull();
    // Another report comes, and then the other tab forgets its key: the offer shows, not the box.
    p.show({ id: 2, final: false });
    await p.settle();
    p.show({ id: 2 });
    await answered(p);
    sh.store.map.clear();
    for (const heard of sh.tabs) heard(null);
    await p.settle();
    expect(p.$('#cr-have')).not.toBeNull();
    expect(p.$('#cr-key-msg')).toBeNull();
  });

  it('opens the box for a key empty when a refusal came while the offer showed', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, 'NOT-A-KEY');
    // Another report comes before Polar answers, at the offer, and the refusal comes while it shows.
    p.show({ id: 2, final: false });
    await p.settle();
    p.show({ id: 2 });
    await answered(p);
    sh.release();
    await answered(p);
    expect(p.$('#cr-have')).not.toBeNull();
    // The box opened on this report says nothing about the key pasted on the other.
    p.click(p.$('#cr-have'));
    await p.settle();
    expect(p.$<HTMLInputElement>('#cr-key-in')!.value).toBe('');
    expect(p.text('#cr-key-msg')).toBe('');
  });

  it('forgets where the keyboard was to go when the drawing it was asked of does not bring it', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    // The visitor follows the offer to Polar's checkout, and the box for a key is to come next,
    // with the keyboard in it. Before it does, a key kept in another tab opens the career.
    p.click(p.$('#cr-buy'));
    keep(sh, keptFor(MOCK_KEY, NOW));
    for (const heard of sh.tabs) heard(PASS_KEY);
    await p.settle();
    expect(p.$('.cr-locked')).toBeNull();
    p.$<HTMLCanvasElement>('#cr-c')!.focus();
    // That tab forgets the key, and the box for a key comes: the keyboard stays where it is.
    sh.store.map.clear();
    for (const heard of sh.tabs) heard(null);
    await p.settle();
    expect(p.$('#cr-key-in')).not.toBeNull();
    expect(p.doc.activeElement?.id).toBe('cr-c');
  });

  it('gives Polar twenty seconds, then says it could not be reached and lets Unlock go', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    p.click(p.$('#cr-have'));
    await p.settle();
    sh.hold();
    paste(p, MOCK_KEY);
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe('Asking Polar about the key…');
    p.late();
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe(REFUSED.unreachable(POLAR));
    expect(p.$('#cr-key button[type="submit"]')!.getAttribute('aria-disabled')).toBeNull();
    // The answer that comes after is not read: nothing is kept, and the career stays locked.
    sh.release();
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(sh.store.map.size).toBe(0);
    // Pressed again, Unlock asks again.
    paste(p, MOCK_KEY);
    await answered(p);
    expect(sh.asked).toHaveLength(2);
    expect(p.$('.cr-locked')).toBeNull();
  });

  it('counts the body of Polar’s answer in the twenty seconds, and lets Unlock go after them', async () => {
    const sh = shop();
    // Polar's status comes, and the body after it never does.
    const stalls: Fetch = (url, init) =>
      sh
        .fetch(url, init)
        .then((r) => ({ status: r.status, json: () => new Promise<unknown>(() => undefined) }));
    const p = await drawnPage('', {}, { ...sh.env(), fetch: stalls });
    p.click(p.$('#cr-have'));
    await p.settle();
    paste(p, MOCK_KEY);
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe('Asking Polar about the key…');
    p.late();
    await answered(p);
    expect(p.text('#cr-key-msg')).toBe(REFUSED.trouble(POLAR));
    expect(p.$('#cr-key button[type="submit"]')!.getAttribute('aria-disabled')).toBeNull();
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(sh.store.map.size).toBe(0);
  });

  it('is not drawn again when another tab only writes down that its daily check passed', async () => {
    const sh = shop();
    keep(sh, keptFor(MOCK_KEY, NOW));
    const p = await drawnPage('', {}, sh.env());
    p.$<HTMLCanvasElement>('#cr-c')!.focus();
    p.key('ArrowLeft');
    expect(p.$('#cr-tip')!.hidden).toBe(false);
    keep(sh, keptFor(MOCK_KEY, NOW + HOUR));
    for (const heard of sh.tabs) heard(PASS_KEY);
    await p.settle();
    // The note the keyboard put up is still there.
    expect(p.$('#cr-tip')!.hidden).toBe(false);
    expect(p.doc.activeElement?.id).toBe('cr-c');
  });

  it('keeps the key when Polar cannot say, and asks again no sooner than ten minutes later', async () => {
    const sh = shop();
    const down = 'SYNTHETIC-PASS-DOWN';
    keep(sh, keptFor(down, NOW));
    sh.clock.now = NOW + RECHECK_MS + HOUR;
    const p = await drawnPage('', {}, sh.env());
    await answered(p);
    expect(sh.asked).toHaveLength(1);
    expect(p.$('.cr-locked')).toBeNull();
    expect(kept(sh)).toEqual([keptFor(down, NOW)]);
    sh.clock.now += RETRY_MS - 1000;
    p.show({ f: { rated: true } });
    await answered(p);
    expect(sh.asked).toHaveLength(1);
    sh.clock.now += 2000;
    p.show({ f: { rated: false } });
    await answered(p);
    expect(sh.asked).toHaveLength(2);
    expect(p.$('.cr-locked')).toBeNull();
  });

  it('asks again at once when the clock has gone back since Polar could not say', async () => {
    const sh = shop();
    const down = 'SYNTHETIC-PASS-DOWN';
    keep(sh, keptFor(down, NOW));
    sh.clock.now = NOW + RECHECK_MS + 2 * HOUR;
    const p = await drawnPage('', {}, sh.env());
    await answered(p);
    expect(sh.asked).toHaveLength(1);
    // The clock is put back an hour: a day has still passed since Polar last said the key holds,
    // and the ten minutes are counted from a time that is now ahead.
    sh.clock.now -= HOUR;
    p.show({ f: { rated: true } });
    await answered(p);
    expect(sh.asked).toHaveLength(2);
    expect(p.$('.cr-locked')).toBeNull();
  });

  it('unlocks until the page is closed where the browser keeps nothing, and says so', async () => {
    for (const sh of [
      shop({ refuses: true }),
      shop({
        storage: () => {
          throw new DOMException('The operation is insecure.', 'SecurityError');
        },
      }),
    ]) {
      const p = await drawnPage('', {}, sh.env());
      p.click(p.$('#cr-have'));
      await p.settle();
      paste(p, MOCK_KEY);
      await answered(p);
      expect(p.$('.cr-locked')).toBeNull();
      expect(p.text('.cr-kept')).toBe(
        "Unlocked until this page is closed or reloaded: this browser isn't keeping the key. Download the report now to keep a copy. To open it here again, free this browser in Polar's customer portal, then paste the key.",
      );
      expect(sh.store.map.size).toBe(0);
    }
  });

  it('opens and locks with a key kept or forgotten in another tab', async () => {
    const sh = shop();
    const p = await drawnPage('', {}, sh.env());
    expect(p.$('.cr-locked')).not.toBeNull();
    keep(sh, keptFor(MOCK_KEY, NOW));
    for (const heard of sh.tabs) heard('ci-recent');
    await p.settle();
    expect(p.$('.cr-locked')).not.toBeNull();
    for (const heard of sh.tabs) heard(PASS_KEY);
    await p.settle();
    expect(p.$('.cr-locked')).toBeNull();
    sh.store.map.clear();
    // The other tab cleared the site's storage: a storage event with no key.
    for (const heard of sh.tabs) heard(null);
    await p.settle();
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(sh.asked).toEqual([]);
  });

  it('never takes the preview key once the pass is sold: pass=preview shows Polar’s offer', async () => {
    const sh = shop();
    const p = await drawnPage('?pass=preview', {}, sh.env());
    expect(p.asked[0]).toMatchObject({ paid: true, preview: false });
    expect(p.$('#cr-buy')!.tagName).toBe('A');
    expect(p.$('.cr-pass-note')!.textContent).not.toMatch(/Preview/);
    p.click(p.$('#cr-have'));
    await p.settle();
    expect(p.$<HTMLInputElement>('#cr-key-in')!.value).toBe('');
    paste(p, 'PREVIEW');
    await answered(p);
    expect(p.$('.cr-locked')).not.toBeNull();
    expect(p.text('#cr-key-msg')).toBe(REFUSED.unknown(POLAR));
    expect(sh.asked.map((a) => a.body.key)).toEqual(['PREVIEW']);
  });

  it('in development, sells through the stand-in for Polar when the address asks: pass=polar', async () => {
    expect(import.meta.env.DEV).toBe(true);
    const p = await drawnPage('?pass=polar', {}, { fetch: shop().fetch, storage: () => null });
    expect(p.asked[0]).toMatchObject({ paid: true, sold: true });
    expect(p.$('#cr-buy')!.getAttribute('href')).toBe('/mock-polar/checkout');
    expect(p.text('#cr-buy')).toBe('Unlock this report, $X');
    // Without it, development shows what the live site shows: payments off.
    const off = await drawnPage('', {}, { storage: () => null });
    expect(off.asked[0]).toMatchObject({ paid: false, sold: false });
  });

  it('in development, never asks Polar itself unless LIVE_API=1 took the stand-ins away', () => {
    const none = { provider: 'none' } as const;
    // Payments off: the stand-in only when the address asks, whatever else it says.
    expect(devPayments(none, '', true)).toEqual(none);
    expect(devPayments(none, '?u=a&pass=preview', true)).toEqual(none);
    expect(devPayments(none, '?u=a&pass=polar', true)).toEqual(STAND_IN);
    expect(devPayments(none, '?u=a&pass=polar', false)).toEqual(STAND_IN);
    // Payments on: the stand-in, on the terms payments.ts sets, with or without the address asking.
    // With LIVE_API=1, Polar as payments.ts names it.
    const terms = { price: '$Y', browsers: 2, refundDays: 30, support: 'https://help.example/refunds' };
    const sold: Polar = { ...POLAR, ...terms };
    for (const search of ['', '?pass=polar'])
      expect(devPayments(sold, search, true)).toEqual({ ...STAND_IN, ...terms });
    expect(devPayments(sold, '', false)).toBe(sold);
  });
});
