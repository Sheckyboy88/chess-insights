// How a visitor pays for the full career of a report, in one place.
//
// Payments are off until the owner says to sell (decision E in the playbook). While they are off,
// the career section shows its free part and nothing else: no price, no button, no locked part.
// The build then holds none of the code that sells: vite.config.ts sets
// `import.meta.env.VITE_SELLS` from PAYMENTS, false while they are off, and every path that would
// ask Polar or keep a key is cut out of the scripts behind it (a test of the build checks).
// Development and the unit tests set it true, so that the code is tried before it is turned on.
// Adding `pass=preview` to a report's address shows the locked part and walks through unlocking
// it, with no payment taken and nothing stored, so the owner can try it. The preview works only
// while payments are off, so it can never open a paid section for free.
//
// One payment buys one report: the full career of the accounts in the report it is bought on, as
// it is that day, in the browser where its key is pasted, with a copy to download and keep. It is
// not a subscription, and it promises nothing about the days after: the games come from public
// data that chess.com and Lichess may change or stop sharing. The offer and its terms of sale say
// so before the checkout opens (`soldHtml` in src/ui/career/offer.ts).
//
// The owner chose Polar. To sell through it, set PAYMENTS to a `Polar` below with the
// organisation's id, the product's checkout link and where a buyer asks for a refund, after the
// site has left GitHub Pages, whose rules forbid selling. In development, `pass=polar` in a
// report's address sells through the stand-in for Polar (src/fixtures/mock-polar.ts) whatever is
// set here.

/** Selling reports through Polar, as the licence keys of a product's benefit (docs/DATA.md, under "Polar"). */
export interface Polar {
  provider: 'polar';
  /** The address of Polar's API, or of its sandbox, Polar's copy for tests: docs/DATA.md names both. */
  api: string;
  /** The organisation's id at Polar. Not a secret: a browser sends it with every key it checks. */
  organization: string;
  /** The checkout link made for a report in Polar's dashboard. */
  checkout: string;
  /** The price of one report, as the offer says it. */
  price: string;
  /**
   * How many browsers one key unlocks its report in: the activation limit of the product's
   * licence-key benefit. One, so that a key is one report: nothing can compare the reports a key
   * opens in two browsers, since the page asks Polar about one browser's activation at a time.
   */
  browsers: number;
  /** How many days after paying a buyer may ask for a refund, as the terms of sale say. */
  refundDays: number;
  /** Where a buyer asks for one: an email address, or an https address. The terms link to it. */
  support: string;
}

/** The payment service, or 'none' while payments are off. */
export type Payments = { provider: 'none' } | Polar;

export const PAYMENTS: Payments = { provider: 'none' };
