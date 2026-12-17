// The career section in a page (src/ui/career/career.ts): what it puts in its box, how the
// picture is drawn and filled in, the keyboard, the pointer and the buttons, the preview of the
// lock, and how the app fetches the section's code and draws it with each report.
//
// jsdom lays nothing out and has no canvas. Every box is given a width here, and a canvas a
// context that writes down what is drawn on it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { JSDOM } from 'jsdom';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { FromWorker, ToWorker } from '../../../src/data/protocol.ts';
import type { GameRecord } from '../../../src/core/types.ts';
import { career, localDay, dateOf, type Tz } from '../../../src/core/records.ts';
import { startApp } from '../../../src/ui/app.ts';
import type * as CareerCode from '../../../src/ui/career/career.ts';
import { layout, monthKey } from '../../../src/ui/career/picture.ts';
import { fillPage } from '../../../tools/page.ts';
import { download, loadNew, standardPlayer } from '../../support/archives.ts';
import { record } from '../../support/records.ts';

type CareerModule = typeof CareerCode;

const PAGE = fillPage(
  readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8'),
  '',
);
const SITE = 'https://example.test/chess-insights/';
const UTC: Tz = () => 0;
const GAMES = loadNew(download(standardPlayer(300))).games;

/** The career section's code, fetched afresh: what it remembers lasts as long as a page would. */
async function fresh(): Promise<CareerModule> {
  vi.resetModules();
  return import('../../../src/ui/career/career.ts');
}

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

interface Page {
  window: JSDOM['window'];
  doc: Document;
  box: HTMLElement;
  drawn: Drawn;
  opened: string[];
  /** The width every box has. */
  width: number;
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
  text: (selector: string) => string;
  $: <T extends Element = HTMLElement>(selector: string) => T | null;
}

function page(search = '', opts: { reducedMotion?: boolean } = {}): Page {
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
  return Object.assign(p, {
    window,
    doc,
    box: doc.getElementById('career')!,
    drawn,
    opened,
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
    text: (selector: string) => doc.querySelector(selector)?.textContent ?? '',
    $: <T extends Element = HTMLElement>(selector: string) => doc.querySelector<T>(selector),
  });
}

const input = (p: Page, over: Partial<Parameters<CareerModule['showCareer']>[1]> = {}) => ({
  shown: GAMES,
  every: GAMES,
  main: null,
  search: p.window.location.search,
  fresh: false,
  tz: UTC,
  ...over,
});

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

afterEach(() => {
  vi.resetModules();
});

describe('the section', () => {
  it('fills its box, shows it, and brings its stylesheet once', async () => {
    const m = await fresh();
    const p = page();
    expect(p.box.hidden).toBe(true);
    m.showCareer(p.box, input(p));
    m.showCareer(p.box, input(p));
    expect(p.box.hidden).toBe(false);
    expect(p.doc.querySelectorAll('#career-styles')).toHaveLength(1);
    expect(p.text('#cr-h')).toMatch(/^300 games, /);
  });

  it('follows the filters: drawn again with fewer games, it says so', async () => {
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
    m.showCareer(p.box, input(p, { shown: GAMES.slice(0, 40) }));
    expect(p.text('#cr-h')).toMatch(/^40 games, /);
    m.showCareer(p.box, input(p, { shown: [] }));
    expect(p.text('#cr-h')).toBe('No games in this selection');
    expect(p.$('#cr-c')).toBeNull();
  });
});

