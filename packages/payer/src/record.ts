/**
 * The pay record at a tracker (QX-27): what the payer reads of it and what it writes. It reads the parameters at the
 * well-known document, to know the tracker names it, and the pay at `GET /pay/state` (QX-27 section 5); it posts its
 * `offer`, `paid` and `held` lines, each signed by its own key, at `POST /pay/events` (QX-27 section 2). The payer
 * imports the core alone, so the shapes it reads are written here a second time and a test holds them to the
 * tracker's.
 */
import { type Event, addressOf, isRecord, signEvent, withSlash } from '@bitquilt/core';

const TIMEOUT_MS = 15_000;

/** The reasons a payer holds what was earned, a closed list, as QX-27 section 2 gives it. */
export const HELD_WHY = ['unverified', 'minimum', 'new_payee', 'review', 'checks'] as const;
export type HeldWhy = (typeof HELD_WHY)[number];

/** An offer as the pay state gives it, with what it spent and holds for pending squares. */
export interface OfferRead {
  id: string;
  problem: string;
  per_square: number;
  budget: number;
  until: string;
  spent: number;
  held_for_pending: number;
}

/** A square as the pay state gives it. */
export interface SquareRead {
  problem: string;
  piece: string;
  root: string;
  status: 'earned' | 'pending' | 'none';
  amount: number;
  why: string | null;
}

/** A root as the pay state gives it: what it earned, has pending, was paid, has held and why, and is due. */
export interface RootRead {
  root: string;
  earned: number;
  pending: number;
  paid: number;
  held: number;
  why: string | null;
  due: number;
}

/** What `GET /pay/state` answers, as far as the payer reads it (QX-27 section 5). */
export interface PayStateRead {
  at: string;
  offers: OfferRead[];
  squares: SquareRead[];
  roots: RootRead[];
}

const whole = (v: unknown): v is number => typeof v === 'number' && Number.isInteger(v) && v >= 0;

/** Why a body is not the pay state, or null where it is. */
export function payStateProblem(s: unknown): string | null {
  if (!isRecord(s) || typeof s.at !== 'string') return 'the pay state names no time';
  if (!Array.isArray(s.offers) || !Array.isArray(s.squares) || !Array.isArray(s.roots))
    return 'the pay state lists no offers, squares or roots';
  for (const o of s.offers)
    if (!isRecord(o) || typeof o.id !== 'string' || !whole(o.budget) || !whole(o.spent) || !whole(o.held_for_pending))
      return 'an offer of the pay state is not one';
  for (const q of s.squares)
    if (!isRecord(q) || typeof q.root !== 'string' || typeof q.problem !== 'string' || !whole(q.amount))
      return 'a square of the pay state is not one';
  for (const r of s.roots)
    if (
      !isRecord(r) ||
      typeof r.root !== 'string' ||
      !whole(r.earned) ||
      !whole(r.paid) ||
      !whole(r.held) ||
      !whole(r.due)
    )
      return 'a root of the pay state is not one';
  return null;
}

/** The pay the tracker computes now; throws where it does not answer or answers no pay state. */
export async function payStateAt(tracker: string, fetchImpl: typeof fetch = fetch): Promise<PayStateRead> {
  const r = await fetchImpl(`${withSlash(tracker)}pay/state`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`the tracker answered ${r.status} for its pay state`);
  const s = (await r.json()) as unknown;
  const problem = payStateProblem(s);
  if (problem) throw new Error(problem);
  return s as PayStateRead;
}

/** The payer the tracker names in its well-known document, or null where it keeps no pay; throws where it is down. */
export async function payerNamed(tracker: string, fetchImpl: typeof fetch = fetch): Promise<string | null> {
  const r = await fetchImpl(`${withSlash(tracker)}.well-known/quilt`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) throw new Error(`the tracker answered ${r.status} for its well-known document`);
  const doc = (await r.json()) as { pay?: unknown };
  return isRecord(doc.pay) && typeof doc.pay.payer === 'string' ? doc.pay.payer : null;
}

/** A line of the pay log, signed by the payer's key at `ts`: an event that names its problem in its body alone. */
export function payLine(secret: Uint8Array, type: 'offer' | 'paid' | 'held', body: object, ts: string): Event {
  return signEvent({ quilt: 1, type, key: addressOf(secret), ts, body: body as Record<string, unknown> }, secret);
}

/** What became of a line posted: taken, refused with the door's reason, or not answered, to be posted again. */
export type Posted = { taken: true } | { taken: false; refused: string | null };

/**
 * A line posted to the tracker's pay log. A 202 takes it and a 409 says the log holds it already, which is the same;
 * a 429, a failure of the tracker's own or no answer leaves it to be posted again; any other answer refuses it.
 */
export async function postLine(tracker: string, line: Event, fetchImpl: typeof fetch = fetch): Promise<Posted> {
  let r: Response;
  try {
    r = await fetchImpl(`${withSlash(tracker)}pay/events`, {
      method: 'POST',
      body: JSON.stringify(line),
      headers: { 'content-type': 'application/json' },
      signal: AbortSignal.timeout(TIMEOUT_MS),
    });
  } catch {
    return { taken: false, refused: null };
  }
  if (r.status === 202 || r.status === 409) return { taken: true };
  if (r.status === 429 || r.status >= 500) return { taken: false, refused: null };
  const body = (await r.json().catch(() => ({}))) as { error?: unknown };
  return { taken: false, refused: typeof body.error === 'string' ? body.error : `the tracker answered ${r.status}` };
}
