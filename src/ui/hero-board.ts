// The board in the hero. It never changes, so the build writes it into the page.

const FEN = 'r1bq1rk1/ppp2ppp/2np1n2/2b1p3/2B1P3/2PP1N2/PP3PPP/RNBQ1RK1';
const GLYPH: Record<string, string> = { k: '♚', q: '♛', r: '♜', b: '♝', n: '♞', p: '♟︎' };
const HIGHLIGHT = new Set(['e8', 'g8']);

export function heroBoardHtml(): string {
  let html = '';
  let r = 8;
  for (const row of FEN.split('/')) {
    let f = 0;
    for (const ch of row) {
      if (/\d/.test(ch)) {
        for (let k = 0; k < +ch; k++, f++)
          html += `<i class="${(f + r) % 2 ? 'd' : 'l'}${HIGHLIGHT.has('abcdefgh'[f] + r) ? ' h' : ''}"></i>`;
      } else {
        html += `<i class="${(f + r) % 2 ? 'd' : 'l'}${HIGHLIGHT.has('abcdefgh'[f] + r) ? ' h' : ''}"><span class="${ch === ch.toUpperCase() ? 'pw' : 'pb'}">${GLYPH[ch.toLowerCase()]}</span></i>`;
        f++;
      }
    }
    r--;
  }
  return html;
}
