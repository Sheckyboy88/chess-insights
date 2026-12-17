// What the status area says before a lookup has its first word from the worker, and when loading fails.

import { esc } from './esc.ts';

export const lookingUpHtml = (user: string): string =>
  `<h2>Looking up ${esc(user)}…</h2><div class="prog"><i></i></div><p>&nbsp;</p><button class="btn" id="cancel" type="button">Cancel</button>`;

export const stoppedHtml = (): string => `<p>Stopped. Enter a username to start again.</p>`;

export const loadErrorHtml = (message: string): string =>
  `<div class="err"><p><b>Couldn't load games.</b> ${esc(message)}</p></div><p><button class="btn" type="button" id="retry">Try again</button></p>`;

/**
 * Said in place of the browser's own words when a part of the page that loads games did not
 * arrive: the connection dropped, or a release replaced the file while the page was open.
 * "Try again" asks for the file again.
 */
export const PART_MISSING = "Part of this page didn't download. Try again, or reload the page.";

/** Said in the career section when its script, or its worker's, did not arrive. */
export const CAREER_MISSING =
  "Part of this page didn't download: the career section. Reload the page to try again.";

/** The same, under the section's heading, which names the section and takes the keyboard when it must. */
export const CAREER_MISSING_HTML = `<header class="cr-head"><h2 id="cr-h">The whole career</h2></header><p class="err">${CAREER_MISSING}</p>`;

/**
 * Said when the script that runs the page never started. Nothing on the page works without
 * it, so this offers the one thing that can help: a link that loads the page again. An empty
 * address is the page's own. When the visitor has asked for a report meanwhile, `q` is the query
 * that opens it, and the link opens it, so that what they typed is not lost on the way.
 */
export const pageBrokenHtml = (q = ''): string =>
  `<div class="err"><p><b>This page didn't finish loading.</b> Part of it didn't download. <a href="${q && esc('?' + q)}">Reload the page</a> to try again.</p></div>`;

export const badUsernameHtml = (site: 'chess.com' | 'lichess' | 'file' = 'chess.com'): string =>
  `<div class="err"><p>${site === 'file' ? "That address doesn't name a file this page has read." : `That doesn't look like a ${site === 'lichess' ? 'Lichess' : 'chess.com'} username.`}</p></div>`;
