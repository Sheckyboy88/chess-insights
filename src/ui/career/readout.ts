// The charts that say what is under the pointer or the keyboard: the months of the river and of
// every rating, and the hours of the clock. Each is a box marked `data-read`, with `data-n`
// places, and the section's worker wrote what each place says (`CareerData.reads`). The page only
// finds the place, shows its lines in a note beside it, and, as the keyboard moves, says them to
// a screen reader.
//
// The mouse shows the note of the place it is over. A click, a tap, a finger drawn across the
// chart and lifted, and the keyboard hold the note, which then stays while the pointer goes onto
// it across other places, until a click or a tap elsewhere, Escape, or the focus leaving the
// chart. Escape takes away any note (WCAG 1.4.13): the one the mouse shows follows it, and the
// way onto it is to hold it. A finger that scrolls the page or zooms it holds nothing: the browser
// takes the touch (`pointercancel`), and the note it put up goes.

import { esc } from '../esc.ts';
import { cellAt, cellBox, cellPath, SIZE } from './clock.ts';

/** The gap between a note and what it is about, in CSS pixels. */
const GAP = 12;

/**
 * Where the keyboard goes from place `at` of `n`, or -1 for a key the chart does not use. Left and
 * right go a place at a time, up and down a day at a time on the clock, and page up and page down
 * a year at a time on a chart of months. Up from Monday, or down from Sunday, stays where it is.
 */
export function moveBy(key: string, at: number, n: number, clock: boolean): number {
  if (key === 'Home') return 0;
  if (key === 'End') return n - 1;
  const steps: Record<string, number> = clock
    ? { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -24, ArrowDown: 24 }
    : { ArrowLeft: -1, ArrowRight: 1, PageUp: -12, PageDown: 12 };
  const d = steps[key];
  if (!d) return -1;
  const to = at + d;
  if (clock && (to < 0 || to >= n) && Math.abs(d) === 24) return at;
  return Math.min(n - 1, Math.max(0, to));
}

/** The place under a pointer in a chart's box, or -1 where there is none: the clock's middle, say. */
export function placeAt(el: HTMLElement, x: number, y: number): number {
  const r = el.getBoundingClientRect();
  if (!r.width || !r.height) return -1;
  if (el.dataset.read === 'clock')
    return cellAt(((x - r.left) / r.width) * SIZE, ((y - r.top) / r.height) * SIZE);
  const n = Number(el.dataset.n);
  return Math.min(n - 1, Math.max(0, Math.floor(((x - r.left) / r.width) * n)));
}

/**
 * Make the charts in `box` answer the pointer and the keyboard. `reads` gives what the career on
 * the page says of each place, or null while there is none. Returns what takes the note away and
 * forgets where the keyboard was, for when the section is written again.
 */
