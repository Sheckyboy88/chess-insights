// The logo and the picture in the hero: the new look of 21 December 2026, and the logo the owner
// chose on 22 December 2026, the long diagonal.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { coil, drawHeroArt, madeUpCareer } from '../../../src/ui/hero-art.ts';
import { diagonal, iconHref, LOGO_COLOURS, logoHtml } from '../../../src/ui/logo.ts';

/** A square as the logo writes it: its top-left corner, its side, and the radius of its corners. */
interface Drawn {
  x: number;
  y: number;
  side: number;
  round: number;
}

/** The squares of the board, which the logo writes as one path in the board's blue, and nothing else in that path. */
function boardOf(svg: string): Drawn[] {
  const path = new RegExp(`<path fill="${LOGO_COLOURS.board}" d="([^"]+)"/>`).exec(svg);
  expect(path).not.toBeNull();
  const squares = [...path![1].matchAll(/M([\d.]+) ([\d.]+)h([\d.]+)v\3h-\3Z/g)];
  expect(squares.map((m) => m[0]).join('')).toBe(path![1]);
  return squares.map(([, x, y, side]) => ({ x: +x, y: +y, side: +side, round: 0 }));
}

/** The squares of the line, in gold, in the order the logo writes them, and nothing else in the group. */
function lineOf(svg: string): Drawn[] {
  const group = new RegExp(`<g fill="${LOGO_COLOURS.gold}">(.*?)</g>`).exec(svg);
  expect(group).not.toBeNull();
  const squares = [
    ...group![1].matchAll(/<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="\3" rx="([\d.]+)"\/>/g),
  ];
  expect(squares.map((m) => m[0]).join('')).toBe(group![1]);
  return squares.map(([, x, y, side, round]) => ({ x: +x, y: +y, side: +side, round: +round }));
}

/** Where a square's centre is. */
const centre = (q: Drawn): number[] => [q.x + q.side / 2, q.y + q.side / 2];

/** The logo writes each number to a tenth, so two of them can differ by that much from what was worked out. */
const TENTH = 0.11;

