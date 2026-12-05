/**
 * Money out (docs/PAYER.md, Money out): what the payer sends each person for what their roots earned, and what it
 * holds and why, decided from the pay state (QX-27 section 4) and the payer's checks on people. A person is paid in
 * one transfer for every root bound to them; each root's `paid` line, and the `held` line that changes before it,
 * go to the record once the transfer is sent. A payout is kept before its transfer, the transfer is sent under the
 * payout's id as its key and its group, and the lines are posted from the payout as kept, so a pass that stops
 * anywhere and runs again pays once and tells the record once.
 */
import { randomBytes } from 'node:crypto';
import type { Event } from '@bitquilt/core';
import type { Payer } from './payer.js';
import { type HeldWhy, type PayStateRead, type RootRead, payLine, postLine } from './record.js';
import type { Payout, Person } from './store.js';

/** A person as the decision reads them: whether their account can take a transfer, and the payer's marks on them. */
export interface PersonView {
  id: string;
  account: string;
  /** The account can take a transfer now. */
  active: boolean;
  /** The payer's operator is reading their work. */
  review: boolean;
  /** Their first payout is still held. */
  newPayee: boolean;
  /** The problems they funded as a poster, by the email they gave and the email they paid with. */
  funded: ReadonlySet<string>;
}

/**
 * A person as the decision reads them now: whether Stripe says their account can take a transfer, kept the first time
 * it does, since a first payout waits `newDays` from then; the operator's mark; and the problems they funded, known by
 * the email the payment was made with being the one they gave.
 */
export async function viewOf(payer: Payer, person: Person): Promise<PersonView> {
  const now = payer.now();
  const can = await payer.stripe.canReceive(person.account);
  let since = person.active_since;
  if (can.active && !since) {
    since = now;
    payer.store.setPerson(person.id, { active_since: now });
  }
  const waited = since ? Date.parse(now) - Date.parse(since) : 0;
  const funded = payer.store
    .funds()
    .filter((f) => f.state === 'paid' && f.email === person.email)
    .map((f) => f.problem);
  return {
    id: person.id,
    account: person.account,
    active: can.active,
    review: person.review === 1,
    newPayee: !person.first_paid && (!since || waited < payer.newDays * 86_400_000),
    funded: new Set(funded),
  };
}

/** A root's `held` line where what is held from it changes. */
export interface Hold {
  root: string;
  amount: number;
  why: HeldWhy;
}

/** One transfer to one person, and for each of their roots what is paid and what stays held for checks. */
export interface PayoutPlan {
  person: string;
  account: string;
  amount: number;
  roots: { root: RootRead; pay: number; checks: number }[];
}

export interface Decision {
  holds: Hold[];
  payouts: PayoutPlan[];
}

/**
 * What to send and what to hold, from the pay state at its time. A root bound to no one, or whose person's account
 * cannot take a transfer, has all it was not paid held as `unverified`; a person the operator is reading, as
 * `review`. What a root earned on a problem its person funded is held as `checks`, as far as it was not paid. Of
 * the rest, a person's first payout waits as `new_payee`, and a person whose rest comes to under the minimum waits
 * as `minimum`; every other person is paid the rest. A hold is written only where it changes.
 */
export function decide(state: PayStateRead, personOf: (root: string) => PersonView | null, minimum: number): Decision {
  const holds: Hold[] = [];
  const want = (r: RootRead, amount: number, why: HeldWhy): void => {
    if (r.held === amount && (amount === 0 || r.why === why)) return;
    holds.push({ root: r.root, amount, why });
  };
  const people = new Map<string, { view: PersonView; roots: RootRead[] }>();
  for (const r of state.roots) {
    if (r.earned - r.paid <= 0) continue;
    const view = personOf(r.root);
    if (!view) want(r, r.earned - r.paid, 'unverified');
    else {
      const group = people.get(view.id) ?? { view, roots: [] };
      group.roots.push(r);
      people.set(view.id, group);
    }
  }
  const payouts: PayoutPlan[] = [];
  for (const { view, roots } of people.values()) {
    if (!view.active || view.review) {
      for (const r of roots) want(r, r.earned - r.paid, view.active ? 'review' : 'unverified');
      continue;
    }
    const parts = roots.map((r) => {
      const unpaid = r.earned - r.paid;
      const onFunded = state.squares
        .filter((s) => s.status === 'earned' && s.root.toLowerCase() === r.root.toLowerCase())
        .filter((s) => view.funded.has(s.problem))
        .reduce((sum, s) => sum + s.amount, 0);
      const checks = Math.min(unpaid, onFunded);
      return { root: r, unpaid, checks, pay: unpaid - checks };
    });
    const rest = parts.reduce((sum, p) => sum + p.pay, 0);
    const waits: HeldWhy | null = rest === 0 ? null : view.newPayee ? 'new_payee' : rest < minimum ? 'minimum' : null;
    if (rest === 0 || waits) {
      for (const p of parts)
        if (p.checks > 0) want(p.root, p.checks, 'checks');
        else if (waits) want(p.root, p.unpaid, waits);
      continue;
    }
    payouts.push({
      person: view.id,
      account: view.account,
      amount: rest,
      roots: parts.map((p) => ({ root: p.root, pay: p.pay, checks: p.checks })),
    });
  }
  return { holds, payouts };
}

