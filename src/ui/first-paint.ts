// The changes to the page that starting a lookup makes at once, before anything is fetched.
// They live apart from the app because the page runs them twice: a few lines inlined in the
// HTML apply them before the first paint, so that a shared link opens in its loading state,
// and the app applies them again when it starts.
//
// The inlined lines also look after the page until the app's script has arrived, which the
// old page never had to wait for, because its script was in the page: they keep the form from
// being sent off by the browser, and they say so if the script never comes.

import { cleanUser, isUsername } from '../core/username.ts';
import { readRecent, recentHtml } from './recent.ts';
import { sampleLookupHtml } from './sample-html.ts';
import { badUsernameHtml, lookingUpHtml, pageBrokenHtml } from './status-html.ts';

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

/**
 * Hold the form until the app is there to take it.
 *
 * Without this, a name submitted before the app's script arrives is sent off by the browser
 * itself: the page loads again at an address the site does not read, and the name is lost.
 * Held, the name is shown as being looked up and is kept on the form, where the app finds it
 * when it starts (`takeForm`).
 *
 * If the page has finished loading and the app still has not taken the form, its script did
 * not arrive or could not run. The page then says so, where it would otherwise show "Looking
 * up" for ever. On the home page that sentence is below everything else, and the page is left
 * to be read. A name submitted after that folds the page away as a lookup does, and the
 * sentence is then under the form. `win` is the window, whose `load` event comes after every
 * script of the page has run or failed.
 */
export function holdForm(doc: Document, win: Pick<Window, 'addEventListener'>): void {
  const form = el(doc, 'go') as HTMLFormElement;
  let broken = false;
  const hold = (e: Event): void => {
    e.preventDefault();
    if (broken) {
      // Folded away as for a lookup, so that the sentence is under the form and not far below it.
      paintLoading(doc, pageBrokenHtml());
      return;
    }
    const u = acceptUsername(doc, (el(doc, 'user') as HTMLInputElement).value);
    if (!u) return;
    form.dataset.held = u;
    paintLoading(doc, lookingUpHtml(u));
  };
  form.onsubmit = hold;
  win.addEventListener('load', () => {
    if (form.onsubmit !== hold) return;
    broken = true;
    showStatus(doc, pageBrokenHtml());
  });
}

/**
 * The app takes the form over. Returns the name that was submitted while the form was held,
 * if one was.
 */
export function takeForm(doc: Document): string | null {
  const form = el(doc, 'go') as HTMLFormElement;
  form.onsubmit = null;
  const held = form.dataset.held;
  delete form.dataset.held;
  return held || null;
}

/** Everything the inlined lines paint. `storage` is a function because touching localStorage can throw. */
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
