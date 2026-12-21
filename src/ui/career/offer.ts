// The offer, the box for a key and the terms of sale, when reports are sold (src/config/payments.ts).
// The view writes them where the section's worker marks the locked part (`SOLD_AT` in pass.ts),
// since they name the report, which that worker is not told. Only a build that sells holds this.
//
// They say before the checkout opens what a payment buys and what it does not: one report, as it
// is that day, in one browser, with a copy to download and keep; no updates, and nothing promised
// if chess.com or Lichess change or stop what they share; refunds within a set number of days.

import type { Polar } from '../../config/payments.ts';
import { esc } from '../esc.ts';
import { HAVE, keyBox } from './pass.ts';

/** A report's accounts in a few words: "hikaru on chess.com and ben on Lichess", "a PGN file". */
export function reportName(accounts: readonly string[]): string {
  const files = accounts.filter((a) => a.startsWith('file:')).length;
  const named = accounts
    .filter((a) => !a.startsWith('file:'))
    .map((a) => {
      const at = a.indexOf(':');
      const site = a.slice(0, at);
      return `${a.slice(at + 1)} on ${site === 'lichess' ? 'Lichess' : site}`;
    });
  if (files) named.push(files === 1 ? 'a PGN file' : `${files} PGN files`);
  if (!named.length) return 'this report';
  return named.length > 1 ? `${named.slice(0, -1).join(', ')} and ${named[named.length - 1]}` : named[0];
}

/** Where a buyer asks for a refund, as a link: an email address, or an https address. Anything else is text. */
function supportLink(support: string): string {
  const href = /^https:\/\//.test(support)
    ? support
    : /^[^\s@:/]+@[^\s@:/]+\.[^\s@:/]+$/.test(support)
      ? `mailto:${support}`
      : '';
  return href ? `<a href="${esc(href)}" rel="noopener">${esc(support)}</a>` : esc(support);
}

/** The terms of sale, folded away under their name. */
export function termsHtml(p: Polar, name: string): string {
  const days = `${p.refundDays} day${p.refundDays === 1 ? '' : 's'}`;
  const where = p.browsers === 1 ? 'one browser' : `up to ${p.browsers} browsers`;
  return `<details class="cr-terms"><summary>Terms of sale</summary><ul><li><b>What you buy.</b> The full career of one report, ${esc(name)}, as this site works it out on the day you pay: every record, the streak chart, the calendar, year by year and when you play. It opens in the browser where you paste the key, and you can download it as one file. A report with an account added or taken out is another report.</li><li><b>What you don't.</b> A subscription, or a promise that the site will keep loading new games. It reads the games chess.com and Lichess share in public, which either can change or stop at any time, and it isn't affiliated with either.</li><li><b>If the site stops working.</b> The file you downloaded holds the report as it was when you saved it, and opens in any browser without this site, chess.com or Lichess.</li><li><b>Your key.</b> Polar sells the report and gives you the key, which opens it in ${where}. A browser can forget the key: a private window once it's closed, Safari after seven days without a visit, or clearing this site's data. Free that browser in Polar's customer portal, then paste the key again.</li><li><b>Refunds.</b> Ask within ${days} of paying, at ${supportLink(p.support)}. After that there are no refunds, except where the law gives you one.</li><li><b>Privacy.</b> The key goes to Polar to be checked, with a label naming this browser and the day, and stays in this browser. Your games are never sent. Polar keeps what you give it at checkout.</li></ul></details>`;
}

/**
 * The offer, or the box for a key, for the report named: what a payment buys and what it does not,
 * said before Polar's checkout, which is a link that opens in a new tab and is described by the
 * plain line; the price; and the terms. The box for a key has no link to the checkout of its own,
 * only a way back to the offer, so that every way to the checkout passes the plain line.
 */
export function soldHtml(step: 'offer' | 'key', p: Polar, name: string): string {
  const where = p.browsers === 1 ? 'this browser' : `up to ${p.browsers} browsers`;
  const terms = termsHtml(p, name);
  if (step === 'offer')
    return `<p class="cr-pass-note">One report: ${esc(name)}, in ${where}. Pay once through Polar, paste the key it gives you here, and download a copy to keep. Add any other accounts of yours first: a key doesn't open a report with an account added.</p><p class="cr-pass-note cr-plain" id="cr-plain">This site reads the games chess.com and Lichess share in public. Either can change or stop that at any time, and this site could then stop working. You're buying this report as it stands today, not updates. Refunds within ${p.refundDays} day${p.refundDays === 1 ? '' : 's'} of paying.</p><div class="cr-pass-acts"><a class="btn pri" id="cr-buy" aria-describedby="cr-plain" href="${esc(p.checkout)}" target="_blank" rel="noopener">${esc(`Unlock this report, ${p.price}`)}</a>${HAVE}</div>${terms}`;
  return `<form class="cr-key" id="cr-key" novalidate><p>Polar shows your key in its customer portal once you've paid. <button class="cr-link" type="button" id="cr-offer">Back to the offer</button></p>${keyBox('')}<p class="cr-pass-note">The key opens ${esc(name)} in ${where}. It's sent to Polar to be checked, and kept here.</p></form>${terms}`;
}
