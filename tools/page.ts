// Filling in the page: the one place where index.html's three blanks are written.
// The build does it (vite.config.ts), and so do the tests that run the page without a build.

import { SITE_NAME } from '../src/config/site.ts';
import { heroBoardHtml } from '../src/ui/hero-board.ts';

/**
 * `html` is index.html as it is in the repository. `boot` is the script that runs before the
 * first paint, already built from src/boot.ts.
 */
export function fillPage(html: string, boot: string): string {
  return html
    .replaceAll('%SITE_NAME%', SITE_NAME)
    .replace('%HERO_BOARD%', () => heroBoardHtml())
    .replace('%BOOT_SCRIPT%', () => boot);
}
