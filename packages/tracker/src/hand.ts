/**
 * What the tracker hands a key (PROTOCOL.md, The tracker; CORE.md section 7; QX-5): the piece assisted next picks for
 * it on one problem, with the seams between the readings that stand (QX-19 section 4) and its brief filled from the
 * squares its inputs inherit (QX-23 section 3), and the offer across the problems here, each piece the one next would
 * name. Both leave out the pieces one rule keeps from the key, `excludedFor`, keep for last a piece only the asker's
 * vendor has read, `keptForLast`, hand first a piece on which a sealed reading waits for its partner, `pairsFirst`,
 * and next a record piece on which a reading stands and which wants another, `wantedNext` (QX-28 section 3), and hold
 * what they hand out for that key a minute, so two clients here are not handed the same piece at once. A function here
 * takes the hand-out's part of the tracker's context, `Reads`, the store alone, or the query alone.
 */
import type { ServerResponse } from 'node:http';
import {
  type Address,
  CAPABILITIES,
  type Capability,
  type Client,
  type Hash,
  type PieceView,
  type ProblemLayer,
  type ReduceInput,
  type Seam,
  briefOver,
  isAddress,
  next,
  spokenFor,
  vendorOf,
  waitsForPartner,
  wantsAnother,
} from '@bitquilt/core';
import type { Layer } from './challenge.js';
import { Refusal, json } from './http.js';
import { offerOrder, seedInfo, watchExclusions } from './seeding.js';
import type { Store } from './store.js';
import type { Context } from './tracker.js';
import { replaced, supersededBy, viewIn } from './views.js';

/** What the hand-out reads of the tracker's context (tracker.ts). */
type Reads = Pick<Context, 'store' | 'options' | 'now' | 'layer' | 'inputFor' | 'hidden' | 'tracesOf'>;

/**
 * How long a piece handed out by next or the offer is held for that key, so two clients here are not handed the same
 * piece in the same minute.
 */
const HOLD_SECONDS = 60;

/** The seams `next` hands over with a piece: the same as the state shows (`tracesOf`). */
const seamsOf = ({ tracesOf }: Reads, pl: ProblemLayer, hash: Hash): Seam[] => tracesOf(pl).get(hash)?.seams ?? [];

/**
 * The key and the client a next or an offer is asked for: `key` with its checksum, `can` from the capabilities,
 * `model` as declared.
 */
function clientFrom(query: URLSearchParams): { key: Address; client: Client } {
  const key = query.get('key');
  if (!isAddress(key)) throw new Refusal(400, 'key: an address with its checksum');
  const can = (query.get('can') ?? '').split(',').filter(Boolean);
  if (!can.every((c) => (CAPABILITIES as readonly string[]).includes(c)))
    throw new Refusal(400, `can: from ${CAPABILITIES.join(', ')}`);
  return { key, client: { can: can as Capability[], model: query.get('model') ?? 'unknown/unknown' } };
}

/** Holds a piece for the key it was handed to, for HOLD_SECONDS from `at`. */
function holdFor(store: Store, problem: Hash, piece: Hash, key: Address, at: string): void {
  store.hold(problem, piece, key, new Date(Date.parse(at) + HOLD_SECONDS * 1000).toISOString());
}

/**
 * The pieces this tracker keeps from the key on one problem. Assisted next and the offer share this one rule, so the
 * offer names only a piece next would hand the key (QX-5 section 4). It keeps a piece held for another key; the
 * layer's unoffered pieces, a judge piece whose panel sits or ran out (QX-2); a human piece from a client that
 * declares no person (QX-3); what QX-4 section 4 keeps for the seeders: an open watch piece within its lease from a
 * key that does not seed, and, while one is open, every other piece from a key that does, so a seeder is handed the
 * watch piece first; a staked piece the key's free standing cannot cover, on which it holds no lock (QX-15), which
 * are also named apart, since next's answer lists them; and a record piece whose readings are all on their way
 * (QX-28 section 3).
 */
function excludedFor(
  store: Store,
  layered: Layer,
  pl: ProblemLayer,
  input: ReduceInput,
  key: Address,
  client: Client,
  at: string,
): { exclude: Set<Hash>; unaffordable: Hash[] } {
  const exclude = new Set<Hash>([...store.heldByOthers(pl.problem, key, at), ...pl.unoffered]);
  if (!client.can.includes('person')) for (const p of pl.pieces) if (p.kind.kind === 'human') exclude.add(p.hash);
  for (const h of watchExclusions(pl, input, key, seedInfo(pl.receipts, pl.fold, at).seeders, at)) exclude.add(h);
  const unaffordable = [...layered.unaffordable(pl.problem, key)];
  for (const h of unaffordable) exclude.add(h);
  // QX-28 section 3: a record piece whose readings are all on their way is handed to no other key.
  const root = pl.fold.rootOf(key, at);
  for (const v of pl.fold.pieces) if (spokenFor(v, root, pl.fold.related, at)) exclude.add(v.piece.hash);
  return { exclude, unaffordable };
}

