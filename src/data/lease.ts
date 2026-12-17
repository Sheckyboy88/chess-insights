/**
 * How long a tab's turn to ask a site lasts unless it is renewed, in ms. A tab that closes without
 * giving its turn back, or that the browser holds still (a page kept in its back-forward cache,
 * say), holds the site this long at most. A page that closes or reloads names its worker as gone
 * (`gone` in the protocol), and its turn is given back at once.
 *
 * It is in a module of its own because the page reads it too, and a module the page imports is
 * built into the page's script with what that module imports.
 */
export const LEASE_MS = 15000;
