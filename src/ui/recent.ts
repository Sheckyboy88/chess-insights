// The last usernames looked up in this browser: kept in localStorage under "ci-users".

import { esc } from './esc.ts';

export const RECENT_KEY = 'ci-users';
/** How many usernames are kept. A username that drops off the list has its cached months deleted. */
export const RECENT_KEEP = 8;
/** How many are shown under the form. */
export const RECENT_SHOWN = 5;

export function readRecent(store: Pick<Storage, 'getItem'>): string[] {
  let list: string[] = [];
  try {
    list = JSON.parse(store.getItem(RECENT_KEY) || '[]') as string[];
  } catch {
    // Storage is blocked or holds something else: carry on with an empty list.
  }
  return list;
}

/**
 * Put a username at the front of the list.
 * Returns the usernames that fell off the end, whose cached months should now be deleted.
 */
export function rememberUser(store: Pick<Storage, 'getItem' | 'setItem'>, user: string): string[] {
  // When what is stored is not a list, this line fails and the load with it, as it did on the
  // old page. The engine's message names the variable, so it keeps its old name.
  let list = readRecent(store);
  list = [user, ...list.filter((u) => u !== user)];
  try {
    store.setItem(RECENT_KEY, JSON.stringify(list.slice(0, RECENT_KEEP)));
  } catch {
    // Storage is blocked or full: the list is a convenience, so carry on without it.
  }
  return list.slice(RECENT_KEEP);
}

export const recentHtml = (list: readonly string[]): string =>
  list.length
    ? 'Recent: ' +
      list
        .slice(0, RECENT_SHOWN)
        .map((u) => `<button type="button" data-u="${esc(u)}">${esc(u)}</button>`)
        .join('')
    : '';