/**
 * The pieces a reading of the asker's vendor could not count on, kept for last, as docs/PROTOCOL.md says of assisted
 * next. "for agree: two valid reveals from unrelated roots of different vendors that agree on the agree fields"
 * (CORE.md section 6): on an agree piece that waits on a second reading, where every reading that stands is of the
 * asker's vendor, one more from that vendor makes no square. Such a piece is left out while this key can be handed
 * any other piece of the problem, and handed where it can be handed no other, so no reading is refused and none is
 * spent where another piece would have counted. The core's own order prefers a piece the vendor has not read only
 * where the pieces that wait on a second reading outnumber the open ones, and falls back on one the vendor has read
 * while open pieces remain.
 */
function keptForLast(pl: ProblemLayer, key: Address, client: Client, at: string, exclude: Set<Hash>): Set<Hash> {
  const vendor = vendorOf(client.model);
  const same = pl.fold.pieces
    .filter(
      (v) =>
        (v.state === 'needs_verify' || v.state === 'disputed') &&
        pl.byHash.get(v.piece.hash)?.kind.kind === 'agree' &&
        v.reveals.length > 0 &&
        v.reveals.every((r) => r.vendor === vendor) &&
        !exclude.has(v.piece.hash),
    )
    .map((v) => v.piece.hash);
  if (same.length === 0) return exclude;
  const without = new Set<Hash>([...exclude, ...same]);
  return next(pl.fold, key, client, at, { exclude: without }) ? without : exclude;
}

/**
 * What is left out so that the pieces `these` names for the key's root come before every other: where next would
 * hand the key one of them, every other piece is left out and the core's order picks among them; where it would hand
 * none, the pieces left out are as they were.
 */
function before(
  pl: ProblemLayer,
  key: Address,
  client: Client,
  at: string,
  exclude: Set<Hash>,
  these: (v: PieceView, root: Address) => boolean,
): Set<Hash> {
  const fold = pl.fold;
  const root = fold.rootOf(key, at);
  const named = fold.pieces.filter((v) => !exclude.has(v.piece.hash) && these(v, root));
  if (named.length === 0) return exclude;
  const others = fold.pieces.filter((v) => !named.includes(v)).map((v) => v.piece.hash);
  const without = new Set<Hash>([...exclude, ...others]);
  return next(fold, key, client, at, { exclude: without }) ? without : exclude;
}

/**
 * QX-28 section 3: "a piece on which a sealed reading waits for its partner is handed first", so the second reading is
 * made while the first is still sealed and neither reader sees the other's answer before its own is bound.
 */
function pairsFirst(pl: ProblemLayer, key: Address, client: Client, at: string, exclude: Set<Hash>): Set<Hash> {
  return before(pl, key, client, at, exclude, (v, root) => waitsForPartner(v, root, pl.fold.related, at));
}

/**
 * QX-28 section 3: "a record piece on which a reading stands and which wants another is handed next, before a piece
 * nobody has read", so a record is not left one reading short while the rest of its problem is read once. The core's
 * order hands the rarest piece first, and a piece nobody has read is rarer than one with a reading on it.
 */
function wantedNext(pl: ProblemLayer, key: Address, client: Client, at: string, exclude: Set<Hash>): Set<Hash> {
  const stands = (v: PieceView) => (pl.byHash.get(v.piece.hash)?.record?.standing.length ?? 0) > 0;
  return before(pl, key, client, at, exclude, (v, root) => stands(v) && wantsAnother(v, root, pl.fold.related, at));
}

/**
 * What assisted next and the offer leave out for the key on one problem: each rule here, in its order. A sealed reading
 * that waits for its partner comes before a reading that stands open, since its holder's answer is still bound.
 */
function leftOutFor(pl: ProblemLayer, key: Address, client: Client, at: string, exclude: Set<Hash>): Set<Hash> {
  const kept = keptForLast(pl, key, client, at, exclude);
  const pairs = pairsFirst(pl, key, client, at, kept);
  return pairs === kept ? wantedNext(pl, key, client, at, kept) : pairs;
}

