// The logo and the picture in the hero: the new look of 21 December 2026, with the logo the owner
// chose on 22 December 2026, the long diagonal, and the picture redrawn to match it. Since
// 1 January 2027 both stand on a real chessboard, which the owner asked for: 64 squares, eight a side.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { drawHeroArt, GAMES, longDiagonal, madeUpCareer, type Tile } from '../../../src/ui/hero-art.ts';
import { diagonal, iconHref, LOGO_COLOURS, logoHtml } from '../../../src/ui/logo.ts';

/** What the squares of a chessboard are called, file by file: a1 is the near left corner, and h1 the near right. */
const SQUARES = [...'abcdefgh'].flatMap((file, u) =>
  [...'12345678'].map((rank, v) => ({ name: file + rank, u, v })),
);
/** On a real board a1 is a dark square, and so is every other square of the long diagonal from it, to h8. */
const isLight = (u: number, v: number): boolean => (u + v) % 2 === 1;

/** One thing the logo draws: its colour, and the rectangles it is made of, each its left, top, width and height. */
interface Shape {
  fill: string;
  rects: number[][];
}

/** What an SVG of the logo draws, in order: paths made of rectangles, and the line's squares. It holds nothing else. */
function shapesOf(svg: string): Shape[] {
  const [, inside] = /^<svg [^>]*>(.*)<\/svg>$/.exec(svg)!;
  const drawn =
    /<path fill="(#[0-9a-f]{6})"( fill-rule="evenodd")? d="([^"]+)"\/>|<g fill="(#[0-9a-f]{6})">(.*?)<\/g>/g;
  const found = [...inside.matchAll(drawn)];
  expect(found.map((m) => m[0]).join('')).toBe(inside);
  return found.map(([, path, evenOdd, d, line, squares]) => {
    const one = path
      ? /M([\d.]+) ([\d.]+)h([\d.]+)v([\d.]+)h-\3z/g
      : /<rect x="([\d.]+)" y="([\d.]+)" width="([\d.]+)" height="([\d.]+)"\/>/g;
    const rects = [...(d ?? squares).matchAll(one)];
    expect(rects.map((m) => m[0]).join('')).toBe(d ?? squares);
    // Rectangles that lie over each other fill what an odd number of them covers, as `seen` reads them.
    if (path && rects.length > 1) expect(evenOdd).toBeDefined();
    return { fill: path ?? line, rects: rects.map((m) => m.slice(1).map(Number)) };
  });
}

/** The colour a browser shows at a point of the logo: the last thing drawn over it, or none. */
const seen = (shapes: Shape[], x: number, y: number): string | undefined =>
  shapes
    .filter(
      ({ rects }) =>
        rects.filter(([left, top, w, h]) => x > left && x < left + w && y > top && y < top + h).length % 2,
    )
    .at(-1)?.fill;

/** The part of the logo's drawing that an SVG shows: its left, top, width and height. */
const viewOf = (svg: string): number[] => /viewBox="([^"]+)"/.exec(svg)![1].split(' ').map(Number);

