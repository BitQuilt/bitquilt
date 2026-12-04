/**
 * The payer's routes (docs/PAYER.md, Routes): the parameters it pays by; the lines a person reads after Checkout and
 * after onboarding, as plain text; an event of Stripe's it does not act on, taken and left; a body past the bound
 * refused; and a route it does not have.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { BODY_MAX } from '../src/http.js';
import { FUNDED_WORDS, ONBOARDED_WORDS } from '../src/server.js';
import {
  PAYER,
  addr,
  call,
  fakeStripe,
  payerIn,
  stripeSignature,
  WEBHOOK_SECRET,
  world,
  type World,
} from './helpers.js';

describe("the payer's routes (PAYER.md, Routes)", () => {
  let w: World;
  let p: Awaited<ReturnType<typeof payerIn>>;
  beforeAll(async () => {
    w = await world();
    p = await payerIn(w, fakeStripe(), { minimum: 2500, newDays: 7, fee: 1000 });
  });
  afterAll(async () => {
    await p.close();
    await w.close();
  });

  it('says the parameters it pays by', async () => {
    expect((await call(p.base, '')).body).toEqual({
      payer: addr(PAYER),
      tracker: w.base,
      currency: 'usd',
      unit: 'cent',
      minimum: 2500,
      new_payee_days: 7,
      fee_basis_points: 1000,
    });
  });

  it('says to a person, as plain text, what happens after Checkout and after onboarding', async () => {
    for (const [path, words] of [
      ['funded', FUNDED_WORDS],
      ['onboarded', ONBOARDED_WORDS],
    ] as const) {
      const r = await fetch(`${p.base}${path}`);
      expect(r.headers.get('content-type')).toBe('text/plain; charset=utf-8');
      expect((await r.text()).trim()).toBe(words);
    }
  });

  it("takes an event of Stripe's it does not act on, and leaves it", async () => {
    const body = JSON.stringify({ id: 'evt_other', type: 'payout.paid', data: { object: { id: 'po_1' } } });
    const r = await call(p.base, 'stripe', {
      raw: body,
      headers: { 'stripe-signature': stripeSignature(body, WEBHOOK_SECRET) },
    });
    expect(r.status).toBe(200);
    expect(p.payer.store.seen('evt_other')).toBe(true);
  });

  it('refuses a body past its bound, and a route it does not have', async () => {
    const r = await call(p.base, 'fund', { raw: 'x'.repeat(BODY_MAX + 1) });
    expect([r.status, r.body.error]).toEqual([413, 'the body is too large']);
    expect((await call(p.base, 'nowhere')).status).toBe(404);
    expect((await call(p.base, 'fund')).status).toBe(404);
  });
});