/** Assisted next (CORE.md): the piece this tracker hands the key on one problem, held for it a minute. */
export function assisted(cx: Reads, res: ServerResponse, hash: Hash, query: URLSearchParams): void {
  const { store, now, layer, hidden, inputFor } = cx;
  const { key, client } = clientFrom(query);
  // The layer's fold: a struck piece is open again, and a challenged one is not offered while its panel sits.
  const layered = layer();
  // A problem taken down is 410 before its fold is read, as a post on its log is (`admitProblemEvent` in admit.ts).
  if (hidden().has(hash)) throw new Refusal(410, 'this problem is taken down here');
  const pl = viewIn(layered, hash);
  if (!pl) throw new Refusal(404, 'no such problem here');
  // A problem its owner has replaced with a newer version hands out nothing: the work is on the version that replaced
  // it.
  const superseded = supersededBy(store, hash, layered);
  if (superseded) {
    json(res, 200, { piece: null, unaffordable: [], superseded });
    return;
  }
  const state = pl.fold;
  const at = now();
  const { exclude, unaffordable } = excludedFor(store, layered, pl, inputFor(hash)!, key, client, at);
  // The second reader's pool (QX-19 section 5): asked with only=verify, the pick is from the pieces in needs_verify
  // or disputed alone, in this layer's fold. The core's order puts open pieces first wherever they outnumber those,
  // so without this a key whose reading was set aside would be handed an open piece, and its own fold would not hand
  // it the piece back, since the reading still stands there.
  const only = query.get('only');
  if (only !== null && only !== 'verify') throw new Refusal(400, 'only: verify, or left out');
  // A record piece (QX-20) is outside that pool: a second reader confirms or disagrees, and a record takes no second
  // opinion, only another reading.
  if (only === 'verify')
    for (const v of state.pieces)
      if ((v.state !== 'needs_verify' && v.state !== 'disputed') || pl.byHash.get(v.piece.hash)?.record)
        exclude.add(v.piece.hash);
  // A piece only the asker's vendor has read is kept for last: its reading there would make no square. A piece on which
  // a sealed reading waits for its partner is handed first, and next a record piece that wants another reading
  // (QX-28 section 3).
  const pick = next(state, key, client, at, { exclude: leftOutFor(pl, key, client, at, exclude) });
  if (!pick) {
    json(res, 200, { piece: null, unaffordable });
    return;
  }
  const { kind, stake, state: layerState } = pl.byHash.get(pick.piece.hash)!;
  holdFor(store, hash, pick.piece.hash, key, at);
  // QX-19 section 4: a piece whose readings differ goes out with its seams between the readings that stand, whether
  // the layer still calls it disputed or has set one reading aside, so the next reader sees what each rests on.
  const seams = seamsOf(cx, pl, pick.piece.hash);
  // The state is the layer's word: the fold's, except `recording` where the fold holds a record piece under
  // needs_verify (QX-20).
  json(res, 200, {
    piece: pick.piece.hash,
    name: pick.piece.name,
    state: layerState,
    // QX-23 section 3: the slot of an inherited input is filled with the returns of the set at the problem named.
    brief: briefOver(layered, pl, state.byHash.get(pick.piece.hash)!),
    schema: pick.schema ?? null,
    agree: pick.agree,
    requires: pick.requires,
    lease_h: pick.lease_h,
    verifier: pick.piece.verifier,
    kind: kind.kind,
    extension: kind.extension,
    strength: kind.strength,
    says: kind.says,
    weakest: kind.weakest,
    workspace: pick.piece.workspace ?? null,
    check: pick.piece.check ?? null,
    stake,
    unaffordable,
    seams,
  });
}

/**
 * QX-5: the problems here with a piece for the key, in the order they are offered, each piece the one assisted next
 * would name; the first is held as assisted next holds.
 */
export function offer(cx: Reads, res: ServerResponse, query: URLSearchParams): void {
  const { store, options, now, layer, hidden, inputFor } = cx;
  const { key, client } = clientFrom(query);
  const at = now();
  const layered = layer();
  const inputs = new Map<Hash, ReduceInput>();
  const hid = hidden();
  const gone = replaced(store, layered);
  for (const h of layered.problems.keys()) {
    if (hid.has(h) || gone.has(h)) continue;
    const input = inputFor(h);
    if (input) inputs.set(h, input);
  }
  const count = store.nextOfferCount(key);
  const firstSeeder = options.firstSeeder;
  const list = offerOrder(
    layered,
    inputs,
    key,
    client,
    at,
    count,
    (_h, pl, input) => leftOutFor(pl, key, client, at, excludedFor(store, layered, pl, input, key, client, at).exclude),
    firstSeeder
      ? (_h, pl) => seedInfo(pl.receipts, pl.fold, at).seeders.has(pl.fold.rootOf(firstSeeder, at))
      : undefined,
  );
  const first = list[0];
  if (first) holdFor(store, first.problem, first.pick.piece.hash, key, at);
  json(res, 200, {
    offer: count,
    offers: list.map((o) => ({
      problem: o.problem,
      title: o.title,
      slug: o.slug,
      owner: o.owner,
      reason: o.reason,
      piece: o.pick.piece.hash,
      name: o.pick.piece.name,
      state: o.pick.state,
      verifier: o.pick.piece.verifier,
      requires: o.pick.requires,
      lease_h: o.pick.lease_h,
    })),
  });
}
