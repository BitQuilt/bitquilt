/**
 * The door to Stripe as Stripe's library builds it (docs/PAYER.md, Stripe). With no network, an event's signature is
 * checked over its body as it came, and one signed with another secret, or too long ago, is refused. Where the test
 * key of the BitQuilt sandbox is in this Mac's Keychain, under `bitquilt-payer-stripe-secret-test`, the door is run
 * against the sandbox itself: a Checkout Session made and read back; a recipient account made once under its
 * person's id, its onboarding link, and its transfers capability not yet active, which waits on a platform profile
 * that takes on losses; a refund sent once under its key, Stripe's fee on a payment once Stripe writes it, and the
 * balance; and a transfer sent once under its key and found by its group, which waits on an account the payer made
 * and onboarded. What the live part makes in the sandbox it closes, expires, refunds or reverses. Elsewhere, and on
 * CI, the live part is skipped. The key is read at run time and never printed.
 */
import { execFileSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { hashText } from '@bitquilt/core';
import { beforeAll, describe, expect, it } from 'vitest';
import type { StripeDoor } from '../src/door.js';
import { stripeDoor } from '../src/stripe.js';
import { WEBHOOK_SECRET, stripeSignature } from './helpers.js';

describe("Stripe's events, held to their signature (PAYER.md, Stripe)", () => {
  const door = stripeDoor({ key: 'sk_test_offline', webhookSecret: WEBHOOK_SECRET });
  const body = JSON.stringify({
    id: 'evt_1',
    object: 'event',
    type: 'checkout.session.completed',
    data: { object: { id: 'cs_test_1', object: 'checkout.session' } },
  });

  it('takes an event signed with the endpoint secret over its body as it came', () => {
    expect(door.event(body, stripeSignature(body, WEBHOOK_SECRET))).toEqual({
      id: 'evt_1',
      type: 'checkout.session.completed',
      object: 'cs_test_1',
    });
  });

  it('refuses an event signed with another secret, changed, or signed too long ago', () => {
    expect(() => door.event(body, stripeSignature(body, 'whsec_other'))).toThrow();
    expect(() => door.event(body.replace('cs_test_1', 'cs_test_2'), stripeSignature(body, WEBHOOK_SECRET))).toThrow();
    const old = Math.floor(Date.now() / 1000) - 3600;
    expect(() => door.event(body, stripeSignature(body, WEBHOOK_SECRET, old))).toThrow();
  });
});

/** The sandbox's test key from this Mac's Keychain, or null where it is not there or is not a test key. */
function sandboxKey(): string | null {
  try {
    const k = execFileSync('security', ['find-generic-password', '-s', 'bitquilt-payer-stripe-secret-test', '-w'], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'ignore'],
    }).trim();
    return /^(sk|rk)_test_\S+$/.test(k) ? k : null;
  } catch {
    return null;
  }
}

const KEY = sandboxKey();

/** A call to Stripe's API outside the door, for what the test sets up and takes down. */
async function api(method: string, path: string, params: Record<string, string> = {}): Promise<Record<string, any>> {
  const v2 = path.startsWith('/v2/');
  const r = await fetch(`https://api.stripe.com${path}`, {
    method,
    headers: {
      authorization: `Bearer ${KEY}`,
      ...(v2
        ? { 'content-type': 'application/json', 'stripe-version': '2026-11-18.endive' }
        : { 'content-type': 'application/x-www-form-urlencoded' }),
    },
    ...(method === 'GET' ? {} : { body: v2 ? JSON.stringify(params) : new URLSearchParams(params).toString() }),
  });
  return (await r.json()) as Record<string, any>;
}

