// The picture in the hero: a career drawn along the long diagonal of a chessboard, as the logo
// draws its line (logo.ts), with a small square for each game. The board is a real one, all 64
// squares of it, and lies tilted away from the reader, so the line gets smaller as it goes, leaves
// the board at its far corner and goes on for as long again.
// The career is made up on the spot from a fixed seed, so every visitor sees the same one, and the
// caption under it says so.
//
// It is laid down once, from the near corner to the end of the line, in about two seconds, and
// stops. A visitor who asks for less motion is shown it whole at once. It is drawn again, whole,
// when its box changes size.

/**
 * Wins are 1, draws 0.5, losses 0. A player who slowly gets better, and runs a little hot and cold.
 * The seed is one whose career on show does get better, each third of it scoring more than the last.
 */
export function madeUpCareer(games: number, seed = 20261203): number[] {
  let s = seed >>> 0;
  const next = (): number => {
    s = (Math.imul(s, 1664525) + 1013904223) >>> 0;
    return s / 4294967296;
  };
  const out: number[] = [];
  let last = 1;
  for (let i = 0; i < games; i++) {
    const p = 0.43 + (0.12 * i) / games + (last === 1 ? 0.05 : last === 0 ? -0.05 : 0);
    const r = next();
    last = r < 0.06 ? 0.5 : r < 0.06 + p ? 1 : 0;
    out.push(last);
  }
  return out;
}

/** The board's squares a side. */
const BOARD = 8;
/** How many squares long the line is: the board's long diagonal, and as many again past its far corner. */
const LINE = 2 * BOARD;
/** Each square of the line holds this many games a side: 64 in all, as the board has squares. */
const SIDE = BOARD;
export const GAMES = LINE * SIDE * SIDE;
/** A game's side, and the way from one game to the next, as parts of a square of the board. */
const GAME = 0.094;
const STEP = 0.113;
/** What is left between the games of a square and its edge. */
const EDGE = (1 - (SIDE - 1) * STEP - GAME) / 2;
/**
 * How fast the board gets smaller with distance: as fast as puts its two side corners in two
 * corners of the picture, and the last square of the line, whole, in a third.
 */
const TILT = (LINE - BOARD) / (BOARD * (LINE - 1));

/** A square of the board, or a game: its four corners in the picture. */
export interface Tile {
  corners: [number, number][];
  /** Its colour, by the stylesheet's name for it: a game is gold, and a square of the board light or dark. */
  colour: 'gold' | 'light' | 'dark';
  /** How strongly it is drawn: the board fades as it goes, and a win is twice as strong as a loss. */
  strength: number;
}

/**
 * The picture of a career in a box `size` wide, in the order it is laid down: for each square of
 * the line, the board's squares up to those that are as far away, and then its games, back and
 * forth across it from its near corner to its far one, so that each game lies beside the one before.
 */
export function longDiagonal(results: number[], size: number): Tile[] {
  /** Where a point of the board is in the picture: `u` squares along from its near corner, and `v` up. */
  const at = (u: number, v: number): [number, number] => {
    const k = (size * (1 + BOARD * TILT)) / BOARD / (1 + TILT * (u + v));
    return [u * k, size - v * k];
  };
  const out: Tile[] = [];
  const put = (u: number, v: number, side: number, colour: Tile['colour'], strength: number): void => {
    const corners = [at(u, v), at(u + side, v), at(u + side, v + side), at(u, v + side)];
    out.push({ corners, colour, strength });
  };
  let i = 0;
  for (let k = 0; k < LINE; k++) {
    // Two rows across the board, seen from the near corner. That corner, a1, is a dark square, and
    // so is every square an even number of steps along and up from it: the line's own are.
    for (const away of [2 * k - 1, 2 * k])
      for (let u = 0; u < BOARD; u++) {
        const v = away - u;
        if (v < 0 || v >= BOARD) continue;
        if (away % 2) put(u, v, 1, 'light', 0.7 - 0.018 * away);
        else put(u, v, 1, 'dark', 1 - 0.02 * away);
      }
    const near = k + EDGE;
    for (let d = 0; d < 2 * SIDE - 1; d++)
      for (let j = 0; j <= d; j++) {
        const a = d % 2 ? j : d - j;
        const b = d - a;
        if (a < SIDE && b < SIDE) put(near + a * STEP, near + b * STEP, GAME, 'gold', 0.5 + results[i++] / 2);
      }
  }
  return out;
}

/** Draw the picture into `canvas`, laying it down unless the visitor asks for less motion. */
export function drawHeroArt(canvas: HTMLCanvasElement, win: Window): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const results = madeUpCareer(GAMES);
  const css = win.getComputedStyle(canvas);
  const [gold, light, dark] = ['--gold', '--light', '--dark'].map((name) =>
    css.getPropertyValue(name).trim(),
  );
  const paint = { gold, light, dark };
  const still = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let side = 0;
  let tiles: Tile[] = [];
  let shown = 0;
  let started = 0;

  /** Tell the stylesheet how far the picture has got, on the figure it is in with its caption. */
  const say = (name: string): void => canvas.parentElement?.classList.add(name);

  const put = (from: number, to: number): void => {
    for (const { corners, colour, strength } of tiles.slice(from, to)) {
      // Without the stylesheet everything is black, and the line would be lost on the dark squares.
      if (colour === 'dark' && !dark) continue;
      ctx.fillStyle = paint[colour];
      ctx.globalAlpha = strength;
      ctx.beginPath();
      for (const [x, y] of corners) ctx.lineTo(x, y);
      ctx.fill();
    }
  };

  /** Fit the canvas to its box, a pixel of its own for each of the screen's. Setting its size clears it. */
  const size = (): boolean => {
    const pixels = Math.round(canvas.getBoundingClientRect().width * (win.devicePixelRatio || 1));
    if (!pixels || pixels === side) return false;
    canvas.width = canvas.height = side = pixels;
    tiles = longDiagonal(results, side);
    return true;
  };

  // The line goes at one speed, which the tilt makes slower to the eye the further away it is.
  const frame = (now: number): void => {
    if (!started) started = now;
    const upTo = Math.round(tiles.length * Math.min(1, (now - started) / 2200));
    put(shown, upTo);
    shown = upTo;
    if (shown < tiles.length) win.requestAnimationFrame(frame);
    // Every square is in: the light comes up where the line ends.
    else say('lit');
  };

  if (!size()) return;
  // The picture's place, with its caption, stays empty until there is a picture in it.
  say('on');
  if (still) {
    shown = tiles.length;
    put(0, shown);
    say('lit');
  } else win.requestAnimationFrame(frame);

  // A page without its stylesheet makes the canvas's box as wide as the canvas has pixels, and
  // fitting one to the other would make it grow at every change.
  if (gold)
    win.addEventListener('resize', () => {
      if (size()) put(0, shown);
    });
}
