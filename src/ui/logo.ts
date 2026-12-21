// The logo: the coil. Every game a square, wound into one spiral from the first game, in the
// middle, to the latest, in gold, at the end. The owner chose it on 21 December 2026, for now:
// the logo is drawn here and nowhere else, so another is one edit. It never changes, so the build
// writes it into the page (tools/page.ts), as the lockup in the hero and as the browser's icon.

const NIGHT = '#141a3a';
const GOLD = '#f5b83d';
const PALE = '#c9d1f5';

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
 * The coil. The owner was shown one with 17 squares, which is lovely large but turns to a ring of
 * dots at the size of a browser's tab, so the logo is drawn as its small cut everywhere: 7 larger
 * squares, which keep the spiral at 16 pixels.
 */
const COIL: Coil = { a: 2.2, b: 3.5, from: 1.5, size: 6.4, grow: 0.55, gap: 1.9, out: 24 };

/** The width of the stroke that rounds each square's corners: each square is drawn that much smaller. */
const ROUND = 1.6;

const n = (v: number): string => String(Math.round(v * 10) / 10);

/**
 * The squares of a coil, as the path data of the gold ones and of the pale ones. They alternate,
 * counting back from the last, which is gold. Each square is turned with the coil.
 */
function coilPaths(c: Coil): { gold: string; pale: string } {
  const squares: string[] = [];
  for (let th = c.from, i = 0; ; i++) {
    const r = c.a + c.b * th;
    if (r > c.out) break;
    const side = c.size + c.grow * i;
    const x = 32 + r * Math.sin(th);
    const y = 32.5 - r * Math.cos(th);
    const h = (side - ROUND) / 2;
    const [cos, sin] = [Math.cos(th), Math.sin(th)];
    const corners = [
      [-h, -h],
      [h, -h],
      [h, h],
      [-h, h],
    ].map(([u, v]) => `${n(x + u * cos - v * sin)} ${n(y + u * sin + v * cos)}`);
    squares.push(`M${corners.join('L')}Z`);
    th += (side * 1.12 + c.gap) / r;
  }
  const last = squares.length - 1;
  return {
    gold: squares.filter((_, i) => (last - i) % 2 === 0).join(''),
    pale: squares.filter((_, i) => (last - i) % 2 === 1).join(''),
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

/** The coil for the page, on the hero's night blue, which is its tile. Screen readers pass it by: the name beside it says it. */
export function logoHtml(): string {
  return svg(COIL, false, 'class="logo" aria-hidden="true" ');
}

/** The browser's icon: the coil on its night-blue tile, as an address. */
export function iconHref(): string {
  const xml = svg(COIL, true, `xmlns="http://www.w3.org/2000/svg" `);
  return 'data:image/svg+xml,' + xml.replace(/"/g, "'").replace(/[<>#]/g, (ch) => encodeURIComponent(ch));
}

/** The colour of the browser's own bar around the page, on phones: the hero's night blue. */
export const THEME_COLOUR = NIGHT;
