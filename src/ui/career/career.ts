// The career section in the page. It draws the picture and the streak chart at the size of their
// boxes and listens to the pointer, the keyboard and the buttons. The app fetches this file once
// a lookup starts, so a first visit to the home page does not pay for it. The section's styles
// come inside it and are put into the page the first time it is shown: one file, and no loader
// for a second one in the script every visit fetches.

import styles from './career.css?inline';
import { PAYMENTS } from '../../config/payments.ts';
import { career, dateOf, localDay, type Career, type Tz } from '../../core/records.ts';
import type { GameRecord } from '../../core/types.ts';
import { esc } from '../esc.ts';
import { streakChart } from './charts.ts';
import { NAMES, sectionHtml } from './html.ts';
import { passMode } from './pass.ts';
import { draw, hit, layout, step, type Ctx, type Layout } from './picture.ts';
import { count, gameLines, gameLink } from './words.ts';

export interface CareerInput {
  /** The games the filters keep. */
  shown: readonly GameRecord[];
  /** All of the player's games. */
  every: readonly GameRecord[];
  /** The time class whose peak the rating card shows, or null. */
  main: string | null;
  /** The page's address after the "?", for `pass=preview`. */
  search: string;
  /** A new report, whose picture fills in. False when the same report is drawn again for its filters. */
  fresh: boolean;
  /** Minutes to add to UTC for local time. The browser's own time zone when left out. */
  tz?: Tz;
}

export interface CareerView {
  /** Draw again at the width the box has now. */
  resize(): void;
}

/** Whether the preview of the lock has been unlocked in this tab. Never stored. */
let unlocked = false;

const views = new WeakMap<HTMLElement, View>();

/** The keys that move the picture's cursor. */
const NAV = ['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End'];

/**
 * Pixels between a game's square and its note. The stylesheet's `.cr-tip::before` spans them, so
 * that the pointer can go from the square onto the note without crossing another game.
 */
const TIP_GAP = 10;

/** Show a report's career in `box`. Calling it again on the same box draws the new numbers there. */
export function showCareer(box: HTMLElement, input: CareerInput): CareerView {
  let v = views.get(box);
  if (!v) views.set(box, (v = new View(box)));
  v.show(input);
  return v;
}

/** The games a record covers, as a mask over the career's games, and how to say it. */
function marked(c: Career, key: string, tz: Tz): { only: Uint8Array; say: string } | null {
  const r = c.records;
  const G = c.games;
  const only = new Uint8Array(G.length);
  const each = (keep: (g: GameRecord, i: number) => boolean): void => {
    G.forEach((g, i) => {
      if (keep(g, i)) only[i] = 1;
    });
  };
  const run = key === 'win' ? r.win : key === 'loss' ? r.loss : key === 'unbeaten' ? r.unbeaten : null;
  if (run) only.fill(1, run.i0, run.i1 + 1);
  else if (key === 'peak' && r.peak) only[r.peak.i] = 1;
  else if (key === 'upset' && r.upset) only[r.upset.i] = 1;
  else if (key === 'mate' && r.mate) only[r.mate.i] = 1;
  else if (key === 'longest' && r.longest) only[r.longest.i] = 1;
  else if (key === 'days' && r.daysInARow) {
    const { from, to } = r.daysInARow;
    each((g) => localDay(g.t, tz) >= from && localDay(g.t, tz) <= to);
  } else if (key === 'busiest' && r.busiest) {
    const day = r.busiest.day;
    each((g) => localDay(g.t, tz) === day);
  } else if (key === 'sitting' && r.sitting) for (const i of r.sitting.at) only[i] = 1;
  else if ((key === 'best' && r.bestDay) || (key === 'worst' && r.worstDay))
    for (const i of (key === 'best' ? r.bestDay : r.worstDay)!.at) only[i] = 1;
  else if (key === 'climb' && r.climb) {
    const { k, i0, i1 } = r.climb;
    each((g, i) => g.k === k && i >= i0 && i <= i1);
  } else if (key === 'gap' && r.gap) {
    only[r.gap.i0] = 1;
    only[r.gap.i1] = 1;
  } else return null;
  let n = 0;
  for (const x of only) n += x;
  const name = NAMES[key as keyof typeof NAMES];
  return { only, say: `Showing ${name.charAt(0).toLowerCase() + name.slice(1)}: ${count(n, 'game')}.` };
}

