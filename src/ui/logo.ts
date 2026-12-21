// The logo: the coil. Every game a square, wound into one spiral from the first game, in the
// middle, to the latest, in gold, at the end. The owner chose it on 21 December 2026, for now:
// the logo is drawn here and nowhere else, so another mark is this one file. It never changes, so
// the build writes it into the page (tools/page.ts), as the lockup in the hero and as the
// browser's icon. Its colours are the stylesheet's night blue, gold and pale blue, and a test
// holds the two to the same colours (tests/characterisation/static.test.ts).

/** The night blue, the gold and the pale blue, as `--brand`, `--gold` and the hero's `--pale`. */
export const LOGO_COLOURS = { night: '#141a3a', gold: '#f5b83d', pale: '#c9d1f5' } as const;
const { night: NIGHT, gold: GOLD, pale: PALE } = LOGO_COLOURS;

/** A coil of squares in a 64 by 64 box: where it starts, how fast it widens, and its squares. */
interface Coil {
  /** The radius at angle 0, and how much it grows for each radian turned. */
  a: number;
  b: number;
  /** The angle of the first square. */
  from: number;
  /** The first square's side, and how much each one after it grows. */
  size: number;
  grow: number;
  /** The space between two squares along the coil. */
  gap: number;
  /** The coil stops before its radius passes this. */
  out: number;
}

/**
 * The coil as the owner was shown it, for the lockup in the hero: twelve squares, a little more
 * than one turn.
 */
const LARGE: Coil = { a: 3, b: 2.8, from: 0.8, size: 4, grow: 0.38, gap: 1.3, out: 23.5 };

/**
 * Its small cut, for the browser's tab, as the owner was shown it at 16 pixels: seven larger
 * squares, where twelve would be a ring of dots at that size.
 */
const SMALL: Coil = { a: 2.2, b: 3.5, from: 1.5, size: 6.4, grow: 0.55, gap: 1.9, out: 24 };

/** The width of the stroke that rounds each square's corners: each square is drawn that much smaller. */
const ROUND = 1.6;

const n = (v: number): string => String(Math.round(v * 10) / 10);

/**
 * The squares of a coil, as the path data of the gold ones and of the pale ones. They alternate,
 * counting back from the last, which is gold. Each square is turned with the coil, and the coil
 * is moved so that the box around it, its rounded edges included, sits in the middle of the 64.
 */
function coilPaths(c: Coil): { gold: string; pale: string } {
  const squares: number[][][] = [];
  for (let th = c.from, i = 0; ; i++) {
    const r = c.a + c.b * th;
    if (r > c.out) break;
    const side = c.size + c.grow * i;
    const x = 32 + r * Math.sin(th);
    const y = 32.5 - r * Math.cos(th);
    const h = (side - ROUND) / 2;
    const [cos, sin] = [Math.cos(th), Math.sin(th)];
    squares.push(
      [
        [-h, -h],
        [h, -h],
        [h, h],
        [-h, h],
      ].map(([u, v]) => [x + u * cos - v * sin, y + u * sin + v * cos]),
    );
    th += (side * 1.12 + c.gap) / r;
  }
  const corners = ([] as number[][]).concat(...squares);
  const xs = corners.map((p) => p[0]);
  const ys = corners.map((p) => p[1]);
  const dx = 32 - (Math.min(...xs) + Math.max(...xs)) / 2;
  const dy = 32 - (Math.min(...ys) + Math.max(...ys)) / 2;
  const d = squares.map((q) => `M${q.map(([x, y]) => `${n(x + dx)} ${n(y + dy)}`).join('L')}Z`);
  const last = d.length - 1;
  return {
    gold: d.filter((_, i) => (last - i) % 2 === 0).join(''),
    pale: d.filter((_, i) => (last - i) % 2 === 1).join(''),
  };
}

function svg(c: Coil, tile: boolean, attributes: string): string {
  const { gold, pale } = coilPaths(c);
  return (
    `<svg ${attributes}viewBox="0 0 64 64">` +
    (tile ? `<rect width="64" height="64" rx="15" fill="${NIGHT}"/>` : '') +
    `<g stroke-width="${ROUND}" stroke-linejoin="round">` +
    `<path fill="${PALE}" stroke="${PALE}" d="${pale}"/>` +
    `<path fill="${GOLD}" stroke="${GOLD}" d="${gold}"/></g></svg>`
  );
}

/**
 * The coil for the page, on the hero's night blue, which is its tile. Its size is written in, as
 * the stylesheet sets it, so that a page whose stylesheet did not arrive does not draw it as wide
 * as the hero. Screen readers pass it by: the name beside it says it.
 */
export function logoHtml(): string {
  return svg(LARGE, false, 'class="logo" width="44" height="44" aria-hidden="true" ');
}

/** The browser's icon: the small cut of the coil on its night-blue tile, as an address. */
export function iconHref(): string {
  const xml = svg(SMALL, true, `xmlns="http://www.w3.org/2000/svg" `);
  return 'data:image/svg+xml,' + xml.replace(/"/g, "'").replace(/[<>#]/g, (ch) => encodeURIComponent(ch));
}
