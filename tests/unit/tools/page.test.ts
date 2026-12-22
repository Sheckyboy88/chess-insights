// Filling in the blanks of index.html.

import { readFileSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { SITE_NAME } from '../../../src/config/site.ts';
import { iconHref, logoHtml } from '../../../src/ui/logo.ts';
import { fillPage } from '../../../tools/page.ts';

const SOURCE = readFileSync(fileURLToPath(new URL('../../../index.html', import.meta.url)), 'utf8');
const count = (text: string, part: string): number => text.split(part).length - 1;

describe('index.html as it is in the repository', () => {
  it('has a blank for the name in four places, one for the logo, one for the icon and one for the script', () => {
    expect(count(SOURCE, '%SITE_NAME%')).toBe(4);
    expect(count(SOURCE, '%LOGO%')).toBe(1);
    expect(count(SOURCE, '%ICON%')).toBe(1);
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
    expect(page).toContain(`<a class="brand" href="./">${logoHtml()}<span>${SITE_NAME}</span></a>`);
    expect(page).toContain(`${SITE_NAME} is not affiliated with or endorsed by Chess.com or Lichess.`);
  });

  it("has the logo beside the name at the top of the hero, and as the browser's icon", () => {
    expect(page).toContain(`<a class="brand" href="./">${logoHtml()}`);
    expect(page).toContain(`<link rel="icon" href="${iconHref()}">`);
  });

  it('has the script that runs before the first paint, ahead of the app', () => {
    expect(page).toContain(
      '<script>console.log("boot")</script>\n<script type="module" src="./src/main.ts"></script>',
    );
  });

  it('is otherwise the source, character for character', () => {
    const back = page
      .replaceAll(SITE_NAME, '%SITE_NAME%')
      .replace(logoHtml(), '%LOGO%')
      .replace(iconHref(), '%ICON%')
      .replace('console.log("boot")', '%BOOT_SCRIPT%');
    expect(back).toBe(SOURCE);
  });

  it('writes a script as it is, whatever characters it holds', () => {
    // In a plain text replacement "$&" and "$1" would be read as instructions.
    const boot = 'a.replace(/x/g,"$&$1$$`");';
    expect(fillPage(SOURCE, boot)).toContain(`<script>${boot}</script>`);
  });

  it('fills only the blanks: text shaped like one inside the script is left alone', () => {
    const boot = 'var s="%SITE_NAME% %LOGO% %ICON%";';
    const out = fillPage(SOURCE, boot);
    expect(out).toContain(`<script>${boot}</script>`);
  });
});
