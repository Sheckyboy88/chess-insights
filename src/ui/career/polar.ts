// What the page asks Polar about a key, once payments are on (src/config/payments.ts).
//
// Polar sells the pass and gives each buyer a licence key. The page asks Polar's endpoints for
// licence keys that are made for public clients, which need no secret: only the key the buyer
// pastes and the organisation's id. A key is activated once in each browser, which counts towards
// the limit set at Polar, and the activation's id is kept beside the key. A browser that keeps a
// key asks Polar again at most once a day whether it still holds, with that id, so that a
// refunded key, or a browser freed at Polar, locks again. docs/DATA.md links Polar's description
// of both requests, under "Polar". No address of Polar's is written here: the one the page asks is
// the one src/config/payments.ts names.
//
// Pure apart from the fetch it is handed: the career section passes the page's own, and the
// tests a stand-in (src/fixtures/mock-polar.ts).

import { MON } from '../../core/format.ts';
import type { Polar } from '../../config/payments.ts';

/** The part of fetch these need. */
export type Fetch = (
  url: string,
  init: RequestInit,
) => Promise<{ status: number; json: () => Promise<unknown> }>;

/** Why Polar did not activate a key. */
export type Refusal = 'unknown' | 'refused' | 'busy' | 'unreachable' | 'trouble';

/** What came of activating a key in this browser: the activation's id, or why not. */
export type Activation = { ok: true; id: string } | { ok: false; why: Refusal };

/** Whether a key kept in this browser still holds: 'unsure' when Polar could not say. */
export type Standing = 'good' | 'gone' | 'unsure';

/** What the page says when Polar does not activate a key. */
export const REFUSED: Record<Refusal, (p: Polar) => string> = {
  unknown: () => "Polar doesn't know this key. Check that it was copied whole.",
  refused: (p) =>
    `Polar won't unlock with this key. It is already in use in ${p.browsers} browser${p.browsers === 1 ? '' : 's'}, its limit, or it has been refunded or disabled. A browser can be freed in Polar's customer portal.`,
  busy: () => 'Polar asked for a pause. Try again in a minute.',
  unreachable: () => "Couldn't reach Polar. Check the connection and try again.",
  trouble: () => "Polar couldn't check the key just now. Try again in a few minutes.",
};

/** POST a JSON body to one of Polar's endpoints for licence keys, with no cookies, referrer or cache. */
const ask = (p: Polar, f: Fetch, what: 'activate' | 'validate', body: object) =>
  f(`${p.api}/v1/customer-portal/license-keys/${what}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    credentials: 'omit',
    cache: 'no-store',
    referrerPolicy: 'no-referrer',
  });

/** The JSON of an answer, or null when it is not JSON. */
const json = async (r: { json: () => Promise<unknown> }): Promise<Record<string, unknown> | null> => {
  try {
    const j = await r.json();
    return j && typeof j === 'object' ? (j as Record<string, unknown>) : null;
  } catch {
    return null;
  }
};

/**
 * Activate a key in this browser. `label` is what Polar's customer portal shows for this browser
 * among the key's activations, so that its buyer can tell which to free.
 */
export async function activate(p: Polar, f: Fetch, key: string, label: string): Promise<Activation> {
  let r: Awaited<ReturnType<Fetch>>;
  try {
    r = await ask(p, f, 'activate', { key, organization_id: p.organization, label });
  } catch {
    // No answer at all: offline, or a request the browser refused.
    return { ok: false, why: 'unreachable' };
  }
  if (r.status === 200) {
    const j = await json(r);
    const id = j && typeof j.id === 'string' && j.id ? j.id : '';
    return id ? { ok: true, id } : { ok: false, why: 'trouble' };
  }
  // 404: no such key. 422: nothing that could be a key, as an empty or garbled paste.
  if (r.status === 404 || r.status === 422) return { ok: false, why: 'unknown' };
  // 403: the key is at its limit of browsers, or refunded, disabled or expired.
  if (r.status === 403) return { ok: false, why: 'refused' };
  if (r.status === 429) return { ok: false, why: 'busy' };
  return { ok: false, why: 'trouble' };
}

/**
 * Ask whether a key kept in this browser still holds. Polar answers 404 when the key is refunded,
 * disabled or expired, or the activation has been freed. Anything but that, or a 200 for this
 * activation, leaves the question open, and the key stays: a buyer is never locked out because
 * Polar could not be asked.
 */
export async function validate(p: Polar, f: Fetch, key: string, activation: string): Promise<Standing> {
  try {
    const r = await ask(p, f, 'validate', {
      key,
      organization_id: p.organization,
      activation_id: activation,
    });
    if (r.status === 404) return 'gone';
    if (r.status !== 200) return 'unsure';
    const j = await json(r);
    if (!j) return 'unsure';
    const a = j.activation as { id?: unknown } | null | undefined;
    return j.status === 'granted' && a?.id === activation ? 'good' : 'gone';
  } catch {
    return 'unsure';
  }
}

/** The browser and its system, as a user agent names them: "Firefox on Android". */
export function browserName(ua: string): string {
  const browser = /Edg(e|A|iOS)?\//.test(ua)
    ? 'Edge'
    : /OPR\/|Opera/.test(ua)
      ? 'Opera'
      : /Firefox\/|FxiOS\//.test(ua)
        ? 'Firefox'
        : /Chrome\/|CriOS\//.test(ua)
          ? 'Chrome'
          : /Safari\//.test(ua)
            ? 'Safari'
            : 'A browser';
  const system = /Android/.test(ua)
    ? 'Android'
    : /iPhone|iPad|iPod/.test(ua)
      ? 'iOS'
      : /Windows/.test(ua)
        ? 'Windows'
        : /CrOS/.test(ua)
          ? 'ChromeOS'
          : /Mac OS X|Macintosh/.test(ua)
            ? 'Mac'
            : /Linux/.test(ua)
              ? 'Linux'
              : '';
  return system ? `${browser} on ${system}` : browser;
}

/** This browser's activation, as Polar's customer portal will list it: "Firefox on Android, Dec 19, 2026". */
export function label(ua: string, now: Date): string {
  return `${browserName(ua)}, ${MON[now.getMonth()]} ${now.getDate()}, ${now.getFullYear()}`;
}
