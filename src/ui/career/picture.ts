// The career picture: every game as one square, in the order the games were played, one row a
// month. A month with more games than fit in a line goes on over more lines, and a month with
// none is a thin empty row, so streaks, busy months and breaks all show. Pure geometry: the
// view draws it onto a canvas and asks it which game is under the pointer.

/** One line of squares: where it is drawn, the month it belongs to, and which games it holds. */
export interface Line {
  y: number;
  month: number;
  /** Place of its first game in the career's list, and how many games it holds. */
  first: number;
  n: number;
}

export interface Layout {
  /** Width and height in CSS pixels. */
  W: number;
  H: number;
  /** Side of a square, and the distance from one square to the next. */
  s: number;
  p: number;
  /** Where the first column of squares starts: the year labels go to its left. */
  x0: number;
  cols: number;
  lines: Line[];
  /** Months with no games: the middle of their row, for a faint rule. */
  empty: { y: number; month: number }[];
  /** A year label at the top of each year's rows. */
  years: { y: number; year: number }[];
  /** The top left corner of each game's square. */
  x: Float32Array;
  y: Float32Array;
}

/** Sides of a square to try, largest first. */
const SIZES = [16, 14, 12, 10, 8, 7, 6, 5, 4, 3, 2];
const gapOf = (s: number): number => (s >= 6 ? 2 : 1);

/** How tall the picture may grow before the squares are made smaller. */
export const maxHeight = (W: number): number => (W >= 700 ? 640 : 600);

/** Months are counted as year times 12 plus the month from 0. */
export const monthKey = (year: number, month: number): number => year * 12 + month;

/**
 * Lay the picture out. `months` holds each game's local month, in the order the games are
 * drawn, which is the order they ended: so it never decreases. `W` is the width of the box in
 * CSS pixels.
 */
export function layout(months: ArrayLike<number>, W: number): Layout | null {
  const n = months.length;
  if (!n || W < 120) return null;
  const counts: number[] = [];
  const m0 = months[0];
  const m1 = months[n - 1];
  for (let m = m0; m <= m1; m++) counts.push(0);
  for (let i = 0; i < n; i++) counts[months[i] - m0]++;
  const x0 = W >= 520 ? 48 : 40;
  const plot = W - x0;
  const limit = maxHeight(W);
  let chosen = SIZES[SIZES.length - 1];
  for (const s of SIZES) {
    if (height(counts, m0, s, plot) <= limit) {
      chosen = s;
      break;
    }
  }
  const s = chosen;
  const g = gapOf(s);
  const p = s + g;
  const cols = Math.max(1, Math.floor((plot + g) / p));
  const lines: Line[] = [];
  const empty: Layout['empty'] = [];
  const years: Layout['years'] = [];
  const x = new Float32Array(n);
  const y = new Float32Array(n);
  let top = 0;
  let first = 0;
  for (let k = 0; k < counts.length; k++) {
    const month = m0 + k;
    if (k > 0) top += month % 12 === 0 ? yearGap(p) : monthGap(s);
    if (k === 0 || month % 12 === 0) years.push({ y: top, year: Math.floor(month / 12) });
    const c = counts[k];
    if (!c) {
      const h = emptyRow(p);
      empty.push({ y: top + h / 2, month });
      top += h;
      continue;
    }
    for (let done = 0; done < c; done += cols) {
      const inLine = Math.min(cols, c - done);
      lines.push({ y: top, month, first: first + done, n: inLine });
      for (let j = 0; j < inLine; j++) {
        x[first + done + j] = x0 + j * p;
        y[first + done + j] = top;
      }
      top += p;
    }
    first += c;
  }
  return { W, H: Math.ceil(top - g), s, p, x0, cols, lines, empty, years, x, y };
}

const yearGap = (p: number): number => Math.max(4, Math.round(p / 2));
const emptyRow = (p: number): number => Math.max(3, Math.round(p / 2));
/** Space between one month and the next, so that a month that runs over several lines reads as one. */
const monthGap = (s: number): number => (s >= 4 ? 2 : 1);

function height(counts: readonly number[], m0: number, s: number, plot: number): number {
  const g = gapOf(s);
  const p = s + g;
  const cols = Math.max(1, Math.floor((plot + g) / p));
  let h = 0;
  for (let k = 0; k < counts.length; k++) {
    if (k > 0) h += (m0 + k) % 12 === 0 ? yearGap(p) : monthGap(s);
    h += counts[k] ? Math.ceil(counts[k] / cols) * p : emptyRow(p);
  }
  return h - g;
}