describe('the logo', () => {
  it("is the long diagonal: five gold squares from the board's bottom-left corner to its top-right, and three more past the corner, each smaller, climbing on the same line", () => {
    const line = lineOf(logoHtml());
    expect(line).toHaveLength(8);
    const on = line.slice(0, 5);
    const past = line.slice(5);
    // On the board, the squares are all one size, each a square of the board up and to the right
    // of the one before.
    for (let i = 1; i < on.length; i++) {
      expect(on[i].side).toBe(on[0].side);
      expect(Math.abs(centre(on[i])[0] - centre(on[i - 1])[0] - 7.8)).toBeLessThanOrEqual(TENTH);
      expect(Math.abs(centre(on[i - 1])[1] - centre(on[i])[1] - 7.8)).toBeLessThanOrEqual(TENTH);
    }
    // Past the corner, each is smaller than the one before, and further up and to the right, with
    // a space between the two.
    for (let i = 5; i < line.length; i++) {
      expect(line[i].side).toBeLessThan(line[i - 1].side);
      expect(line[i].x).toBeGreaterThan(line[i - 1].x + line[i - 1].side);
      expect(line[i].y + line[i].side).toBeLessThan(line[i - 1].y);
    }
    expect(past.at(-1)!.side).toBeLessThan(on[0].side / 2);
    // Every centre is on the one diagonal.
    const sums = line.map((q) => centre(q)[0] + centre(q)[1]);
    for (const sum of sums) expect(Math.abs(sum - sums[0])).toBeLessThanOrEqual(2 * TENTH);
    // Each square's corners are rounded, but it is still a square, and every one is inside the box.
    for (const q of line) {
      expect(q.round).toBeGreaterThan(0);
      expect(q.round).toBeLessThan(q.side / 4);
      expect(Math.min(q.x, q.y)).toBeGreaterThan(1);
      expect(Math.max(q.x + q.side, q.y + q.side)).toBeLessThan(63);
    }
    // The line is worked out once, in the order it climbs, for the page and the icon alike.
    const worked = diagonal();
    expect(worked).toHaveLength(line.length);
    worked.forEach((q, i) => {
      expect(Math.abs(centre(line[i])[0] - q.x)).toBeLessThanOrEqual(TENTH);
      expect(Math.abs(centre(line[i])[1] - q.y)).toBeLessThanOrEqual(TENTH);
      expect(Math.abs(line[i].side - q.side)).toBeLessThanOrEqual(TENTH);
    });
  });

  it('stands on a board five squares a side, and takes the squares of its long diagonal', () => {
    const svg = logoHtml();
    const board = boardOf(svg);
    const line = lineOf(svg);
    // The board's squares of one colour are drawn, and those of the other are the night blue under
    // them. Its corner at the bottom left, and its size, are those of its squares.
    const left = Math.min(...board.map((q) => q.x));
    const top = Math.min(...board.map((q) => q.y));
    const cells = board.map((q) => {
      expect(q.side).toBe(7.8);
      const file = (q.x - left) / 7.8;
      const row = (q.y - top) / 7.8;
      expect(Math.abs(file - Math.round(file))).toBeLessThan(0.02);
      expect(Math.abs(row - Math.round(row))).toBeLessThan(0.02);
      return [Math.round(file), Math.round(row)];
    });
    // Every square of the long diagonal's colour, but the long diagonal's own five: eight of them.
    const expected = [];
    for (let row = 0; row < 5; row++)
      for (let file = 0; file < 5; file++)
        if ((row + file) % 2 === 0 && row + file !== 4) expected.push([file, row]);
    expect(cells).toEqual(expected);
    // The board sits at the bottom left of the box, as far from its left edge as from its bottom.
    expect(left).toBeCloseTo(64 - (top + 5 * 7.8), 5);
    // Each of the first five gold squares sits in the middle of a square of the long diagonal, the
    // first at the bottom left, and the three past the corner sit above and to the right of the board.
    line.slice(0, 5).forEach((q, file) => {
      const row = 4 - file;
      expect(Math.abs(centre(q)[0] - (left + (file + 0.5) * 7.8))).toBeLessThanOrEqual(TENTH);
      expect(Math.abs(centre(q)[1] - (top + (row + 0.5) * 7.8))).toBeLessThanOrEqual(TENTH);
    });
    for (const q of line.slice(5)) {
      expect(q.x).toBeGreaterThan(left + 5 * 7.8);
      expect(q.y + q.side).toBeLessThan(top);
    }
  });

  it('is drawn for the page without its tile, which is the hero, at the size the stylesheet gives it, and hidden from screen readers, whom the name beside it tells', () => {
    const svg = logoHtml();
    const [, width, height] = /\n\.brand \.logo\{width:(\d+)px;height:(\d+)px;/.exec(
      readFileSync(fileURLToPath(new URL('../../../src/styles.css', import.meta.url)), 'utf8'),
    )!;
    expect(
      svg.startsWith(
        `<svg class="logo" width="${width}" height="${height}" aria-hidden="true" viewBox="0 0 64 64">`,
      ),
    ).toBe(true);
    expect(svg).not.toContain('rx="15"');
    // The board first, and the line's squares after it, each an element of its own, so that the
    // stylesheet can bring them in one after another (tests/characterisation/static.test.ts).
    expect(svg.indexOf('<path')).toBeLessThan(svg.indexOf('<rect'));
  });

  it("is the browser's icon too, the same drawing on its night-blue tile, every square inside the tile's round corners, as an address", () => {
    const href = iconHref();
    expect(href.startsWith('data:image/svg+xml,')).toBe(true);
    const svg = decodeURIComponent(href.slice('data:image/svg+xml,'.length)).replace(/'/g, '"');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain(`<rect width="64" height="64" rx="15" fill="${LOGO_COLOURS.night}"/>`);
    const line = lineOf(svg);
    expect(line).toEqual(lineOf(logoHtml()));
    expect(boardOf(svg)).toEqual(boardOf(logoHtml()));
    // The tile is the square 64 wide with corners of radius 15, so a circle is inside it when its
    // centre is no further than 15 less its radius from the square 15 to 49 in the middle. A square
    // with round corners is inside when the circles of its four corners are.
    const inside = (x: number, y: number, r: number): boolean =>
      Math.hypot(x - Math.min(49, Math.max(15, x)), y - Math.min(49, Math.max(15, y))) <= 15 - r;
    for (const q of [...line, ...boardOf(svg)])
      for (const x of [q.x + q.round, q.x + q.side - q.round])
        for (const y of [q.y + q.round, q.y + q.side - q.round])
          expect(inside(x, y, q.round), JSON.stringify(q)).toBe(true);
    // Nothing in the address that would end the attribute it is written in, or start a tag.
    expect(href).not.toMatch(/["<>#]/);
  });
});

describe('the picture in the hero', () => {
  it('is the same made-up career for every visitor: wins, draws and losses, getting a little better', () => {
    const one = madeUpCareer(600);
    expect(madeUpCareer(600)).toEqual(one);
    expect(new Set(one)).toEqual(new Set([0, 0.5, 1]));
    const score = (part: number[]): number => part.reduce((a, b) => a + b, 0) / part.length;
    expect(score(one.slice(400))).toBeGreaterThan(score(one.slice(0, 200)));
    const draws = one.filter((r) => r === 0.5).length;
    expect(draws).toBeGreaterThan(10);
    expect(draws).toBeLessThan(80);
  });

  it('winds out from the middle as one coil, every square inside its box, each further out and larger than the one before', () => {
    const size = 400;
    const squares = coil(420, size);
    expect(squares).toHaveLength(420);
    const r = (q: { x: number; y: number }): number => Math.hypot(q.x - size / 2, q.y - size / 2);
    for (let i = 1; i < squares.length; i++) {
      expect(r(squares[i])).toBeGreaterThan(r(squares[i - 1]));
      expect(squares[i].side).toBeGreaterThanOrEqual(squares[i - 1].side);
      expect(squares[i].turn).toBeGreaterThan(squares[i - 1].turn);
    }
    for (const q of squares) {
      const reach = (q.side / 2) * Math.SQRT2;
      expect(q.x - reach).toBeGreaterThanOrEqual(0);
      expect(q.x + reach).toBeLessThanOrEqual(size);
      expect(q.y - reach).toBeGreaterThanOrEqual(0);
      expect(q.y + reach).toBeLessThanOrEqual(size);
    }
    // More than one turn, so that it reads as a coil and not as an arc.
    expect(squares.at(-1)!.turn).toBeGreaterThan(4 * Math.PI);
  });

  /** A canvas and a window that record what is drawn and what is asked of them. */
  function fakes(reduce: boolean, width = 400) {
    const drawn: number[] = [];
    const frames: ((t: number) => void)[] = [];
    const resizes: (() => void)[] = [];
    /** Each scale the canvas was set to: the page's pixels to the screen's. */
    const scales: number[][] = [];
    // Only what is filled is counted: where it goes is the coil's, tested above.
    const nothing = (): void => undefined;
    const ctx = {
      save: nothing,
      restore: nothing,
      translate: nothing,
      rotate: nothing,
      setTransform(...m: number[]) {
        scales.push(m);
      },
      clearRect() {
        drawn.length = 0;
      },
      fillRect(_x: number, _y: number, w: number) {
        drawn.push(w);
      },
      fillStyle: '',
      globalAlpha: 1,
    };
    const said = new Map<string, string>();
    /** The classes given to the figure the canvas is in. */
    const figure: string[] = [];
    const canvas = {
      parentElement: { classList: { add: (name: string) => figure.push(name) } },
      width: 0,
      height: 0,
      getContext: () => ctx,
      getBoundingClientRect: () => ({ width }),
      setAttribute: (name: string, value: string) => said.set(name, value),
    };
    const win = {
      devicePixelRatio: 2,
      matchMedia: (q: string) => ({ matches: reduce && q === '(prefers-reduced-motion: reduce)' }),
      getComputedStyle: () => ({ getPropertyValue: (name: string) => `var(${name})` }),
      requestAnimationFrame: (f: (t: number) => void) => frames.push(f),
      addEventListener: (type: string, f: () => void) => {
        if (type === 'resize') resizes.push(f);
      },
    };
    return {
      drawn,
      frames,
      resizes,
      scales,
      canvas,
      said,
      figure,
      setWidth(w: number) {
        width = w;
      },
      draw: () => drawHeroArt(canvas as unknown as HTMLCanvasElement, win as unknown as Window),
    };
  }

  it('is drawn whole at once, with nothing moving, for a visitor who asks for less motion', () => {
    const f = fakes(true);
    f.draw();
    expect(f.drawn).toHaveLength(420);
    expect(f.frames).toHaveLength(0);
    expect(f.said.get('data-drawn')).toBe('1');
    // The figure is shown once there is a picture in it.
    expect(f.figure).toEqual(['on']);
    // At the page's own pixels: a box 400 wide on a screen of two pixels to one, drawn at twice
    // the scale, so that the coil fills the canvas and not its top left quarter.
    expect(f.canvas.width).toBe(800);
    expect(f.canvas.height).toBe(800);
    expect(f.scales).toEqual([[2, 0, 0, 2, 0, 0]]);
  });

  it('otherwise winds out over about two seconds, and then stops asking for frames', () => {
    const f = fakes(false);
    f.draw();
    expect(f.drawn).toHaveLength(0);
    // Shown as the picture starts to wind out.
    expect(f.figure).toEqual(['on']);
    let t = 1000;
    let steps = 0;
    while (f.frames.length) {
      // The canvas says it is whole only once it is.
      expect(f.said.has('data-drawn')).toBe(false);
      const next = f.frames.shift()!;
      next(t);
      t += 16;
      steps++;
      expect(steps).toBeLessThan(400);
    }
    expect(f.drawn).toHaveLength(420);
    expect(f.said.get('data-drawn')).toBe('1');
    // About two seconds of frames, at 60 a second.
    expect(steps).toBeGreaterThan(120);
    expect(steps).toBeLessThan(150);
    // The latest game, at the end, is drawn larger than the one before it.
    expect(f.drawn[419]).toBeGreaterThan(f.drawn[418] * 1.4);
  });

  it('is drawn again, whole, when its box changes width, and not when it keeps its width', () => {
    const f = fakes(true);
    f.draw();
    expect(f.resizes).toHaveLength(1);
    f.resizes[0]();
    expect(f.drawn).toHaveLength(420);
    f.setWidth(300);
    f.resizes[0]();
    expect(f.drawn).toHaveLength(420);
    expect(f.canvas.width).toBe(600);
    // Setting a canvas's size clears its scale, so the scale is set again.
    expect(f.scales).toEqual([
      [2, 0, 0, 2, 0, 0],
      [2, 0, 0, 2, 0, 0],
    ]);
  });

  it('draws nothing in a box with no width, as when the hero is folded away', () => {
    const f = fakes(true, 0);
    f.draw();
    expect(f.drawn).toHaveLength(0);
    expect(f.said.has('data-drawn')).toBe(false);
    expect(f.figure).toEqual([]);
  });
});
