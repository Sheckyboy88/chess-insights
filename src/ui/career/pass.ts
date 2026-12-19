// Whether the part of the career that the pass unlocks is shown, locked, or not offered at all,
// and the key that a browser keeps once it has unlocked it. See src/config/payments.ts.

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
 * in this tab. With no preview asked for, or a payment service set, the mode is 'off': once the
 * pass is sold, the sale decides (sale.ts), and the preview can never open it for free.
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
 * Where the open part says how it was unlocked, when the pass is sold: the view puts the sentence
 * in, since a key can be pasted after the worker has written the part.
 */
export const KEPT_AT = '<!--kept-->';

/** The part below the free records that a mode shows: the paid part open, a step of the locked part, or nothing. */
export const restOf = (p: SectionParts, mode: PassMode, step: 'offer' | 'key', kept = ''): string =>
  mode === 'open'
    ? import.meta.env.VITE_SELLS
      ? p.open.replace(KEPT_AT, kept)
      : p.open
    : mode === 'locked'
      ? p[step]
      : '';

/** The whole section, as the view leaves it once every part is in place. */
export const compose = (p: SectionParts, mode: PassMode, step: 'offer' | 'key', kept = ''): string =>
  `${p.top}<div class="cr-rest" id="cr-rest">${restOf(p, mode, step, kept)}</div>${p.about}`;

// ---------- the key a browser keeps ----------

/** Where a browser keeps its key, in localStorage. */
export const PASS_KEY = 'ci-pass';

/** The part of localStorage the section uses. */
export interface Store {
  getItem: (key: string) => string | null;
  setItem: (key: string, value: string) => void;
  removeItem: (key: string) => void;
}

/** A key this browser keeps: the key, its activation at Polar, and when Polar last said it holds (ms). */
export interface Kept {
  key: string;
  activation: string;
  checked: number;
}

/** The key this browser keeps, or null: none, one written in another shape, or a browser that keeps nothing. */
export function readKept(s: Store | null): Kept | null {
  try {
    const raw = s?.getItem(PASS_KEY);
    if (!raw) return null;
    const v = JSON.parse(raw) as Partial<Kept> & { v?: unknown };
    if (
      v?.v !== 1 ||
      typeof v.key !== 'string' ||
      !v.key ||
      v.key.length > 200 ||
      typeof v.activation !== 'string' ||
      !v.activation ||
      v.activation.length > 100 ||
      typeof v.checked !== 'number' ||
      !isFinite(v.checked)
    )
      return null;
    return { key: v.key, activation: v.activation, checked: v.checked };
  } catch {
    return null;
  }
}

/** Keep a key. False when the browser refuses, as a private window or a full disk can. */
export function keep(s: Store | null, k: Kept): boolean {
  try {
    if (!s) return false;
    s.setItem(PASS_KEY, JSON.stringify({ v: 1, ...k }));
    return true;
  } catch {
    return false;
  }
}

/** Forget the key this browser keeps. */
export function forgetKept(s: Store | null): void {
  try {
    s?.removeItem(PASS_KEY);
  } catch {
    // Nothing kept that could be removed.
  }
}
