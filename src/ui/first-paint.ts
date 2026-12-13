// The changes to the page that starting a lookup makes at once, before anything is fetched.
// They live apart from the app because the page runs them twice: a few lines inlined in the
// HTML apply them before the first paint, so that a shared link opens in its loading state,
// and the app applies them again when it starts.

import { cleanUser, isUsername } from '../core/username.ts';
import { readRecent, recentHtml } from './recent.ts';
import { sampleLookupHtml } from './sample-html.ts';
import { badUsernameHtml, lookingUpHtml } from './status-html.ts';

type Store = Pick<Storage, 'getItem'>;

const el = (doc: Document, id: string): HTMLElement => doc.getElementById(id)!;

export function showStatus(doc: Document, html: string): void {
  const s = el(doc, 'status');
  s.hidden = false;
  s.innerHTML = html;
}

/** The list of recent usernames under the form. */
export function paintRecent(doc: Document, store: Store): void {
  el(doc, 'recent').innerHTML = recentHtml(readRecent(store));
}

/** Fold the hero away, hide the old report and show a status. */
export function paintLoading(doc: Document, statusHtml: string): void {
  el(doc, 'report').hidden = true;
  el(doc, 'hero').classList.add('compact');
  el(doc, 'what').classList.add('gone');
  showStatus(doc, statusHtml);
}

/**
 * What a visitor typed, or a `?u=` link carries, to a username. Shows the complaint and
 * returns null when it is not one. Otherwise puts the cleaned username in the box and returns it.
 */
export function acceptUsername(doc: Document, raw: string): string | null {
  const u = cleanUser(raw);
  if (!isUsername(u)) {
    showStatus(doc, badUsernameHtml());
    return null;
  }
  (el(doc, 'user') as HTMLInputElement).value = u;
  return u;
}

/** What the address asks for: a player's report, the sample, or just the home page. */
export function linkTarget(search: string): { user: string } | { sample: true } | null {
  const q = new URLSearchParams(search);
  const user = q.get('u');
  if (user) return { user };
  if (q.has('sample')) return { sample: true };
  return null;
}

/** Everything the inlined lines do. `storage` is a function because touching localStorage can throw. */
export function firstPaint(doc: Document, search: string, storage: () => Store): void {
  paintRecent(doc, { getItem: (k) => storage().getItem(k) });
  const target = linkTarget(search);
  if (!target) return;
  if ('sample' in target) {
    paintLoading(doc, sampleLookupHtml());
    return;
  }
  const u = acceptUsername(doc, target.user);
  if (u) paintLoading(doc, lookingUpHtml(u));
}
