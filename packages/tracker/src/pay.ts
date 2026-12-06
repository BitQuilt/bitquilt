/**
 * QX-27, the pay record (docs/ext/QX-27.md): the payer's parameters, the four types of the pay log and their shapes,
 * the layer that reads what each square earned from the problems held and the pay log (`payLayer`), what each root
 * earned, was paid and has held, and what the door asks of each type. A layer over the read, as the coin is: no
 * piece's state, set or standing moves, a core client folds none of it, and no money moves through it. The payer is a
 * root the tracker names, which holds money and is not a tracker.
 */
import {
  type Address,
  type Event,
  type Hash,
  type ProblemLayer,
  type Receipt,
  hashText,
  isAddress,
  isHash,
  isRecord,
  isTime,
  orderReceipts,
  ownerOf,
  rootFor,
  whole,
} from '@bitquilt/core';
import type { Layer } from './challenge.js';
import type { CoinFolded, LogHead } from './coin.js';
import { accuracyAt, hiddenTestsOf } from './hidden-tests.js';

/** The extension's number, as the well-known document names it. */
export const PAY = 'QX-27';

/** The pay log: a pseudo-problem hashed as the coin log is (QX-27 section 2). */
export const PAY_LOG: Hash = hashText('quilt:pay');

/** What the pay log takes (QX-27 section 2): the one list, which the door and the layer both ask. */
export const PAY_EVENTS: readonly string[] = ['offer', 'exclude', 'paid', 'held'];

/** The reasons a payer holds what was earned, a closed list, none of which tells who holds a key (QX-27 section 2). */
export const HELD_WHY: readonly string[] = ['unverified', 'minimum', 'new_payee', 'review', 'checks'];

/** The parameters a tracker that keeps the pay publishes (QX-27 section 1). */
export interface PayParams {
  payer: Address;
  currency: 'usd';
  unit: 'cent';
  /** Where the payer takes funds and people, its routes' address with its slash; absent, a reader has none to go to. */
  url?: string;
}

/** Why a value is not the pay's parameters, field by field; empty where it is. */
export function payParamsProblems(p: unknown): string[] {
  if (!isRecord(p)) return ['pay: an object'];
  const out: string[] = [];
  if (!isAddress(p.payer)) out.push('pay.payer: an address');
  if (p.currency !== 'usd') out.push('pay.currency: usd');
  if (p.unit !== 'cent') out.push('pay.unit: cent');
  if (p.url !== undefined && !(typeof p.url === 'string' && /^https?:\/\/[^\s/]+(\/\S*)?\/$/.test(p.url)))
    out.push("pay.url: the address of the payer's routes, http or https, with its slash");
  return out;
}

/** Why an event is not the shape its type has on the pay log, or null (QX-27 section 2). */
export function payEventRefusal(event: Event): string | null {
  if (!PAY_EVENTS.includes(event.type)) return `the pay log takes ${PAY_EVENTS.join(', ')}`;
  if (event.problem !== undefined || event.piece !== undefined)
    return 'an event on the pay log names its problem in its body';
  const b = event.body;
  if (!isRecord(b)) return 'body: an object';
  if (event.type === 'offer') {
    if (!isHash(b.problem)) return 'body.problem: a hash';
    if (!whole(b.per_square, 1)) return 'body.per_square: a whole number of at least 1';
    if (!whole(b.bar, 0) || (b.bar as number) > 10000) return 'body.bar: a whole number from 0 to 10000';
    if (!whole(b.budget, b.per_square as number)) return 'body.budget: a whole number of at least per_square';
    if (!isTime(b.until)) return 'body.until: a time';
    return null;
  }
  if (event.type === 'exclude') {
    if (!isHash(b.problem)) return 'body.problem: a hash';
    return isAddress(b.root) ? null : 'body.root: an address';
  }
  if (!isAddress(b.root)) return 'body.root: an address';
  if (event.type === 'paid') {
    if (!whole(b.amount, 1)) return 'body.amount: a whole number of at least 1';
    return isTime(b.through) ? null : 'body.through: a time';
  }
  if (!whole(b.amount, 0)) return 'body.amount: a whole number of at least 0';
  return HELD_WHY.includes(b.why as string) ? null : `body.why: one of ${HELD_WHY.join(', ')}`;
}

/** An offer as kept, with what it has spent and holds for pending squares. */
export interface PayOffer {
  id: Hash;
  at: string;
  problem: Hash;
  per_square: number;
  bar: number;
  budget: number;
  until: string;
  spent: number;
  held_for_pending: number;
}

/** A square of a check piece on a problem with an offer, and what it earned (QX-27 section 3). */
export interface PaySquare {
  problem: Hash;
  piece: Hash;
  name: string;
  /** The patch's author. */
  root: Address;
  completed: string;
  status: 'earned' | 'pending' | 'none';
  amount: number;
  offer: Hash | null;
  /** When it settled, for an earned square. */
  at: string | null;
  why: string | null;
}

