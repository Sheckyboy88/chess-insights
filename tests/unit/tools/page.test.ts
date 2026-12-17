// Filling in the three blanks of index.html.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SITE_NAME } from '../../../src/config/site.ts';
import { heroBoardHtml } from '../../../src/ui/hero-board.ts';
import { fillPage } from '../../../tools/page.ts';

const SOURCE = readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8');
const count = (text: string, part: string): number => text.split(part).length - 1;

describe('index.html as it is in the repository', () => {
  it('has a blank for the name in four places, one for the board and one for the script', () => {
    expect(count(SOURCE, '%SITE_NAME%')).toBe(4);
    expect(count(SOURCE, '%HERO_BOARD%')).toBe(1);
    expect(count(SOURCE, '%BOOT_SCRIPT%')).toBe(1);
  });

  it('never writes the name itself', () => {
    expect(SOURCE).not.toContain(SITE_NAME);
  });
});

describe('the page with its blanks filled', () => {
  const page = fillPage(SOURCE, 'console.log("boot")');

  it('has no blank left', () => {
    expect(page).not.toMatch(/%[A-Z_]+%/);
  });

  it('carries the name everywhere it had a blank for it', () => {
    expect(count(page, SITE_NAME)).toBe(4);
    expect(page).toContain(`<title>${SITE_NAME} · analyze any chess.com or Lichess player</title>`);
    expect(page).toContain(`<p class="kick">${SITE_NAME} for chess.com and Lichess players</p>`);
    expect(page).toContain(`${SITE_NAME} is not affiliated with or endorsed by Chess.com or Lichess.`);
  });

  it('has the board in the hero', () => {
    expect(page).toContain(`<div class="board" id="board">${heroBoardHtml()}</div>`);
  });

  it('has the script that runs before the first paint, ahead of the app', () => {
    expect(page).toContain(
      '<script>console.log("boot")</script>\n<script type="module" src="./src/main.ts"></script>',
    );
  });

  it('is otherwise the source, character for character', () => {
    const back = page
      .replaceAll(SITE_NAME, '%SITE_NAME%')
      .replace(heroBoardHtml(), '%HERO_BOARD%')
      .replace('console.log("boot")', '%BOOT_SCRIPT%');
    expect(back).toBe(SOURCE);
  });

  it('writes a script as it is, whatever characters it holds', () => {
    // In a plain text replacement "$&" and "$1" would be read as instructions.
    const boot = 'a.replace(/x/g,"$&$1$$`");';
    expect(fillPage(SOURCE, boot)).toContain(`<script>${boot}</script>`);
  });

  it('fills only the blanks: text shaped like one inside the script is left alone', () => {
    const boot = 'var s="%SITE_NAME% %HERO_BOARD%";';
    const out = fillPage(SOURCE, boot);
    expect(out).toContain(`<script>${boot}</script>`);
  });
});
