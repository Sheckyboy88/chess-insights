// A stand-in for Polar, which sells reports (src/config/payments.ts). One function takes a request
// and gives back what Polar would: a key activated in a browser, a key checked again, one of the
// ways either is refused, or a page in place of Polar's checkout. It serves the tests and the
// development server, where `pass=polar` in a report's address sells reports through it, so that
// nothing here or there ever sends Polar a request or takes a payment.
//
//   POST /v1/customer-portal/license-keys/activate   {key, organization_id, label}
//   POST /v1/customer-portal/license-keys/validate   {key, organization_id, activation_id?}
//   GET  /checkout                                   the page a buyer would pay on, and the key
//
// Its keys, each named for what Polar does with it:
//
//   SYNTHETIC-PASS            activates as often as it is pasted, and holds
//   SYNTHETIC-PASS-2          the same, for a second report: a key opens one report
//   SYNTHETIC-PASS-REFUNDED   activates, and is refunded at once: checked again, it is gone
//   SYNTHETIC-PASS-FULL       refused: in use in as many browsers as it allows
//   SYNTHETIC-PASS-BUSY       Polar asks for a pause (429)
//   SYNTHETIC-PASS-DOWN       Polar is in trouble (503)
//   SYNTHETIC-PASS-OFFLINE    no answer at all: the connection drops
//
// Any other key is one Polar does not know (404), as is any key of another organisation. A body
// that is not JSON, or lacks a field, is refused as Polar's validation refuses it (422).
//
// What it leaves out: it keeps no count of a key's activations, so that tests can share it, and
// it answers no preflight, since the development server serves it on the page's own origin. So
// SYNTHETIC-PASS activates again in a browser that has it, where Polar, at a limit of one, would
// refuse it: the page itself refuses a key it keeps for another report before it asks.

import type { Payments, Polar } from '../config/payments.ts';
import { MOCK_POLAR } from '../../tools/dev-api.ts';

/** The stand-in's organisation, in the shape of Polar's ids. */
export const MOCK_ORGANIZATION = '0ec0a6d5-6f63-4f7e-9b54-3a6b54c0ffee';

/** The key that works. The others are below. */
export const MOCK_KEY = 'SYNTHETIC-PASS';

/** Another key that works, for a second report bought in the same browser. */
export const MOCK_KEY_2 = 'SYNTHETIC-PASS-2';

/** How a development build sells through the stand-in. The price and the address for refunds are placeholders. */
export const STAND_IN: Polar = {
  provider: 'polar',
  api: MOCK_POLAR,
  organization: MOCK_ORGANIZATION,
  checkout: `${MOCK_POLAR}/checkout`,
  price: '$X',
  browsers: 1,
  refundDays: 14,
  support: 'refunds@example.com',
};

/**
 * How development sells reports, given what payments.ts says. It never asks Polar itself, as it
 * never asks chess.com or Lichess, unless `LIVE_API=1` took the stand-ins away (`standIns` false):
 * it sells through the stand-in for Polar when payments.ts sells, on the terms payments.ts sets
 * (the price, the browsers a key unlocks, the days for a refund and where to ask), and when the
 * address asks for it (`pass=polar`). Only development calls it (src/ui/career/career.ts), so a
 * build leaves it out.
 */
export function devPayments(set: Payments, search: string, standIns: boolean): Payments {
  if (set.provider === 'polar')
    return standIns
      ? {
          ...STAND_IN,
          price: set.price,
          browsers: set.browsers,
          refundDays: set.refundDays,
          support: set.support,
        }
      : set;
  return new URLSearchParams(search).get('pass') === 'polar' ? STAND_IN : set;
}

export interface PolarRequest {
  method: string;
  /** The path under the stand-in, without a query. */
  path: string;
  body: string;
}

