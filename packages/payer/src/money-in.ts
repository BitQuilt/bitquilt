/**
 * Money in (docs/PAYER.md, Money in): a poster funds a problem through Stripe Checkout, and once Stripe says the
 * payment succeeded, the payer posts the fund's offer on the tracker's pay log (QX-27 section 2). At the offer's end,
 * once nothing under it is pending, what it did not spend goes back to the poster as a refund, with the fee on it.
 * Each step is told by what Stripe and the record hold, so an event told twice, or a pass run twice, does it once.
 */
import { randomBytes } from 'node:crypto';
import { type Hash, eventId, isHash, isRecord, isTime, whole, withSlash } from '@bitquilt/core';
import { Refusal } from './http.js';
import type { Payer } from './payer.js';
import { type PayStateRead, payLine, postLine } from './record.js';
import type { Fund } from './store.js';

/** The least a fund may come to with its fee: Stripe's least charge in US dollars. */
export const FUND_LEAST = 50;
/** The most a fund may come to with its fee: Stripe's most for one charge in US dollars. */
export const FUND_MOST = 99_999_999;
/** How soon an offer may end: two days after it is asked for, so it stands past a Checkout Session's day. */
export const UNTIL_SOONEST_MS = 2 * 86_400_000;
/** How late an offer may end: a year and a day after it is asked for. */
export const UNTIL_LATEST_MS = 366 * 86_400_000;

/** The terms a poster asks, which become the offer's body once the fund is paid. */
export interface FundAsk {
  problem: Hash;
  per_square: number;
  bar: number;
  budget: number;
  until: string;
  email: string | null;
}

/** The payer's fee on a budget, in basis points of it. */
export const feeOn = (budget: number, basisPoints: number): number => Math.round((budget * basisPoints) / 10000);

/** What the fee comes to on the part of a budget left at the offer's end. */
export const feeBack = (fund: Pick<Fund, 'budget' | 'fee'>, unspent: number): number =>
  Math.floor((fund.fee * unspent) / fund.budget);

/** A poster's terms held to QX-27 section 2 and to the payer's own bounds, or the reason they are not. */
export function fundAsk(body: unknown, now: string, basisPoints: number): FundAsk | string {
  if (!isRecord(body)) return 'the terms are an object';
  const { problem, per_square, bar, budget, until, email } = body;
  if (!isHash(problem)) return 'problem: a hash';
  if (!whole(per_square, 1)) return 'per_square: a whole number of cents of at least 1';
  if (!whole(bar, 0) || bar > 10000) return 'bar: a whole number from 0 to 10000';
  if (!whole(budget, per_square)) return 'budget: a whole number of cents of at least per_square';
  const total = budget + feeOn(budget, basisPoints);
  if (total < FUND_LEAST || total > FUND_MOST) return `budget: with the fee, from ${FUND_LEAST} to ${FUND_MOST} cents`;
  if (!isTime(until)) return 'until: a time';
  const ends = Date.parse(until) - Date.parse(now);
  if (ends < UNTIL_SOONEST_MS || ends > UNTIL_LATEST_MS) return 'until: from two days to a year and a day from now';
  if (email !== undefined && email !== null && (typeof email !== 'string' || !/^[^\s@]+@[^\s@]+$/.test(email)))
    return 'email: an address to send the receipt to';
  return {
    problem,
    per_square,
    bar,
    budget,
    until: new Date(Date.parse(until)).toISOString(),
    email: typeof email === 'string' ? email : null,
  };
}

/** A problem as the tracker holds it, by its envelope: its title and its owner, or null where it holds none. */
export async function problemAt(payer: Payer, problem: Hash): Promise<{ title: string; owner: string } | null> {
  const r = await payer.fetchImpl(`${withSlash(payer.tracker)}p/${problem}`, { signal: AbortSignal.timeout(15_000) });
  if (!r.ok) return null;
  const e = (await r.json().catch(() => null)) as { problem?: { title?: unknown; owner?: unknown } } | null;
  const text = (v: unknown): string => (typeof v === 'string' ? v : '');
  return { title: text(e?.problem?.title), owner: text(e?.problem?.owner) };
}

/** A fund asked for: kept as open, with the Checkout Session the poster pays through. */
export async function askFund(payer: Payer, body: unknown): Promise<{ fund: string; url: string; amount: number }> {
  const ask = fundAsk(body, payer.now(), payer.fee);
  if (typeof ask === 'string') throw new Refusal(400, ask);
  if (!(await problemAt(payer, ask.problem))) throw new Refusal(400, 'the tracker holds no such problem');
  const id = `fund_${randomBytes(12).toString('hex')}`;
  const fee = feeOn(ask.budget, payer.fee);
  payer.store.addFund({ id, ...ask, fee, made: payer.now() });
  const checkout = await payer.stripe.checkout({
    fund: id,
    problem: ask.problem,
    amount: ask.budget + fee,
    email: ask.email,
    back: `${payer.url}funded`,
  });
  payer.store.setFund(id, { session: checkout.id });
  return { fund: id, url: checkout.url, amount: ask.budget + fee };
}