describe('the picture', () => {
  it('is drawn at once, every game, at the width of its box, when a report is drawn again', async () => {
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    expect(canvas.dataset.drawn).toBe('1');
    expect(canvas.style.width).toBe('700px');
    expect(canvas.width).toBe(700);
    expect(p.drawn.squares).toBe(300);
  });

  it('fills in, oldest game first, over two thirds of a second, for a new report', async () => {
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p, { fresh: true }));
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
  });

  it('keeps filling in when the fonts arrive, or a record is shown, meanwhile', async () => {
    const m = await fresh();
    const p = page();
    // The fonts were there already: a browser keeps the promise at once.
    Object.defineProperty(p.doc, 'fonts', { value: { ready: Promise.resolve() } });
    m.showCareer(p.box, input(p, { fresh: true }));
    await Promise.resolve();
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
    const m = await fresh();
    const p = page('', { reducedMotion: true });
    m.showCareer(p.box, input(p, { fresh: true }));
    expect(p.$<HTMLCanvasElement>('#cr-c')!.dataset.drawn).toBe('1');
  });

  it('carries on filling in at a new width, and does nothing when the width is the same', async () => {
    const m = await fresh();
    const p = page();
    const view = m.showCareer(p.box, input(p, { fresh: true }));
    p.frame(100);
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    // The same width, as when a scrollbar comes or goes elsewhere on the page: nothing to do.
    const mid = p.drawn.squares;
    view.resize();
    expect(p.drawn.squares).toBe(mid);
    // A new width: laid out again, drawn as far as it had filled in, and still filling in.
    p.width = 390;
    view.resize();
    expect(canvas.style.width).toBe('390px');
    expect(p.drawn.squares - mid).toBe(mid);
    expect(canvas.dataset.drawn).toBe('');
    p.frame(1000);
    expect(canvas.dataset.drawn).toBe('1');
  });

  it('stops filling in when it is drawn again, and is drawn whole at once', async () => {
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p, { fresh: true }));
    p.frame(100);
    m.showCareer(p.box, input(p));
    expect(p.$<HTMLCanvasElement>('#cr-c')!.dataset.drawn).toBe('1');
    const after = p.drawn.squares;
    p.frame(1000);
    expect(p.drawn.squares).toBe(after);
  });

  it('is left out in a box too narrow for it, and comes back when the box is wide enough', async () => {
    const m = await fresh();
    const p = page();
    p.width = 100;
    const view = m.showCareer(p.box, input(p));
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    expect(canvas.hidden).toBe(true);
    expect(p.drawn.squares).toBe(0);
    p.width = 700;
    view.resize();
    expect(canvas.hidden).toBe(false);
    expect(p.drawn.squares).toBe(300);
    expect(canvas.dataset.drawn).toBe('1');
    p.width = 100;
    view.resize();
    expect(canvas.hidden).toBe(true);
  });

  it('is drawn sharp on a screen with more pixels than CSS pixels', async () => {
    const m = await fresh();
    const p = page();
    Object.defineProperty(p.window, 'devicePixelRatio', { configurable: true, value: 2 });
    m.showCareer(p.box, input(p));
    const canvas = p.$<HTMLCanvasElement>('#cr-c')!;
    const L = pictureOf(GAMES, 700);
    expect(canvas.style.width).toBe(`${L.W}px`);
    expect(canvas.style.height).toBe(`${L.H}px`);
    expect([canvas.width, canvas.height]).toEqual([L.W * 2, L.H * 2]);
    expect(p.drawn.transforms[p.drawn.transforms.length - 1]).toEqual([2, 0, 0, 2, 0, 0]);
  });

  it('is painted again when the visitor switches between light and dark, in older Safari too', async () => {
    for (const older of [false, true]) {
      const m = await fresh();
      const p = page();
      const heard: (() => void)[] = [];
      const listen = (f: () => void): number => heard.push(f);
      p.window.matchMedia = ((q: string) => {
        const hook = q.includes('prefers-color-scheme') ? listen : () => undefined;
        return older
          ? { matches: false, addListener: hook }
          : { matches: false, addEventListener: (_type: string, f: () => void) => hook(f) };
      }) as never;
      m.showCareer(p.box, input(p));
      expect(heard, older ? 'addListener' : 'addEventListener').toHaveLength(1);
      const before = p.drawn.squares;
      heard[0]();
      expect(p.drawn.squares).toBe(before + 300);
    }
  });

  it('moves a cursor from game to game with the keyboard, says each game, and opens it with Enter', async () => {
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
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
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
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
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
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
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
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
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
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
    const m = await fresh();
    const p = page();
    const view = m.showCareer(p.box, input(p));
    const L = pictureOf(GAMES, 700);
    p.click(p.$('#cr-c'), on(L, 10));
    p.$<HTMLButtonElement>('[data-tip="next"]')!.focus();
    p.width = 390;
    view.resize();
    expect(p.doc.activeElement).toBe(p.$('[data-tip="next"]'));
    p.$<HTMLAnchorElement>('#cr-tip a')!.focus();
    p.width = 700;
    view.resize();
    expect(p.doc.activeElement).toBe(p.$('#cr-tip a'));
    expect(p.text('#cr-say')).toMatch(/^Game 11 of 300\. /);
  });

  it('writes a game in its tip as text, and opens only a game on chess.com', async () => {
    const m = await fresh();
    const p = page();
    const t = Date.UTC(2024, 2, 4, 12) / 1000;
    const odd = [
      record({ t, k: '<b id="x">', u: 'javascript:alert(1)' }),
      record({ t: t + 600, u: 'https://www.chess.com/game/live/5' }),
    ];
    m.showCareer(p.box, input(p, { shown: odd, every: odd }));
    p.key('Home');
    expect(p.text('#cr-tip')).toContain('<b id="x">');
    expect(p.$('#cr-tip #x')).toBeNull();
    expect(p.$('#cr-tip a')).toBeNull();
    p.key('Enter');
    expect(p.opened).toEqual([]);
    p.key('ArrowRight');
    expect(p.$('#cr-tip a')!.getAttribute('href')).toBe('https://www.chess.com/game/live/5');
    p.key('Enter');
    expect(p.opened).toEqual(['https://www.chess.com/game/live/5']);
  });

  it('shows a record on the picture, fading every other game, and shows every game again', async () => {
    const m = await fresh();
    const p = page();
    m.showCareer(p.box, input(p));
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

  it('marks for a best or worst day only the rated games whose rating before is known', async () => {
    const m = await fresh();
    const p = page('?sample&pass=preview');
    const t = Date.UTC(2024, 2, 4, 10) / 1000;
    // The first rapid game of all has no rating before it; the unrated one is not counted.
    const games = [
      record({ k: 'rapid', me: 1500, t }),
      record({ k: 'rapid', me: 1520, t: t + 3600 }),
      record({ k: 'rapid', me: 1530, t: t + 7200 }),
      record({ k: 'rapid', me: 1525, ra: false, t: t + 10800 }),
      record({ k: 'rapid', me: 1490, t: t + 86400 }),
    ];
    m.showCareer(p.box, input(p, { shown: games, every: games }));
    p.click(p.$('#cr-buy'));
    p.$('#cr-key')!.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    p.click(p.$('button[data-show="best"]'));
    expect(p.text('#cr-hl span')).toBe('Showing best day: 2 games.');
    p.click(p.$('button[data-show="worst"]'));
    expect(p.text('#cr-hl span')).toBe('Showing worst day: 1 game.');
  });

  it('marks every game a record covers, and no other', async () => {
    const m = await fresh();
    const p = page('?sample&pass=preview');
    m.showCareer(p.box, input(p));
    p.click(p.$('#cr-buy'));
    p.$('#cr-key')!.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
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
      p.click(p.$(`button[data-show="${k}"]`));
      expect(p.$('#cr-hl')!.hidden, k).toBe(true);
    }
  });
});

