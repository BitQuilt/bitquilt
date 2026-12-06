/**
 * The pay as a client sees it (QX-27): whether a tracker keeps the pay, as its well-known says under `pay`; what a
 * problem's standing offers pay, read from the pay state of the first of its trackers that keeps the pay and holds one;
 * what a root earned, has pending, was paid, has held and is due at the first of this client's trackers that keeps it;
 * and this key's root bound to a person at the payer's address, the one act here that signs (PAYER.md, People). It
 * works through the door its Quilt hands it (door.ts); the Quilt's methods of the same names call these, and render.ts
 * and tools.ts say what they read.
 */
import { type Address, type Hash, checksumAddress, signObject, withSlash } from '@bitquilt/core';
import type { Door } from './door.js';
import type { KeyPay, PayParams, PayState, ProblemPay } from './listings.js';

/**
 * The pay a tracker keeps (QX-27 section 1), with the payer's address where it names one; null where its well-known
 * names none, or one in another currency.
 */
export async function payAt(door: Door, tracker: string): Promise<PayParams | null> {
  const wk = await door.wellKnown(withSlash(tracker));
  const pay = wk?.pay as Partial<PayParams> | null | undefined;
  if (!pay || typeof pay.payer !== 'string' || pay.currency !== 'usd' || pay.unit !== 'cent') return null;
  const url = typeof pay.url === 'string' && /^https?:\/\/\S+\/$/.test(pay.url) ? pay.url : null;
  return { payer: pay.payer, currency: 'usd', unit: 'cent', ...(url ? { url } : {}) };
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
 * The page a poster funds a problem on (PAYER.md, Money in): the `fund` route of the payer the first of the problem's
 * trackers names with an address, for this problem; null where none names one. A problem with no offer has it too,
 * since the page is where a first offer is funded.
 */
export async function fundPage(door: Door, problem: Hash): Promise<{ payer: string; url: string } | null> {
  return door.firstAnswer(door.trackersFor(problem), async (t) => {
    const params = await payAt(door, t);
    return params?.url ? { payer: params.payer, url: `${params.url}fund?problem=${problem}` } : null;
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
    const params = await payAt(door, t);
    return {
      tracker: withSlash(t),
      payer: s.params.payer,
      ...(params?.url ? { url: params.url } : {}),
      root: line ?? { root, earned: 0, pending: 0, paid: 0, held: 0, why: null, due: 0 },
    };
  });
}

/**
 * A root bound at the payer (PAYER.md, People): the payer and its address, its link to onboard through and until when,
 * and every root the person it is bound to has bound there.
 */
export interface Bound {
  payer: string;
  url: string;
  link: string;
  until: string;
  roots: string[];
}

/** A JSON body posted to one of the payer's routes, and its answer; a refusal thrown in the payer's own words. */
async function toPayer<T>(fetchImpl: typeof fetch, url: string, body: unknown): Promise<T> {
  let r: Response;
  try {
    r = await fetchImpl(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(15_000),
    });
  } catch (e) {
    throw new Error(`the payer at ${url} did not answer: ${(e as Error).message}`);
  }
  const answer = (await r.json().catch(() => null)) as (T & { error?: string }) | null;
  if (!r.ok || !answer) throw new Error(`the payer refused: ${answer?.error ?? `it answered ${r.status}`}`);
  return answer;
}

/**
 * This key's root bound to a person at the payer the first of this client's trackers names with an address
 * (PAYER.md, People): a code asked for at its `/code`, then a statement posted to its `/payee`, "signed as the core
 * signs an envelope, over its canonical JSON", naming the payer and the code, with the email Stripe writes to where the
 * root is new to the payer. The payer answers with its own link to Stripe's hosted onboarding, or to the Express
 * Dashboard once the account can take a transfer, good for an hour. "A root binds to one person, and a person binds any
 * number of roots": a key that counts for another root is refused before anything is sent, since a root alone signs for
 * itself.
 */
export async function bindPayee(door: Door, email: string | null, fetchImpl: typeof fetch = fetch): Promise<Bound> {
  const id = door.needKey();
  const at = await door.firstAnswer(door.config.trackers, async (t) => {
    const params = await payAt(door, t);
    return params?.url ? { tracker: withSlash(t), payer: params.payer, url: params.url } : null;
  });
  if (!at)
    throw new Error('no tracker of this client names a payer with an address to bind a root at (QX-27 section 1)');
  const standing = await door.ask<{ root?: string }>(`${at.tracker}k/${id.address}/standing`);
  const root = standing?.root ?? id.address;
  if (root.toLowerCase() !== id.address.toLowerCase())
    throw new Error(`this key counts for the root ${root}, and the payer binds a root by that root's own signature`);
  const { code } = await toPayer<{ code: string }>(fetchImpl, `${at.url}code`, {});
  const statement = { payer: at.payer, code, root: id.address, ...(email ? { email } : {}) };
  const sig = signObject(statement, id.secret);
  const bound = await toPayer<{ link: string; until: string; roots: string[] }>(fetchImpl, `${at.url}payee`, {
    ...statement,
    sig,
  });
  // A link is opened by the person, from the page among other places, so a payer's answer that is not a web address is
  // refused here: a page on this machine holds the key's signing behind it.
  if (!/^https?:\/\/\S+$/.test(bound.link)) throw new Error('the payer answered a link that is not a web address');
  // The roots in the mixed case of EIP-55, as every address this client says is written.
  const roots = bound.roots.filter((r) => /^0x[0-9a-fA-F]{40}$/.test(r)).map((r) => checksumAddress(r));
  return { payer: at.payer, url: at.url, link: bound.link, until: bound.until, roots };
}
