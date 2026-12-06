/**
 * The page a poster funds a problem on (docs/PAYER.md, Money in): built on the payer's own server for the problem its
 * address names, every word escaped and no script, with a form that posts the terms back to the payer, which sends the
 * poster on to Stripe's Checkout. What a person types there is dollars, a percentage and a day; the terms the payer
 * holds to QX-27 section 2 are cents, basis points and a time, and this file turns the one into the other. It holds
 * what was typed to the bounds `fundAsk` holds the terms to, written here a second time so that each reason is said in
 * the page's own words and units; `fundAsk` stays the rule, and takes whatever terms this file passes.
 */
import { FUND_LEAST, FUND_MOST, UNTIL_LATEST_MS, UNTIL_SOONEST_MS, feeOn } from './money-in.js';

/**
 * The policy the page is served under: nothing loaded and nothing run, its own style alone, no other page framing it,
 * and its form posted to the payer and on to Stripe's Checkout, since a browser holds the address a form's post is
 * sent on to to the same rule.
 */
export const FUND_PAGE_POLICY =
  "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'self' https://checkout.stripe.com; frame-ancestors 'none'";

/** What the page is built from. */
export interface FundView {
  problem: string;
  title: string;
  owner: string;
  tracker: string;
  /** The payer's fee, in basis points of the budget. */
  fee: number;
  /** The payer's clock, which the day an offer ends is counted from. */
  now: string;
  /** What the person typed, kept where the terms were not taken. */
  typed?: Record<string, string>;
  /** Why the terms were not taken. */
  refused?: string;
}

const esc = (s: string): string =>
  s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

/** A day as a date field writes it, so many days after a time. */
const dayAfter = (now: string, days: number): string =>
  new Date(Date.parse(now) + days * 86_400_000).toISOString().slice(0, 10);

/** Dollars as a person types them, with or without the sign, commas or cents, as whole cents; null where it is none. */
export function centsOf(typed: string): number | null {
  const m = /^\$?(\d{1,9})(?:\.(\d{1,2}))?$/.exec(typed.replace(/[,\s]/g, ''));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

/** A percentage as a person types it, with or without the sign, as basis points; null where it is none. */
export function basisPointsOf(typed: string): number | null {
  const m = /^(\d{1,3})(?:\.(\d{1,2}))?%?$/.exec(typed.replace(/\s/g, ''));
  return m ? Number(m[1]) * 100 + Number((m[2] ?? '').padEnd(2, '0')) : null;
}

/** Cents as the page says an amount: dollars, with commas and both places. */
const dollars = (cents: number): string =>
  `$${Math.floor(cents / 100).toLocaleString('en-US')}.${String(cents % 100).padStart(2, '0')}`;

/**
 * The terms a form carries, as the payer's `/fund` takes them: what a square pays and the budget in cents, the bar in
 * basis points, and the offer's end at the close of the day named, in UTC. Where what was typed cannot be read, or is
 * past a bound the payer holds a fund to at `now` under its fee, the reason, in the page's words.
 */
export function fundTerms(form: URLSearchParams, now: string, fee: number): Record<string, unknown> | string {
  const typed = (name: string): string => (form.get(name) ?? '').trim();
  const per = centsOf(typed('per_square'));
  if (per === null || per < 1) return 'what a square pays: an amount in dollars of a cent or more, such as 5 or 5.00';
  const budget = centsOf(typed('budget'));
  if (budget === null) return 'the most you will pay: an amount in dollars, such as 150 or 150.00';
  if (budget < per) return 'the most you will pay: no less than what one square pays';
  const total = budget + feeOn(budget, fee);
  if (total < FUND_LEAST || total > FUND_MOST)
    return `the most you will pay: with the fee, from ${dollars(FUND_LEAST)} to ${dollars(FUND_MOST)}`;
  const bar = basisPointsOf(typed('bar') || '0');
  if (bar === null || bar > 10_000) return 'the accuracy: a percentage from 0 to 100';
  const until = `${typed('until')}T23:59:59.000Z`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(typed('until')) || Number.isNaN(Date.parse(until)))
    return 'the day the offer ends: a date';
  const ends = Date.parse(until) - Date.parse(now);
  if (ends < UNTIL_SOONEST_MS || ends > UNTIL_LATEST_MS)
    return 'the day the offer ends: from two days to a year from now';
  const email = typed('email');
  if (email && !/^[^\s@]+@[^\s@]+$/.test(email)) return 'your email: an address for the receipt, or nothing';
  return { problem: typed('problem'), per_square: per, bar, budget, until, ...(email ? { email } : {}) };
}

