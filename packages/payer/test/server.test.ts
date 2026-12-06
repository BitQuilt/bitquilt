/**
 * The payer's routes (docs/PAYER.md, Routes): the parameters it pays by; the lines a person reads after Checkout and
 * after onboarding, as plain text; an event of Stripe's it does not act on, taken and left; a body past the bound
 * refused; and a route it does not have. Then the page a poster funds a problem on (docs/PAYER.md, Money in): served
 * for the problem its address names under a policy that loads and runs nothing, its form taken as the terms and the
 * poster sent on to Checkout, terms that are not taken brought back with the reason in the page's own words, what a
 * person types read as cents, basis points and a day, the page's bounds held to the payer's own, and every word of the
 * page escaped.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hashText } from '@bitquilt/core';
import { FUND_PAGE_POLICY, basisPointsOf, centsOf, fundPage, fundTerms } from '../src/fund-page.js';
import { BODY_MAX } from '../src/http.js';
import { fundAsk } from '../src/money-in.js';
import { FUNDED_WORDS, NAME_A_PROBLEM_WORDS, NO_PROBLEM_WORDS, ONBOARDED_WORDS } from '../src/server.js';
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
  const stripe = fakeStripe();
  beforeAll(async () => {
    w = await world();
    p = await payerIn(w, stripe, { minimum: 2500, newDays: 7, fee: 1000 });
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
  });

  /** A form posted as a browser posts one, and what came back, not followed. */
  const post = (fields: Record<string, string>) =>
    fetch(`${p.base}fund`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams(fields).toString(),
      redirect: 'manual',
    });
  const day = (days: number): string => new Date(w.clock.tick + days * 86_400_000).toISOString().slice(0, 10);

  it('serves the page a poster funds on for the problem named, under a policy that loads and runs nothing', async () => {
    const r = await fetch(`${p.base}fund?problem=${w.problem}`);
    const page = await r.text();
    expect(r.status).toBe(200);
    expect(r.headers.get('content-type')).toBe('text/html; charset=utf-8');
    expect(r.headers.get('content-security-policy')).toBe(FUND_PAGE_POLICY);
    expect(FUND_PAGE_POLICY).toContain("default-src 'none'");
    expect(page).toContain('“Dates to fix”');
    expect(page).toContain(`<input type="hidden" name="problem" value="${w.problem}">`);
    expect(page).toContain('The payer adds its fee of 10% of the budget at Checkout');
    expect(page).toContain(`min="${day(2)}" max="${day(365)}" value="${day(30)}"`);
    expect(page).not.toMatch(/<script|javascript:|\son[a-z]+=/i);
  });

  it('says in a line of plain text where no problem is named, or the tracker holds none', async () => {
    const none = await fetch(`${p.base}fund`);
    expect([none.status, (await none.text()).trim()]).toEqual([400, NAME_A_PROBLEM_WORDS]);
    const gone = await fetch(`${p.base}fund?problem=${hashText('no such problem')}`);
    expect([gone.status, gone.headers.get('content-type'), (await gone.text()).trim()]).toEqual([
      404,
      'text/plain; charset=utf-8',
      NO_PROBLEM_WORDS,
    ]);
  });

  it("takes the page's form as the terms, and sends the poster on to the Checkout Session", async () => {
    const r = await post({
      problem: w.problem,
      per_square: '5',
      budget: '$1,500.00',
      bar: '80%',
      until: day(30),
      email: 'poster@example.org',
    });
    expect(r.status).toBe(303);
    const [session, kept] = [...stripe.sessions].at(-1)!;
    expect(r.headers.get('location')).toBe(`https://checkout.stripe.test/${session}`);
    expect(kept).toMatchObject({ amount: 165_000, email: 'poster@example.org' });
    expect(p.payer.store.fundOfSession(session)).toMatchObject({
      problem: w.problem,
      per_square: 500,
      bar: 8000,
      budget: 150_000,
      fee: 15_000,
      until: `${day(30)}T23:59:59.000Z`,
    });
  });

  /** What a person can type that is not taken, each with the reason the page gives, in its own words and units. */
  const notTaken = (): [Record<string, string>, string][] => [
    [{ per_square: 'five' }, 'what a square pays: an amount in dollars of a cent or more, such as 5 or 5.00'],
    [{ per_square: '0' }, 'what a square pays: an amount in dollars of a cent or more, such as 5 or 5.00'],
    [{ budget: 'plenty' }, 'the most you will pay: an amount in dollars, such as 150 or 150.00'],
    [{ budget: '4' }, 'the most you will pay: no less than what one square pays'],
    [{ per_square: '0.10', budget: '0.40' }, 'the most you will pay: with the fee, from $0.50 to $999,999.99'],
    [{ budget: '1,000,000' }, 'the most you will pay: with the fee, from $0.50 to $999,999.99'],
    [{ bar: 'most' }, 'the accuracy: a percentage from 0 to 100'],
    [{ bar: '101' }, 'the accuracy: a percentage from 0 to 100'],
    [{ until: '15 January' }, 'the day the offer ends: a date'],
    [{ until: '2027-13-45' }, 'the day the offer ends: a date'],
    [{ until: day(1) }, 'the day the offer ends: from two days to a year from now'],
    [{ until: day(367) }, 'the day the offer ends: from two days to a year from now'],
    [{ email: 'poster at example' }, 'your email: an address for the receipt, or nothing'],
  ];

  it('brings the page back with what was typed and the reason where the terms are not taken', async () => {
    const funds = p.payer.store.funds().length;
    for (const [typed, why] of notTaken()) {
      const fields = { problem: w.problem, per_square: '5', budget: '15', bar: '80', until: day(30), ...typed };
      const r = await post(fields);
      const page = await r.text();
      expect(r.status, why).toBe(400);
      expect(r.headers.get('content-security-policy')).toBe(FUND_PAGE_POLICY);
      expect(page).toContain(`<p class="no">The terms were not taken: ${why}.</p>`);
      expect(page).toContain(`name="per_square" inputmode="decimal" required value="${fields.per_square}"`);
      expect(page).toContain(`name="budget" inputmode="decimal" required value="${fields.budget}"`);
    }
    expect(p.payer.store.funds()).toHaveLength(funds);
  });

  it('reads what a person types as cents, basis points and the close of a day', () => {
    expect(['5', '5.5', '$5.00', '1,500', ' 12.34 ', '0.5'].map(centsOf)).toEqual([500, 550, 500, 150_000, 1234, 50]);
    expect(['', 'five', '5.123', '-5', '5 dollars'].map(centsOf)).toEqual([null, null, null, null, null]);
    expect(['80', '80%', '99.5', '0', '100'].map(basisPointsOf)).toEqual([8000, 8000, 9950, 0, 10_000]);
    expect(['', 'most', '8000'].map(basisPointsOf)).toEqual([null, null, null]);
    const now = '2026-12-04T12:00:00.000Z';
    const form = new URLSearchParams({ problem: 'p', per_square: '5', budget: '15', bar: '', until: '2027-01-15' });
    expect(fundTerms(form, now, 0)).toEqual({
      problem: 'p',
      per_square: 500,
      bar: 0,
      budget: 1500,
      until: '2027-01-15T23:59:59.000Z',
    });
  });

  // The page writes the bounds of a fund a second time, in its own words; `fundAsk` is the rule.
  it('refuses on the page whatever the payer would refuse, and passes on only terms the payer takes', () => {
    const now = new Date(w.clock.tick).toISOString();
    const typed = (over: Record<string, string>) =>
      new URLSearchParams({ problem: w.problem, per_square: '5', budget: '15', bar: '80', until: day(30), ...over });
    for (const fee of [0, 1000, 2000]) {
      for (const [over, why] of notTaken()) expect(fundTerms(typed(over), now, fee), why).toBe(why);
      // The edges of each bound, on the side the payer takes.
      for (const over of [
        {},
        { per_square: '0.01', budget: '0.50' },
        { per_square: '5', budget: '5' },
        { budget: fee === 0 ? '999,999.99' : '800,000' },
        { bar: '0' },
        { bar: '100' },
        { until: day(2) },
        { until: day(365) },
        { email: 'poster@example.org' },
      ]) {
        const terms = fundTerms(typed(over), now, fee);
        expect(typeof terms, JSON.stringify(over)).toBe('object');
        expect(typeof fundAsk(terms, now, fee), JSON.stringify(over)).toBe('object');
      }
    }
  });

  it('builds the page with every word escaped, so a title or what was typed reaches it as text', () => {
    const markup = '<img src=x onerror=alert(1)>"&';
    const shown = '&lt;img src=x onerror=alert(1)&gt;&quot;&amp;';
    const page = fundPage({
      problem: markup,
      title: markup,
      owner: markup,
      tracker: markup,
      fee: 0,
      now: '2026-12-04T12:00:00.000Z',
      typed: { per_square: markup, budget: markup, bar: markup, until: markup, email: markup },
      refused: markup,
    });
    expect(page).not.toContain(markup);
    expect(page).not.toContain('<img');
    expect(page.split(shown).length - 1).toBe(11);
    expect(page).toContain('The payer adds no fee.');
  });
});