class View {
  private readonly box: HTMLElement;
  private readonly win: Window & typeof globalThis;
  private input: CareerInput | null = null;
  private c: Career | null = null;
  private tz: Tz = (t) => -new Date(t * 1000).getTimezoneOffset();
  private months = new Int32Array(0);
  private results: number[] = [];
  private L: Layout | null = null;
  private ctx: Ctx | null = null;
  private pressed = '';
  private only: Uint8Array | null = null;
  private cursor = -1;
  private pinned = false;
  /** The game the note is about while it shows, or -1. */
  private tipAt = -1;
  private stepNow: 'offer' | 'key' = 'offer';
  /** The width of the picture's box when it was last laid out. */
  private laidOut = -1;
  /** Bumped by every drawing, so that a picture still filling in stops when another is begun. */
  private drawing = 0;
  /** How many games the picture shows while it fills in, from the first. All of them once it has. */
  private upTo = Infinity;

  constructor(box: HTMLElement) {
    this.box = box;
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
    void box.ownerDocument.fonts?.ready.then(() => this.paint());
  }

  show(input: CareerInput): void {
    this.input = input;
    if (input.tz) this.tz = input.tz;
    const c = (this.c = career(input.shown, input.every, this.tz, input.main));
    this.months = Int32Array.from(c.games, (g) => {
      const [y, m] = dateOf(localDay(g.t, this.tz));
      return y * 12 + m;
    });
    this.results = c.games.map((g) => g.r);
    this.pressed = '';
    this.only = null;
    if (input.fresh) this.stepNow = 'offer';
    this.render(input.fresh);
  }

  resize(): void {
    if (!this.c || this.box.hidden) return;
    // Nothing changed for the section when its box kept its width: a scrollbar elsewhere, say.
    if (this.$('#cr-pic-box')?.clientWidth === this.laidOut) return;
    // Laid out again at the new width. A picture still filling in carries on filling in.
    this.sizePicture();
    this.paint();
    if (this.pinned && this.cursor >= 0) this.showTip(this.cursor);
    else this.hideTip();
    this.mountStreaks();
  }

  private render(fresh: boolean): void {
    const c = this.c!;
    // The markup is new, so no game has the cursor or a tip.
    this.cursor = -1;
    this.pinned = false;
    const pass = passMode(PAYMENTS, this.input!.search, unlocked);
    this.box.innerHTML = sectionHtml({
      c,
      tz: this.tz,
      mode: pass.mode,
      preview: pass.preview,
      step: this.stepNow,
      pressed: this.pressed,
    });
    this.box.hidden = false;
    if (this.pressed && this.c) this.caption(marked(this.c, this.pressed, this.tz)?.say ?? '');
    this.mountPicture(fresh);
    this.mountStreaks();
  }

  private $<T extends Element = HTMLElement>(sel: string): T | null {
    return this.box.querySelector<T>(sel);
  }

  private mountStreaks(): void {
    const at = this.$('#cr-streaks-box');
    if (at && this.c) at.innerHTML = streakChart(this.c, at.clientWidth);
  }

  // ---------- the picture ----------

