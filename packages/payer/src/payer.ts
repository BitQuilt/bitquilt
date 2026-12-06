/**
 * The payer (docs/PAYER.md): a root a tracker names in its pay parameters (QX-27 section 1), which holds money for
 * problems and pays the people whose work made their squares, through Stripe. It is not a tracker, and it keeps no
 * record but its own books: what it offered, paid and held goes on the tracker's pay log, signed by its key. This
 * file holds its context, which the jobs take as a type, and the pass that runs them in order.
 */
import { addressOf, withSlash } from '@bitquilt/core';
import type { StripeDoor } from './door.js';
import { Counts } from './limits.js';
import { offerFund, refundsDue, sessionTold, stripeFeeKept } from './money-in.js';
import { type PersonView, decide, payOut, postHold, sendPayout, viewOf } from './money-out.js';
import { payStateAt } from './record.js';
import type { PayerStore } from './store.js';

/** What the payer is run with. */
export interface PayerOptions {
  /** The payer's key: its root is the one the tracker names. */
  secret: Uint8Array;
  /** The tracker whose pay log it writes and reads. */
  tracker: string;
  /** The payer's own address, where posters and people come back to. */
  url: string;
  store: PayerStore;
  stripe: StripeDoor;
  /** The least a person is sent at once, in cents. */
  minimum: number;
  /** How many days a person's first payout waits after their account can first take a transfer. */
  newDays: number;
  /** The payer's fee on a fund's budget, in basis points. */
  fee: number;
  now?: () => string;
  fetchImpl?: typeof fetch;
}

/** The context every job of the payer reads. */
export interface Payer {
  secret: Uint8Array;
  /** The payer's root, as EIP-55 writes it. */
  address: string;
  tracker: string;
  url: string;
  store: PayerStore;
  stripe: StripeDoor;
  minimum: number;
  newDays: number;
  fee: number;
  now: () => string;
  fetchImpl: typeof fetch;
  /** What its routes took this hour, which their limits are held by. */
  counts: Counts;
}

export function payerOf(o: PayerOptions): Payer {
  return {
    ...o,
    address: addressOf(o.secret),
    tracker: withSlash(o.tracker),
    url: withSlash(o.url),
    now: o.now ?? (() => new Date().toISOString()),
    fetchImpl: o.fetchImpl ?? fetch,
    counts: new Counts(),
  };
}

/**
 * What a pass did, printed as one line of JSON. It names roots and never who holds them: each root's part of what was
 * sent is listed apart from the transfers, so no line of it binds one root to another.
 */
export interface PassReport {
  at: string;
  offered: string[];
  refused: { fund: string; why: string }[];
  /** Each root's part of what was sent, apart from the transfer that carried it. */
  paid: { root: string; amount: number }[];
  /** Each transfer sent, apart from the roots it paid. */
  payouts: { payout: string; amount: number }[];
  held: { root: string; amount: number; why: string }[];
  refunded: { fund: string; amount: number }[];
  /** The squares under the payer's offers whose hidden test missed, for the operator to read (QX-26 section 6). */
  misses: { problem: string; piece: string; root: string }[];
  left: string[];
  books: { stripe: number; held_for_problems: number; fees: number; stripe_fees: number } | null;
  at_stripe: { available: number; pending: number; difference: number } | null;
}

/** How long after a fund is asked for the pass asks Stripe after its session, where no event has told of it. */
const ASK_AFTER_MS = 60_000;

/**
 * One pass, in order: the funds Stripe has not told of yet read from Stripe; the offers of paid funds posted; the
 * payouts not yet done carried on; then, over the pay state, the holds and the payouts each person is due; the
 * refunds at the offers' ends; and the books held to Stripe's balance. A person with a payout not yet done is
 * decided again only once it is.
 */