describe('the logo', () => {
  const { gold, light, dark } = LOGO_COLOURS;
  const svg = logoHtml();
  const [, , BOX] = viewOf(svg);
  /** A square of the board is this many units of the drawing a side. */
  const SQUARE = 4;

  it('stands on a real chessboard: 64 squares, eight a side, h1 and a8 light, and the long diagonal from a1 to h8 in gold', () => {
    const shapes = shapesOf(svg);
    const colours = SQUARES.map(({ name, u, v }) => {
      // The board is in the bottom left corner of the box.
      const [left, top] = [u * SQUARE, BOX - (v + 1) * SQUARE];
      // One colour from edge to edge.
      const found = [0.01, 2, 3.99].flatMap((x) =>
        [0.01, 2, 3.99].map((y) => seen(shapes, left + x, top + y)),
      );
      expect(new Set(found).size, name).toBe(1);
      expect(found[0], name).toBe(u === v ? gold : isLight(u, v) ? light : dark);
      return found[0];
    });
    const count = (colour: string): number => colours.filter((c) => c === colour).length;
    expect([count(light), count(dark), count(gold)]).toEqual([32, 24, 8]);
    const at = (name: string): string | undefined => colours[SQUARES.findIndex((q) => q.name === name)];
    expect(['h1', 'a8', 'a1', 'h8'].map(at)).toEqual([light, light, gold, gold]);
    // And the board ends there: beyond it is the hero, but for the line.
    for (let i = 0.5; i < 8 * SQUARE; i++) {
      expect(seen(shapes, i, BOX - 8 * SQUARE - 0.5)).toBeUndefined();
      expect(seen(shapes, 8 * SQUARE + 0.5, BOX - i)).toBeUndefined();
    }
  });

  it("is the long diagonal: the board's eight squares from corner to corner, and five more past the corner, each smaller, climbing on the same line", () => {
    const line = diagonal();
    expect(line).toHaveLength(13);
    line.slice(0, 8).forEach((q, file) => {
      expect(q).toEqual({ x: file * SQUARE, y: BOX - (file + 1) * SQUARE, side: SQUARE });
    });
    // Past the corner, each is smaller than the one before, and further up and to the right, with
    // a space between the two.
    for (let i = 8; i < line.length; i++) {
      expect(line[i].side).toBeLessThan(line[i - 1].side);
      expect(line[i].x).toBeGreaterThan(line[i - 1].x + line[i - 1].side);
      expect(line[i].y + line[i].side).toBeLessThan(line[i - 1].y);
    }
    // Every one lies on the one diagonal, from the box's bottom left corner up, and inside the box.
    for (const { x, y, side } of line) {
      expect(x + y + side).toBe(BOX);
      expect(Math.min(x, y)).toBeGreaterThanOrEqual(0);
      expect(x + side).toBeLessThan(BOX);
    }
    // It is drawn as it was worked out, last and in the order it climbs, each square an element of
    // its own, so that the stylesheet can bring them in one after another
    // (tests/characterisation/static.test.ts).
    expect(shapesOf(svg).at(-1)).toEqual({
      fill: gold,
      rects: line.map(({ x, y, side }) => [x, y, side, side]),
    });
  });

  it('is drawn for the page at the size the stylesheet gives it, a unit to a pixel, so that the edges of its squares are sharp, and hidden from screen readers, whom the name beside it tells', () => {
    const [, width, height] = /\n\.brand \.logo\{width:(\d+)px;height:(\d+)px;/.exec(
      readFileSync(fileURLToPath(new URL('../../../src/styles.css', import.meta.url)), 'utf8'),
    )!;
    expect(
      svg.startsWith(
        `<svg class="logo" width="${width}" height="${height}" aria-hidden="true" viewBox="0 0 ${width} ${height}">`,
      ),
    ).toBe(true);
  });

  it("is the browser's icon too, as an address: the board alone, from edge to edge, two whole pixels to a square in a tab, where it is 16 pixels a side", () => {
    const href = iconHref();
    expect(href.startsWith('data:image/svg+xml,')).toBe(true);
    const icon = decodeURIComponent(href.slice('data:image/svg+xml,'.length)).replace(/'/g, '"');
    expect(icon).toContain('xmlns="http://www.w3.org/2000/svg"');
    // It shows the board and nothing around it, eight squares across and eight up.
    expect(viewOf(icon)).toEqual([0, BOX - 8 * SQUARE, 8 * SQUARE, 8 * SQUARE]);
    expect((SQUARE * 16) / viewOf(icon)[2]).toBe(2);
    // The same drawing as the page's, less the squares of the line that are past the corner.
    const drawing = shapesOf(svg);
    const line = drawing.pop()!;
    expect(shapesOf(icon)).toEqual([...drawing, { fill: gold, rects: line.rects.slice(0, 8) }]);
    // Nothing in the address that would end the attribute it is written in, or start a tag.
    expect(href).not.toMatch(/["<>#]/);
  });
});

describe('the picture in the hero', () => {
  it('is the same made-up career for every visitor: wins, draws and losses, getting better as it goes', () => {
    const one = madeUpCareer(GAMES);
    expect(madeUpCareer(GAMES)).toEqual(one);
    expect(new Set(one)).toEqual(new Set([0, 0.5, 1]));
    // About six games in a hundred are draws.
    const draws = one.filter((r) => r === 0.5).length / GAMES;
    expect(draws).toBeGreaterThan(0.04);
    expect(draws).toBeLessThan(0.08);
    // Each third of the career on show scores more than the one before.
    const third = Math.floor(GAMES / 3);
    const [first, second, last] = [0, 1, 2].map((i) =>
      one.slice(i * third, (i + 1) * third).reduce((a, b) => a + b, 0),
    );
    expect(second).toBeGreaterThan(first);
    expect(last).toBeGreaterThan(second);
  });

  /** The picture is a chessboard and a line of 16 of its squares, 64 games in each. */
  const SIZE = 400;
  const LINE = 16;
  const EACH = 64;
  const career = madeUpCareer(GAMES);
  const picture = longDiagonal(career, SIZE);
  const games = picture.filter((t) => t.colour === 'gold');
  const board = picture.filter((t) => t.colour !== 'gold');

  /**
   * Where a tile lies on the board, with the tilt undone: how many squares along from the board's
   * near corner, and how many up, for each of its corners. The tilt is worked out here from what
   * it is for: the board's two side corners are in two corners of the picture, and the last square
   * of the line is in a third, its outer corners on the picture's edges.
   */
  const flat = (t: Tile): [number, number][] => {
    // A point s squares away (along and up together) is drawn 1 + tilt * s times smaller. The
    // side corner, 8 along, is drawn SIZE along, and so is the outer corner of the last square,
    // 16 along and 15 up.
    const tilt = 1 / 15;
    const near = (SIZE * (1 + 8 * tilt)) / 8;
    expect((LINE * near) / (1 + (2 * LINE - 1) * tilt)).toBeCloseTo(SIZE, 9);
    return t.corners.map(([x, y]) => {
      const up = SIZE - y;
      const away = (x + up) / (near - tilt * (x + up));
      const small = 1 + tilt * away;
      return [(x * small) / near, (up * small) / near];
    });
  };

  it('is a real chessboard tilted away, all of it inside its box: 64 squares, eight a side, h1 and a8 light', () => {
    for (const { corners } of picture)
      for (const [x, y] of corners) {
        expect(Math.min(x, y)).toBeGreaterThanOrEqual(-1e-9);
        expect(Math.max(x, y)).toBeLessThanOrEqual(SIZE + 1e-9);
      }
    const squares = board.map((t) => {
      const [[u, v], ...rest] = flat(t);
      // A whole square of the board, its corners in order round it.
      const [[a, b], [c, d], [e, f]] = rest;
      [a - u - 1, b - v, c - u - 1, d - v - 1, e - u, f - v - 1].forEach((n) => expect(n).toBeCloseTo(0, 6));
      return `${Math.round(u)},${Math.round(v)} ${t.colour}`;
    });
    // Every square of a board, once, in its own colour.
    const expected = SQUARES.map(({ u, v }) => `${u},${v} ${isLight(u, v) ? 'light' : 'dark'}`);
    expect(expected).toHaveLength(64);
    expect([...squares].sort()).toEqual(expected.sort());
    // The dark corner, a1, is nearest, at the bottom left. The light corners h1 and a8 are the
    // picture's bottom right and top left.
    const corner = (u: number, v: number, which: number): number[] =>
      board[squares.findIndex((q) => q.startsWith(`${u},${v} `))].corners[which].map((n) => Math.round(n));
    expect([corner(0, 0, 0), corner(7, 0, 1), corner(0, 7, 3)]).toEqual([
      [0, SIZE],
      [SIZE, SIZE],
      [0, 0],
    ]);
    // Each colour fainter the further away, and never gone.
    for (const colour of ['light', 'dark']) {
      const strengths = board.filter((t) => t.colour === colour).map((t) => t.strength);
      for (let i = 1; i < strengths.length; i++) expect(strengths[i]).toBeLessThanOrEqual(strengths[i - 1]);
      expect(strengths[0]).toBeGreaterThan(strengths.at(-1)!);
      expect(strengths.at(-1)!).toBeGreaterThan(0.4);
    }
  });

  it('runs the career up the long diagonal and on past its far corner, 64 games to a square, each game beside the one before', () => {
    expect(games).toHaveLength(LINE * EACH);
    const middles = games.map((t) => {
      const at = flat(t);
      return [0, 1].map((i) => at.reduce((sum, c) => sum + c[i], 0) / 4);
    });
    for (let k = 0; k < LINE; k++) {
      const here = games.slice(EACH * k, EACH * (k + 1));
      // Inside the square it belongs to, clear of its edges, and none over another.
      const corners = here.flatMap(flat);
      for (const c of corners)
        for (const n of c) {
          expect(n).toBeGreaterThan(k + 0.05);
          expect(n).toBeLessThan(k + 0.95);
        }
      const places = middles.slice(EACH * k, EACH * (k + 1));
      expect(new Set(places.map(([u, v]) => `${u.toFixed(3)},${v.toFixed(3)}`)).size).toBe(EACH);
      const step = Math.abs(places[1][0] - places[0][0]) + Math.abs(places[1][1] - places[0][1]);
      const [[u], [w]] = flat(here[0]);
      expect(w - u).toBeLessThan(step);
      // Back and forth from the near corner to the far one: along, up, or one of each, never further.
      for (let i = 1; i < EACH; i++)
        for (const n of [0, 1]) expect(Math.abs(places[i][n] - places[i - 1][n])).toBeLessThan(step * 1.01);
      const sums = places.map(([a, b]) => a + b);
      for (let i = 1; i < EACH; i++) expect(sums[i]).toBeGreaterThan(sums[i - 1] - 1e-6);
    }
    // In the picture, each square of the line is further up and to the right than the one before,
    // and smaller, and the last game is at the top right corner.
    const box = (k: number): number[] => {
      const all = games.slice(EACH * k, EACH * (k + 1)).flatMap((t) => t.corners);
      const [xs, ys] = [all.map((c) => c[0]), all.map((c) => c[1])];
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    };
    for (let k = 1; k < LINE; k++) {
      const [left, right, top, bottom] = box(k);
      const [l, r, t, b] = box(k - 1);
      expect(left).toBeGreaterThan(l);
      expect(right).toBeGreaterThan(r);
      expect(top).toBeLessThan(t);
      expect(bottom).toBeLessThan(b);
      expect(right - left).toBeLessThan(r - l);
    }
    expect(box(LINE - 1)[1]).toBeGreaterThan(SIZE - 3);
    expect(box(LINE - 1)[2]).toBeLessThan(3);
  });

  it('draws a win at full strength, a draw at three quarters and a loss at half, in the order of the career', () => {
    const strength: Record<number, number> = { 1: 1, 0.5: 0.75, 0: 0.5 };
    expect(games.map((t) => t.strength)).toEqual(career.map((r) => strength[r]));
  });

  it('lays the board down with the line: no square of it before the line is almost as far', () => {
    let k = -1;
    let laid = 0;
    for (const t of picture) {
      if (t.colour === 'gold') {
        k = Math.floor(laid++ / EACH);
        continue;
      }
      const [[u, v]] = flat(t);
      // The square of the line that comes next is as far away as this square of the board, when it
      // is a dark one as the line's are, or one step further, when it is a light one.
      expect(Math.round(u + v)).toBe(2 * (k + 1) - (t.colour === 'light' ? 1 : 0));
    }
  });

  /** A canvas in a box 400 wide, and a window, that record what is drawn and what is asked of them. */
  function fakes(reduce: boolean, stylesheet = true) {
    /** What is on the canvas: each thing's colour, how strongly it was filled, and its corners. */
    const drawn: { colour: string; strength: number; corners: number[][] }[] = [];
    const frames: ((t: number) => void)[] = [];
    const resizes: (() => void)[] = [];
    let path: number[][] = [];
    const ctx = {
      beginPath() {
        path = [];
      },
      lineTo(...to: number[]) {
        path.push(to);
      },
      fill() {
        drawn.push({ colour: ctx.fillStyle, strength: ctx.globalAlpha, corners: path });
      },
      fillStyle: '',
      globalAlpha: 1,
    };
    /** The classes given to the figure the canvas is in. */
    const figure: string[] = [];
    const box = { width: SIZE };
    let pixels = 0;
    const canvas = {
      parentElement: { classList: { add: (name: string) => figure.push(name) } },
      get width() {
        return pixels;
      },
      // As in a browser, a canvas given a size is cleared.
      set width(to: number) {
        pixels = to;
        drawn.length = 0;
      },
      height: 0,
      getContext: () => ctx,
      getBoundingClientRect: () => box,
    };
    const win = {
      devicePixelRatio: 2,
      matchMedia: (q: string) => ({ matches: reduce && q === '(prefers-reduced-motion: reduce)' }),
      getComputedStyle: () => ({
        getPropertyValue: (name: string) => (stylesheet ? ` var(${name})` : ''),
      }),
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
      figure,
      box,
      win,
      draw: () => drawHeroArt(canvas as unknown as HTMLCanvasElement, win as unknown as Window),
    };
  }

  /** What the tests above read, `pixels` wide, each thing in the stylesheet's colour of its name. */
  const whole = (pixels: number) =>
    longDiagonal(career, pixels).map(({ corners, colour, strength }) => ({
      colour: `var(--${colour})`,
      strength,
      corners,
    }));

  it('is drawn whole at once, with nothing moving, for a visitor who asks for less motion', () => {
    const f = fakes(true);
    f.draw();
    // A box 400 wide on a screen of two pixels to one is 800 pixels, and the picture fills them.
    expect([f.canvas.width, f.canvas.height]).toEqual([800, 800]);
    expect(f.drawn).toEqual(whole(800));
    expect(f.frames).toHaveLength(0);
    // The figure is shown, and the light where the line ends with it.
    expect(f.figure).toEqual(['on', 'lit']);
  });

  it('is otherwise laid down at one speed over about two seconds, and the light comes up only then', () => {
    const f = fakes(false);
    f.draw();
    expect(f.drawn).toHaveLength(0);
    let t = 1000;
    let steps = 0;
    while (f.frames.length) {
      // Shown from the first square, and lit only once the last is in, however long the browser
      // takes to ask for a frame: it asks for none in a tab that is out of sight.
      expect(f.figure).toEqual(['on']);
      const next = f.frames.shift()!;
      next(t);
      t += 16;
      steps++;
      // Half of it after half the time.
      if (steps === 69) expect(f.drawn.length / picture.length).toBeCloseTo(0.5, 1);
      expect(steps).toBeLessThan(400);
    }
    // Each square once, in order.
    expect(f.drawn).toEqual(whole(800));
    expect(f.figure).toEqual(['on', 'lit']);
    // About two seconds of frames, at 60 a second.
    expect(steps).toBeGreaterThan(120);
    expect(steps).toBeLessThan(150);
  });

  it('is drawn again when its box changes width or the visitor zooms, and not when neither does', () => {
    const f = fakes(true);
    f.draw();
    expect(f.resizes).toHaveLength(1);
    const [resized] = f.resizes;
    f.drawn.length = 0;
    resized();
    expect(f.drawn).toHaveLength(0);
    f.box.width = 300;
    resized();
    expect(f.drawn).toEqual(whole(600));
    // Zoomed in, the box can keep its width and have more of the screen's pixels.
    f.win.devicePixelRatio = 3;
    resized();
    expect([f.canvas.width, f.canvas.height]).toEqual([900, 900]);
    expect(f.drawn).toEqual(whole(900));
  });

  it('is drawn again as far as it has got when its box changes while it is being laid down, and goes on from there', () => {
    const f = fakes(false);
    f.draw();
    let t = 1000;
    for (let i = 0; i < 40; i++, t += 16) f.frames.shift()!(t);
    const { length } = f.drawn;
    expect(length).toBeGreaterThan(50);
    expect(length).toBeLessThan(picture.length / 2);
    f.box.width = 300;
    f.resizes[0]();
    expect(f.drawn).toEqual(whole(600).slice(0, length));
    for (; f.frames.length; t += 16) f.frames.shift()!(t);
    expect(f.drawn).toEqual(whole(600));
  });

  it('draws nothing in a box with no width, and keeps what is drawn when the hero is folded away', () => {
    const f = fakes(true);
    f.box.width = 0;
    f.draw();
    expect(f.drawn).toHaveLength(0);
    expect(f.figure).toEqual([]);
    const g = fakes(true);
    g.draw();
    g.box.width = 0;
    g.resizes[0]();
    expect(g.canvas.width).toBe(800);
    expect(g.drawn).toEqual(whole(800));
  });

  it('keeps the size it was drawn at on a page without its stylesheet, where its box is as wide as it has pixels and each change would make it grow, and leaves out the dark squares, where the line would be black on black', () => {
    const f = fakes(true, false);
    f.draw();
    expect(f.drawn.map((d) => d.corners)).toEqual(
      longDiagonal(career, 800)
        .filter((t) => t.colour !== 'dark')
        .map((t) => t.corners),
    );
    expect(f.resizes).toHaveLength(0);
  });
});
