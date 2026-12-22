// The logo and the picture in the hero: the new look of 21 December 2026, with the logo the owner
// chose on 22 December 2026, the long diagonal, and the picture redrawn to match it.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { drawHeroArt, GAMES, longDiagonal, madeUpCareer, type Tile } from '../../../src/ui/hero-art.ts';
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
  it('is the same made-up career for every visitor: wins, draws and losses, getting better as it goes', () => {
    const one = madeUpCareer(GAMES);
    expect(madeUpCareer(GAMES)).toEqual(one);
    expect(new Set(one)).toEqual(new Set([0, 0.5, 1]));
    const draws = one.filter((r) => r === 0.5).length;
    expect(draws).toBeGreaterThan(10);
    expect(draws).toBeLessThan(60);
    // Each third of the career on show scores more than the one before.
    const third = GAMES / 3;
    const [first, second, last] = [0, 1, 2].map((i) =>
      one.slice(i * third, (i + 1) * third).reduce((a, b) => a + b, 0),
    );
    expect(second).toBeGreaterThan(first);
    expect(last).toBeGreaterThan(second);
  });

  /** The picture is a chessboard and a line of 18 of its squares, 25 games in each. */
  const SIZE = 400;
  const career = madeUpCareer(GAMES);
  const picture = longDiagonal(career, SIZE);
  const games = picture.filter((t) => t.game);
  const board = picture.filter((t) => !t.game);

  /**
   * Where a tile lies on the board, with the tilt undone: how many squares along from the board's
   * near corner, and how many up, for each of its corners. The tilt is worked out here from what
   * it is for: the board's two side corners are in two corners of the picture, and the last square
   * of the line is in a third, its outer corners on the picture's edges.
   */
  const flat = (t: Tile): [number, number][] => {
    // A point s squares away (along and up together) is drawn 1 + tilt * s times smaller. The
    // side corner, 8 along, is drawn SIZE along, and so is the outer corner of the last square,
    // 18 along and 17 up.
    const tilt = 10 / 136;
    const near = (SIZE * (1 + 8 * tilt)) / 8;
    expect((18 * near) / (1 + 35 * tilt)).toBeCloseTo(SIZE, 9);
    return t.corners.map(([x, y]) => {
      const up = SIZE - y;
      const away = (x + up) / (near - tilt * (x + up));
      const small = 1 + tilt * away;
      return [(x * small) / near, (up * small) / near];
    });
  };

  it("is a chessboard tilted away, all of it inside its box: the squares of the long diagonal's colour, but for the long diagonal, which the line takes", () => {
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
      return `${Math.round(u)},${Math.round(v)}`;
    });
    const expected = [];
    for (let u = 0; u < 8; u++)
      for (let v = 0; v < 8; v++) if ((u + v) % 2 === 0 && u !== v) expected.push(`${u},${v}`);
    expect(expected).toHaveLength(24);
    expect([...squares].sort()).toEqual(expected.sort());
    // Fainter the further away, and never gone.
    const strengths = board.map((t) => t.strength);
    expect(strengths[0]).toBeGreaterThan(strengths.at(-1)!);
    expect(strengths.at(-1)!).toBeGreaterThan(0.4);
  });

  it('runs the career up the long diagonal and on past its far corner, 25 games to a square, each game beside the one before', () => {
    expect(games).toHaveLength(18 * 25);
    const middles = games.map((t) => {
      const at = flat(t);
      return [0, 1].map((i) => at.reduce((sum, c) => sum + c[i], 0) / 4);
    });
    for (let k = 0; k < 18; k++) {
      const here = games.slice(25 * k, 25 * (k + 1));
      // Inside the square it belongs to, clear of its edges, and none over another.
      const corners = here.flatMap(flat);
      for (const c of corners)
        for (const n of c) {
          expect(n).toBeGreaterThan(k + 0.05);
          expect(n).toBeLessThan(k + 0.95);
        }
      const places = middles.slice(25 * k, 25 * (k + 1));
      expect(new Set(places.map(([u, v]) => `${u.toFixed(3)},${v.toFixed(3)}`)).size).toBe(25);
      const step = Math.abs(places[1][0] - places[0][0]) + Math.abs(places[1][1] - places[0][1]);
      const [[u], [w]] = flat(here[0]);
      expect(w - u).toBeLessThan(step);
      // Back and forth from the near corner to the far one: along, up, or one of each, never further.
      for (let i = 1; i < 25; i++)
        for (const n of [0, 1]) expect(Math.abs(places[i][n] - places[i - 1][n])).toBeLessThan(step * 1.01);
      const sums = places.map(([a, b]) => a + b);
      for (let i = 1; i < 25; i++) expect(sums[i]).toBeGreaterThan(sums[i - 1] - 1e-6);
    }
    // In the picture, each square of the line is further up and to the right than the one before,
    // and smaller, and the last game is at the top right corner.
    const box = (k: number): number[] => {
      const all = games.slice(25 * k, 25 * (k + 1)).flatMap((t) => t.corners);
      const [xs, ys] = [all.map((c) => c[0]), all.map((c) => c[1])];
      return [Math.min(...xs), Math.max(...xs), Math.min(...ys), Math.max(...ys)];
    };
    for (let k = 1; k < 18; k++) {
      const [left, right, top, bottom] = box(k);
      const [l, r, t, b] = box(k - 1);
      expect(left).toBeGreaterThan(l);
      expect(right).toBeGreaterThan(r);
      expect(top).toBeLessThan(t);
      expect(bottom).toBeLessThan(b);
      expect(right - left).toBeLessThan(r - l);
    }
    expect(box(17)[1]).toBeGreaterThan(SIZE - 3);
    expect(box(17)[2]).toBeLessThan(3);
  });

  it('draws a win at full strength, a draw at three quarters and a loss at half, in the order of the career', () => {
    const strength: Record<number, number> = { 1: 1, 0.5: 0.75, 0: 0.5 };
    expect(games.map((t) => t.strength)).toEqual(career.map((r) => strength[r]));
  });

  it('lays the board down with the line: no square of it before the line is as far', () => {
    let k = -1;
    let seen = 0;
    for (const t of picture) {
      if (t.game) {
        k = Math.floor(seen++ / 25);
        continue;
      }
      const [[u, v]] = flat(t);
      // The square of the line that comes next is as far away as this square of the board.
      expect(Math.round(u + v)).toBe(2 * (k + 1));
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

  /** What the tests above read, `pixels` wide, with the games in gold and the board in its blue. */
  const whole = (pixels: number) =>
    longDiagonal(career, pixels).map(({ corners, game, strength }) => ({
      colour: game ? 'var(--gold)' : 'var(--board)',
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

  it('keeps the size it was drawn at on a page without its stylesheet, where its box is as wide as it has pixels and each change would make it grow', () => {
    const f = fakes(true, false);
    f.draw();
    expect(f.drawn).toHaveLength(picture.length);
    expect(f.resizes).toHaveLength(0);
  });
});