export async function runPass(payer: Payer): Promise<PassReport> {
  const now = payer.now();
  const report: PassReport = {
    at: now,
    offered: [],
    refused: [],
    paid: [],
    payouts: [],
    held: [],
    refunded: [],
    misses: [],
    left: [],
    books: null,
    at_stripe: null,
  };
  for (const fund of payer.store.funds()) {
    try {
      if (fund.state === 'open' && fund.session && Date.parse(now) - Date.parse(fund.made) >= ASK_AFTER_MS)
        await sessionTold(payer, fund.session);
      const kept = payer.store.fund(fund.id)!;
      if (kept.state !== 'paid') continue;
      await stripeFeeKept(payer, kept);
      await offerFund(payer, kept);
      const after = payer.store.fund(fund.id)!;
      if (!fund.offered && after.offered) report.offered.push(fund.id);
      else if (!fund.refused && after.refused) report.refused.push({ fund: fund.id, why: after.refused });
      else if (!after.offered && !after.refused) report.left.push(`${fund.id}: its offer was not taken yet`);
    } catch (e) {
      report.left.push(`${fund.id}: ${(e as Error).message}`);
    }
  }
  const waiting = new Set<string>();
  for (const payout of payer.store.openPayouts()) {
    const sent = await sendPayout(payer, payout);
    if (!sent.done) {
      waiting.add(payout.person);
      report.left.push(`${payout.id}: ${sent.why}`);
    }
  }
  let state: Awaited<ReturnType<typeof payStateAt>>;
  try {
    state = await payStateAt(payer.tracker, payer.fetchImpl);
  } catch (e) {
    report.left.push(`the pay state: ${(e as Error).message}`);
    return report;
  }
  // Each root's person as the decision reads them, by the root in lower case; a person with a payout not yet done,
  // or whose account Stripe did not answer for, is left with every root of theirs until the next pass.
  const views = new Map<string, PersonView | null>();
  const leave = new Set<string>();
  for (const r of state.roots) {
    const root = r.root.toLowerCase();
    if (r.earned - r.paid <= 0 || views.has(root) || leave.has(root)) continue;
    const person = payer.store.personOf(root);
    if (!person) {
      views.set(root, null);
      continue;
    }
    const roots = payer.store.rootsOf(person.id);
    try {
      if (waiting.has(person.id)) throw new Error('its payout is not done');
      const view = await viewOf(payer, person);
      for (const x of roots) views.set(x, view);
    } catch (e) {
      for (const x of roots) leave.add(x);
      report.left.push(`a person's pay: ${(e as Error).message}`);
    }
  }
  const decision = decide(
    { ...state, roots: state.roots.filter((r) => !leave.has(r.root.toLowerCase())) },
    (root) => views.get(root.toLowerCase()) ?? null,
    payer.minimum,
  );
  for (const hold of decision.holds) {
    const posted = await postHold(payer, hold, state.at);
    if (posted.taken) report.held.push(hold);
    else report.left.push(`a hold on ${hold.root}: ${posted.refused ?? 'no answer yet'}`);
  }
  for (const plan of decision.payouts) {
    const sent = await payOut(payer, plan, state.at);
    if (!sent.done) {
      report.left.push(`${sent.payout}: ${sent.why}`);
      continue;
    }
    report.payouts.push({ payout: sent.payout, amount: plan.amount });
    for (const r of plan.roots) if (r.pay > 0) report.paid.push({ root: r.root.root, amount: r.pay });
  }
  try {
    for (const r of await refundsDue(payer, state)) report.refunded.push({ fund: r.fund, amount: r.amount });
  } catch (e) {
    report.left.push(`a refund: ${(e as Error).message}`);
  }
  const ours = new Set(payer.store.funds().map((f) => f.problem));
  for (const s of state.squares)
    if (s.status === 'none' && s.why === 'its hidden test missed' && ours.has(s.problem))
      report.misses.push({ problem: s.problem, piece: s.piece, root: s.root });
  const b = payer.store.balances();
  report.books = { stripe: b.stripe, held_for_problems: -b.escrow, fees: -b.fees, stripe_fees: b.stripe_fees };
  try {
    const at = await payer.stripe.balance();
    report.at_stripe = { ...at, difference: at.available + at.pending - b.stripe };
  } catch (e) {
    report.left.push(`Stripe's balance: ${(e as Error).message}`);
  }
  return report;
}

/** The operator's mark on the person a root is bound to: their pay held as `review` while it stands. */
export function markReview(payer: Payer, root: string, on: boolean): string | null {
  const person = payer.store.personOf(root);
  if (!person) return null;
  payer.store.setPerson(person.id, { review: on ? 1 : 0 });
  return person.id;
}