/**
 * The lines a payout owes the record, in the order the door takes them (QX-27 section 4): for each root, the `held`
 * line that sets what stays held for checks, or ends a hold, before its `paid` line through the state's time. Each is
 * signed at the state's time, as every line of the pass is, so the lines of one payout look like any other's.
 */
export function payoutLines(payer: Payer, plan: PayoutPlan, through: string): Event[] {
  const now = through;
  const lines: Event[] = [];
  for (const { root: r, pay, checks } of plan.roots) {
    if (checks > 0 && (r.held !== checks || r.why !== 'checks'))
      lines.push(payLine(payer.secret, 'held', { root: r.root, amount: checks, why: 'checks' }, now));
    else if (checks === 0 && r.held > 0)
      lines.push(payLine(payer.secret, 'held', { root: r.root, amount: 0, why: r.why ?? 'minimum' }, now));
    if (pay > 0) lines.push(payLine(payer.secret, 'paid', { root: r.root, amount: pay, through }, now));
  }
  return lines;
}

/** What became of a payout this pass: done, or left with why. */
export type Sent = { done: true; transfer: string } | { done: false; why: string };

/**
 * A payout carried as far as it goes: its transfer sent once, found first by its group so a key Stripe no longer
 * keeps cannot send it twice, then each line it owes posted in order from the first the tracker has not taken.
 */
export async function sendPayout(payer: Payer, payout: Payout): Promise<Sent> {
  let transfer = payout.transfer;
  if (!transfer) {
    try {
      transfer =
        (await payer.stripe.sent(payout.id)) ??
        (await payer.stripe.transfer({
          key: payout.id,
          account: payout.account,
          amount: payout.amount,
          person: payout.person,
        }));
    } catch (e) {
      return { done: false, why: `the transfer was not sent: ${(e as Error).message}` };
    }
    const now = payer.now();
    payer.store.setPayout(payout.id, { transfer });
    payer.store.enter(`payout:${payout.id}`, now, 'escrow', 'stripe', payout.amount);
    if (!payer.store.person(payout.person)?.first_paid) payer.store.setPerson(payout.person, { first_paid: now });
  }
  const lines = JSON.parse(payout.lines) as Event[];
  for (let i = payout.posted; i < lines.length; i++) {
    const posted = await postLine(payer.tracker, lines[i]!, payer.fetchImpl);
    if (!posted.taken)
      return { done: false, why: posted.refused ? `the tracker refused a line: ${posted.refused}` : 'no answer yet' };
    payer.store.setPayout(payout.id, { posted: i + 1 });
  }
  return { done: true, transfer };
}

/** A payout kept, then sent as far as it goes. */
export async function payOut(payer: Payer, plan: PayoutPlan, through: string): Promise<Sent & { payout: string }> {
  const id = `payout_${randomBytes(12).toString('hex')}`;
  const lines = payoutLines(payer, plan, through);
  payer.store.addPayout({
    id,
    person: plan.person,
    account: plan.account,
    amount: plan.amount,
    lines: JSON.stringify(lines),
    made: payer.now(),
  });
  return { ...(await sendPayout(payer, payer.store.openPayouts().find((p) => p.id === id)!)), payout: id };
}

/** A hold written to the record, signed at the state's time; whether the tracker took it, and the door's reason. */
export async function postHold(
  payer: Payer,
  hold: Hold,
  at: string,
): Promise<{ taken: boolean; refused: string | null }> {
  const line = payLine(payer.secret, 'held', { root: hold.root, amount: hold.amount, why: hold.why }, at);
  const posted = await postLine(payer.tracker, line, payer.fetchImpl);
  return posted.taken ? { taken: true, refused: null } : { taken: false, refused: posted.refused };
}
