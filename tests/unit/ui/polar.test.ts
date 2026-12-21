// Selling reports, below the page: what is asked of Polar about a key and how each of its answers
// is read (src/ui/career/polar.ts), the keys a browser keeps, each for its report
// (src/ui/career/pass.ts), the offer and the terms of sale (src/ui/career/offer.ts), and the
// stand-in for Polar that development and the tests sell through (src/fixtures/mock-polar.ts).
// How the career section uses them is in career-view.test.ts.

import { describe, expect, it } from 'vitest';
import type { Polar } from '../../../src/config/payments.ts';
import { JSDOM } from 'jsdom';
import {
  activationOf,
  MOCK_KEY,
  MOCK_KEY_2,
  MOCK_ORGANIZATION,
  mockPolar,
  STAND_IN,
} from '../../../src/fixtures/mock-polar.ts';
import { reportName, soldHtml, termsHtml } from '../../../src/ui/career/offer.ts';
import {
  sameReport,
  keepAll,
  PASS_KEY,
  passMode,
  readKept,
  reportOf,
  type Kept,
  type Store,
} from '../../../src/ui/career/pass.ts';
import {
  activate,
  browserName,
  inTime,
  label,
  POLAR_WAIT_MS,
  REFUSED,
  validate,
  type Fetch,
} from '../../../src/ui/career/polar.ts';

const POLAR: Polar = {
  provider: 'polar',
  api: 'https://polar.test',
  organization: MOCK_ORGANIZATION,
  checkout: 'https://polar.test/checkout/link',
  price: '$X',
  browsers: 3,
  refundDays: 14,
  support: 'refunds@example.com',
};

/** A fetch that answers with `status` and `body`, and writes down what it was asked. */
function answering(status: number, body: unknown = {}): { f: Fetch; asked: [string, RequestInit][] } {
  const asked: [string, RequestInit][] = [];
  return {
    asked,
    f: (url, init) => {
      asked.push([url, init]);
      return Promise.resolve({
        status,
        json: () => Promise.resolve(typeof body === 'string' ? (JSON.parse(body) as unknown) : body),
      });
    },
  };
}

/** The stand-in for Polar, as a fetch: the page's requests answered as the development server answers them. */
function standIn(): { f: Fetch; asked: { path: string; body: Record<string, unknown> }[] } {
  const asked: { path: string; body: Record<string, unknown> }[] = [];
  return {
    asked,
    f: (url, init) => {
      const path = url.slice(POLAR.api.length);
      asked.push({ path, body: JSON.parse(init.body as string) as Record<string, unknown> });
      const r = mockPolar({ method: init.method ?? 'GET', path, body: init.body as string });
      if (r === 'network') return Promise.reject(new TypeError('Failed to fetch'));
      return Promise.resolve({
        status: r.status,
        json: () => Promise.resolve(JSON.parse(r.body) as unknown),
      });
    },
  };
}

/** An in-memory localStorage, or one that refuses to keep anything. */
function memory(refuses = false): Store & { map: Map<string, string> } {
  const map = new Map<string, string>();
  return {
    map,
    getItem: (k) => map.get(k) ?? null,
    setItem: (k, v) => {
      if (refuses) throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
      map.set(k, v);
    },
    removeItem: (k) => void map.delete(k),
  };
}

