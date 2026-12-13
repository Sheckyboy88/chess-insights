// The few lines the build writes into the page itself. They run before the first paint,
// so that a shared link opens in its loading state and the recent list is there from the start.
// The app does the same again when it arrives, and then starts the work.

import { firstPaint } from './ui/first-paint.ts';

firstPaint(document, location.search, () => localStorage);
