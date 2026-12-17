// Whether the part of the career that the pass unlocks is shown, locked, or not offered at all.
// See src/config/payments.ts.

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
 * The mode for a report. `unlocked` is whether the visitor has unlocked the preview in this
 * tab. With payments off and no preview asked for, the mode is 'off'.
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

/** The part below the free records that a mode shows: the paid part open, a step of the locked part, or nothing. */
export const restOf = (p: SectionParts, mode: PassMode, step: 'offer' | 'key'): string =>
  mode === 'open' ? p.open : mode === 'locked' ? p[step] : '';

/** The whole section, as the view leaves it once every part is in place. */
export const compose = (p: SectionParts, mode: PassMode, step: 'offer' | 'key'): string =>
  `${p.top}<div class="cr-rest" id="cr-rest">${restOf(p, mode, step)}</div>${p.about}`;