describe('asking Polar to activate a key', () => {
  it('posts the key, the organisation and the label as JSON, with no cookies, referrer or cache', async () => {
    const { f, asked } = answering(200, { id: 'a1' });
    await activate(POLAR, f, 'KEY-1', 'Firefox on Android, Dec 19, 2026');
    expect(asked).toHaveLength(1);
    const [url, init] = asked[0];
    expect(url).toBe('https://polar.test/v1/customer-portal/license-keys/activate');
    expect(init).toMatchObject({
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      credentials: 'omit',
      cache: 'no-store',
      referrerPolicy: 'no-referrer',
    });
    expect(JSON.parse(init.body as string)).toEqual({
      key: 'KEY-1',
      organization_id: MOCK_ORGANIZATION,
      label: 'Firefox on Android, Dec 19, 2026',
    });
  });

  it('gives the activation’s id for a 200, and reads every refusal Polar documents', async () => {
    expect(await activate(POLAR, answering(200, { id: 'a1' }).f, 'K', 'L')).toEqual({ ok: true, id: 'a1' });
    const why = async (status: number, body: unknown = {}) => {
      const a = await activate(POLAR, answering(status, body).f, 'K', 'L');
      return a.ok ? 'ok' : a.why;
    };
    expect(await why(404, { error: 'ResourceNotFound', detail: 'License key does not exist.' })).toBe(
      'unknown',
    );
    expect(await why(422)).toBe('unknown');
    expect(await why(403, { error: 'NotPermitted' })).toBe('refused');
    // The same statuses without Polar's words are not Polar's refusals: something else answered.
    expect(await why(404)).toBe('trouble');
    expect(await why(404, { detail: 'Not Found' })).toBe('trouble');
    expect(await why(403)).toBe('trouble');
    expect(await why(403, '"Forbidden"')).toBe('trouble');
    expect(await why(429)).toBe('busy');
    expect(await why(500)).toBe('trouble');
    expect(await why(503)).toBe('trouble');
    // A 200 that is not an activation is no unlock.
    expect(await why(200, {})).toBe('trouble');
    expect(await why(200, { id: '' })).toBe('trouble');
    expect(await why(200, { id: 7 })).toBe('trouble');
    expect(await why(200, '"text"')).toBe('trouble');
    const f: Fetch = () =>
      Promise.resolve({ status: 200, json: () => Promise.reject(new SyntaxError('Unexpected token')) });
    expect(await activate(POLAR, f, 'K', 'L')).toEqual({ ok: false, why: 'trouble' });
  });

  it('says Polar could not be reached when the request gets no answer at all', async () => {
    const f: Fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await activate(POLAR, f, 'K', 'L')).toEqual({ ok: false, why: 'unreachable' });
  });

  it('has words for every refusal, naming how many browsers a key unlocks', () => {
    expect(REFUSED.unknown(POLAR)).toBe("Polar doesn't know this key. Check that it was copied whole.");
    expect(REFUSED.refused(POLAR)).toMatch(
      /^Polar won't unlock with this key\. It may already be in use in 3 browsers, its limit,/,
    );
    expect(REFUSED.refused({ ...POLAR, browsers: 1 })).toBe(
      "Polar won't unlock with this key. It may already be in use, in this browser or another, or have been refunded or disabled. A browser can be freed in Polar's customer portal.",
    );
    for (const w of Object.values(REFUSED)) expect(w(POLAR)).toMatch(/^[A-Z].*\.$/);
  });
});

