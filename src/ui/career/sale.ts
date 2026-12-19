// Selling the pass in the page: a key the visitor pastes is asked of Polar and kept in the browser,
// and a kept key is asked of Polar again once a day. The career section makes a sale only in a
// build that sells (`VITE_SELLS`, from src/config/payments.ts), so that a build that does not
// holds none of this. What is asked of Polar, and how its answers are read, is in polar.ts.

import type { Payments, Polar } from '../../config/payments.ts';
import { forgetKept, keep, readKept, type Kept, type Store } from './pass.ts';
import { activate, label, REFUSED, validate, type Fetch } from './polar.ts';

/** What a sale needs of the page. */
export interface SaleEnv {
  /** How the pass is sold for the report showing. In development it can change with the address. */
  payments: () => Payments;
  fetch: Fetch;
  /** Where the key is kept: localStorage, or null when the browser keeps nothing. */
  store: Store | null;
  /** The visitor's clock (ms). */
  now: () => number;
  /** The browser's user agent, which names the browser in Polar's list of the key's activations. */
  userAgent: string;
  /** Draw the section again at a step, with the keyboard put on this element once it is in place ('' for nowhere). */
  redraw: (step: 'offer' | 'key', focus: string) => void;
  /** Say how the key went, in the box for it; `busy` while Polar is being asked. */
  say: (words: string, busy: boolean) => void;
}

export interface Sale {
  /** The service the pass is sold through for this report, or null when it is not sold. */
  polar: () => Polar | null;
  /** Whether this browser has unlocked the full career. */
  unlocked: () => boolean;
  /** The sentence the open part begins with: how it was unlocked. */
  keptLine: () => string;
  /** The visitor pressed "Unlock" with this key. */
  submit: (key: string) => void;
  /** The section was drawn: a kept key is asked of Polar again once a day has passed. */
  check: () => void;
  /** Another tab kept or forgot a key. */
  changed: () => void;
}

/** How long a kept key goes without being asked of Polar again. */
export const RECHECK_MS = 24 * 3600 * 1000;

/** How long after asking Polar about a kept key it is not asked again, when it could not say. */
export const RETRY_MS = 10 * 60 * 1000;

/** What the box for the key says once Polar no longer accepts a kept key. */
export const GONE =
  'Polar no longer accepts the key this browser kept, so the full career is locked again. It may have been refunded, or this browser freed at Polar.';

export function makeSale(env: SaleEnv): Sale {
  let kept: Kept | null = readKept(env.store);
  /** Unlocked with a key the browser would not keep: open until the page goes. */
  let tabOnly = false;
  let asking = false;
  let checking = false;
  /** When Polar was last asked about the kept key: not again within RETRY_MS, whatever it said. */
  let tried = -Infinity;
  const polar = (): Polar | null => {
    const p = env.payments();
    return p.provider === 'polar' ? p : null;
  };
  return {
    polar,
    unlocked: () => !!kept || tabOnly,
    keptLine: () =>
      tabOnly
        ? `<p class="cr-kept">Unlocked until this page is closed or reloaded. This browser isn't keeping the key, so it will need pasting again, and Polar counts each paste as one more browser.</p>`
        : `<p class="cr-kept">Unlocked with your key, which this browser keeps.</p>`,
    submit(key) {
      const p = polar();
      if (!p) return;
      if (asking) return env.say('Still asking Polar about the key…', true);
      asking = true;
      env.say('Asking Polar about the key…', true);
      void activate(p, env.fetch, key, label(env.userAgent, new Date(env.now()))).then((a) => {
        asking = false;
        if (!a.ok) return env.say(REFUSED[a.why](p), false);
        const k: Kept = { key, activation: a.id, checked: env.now() };
        if (keep(env.store, k)) kept = k;
        else tabOnly = true;
        env.say('', false);
        env.redraw('offer', '#cr-full-h');
      });
    },
    check() {
      const p = polar();
      const k = kept;
      const t = env.now();
      // A time ahead of the clock, kept while the clock was wrong, is due now.
      const due = k ? k.checked > t || t - k.checked >= RECHECK_MS : false;
      if (!p || !k || checking || !due || (tried <= t && t - tried < RETRY_MS)) return;
      checking = true;
      tried = t;
      void validate(p, env.fetch, k.key, k.activation).then((s) => {
        checking = false;
        // Only the key that was asked about is judged: another tab may have kept another since.
        const now = readKept(env.store);
        if (!now || now.key !== k.key || now.activation !== k.activation) {
          kept = now;
          return;
        }
        if (s === 'good') {
          kept = { ...k, checked: env.now() };
          keep(env.store, kept);
        } else if (s === 'gone') {
          forgetKept(env.store);
          kept = null;
          // Said first, so that the box for a key comes with it, whenever it comes.
          env.say(GONE, false);
          env.redraw('key', '');
        }
        // 'unsure': Polar could not say. The key stays, and is asked about again at a drawing
        // once RETRY_MS has passed.
      });
    },
    changed() {
      kept = readKept(env.store);
    },
  };
}