export interface PolarReply {
  status: number;
  headers: Record<string, string>;
  body: string;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** The id the stand-in gives a key's activation: the same every time, so that tests can share it. */
export function activationOf(key: string): string {
  let h = 0x811c9dc5;
  for (let i = 0; i < key.length; i++) h = Math.imul(h ^ key.charCodeAt(i), 0x01000193) >>> 0;
  const hex = h.toString(16).padStart(8, '0');
  return `${hex}-0000-4000-8000-${hex}0000`;
}

const reply = (status: number, body: unknown): PolarReply => ({
  status,
  headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  body: body === undefined ? '' : JSON.stringify(body),
});

const notFound = (): PolarReply =>
  reply(404, { error: 'ResourceNotFound', detail: 'License key does not exist.' });

const missing = (field: string): PolarReply =>
  reply(422, { detail: [{ loc: ['body', field], msg: 'Field required', type: 'missing' }] });

/** A licence key as Polar describes it, granted. */
function granted(key: string, activation: string | null): Record<string, unknown> {
  const now = '2026-12-19T00:00:00Z';
  return {
    id: activationOf(`key:${key}`),
    created_at: now,
    modified_at: null,
    organization_id: MOCK_ORGANIZATION,
    customer_id: activationOf(`customer:${key}`),
    benefit_id: activationOf('benefit'),
    key,
    display_key: `****-${key.slice(-6)}`,
    status: 'granted',
    limit_activations: STAND_IN.browsers,
    usage: 0,
    limit_usage: null,
    validations: 1,
    last_validated_at: now,
    expires_at: null,
    activation: activation
      ? {
          id: activation,
          license_key_id: activationOf(`key:${key}`),
          label: 'A browser',
          meta: {},
          created_at: now,
          modified_at: null,
        }
      : null,
  };
}

const KEYS = new Set([
  'SYNTHETIC-PASS',
  'SYNTHETIC-PASS-2',
  'SYNTHETIC-PASS-REFUNDED',
  'SYNTHETIC-PASS-FULL',
  'SYNTHETIC-PASS-BUSY',
  'SYNTHETIC-PASS-DOWN',
  'SYNTHETIC-PASS-OFFLINE',
]);

const CHECKOUT = `<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><link rel="icon" href="data:,"><title>Stand-in checkout</title><body style="font:16px/1.5 system-ui,sans-serif;max-width:36em;margin:40px auto;padding:0 16px"><h1>Stand-in for Polar's checkout</h1><p>No payment is taken here. Polar would take the payment, then show the key in its customer portal.</p><p>The key: <code id="key">${MOCK_KEY}</code></p><p>A key opens one report. For a second report: ${MOCK_KEY_2}.</p><p>Other keys, to try what Polar refuses: SYNTHETIC-PASS-REFUNDED, SYNTHETIC-PASS-FULL, SYNTHETIC-PASS-BUSY, SYNTHETIC-PASS-DOWN, SYNTHETIC-PASS-OFFLINE.</p></body></html>`;

/** Answer a request as Polar would. 'network' means the connection drops with no answer. */
export function mockPolar(req: PolarRequest): PolarReply | 'network' {
  if (req.method === 'GET' && req.path === '/checkout')
    return {
      status: 200,
      headers: { 'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store' },
      body: CHECKOUT,
    };
  const m = /^\/v1\/customer-portal\/license-keys\/(activate|validate)$/.exec(req.path);
  // An address with no endpoint, answered as the framework Polar's API is built on (FastAPI) answers
  // one, without Polar's "ResourceNotFound": the page must not take it for Polar refusing a key.
  if (!m) return reply(404, { detail: 'Not Found' });
  if (req.method !== 'POST') return reply(405, { detail: 'Method Not Allowed' });
  let b: Record<string, unknown>;
  try {
    b = JSON.parse(req.body) as Record<string, unknown>;
    if (!b || typeof b !== 'object') throw new Error();
  } catch {
    return reply(422, { detail: [{ loc: ['body'], msg: 'JSON decode error', type: 'json_invalid' }] });
  }
  const key = b.key;
  if (typeof key !== 'string' || !key) return missing('key');
  if (typeof b.organization_id !== 'string') return missing('organization_id');
  if (!UUID.test(b.organization_id))
    return reply(422, {
      detail: [
        { loc: ['body', 'organization_id'], msg: 'Input should be a valid UUID', type: 'uuid_parsing' },
      ],
    });
  if (key === 'SYNTHETIC-PASS-OFFLINE') return 'network';
  if (key === 'SYNTHETIC-PASS-BUSY') {
    const r = reply(429, { detail: 'Too many requests' });
    return { ...r, headers: { ...r.headers, 'retry-after': '60' } };
  }
  if (key === 'SYNTHETIC-PASS-DOWN') return reply(503, { detail: 'Service unavailable' });
  if (!KEYS.has(key) || b.organization_id !== MOCK_ORGANIZATION) return notFound();

  if (m[1] === 'activate') {
    if (typeof b.label !== 'string' || !b.label) return missing('label');
    if (key === 'SYNTHETIC-PASS-FULL')
      return reply(403, { error: 'NotPermitted', detail: 'License key activation limit already reached' });
    const now = '2026-12-19T00:00:00Z';
    return reply(200, {
      id: activationOf(key),
      license_key_id: activationOf(`key:${key}`),
      label: b.label,
      meta: {},
      created_at: now,
      modified_at: null,
      license_key: granted(key, null),
    });
  }
  // Checked again: a refunded key, or an activation that is not this key's, is not found.
  const a = b.activation_id;
  if (a !== undefined && a !== null && (typeof a !== 'string' || !UUID.test(a)))
    return reply(422, {
      detail: [{ loc: ['body', 'activation_id'], msg: 'Input should be a valid UUID', type: 'uuid_parsing' }],
    });
  if (key === 'SYNTHETIC-PASS-REFUNDED' || key === 'SYNTHETIC-PASS-FULL') return notFound();
  if (a && a !== activationOf(key)) return notFound();
  return reply(200, granted(key, a ? a : null));
}
