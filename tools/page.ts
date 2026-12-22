// Filling in the page: the one place where index.html's blanks are written.
// The build does it (vite.config.ts), and so do the tests that run the page without a build.

import { SITE_NAME } from '../src/config/site.ts';
import { iconHref, logoHtml } from '../src/ui/logo.ts';

/**
 * `html` is index.html as it is in the repository. `boot` is the script that runs before the
 * first paint, already built from src/boot.ts.
 */
export function fillPage(html: string, boot: string): string {
  return html
    .replaceAll('%SITE_NAME%', SITE_NAME)
    .replace('%LOGO%', () => logoHtml())
    .replace('%ICON%', () => iconHref())
    .replace('%BOOT_SCRIPT%', () => boot);
}
