/**
 * Money out (docs/PAYER.md, Money out), through a tracker that names the payer and computes what each square earned
 * (QX-27 section 3): a person paid in one transfer for every root bound to them, and each root's paid line on the
 * record; a root bound to no one, and a person whose account cannot take a transfer, held as `unverified`; a first
 * payout held as `new_payee` until its days pass; a person under the minimum held as `minimum`, and the hold ended
 * before the paid line once they clear it; a poster's own squares on the problem they funded held as `checks`; a
 * person the operator reads held as `review`; a second pass that sends and writes nothing; and a payout carried to
 * its end once, whether its transfer failed, its answer was lost, or the tracker did not take its lines.
 */
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { signObject } from '@bitquilt/core';
import { type PersonView, decide } from '../src/money-out.js';
import { markReview, runPass } from '../src/payer.js';
import {
  DAY,
  PAYER,
  addr,
  call,
  fakeStripe,
  fund,
  key,
  onboard,
  payerIn,
  world,
  type FakeStripe,
  type World,
} from './helpers.js';

const A = key(1),
  A2 = key(11),
  B = key(2),
  C = key(3),
  D = key(4);

describe('money out (PAYER.md, Money out)', () => {
  let w: World;
  let stripe: FakeStripe;
  let p: Awaited<ReturnType<typeof payerIn>>;
  let down = false;
  const fetchImpl: typeof fetch = (input, init) =>
    down && init?.method === 'POST' && String(input).endsWith('/pay/events')
      ? Promise.reject(new Error('the tracker is down'))
      : fetch(input, init);
  const settle = () => (w.clock.tick += 49 * 3_600_000);

  beforeEach(async () => {
    w = await world();
    stripe = fakeStripe();
    p = await payerIn(w, stripe, { minimum: 1000, fetchImpl });
    down = false;
  });
  afterEach(async () => {
    await p.close();
    await w.close();
  });

  it('pays each person for every root bound to them in one transfer, and holds the rest as unverified', async () => {
    await fund(p.base, stripe, w, { per_square: 500, budget: 5000 });
    await onboard(p.base, stripe, A, 'a@example.org');
    await onboard(p.base, stripe, C, 'c@example.org', false);
    await w.square(A, 'a');
    await w.square(A, 'b');
    await w.square(B, 'c');
    await w.square(C, 'd');
    expect((await runPass(p.payer)).paid).toEqual([]);
    settle();
    const report = await runPass(p.payer);
    expect(report.paid).toEqual([{ root: addr(A), amount: 1000 }]);
    expect(report.payouts).toMatchObject([{ amount: 1000 }]);
    expect(report.held).toEqual([
      { root: addr(B), amount: 500, why: 'unverified' },
      { root: addr(C), amount: 500, why: 'unverified' },
    ]);
    expect([...stripe.transfers.values()]).toMatchObject([{ amount: 1000 }]);
    expect(await w.rootOf(A)).toMatchObject({ earned: 1000, paid: 1000, held: 0 });
    expect(await w.rootOf(B)).toMatchObject({ earned: 500, paid: 0, held: 500, why: 'unverified' });
    const twice = await runPass(p.payer);
    expect([twice.paid, twice.payouts, twice.held, twice.left]).toEqual([[], [], [], []]);
    expect(stripe.transfers.size).toBe(1);
    expect(p.payer.store.balances()).toMatchObject({ stripe: 5000 - 30 - 1000, escrow: -4000 });
  });

  it('holds a first payout for its days, and a person under the minimum until they clear it', async () => {
    const q = await payerIn(w, stripe, { minimum: 1000, newDays: 7 });
    try {
      await fund(q.base, stripe, w, { per_square: 500, budget: 5000 });
      await onboard(q.base, stripe, A, 'a@example.org');
      await w.square(A, 'a');
      await w.square(A, 'b');
      settle();
      expect((await runPass(q.payer)).held).toEqual([{ root: addr(A), amount: 1000, why: 'new_payee' }]);
      w.clock.tick += 8 * DAY;
      expect((await runPass(q.payer)).paid).toMatchObject([{ amount: 1000 }]);
      await w.square(A, 'c');
      settle();
      expect((await runPass(q.payer)).held).toEqual([{ root: addr(A), amount: 500, why: 'minimum' }]);
      await w.square(A, 'd');
      settle();
      const report = await runPass(q.payer);
      expect(report.paid).toMatchObject([{ amount: 1000 }]);
      expect(await w.rootOf(A)).toMatchObject({ earned: 2000, paid: 2000, held: 0, why: 'minimum' });
    } finally {
      await q.close();
    }
  });

  it("holds a poster's own squares on the problem they funded as checks, and pays the rest", async () => {
    await fund(p.base, stripe, w, { per_square: 500, budget: 5000 }, 'd@example.org');
    await onboard(p.base, stripe, D, 'd@example.org');
    await w.square(D, 'a');
    await w.square(D, 'b');
    settle();
    expect((await runPass(p.payer)).held).toEqual([{ root: addr(D), amount: 1000, why: 'checks' }]);
    expect(stripe.transfers.size).toBe(0);
  });

  it('holds a person the operator reads as review, and pays them once the mark is off', async () => {
    await fund(p.base, stripe, w, { per_square: 500, budget: 5000 });
    await onboard(p.base, stripe, A, 'a@example.org');
    await w.square(A, 'a');
    await w.square(A, 'b');
    settle();
    expect(markReview(p.payer, addr(A), true)).not.toBeNull();
    expect((await runPass(p.payer)).held).toEqual([{ root: addr(A), amount: 1000, why: 'review' }]);
    markReview(p.payer, addr(A), false);
    expect((await runPass(p.payer)).paid).toMatchObject([{ amount: 1000 }]);
    expect(await w.rootOf(A)).toMatchObject({ paid: 1000, held: 0 });
  });

  it('carries a payout to its end once: a transfer that failed, an answer lost, and lines the tracker missed', async () => {
    await fund(p.base, stripe, w, { per_square: 500, budget: 5000 });
    await onboard(p.base, stripe, A, 'a@example.org');
    await w.square(A, 'a');
    await w.square(A, 'b');
    settle();
    stripe.fail.transfers = 1;
    const failed = await runPass(p.payer);
    expect(failed.paid).toEqual([]);
    expect(failed.left.join(' ')).toMatch(/the transfer was not sent: Insufficient funds/);
    expect(await w.rootOf(A)).toMatchObject({ paid: 0 });
    stripe.fail.lostAfterSending = 1;
    const lost = await runPass(p.payer);
    expect(lost.left.join(' ')).toMatch(/the connection closed before Stripe answered/);
    expect(stripe.transfers.size).toBe(1);
    down = true;
    const missed = await runPass(p.payer);
    expect(missed.left.join(' ')).toMatch(/no answer yet/);
    expect(await w.rootOf(A)).toMatchObject({ paid: 0 });
    down = false;
    const done = await runPass(p.payer);
    expect(done.left).toEqual([]);
    expect(stripe.transfers.size).toBe(1);
    expect(await w.rootOf(A)).toMatchObject({ earned: 1000, paid: 1000, held: 0 });
    expect(p.payer.store.openPayouts()).toEqual([]);
  });

  it("pays a person once for two roots, each root's line signed at the state's time as every line of the pass", async () => {
    await fund(p.base, stripe, w, { per_square: 500, budget: 5000 });
    await onboard(p.base, stripe, A, 'a@example.org');
    await onboard(p.base, stripe, C, 'c@example.org');
    const { code } = (await call(p.base, 'code', { method: 'POST' })).body as { code: string };
    const s = { payer: addr(PAYER), code, root: addr(A2), with: addr(A) };
    expect(
      (await call(p.base, 'payee', { body: { ...s, sig: signObject(s, A2), sig_to: signObject(s, A) } })).status,
    ).toBe(201);
    await w.square(A, 'a');
    await w.square(A2, 'b');
    await w.square(C, 'c');
    await w.square(C, 'd');
    settle();
    const report = await runPass(p.payer);
    expect(report.paid).toEqual([
      { root: addr(A), amount: 500 },
      { root: addr(A2), amount: 500 },
      { root: addr(C), amount: 1000 },
    ]);
    expect(report.payouts.map((x) => x.amount)).toEqual([1000, 1000]);
    expect(stripe.transfers.size).toBe(2);
    const lines = (await (await fetch(`${w.base}pay/events?since=0`)).text())
      .split('\n')
      .filter(Boolean)
      .map((l) => (JSON.parse(l) as { event: { type: string; ts: string; body: { through?: string } } }).event)
      .filter((e) => e.type === 'paid');
    expect(lines).toHaveLength(3);
    expect(new Set(lines.map((e) => e.ts))).toEqual(new Set([lines[0]!.body.through]));
  });
});

