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

/** The gold and the pale squares of an SVG the logo wrote, in the order of the coil. */
function coilOf(svg: string): { colour: string; centre: number[]; side: number }[] {
  const paths = [...svg.matchAll(/<path fill="(#[0-9a-f]{6})" stroke="\1" d="([^"]+)"\/>/g)];
  expect(paths).toHaveLength(2);
  const all = paths.flatMap(([, colour, d]) =>
    squaresOf(d).map((q) => ({ colour, centre: centre(q), side: side(q) })),
  );
  // Along the coil, each square is further from the middle than the one before.
  const r = (c: number[]): number => Math.hypot(c[0] - 32, c[1] - 32.5);
  return all.sort((a, b) => r(a.centre) - r(b.centre));
}

describe('the logo', () => {
  it('is a coil of squares that grow as it winds out, every other one gold, ending on gold', () => {
    const squares = coilOf(logoHtml());
    expect(squares.length).toBeGreaterThanOrEqual(6);
    for (let i = 1; i < squares.length; i++) {
      expect(squares[i].side).toBeGreaterThan(squares[i - 1].side);
      expect(squares[i].colour).not.toBe(squares[i - 1].colour);
    }
    expect(squares.at(-1)!.colour).toBe('#f5b83d');
    // Every square inside the 64 by 64 box.
    for (const q of squares)
      for (const v of q.centre) expect(v - q.side / 2 > 0 && v + q.side / 2 < 64).toBe(true);
  });

  it('is drawn for the page without its tile, which is the hero, and hidden from screen readers, whom the name beside it tells', () => {
    const svg = logoHtml();
    expect(svg.startsWith('<svg class="logo" aria-hidden="true" viewBox="0 0 64 64">')).toBe(true);
    expect(svg).not.toContain('<rect');
  });

  it("is the browser's icon too, on its night-blue tile, as an address", () => {
    const href = iconHref();
    expect(href.startsWith('data:image/svg+xml,')).toBe(true);
    const svg = decodeURIComponent(href.slice('data:image/svg+xml,'.length)).replace(/'/g, '"');
    expect(svg).toContain('xmlns="http://www.w3.org/2000/svg"');
    expect(svg).toContain('<rect width="64" height="64" rx="15" fill="#141a3a"/>');
    // The same coil as the page's.
    expect(coilOf(svg)).toEqual(coilOf(logoHtml()));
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
    // Only what is filled is counted: where it goes is the coil's, tested above.
    const nothing = (): void => undefined;
    const ctx = {
      save: nothing,
      restore: nothing,
      translate: nothing,
      rotate: nothing,
      setTransform: nothing,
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
    const canvas = {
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
      canvas,
      said,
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
    // At the page's own pixels: a box 400 wide on a screen of two pixels to one.
    expect(f.canvas.width).toBe(800);
    expect(f.canvas.height).toBe(800);
  });

  it('otherwise winds out over about two seconds, and then stops asking for frames', () => {
    const f = fakes(false);
    f.draw();
    expect(f.drawn).toHaveLength(0);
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
  });

  it('draws nothing in a box with no width, as when the hero is folded away', () => {
    const f = fakes(true, 0);
    f.draw();
    expect(f.drawn).toHaveLength(0);
    expect(f.said.has('data-drawn')).toBe(false);
  });
});
