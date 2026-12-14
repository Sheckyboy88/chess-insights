// The few lines the build writes into the page itself. They run before the first paint,
// so that a shared link opens in its loading state and the recent list is there from the start.
// The app does the same again when it arrives, and then starts the work. Until it arrives
// these lines hold the form, and if it never arrives they say so.

import { firstPaint, holdForm } from './ui/first-paint.ts';

// First, so that the form is held even if painting throws on what the browser has stored.
holdForm(document, window);
firstPaint(document, location.search, () => localStorage);
