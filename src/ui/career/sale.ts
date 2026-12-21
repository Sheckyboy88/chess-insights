// Selling reports in the page: a key the visitor pastes on a report is asked of Polar and kept in
// the browser with that report's accounts, and a kept key is asked of Polar again once a day while
// its report is shown. One payment is one report: a key opens the report it was pasted on, and a
// report with every account of it, and no other (`covers` in pass.ts). The career section makes a
// sale only in a build that sells (`VITE_SELLS`, from src/config/payments.ts), so that a build that
// does not holds none of this. What is asked of Polar, and how its answers are read, is in polar.ts.

import type { Payments, Polar } from '../../config/payments.ts';
import { covers, keepAll, readKept, reportOf, type Kept, type Store } from './pass.ts';
import { activate, label, REFUSED, validate, type Fetch } from './polar.ts';

/** What a sale needs of the page. */
export interface SaleEnv {
  /** How reports are sold. In development it can change with the address. */
  payments: () => Payments;
  fetch: Fetch;
  /** Where the keys are kept: localStorage, or null when the browser keeps nothing. */
  store: Store | null;
  /** The visitor's clock (ms). */
  now: () => number;
  /** The browser's user agent, which names the browser in Polar's list of the key's activations. */
  userAgent: string;
  /** Draw the section again at a step, with the keyboard put on this element once it is in place ('' for nowhere). */
  redraw: (step: 'offer' | 'key', focus: string) => void;
  /** Say how the key went, in the box for it; `busy` while Polar is being asked. */
  say: (words: string, busy: boolean) => void;
  /** A report's accounts in a few words, for a key that opens another report: "hikaru on chess.com". */
  name: (accounts: readonly string[]) => string;
  /**
   * Polar no longer accepts the key kept for the report with these accounts, and it is forgotten:
   * the view locks that report, and any it opened, and says why where it shows.
   */
  lost: (accounts: readonly string[]) => void;
}

export interface Sale {
  /** The service reports are sold through, or null when they are not sold. */
  polar: () => Polar | null;
  /** Whether this browser has unlocked the full career of the report with these accounts. */
  unlocked: (report: readonly string[]) => boolean;
  /** The sentence the open part of that report begins with: how it was unlocked. */
  keptLine: (report: readonly string[]) => string;
  /** The visitor pressed "Unlock" with this key on the report with these accounts. */
  submit: (key: string, report: readonly string[]) => void;
  /** That report was drawn: the key that opens it is asked of Polar again once a day has passed. */
  check: (report: readonly string[]) => void;
  /** Another tab kept or forgot a key. */
  changed: () => void;
}

/** How long a kept key goes without being asked of Polar again. */
export const RECHECK_MS = 24 * 3600 * 1000;

/** How long after asking Polar about a kept key it is not asked again, when it could not say. */
export const RETRY_MS = 10 * 60 * 1000;

/** What the box for the key says once Polar no longer accepts the key kept for the report showing. */
export const GONE =
  'Polar no longer accepts the key this browser kept for this report, so its full career is locked again. It may have been refunded, or this browser freed at Polar.';

/** What the open part says when it was unlocked with a key the browser keeps. */
export const KEPT_LINE = `<p class="cr-kept">Unlocked with your key, which this browser keeps.</p>`;

/** What it says when the browser would not keep the key: open until the page goes. */
export const TAB_LINE = `<p class="cr-kept">Unlocked until this page is closed or reloaded: this browser isn't keeping the key. Download the report now to keep a copy. To open it here again, free this browser in Polar's customer portal, then paste the key.</p>`;

/** What the box says about a key this browser keeps for another report: Polar is not asked. */
export const elsewhere = (name: string): string =>
  `This key opened another report: ${name}. A key opens only the report it was bought for.`;

/** One key, as `tried` and `checking` know it. */
const id = (k: Kept): string => `${k.key}\n${k.activation}`;

export function makeSale(env: SaleEnv): Sale {
  let kept: Kept[] = readKept(env.store);
  /** Reports unlocked with a key the browser would not keep: open until the page goes. */
  const tabOnly: { key: string; accounts: string[] }[] = [];
  let asking = false;
  /** The keys Polar is being asked about again. */
  const checking = new Set<string>();
  /** When Polar was last asked about each kept key: not again within RETRY_MS, whatever it said. */
  const tried = new Map<string, number>();
  const polar = (): Polar | null => {
    const p = env.payments();
    return p.provider === 'polar' ? p : null;
  };
  /** The kept key that opens a report, if any. */
  const keyFor = (report: readonly string[]): Kept | undefined =>
    kept.find((k) => covers(k.accounts, report));
  return {
    polar,
    unlocked: (report) => !!keyFor(report) || tabOnly.some((t) => covers(t.accounts, report)),
    keptLine: (report) => (keyFor(report) ? KEPT_LINE : TAB_LINE),
    submit(key, report) {
      const p = polar();
      if (!p) return;
      if (asking) return env.say('Still asking Polar about the key…', true);
      // A key this browser keeps for another report is not sent: Polar would count a second
      // browser, or refuse it at its limit, and a key opens one report however it is pasted.
      const other = [...kept, ...tabOnly].find((k) => k.key === key);
      if (other) return env.say(elsewhere(env.name(other.accounts)), false);
      const accounts = reportOf(report);
      asking = true;
      env.say('Asking Polar about the key…', true);
      void activate(p, env.fetch, key, label(env.userAgent, new Date(env.now()))).then((a) => {
        asking = false;
        if (!a.ok) return env.say(REFUSED[a.why](p), false);
        // Read again first: another tab may have kept a key meanwhile, this one included.
        const all = [
          ...readKept(env.store).filter((k) => k.key !== key),
          { key, activation: a.id, accounts, checked: env.now() },
        ];
        if (keepAll(env.store, all)) kept = readKept(env.store);
        else tabOnly.push({ key, accounts });
        env.say('', false);
        env.redraw('offer', '#cr-full-h');
      });
    },
    check(report) {
      const p = polar();
      const k = keyFor(report);
      const t = env.now();
      if (!p || !k) return;
      const at = tried.get(id(k)) ?? -Infinity;
      // A time ahead of the clock, kept while the clock was wrong, is due now.
      const due = k.checked > t || t - k.checked >= RECHECK_MS;
      if (checking.has(id(k)) || !due || (at <= t && t - at < RETRY_MS)) return;
      checking.add(id(k));
      tried.set(id(k), t);
      void validate(p, env.fetch, k.key, k.activation).then((s) => {
        checking.delete(id(k));
        // Only the key that was asked about is judged: another tab may have forgotten it since,
        // or kept others.
        const now = readKept(env.store);
        const still = now.find((x) => id(x) === id(k));
        kept = now;
        if (!still || s === 'unsure') return;
        // 'unsure': Polar could not say. The key stays, and is asked about again at a drawing once
        // RETRY_MS has passed.
        if (s === 'good') {
          keepAll(
            env.store,
            now.map((x) => (x === still ? { ...x, checked: env.now() } : x)),
          );
          kept = readKept(env.store);
          return;
        }
        // 'gone': refunded, disabled or expired, or this browser freed at Polar.
        const rest = now.filter((x) => x !== still);
        keepAll(env.store, rest);
        kept = rest;
        env.lost(still.accounts);
      });
    },
    changed() {
      kept = readKept(env.store);
    },
  };
}