/** The page, whole: the problem named, what funding it does, and the form. */
export function fundPage(v: FundView): string {
  const t = v.typed ?? {};
  const value = (name: string, otherwise = ''): string => esc(t[name] ?? otherwise);
  const fee =
    v.fee > 0
      ? `The payer adds its fee of ${v.fee / 100}% of the budget at Checkout, and sends the fee back on what is not spent.`
      : 'The payer adds no fee.';
  const refused = v.refused ? `<p class="no">The terms were not taken: ${esc(v.refused)}.</p>\n` : '';
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Fund a problem on Quilt</title>
<style>
:root{color-scheme:light dark}
body{margin:0;font:17px/1.5 system-ui,sans-serif;background:#eef0f3;color:#17213a}
main{max-width:620px;margin:0 auto;padding:40px 16px}
h1{font-size:1.4rem;margin:0 0 8px}
label{display:block;margin:14px 0 0}
input{display:block;width:100%;box-sizing:border-box;font:inherit;padding:8px;margin-top:4px;border:1px solid #9aa3b5;border-radius:6px}
button{font:inherit;font-weight:600;margin-top:20px;padding:10px 16px;border:0;border-radius:6px;background:#2b3f7a;color:#fff}
code{font-family:ui-monospace,Menlo,monospace;font-size:.85em;overflow-wrap:anywhere}
.q{color:#4a546b}
.no{color:#8a1f1f;font-weight:600}
@media (prefers-color-scheme: dark){body{background:#151922;color:#e6e9f0}.q{color:#aab2c5}.no{color:#ff9d9d}input{background:#1e2330;color:#e6e9f0}}
</style>
</head>
<body>
<main>
<p class="q">A payer for problems on Quilt, in Stripe's test mode: no real money moves here.</p>
<h1>Fund a problem</h1>
<p>The problem: “${esc(v.title)}”</p>
<p class="q">Published by <code>${esc(v.owner)}</code> as <code>${esc(v.problem)}</code>, and kept at ${esc(v.tracker)}</p>
${refused}<p>You set what a square pays and the most you will pay. A square is a piece whose patch passed its check in two independent runs. The payer holds your money, pays the author of each square once its window closes, and sends back what no square earned when the offer ends.</p>
<form method="post" action="fund">
<input type="hidden" name="problem" value="${esc(v.problem)}">
<label>What a square pays, in dollars
<input name="per_square" inputmode="decimal" required value="${value('per_square')}"></label>
<label>The most you will pay for squares in all, in dollars
<input name="budget" inputmode="decimal" required value="${value('budget')}"></label>
<label>The accuracy an author must keep on your hidden tests to be paid, in percent; 0 asks none
<input name="bar" inputmode="decimal" value="${value('bar', '80')}"></label>
<label>The day the offer ends, from two days to a year from now
<input type="date" name="until" required min="${dayAfter(v.now, 2)}" max="${dayAfter(v.now, 365)}" value="${value('until', dayAfter(v.now, 30))}"></label>
<label>Your email, for Stripe's receipt; it may be left empty
<input type="email" name="email" value="${value('email')}"></label>
<p class="q">${esc(fee)}</p>
<button type="submit">Go on to Stripe's Checkout</button>
</form>
</main>
</body>
</html>
`;
}
