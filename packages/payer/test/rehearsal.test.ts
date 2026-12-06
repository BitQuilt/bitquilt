/**
 * The money loop rehearsed whole (docs/PAYER.md, Rehearsing it): `scripts/rehearse-pay.ts` run over a world in memory,
 * with the door to Stripe kept in memory and the two steps that are a person's done by the test, twice over one world.
 * Each run publishes a code problem with hidden tests, funds it, makes two squares under two runner keys, pays the
 * worker bound to a person, holds the root bound to no one, refunds the budget no square spent, and ends with the
 * books balanced and Stripe's balance moved by what the books say; the second run adds to the first on one record.
 * The checks run with sh and git on this machine, so the test is skipped on Windows, where no runner runs.
 */
import { describe, expect, it } from 'vitest';
import { type Check, openWorld, rehearse } from '../../../scripts/rehearse-pay.js';
import { fakeStripe } from './helpers.js';

const HELD = [
  'the books and Stripe are read before anything moves',
  'a code problem is published with its hidden tests',
  "the worker's root is bound to a person whose account can take a transfer",
  'the payer makes a Checkout Session for the budget and the fee',
  'the paid fund becomes an offer on the pay record',
  'two runners pass each patch, and two squares are made',
  'the hidden tests are revealed and pass on both patches',
  'a square inside its window is pending, and nothing is paid for it',
  'once the window closes, the bound worker is paid by one transfer',
  'the root bound to no one has its pay held as unverified',
  "at the offer's end the unspent budget and its fee go back to the poster",
  'the books balance',
  "what moved at Stripe is what the payer's books say moved",
  'the pass left nothing undone',
];

describe.skipIf(process.platform === 'win32')('the money loop rehearsed whole (PAYER.md, Rehearsing it)', () => {
  it('walks a fund to an offer, two squares, a payout, a hold and a refund, twice over one world', async () => {
    const stripe = fakeStripe();
    const w = await openWorld({ home: null, stripe: stripe.door });
    try {
      let onboarded = 0;
      for (const run of [1, 2]) {
        const said: string[] = [];
        const r = await rehearse(w, {
          pay: async ({ session }) => stripe.pay(session, 'poster@example.org'),
          onboard: async ({ account }) => {
            onboarded++;
            stripe.activate(account);
          },
          say: (line) => said.push(line),
        });
        expect(r.failed, said.join('\n')).toBeNull();
        expect(r.checks.map((c: Check) => c.name)).toEqual(HELD);
        // Each run: 1800 in, Stripe's 30, 500 to the worker and 600 back; 500 stays held for the unbound root.
        expect(r.last!.books).toEqual({
          stripe: 670 * run,
          held_for_problems: 500 * run,
          fees: 200 * run,
          stripe_fees: 30 * run,
        });
        expect(r.last!.at_stripe!.difference).toBe(0);
        expect(said.filter((l) => l.includes("the worker's Quilt reads: earned"))).toHaveLength(2);
      }
      // The person onboards once, and one account takes both runs' transfers.
      expect(onboarded).toBe(1);
      expect(stripe.accounts.size).toBe(1);
      expect([...stripe.transfers.values()].map((t) => t.amount)).toEqual([500, 500]);
      expect([...stripe.refunds.values()].map((x) => x.amount)).toEqual([600, 600]);
    } finally {
      await w.close();
    }
  }, 240_000);

  it('stops at the first check that does not hold and says which', async () => {
    const stripe = fakeStripe();
    const w = await openWorld({ home: null, stripe: stripe.door });
    try {
      const r = await rehearse(w, {
        // The poster never pays.
        pay: async () => {},
        onboard: async ({ account }) => stripe.activate(account),
        say: () => {},
      });
      expect(r.failed?.name).toBe('the paid fund becomes an offer on the pay record');
      expect(r.failed?.detail).toBe('the fund is open');
      expect(r.checks.filter((c: Check) => c.ok)).toHaveLength(4);
    } finally {
      await w.close();
    }
  }, 120_000);
});
