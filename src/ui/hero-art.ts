// The picture in the hero: a career drawn as the logo is, one coil of squares, a game each, from
// the first in the middle to the latest, in gold, at the end. The career is made up on the spot
// from a fixed seed, so every visitor sees the same one, and the caption under it says so.
//
// It winds out once, in about two seconds, and stops. A visitor who asks for less motion is shown
// it whole at once. It is drawn again, whole, when its box changes size.

/** Wins are 1, draws 0.5, losses 0. A player who slowly gets better, and runs a little hot and cold. */
export function madeUpCareer(games: number, seed = 20261221): number[] {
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

/** Where each square goes: its centre, its side and its turn, in a box `size` wide. */
export interface Square {
  x: number;
  y: number;
  side: number;
  turn: number;
}

/**
 * The coil of `games` squares, fitted into a box `size` wide. The squares grow as the coil winds
 * out, and so does the space between its turns, so that it reads as one coil and not as rings.
 */
export function coil(games: number, size: number): Square[] {
  const out: Square[] = [];
  let th = 0;
  let r = 1.6;
  let edge = 0;
  for (let i = 0; i < games; i++) {
    const side = 0.5 + 1.5 * (i / games) ** 1.2;
    out.push({ x: r * Math.sin(th), y: -r * Math.cos(th), side, turn: th });
    edge = Math.max(edge, r + side);
    const step = (side * 1.3 + 0.25) / r;
    th += step;
    r += ((side * 2.3) / (2 * Math.PI)) * step;
  }
  const k = (size / 2 - 2) / edge;
  for (const q of out) {
    q.x = size / 2 + q.x * k;
    q.y = size / 2 + q.y * k;
    q.side *= k;
  }
  return out;
}

const GAMES = 420;

/** Draw the coil into `canvas`, winding it out unless the visitor asks for less motion. */
export function drawHeroArt(canvas: HTMLCanvasElement, win: Window): void {
  const ctx = canvas.getContext('2d');
  if (!ctx) return;
  const results = madeUpCareer(GAMES);
  const css = win.getComputedStyle(canvas);
  const colour = (name: string): string => css.getPropertyValue(name).trim();
  const paint = { 1: colour('--gold'), 0.5: colour('--draw-art'), 0: colour('--pale') } as Record<
    number,
    string
  >;
  const still = win.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
  let width = 0;
  let squares: Square[] = [];
  let shown = 0;
  let started = 0;

  const put = (from: number, to: number): void => {
    for (let i = from; i < to; i++) {
      const q = squares[i];
      const latest = i === GAMES - 1;
      const side = latest ? q.side * 1.6 : q.side;
      ctx.save();
      ctx.translate(q.x, q.y);
      ctx.rotate(q.turn);
      ctx.fillStyle = latest ? paint[1] : paint[results[i]];
      ctx.globalAlpha = latest ? 1 : (0.3 + 0.7 * (i / GAMES)) * (results[i] === 0 ? 0.6 : 1);
      ctx.fillRect(-side / 2, -side / 2, side, side);
      ctx.restore();
    }
  };

  // Said on the canvas once every square is in, for the pictures a pull request shows.
  const done = (): void => canvas.setAttribute('data-drawn', '1');

  const size = (): boolean => {
    const box = canvas.getBoundingClientRect();
    if (!box.width || Math.round(box.width) === width) return false;
    width = Math.round(box.width);
    const ratio = win.devicePixelRatio || 1;
    canvas.width = canvas.height = Math.round(width * ratio);
    ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
    squares = coil(GAMES, width);
    return true;
  };

  const frame = (now: number): void => {
    if (!started) started = now;
    const t = Math.min(1, (now - started) / 2200);
    const upTo = Math.round(GAMES * (1 - (1 - t) ** 3));
    put(shown, upTo);
    shown = upTo;
    if (shown < GAMES) win.requestAnimationFrame(frame);
    else done();
  };

  if (!size()) return;
  // The picture's place, with its caption, stays empty until there is a picture in it.
  canvas.parentElement?.classList.add('on');
  if (still) {
    put(0, GAMES);
    shown = GAMES;
    done();
  } else win.requestAnimationFrame(frame);

  win.addEventListener('resize', () => {
    if (!size()) return;
    ctx.clearRect(0, 0, width, width);
    put(0, shown);
  });
}