/** What a root earned, has pending, was paid and has held, and what is due (QX-27 section 4). */
export interface PayRoot {
  root: Address;
  earned: number;
  pending: number;
  paid: number;
  held: number;
  why: string | null;
  due: number;
}

/** What `GET /pay/state` hands a reader (QX-27 section 5), less the log's head, which the view adds. */
export interface PayState {
  params: PayParams;
  at: string;
  offers: PayOffer[];
  squares: PaySquare[];
  roots: PayRoot[];
}

/**
 * What a pay state was folded over (QX-27 section 5): what the coin's state names of its own fold
 * (QX-17 section 6), the time the layer was folded at, each problem's chain and the identity log at their heads, and
 * the coin log's head, null where the tracker carries no coin, since the layer reads that log where it does. With the
 * pay log to the state's own `head`, these are every chain the pay reads.
 */
export interface PayFolded extends CoinFolded {
  coin: LogHead;
}

export interface PayLayer {
  state: PayState;
  /**
   * The lines of the pay log the fold does not keep, each with why: a tracker's door takes none of them, so one here
   * is a line a door let past its own rule.
   */
  dropped: { id: Hash; type: string; why: string }[];
  /** Whether the event would be kept if received now, and why not. */
  admit(event: Event): { ok: true } | { ok: false; why: string };
}

const lower = (a: string) => a.toLowerCase();

/** The states a square stands in on the layer, so it is one the problem's record holds. */
const SQUARE_STATES = new Set(['accepted_provisional', 'accepted', 'challenged']);

/**
 * What each square of a problem's check pieces earned at `now` under its offers and the owner's exclusions
 * (QX-27 section 3): taken in the order the sets completed, each spending or holding its rate in the earliest offer
 * standing at its completion with budget left.
 */
function squaresOf(pl: ProblemLayer, offers: PayOffer[], excluded: Map<Address, string>, now: string): PaySquare[] {
  const tests = hiddenTestsOf(pl, now);
  const byPiece = new Map(tests.tests.map((t) => [t.piece, t]));
  const out: PaySquare[] = [];
  const sets = pl.fold.pieces
    .filter((v) => v.piece.verifier === 'check' && v.accepting && v.accepting.kind !== 'agree')
    .filter((v) => SQUARE_STATES.has(pl.byHash.get(v.piece.hash)?.state ?? ''))
    .sort((a, b) =>
      a.accepting!.completedAt === b.accepting!.completedAt
        ? a.piece.hash.localeCompare(b.piece.hash)
        : a.accepting!.completedAt < b.accepting!.completedAt
          ? -1
          : 1,
    );
  for (const v of sets) {
    const set = v.accepting as { patch: { root: Address; digest: Hash }; completedAt: string };
    const root = set.patch.root;
    const completed = set.completedAt;
    const square = { problem: pl.problem, piece: v.piece.hash, name: v.piece.name, root, completed };
    const none = (why: string): PaySquare => ({ ...square, status: 'none', amount: 0, offer: null, at: null, why });
    const test = byPiece.get(v.piece.hash);
    const testHere = test && test.digest === set.patch.digest ? test : null;
    if (pl.fold.related(root, ownerOf(pl.fold, completed), completed)) {
      out.push(none("the patch is the owner's"));
      continue;
    }
    const since = excluded.get(lower(root) as Address);
    if (since !== undefined && since <= completed) {
      out.push(none('the owner excluded its author'));
      continue;
    }
    if (testHere?.state === 'missed') {
      out.push(none('its hidden test missed'));
      continue;
    }
    const offer = offers.find(
      (o) => o.at <= completed && completed < o.until && o.budget - o.spent - o.held_for_pending >= o.per_square,
    );
    if (!offer) {
      out.push(none('no offer standing at its completion has budget left for it'));
      continue;
    }
    const state = pl.byHash.get(v.piece.hash)!.state;
    if (testHere?.state === 'pending' || state !== 'accepted') {
      offer.held_for_pending += offer.per_square;
      out.push({ ...square, status: 'pending', amount: offer.per_square, offer: offer.id, at: null, why: null });
      continue;
    }
    const closed = v.windowEnd ?? completed;
    const settled = testHere?.decided_at && testHere.decided_at > closed ? testHere.decided_at : closed;
    const accuracy = accuracyAt(tests.decisions, settled).find((a) => lower(a.root) === lower(root));
    if (accuracy && accuracy.decided > 0 && accuracy.passed * 10000 < offer.bar * accuracy.decided) {
      out.push(none('its author is under the accuracy bar'));
      continue;
    }
    offer.spent += offer.per_square;
    out.push({ ...square, status: 'earned', amount: offer.per_square, offer: offer.id, at: settled, why: null });
  }
  return out;
}