/** The offer a paid fund becomes, posted to the tracker; a refusal is kept, and the pass refunds the fund whole. */
export async function offerFund(payer: Payer, fund: Fund): Promise<'taken' | 'refused' | 'left'> {
  if (!fund.offer || fund.offered || fund.refused) return 'left';
  const posted = await postLine(payer.tracker, JSON.parse(fund.offer), payer.fetchImpl);
  if (posted.taken) {
    payer.store.setFund(fund.id, { offered: payer.now() });
    return 'taken';
  }
  if (posted.refused) {
    payer.store.setFund(fund.id, { refused: posted.refused });
    return 'refused';
  }
  return 'left';
}

/**
 * A session Stripe says something of, read again from Stripe: a fund it pays is kept as paid, with its payment, the
 * poster's email, the offer signed and the money in the books, and the offer posted; a session that expired or a
 * payment that failed closes the fund. A session that is no fund's is left alone.
 */
export async function sessionTold(payer: Payer, session: string, failed = false): Promise<Fund | null> {
  const asked = payer.store.fundOfSession(session);
  if (!asked || asked.state !== 'open') return asked;
  const s = await payer.stripe.session(session);
  // Read again once Stripe has answered: an event and a pass that ask after one session at once sign one offer.
  const fund = payer.store.fund(asked.id)!;
  if (fund.state !== 'open') return fund;
  const now = payer.now();
  if (!s.paid) {
    if (failed) payer.store.setFund(fund.id, { state: 'failed' });
    else if (s.status === 'expired') payer.store.setFund(fund.id, { state: 'expired' });
    return payer.store.fund(fund.id);
  }
  const terms = { problem: fund.problem, per_square: fund.per_square, bar: fund.bar, budget: fund.budget };
  const offer = payLine(payer.secret, 'offer', { ...terms, until: fund.until }, now);
  payer.store.setFund(fund.id, {
    state: 'paid',
    payment: s.payment,
    email: s.email?.toLowerCase() ?? null,
    offer: JSON.stringify(offer),
    offer_id: eventId(offer),
    paid_at: now,
  });
  payer.store.enter(`fund:${fund.id}`, now, 'stripe', 'escrow', fund.budget);
  payer.store.enter(`fund:${fund.id}:fee`, now, 'stripe', 'fees', s.amount - fund.budget);
  await stripeFeeKept(payer, payer.store.fund(fund.id)!);
  await offerFund(payer, payer.store.fund(fund.id)!);
  return payer.store.fund(fund.id);
}

/** Stripe's fee on a fund's payment, in the books once Stripe says it. */
export async function stripeFeeKept(payer: Payer, fund: Fund): Promise<void> {
  if (!fund.payment || payer.store.hasEntry(`fund:${fund.id}:stripe_fee`)) return;
  const fee = await payer.stripe.fee(fund.payment);
  if (fee !== null) payer.store.enter(`fund:${fund.id}:stripe_fee`, payer.now(), 'stripe_fees', 'stripe', fee);
}

/** A refund the pass sent, or found nothing to send, at an offer's end. */
export interface Refunded {
  fund: string;
  amount: number;
  refund: string;
}

/**
 * What each paid fund owes its poster back: the whole of it where the tracker refused its offer, else, once its offer
 * has ended and no square under it is pending, the budget it did not spend and the fee on that part. Each refund is
 * sent once under the fund's key.
 */
export async function refundsDue(payer: Payer, state: PayStateRead): Promise<Refunded[]> {
  const out: Refunded[] = [];
  const now = payer.now();
  for (const fund of payer.store.funds()) {
    if (fund.state !== 'paid' || fund.refund || !fund.payment) continue;
    let unspent: number;
    if (fund.refused) unspent = fund.budget;
    else {
      const offer = fund.offered ? state.offers.find((o) => o.id === fund.offer_id) : undefined;
      if (!offer || Date.parse(now) < Date.parse(fund.until) || offer.held_for_pending > 0) continue;
      unspent = fund.budget - offer.spent;
    }
    const back = unspent === fund.budget ? fund.fee : feeBack(fund, unspent);
    if (unspent + back <= 0) {
      payer.store.setFund(fund.id, { refund: 'none' });
      continue;
    }
    const key = `refund-${fund.id}`;
    const refund = await payer.stripe.refund({ key, payment: fund.payment, amount: unspent + back });
    payer.store.setFund(fund.id, { refund });
    payer.store.enter(`refund:${fund.id}`, now, 'escrow', 'stripe', unspent);
    payer.store.enter(`refund:${fund.id}:fee`, now, 'fees', 'stripe', back);
    out.push({ fund: fund.id, amount: unspent + back, refund });
  }
  return out;
}
