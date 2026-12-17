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
