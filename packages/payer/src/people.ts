/**
 * People (docs/PAYER.md, People): a person binds a root by signing a statement with its key, naming this payer and a
 * code it gave within the last minutes, so a statement signed once binds once and binds here alone. A person is one
 * connected account, made with the first root they bind and the email Stripe writes to; a root binds to one person,
 * and a person binds more by a statement each new root signs and a root already theirs signs beside it. Who holds a
 * root stays with the payer: no binding reaches the record, Stripe or any log. A binding answers with a link to the
 * payer's own route, good for an hour, which sends the person to Stripe's hosted onboarding, or to the Express
 * Dashboard once the account can take a transfer. A day makes no more people than its limit, each an account at Stripe.
 */
import { createHash, randomBytes } from 'node:crypto';
import { checksumAddress, isRecord, recoverSigner } from '@bitquilt/core';
import { Refusal } from './http.js';
import { PEOPLE_A_DAY } from './limits.js';
import type { Payer } from './payer.js';
import type { Person } from './store.js';

/** How long a code is good for, from the moment the payer gives it. */
export const CODE_MINUTES = 15;
/** How long a link to onboarding is good for; past it, the person signs again for a new one. */
export const LINK_MINUTES = 60;

/** What the payer keeps of a code or a link: the hash of its text, so its database holds none that works. */
export const keptAs = (text: string): string => createHash('sha256').update(text).digest('hex');

const later = (now: string, minutes: number): string => new Date(Date.parse(now) + minutes * 60_000).toISOString();

/** An address in any case, written as EIP-55 writes it; null where it is not forty hex characters. */
export function addressIn(v: unknown): string | null {
  return typeof v === 'string' && /^0x[0-9a-fA-F]{40}$/.test(v) ? checksumAddress(v) : null;
}

/** A code for a statement to sign, kept by its hash until its minutes are past. */
export function newCode(payer: Payer): { code: string; until: string } {
  const code = randomBytes(16).toString('hex');
  const until = later(payer.now(), CODE_MINUTES);
  payer.store.addCode(keptAs(code), until);
  return { code, until };
}

/** The person a new code makes: named from the code, so a statement sent twice makes one account at Stripe. */
const personFrom = (code: string): string => `person_${keptAs(`person:${code}`).slice(0, 24)}`;

/** What a binding answers: the link to onboard through and when it ends, and every root the person has bound. */
export interface Bound {
  link: string;
  until: string;
  roots: string[];
}

/**
 * A statement taken: `{ payer, code, root, email }` signed by the root's key, for a root new to the payer, which makes
 * a person; `{ payer, code, root, with }` signed by the root as `sig` and by `with`, a root already bound, as
 * `sig_to`, which binds the root to that person; or `{ payer, code, root }` signed by a root already bound, which
 * answers a new link for its person. The code is taken once it binds or links.
 */
export async function bindStatement(payer: Payer, body: unknown): Promise<Bound> {
  if (!isRecord(body)) throw new Refusal(400, 'a statement is an object');
  const now = payer.now();
  if (addressIn(body.payer) !== payer.address) throw new Refusal(400, 'the statement names another payer');
  const code = typeof body.code === 'string' ? body.code : '';
  if (!code || !payer.store.codeGood(keptAs(code), now))
    throw new Refusal(400, 'the code is not one this payer gave, or its time is past');
  const root = addressIn(body.root);
  if (!root) throw new Refusal(400, 'root: an address');
  if (recoverSigner(body) !== root) throw new Refusal(400, 'the statement is not signed by its root');
  const bound = payer.store.personOf(root);
  let person: Person;
  if (body.with !== undefined) {
    const by = addressIn(body.with);
    if (!by) throw new Refusal(400, 'with: an address');
    if (recoverSigner(body, 'sig_to') !== by) throw new Refusal(400, 'sig_to is not signed by the root named in with');
    const theirs = payer.store.personOf(by);
    if (!theirs) throw new Refusal(400, 'the root named in with is bound to no one here');
    if (bound && bound.id !== theirs.id) throw new Refusal(400, 'the root is bound to another person');
    payer.store.bind(root, theirs.id, keptAs(code), now);
    person = theirs;
  } else if (bound) {
    payer.store.dropCode(keptAs(code));
    person = bound;
  } else {
    const email = typeof body.email === 'string' ? body.email.trim().toLowerCase() : '';
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email))
      throw new Refusal(400, 'email: the address Stripe writes to, for a root new to this payer');
    // Each new person is an account made at Stripe, so a day makes no more than its limit, whoever asks.
    const dayAgo = new Date(Date.parse(now) - 86_400_000).toISOString();
    if (payer.store.peopleSince(dayAgo) >= PEOPLE_A_DAY)
      throw new Refusal(429, 'the payer has made as many people as it makes in a day', 3600);
    const id = personFrom(code);
    const account = await payer.stripe.account({ person: id, email });
    payer.store.bind(root, id, keptAs(code), now, { email, account });
    person = payer.store.person(id)!;
  }
  const token = randomBytes(32).toString('hex');
  const until = later(now, LINK_MINUTES);
  payer.store.addToken(keptAs(token), person.id, until);
  return { link: `${payer.url}onboard/${token}`, until, roots: payer.store.rootsOf(person.id) };
}

/**
 * Where a link's token sends its person now, a link of Stripe's made fresh: hosted onboarding until the account can
 * take a transfer, and its Express Dashboard after. Null where the token is not one the payer gave or its hour is past.
 * Stripe sends the person back here when its own link has been used or has expired, so the token is the address.
 */
export async function onboardingLink(payer: Payer, token: string): Promise<string | null> {
  const id = payer.store.tokenPerson(keptAs(token), payer.now());
  const person = id ? payer.store.person(id) : null;
  if (!person) return null;
  const can = await payer.stripe.canReceive(person.account);
  if (can.active && !person.active_since) payer.store.setPerson(person.id, { active_since: payer.now() });
  return payer.stripe.link({
    account: person.account,
    use: can.active ? 'dashboard' : 'onboarding',
    again: `${payer.url}onboard/${token}`,
    back: `${payer.url}onboarded`,
  });
}