  /** Lay the picture out at the width of its box, and size the canvas to it. False when there is no room. */
  private sizePicture(): boolean {
    const canvas = this.$<HTMLCanvasElement>('#cr-c');
    const wrap = this.$('#cr-pic-box');
    if (!canvas || !wrap) return false;
    this.laidOut = wrap.clientWidth;
    this.L = layout(this.months, wrap.clientWidth);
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

  private mountPicture(fresh: boolean): void {
    if (!this.sizePicture()) return;
    const canvas = this.$<HTMLCanvasElement>('#cr-c')!;
    // A picture that was still filling in stops here.
    const id = ++this.drawing;
    const still = !fresh || !!this.win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    if (still) {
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
      this.upTo = done < 1 ? Math.ceil(this.results.length * (1 - (1 - done) ** 3)) : Infinity;
      this.paint();
      if (done < 1) this.win.requestAnimationFrame(frame);
    };
    canvas.dataset.drawn = '';
    this.win.requestAnimationFrame(frame);
  }

  /** Draw the picture as it stands: the games filled in so far, with the record shown and the cursor. */
  private paint(): void {
    const canvas = this.$<HTMLCanvasElement>('#cr-c');
    if (!this.L || !this.ctx || !canvas) return;
    const upTo = this.upTo;
    const css = this.win.getComputedStyle(this.box);
    const v = (name: string, fallback: string): string => css.getPropertyValue(name).trim() || fallback;
    draw(this.ctx, this.L, this.results, {
      fill: [v('--cl', '#ec5e1a'), v('--cd', '#858b9c'), v('--cw', '#036639')],
      rule: v('--line', '#e1e4ee'),
      label: v('--mute', '#575e74'),
      bg: v('--bg', '#fff'),
      ring: v('--ink', '#0f1220'),
      font: '500 12px Inter, system-ui, sans-serif',
      only: this.only,
      cursor: this.cursor,
      upTo,
    });
    if (upTo >= this.results.length) canvas.dataset.drawn = '1';
  }

  private game(i: number): GameRecord {
    return this.c!.games[i];
  }

  private showTip(i: number): void {
    const tip = this.$('#cr-tip');
    const wrap = this.$('#cr-pic-box');
    const L = this.L;
    if (!tip || !wrap || !L || i < 0) return;
    const g = this.game(i);
    const lines = gameLines(g, this.tz);
    const link = gameLink(g);
    // Writing the note again takes away what the focus was on in it.
    const had = this.focusIn(tip);
    tip.innerHTML =
      `<p class="cr-tip-t">${esc(lines[0])}</p>${lines
        .slice(1)
        .map((l) => `<p>${esc(l)}</p>`)
        .join('')}` +
      (this.pinned
        ? `<p class="cr-tip-acts"><button type="button" data-tip="prev" aria-label="Previous game"${i === 0 ? ' disabled' : ''}>&lsaquo;</button>${link ? `<a href="${esc(link)}" target="_blank" rel="noopener">Open the game</a>` : ''}<button type="button" data-tip="next" aria-label="Next game"${i === this.results.length - 1 ? ' disabled' : ''}>&rsaquo;</button><button type="button" data-tip="close" aria-label="Close">&times;</button></p>`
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
    if (say)
      say.textContent = `Game ${(i + 1).toLocaleString('en-US')} of ${this.results.length.toLocaleString('en-US')}. ${gameLines(this.game(i), this.tz).join('. ')}.`;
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
    if ((e.target as Element).id !== 'cr-c' || !this.L) return;
    if (e.key === 'Escape') {
      if (this.cursor >= 0) {
        this.unplace();
        e.preventDefault();
      }
      return;
    }
    if (e.key === 'Enter' && this.cursor >= 0) {
      const link = gameLink(this.game(this.cursor));
      if (link) this.win.open(link, '_blank', 'noopener');
      e.preventDefault();
      return;
    }
    if (!NAV.includes(e.key)) return;
    e.preventDefault();
    // The first key puts the cursor on the record being shown, or on the latest game.
    if (this.cursor < 0 && e.key !== 'Home' && e.key !== 'End') {
      const first = this.only ? this.only.indexOf(1) : -1;
      this.place(first >= 0 ? first : this.results.length - 1);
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
    const b = t.closest('button');
    // A note the mouse put up, pressed anywhere: it stays, with its buttons, as a tap would leave it.
    if (!b && !this.pinned && this.tipAt >= 0 && t.closest('#cr-tip')) {
      this.place(this.tipAt);
      return;
    }
    if (!b) return;
    if (b.dataset.tip) {
      const which = b.dataset.tip;
      if (which === 'close') {
        this.unplace();
        this.$('#cr-c')?.focus();
        return;
      }
      this.place(Math.min(this.results.length - 1, Math.max(0, this.cursor + (which === 'next' ? 1 : -1))));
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
    } else if (b.id === 'cr-buy' || b.id === 'cr-have') {
      this.stepNow = 'key';
      this.render(false);
      this.$<HTMLInputElement>('#cr-key-in')?.focus();
    }
  }

  /** Show one record on the picture, or every game again with ''. */
  private toggle(key: string): void {
    const m = key && this.c ? marked(this.c, key, this.tz) : null;
    this.pressed = m ? key : '';
    this.only = m ? m.only : null;
    for (const b of this.box.querySelectorAll<HTMLButtonElement>('button.cr-show'))
      b.setAttribute('aria-pressed', String(b.dataset.show === this.pressed));
    this.caption(m ? m.say : '');
    if (this.cursor >= 0 && m) this.cursor = m.only.indexOf(1);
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
    const msg = this.$('#cr-key-msg');
    if (!key) {
      if (msg) msg.textContent = 'Paste the key from your receipt first.';
      return;
    }
    // Only the preview can be unlocked so far: payments are off (src/config/payments.ts).
    if (passMode(PAYMENTS, this.input!.search, false).preview) {
      unlocked = true;
      this.render(false);
      this.$('#cr-full-h')?.focus();
    }
  }
}
