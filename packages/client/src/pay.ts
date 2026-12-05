/**
 * The pay as a client sees it (QX-27): whether a tracker keeps the pay, as its well-known says under `pay`; what a
 * problem's standing offers pay, read from the pay state of the first of its trackers that keeps the pay and holds one;
 * and what a root earned, has pending, was paid, has held and is due at the first of this client's trackers that keeps
 * it. It reads and signs nothing, through the door its Quilt hands it (door.ts); the Quilt's methods of the same names
 * call these, and render.ts and tools.ts say what they read.
 */
import { type Address, type Hash, withSlash } from '@bitquilt/core';
import type { Door } from './door.js';
import type { KeyPay, PayParams, PayState, ProblemPay } from './listings.js';

/** The pay a tracker keeps (QX-27 section 1), or null where its well-known names none, or one in another currency. */
export async function payAt(door: Door, tracker: string): Promise<PayParams | null> {
  const wk = await door.wellKnown(withSlash(tracker));
  const pay = wk?.pay as Partial<PayParams> | null | undefined;
  if (!pay || typeof pay.payer !== 'string' || pay.currency !== 'usd' || pay.unit !== 'cent') return null;
  return { payer: pay.payer, currency: 'usd', unit: 'cent' };
}

/** A tracker's pay state (QX-27 section 5), where it keeps the pay; null where it keeps none or did not answer. */
async function payStateOf(door: Door, tracker: string): Promise<PayState | null> {
  const t = withSlash(tracker);
  if (!(await payAt(door, t))) return null;
  const s = await door.ask<PayState>(`${t}pay/state`);
  return s && Array.isArray(s.offers) && Array.isArray(s.roots) ? s : null;
}

/**
 * What a problem pays (QX-27 sections 2 and 3): the offers on it that stand at the pay state's time, in the order the
 * tracker lists them, at the first of its trackers that keeps the pay and holds one; null where none stands. A square
 * takes its rate from the earliest offer that stands past its completion with budget left.
 */
export async function problemPay(door: Door, problem: Hash): Promise<ProblemPay | null> {
  return door.firstAnswer(door.trackersFor(problem), async (t) => {
    const s = await payStateOf(door, t);
    if (!s) return null;
    const offers = s.offers.filter((o) => o.problem === problem && Date.parse(o.until) > Date.parse(s.at));
    return offers.length ? { tracker: withSlash(t), payer: s.params.payer, offers } : null;
  });
}

/**
 * A root's pay (QX-27 section 4) at the first of this client's trackers that keeps the pay: what it earned, has
 * pending, was paid, has held and why, and is due, every amount 0 where the root has no line yet; null where no
 * tracker keeps the pay.
 */
export async function keyPay(door: Door, root: Address): Promise<KeyPay | null> {
  return door.firstAnswer(door.config.trackers, async (t) => {
    const s = await payStateOf(door, t);
    if (!s) return null;
    const line = s.roots.find((r) => r.root.toLowerCase() === root.toLowerCase());
    return {
      tracker: withSlash(t),
      root: line ?? { root, earned: 0, pending: 0, paid: 0, held: 0, why: null, due: 0 },
    };
  });
}