describe('asking Polar whether a kept key still holds', () => {
  it('posts the key, the organisation and the activation', async () => {
    const { f, asked } = answering(200, { status: 'granted', activation: { id: 'a1' } });
    expect(await validate(POLAR, f, 'K', 'a1')).toBe('good');
    expect(asked[0][0]).toBe('https://polar.test/v1/customer-portal/license-keys/validate');
    expect(JSON.parse(asked[0][1].body as string)).toEqual({
      key: 'K',
      organization_id: MOCK_ORGANIZATION,
      activation_id: 'a1',
    });
  });

  it('is gone only when Polar says so: its own 404, or a 200 that says the key is revoked or disabled', async () => {
    const v = (status: number, body: unknown = {}) => validate(POLAR, answering(status, body).f, 'K', 'a1');
    expect(await v(404, { error: 'ResourceNotFound', detail: 'License key does not exist.' })).toBe('gone');
    expect(await v(200, { status: 'revoked', activation: { id: 'a1' } })).toBe('gone');
    expect(await v(200, { status: 'disabled' })).toBe('gone');
    // A 200 that grants the key holds, with this activation or none named, which Polar may leave out.
    expect(await v(200, { status: 'granted', activation: { id: 'a1' } })).toBe('good');
    expect(await v(200, { status: 'granted', activation: null })).toBe('good');
    expect(await v(200, { status: 'granted' })).toBe('good');
  });

  it('keeps the key when something other than Polar answers, or Polar answers in another shape', async () => {
    const v = (status: number, body: unknown = {}) => validate(POLAR, answering(status, body).f, 'K', 'a1');
    // A 404 from a proxy, or from an address written wrong, is not Polar's.
    expect(await v(404)).toBe('unsure');
    expect(await v(404, { detail: 'Not Found' })).toBe('unsure');
    expect(await v(404, '"Not Found"')).toBe('unsure');
    // Polar answers 404 for an activation that is not the key's: a 200 naming another is not Polar.
    expect(await v(200, { status: 'granted', activation: { id: 'a2' } })).toBe('unsure');
    expect(await v(200, {})).toBe('unsure');
    expect(await v(200, { status: 'expired' })).toBe('unsure');
  });

  it('is unsure, and the key stays, whenever Polar cannot say', async () => {
    const v = (status: number, body: unknown = {}) => validate(POLAR, answering(status, body).f, 'K', 'a1');
    for (const status of [400, 403, 422, 429, 500, 502, 503])
      expect(await v(status), String(status)).toBe('unsure');
    expect(await v(200, '"text"')).toBe('unsure');
    const offline: Fetch = () => Promise.reject(new TypeError('Failed to fetch'));
    expect(await validate(POLAR, offline, 'K', 'a1')).toBe('unsure');
    const garbled: Fetch = () =>
      Promise.resolve({ status: 200, json: () => Promise.reject(new SyntaxError('x')) });
    expect(await validate(POLAR, garbled, 'K', 'a1')).toBe('unsure');
  });
});

describe('the time Polar is given to answer', () => {
  it('is twenty seconds, after which the request is taken as unanswered and a late answer is not read', async () => {
    expect(POLAR_WAIT_MS).toBe(20_000);
    const timers: { fn: () => void; ms: number }[] = [];
    let answer: (r: { status: number; json: () => Promise<unknown> }) => void = () => undefined;
    const slow: Fetch = () => new Promise((r) => (answer = r));
    const f = inTime(slow, POLAR_WAIT_MS, (fn, ms) => timers.push({ fn, ms }));
    const asked = activate(POLAR, f, 'K', 'L');
    expect(timers.map((t) => t.ms)).toEqual([20_000]);
    timers[0].fn();
    expect(await asked).toEqual({ ok: false, why: 'unreachable' });
    // The answer that comes after changes nothing.
    answer({ status: 200, json: () => Promise.resolve({ id: 'a1' }) });
    expect(await asked).toEqual({ ok: false, why: 'unreachable' });
    const checked = validate(POLAR, f, 'K', 'a1');
    timers[1].fn();
    expect(await checked).toBe('unsure');
  });

  it('counts the body of the answer in the twenty seconds: a status with no body after it is no answer', async () => {
    const timers: (() => void)[] = [];
    const never = () => new Promise<unknown>(() => undefined);
    const f = (status: number): Fetch =>
      inTime(
        () => Promise.resolve({ status, json: never }),
        POLAR_WAIT_MS,
        (fn) => timers.push(fn),
      );
    const asked = activate(POLAR, f(200), 'K', 'L');
    const refused = activate(POLAR, f(404), 'K', 'L');
    const checked = validate(POLAR, f(200), 'K', 'a1');
    const gone = validate(POLAR, f(404), 'K', 'a1');
    // The statuses have come, and the bodies are still on their way when the time runs out.
    await new Promise((done) => setTimeout(done, 0));
    for (const t of timers) t();
    expect(await asked).toEqual({ ok: false, why: 'trouble' });
    expect(await refused).toEqual({ ok: false, why: 'trouble' });
    expect(await checked).toBe('unsure');
    expect(await gone).toBe('unsure');
  });

  it('changes nothing for an answer that comes in time', async () => {
    const timers: (() => void)[] = [];
    const f = inTime(answering(200, { id: 'a1' }).f, POLAR_WAIT_MS, (fn) => timers.push(fn));
    expect(await activate(POLAR, f, 'K', 'L')).toEqual({ ok: true, id: 'a1' });
    // The time runs out later, after the answer: nothing happens.
    timers[0]();
    const failing = inTime(
      () => Promise.reject(new TypeError('Failed to fetch')),
      1000,
      () => undefined,
    );
    expect(await activate(POLAR, failing, 'K', 'L')).toEqual({ ok: false, why: 'unreachable' });
  });
});

