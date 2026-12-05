/**
 * Money in (docs/PAYER.md, Money in), through the payer's routes beside a tracker that names it: a fund's terms held
 * to QX-27 section 2 and to the payer's bounds; a Checkout Session made for the budget and the fee; an event whose
 * signature does not hold refused; the offer on the pay log once Stripe says the fund is paid, once however often
 * Stripe tells it; a session no event told of read by the pass; the books; and at the offer's end, what it did not
 * spend sent back with the fee on it, or the whole of a fund whose offer the tracker refused.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { feeBack, feeOn } from '../src/money-in.js';
import { runPass } from '../src/payer.js';
import {
  DAY,
  HOUR,
  call,
  checkoutEvent,
  fakeStripe,
  fund,
  key,
  onboard,
  payerIn,
  stripeSignature,
  world,
  type World,
  WEBHOOK_SECRET,
} from './helpers.js';

const A = key(1);

describe('money in (PAYER.md, Money in)', () => {
  let w: World;
  const stripe = fakeStripe();
  let p: Awaited<ReturnType<typeof payerIn>>;
  beforeAll(async () => {
    w = await world();
    p = await payerIn(w, stripe, { fee: 1000 });
  });
  afterAll(async () => {
    await p.close();
    await w.close();
  });

  it("holds a fund's terms to the record's rules and the payer's bounds", async () => {
    const until = new Date(w.clock.tick + 30 * DAY).toISOString();
    const terms = { problem: w.problem, per_square: 500, bar: 8000, budget: 5000, until };
    const refused = async (body: unknown) => (await call(p.base, 'fund', { body })).body.error;
    expect(await refused({ ...terms, problem: 'sha256:00' })).toBe('problem: a hash');
    expect(await refused({ ...terms, bar: 10001 })).toBe('bar: a whole number from 0 to 10000');
    expect(await refused({ ...terms, budget: 400 })).toBe('budget: a whole number of cents of at least per_square');
    expect(await refused({ ...terms, per_square: 10, budget: 20 })).toBe(
      'budget: with the fee, from 50 to 99999999 cents',
    );
    expect(await refused({ ...terms, until: new Date(w.clock.tick + HOUR).toISOString() })).toBe(
      'until: from two days to a year and a day from now',
    );
    expect(await refused({ ...terms, problem: `sha256:${'1'.repeat(64)}` })).toBe('the tracker holds no such problem');
  });

  let fundId: string;
  it('makes a Checkout Session for the budget and the fee, and offers nothing before Stripe says it is paid', async () => {
    const until = new Date(w.clock.tick + 30 * DAY).toISOString();
    const asked = await call(p.base, 'fund', {
      body: { problem: w.problem, per_square: 500, bar: 0, budget: 5000, until, email: 'poster@example.org' },
    });
    expect(asked.status).toBe(201);
    expect(asked.body.amount).toBe(5500);
    expect(asked.body.url).toMatch(/^https:\/\/checkout\.stripe\.test\/cs_test_/);
    fundId = asked.body.fund as string;
    const session = [...stripe.sessions].find(([, s]) => s.fund === fundId)![0];
    expect(stripe.sessions.get(session)).toMatchObject({ amount: 5500, email: 'poster@example.org' });
    expect((await w.payState()).offers).toEqual([]);
    expect(p.payer.store.fund(fundId)?.state).toBe('open');
  });

  it('refuses an event whose signature does not hold', async () => {
    const session = [...stripe.sessions].find(([, s]) => s.fund === fundId)![0];
    const e = checkoutEvent('checkout.session.completed', session);
    const forged = stripeSignature(e.body, 'whsec_someone_else');
    const r = await call(p.base, 'stripe', { raw: e.body, headers: { 'stripe-signature': forged } });
    expect(r.status).toBe(400);
    expect(r.body.error).toBe('the signature does not hold');
    expect(WEBHOOK_SECRET).not.toBe('whsec_someone_else');
  });

  it('offers the fund on the pay log once Stripe says it is paid, once however often Stripe tells it', async () => {
    const session = [...stripe.sessions].find(([, s]) => s.fund === fundId)![0];
    stripe.pay(session, 'Poster@Example.org');
    const e = checkoutEvent('checkout.session.completed', session);
    for (let i = 0; i < 2; i++)
      expect((await call(p.base, 'stripe', { raw: e.body, headers: { 'stripe-signature': e.signature } })).status).toBe(
        200,
      );
    const again = checkoutEvent('checkout.session.async_payment_succeeded', session);
    await call(p.base, 'stripe', { raw: again.body, headers: { 'stripe-signature': again.signature } });
    const offers = (await w.payState()).offers;
    expect(offers).toMatchObject([{ budget: 5000, spent: 0, held_for_pending: 0 }]);
    const kept = p.payer.store.fund(fundId)!;
    expect(kept).toMatchObject({ state: 'paid', email: 'poster@example.org', offer_id: offers[0]!.id });
    expect(kept.offered).not.toBeNull();
    expect(p.payer.store.balances()).toEqual({ stripe: 5470, escrow: -5000, fees: -500, stripe_fees: 30 });
  });

  it('signs one offer where an event and a pass read one session at once', async () => {
    let ms = 0;
    const q = await payerIn(w, stripe, { now: () => new Date(w.clock.tick + ++ms).toISOString() });
    try {
      const until = new Date(w.clock.tick + 30 * DAY).toISOString();
      const asked = await call(q.base, 'fund', {
        body: { problem: w.problem, per_square: 500, bar: 0, budget: 1000, until },
      });
      const session = [...stripe.sessions].find(([, s]) => s.fund === asked.body.fund)![0];
      stripe.pay(session, 'race@example.org');
      w.clock.tick += 2 * 60_000;
      const before = (await w.payState()).offers.length;
      const e = checkoutEvent('checkout.session.completed', session);
      stripe.slow.session = 50;
      try {
        await Promise.all([
          call(q.base, 'stripe', { raw: e.body, headers: { 'stripe-signature': e.signature } }),
          runPass(q.payer),
        ]);
      } finally {
        stripe.slow.session = 0;
      }
      expect((await w.payState()).offers).toHaveLength(before + 1);
    } finally {
      await q.close();
    }
  });

  it('reads a session no event told of, and closes a fund whose session expired', async () => {
    const until = new Date(w.clock.tick + 30 * DAY).toISOString();
    const quiet = await call(p.base, 'fund', {
      body: { problem: w.problem, per_square: 500, bar: 0, budget: 1000, until },
    });
    const lapsed = await call(p.base, 'fund', {
      body: { problem: w.problem, per_square: 500, bar: 0, budget: 1000, until },
    });
    const sessionOf = (f: unknown) => [...stripe.sessions].find(([, s]) => s.fund === f)![0];
    stripe.pay(sessionOf(quiet.body.fund), 'other@example.org');
    stripe.sessions.get(sessionOf(lapsed.body.fund))!.status = 'expired';
    w.clock.tick += 2 * 60_000;
    const before = (await w.payState()).offers.length;
    const report = await runPass(p.payer);
    expect(report.offered).toEqual([quiet.body.fund]);
    expect(p.payer.store.fund(lapsed.body.fund as string)?.state).toBe('expired');
    expect((await w.payState()).offers).toHaveLength(before + 1);
  });

  it("sends back at the offer's end what it did not spend, with the fee on that part, once", async () => {
    const until = new Date(w.clock.tick + 3 * DAY).toISOString();
    const asked = await call(p.base, 'fund', {
      body: { problem: w.problem, per_square: 500, bar: 0, budget: 2000, until },
    });
    const session = [...stripe.sessions].find(([, s]) => s.fund === asked.body.fund)![0];
    stripe.pay(session, 'poster@example.org');
    const e = checkoutEvent('checkout.session.completed', session);
    await call(p.base, 'stripe', { raw: e.body, headers: { 'stripe-signature': e.signature } });
    await onboard(p.base, stripe, A, 'a@example.org');
    // Squares a and b take the first offer's budget, which came first; the third offer, this one, spends nothing.
    await w.square(A, 'a');
    await w.square(A, 'b');
    w.clock.tick += 4 * DAY;
    const report = await runPass(p.payer);
    const fee = feeOn(2000, 1000);
    expect(report.refunded).toEqual([{ fund: asked.body.fund, amount: 2000 + feeBack({ budget: 2000, fee }, 2000) }]);
    expect(report.refunded[0]!.amount).toBe(2200);
    expect((await runPass(p.payer)).refunded).toEqual([]);
    expect(stripe.refunds.size).toBe(1);
  });

  it('sends back the whole of a fund whose offer the tracker refused', async () => {
    const other = await payerIn(w, stripe, { secret: key(7) });
    try {
      const id = await fund(other.base, stripe, w, { per_square: 500, budget: 1000 });
      const kept = other.payer.store.fund(id)!;
      expect(kept.refused).toBe('the payer alone makes an offer');
      const report = await runPass(other.payer);
      expect(report.refunded).toEqual([{ fund: id, amount: 1000 }]);
    } finally {
      await other.close();
    }
  });
});