describe('the lock', () => {
  it('is not there while payments are off: the free records, and no offer', async () => {
    const m = await fresh();
    const p = page('?u=someone');
    m.showCareer(p.box, input(p));
    expect(p.doc.querySelectorAll('.cr-free .cr-rec')).toHaveLength(3);
    expect(p.$('.cr-full')).toBeNull();
    expect(p.$('#cr-buy')).toBeNull();
  });

  it('can be tried with pass=preview: unlocked with the preview key, in this tab only', async () => {
    let m = await fresh();
    let p = page('?sample&pass=preview');
    const view = m.showCareer(p.box, input(p, { fresh: true }));
    expect(p.$('.cr-full.cr-locked')).not.toBeNull();
    p.click(p.$('#cr-buy'));
    const box = p.$<HTMLInputElement>('#cr-key-in')!;
    expect(p.doc.activeElement).toBe(box);
    expect(box.value).toBe('PREVIEW');
    box.value = '  ';
    p.$('#cr-key')!.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    expect(p.text('#cr-key-msg')).toBe('Paste the key from your receipt first.');
    expect(p.$('.cr-locked')).not.toBeNull();
    box.value = 'PREVIEW';
    p.$('#cr-key')!.dispatchEvent(new p.window.Event('submit', { bubbles: true, cancelable: true }));
    expect(p.$('.cr-locked')).toBeNull();
    expect(p.$('.cr-full')).not.toBeNull();
    expect(p.doc.activeElement?.id).toBe('cr-full-h');
    expect(p.text('.cr-preview')).toMatch(/^Preview: unlocked in this tab only/);
    expect(p.doc.querySelectorAll('.cr-wall .cr-rec').length).toBeGreaterThan(8);
    // The streak chart is drawn at the width of its box, and again at a new width.
    expect(p.$('#cr-streaks-box svg')!.getAttribute('width')).toBe('700');
    p.width = 390;
    view.resize();
    expect(p.$('#cr-streaks-box svg')!.getAttribute('width')).toBe('390');
    // It stays open for the next report in the tab...
    m.showCareer(p.box, input(p, { fresh: true, shown: GAMES.slice(0, 100) }));
    expect(p.$('.cr-locked')).toBeNull();
    // ...and a new page starts locked again.
    m = await fresh();
    p = page('?sample&pass=preview');
    m.showCareer(p.box, input(p));
    expect(p.$('.cr-locked')).not.toBeNull();
  });

  it('lets go of a pressed game when it writes the section again for the key', async () => {
    const m = await fresh();
    const p = page('?sample&pass=preview');
    m.showCareer(p.box, input(p));
    const L = pictureOf(GAMES, 700);
    p.click(p.$('#cr-c'), on(L, 3));
    expect(p.$('#cr-tip')!.classList.contains('pinned')).toBe(true);
    p.click(p.$('#cr-buy'));
    expect(p.$('#cr-tip')!.hidden).toBe(true);
    // The mouse shows games again, which it does not while a game is pressed.
    p.hover(on(L, 5));
    expect(p.$('#cr-tip')!.hidden).toBe(false);
    // And the keyboard starts from the latest game again.
    p.key('ArrowLeft');
    expect(p.text('#cr-say')).toMatch(/^Game 300 of 300\. /);
  });

  it('asks for the key with "I have a key" too, and starts at the offer again for a new report', async () => {
    const m = await fresh();
    const p = page('?sample&pass=preview');
    m.showCareer(p.box, input(p));
    p.click(p.$('#cr-have'));
    expect(p.$('#cr-key')).not.toBeNull();
    m.showCareer(p.box, input(p, { shown: GAMES.slice(0, 50) }));
    expect(p.$('#cr-key')).not.toBeNull();
    m.showCareer(p.box, input(p, { fresh: true }));
    expect(p.$('#cr-key')).toBeNull();
    expect(p.$('#cr-buy')).not.toBeNull();
  });
});

