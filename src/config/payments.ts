// How a visitor pays for the full career, in one place.
//
// Payments are off until the owner chooses a payment service (decision E in the playbook). While
// they are off, the career section shows its free part and nothing else: no price, no button, no
// locked part. Adding `pass=preview` to a report's address shows the locked part and walks
// through unlocking it, with no payment taken and nothing stored, so the owner can try it. The
// preview works only while payments are off, so it can never open a paid section for free.

export interface Payments {
  /** The payment service, or 'none' while payments are off. */
  provider: 'none';
}

export const PAYMENTS: Payments = { provider: 'none' };