describe('the label of an activation', () => {
  it('names the browser and its system as a user agent gives them', () => {
    const cases: [string, string][] = [
      [
        'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
        'Chrome on Android',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Mobile/15E148 Safari/604.1',
        'Safari on iOS',
      ],
      [
        'Mozilla/5.0 (iPhone; CPU iPhone OS 18_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) CriOS/131.0.6778.73 Mobile/15E148 Safari/604.1',
        'Chrome on iOS',
      ],
      [
        'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.1 Safari/605.1.15',
        'Safari on Mac',
      ],
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64; rv:133.0) Gecko/20100101 Firefox/133.0',
        'Firefox on Windows',
      ],
      [
        'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 Edg/131.0.0.0',
        'Edge on Windows',
      ],
      [
        'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36 OPR/115.0.0.0',
        'Opera on Linux',
      ],
      [
        'Mozilla/5.0 (X11; CrOS x86_64 14541.0.0) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36',
        'Chrome on ChromeOS',
      ],
      ['Mozilla/5.0 (linux) AppleWebKit/537.36 (KHTML, like Gecko) jsdom/26.1.0', 'A browser'],
      ['', 'A browser'],
    ];
    for (const [ua, name] of cases) expect(browserName(ua), ua).toBe(name);
  });

  it('adds the day it was activated, in the visitor’s own calendar', () => {
    expect(
      label(
        'Mozilla/5.0 (Windows NT 10.0; rv:133.0) Gecko/20100101 Firefox/133.0',
        new Date(2026, 11, 19, 23, 30),
      ),
    ).toBe('Firefox on Windows, Dec 19, 2026');
  });
});