// ---------- in the app ----------

/** The last word on a load: the 300-game fixture. */
const done = (id: number): FromWorker => ({
  type: 'done',
  id,
  profile: { username: 'Anna' },
  games: GAMES,
  variants: 0,
  failed: [],
  seconds: 0,
});
const turn = (): Promise<void> => new Promise((r) => setTimeout(r, 0));

function app(career: (() => Promise<CareerModule>) | undefined, search = '') {
  const p = page(search);
  let say: (m: FromWorker) => void = () => undefined;
  const sent: ToWorker[] = [];
  startApp({
    doc: p.doc,
    location: p.window.location,
    history: p.window.history,
    storage: () => p.window.localStorage,
    clipboard: () => undefined,
    now: () => Date.UTC(2026, 11, 13, 12),
    setTimeout: () => 0,
    onResize: () => undefined,
    log: () => undefined,
    loader: (listen) => {
      say = listen;
      return (m) => sent.push(m);
    },
    sampleLoader: () => () => undefined,
    engine: {
      loaded: true,
      load: () => Promise.resolve(),
      newGame: () => undefined,
      evalPos: () => Promise.resolve(0),
    },
    career,
  });
  const submit = (name: string): void => {
    p.$<HTMLInputElement>('#user')!.value = name;
    p.$<HTMLButtonElement>('#go button')!.click();
  };
  return { p, submit, say: (m: FromWorker) => say(m), sent };
}