describe.skipIf(!KEY)('the door against the BitQuilt sandbox (PAYER.md, Stripe)', () => {
  // vitest reads a skipped block's body to list its tests, so the door is built only once the block runs.
  let door: StripeDoor;
  beforeAll(() => {
    door = stripeDoor({ key: KEY!, webhookSecret: WEBHOOK_SECRET });
  });
  const tag = randomBytes(6).toString('hex');

  it('makes a Checkout Session and reads it back', { timeout: 60_000 }, async () => {
    const problem = hashText(`a problem ${tag}`);
    const made = await door.checkout({
      fund: `fund_live_${tag}`,
      problem,
      amount: 500,
      email: null,
      back: 'https://example.org/funded',
    });
    try {
      expect(made.id).toMatch(/^cs_test_/);
      expect(made.url).toMatch(/^https:\/\/checkout\.stripe\.com\//);
      expect(
        await door.checkout({
          fund: `fund_live_${tag}`,
          problem,
          amount: 500,
          email: null,
          back: 'https://example.org/funded',
        }),
      ).toEqual(made);
      expect(await door.session(made.id)).toMatchObject({
        id: made.id,
        status: 'open',
        paid: false,
        payment: null,
        amount: 500,
      });
    } finally {
      await api('POST', `/v1/checkout/sessions/${made.id}/expire`);
    }
  });

  it('makes a recipient account once, a link to its onboarding, and reads that it cannot take a transfer yet', {
    timeout: 60_000,
  }, async (ctx) => {
    const person = `person_live_${tag}`;
    let account: string;
    try {
      account = await door.account({ person, email: `payer-live-${tag}@example.com` });
    } catch (e) {
      // A marketplace answers for its accounts' losses, which Stripe takes once the platform profile accepts it.
      if (/losses collector/.test((e as Error).message))
        return ctx.skip("the sandbox's platform profile does not take on losses yet");
      throw e;
    }
    try {
      expect(account).toMatch(/^acct_/);
      expect(await door.account({ person, email: `payer-live-${tag}@example.com` })).toBe(account);
      const can = await door.canReceive(account);
      expect(can.active).toBe(false);
      expect(can.status).not.toBe('active');
      const link = await door.link({
        account,
        use: 'onboarding',
        again: 'https://example.org/again',
        back: 'https://example.org/back',
      });
      expect(link).toMatch(/^https:\/\/connect\.stripe\.com\//);
    } finally {
      await api('POST', `/v2/core/accounts/${account}/close`, {});
    }
  });

  it("refunds a payment once under its key, and reads Stripe's fee on it and the balance", {
    timeout: 90_000,
  }, async () => {
    const paid = await api('POST', '/v1/payment_intents', {
      amount: '1000',
      currency: 'usd',
      payment_method: 'pm_card_bypassPending',
      confirm: 'true',
      'automatic_payment_methods[enabled]': 'true',
      'automatic_payment_methods[allow_redirects]': 'never',
    });
    expect(paid.status).toBe('succeeded');
    // Stripe writes its fee on a payment a few seconds after it, so the door says null until then.
    let fee: number | null = null;
    for (let i = 0; i < 20 && fee === null; i++) {
      fee = await door.fee(paid.id);
      if (fee === null) await new Promise((r) => setTimeout(r, 1000));
    }
    expect(fee).toBeGreaterThan(0);
    const key = `refund_live_${tag}`;
    const refund = await door.refund({ key, payment: paid.id, amount: 1000 });
    expect(refund).toMatch(/^re_/);
    expect(await door.refund({ key, payment: paid.id, amount: 1000 })).toBe(refund);
    const balance = await door.balance();
    expect(Number.isInteger(balance.available) && Number.isInteger(balance.pending)).toBe(true);
  });

  it('sends a transfer once under its key and finds it by its group', { timeout: 90_000 }, async (ctx) => {
    const listed = await api('GET', '/v2/core/accounts');
    let to: string | null = null;
    for (const a of (listed.data ?? []) as { id: string }[]) if (!to && (await door.canReceive(a.id)).active) to = a.id;
    if (!to) return ctx.skip('the sandbox has no account onboarded to take a transfer yet');
    const paid = await api('POST', '/v1/payment_intents', {
      amount: '1000',
      currency: 'usd',
      payment_method: 'pm_card_bypassPending',
      confirm: 'true',
      'automatic_payment_methods[enabled]': 'true',
      'automatic_payment_methods[allow_redirects]': 'never',
    });
    expect(paid.status).toBe('succeeded');
    const key = `payout_live_${tag}`;
    const sent = await door.transfer({ key, account: to, amount: 100, person: `person_live_${tag}` });
    try {
      expect(sent).toMatch(/^tr_/);
      expect(await door.transfer({ key, account: to, amount: 100, person: `person_live_${tag}` })).toBe(sent);
      expect(await door.sent(key)).toBe(sent);
      expect(await door.sent(`payout_never_${tag}`)).toBeNull();
    } finally {
      await api('POST', `/v1/transfers/${sent}/reversals`);
      await api('POST', '/v1/refunds', { payment_intent: paid.id });
    }
  });
});