export function readouts(box: HTMLElement, reads: () => Record<string, string[]> | null): () => void {
  let now: { el: HTMLElement; i: number; held: boolean } | null = null;
  /** The pointer pressed on a chart, until it is lifted: its note is held then, where it is. */
  let pressed: { el: HTMLElement; id: number } | null = null;
  /** Where the keyboard was on each chart, so that it comes back there. */
  const places = new Map<string, number>();

  const hide = (): void => {
    if (!now) return;
    const { el } = now;
    now = null;
    const tip = el.querySelector<HTMLElement>('.cr-rtip');
    const guide = el.querySelector<HTMLElement>('.cr-guide');
    if (tip) tip.hidden = true;
    if (guide) guide.hidden = true;
    el.querySelector('path.hot')?.setAttribute('d', '');
  };

  const show = (el: HTMLElement, i: number, held: boolean, say: boolean): void => {
    const key = el.dataset.read ?? '';
    const lines = reads()?.[key]?.[i]?.split('\n');
    const tip = el.querySelector<HTMLElement>('.cr-rtip');
    if (!lines || !tip) return;
    if (now && now.el !== el) hide();
    now = { el, i, held };
    tip.innerHTML = `<p class="cr-tip-t">${esc(lines[0])}</p>${lines
      .slice(1)
      .map((l) => `<p>${esc(l)}</p>`)
      .join('')}`;
    tip.hidden = false;
    const w = tip.offsetWidth;
    const h = tip.offsetHeight;
    const W = el.clientWidth;
    const H = el.clientHeight;
    let left: number;
    let top: number;
    if (key === 'clock') {
      const day = Math.floor(i / 24);
      el.querySelector('path.hot')?.setAttribute('d', cellPath(day, i % 24));
      const [x0, y0, x1, y1] = cellBox(day, i % 24);
      const x = ((x0 + x1) / 2 / SIZE) * W;
      // Above the cell in the lower half of the clock, and below it in the upper half, so that
      // the note never covers the cell it is about.
      left = Math.min(Math.max(0, x - w / 2), Math.max(0, W - w));
      top = y0 + y1 > SIZE ? (y0 / SIZE) * H - h - GAP : (y1 / SIZE) * H + GAP;
    } else {
      const x = ((i + 0.5) / Number(el.dataset.n)) * W;
      const guide = el.querySelector<HTMLElement>('.cr-guide');
      if (guide) {
        guide.style.left = `${x.toFixed(1)}px`;
        guide.hidden = false;
      }
      // Beside the line, on the side with room for it.
      left = x + GAP + w <= W ? x + GAP : Math.max(0, x - GAP - w);
      top = 4;
    }
    tip.style.left = `${left.toFixed(1)}px`;
    tip.style.top = `${top.toFixed(1)}px`;
    const p = say && box.querySelector(`[data-say="${key}"]`);
    if (p) {
      // The same words said again, as at the end of the months or back after Escape, end with a
      // space no screen reader reads: a live region whose text has not changed may not be read.
      const text = `${lines.join('. ')}.`;
      p.textContent = p.textContent === text ? `${text}\u00a0` : text;
    }
  };

  // Read without `instanceof`, which would ask the global scope and not the box's own window.
  const chartOf = (t: EventTarget | null): HTMLElement | null => {
    const el = t as Element | null;
    return typeof el?.closest === 'function' ? el.closest<HTMLElement>('[data-read]') : null;
  };

  box.addEventListener('pointermove', (e) => {
    const t = e.target as Element;
    // On the note itself, the note stays where it is.
    if (t.closest?.('.cr-rtip')) return;
    const el = chartOf(t);
    const i = el ? placeAt(el, e.clientX, e.clientY) : -1;
    if (pressed && pressed.id === e.pointerId) {
      // Pressed and drawn across the chart, the note goes with the pointer: the page scrolls only
      // up and down over a chart (`touch-action` in career.css).
      if (el === pressed.el && i >= 0) show(el, i, false, false);
      return;
    }
    if (e.pointerType !== 'mouse') return;
    // A note held stays while the mouse is over its chart. Over another chart, the mouse shows
    // that chart's note in its place.
    if (el && now && now.held && now.el === el) return;
    if (el && i >= 0) show(el, i, false, false);
    else if (now && !now.held) hide();
  });

  box.addEventListener('pointerdown', (e) => {
    // A press on the note leaves it as it is, as the mouse over it does, and so does any button
    // but the first.
    if (e.button !== 0 || (e.target as Element).closest?.('.cr-rtip')) return;
    const el = chartOf(e.target);
    const i = el ? placeAt(el, e.clientX, e.clientY) : -1;
    if (!el || i < 0) return;
    pressed = { el, id: e.pointerId };
    show(el, i, false, false);
  });

  box.addEventListener('pointerout', (e) => {
    if (!now || now.held) return;
    const to = e.relatedTarget as Node | null;
    if (!to || !now.el.contains(to)) hide();
  });

  box.addEventListener('focusout', (e) => {
    if (!now || !now.held || e.target !== now.el) return;
    const to = e.relatedTarget as Node | null;
    if (!to || !now.el.contains(to)) hide();
  });

  box.addEventListener('keydown', (e) => {
    const el = e.target as HTMLElement;
    const key = el.dataset?.read;
    if (!key) return;
    if (e.key === 'Escape') {
      if (now) {
        hide();
        e.preventDefault();
      }
      return;
    }
    // A key pressed with Alt, Control or Command is the browser's or the system's.
    if (e.altKey || e.ctrlKey || e.metaKey) return;
    const n = Number(el.dataset.n);
    const clock = key === 'clock';
    if (moveBy(e.key, 0, n, clock) < 0) return;
    const at = now && now.el === el ? now.i : -1;
    // The first key goes back to where the keyboard was on this chart, and on a chart it has not
    // been on, to the latest month or to the busiest hour of the clock, unless it is Home or End.
    const start = Math.min(n - 1, places.get(key) ?? (clock ? Number(el.dataset.start) || 0 : n - 1));
    const i =
      at < 0 && e.key !== 'Home' && e.key !== 'End' ? start : moveBy(e.key, at < 0 ? start : at, n, clock);
    e.preventDefault();
    places.set(key, i);
    show(el, i, true, true);
  });

  const doc = box.ownerDocument;
  // A tap outside the chart takes its note away, and Escape takes away a note anywhere.
  doc.addEventListener('pointerdown', (e) => {
    if (now && now.held && !now.el.contains(e.target as Node)) hide();
  });
  // Lifted, a pointer pressed on a chart holds the note it shows there. One that went off the
  // chart first has nothing to hold: its note went as it left.
  doc.addEventListener('pointerup', (e) => {
    if (!pressed || pressed.id !== e.pointerId) return;
    const { el } = pressed;
    pressed = null;
    if (now && now.el === el) now.held = true;
  });
  // The browser took the touch, to scroll the page or to zoom it.
  doc.addEventListener('pointercancel', (e) => {
    if (!pressed || pressed.id !== e.pointerId) return;
    pressed = null;
    if (now && !now.held) hide();
  });
  doc.addEventListener('keydown', (e) => {
    if (e.key === 'Escape' && now && !(e.target as Element)?.closest?.('[data-read]')) hide();
  });
  return () => {
    pressed = null;
    places.clear();
    hide();
  };
}
