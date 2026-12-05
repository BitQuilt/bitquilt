/**
 * The door to Stripe (docs/PAYER.md, Stripe): the calls the payer's jobs make of Stripe, and nothing more, so each job
 * reaches Stripe only through the door it is handed and a test hands in its own. `stripe.ts` is the one file that
 * builds it from Stripe's library. Every amount is a whole number of cents in US dollars.
 */
import type { Hash } from '@bitquilt/core';

/** A Checkout Session made for a fund: its id, and the page the poster pays on. */
export interface Checkout {
  id: string;
  url: string;
}

/** A Checkout Session as Stripe holds it now. */
export interface Session {
  id: string;
  /** Stripe's word for the session: open, complete or expired. */
  status: string;
  /** Whether the payment succeeded: Stripe's `payment_status` is `paid`. */
  paid: boolean;
  /** The PaymentIntent behind it, once there is one. */
  payment: string | null;
  /** What the poster paid. */
  amount: number;
  /** The poster's email, as Checkout took it. */
  email: string | null;
}

/** An event Stripe sent the payer's endpoint, its signature checked. */
export interface StripeEvent {
  id: string;
  type: string;
  /** The id of the object the event is about. */
  object: string;
}

/** What the payer asks of Stripe. */
export interface StripeDoor {
  /** A Checkout Session for a fund's amount, made once under the fund's id. */
  checkout(p: { fund: string; problem: Hash; amount: number; email: string | null; back: string }): Promise<Checkout>;
  /** A Checkout Session as Stripe holds it now. */
  session(id: string): Promise<Session>;
  /** Stripe's own fee on a payment, from its balance transaction; null where Stripe has not said it yet. */
  fee(payment: string): Promise<number | null>;
  /**
   * A connected account for a person, made once under the person's id: in the United States, an individual, with the
   * recipient configuration and its transfers capability, the Express Dashboard, and the payer collecting Stripe's
   * fees and answering for losses.
   */
  account(p: { person: string; email: string }): Promise<string>;
  /** Whether an account can take a transfer now, and Stripe's word for its transfers capability. */
  canReceive(account: string): Promise<{ active: boolean; status: string }>;
  /** A link, good once and for minutes, to Stripe's hosted onboarding or to the account's Express Dashboard. */
  link(p: { account: string; use: 'onboarding' | 'dashboard'; again: string; back: string }): Promise<string>;
  /** A transfer from the payer's balance to an account, sent once under its key, which is also its transfer group. */
  transfer(p: { key: string; account: string; amount: number; person: string }): Promise<string>;
  /** The transfer already sent under a key, found by its group, whatever Stripe kept of the key itself; or null. */
  sent(key: string): Promise<string | null>;
  /** A refund of part or all of a payment, sent once under its key. */
  refund(p: { key: string; payment: string; amount: number }): Promise<string>;
  /** The payer's balance at Stripe in US dollars, available and pending. */
  balance(): Promise<{ available: number; pending: number }>;
  /** An event Stripe sent, held to its signature; throws where it does not hold. */
  event(raw: string, signature: string): StripeEvent;
}
