// The logo and the picture in the hero, the new look of 21 December 2026.

import { describe, expect, it } from 'vitest';
import { coil, drawHeroArt, madeUpCareer } from '../../../src/ui/hero-art.ts';
import { iconHref, logoHtml } from '../../../src/ui/logo.ts';

/** The squares of a path written as the logo writes them: four corners each, closed. */
const squaresOf = (d: string): number[][][] =>
  d
    .split('Z')
    .filter(Boolean)
    .map((one) =>
      one
        .slice(1)
        .split('L')
        .map((pair) => pair.split(' ').map(Number)),
    );
const centre = (q: number[][]): number[] => [
  q.reduce((a, p) => a + p[0], 0) / 4,
  q.reduce((a, p) => a + p[1], 0) / 4,
];
const side = (q: number[][]): number => Math.hypot(q[1][0] - q[0][0], q[1][1] - q[0][1]);

/**
 * The squares of an SVG the logo wrote, in the order of the coil. They are written as two paths,
 * the pale squares and then the gold, each in the order of the coil, and the colours take turns
 * counting back from the last square, which is gold: so the coil is read back from its end.
 */
function coilOf(svg: string): { colour: string; centre: number[]; side: number; corners: number[][] }[] {
  const paths = [...svg.matchAll(/<path fill="(#[0-9a-f]{6})" stroke="\1" d="([^"]+)"\/>/g)];
  expect(paths.map(([, colour]) => colour)).toEqual(['#c9d1f5', '#f5b83d']);
  const [pale, gold] = paths.map(([, colour, d]) =>
    squaresOf(d).map((q) => ({ colour, centre: centre(q), side: side(q), corners: q })),
  );
  const coil = [];
  for (let g = gold.length - 1, p = pale.length - 1; g >= 0 || p >= 0; g--, p--) {
    if (g >= 0) coil.unshift(gold[g]);
    if (p >= 0) coil.unshift(pale[p]);
  }
  // Each colour has its share, the gold one more when the count is odd.
  expect(gold.length - pale.length).toBe(coil.length % 2);
  return coil;
}

/** What every coil the logo draws must be, at any size: the squares grow, take turns, end on gold, and sit in the middle of the box. */
function expectCoil(squares: ReturnType<typeof coilOf>): void {
  for (let i = 1; i < squares.length; i++) {
    expect(squares[i].side).toBeGreaterThan(squares[i - 1].side);
    expect(squares[i].colour).not.toBe(squares[i - 1].colour);
  }
  expect(squares.at(-1)!.colour).toBe('#f5b83d');
  const xs = squares.flatMap((q) => q.corners.map((c) => c[0]));
  const ys = squares.flatMap((q) => q.corners.map((c) => c[1]));
  // Every square inside the 64 by 64 box, with room for its rounded edge, and the coil in the
  // middle of the box: the corners are written to a tenth, so to within a tenth.
  expect(Math.min(...xs, ...ys)).toBeGreaterThan(1);
  expect(Math.max(...xs, ...ys)).toBeLessThan(63);
  expect(Math.abs((Math.min(...xs) + Math.max(...xs)) / 2 - 32)).toBeLessThanOrEqual(0.1);
  expect(Math.abs((Math.min(...ys) + Math.max(...ys)) / 2 - 32)).toBeLessThanOrEqual(0.1);
  // Each square is turned with the coil: no two of them alike.
  const turns = squares.map((q) =>
    Math.atan2(q.corners[1][1] - q.corners[0][1], q.corners[1][0] - q.corners[0][0]),
  );
  expect(new Set(turns.map((t) => t.toFixed(2))).size).toBe(squares.length);
}

describe('the logo', () => {
  it('is a coil of squares that grow as it winds out, every other one gold, ending on gold, in the middle of its box', () => {
    const squares = coilOf(logoHtml());
    // The coil as the owner was shown it at the size of the hero: twelve squares.
    expect(squares).toHaveLength(12);
    expectCoil(squares);
  });

  it('is drawn for the page without its tile, which is the hero, at the size the stylesheet gives it, and hidden from screen readers, whom the name beside it tells', () => {
    const svg = logoHtml();
    expect(
      svg.startsWith('<svg class="logo" width="44" height="44" aria-hidden="true" viewBox="0 0 64 64">'),
    ).toBe(true);
    expect(svg).not.toContain('<rect');
  });

  it("is the browser's icon too, in its small cut, on its night-blue tile, as an address", () => {
    const href = iconHref();
    expect(href.startsWith('data:image/svg+xml,')).toBe(true);
    const svg = decodeURIComponent(href.slice('data:image/svg+xml,'.length)).replace(/'/g, '"');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<rect width="64" height="64" rx="15" fill="#141a3a"/>');
    // The small cut the owner was shown at 16 pixels: seven squares, each larger than the
    // hero's, so that the coil still reads at the size of a tab.
    const small = coilOf(svg);
    const large = coilOf(logoHtml());
    expect(small).toHaveLength(7);
    expectCoil(small);
    expect(small[0].side).toBeGreaterThan(large[0].side);
    expect(small.at(-1)!.side).toBeGreaterThan(large.at(-1)!.side);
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
