/**
 * The payer's routes (docs/PAYER.md, Routes), over Node's own server: the parameters it pays by, the page a poster
 * funds a problem on, a fund asked for, the events Stripe sends, a code for a statement, a statement taken, and the
 * link a person onboards through. What a person reads in a browser is a line of plain text, so nothing in it is read as
 * markup, but for the page a poster funds on, which is built here with every word escaped and no script. Stripe's
 * events are held to their signature over the body as it came, and each is taken once. Each route that costs the payer
 * a call to Stripe, a read of the tracker or a row of its database is held to the hour's limits first (`limits.ts`).
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { isHash } from '@bitquilt/core';
import { FUND_PAGE_POLICY, fundPage, fundTerms } from './fund-page.js';
import { Refusal, bodyOf, html, json, jsonOf, refusalHeaders, text } from './http.js';
import { type Counted, clientAddress } from './limits.js';
import { askFund, problemAt, sessionTold } from './money-in.js';
import type { Payer } from './payer.js';
import { bindStatement, newCode, onboardingLink } from './people.js';

/** What a poster reads after Checkout, paid or not: Stripe's word, and not this page, is what makes an offer. */
export const FUNDED_WORDS =
  "Stripe has the payment in hand or not. Once Stripe says it is paid, the payer offers it on the problem, and the offer is on the tracker's pay record for anyone to read.";

/** What a person reads back from Stripe's onboarding. */
export const ONBOARDED_WORDS =
  'Stripe has what you gave it. The payer asks Stripe whether your account can take a transfer before each payment, and pays the roots you bound once it can.';

/** What a person reads where a link is past its hour or was never given. */
export const GONE_WORDS =
  'This link is past its hour or was never given. Sign a new statement with your key for a new one.';

/** What a person reads where the address names no problem to fund. */
export const NAME_A_PROBLEM_WORDS =
  "Name the problem to fund in the address, after fund: ?problem= and the problem's hash.";

/** What a person reads where the tracker holds no problem by the hash named. */
export const NO_PROBLEM_WORDS = 'The tracker this payer pays for holds no such problem.';

/**
 * The page a poster funds a problem on, for the problem the address names, with what was typed and why it was not taken
 * where terms were refused; a line of plain text where no problem is named or the tracker holds none.
 */
async function fundPageFor(
  payer: Payer,
  res: ServerResponse,
  problem: string | null,
  refusal?: { status: number; why: string; typed: Record<string, string> },
): Promise<void> {
  if (!isHash(problem)) return text(res, 400, NAME_A_PROBLEM_WORDS);
  const held = await problemAt(payer, problem);
  if (!held) return text(res, 404, NO_PROBLEM_WORDS);
  const view = { problem, ...held, tracker: payer.tracker, fee: payer.fee, now: payer.now() };
  const page = fundPage(refusal ? { ...view, typed: refusal.typed, refused: refusal.why } : view);
  return html(res, refusal?.status ?? 200, page, FUND_PAGE_POLICY);
}

/**
 * The page's form taken: the terms read from what the person typed and asked as any fund is, and the poster sent on to
 * the Checkout Session; terms that are not taken bring the page back with what was typed and the reason.
 */
async function fundFromForm(payer: Payer, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const form = new URLSearchParams(await bodyOf(req));
  const typed = Object.fromEntries(form);
  const terms = fundTerms(form, payer.now(), payer.fee);
  if (typeof terms === 'string')
    return fundPageFor(payer, res, form.get('problem'), { status: 400, why: terms, typed });
  try {
    const fund = await askFund(payer, terms);
    res.writeHead(303, { location: fund.url, 'cache-control': 'no-store' });
    return void res.end();
  } catch (e) {
    if (!(e instanceof Refusal)) throw e;
    return fundPageFor(payer, res, form.get('problem'), { status: e.status, why: e.message, typed });
  }
}

/** The events of Stripe's the payer acts on, each about a Checkout Session; any other is taken and left. */
const CHECKOUT_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
]);

/** A refusal's reason as a person reads it in a browser: a sentence, in plain text. */
const sentence = (why: string): string => `${why.charAt(0).toUpperCase()}${why.slice(1)}.`;

/** The payer's answer to one request. */
export async function handle(payer: Payer, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://payer.local');
  const path = url.pathname;
  const method = req.method ?? 'GET';
  // Whether a person reads the answer in a browser, where a refusal is a line of plain text and not JSON.
  let person = false;
  /** One more of a thing the payer counts, from this request's network address; refused past the hour's limit. */
  const counted = (what: Counted): void => {
    const over = payer.counts.take(what, clientAddress(req), payer.now());
    if (over) throw new Refusal(429, over.why, over.retryAfter);
  };
  try {
    if (path === '/' && method === 'GET')
      return json(res, 200, {
        payer: payer.address,
        tracker: payer.tracker,
        currency: 'usd',
        unit: 'cent',
        minimum: payer.minimum,
        new_payee_days: payer.newDays,
        fee_basis_points: payer.fee,
      });
    if (path === '/fund' && method === 'GET') {
      person = true;
      counted('page');
      return await fundPageFor(payer, res, url.searchParams.get('problem'));
    }
    if (path === '/fund' && method === 'POST') {
      // A browser's form says so in its content type; any other post is the terms as JSON.
      person = String(req.headers['content-type'] ?? '').startsWith('application/x-www-form-urlencoded');
      counted('fund');
      if (person) return await fundFromForm(payer, req, res);
      return json(res, 201, await askFund(payer, await jsonOf(req)));
    }
    if (path === '/funded' && method === 'GET') return text(res, 200, FUNDED_WORDS);
    if (path === '/stripe' && method === 'POST') {
      const raw = await bodyOf(req);
      let event: ReturnType<Payer['stripe']['event']>;
      try {
        event = payer.stripe.event(raw, String(req.headers['stripe-signature'] ?? ''));
      } catch {
        throw new Refusal(400, 'the signature does not hold');
      }
      if (!payer.store.seen(event.id) && CHECKOUT_EVENTS.has(event.type))
        await sessionTold(payer, event.object, event.type === 'checkout.session.async_payment_failed');
      payer.store.see(event.id, event.type, payer.now());
      return json(res, 200, { received: true });
    }
    if (path === '/code' && method === 'POST') {
      counted('code');
      return json(res, 201, newCode(payer));
    }
    if (path === '/payee' && method === 'POST') {
      counted('payee');
      return json(res, 201, await bindStatement(payer, await jsonOf(req)));
    }
    const token = /^\/onboard\/([0-9a-f]{64})$/.exec(path)?.[1];
    if (token && method === 'GET') {
      person = true;
      counted('onboard');
      const link = await onboardingLink(payer, token);
      if (!link) return text(res, 404, GONE_WORDS);
      res.writeHead(303, { location: link, 'cache-control': 'no-store' });
      return void res.end();
    }
    if (path === '/onboarded' && method === 'GET') return text(res, 200, ONBOARDED_WORDS);
    throw new Refusal(404, 'no such route');
  } catch (e) {
    if (e instanceof Refusal)
      return person
        ? text(res, e.status, sentence(e.message), refusalHeaders(e))
        : json(res, e.status, { error: e.message }, refusalHeaders(e));
    return json(res, 500, { error: `the payer failed: ${(e as Error).message}` });
  }
}

/** The payer's server, listening on `port`; 0 takes any free port. */
export function listen(payer: Payer, port: number, host = '0.0.0.0'): Promise<Server> {
  const server = createServer((req, res) => void handle(payer, req, res));
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