describe('in the app', () => {
  it("fetches the section's code when a lookup starts, once, and draws the section with the report", async () => {
    let asked = 0;
    const code = await fresh();
    const a = app(() => {
      asked++;
      return Promise.resolve(code);
    });
    expect(asked).toBe(0);
    a.submit('anna');
    expect(asked).toBe(1);
    a.say(done(1));
    await turn();
    expect(a.p.box.hidden).toBe(false);
    expect(a.p.text('#cr-h')).toMatch(/^300 games, /);
    a.submit('anna');
    a.say(done(2));
    await turn();
    expect(asked).toBe(1);
  });

  it('draws the section again when the filters change, with the games they keep', async () => {
    const code = await fresh();
    const a = app(() => Promise.resolve(code));
    a.submit('anna');
    a.say(done(1));
    await turn();
    const rated = a.p.$<HTMLInputElement>('#f-rated')!;
    rated.checked = true;
    rated.dispatchEvent(new a.p.window.Event('change', { bubbles: true }));
    await turn();
    expect(a.p.text('#cr-h')).toMatch(
      new RegExp(`^${GAMES.filter((g) => g.ra).length.toLocaleString('en-US')} games, `),
    );
  });

  it('says so in the section when its code does not arrive, and fetches it again the next time it is drawn', async () => {
    const code = await fresh();
    let asked = 0;
    const a = app(() =>
      ++asked === 1 ? Promise.reject(new Error('Failed to fetch')) : Promise.resolve(code),
    );
    a.submit('anna');
    a.say(done(1));
    await turn();
    expect(a.p.box.hidden).toBe(false);
    expect(a.p.text('#career')).toBe(
      "Part of this page didn't download: the career section. Reload the page to try again.",
    );
    // The report itself is all there.
    expect(a.p.$('#c-rating')).not.toBeNull();
    const rated = a.p.$<HTMLInputElement>('#f-rated')!;
    rated.checked = true;
    rated.dispatchEvent(new a.p.window.Event('change', { bubbles: true }));
    await turn();
    expect(asked).toBe(2);
    expect(a.p.$('#cr-h')).not.toBeNull();
  });

  it('draws only the latest report when the code arrives late', async () => {
    const code = await fresh();
    let arrive: (m: CareerModule) => void = () => undefined;
    const a = app(() => new Promise<CareerModule>((r) => (arrive = r)));
    a.submit('anna');
    a.say(done(1));
    const rated = a.p.$<HTMLInputElement>('#f-rated')!;
    rated.checked = true;
    rated.dispatchEvent(new a.p.window.Event('change', { bubbles: true }));
    arrive(code);
    await turn();
    expect(a.p.text('#cr-h')).toMatch(
      new RegExp(`^${GAMES.filter((g) => g.ra).length.toLocaleString('en-US')} games, `),
    );
  });

  it('says what went wrong when the section cannot be drawn, as text', async () => {
    const code = await fresh();
    const broken = {
      ...code,
      showCareer: () => {
        throw new Error('<b id="x">Broken</b>');
      },
    } as CareerModule;
    const a = app(() => Promise.resolve(broken));
    a.submit('anna');
    a.say(done(1));
    await turn();
    expect(a.p.text('#career')).toBe('<b id="x">Broken</b>');
    expect(a.p.$('#career #x')).toBeNull();
    expect(a.p.$('#career .err')).not.toBeNull();
  });

  it('leaves the preview of the lock out of the link it copies', async () => {
    const code = await fresh();
    const a = app(() => Promise.resolve(code), '?pass=preview');
    a.submit('anna');
    a.say(done(1));
    await turn();
    expect(a.p.window.location.search).toBe('?pass=preview&u=anna');
    expect(a.p.$('.cr-locked')).not.toBeNull();
    // With no clipboard, the button shows the link itself.
    a.p.$<HTMLButtonElement>('#copy')!.click();
    expect(a.p.text('#copy')).toBe(`${SITE}?u=anna`);
  });

  it('leaves the section hidden and empty without its code, as the page it replaced had none', async () => {
    const a = app(undefined);
    a.submit('anna');
    a.say(done(1));
    await turn();
    expect(a.p.box.hidden).toBe(true);
    expect(a.p.box.innerHTML).toBe('');
  });
});