/** The game under a point, given in CSS pixels from the picture's top left corner, or -1. */
export function hit(L: Layout, px: number, py: number): number {
  const lines = L.lines;
  let lo = 0;
  let hi = lines.length - 1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    const line = lines[mid];
    if (py < line.y) hi = mid - 1;
    else if (py >= line.y + L.p) lo = mid + 1;
    else {
      const col = Math.floor((px - L.x0) / L.p);
      return col >= 0 && col < line.n ? line.first + col : -1;
    }
  }
  return -1;
}

/** The line a game is drawn in. */
export function lineOf(L: Layout, i: number): number {
  let lo = 0;
  let hi = L.lines.length - 1;
  while (lo < hi) {
    const mid = (lo + hi + 1) >> 1;
    if (L.lines[mid].first <= i) lo = mid;
    else hi = mid - 1;
  }
  return lo;
}

/**
 * Where a key moves the cursor from game `i`: one game along with the left and right arrows,
 * one line with the up and down arrows (to the same column, or the line's last game when it is
 * shorter), and to the first or last game with Home and End. -1 for any other key.
 */
export function step(L: Layout, i: number, key: string): number {
  const last = L.x.length - 1;
  if (key === 'ArrowRight') return Math.min(last, i + 1);
  if (key === 'ArrowLeft') return Math.max(0, i - 1);
  if (key === 'Home') return 0;
  if (key === 'End') return last;
  if (key === 'ArrowDown' || key === 'ArrowUp') {
    const li = lineOf(L, i);
    const to = L.lines[Math.min(L.lines.length - 1, Math.max(0, li + (key === 'ArrowDown' ? 1 : -1)))];
    return to.first + Math.min(to.n - 1, i - L.lines[li].first);
  }
  return -1;
}

export interface Paint {
  /** Fill colours for a loss, a draw and a win, by result times two. */
  fill: [string, string, string];
  /** The rule across an empty month, the year labels, and the page behind. */
  rule: string;
  label: string;
  bg: string;
  font: string;
  /** Games to show at full strength. The rest are faded. Null shows every game at full strength. */
  only: Uint8Array | null;
  /** The game with the keyboard's cursor, or -1. */
  cursor: number;
  /** How many games to draw, from the first: less than all while the picture fills in. */
  upTo: number;
  /** The cursor's ring. */
  ring: string;
}

/** The parts of a canvas context the picture uses, so a test can stand in for one. */
export type Ctx = Pick<
  CanvasRenderingContext2D,
  | 'clearRect'
  | 'fillRect'
  | 'strokeRect'
  | 'fillText'
  | 'beginPath'
  | 'rect'
  | 'fill'
  | 'setTransform'
  | 'fillStyle'
  | 'strokeStyle'
  | 'lineWidth'
  | 'font'
  | 'textBaseline'
  | 'globalAlpha'
>;

/** Draw the picture. `results` is each game's result: 0, 0.5 or 1. */
export function draw(ctx: Ctx, L: Layout, results: ArrayLike<number>, paint: Paint): void {
  ctx.clearRect(0, 0, L.W, L.H + 2);
  ctx.fillStyle = paint.label;
  ctx.font = paint.font;
  ctx.textBaseline = 'top';
  for (const yr of L.years) ctx.fillText(String(yr.year), 0, yr.y);
  ctx.fillStyle = paint.rule;
  for (const e of L.empty) ctx.fillRect(L.x0, Math.round(e.y), Math.min(L.W - L.x0, L.cols * L.p), 1);
  const upTo = Math.min(paint.upTo, results.length);
  for (const faded of [true, false]) {
    if (faded && !paint.only) continue;
    ctx.globalAlpha = faded ? 0.16 : 1;
    for (let res = 0; res < 3; res++) {
      ctx.fillStyle = paint.fill[res];
      ctx.beginPath();
      for (let i = 0; i < upTo; i++) {
        if (results[i] * 2 !== res) continue;
        if (paint.only && (paint.only[i] === 1) === faded) continue;
        ctx.rect(L.x[i], L.y[i], L.s, L.s);
      }
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  if (paint.cursor >= 0 && paint.cursor < upTo) {
    const i = paint.cursor;
    ctx.lineWidth = 2;
    ctx.strokeStyle = paint.bg;
    ctx.strokeRect(L.x[i] - 1, L.y[i] - 1, L.s + 2, L.s + 2);
    ctx.strokeStyle = paint.ring;
    ctx.strokeRect(L.x[i] - 3, L.y[i] - 3, L.s + 6, L.s + 6);
  }
}