describe('the keys a browser keeps', () => {
  const k = (key: string, accounts: string[], checked = 5): Kept => ({
    key,
    activation: `a-${key}`,
    accounts,
    checked,
  });

  it('are written under ci-pass with a format number, each with its report, and read back', () => {
    const s = memory();
    expect(readKept(s)).toEqual([]);
    const keys = [k('K', ['chess.com:hikaru']), k('L', ['file:0123456789abcdef', 'lichess:ben'])];
    expect(keepAll(s, keys)).toBe(true);
    expect(JSON.parse(s.map.get(PASS_KEY)!)).toEqual({ v: 2, keys });
    expect(readKept(s)).toEqual(keys);
    // None left: nothing is kept at all.
    expect(keepAll(s, [])).toBe(true);
    expect(s.map.has(PASS_KEY)).toBe(false);
    expect(readKept(s)).toEqual([]);
  });

  it('are read with the accounts of each report once and in order, every one of them however many', () => {
    const s = memory();
    s.map.set(
      PASS_KEY,
      JSON.stringify({ v: 2, keys: [k('K', ['lichess:ben', 'chess.com:hikaru', 'lichess:ben'])] }),
    );
    expect(readKept(s)).toEqual([k('K', ['chess.com:hikaru', 'lichess:ben'])]);
    // A key is a report paid for: none is let go to make room for another.
    const many = Array.from({ length: 1000 }, (_, i) => k(`K${i}`, [`chess.com:p${i}`]));
    expect(keepAll(s, many)).toBe(true);
    expect(readKept(s)).toEqual(many);
  });

  it('pass over a key in another shape, and are none when what is kept is in another shape', () => {
    const s = memory();
    const read = (raw: unknown): unknown => {
      s.map.set(PASS_KEY, typeof raw === 'string' ? raw : JSON.stringify(raw));
      return readKept(s);
    };
    const good = k('K', ['chess.com:hikaru']);
    for (const raw of [
      '{',
      'null',
      '"K"',
      { key: 'K', activation: 'a1', checked: 5 },
      // The first format, of one key for every report. Payments were never on, so no browser has it.
      { v: 1, key: 'K', activation: 'a1', checked: 5 },
      { v: 2 },
      { v: 2, keys: good },
      { v: 3, keys: [good] },
    ])
      expect(read(raw), JSON.stringify(raw)).toEqual([]);
    for (const bad of [
      { ...good, key: '' },
      { ...good, key: 'K'.repeat(201) },
      { ...good, activation: '' },
      { ...good, activation: 'a'.repeat(101) },
      { ...good, accounts: [] },
      { ...good, accounts: 'chess.com:hikaru' },
      { ...good, accounts: ['a', 'b', 'c', 'd', 'e'] },
      { ...good, accounts: [''] },
      { ...good, accounts: ['x'.repeat(61)] },
      { ...good, accounts: [5] },
      { ...good, checked: '5' },
      { ...good, checked: null },
      null,
    ])
      expect(read({ v: 2, keys: [bad, good] }), JSON.stringify(bad)).toEqual([good]);
  });

  it('are not kept, and say so, where the browser refuses, and reading never throws', () => {
    const keys = [k('K', ['chess.com:hikaru'])];
    expect(keepAll(memory(true), keys)).toBe(false);
    expect(keepAll(null, keys)).toBe(false);
    const throws: Store = {
      getItem: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
      setItem: () => undefined,
      removeItem: () => {
        throw new DOMException('The operation is insecure.', 'SecurityError');
      },
    };
    expect(readKept(throws)).toEqual([]);
    expect(keepAll(throws, [])).toBe(false);
    expect(readKept(null)).toEqual([]);
  });

  it('each open the report bought on, its accounts in any order, and no other', () => {
    const bought = reportOf(['lichess:ben', 'chess.com:hikaru', 'chess.com:hikaru']);
    expect(bought).toEqual(['chess.com:hikaru', 'lichess:ben']);
    expect(sameReport(bought, bought)).toBe(true);
    expect(sameReport(bought, reportOf(['lichess:ben', 'chess.com:hikaru']))).toBe(true);
    // An account added is another report: the filters could leave out every game of the accounts
    // bought, and show the added one alone. So is an account taken out.
    expect(sameReport(bought, reportOf([...bought, 'file:0123456789abcdef']))).toBe(false);
    expect(sameReport(bought, ['chess.com:hikaru'])).toBe(false);
    expect(sameReport(bought, ['lichess:ben', 'lichess:hikaru'])).toBe(false);
    expect(sameReport([], bought)).toBe(false);
    expect(sameReport([], [])).toBe(false);
  });
});

