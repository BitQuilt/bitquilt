/**
 * The payer's routes (docs/PAYER.md, Routes), over Node's own server: the parameters it pays by, a fund asked for, the
 * events Stripe sends, a code for a statement, a statement taken, and the link a person onboards through. What a
 * person reads in a browser is a line of plain text, so nothing in it is read as markup. Stripe's events are held to
 * their signature over the body as it came, and each is taken once.
 */
import type { IncomingMessage, Server, ServerResponse } from 'node:http';
import { createServer } from 'node:http';
import { Refusal, bodyOf, json, jsonOf, text } from './http.js';
import { askFund, sessionTold } from './money-in.js';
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

/** The events of Stripe's the payer acts on, each about a Checkout Session; any other is taken and left. */
const CHECKOUT_EVENTS = new Set([
  'checkout.session.completed',
  'checkout.session.async_payment_succeeded',
  'checkout.session.async_payment_failed',
  'checkout.session.expired',
]);

/** The payer's answer to one request. */
export async function handle(payer: Payer, req: IncomingMessage, res: ServerResponse): Promise<void> {
  const url = new URL(req.url ?? '/', 'http://payer.local');
  const path = url.pathname;
  const method = req.method ?? 'GET';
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
    if (path === '/fund' && method === 'POST') return json(res, 201, await askFund(payer, await jsonOf(req)));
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
    if (path === '/code' && method === 'POST') return json(res, 201, newCode(payer));
    if (path === '/payee' && method === 'POST') return json(res, 201, await bindStatement(payer, await jsonOf(req)));
    const token = /^\/onboard\/([0-9a-f]{64})$/.exec(path)?.[1];
    if (token && method === 'GET') {
      const link = await onboardingLink(payer, token);
      if (!link) return text(res, 404, GONE_WORDS);
      res.writeHead(303, { location: link, 'cache-control': 'no-store' });
      return void res.end();
    }
    if (path === '/onboarded' && method === 'GET') return text(res, 200, ONBOARDED_WORDS);
    throw new Refusal(404, 'no such route');
  } catch (e) {
    if (e instanceof Refusal) return json(res, e.status, { error: e.message });
    return json(res, 500, { error: `the payer failed: ${(e as Error).message}` });
  }
}

/** The payer's server, listening on `port`; 0 takes any free port. */
export function listen(payer: Payer, port: number, host = '0.0.0.0'): Promise<Server> {
  const server = createServer((req, res) => void handle(payer, req, res));
  return new Promise((resolve) => server.listen(port, host, () => resolve(server)));
}
