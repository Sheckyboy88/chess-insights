// The logo: the long diagonal. On a chessboard the long diagonal runs from one corner to the
// other. This one runs on past the board's corner, each square smaller than the one before, and
// reads as a line that climbs: one long game. The owner chose it on 22 December 2026, among six,
// on a board five squares a side, and asked on 31 December for as many squares as a real chessboard
// has. So it has eight a side, and as on a real one the corner at the bottom right is light: the
// line is a1 to h8.
//
// It is drawn here and nowhere else. The stylesheet has its motion (`climb`), and its place: the
// name beside it stands level with the board (`.brand`), and above a report so does the form
// (`.hero.compact .brand`). So another mark is this file, those rules and their tests. It never
// changes, so the build writes it into the page (tools/page.ts), beside the name in the hero and as
// the browser's icon. Its colours are the stylesheet's, and a test holds them to the same
// (tests/characterisation/static.test.ts).

/** The gold, which is `--gold`, and the board's two blues, which are the hero's `--light` and `--dark`. */
export const LOGO_COLOURS = { gold: '#f5b83d', light: '#46518c', dark: '#0c1029' } as const;

/**
 * The logo's side in the page, in pixels, and in its drawing. One unit of the drawing is one
 * pixel of the page, so that a square of the board, 4 of them wide, has sharp edges.
 */
const BOX = 48;
const FILES = 8;
const SQUARE = 4;
/** The board stands in the bottom left corner of the box. */
const BOARD = FILES * SQUARE;
const TOP = BOX - BOARD;
/** Past the board's corner, the side of each square of the line, and the space before it, across and up. */
const PAST = [3, 2.5, 2, 1.5, 1];
const APART = 1;

/** A square of the line: its top left corner and its side. */
export interface Step {
  x: number;
  y: number;
  side: number;
}

/**
 * The line, in the order it climbs: the board's long diagonal, from its bottom left corner to its
 * top right, and on past it, all of it on the diagonal of the box.
 */
export function diagonal(): Step[] {
  const line: Step[] = [];
  const put = (x: number, side: number): number => line.push({ x, y: BOX - x - side, side });
  for (let file = 0; file < FILES; file++) put(file * SQUARE, SQUARE);
  let x = BOARD;
  for (const side of PAST) {
    put(x + APART, side);
    x += APART + side;
  }
  return line;
}

/**
 * The board's light squares, as path data: every other file, and every other rank, laid across
 * them. By the even-odd rule what is under one of the two is filled, and what is under both, or
 * neither, is not.
 */
function lightSquares(): string {
  let d = '';
  for (let i = 0; i < BOARD; i += 2 * SQUARE)
    d += `M${i} ${TOP}h${SQUARE}v${BOARD}h-${SQUARE}zM0 ${TOP + SQUARE + i}h${BOARD}v${SQUARE}h-${BOARD}z`;
  return d;
}

/**
 * The board, and over it the line's squares, each a rect of its own and in the order the line
 * climbs, so that the stylesheet can bring them in one after another.
 */
function svg(attributes: string, line: Step[]): string {
  const { gold, light, dark } = LOGO_COLOURS;
  const squares = line.map(({ x, y, side }) => `<rect x="${x}" y="${y}" width="${side}" height="${side}"/>`);
  return (
    `<svg ${attributes}><path fill="${dark}" d="M0 ${TOP}h${BOARD}v${BOARD}h-${BOARD}z"/>` +
    `<path fill="${light}" fill-rule="evenodd" d="${lightSquares()}"/><g fill="${gold}">${squares.join('')}</g></svg>`
  );
}

/**
 * The logo for the page. Its size is written in, as the stylesheet sets it, so that a page whose
 * stylesheet did not arrive does not draw it as wide as the hero. Screen readers pass it by: the
 * name beside it says it.
 */
export function logoHtml(): string {
  return svg(
    `class="logo" width="${BOX}" height="${BOX}" aria-hidden="true" viewBox="0 0 ${BOX} ${BOX}"`,
    diagonal(),
  );
}

/**
 * The browser's icon, as an address: the logo's board alone, from edge to edge, with the line
 * from corner to corner. A browser's tab draws it 16 pixels a side, which gives each of the 64
 * squares two whole pixels. Beside the rest of the line they would have less, and be a blur.
 */
export function iconHref(): string {
  const xml = svg(
    `xmlns="http://www.w3.org/2000/svg" viewBox="0 ${TOP} ${BOARD} ${BOARD}"`,
    diagonal().slice(0, FILES),
  );
  return 'data:image/svg+xml,' + xml.replace(/"/g, "'").replace(/[<>#]/g, (ch) => encodeURIComponent(ch));
}