describe('the decision (PAYER.md, Money out)', () => {
  const root = (r: string, earned: number, paid = 0, held = 0, why: string | null = null) => ({
    root: r,
    earned,
    pending: 0,
    paid,
    held,
    why,
    due: earned - paid - held,
  });
  const view =
    (over: Partial<PersonView> = {}) =>
    (): PersonView => ({
      id: 'person_1',
      account: 'acct_1',
      active: true,
      review: false,
      newPayee: false,
      funded: new Set<string>(),
      ...over,
    });
  const state = (roots: ReturnType<typeof root>[]) => ({
    at: '2026-12-10T00:00:00.000Z',
    offers: [],
    squares: [],
    roots,
  });

  it('writes a hold only where it changes, and ends a hold in the payout that pays it', () => {
    expect(decide(state([root('0xA', 500, 0, 500, 'minimum')]), view(), 1000)).toEqual({ holds: [], payouts: [] });
    const paid = decide(state([root('0xA', 1500, 0, 500, 'minimum')]), view(), 1000);
    expect(paid.holds).toEqual([]);
    expect(paid.payouts).toMatchObject([{ amount: 1500, roots: [{ pay: 1500, checks: 0 }] }]);
    expect(decide(state([root('0xA', 1500, 1500)]), view(), 1000)).toEqual({ holds: [], payouts: [] });
  });

  it('holds all a root was not paid where its person cannot take a transfer, or is read by the operator', () => {
    expect(decide(state([root('0xA', 1500, 500)]), view({ active: false }), 1000).holds).toEqual([
      { root: '0xA', amount: 1000, why: 'unverified' },
    ]);
    expect(decide(state([root('0xA', 1500)]), view({ review: true }), 1000).holds).toEqual([
      { root: '0xA', amount: 1500, why: 'review' },
    ]);
    expect(decide(state([root('0xA', 1500)]), () => null, 1000).holds).toEqual([
      { root: '0xA', amount: 1500, why: 'unverified' },
    ]);
  });
});
