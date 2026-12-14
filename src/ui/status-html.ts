// What the status area says while games load, and when loading fails.

import { N } from '../core/format.ts';
import { esc } from './esc.ts';

export const lookingUpHtml = (user: string): string =>
  `<h2>Looking up ${esc(user)}…</h2><div class="prog"><i></i></div><p>&nbsp;</p><button class="btn" id="cancel" type="button">Cancel</button>`;

export interface LoadProgress {
  /** The name to show: the profile's spelling of the username, or what was typed. */
  name: string;
  games: number;
  done: number;
  total: number;
  /** The month that just arrived, for example "Mar 2024". */
  label?: string;
  /** How many months came from the cache. */
  cached: number;
}

export function loadingHtml(p: LoadProgress): string {
  const pct = (p.done / p.total) * 100;
  return `<h2>Loading games for ${esc(p.name)}</h2><div class="prog" role="progressbar" aria-valuemin="0" aria-valuemax="100" aria-valuenow="${Math.round(pct)}"><i style="width:${pct}%"></i></div><p><b>${N(p.games)}</b> games so far · ${p.done} of ${p.total} months${p.label ? ' · ' + esc(p.label) : ''}</p><p>${p.cached ? `${p.cached} months came from this browser's cache. ` : ''}Big histories take a minute; chess.com serves one month per request.</p><button class="btn" id="cancel" type="button">Cancel</button>`;
}

export const stoppedHtml = (): string => `<p>Stopped. Enter a username to start again.</p>`;

export const loadErrorHtml = (message: string): string =>
  `<div class="err"><p><b>Couldn't load games.</b> ${esc(message)}</p></div><p><button class="btn" type="button" id="retry">Try again</button></p>`;

/**
 * Said in place of the browser's own words when a part of the page that loads games did not
 * arrive: the connection dropped, or a release replaced the file while the page was open.
 * "Try again" asks for the file again.
 */
export const PART_MISSING = "Part of this page didn't download. Try again, or reload the page.";

/**
 * Said when the script that runs the page never started. Nothing on the page works without
 * it, so this offers the one thing that can help: a link that loads the page again. An empty
 * address is the page's own. When the visitor has asked for a name meanwhile, `user` is that
 * name, and the link opens its report, so that what they typed is not lost on the way.
 */
export const pageBrokenHtml = (user = ''): string =>
  `<div class="err"><p><b>This page didn't finish loading.</b> Part of it didn't download. <a href="${user && '?u=' + encodeURIComponent(user)}">Reload the page</a> to try again.</p></div>`;

export const badUsernameHtml = (): string =>
  `<div class="err"><p>That doesn't look like a chess.com username.</p></div>`;
