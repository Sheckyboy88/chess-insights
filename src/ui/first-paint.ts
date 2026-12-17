// The changes to the page that starting a lookup makes at once, before anything is fetched.
// They live apart from the app because the page runs them twice: a few lines inlined in the
// HTML apply them before the first paint, so that a shared link opens in its loading state,
// and the app applies them again when it starts.
//
// The inlined lines also look after the page until the app's script has arrived, which the
// old page never had to wait for, because its script was in the page: they keep what a visitor
// asks of the page meanwhile, and they say so if the script never comes.

import { askedFor, cleanName, isName, PARAM } from '../data/accounts.ts';
import { labelOf, readRecent, recentHtml } from './recent.ts';
import { sampleLookupHtml } from './sample-html.ts';
import { returned } from './sign-in.ts';
import { badUsernameHtml, lookingUpHtml, pageBrokenHtml, stoppedHtml } from './status-html.ts';

type Store = Pick<Storage, 'getItem'>;

const el = (doc: Document, id: string): HTMLElement => doc.getElementById(id)!;

export function showStatus(doc: Document, html: string): void {
  const s = el(doc, 'status');
  s.hidden = false;
  s.innerHTML = html;
}

/** The list of recent reports under the form. */
export function paintRecent(doc: Document, store: Store): void {
  el(doc, 'recent').innerHTML = recentHtml(readRecent(store));
}

/** Fold the hero away, hide the old report and the line above it, and show a status. */
export function paintLoading(doc: Document, statusHtml: string): void {
  el(doc, 'report').hidden = true;
  const strip = doc.getElementById('strip');
  if (strip) strip.hidden = true;
  el(doc, 'hero').classList.add('compact');
  el(doc, 'what').classList.add('gone');
  showStatus(doc, statusHtml);
}

/** The site the form is set to. */
export const formSite = (doc: Document): 'chess.com' | 'lichess' =>
  (doc.getElementById('site') as HTMLSelectElement | null)?.value === 'lichess' ? 'lichess' : 'chess.com';

/**
 * What a visitor typed, or a link carries, to a username on `site`. Shows the complaint and
 * returns null when it cannot be one. Otherwise puts the cleaned username in the box and returns it.
 *
 * With `keep`, a box that already holds something is left as it is. The app asks for that when
 * it opens a link: the lines in the page have put the link's name in the box by then, and
 * anything else in it was typed since.
 */
export function acceptUsername(
  doc: Document,
  raw: string,
  keep = false,
  site: 'chess.com' | 'lichess' = 'chess.com',
): string | null {
  const u = cleanName(site, raw);
  if (!isName(site, u)) {
    showStatus(doc, badUsernameHtml(site));
    return null;
  }
  const box = el(doc, 'user') as HTMLInputElement;
  if (!keep || !box.value) box.value = u;
  return u;
}

/**
 * What a visitor asked of the page before the app was there to hear it: a report to open, by the
 * query that opens it, or that the lookup the page was showing be stopped.
 */
export type Held = { q: string } | { stopped: true } | null;

/**
 * Hold the page until the app is there to take it.
 *
 * The app's script arrives a moment after the page, and a slow connection makes that moment
 * long. Everything a visitor can press meanwhile is held here:
 *
 * - The form. Left alone, the browser sends it off itself: the page loads again at an address
 *   the site does not read, and the name is lost.
 * - A report in the recent list, which asks for the same thing as the form.
 * - "Cancel", under a name that is waiting or on a link that opened in its loading state.
 *   Left alone it does nothing, and the app then looks up what the visitor had stopped.
 *
 * A report asked for is shown as being looked up and is kept on the form. "Cancel" says
 * "Stopped", as it always has, and is kept on the form as an empty query. The app finds either
 * when it starts (`takePage`).
 *
 * If the page has finished loading and the app still has not taken it, its script did not
 * arrive or could not run. The page then says so, where it would otherwise show "Looking up"
 * for ever, and offers a link that loads the page again. The link opens the report that was
 * waiting, if one was. On the home page that sentence is below everything else, and the page
 * is left to be read. A report asked for after that folds the page away as a lookup does, and
 * the sentence is then under the form. `win` is the window, whose `load` event comes after
 * every script of the page has run or failed.
 *
 * The page is held through `form.onsubmit` and `document.onclick`, which nothing else on the
 * site sets, so that taking it is two assignments and leaves nothing behind.
 */
export function holdPage(doc: Document, win: Pick<Window, 'addEventListener'>): void {
  const form = el(doc, 'go') as HTMLFormElement;
  let broken = false;
  /** A report was asked for: by the form, or by a button of the recent list. */
  const ask = (q: string, label: string): void => {
    if (broken) {
      // Folded away as for a lookup, so that the sentence is under the form and not far below it.
      paintLoading(doc, pageBrokenHtml(q));
      return;
    }
    form.dataset.held = q;
    paintLoading(doc, lookingUpHtml(label));
  };
  const submit = (e: Event): void => {
    e.preventDefault();
    const site = formSite(doc);
    const raw = (el(doc, 'user') as HTMLInputElement).value;
    if (broken) {
      const u = cleanName(site, raw);
      ask(isName(site, u) ? `${PARAM[site]}=${encodeURIComponent(u)}` : '', u);
      return;
    }
    const u = acceptUsername(doc, raw, false, site);
    if (u) ask(`${PARAM[site]}=${encodeURIComponent(u)}`, u);
  };
  form.onsubmit = submit;
  doc.onclick = (e) => {
    const t = (e.target as Element).closest('button');
    if (!t) return;
    if (t.id === 'cancel') {
      form.dataset.held = '';
      showStatus(doc, stoppedHtml());
    } else if (t.dataset.q) {
      const asked = askedFor(t.dataset.q);
      if (asked && 'career' in asked) ask(t.dataset.q, labelOf(asked.career));
      // As the app does: an entry that is not a name is said to be one.
      else if (asked && 'bad' in asked) showStatus(doc, badUsernameHtml(asked.bad));
    }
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
  return held ? { q: held } : { stopped: true };
}

/** Everything the inlined lines paint. `storage` is a function because touching localStorage can throw. */
export function firstPaint(doc: Document, search: string, storage: () => Store): void {
  paintRecent(doc, { getItem: (k) => storage().getItem(k) });
  // Back from signing in with Lichess: the app finishes the sign-in, then opens the report. The
  // address is read as the app reads it, so that this is never said of a sign-in it will not finish.
  if (returned(search)) {
    paintLoading(doc, lookingUpHtml('your Lichess sign-in'));
    return;
  }
  const asked = askedFor(search);
  if (!asked) return;
  if ('sample' in asked) paintLoading(doc, sampleLookupHtml());
  else if ('bad' in asked) showStatus(doc, badUsernameHtml(asked.bad));
  else {
    const [first] = asked.career;
    if (asked.career.length === 1 && first.site !== 'file') {
      (el(doc, 'user') as HTMLInputElement).value = first.name;
      const site = doc.getElementById('site') as HTMLSelectElement | null;
      if (site) site.value = first.site;
    }
    paintLoading(doc, lookingUpHtml(labelOf(asked.career)));
  }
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
