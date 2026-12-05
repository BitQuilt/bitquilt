/**
 * The one file that imports Stripe's library (docs/PAYER.md, Stripe), as `chain.ts` is the one that imports viem
 * (AGENTS.md, rule 10): what can reach Stripe is one file to review. It builds the door the payer's jobs are handed,
 * on the API version the library pins. A person is a connected account made with Accounts v2: the recipient
 * configuration with its transfers capability, the Express Dashboard, and the payer as the one that pays Stripe's fees
 * and answers for losses, which separate charges and transfers ask. A poster pays through Checkout, with no payment
 * methods named, so Stripe offers those the Dashboard turns on. Nothing here logs or returns a key.
 */
import Stripe from 'stripe';
import type { Checkout, Session, StripeDoor, StripeEvent } from './door.js';

/** The label each Checkout Session carries, so the Dashboard tells the payer's sessions apart. */
export const INTEGRATION = 'bitquilt_payer_qwtkzrvn';

/** The door to Stripe under a secret or restricted key, with the endpoint's signing secret for the events it takes. */
export function stripeDoor(options: { key: string; webhookSecret: string }): StripeDoor {
  const stripe = new Stripe(options.key, { maxNetworkRetries: 2, appInfo: { name: 'bitquilt-payer' } });
  const idOf = (v: string | { id: string } | null | undefined): string | null =>
    typeof v === 'string' ? v : (v?.id ?? null);
  return {
    async checkout(p): Promise<Checkout> {
      const s = await stripe.checkout.sessions.create(
        {
          mode: 'payment',
          line_items: [
            {
              quantity: 1,
              price_data: {
                currency: 'usd',
                unit_amount: p.amount,
                product_data: { name: 'Pay for verified work on a BitQuilt problem', description: p.problem },
              },
            },
          ],
          success_url: p.back,
          cancel_url: p.back,
          client_reference_id: p.fund,
          ...(p.email ? { customer_email: p.email } : {}),
          metadata: { fund: p.fund, problem: p.problem },
          payment_intent_data: { metadata: { fund: p.fund, problem: p.problem } },
          integration_identifier: INTEGRATION,
        },
        { idempotencyKey: `checkout-${p.fund}` },
      );
      if (!s.url) throw new Error('Stripe made the session without a page');
      return { id: s.id, url: s.url };
    },
    async session(id): Promise<Session> {
      const s = await stripe.checkout.sessions.retrieve(id);
      return {
        id: s.id,
        status: s.status ?? 'open',
        paid: s.payment_status === 'paid',
        payment: idOf(s.payment_intent),
        amount: s.amount_total ?? 0,
        email: s.customer_details?.email ?? s.customer_email ?? null,
      };
    },
    async fee(payment) {
      const pi = await stripe.paymentIntents.retrieve(payment, { expand: ['latest_charge.balance_transaction'] });
      const charge = pi.latest_charge;
      const bt = typeof charge === 'object' && charge ? charge.balance_transaction : null;
      return typeof bt === 'object' && bt ? bt.fee : null;
    },
    async account(p) {
      const a = await stripe.v2.core.accounts.create(
        {
          contact_email: p.email,
          dashboard: 'express',
          identity: { country: 'us', entity_type: 'individual' },
          defaults: {
            currency: 'usd',
            responsibilities: { fees_collector: 'application', losses_collector: 'application' },
          },
          configuration: { recipient: { capabilities: { stripe_balance: { stripe_transfers: { requested: true } } } } },
          metadata: { person: p.person },
        },
        { idempotencyKey: `account-${p.person}` },
      );
      return a.id;
    },
    async canReceive(account) {
      const a = await stripe.v2.core.accounts.retrieve(account, { include: ['configuration.recipient'] });
      const status = a.configuration?.recipient?.capabilities?.stripe_balance?.stripe_transfers?.status ?? 'none';
      return { active: status === 'active', status };
    },
    async link(p) {
      const l = await stripe.v2.core.accountLinks.create({
        account: p.account,
        use_case:
          p.use === 'onboarding'
            ? {
                type: 'account_onboarding',
                account_onboarding: {
                  refresh_url: p.again,
                  return_url: p.back,
                  collection_options: { fields: 'eventually_due' },
                },
              }
            : { type: 'account_dashboard', account_dashboard: { refresh_url: p.again } },
      });
      return l.url;
    },
    async transfer(p) {
      const t = await stripe.transfers.create(
        {
          amount: p.amount,
          currency: 'usd',
          destination: p.account,
          transfer_group: p.key,
          description: 'BitQuilt: pay for verified work',
          metadata: { payout: p.key, person: p.person },
        },
        { idempotencyKey: p.key },
      );
      return t.id;
    },
    async sent(key) {
      const list = await stripe.transfers.list({ transfer_group: key, limit: 1 });
      return list.data[0]?.id ?? null;
    },
    async refund(p) {
      const r = await stripe.refunds.create(
        { payment_intent: p.payment, amount: p.amount, metadata: { refund: p.key } },
        { idempotencyKey: p.key },
      );
      return r.id;
    },
    async balance() {
      const b = await stripe.balance.retrieve();
      const usd = (list: { amount: number; currency: string }[]) =>
        list.filter((x) => x.currency === 'usd').reduce((sum, x) => sum + x.amount, 0);
      return { available: usd(b.available), pending: usd(b.pending) };
    },
    event(raw, signature): StripeEvent {
      const e = stripe.webhooks.constructEvent(raw, signature, options.webhookSecret);
      const object = (e.data as { object?: { id?: unknown } }).object;
      return { id: e.id, type: e.type, object: typeof object?.id === 'string' ? object.id : '' };
    },
  };
}
