// The logo: the long diagonal. On a chessboard the long diagonal runs from one corner to the
// other. This one runs on past the board's corner, each square smaller than the one before, and
// reads as a line that climbs: one long game. The owner chose it on 22 December 2026, among six.
// The logo is drawn here and nowhere else, and its motion is in the stylesheet (`climb`), so
// another mark is this file, those rules and their tests. It never changes, so the build writes
// it into the page (tools/page.ts), beside the name in the hero and as the browser's icon. Its
// night blue and gold are the stylesheet's, and a test holds them to the same colours
// (tests/characterisation/static.test.ts).

/** The night blue and the gold, as `--brand` and `--gold`, and the quiet blue of the board. */
export const LOGO_COLOURS = { night: '#141a3a', gold: '#f5b83d', board: '#2e3768' } as const;
const { night: NIGHT, gold: GOLD, board: BOARD } = LOGO_COLOURS;

/** The board, in the 64 by 64 box: five squares a side, each 7.8 wide, 6.5 in from the left and the bottom. */
const FILES = 5;
const SQUARE = 7.8;
const LEFT = 6.5;
const TOP = 64 - LEFT - FILES * SQUARE;
/** A gold square sits this far inside its square of the board. */
const INSET = 0.6;
/** Past the board's corner, the side of each square, as a part of the side of a gold square on the board. */
const PAST = [0.72, 0.52, 0.36];
/** Past the corner, the space between two squares, across and up. */
const APART = 1.4;
/** A square's corners are rounded by this part of its side. */
const ROUND = 0.22;

const n = (v: number): string => String(Math.round(v * 10) / 10);

/** A square of the line: its centre and its side. */
export interface Step {
  x: number;
  y: number;
  side: number;
}

/**
 * The line, in the order it climbs: the board's long diagonal, from its bottom-left corner to its
 * top-right, and on past it.
 */
export function diagonal(): Step[] {
  const side = SQUARE - 2 * INSET;
  const line: Step[] = [];
  for (let file = 0; file < FILES; file++)
    line.push({ x: LEFT + (file + 0.5) * SQUARE, y: TOP + (FILES - file - 0.5) * SQUARE, side });
  for (const part of PAST) {
    const last = line[line.length - 1];
    const step = (last.side + side * part) / 2 + APART;
    line.push({ x: last.x + step, y: last.y - step, side: side * part });
  }
  return line;
}

/**
 * The board's squares of the long diagonal's colour, as path data, but for the long diagonal's
 * own, which the line takes. The squares of the other colour are the night blue under them.
 */
function board(): string {
  let d = '';
  for (let row = 0; row < FILES; row++)
    for (let file = 0; file < FILES; file++)
      if ((row + file) % 2 === (FILES - 1) % 2 && row + file !== FILES - 1)
        d += `M${n(LEFT + file * SQUARE)} ${n(TOP + row * SQUARE)}h${n(SQUARE)}v${n(SQUARE)}h-${n(SQUARE)}Z`;
  return d;
}

/**
 * The board under the line, and the line's squares, each a rect of its own and in the order the
 * line climbs, so that the stylesheet can bring them in one after another.
 */
function svg(tile: boolean, attributes: string): string {
  const line = diagonal().map(
    ({ x, y, side }) =>
      `<rect x="${n(x - side / 2)}" y="${n(y - side / 2)}" width="${n(side)}" height="${n(side)}" rx="${n(side * ROUND)}"/>`,
  );
  return (
    `<svg ${attributes}viewBox="0 0 64 64">` +
    (tile ? `<rect width="64" height="64" rx="15" fill="${NIGHT}"/>` : '') +
    `<path fill="${BOARD}" d="${board()}"/><g fill="${GOLD}">${line.join('')}</g></svg>`
  );
}

/**
 * The logo for the page, on the hero's night blue, which is its tile. Its size is written in, as
 * the stylesheet sets it, so that a page whose stylesheet did not arrive does not draw it as wide
 * as the hero. Screen readers pass it by: the name beside it says it.
 */
export function logoHtml(): string {
  return svg(false, 'class="logo" width="44" height="44" aria-hidden="true" ');
}

/** The browser's icon: the logo on its night-blue tile, as an address. */
export function iconHref(): string {
  const xml = svg(true, `xmlns="http://www.w3.org/2000/svg" `);
  return 'data:image/svg+xml,' + xml.replace(/"/g, "'").replace(/[<>#]/g, (ch) => encodeURIComponent(ch));
}
