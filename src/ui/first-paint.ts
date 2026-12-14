// The changes to the page that starting a lookup makes at once, before anything is fetched.
// They live apart from the app because the page runs them twice: a few lines inlined in the
// HTML apply them before the first paint, so that a shared link opens in its loading state,
// and the app applies them again when it starts.
//
// The inlined lines also look after the page until the app's script has arrived, which the
// old page never had to wait for, because its script was in the page: they keep what a visitor
// asks of the page meanwhile, and they say so if the script never comes.

import { cleanUser, isUsername } from '../core/username.ts';
import { readRecent, recentHtml } from './recent.ts';
import { sampleLookupHtml } from './sample-html.ts';
import { badUsernameHtml, lookingUpHtml, pageBrokenHtml, stoppedHtml } from './status-html.ts';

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
 *
 * With `keep`, a box that already holds something is left as it is. The app asks for that when
 * it opens a link: the lines in the page have put the link's name in the box by then, and
 * anything else in it was typed since.
 */
export function acceptUsername(doc: Document, raw: string, keep = false): string | null {
  const u = cleanUser(raw);
  if (!isUsername(u)) {
    showStatus(doc, badUsernameHtml());
    return null;
  }
  const box = el(doc, 'user') as HTMLInputElement;
  if (!keep || !box.value) box.value = u;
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
 * What a visitor asked of the page before the app was there to hear it: a name to look up,
 * or that the lookup the page was showing be stopped.
 */
export type Held = { user: string } | { stopped: true } | null;

/**
 * Hold the page until the app is there to take it.
 *
 * The app's script arrives a moment after the page, and a slow connection makes that moment
 * long. Everything a visitor can press meanwhile is held here:
 *
 * - The form. Left alone, the browser sends it off itself: the page loads again at an address
 *   the site does not read, and the name is lost.
 * - A name in the recent list, which asks for the same thing as the form.
 * - "Cancel", under a name that is waiting or on a link that opened in its loading state.
 *   Left alone it does nothing, and the app then looks up what the visitor had stopped.
 *
 * A name is shown as being looked up and is kept on the form. "Cancel" says "Stopped", as it
 * always has, and is kept on the form as an empty name. The app finds either when it starts
 * (`takePage`).
 *
 * If the page has finished loading and the app still has not taken it, its script did not
 * arrive or could not run. The page then says so, where it would otherwise show "Looking up"
 * for ever, and offers a link that loads the page again. The link opens the name that was
 * waiting, if one was. On the home page that sentence is below everything else, and the page
 * is left to be read. A name asked for after that folds the page away as a lookup does, and
 * the sentence is then under the form. `win` is the window, whose `load` event comes after
 * every script of the page has run or failed.
 *
 * The page is held through `form.onsubmit` and `document.onclick`, which nothing else on the
 * site sets, so that taking it is two assignments and leaves nothing behind.
 */
export function holdPage(doc: Document, win: Pick<Window, 'addEventListener'>): void {
  const form = el(doc, 'go') as HTMLFormElement;
  let broken = false;
  /** A name was asked for: in the box, or by a button of the recent list. */
  const ask = (raw: string): void => {
    if (broken) {
      // Folded away as for a lookup, so that the sentence is under the form and not far below it.
      const u = cleanUser(raw);
      paintLoading(doc, pageBrokenHtml(isUsername(u) ? u : ''));
      return;
    }
    const u = acceptUsername(doc, raw);
    if (!u) return;
    form.dataset.held = u;
    paintLoading(doc, lookingUpHtml(u));
  };
  const submit = (e: Event): void => {
    e.preventDefault();
    ask((el(doc, 'user') as HTMLInputElement).value);
  };
  form.onsubmit = submit;
  doc.onclick = (e) => {
    const t = (e.target as Element).closest('button');
    if (!t) return;
    if (t.id === 'cancel') {
      form.dataset.held = '';
      showStatus(doc, stoppedHtml());
    } else if (t.dataset.u) ask(t.dataset.u);
  };
  win.addEventListener('load', () => {
    if (form.onsubmit !== submit) return;
    broken = true;
    showStatus(doc, pageBrokenHtml(form.dataset.held));
  });
}

/**
 * The app takes the page over. Returns what was asked of the page while it was held, if
 * anything was.
 */
export function takePage(doc: Document): Held {
  const form = el(doc, 'go') as HTMLFormElement;
  form.onsubmit = null;
  doc.onclick = null;
  const held = form.dataset.held;
  delete form.dataset.held;
  if (held === undefined) return null;
  return held ? { user: held } : { stopped: true };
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

/**
 * What the lines in the page do (src/boot.ts). The page is held first, so that it is held even
 * when painting throws on what the browser has stored.
 */
export function boot(
  doc: Document,
  win: Pick<Window, 'addEventListener' | 'location'>,
  storage: () => Store,
): void {
  holdPage(doc, win);
  firstPaint(doc, win.location.search, storage);
}