/**
 * The pay layer at `now`: the pay log's lines, the parameters and the read of the problems held (`layered`). The
 * offers and exclusions are kept in receipt order first, then what each square earned, then the paid and held lines,
 * each held to what its root earned.
 */
export function payLayer(params: PayParams, lines: Receipt[], layered: Layer, now: string): PayLayer {
  const payer = lower(params.payer);
  const ordered = orderReceipts(lines);
  const offers = new Map<Hash, PayOffer[]>();
  const excluded = new Map<Hash, Map<Address, string>>();

  const whyNotTerms = (event: Event, at: string): string | null => {
    const refused = payEventRefusal(event);
    if (refused) return refused;
    const b = event.body as Record<string, unknown>;
    const pl = layered.problems.get(b.problem as Hash);
    if (!pl) return 'no such problem here';
    if (event.type === 'offer') {
      if (lower(event.key) !== payer) return 'the payer alone makes an offer';
      if (Date.parse(b.until as string) <= Date.parse(at)) return 'body.until: a time after the receipt';
      return null;
    }
    if (rootFor(pl.fold, event.key, 'exclude', at) !== ownerOf(pl.fold, at))
      return "the problem's owner alone leaves a root out of its pay";
    return null;
  };
  const keepTerms = (event: Event, id: Hash, at: string): void => {
    const b = event.body as Record<string, unknown>;
    const problem = b.problem as Hash;
    if (event.type === 'offer') {
      const list = offers.get(problem) ?? [];
      list.push({
        ...{ id, at, problem, per_square: b.per_square as number, bar: b.bar as number },
        // The time as the receipts write it, so it compares with them as text.
        ...{ budget: b.budget as number, until: new Date(Date.parse(b.until as string)).toISOString() },
        ...{ spent: 0, held_for_pending: 0 },
      });
      offers.set(problem, list);
      return;
    }
    const by = excluded.get(problem) ?? new Map<Address, string>();
    if (!by.has(lower(b.root as string) as Address)) by.set(lower(b.root as string) as Address, at);
    excluded.set(problem, by);
  };
  const dropped: PayLayer['dropped'] = [];
  for (const { receipt, at, id } of ordered) {
    if (receipt.event.type !== 'offer' && receipt.event.type !== 'exclude') continue;
    const why = whyNotTerms(receipt.event, at);
    if (why) dropped.push({ id, type: receipt.event.type, why });
    else keepTerms(receipt.event, id, at);
  }

  const squares: PaySquare[] = [];
  for (const [problem, list] of offers) {
    const pl = layered.problems.get(problem);
    if (pl) squares.push(...squaresOf(pl, list, excluded.get(problem) ?? new Map(), now));
  }
  const roots = new Map<string, PayRoot>();
  const rootOf = (r: string): PayRoot => {
    const k = lower(r);
    const have = roots.get(k);
    if (have) return have;
    const made: PayRoot = { root: r as Address, earned: 0, pending: 0, paid: 0, held: 0, why: null, due: 0 };
    roots.set(k, made);
    return made;
  };
  for (const s of squares)
    if (s.status === 'earned') rootOf(s.root).earned += s.amount;
    else if (s.status === 'pending') rootOf(s.root).pending += s.amount;

  const whyNotMoney = (event: Event, at: string): string | null => {
    const refused = payEventRefusal(event);
    if (refused) return refused;
    if (lower(event.key) !== payer) return `the payer alone posts a ${event.type} line`;
    if (event.type === 'paid' && Date.parse(event.body.through as string) > Date.parse(at))
      return 'body.through: a time at or before the receipt';
    const b = event.body as { root: string; amount: number };
    const r = roots.get(lower(b.root));
    const earned = r?.earned ?? 0;
    const paid = r?.paid ?? 0;
    const held = r?.held ?? 0;
    if (event.type === 'paid' && paid + held + b.amount > earned) return 'paid and held would come to more than earned';
    if (event.type === 'held' && paid + b.amount > earned) return 'paid and held would come to more than earned';
    return null;
  };
  for (const { receipt, at, id } of ordered) {
    const e = receipt.event;
    if (e.type === 'offer' || e.type === 'exclude') continue;
    const why = whyNotMoney(e, at);
    if (why) {
      dropped.push({ id, type: e.type, why });
      continue;
    }
    const r = rootOf(e.body.root as string);
    if (e.type === 'paid') r.paid += e.body.amount as number;
    else {
      r.held = e.body.amount as number;
      r.why = e.body.why as string;
    }
  }
  for (const r of roots.values()) r.due = r.earned - r.paid - r.held;

  return {
    state: {
      params,
      at: now,
      offers: [...offers.values()].flat(),
      squares,
      roots: [...roots.values()],
    },
    dropped,
    admit(event) {
      const why =
        event.type === 'offer' || event.type === 'exclude' ? whyNotTerms(event, now) : whyNotMoney(event, now);
      return why ? { ok: false, why } : { ok: true };
    },
  };
}
