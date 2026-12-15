/**
 * Sealed readings (docs/ext/QX-28.md): a reading committed now and revealed later, once the readings its piece wants
 * are committed, so that no reader sees another's answer before its own is bound. Read over a fold, pure: how many
 * readings a piece's kind wants, whether a sealed reading on a piece waits for a partner a root could be, whether a
 * record piece wants another reading a root could give, when a sealed reading is due to be revealed, and which readings
 * were made blind. None of it moves a piece's state, and no rule of reading 2 reads it.
 */
import type { Hash } from './hash.js';
import type { Address } from './keys.js';
import { kindOf } from './kinds.js';
import type { PieceView } from './reduce.js';

/** The registry number of sealed readings (docs/EXTENSIONS.md). */
export const SEALED = 'QX-28';

/**
 * How long before the end of a claim, or of a commit where no claim is known, a sealed reading is revealed whatever
 * else waits: five minutes, in milliseconds.
 */
export const SEAL_MARGIN_MS = 5 * 60 * 1000;

/**
 * QX-28 section 1: the readings a piece's kind wants before they are compared, two on an `agree` piece and n on a
 * `record:n` piece (QX-20); null on a kind that takes no sealed reading.
 */
export function readingsWanted(verifier: string): number | null {
  if (verifier === 'agree') return 2;
  const k = kindOf(verifier);
  return k?.kind === 'record' ? k.wanted : null;
}

/** The roots reading a piece at `at`: each with a reveal on it, or a commit on it neither revealed nor abandoned. */
export function readersOf(v: PieceView, at: string): Set<Address> {
  const roots = new Set<Address>(v.reveals.map((r) => r.root));
  for (const c of v.commits) if (!c.revealed && c.abandonAt > at) roots.add(c.root);
  return roots;
}

/**
 * QX-28 section 3: the roots on their way to a reading of a piece at `at`: each reading it, and each with a live claim
 * on it that it has not declined, since a claim is a reading under way and a decline hands the piece back unanswered.
 */
export function onTheWay(v: PieceView, at: string): Set<Address> {
  const roots = readersOf(v, at);
  for (const c of v.claims) if (c.until > at && !v.declined.has(c.root)) roots.add(c.root);
  return roots;
}

/**
 * QX-28 section 3: "a sealed reading waits for its partner" on the piece, for a root that could be that partner: a
 * commit on it is neither revealed nor abandoned, fewer roots are on their way to a reading of it than its kind wants,
 * and none of them is the root or related to it.
 */
export function waitsForPartner(
  v: PieceView,
  root: Address,
  related: (a: Address, b: Address, at: string) => boolean,
  at: string,
): boolean {
  const wanted = readingsWanted(v.piece.verifier);
  if (wanted === null) return false;
  const coming = onTheWay(v, at);
  if (coming.size >= wanted || [...coming].some((r) => related(r, root, at))) return false;
  return v.commits.some((c) => !c.revealed && c.abandonAt > at);
}

/**
 * QX-28 section 3: a record piece "wants another reading", for a root that could give it: fewer roots are on their way
 * to a reading of it than it wants, and none of them is the root or related to it. Whether a reading stands on the
 * piece is the layer's word (QX-20 section 2), and the tracker asks both before it hands such a piece next.
 */
export function wantsAnother(
  v: PieceView,
  root: Address,
  related: (a: Address, b: Address, at: string) => boolean,
  at: string,
): boolean {
  const k = kindOf(v.piece.verifier);
  if (k?.kind !== 'record' || k.wanted === null) return false;
  const coming = onTheWay(v, at);
  return coming.size < k.wanted && ![...coming].some((r) => related(r, root, at));
}

/**
 * QX-28 section 3: "a record piece whose readings are all on their way is handed to no other key", since the door
 * refuses a reading past the n it wants (QX-20 section 2): the roots on their way to a reading of it, none the root or
 * related to it, are as many as it wants.
 */
export function spokenFor(
  v: PieceView,
  root: Address,
  related: (a: Address, b: Address, at: string) => boolean,
  at: string,
): boolean {
  const k = kindOf(v.piece.verifier);
  if (k?.kind !== 'record' || k.wanted === null) return false;
  return [...onTheWay(v, at)].filter((r) => !related(r, root, at)).length >= k.wanted;
}

/**
 * Where a sealed reading stands at `at`. Due: `partners`, the roots reading the piece, the holder's among them, are as
 * many as its kind wants; `seen`, another root revealed a reading on it before the holder's commit was received, so
 * the seal hides nothing; `lapses`, the holder's claim on it ends within the margin, after which the core's next hands
 * the piece back to a root with an unrevealed commit and no live claim (CORE.md section 7); `abandons`, the commit's
 * abandonment is within the margin where no claim is known. Not due: `opened`, the commit is revealed already;
 * `abandoned`, a reveal now would be dropped (CORE.md section 6); `waits`, none of these, or the commit is not yet
 * received, since a client posts a reveal only once its commit has a receipt (CORE.md section 6).
 */
export type SealStanding = 'partners' | 'seen' | 'lapses' | 'abandons' | 'opened' | 'abandoned' | 'waits';

/** The standings in which the holder reveals now. */
export const SEAL_DUE: ReadonlySet<SealStanding> = new Set(['partners', 'seen', 'lapses', 'abandons']);

/**
 * QX-28 section 2: where the sealed reading under the commit named stands at `at`, its holder the key named; the
 * claims are the key's own on the piece, the latest of them read.
 */
export function sealStanding(v: PieceView, commit: Hash, key: Address, at: string): SealStanding {
  const c = v.commits.find((x) => x.id === commit);
  if (!c) return 'waits';
  if (c.revealed) return 'opened';
  if (c.abandonAt <= at) return 'abandoned';
  const wanted = readingsWanted(v.piece.verifier);
  if (wanted !== null && readersOf(v, at).size >= wanted) return 'partners';
  if (v.reveals.some((r) => r.root !== c.root && r.at < c.at)) return 'seen';
  const soon = (end: string) => Date.parse(end) - SEAL_MARGIN_MS <= Date.parse(at);
  const claims = v.claims.filter((x) => x.key === key).map((x) => x.until);
  if (claims.length) return soon(claims.reduce((a, b) => (a > b ? a : b))) ? 'lapses' : 'waits';
  return soon(c.abandonAt) ? 'abandons' : 'waits';
}

/**
 * QX-28 section 4: the readings on a piece made blind, each named by its reveal's id: the commit it opened was received
 * before any reveal on the piece from another root. Read over the record with nothing struck, since a reading struck
 * later was public all the same.
 */
export function blindReadings(v: PieceView): Set<Hash> {
  const committed = new Map(v.commits.map((c) => [c.id, c.at] as const));
  const blind = new Set<Hash>();
  for (const r of v.reveals) {
    const at = committed.get(r.commit);
    if (at !== undefined && v.reveals.every((o) => o.root === r.root || o.at > at)) blind.add(r.id);
  }
  return blind;
}