describe('the offer and the terms of sale', () => {
  const ONE: Polar = { ...POLAR, browsers: 1 };
  const text = (html: string): string => {
    const d = new JSDOM(`<div>${html}</div>`).window.document;
    return d.body.textContent ?? '';
  };
  const dom = (html: string) => new JSDOM(`<div id="x">${html}</div>`).window.document;

  it('names a report by its accounts', () => {
    expect(reportName(['chess.com:hikaru'])).toBe('hikaru on chess.com');
    expect(reportName(['chess.com:hikaru', 'lichess:ben'])).toBe('hikaru on chess.com and ben on Lichess');
    expect(reportName(['chess.com:a', 'file:0123456789abcdef', 'file:fedcba9876543210', 'lichess:b'])).toBe(
      'a on chess.com, b on Lichess and 2 PGN files',
    );
    expect(reportName(['file:0123456789abcdef'])).toBe('a PGN file');
    expect(reportName([])).toBe('this report');
  });

  it('says what one payment buys and what it does not, before the checkout opens', () => {
    const d = dom(soldHtml('offer', ONE, 'hikaru on chess.com'));
    const buy = d.getElementById('cr-buy')!;
    expect(buy.textContent).toBe('Unlock this report, $X');
    expect([buy.getAttribute('href'), buy.getAttribute('target'), buy.getAttribute('rel')]).toEqual([
      ONE.checkout,
      '_blank',
      'noopener',
    ]);
    expect([...d.querySelectorAll('.cr-pass-note')].map((n) => n.textContent)).toEqual([
      "One report: hikaru on chess.com, in this browser. Pay once through Polar, paste the key it gives you here, and download a copy to keep. Add any other accounts of yours first: a key doesn't open a report with an account added.",
      "This site reads the games chess.com and Lichess share in public. Either can change or stop that at any time, and this site could then stop working. You're buying this report as it stands today, not updates. Refunds within 14 days of paying.",
    ]);
    // Both come before the checkout's link, in reading order and so in the keyboard's, and the
    // plain line describes the link to a screen reader.
    for (const note of d.querySelectorAll('.cr-pass-note'))
      expect(
        note.compareDocumentPosition(buy) & d.defaultView!.Node.DOCUMENT_POSITION_FOLLOWING,
      ).toBeTruthy();
    expect(buy.getAttribute('aria-describedby')).toBe('cr-plain');
    expect(d.getElementById('cr-plain')!.classList.contains('cr-plain')).toBe(true);
    // The refund window is the one set for the sale.
    const plain = (refundDays: number): string | null =>
      dom(soldHtml('offer', { ...ONE, refundDays }, 'x')).querySelector('.cr-plain')!.textContent;
    expect(plain(30)).toMatch(/ Refunds within 30 days of paying\.$/);
    expect(plain(1)).toMatch(/ Refunds within 1 day of paying\.$/);
    // The terms come after, folded away under their name.
    const terms = d.querySelector('details.cr-terms')!;
    expect(terms.querySelector('summary')!.textContent).toBe('Terms of sale');
    expect(terms.hasAttribute('open')).toBe(false);
    // The box for a key has them too.
    expect(
      dom(soldHtml('key', ONE, 'hikaru on chess.com')).querySelector('#cr-key + details.cr-terms'),
    ).not.toBeNull();
  });

  it('are plain about the report, the key, the data it depends on, refunds and privacy', () => {
    const d = dom(termsHtml(ONE, 'hikaru on chess.com and ben on Lichess'));
    const items = [...d.querySelectorAll('li')].map((li) => li.textContent);
    expect(items).toEqual([
      'What you buy. The full career of one report, hikaru on chess.com and ben on Lichess, as this site works it out on the day you pay: every record, the streak chart, the calendar, year by year and when you play. It opens in the browser where you paste the key, and you can download it as one file. A report with an account added or taken out is another report.',
      "What you don't. A subscription, or a promise that the site will keep loading new games. It reads the games chess.com and Lichess share in public, which either can change or stop at any time, and it isn't affiliated with either.",
      'If the site stops working. The file you downloaded holds the report as it was when you saved it, and opens in any browser without this site, chess.com or Lichess.',
      "Your key. Polar sells the report and gives you the key, which opens it in one browser. A browser can forget the key: a private window once it's closed, Safari after seven days without a visit, or clearing this site's data. Free that browser in Polar's customer portal, then paste the key again.",
      'Refunds. Ask within 14 days of paying, at refunds@example.com. After that there are no refunds, except where the law gives you one.',
      'Privacy. The key goes to Polar to be checked, with a label naming this browser and the day, and stays in this browser. Your games are never sent. Polar keeps what you give it at checkout.',
    ]);
    expect(d.querySelector('a')!.getAttribute('href')).toBe('mailto:refunds@example.com');
    // A day is one day, and an address for refunds is a link only when it is an email or https.
    expect(text(termsHtml({ ...ONE, refundDays: 1 }, 'x'))).toContain('Ask within 1 day of paying');
    const web = dom(termsHtml({ ...ONE, support: 'https://help.example/refunds?a=1&b=2' }, 'x'));
    expect(web.querySelector('a')!.getAttribute('href')).toBe('https://help.example/refunds?a=1&b=2');
    const other = dom(termsHtml({ ...ONE, support: 'javascript:alert(1)' }, 'x'));
    expect(other.querySelector('a')).toBeNull();
    expect(other.body.textContent).toContain('at javascript:alert(1).');
    // Up to more browsers, when Polar's limit allows them.
    expect(text(termsHtml(POLAR, 'x'))).toContain('which opens it in up to 3 browsers.');
  });

  it('write what they are given as text', () => {
    const d = dom(
      soldHtml('offer', { ...ONE, price: '<b>$X</b>', checkout: 'https://x.test/"><i>' }, '<img src=x>'),
    );
    expect(d.querySelector('img, i, #cr-buy b')).toBeNull();
    expect(d.getElementById('cr-buy')!.getAttribute('href')).toBe('https://x.test/"><i>');
    expect(d.getElementById('cr-buy')!.textContent).toBe('Unlock this report, <b>$X</b>');
  });
});

