// Whether the part of the career that a payment unlocks is shown, locked, or not offered at all,
// and the keys a browser keeps, each for the report it was bought on. See src/config/payments.ts.

import type { Payments } from '../../config/payments.ts';

/** 'off': only the free part, and no offer. 'locked': the offer. 'open': everything. */
export type PassMode = 'off' | 'locked' | 'open';

/** Whether the address asks for the preview of the lock: `pass=preview`. */
export const wantsPreview = (search: string): boolean => {
  try {
    return new URLSearchParams(search).get('pass') === 'preview';
  } catch {
    return false;
  }
};

/**
 * The mode of the preview for a report. `unlocked` is whether the visitor has unlocked the preview
 * of this report in this tab. With no preview asked for, or a payment service set, the mode is
 * 'off': once reports are sold, the sale decides (sale.ts), and the preview can never open one for
 * free.
 */
export function passMode(
  p: Payments,
  search: string,
  unlocked: boolean,
): { mode: PassMode; preview: boolean } {
  if (p.provider !== 'none' || !wantsPreview(search)) return { mode: 'off', preview: false };
  return { mode: unlocked ? 'open' : 'locked', preview: true };
}

/** The section's markup in parts, as the section's worker writes it (`parts` in html.ts). */
export interface SectionParts {
  top: string;
  open: string;
  offer: string;
  key: string;
  about: string;
}

/**
 * Where the open part says how it was unlocked, when reports are sold: the view puts the sentence
 * in, since a key can be pasted after the worker has written the part.
 */
export const KEPT_AT = '<!--kept-->';

/**
 * Where the locked part has the offer, or the box for a key, when reports are sold. The view puts
 * it in (src/ui/career/offer.ts): it names the report, which the section's worker is not told.
 */
export const SOLD_AT = '<!--sold-->';

/** Where the open part has the button that downloads the report, which the view writes (keep.ts). */
export const KEEP_AT = '<!--keep-->';

/** The button that goes from the offer to the box for a key. */
export const HAVE = `<button class="cr-link" type="button" id="cr-have">I have a key</button>`;

/** The box for a key and its button, with a line below for what comes of it. */
export const keyBox = (value: string): string =>
  `<label for="cr-key-in">Your key</label><div class="cr-key-row"><input id="cr-key-in" name="key" autocomplete="off" spellcheck="false" autocapitalize="off"${value ? ` value="${value}"` : ''}><button class="btn pri" type="submit">Unlock</button></div><p class="cr-key-msg" id="cr-key-msg" role="status"></p>`;

/**
 * The part below the free records that a mode shows: the paid part open, a step of the locked part,
 * or nothing. When reports are sold, `kept` is the sentence the open part begins with, and `sold`
 * the offer or the box for a key.
 */
export const restOf = (
  p: SectionParts,
  mode: PassMode,
  step: 'offer' | 'key',
  kept = '',
  sold = '',
  keep = '',
): string =>
  mode === 'open'
    ? (import.meta.env.VITE_SELLS ? p.open.replace(KEPT_AT, kept) : p.open).replace(KEEP_AT, keep)
    : mode === 'locked'
      ? import.meta.env.VITE_SELLS
        ? p[step].replace(SOLD_AT, sold)
        : p[step]
      : '';

/**
 * The whole section, as the view leaves it once every part is in place. `keep` is the button that
 * downloads the report: at the head of the full career when it is open, and otherwise after the
 * rest, above the line at the bottom.
 */
export const compose = (
  p: SectionParts,
  mode: PassMode,
  step: 'offer' | 'key',
  kept = '',
  sold = '',
  keep = '',
): string =>
  `${p.top}<div class="cr-rest" id="cr-rest">${restOf(p, mode, step, kept, sold, keep)}</div>${mode === 'open' ? '' : keep}${p.about}`;

// ---------- the keys a browser keeps ----------

/** Where a browser keeps its keys, in localStorage. */
export const PASS_KEY = 'ci-pass';

/** The part of localStorage the section uses. */
export interface Store {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

/**
 * A key this browser keeps: the key, its activation at Polar, the report it was bought on, and when
 * Polar last said it holds (ms). The report is its accounts as the store files them
 * ("chess.com:hikaru", `keyOf` in src/data/accounts.ts), in order.
 */
export interface Kept {
  key: string;
  activation: string;
  accounts: string[];
  checked: number;
}

/** A report's accounts as a key keeps them: each once, in order. */
export const reportOf = (accounts: readonly string[]): string[] => [...new Set(accounts)].sort();

/**
 * Whether a key bought on one report opens the report shown: only when the two have the same
 * accounts. A report with an account added or taken out is another report, bought on its own: the
 * career follows the filters, which can leave out every game of the accounts bought, so a report
 * with another player's account added could show that player alone. Both are as `reportOf` gives
 * them. A key kept for no account opens none.
 */
export const sameReport = (bought: readonly string[], shown: readonly string[]): boolean =>
  bought.length > 0 && bought.length === shown.length && bought.every((a) => shown.includes(a));

const isKept = (v: unknown): v is Kept => {
  const k = v as Partial<Kept> | null;
  return (
    !!k &&
    typeof k.key === 'string' &&
    !!k.key &&
    k.key.length <= 200 &&
    typeof k.activation === 'string' &&
    !!k.activation &&
    k.activation.length <= 100 &&
    Array.isArray(k.accounts) &&
    k.accounts.length > 0 &&
    k.accounts.length <= 4 &&
    k.accounts.every((a) => typeof a === 'string' && a.length > 0 && a.length <= 60) &&
    typeof k.checked === 'number' &&
    isFinite(k.checked)
  );
};

/**
 * The keys this browser keeps, oldest first, one for each report bought in it, however many: a key
 * is a report paid for, and is never let go to make room. None when nothing is kept, when what is
 * kept is in another shape, or when the browser keeps nothing. A key in another shape is passed
 * over and the rest are read.
 */
export function readKept(s: Store | null): Kept[] {
  try {
    const raw = s?.getItem(PASS_KEY);
    if (!raw) return [];
    const v = JSON.parse(raw) as { v?: unknown; keys?: unknown } | null;
    if (v?.v !== 2 || !Array.isArray(v.keys)) return [];
    return v.keys.filter(isKept).map((k) => ({
      key: k.key,
      activation: k.activation,
      accounts: reportOf(k.accounts),
      checked: k.checked,
    }));
  } catch {
    return [];
  }
}

/**
 * Keep these keys, in place of the ones kept, or forget them all when there are none. False when
 * the browser refuses, as a private window or a full disk can: the key that would have been added
 * then opens its report until the page goes (`tabOnly` in sale.ts).
 */
export function keepAll(s: Store | null, keys: readonly Kept[]): boolean {
  try {
    if (!s) return false;
    if (keys.length) s.setItem(PASS_KEY, JSON.stringify({ v: 2, keys }));
    else s.removeItem(PASS_KEY);
    return true;
  } catch {
    return false;
  }
}