describe('the preview, once a payment service is set', () => {
  it('is never offered, so that it can never open the pass for free', () => {
    expect(passMode({ provider: 'none' }, '?pass=preview', false)).toEqual({ mode: 'locked', preview: true });
    expect(passMode(POLAR, '?pass=preview', false)).toEqual({ mode: 'off', preview: false });
    expect(passMode(POLAR, '?pass=preview', true)).toEqual({ mode: 'off', preview: false });
  });
});

describe('the stand-in for Polar', () => {
  const ask = (path: string, body: unknown, method = 'POST') =>
    mockPolar({ method, path, body: typeof body === 'string' ? body : JSON.stringify(body) });
  const status = (r: ReturnType<typeof mockPolar>): number | 'network' => (r === 'network' ? r : r.status);
  const json = (r: ReturnType<typeof mockPolar>): Record<string, unknown> =>
    r === 'network' ? {} : (JSON.parse(r.body) as Record<string, unknown>);
  const A = '/v1/customer-portal/license-keys/activate';
  const V = '/v1/customer-portal/license-keys/validate';
  const of = (key: string, more: object = {}) => ({ key, organization_id: MOCK_ORGANIZATION, ...more });

  it('is what development sells through, with placeholders for a price and an address for refunds', () => {
    expect(STAND_IN).toEqual({
      provider: 'polar',
      api: '/mock-polar',
      organization: MOCK_ORGANIZATION,
      checkout: '/mock-polar/checkout',
      price: '$X',
      browsers: 1,
      refundDays: 14,
      support: 'refunds@example.com',
    });
  });

  it('activates its key, in the shape Polar documents, and holds it when checked with that activation', () => {
    const a = ask(A, of(MOCK_KEY, { label: 'Chrome on Mac, Dec 19, 2026' }));
    expect(status(a)).toBe(200);
    expect(json(a)).toMatchObject({ id: activationOf(MOCK_KEY), label: 'Chrome on Mac, Dec 19, 2026' });
    expect(activationOf(MOCK_KEY)).toMatch(/^[0-9a-f]{8}-0000-4000-8000-[0-9a-f]{12}$/);
    const v = ask(V, of(MOCK_KEY, { activation_id: activationOf(MOCK_KEY) }));
    expect(status(v)).toBe(200);
    expect(json(v)).toMatchObject({ status: 'granted', activation: { id: activationOf(MOCK_KEY) } });
    // Another activation's id is not this key's.
    expect(status(ask(V, of(MOCK_KEY, { activation_id: activationOf('OTHER') })))).toBe(404);
    // A second key, for a second report, works the same way.
    expect(json(ask(A, of(MOCK_KEY_2, { label: 'L' })))).toMatchObject({ id: activationOf(MOCK_KEY_2) });
    expect(status(ask(V, of(MOCK_KEY_2, { activation_id: activationOf(MOCK_KEY_2) })))).toBe(200);
  });

  it('refuses as Polar refuses: a key it does not know, a refunded key, a full one, a pause, trouble and silence', () => {
    expect(status(ask(A, of('NOT-A-KEY', { label: 'L' })))).toBe(404);
    expect(json(ask(A, of('NOT-A-KEY', { label: 'L' })))).toEqual({
      error: 'ResourceNotFound',
      detail: 'License key does not exist.',
    });
    // A refunded key activates, as it did before the refund, and is gone when checked again.
    expect(status(ask(A, of('SYNTHETIC-PASS-REFUNDED', { label: 'L' })))).toBe(200);
    const refunded = activationOf('SYNTHETIC-PASS-REFUNDED');
    expect(status(ask(V, of('SYNTHETIC-PASS-REFUNDED', { activation_id: refunded })))).toBe(404);
    expect(status(ask(A, of('SYNTHETIC-PASS-FULL', { label: 'L' })))).toBe(403);
    expect(json(ask(A, of('SYNTHETIC-PASS-FULL', { label: 'L' })))).toMatchObject({ error: 'NotPermitted' });
    const busy = ask(A, of('SYNTHETIC-PASS-BUSY', { label: 'L' }));
    expect(status(busy)).toBe(429);
    expect(busy !== 'network' && busy.headers).toMatchObject({
      'retry-after': '60',
      'content-type': 'application/json',
    });
    expect(status(ask(A, of('SYNTHETIC-PASS-DOWN', { label: 'L' })))).toBe(503);
    expect(ask(A, of('SYNTHETIC-PASS-OFFLINE', { label: 'L' }))).toBe('network');
    expect(ask(V, of('SYNTHETIC-PASS-OFFLINE'))).toBe('network');
  });

  it('knows its keys only in its own organisation, and refuses a request Polar would not validate', () => {
    expect(status(ask(A, { key: MOCK_KEY, organization_id: activationOf('another'), label: 'L' }))).toBe(404);
    expect(status(ask(A, { key: MOCK_KEY, organization_id: 'synthetic', label: 'L' }))).toBe(422);
    expect(status(ask(A, of(MOCK_KEY)))).toBe(422);
    expect(status(ask(A, { organization_id: MOCK_ORGANIZATION, label: 'L' }))).toBe(422);
    expect(status(ask(A, { key: MOCK_KEY, label: 'L' }))).toBe(422);
    expect(status(ask(A, '{'))).toBe(422);
    expect(status(ask(V, of(MOCK_KEY, { activation_id: 'not-an-id' })))).toBe(422);
    expect(status(ask(A, of(MOCK_KEY, { label: 'L' }), 'GET'))).toBe(405);
    expect(status(ask('/v1/elsewhere', {}))).toBe(404);
  });

  it('answers an address with no endpoint without Polar’s words, which the page reads as trouble on the way', async () => {
    expect(json(ask('/v1/elsewhere', {}))).toEqual({ detail: 'Not Found' });
    // Polar named at an address one step off: no key is refused, and a kept key stays.
    const { f } = standIn();
    const astray: Polar = { ...POLAR, api: `${POLAR.api}/v2` };
    expect(await activate(astray, f, MOCK_KEY, 'L')).toEqual({ ok: false, why: 'trouble' });
    expect(await validate(astray, f, MOCK_KEY, activationOf(MOCK_KEY))).toBe('unsure');
  });

  it('serves a page in place of the checkout, which gives the key and takes no payment', () => {
    const r = mockPolar({ method: 'GET', path: '/checkout', body: '' });
    expect(r !== 'network' && r.status).toBe(200);
    expect(r !== 'network' && r.headers['content-type']).toBe('text/html; charset=utf-8');
    expect(r !== 'network' && r.body).toContain(`<code id="key">${MOCK_KEY}</code>`);
    expect(r !== 'network' && r.body).toContain(`For a second report: ${MOCK_KEY_2}.`);
    expect(r !== 'network' && r.body).toContain('No payment is taken here.');
  });

  it('answers the page’s own requests as the development server would', async () => {
    const { f, asked } = standIn();
    const a = await activate(POLAR, f, MOCK_KEY, 'L');
    expect(a).toEqual({ ok: true, id: activationOf(MOCK_KEY) });
    expect(await validate(POLAR, f, MOCK_KEY, activationOf(MOCK_KEY))).toBe('good');
    expect(await activate(POLAR, f, 'SYNTHETIC-PASS-OFFLINE', 'L')).toEqual({
      ok: false,
      why: 'unreachable',
    });
    expect(asked.map((x) => x.path)).toEqual([A, V, A]);
  });
});
