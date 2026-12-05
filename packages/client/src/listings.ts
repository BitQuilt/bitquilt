/**
 * What a tracker lists, as this client reads it: a piece in the tracker's layer, a challenge, a judge panel, a proposed
 * piece, the gold summed, a takedown, a scrape, the pay; and what `open` gathers of a problem for the render module.
 * Types, with the two fixed lists that go with them, the sides of a challenge and the states that count as accepted so
 * far: the reading is in quilt.ts and the saying in render.ts, and neither imports the other for one of these.
 */
import type { Hash, PieceDef, PieceState, State } from '@bitquilt/core';

/**
 * The two sides of a challenge (QX-1): the key that challenged, and the author of the return it challenges. A verdict
 * is for one of them.
 */
export const SIDES = ['challenger', 'author'] as const;
export type Side = (typeof SIDES)[number];

/**
 * A verifier kind in words, as `kindWords` in render.ts says it and as a tracker's layer carries it on each piece: the
 * kind, its registry number (null for the core's), how strongly a square of it is earned, what earns it, and whether
 * it is the weakest kind.
 */
export interface KindWords {
  kind: string;
  extension: string | null;
  strength: string;
  says: string;
  weakest: boolean;
}

/**
 * A piece's state as the layer shows it: the core's, or one the layer adds: challenged (QX-1), judging (QX-2),
 * recording and recorded (QX-20), inherited (QX-23).
 */
export type LayerState = PieceState | 'challenged' | 'judging' | 'recording' | 'recorded' | 'inherited';

/** The states in which a returned piece counts as accepted so far. */
export const ACCEPTED_STATES: readonly string[] = ['accepted_provisional', 'accepted'];

/**
 * QX-20 section 3: a record piece's grade as the tracker gives it: the readings wanted and standing, how many rest on
 * kept reads, from how many roots and vendors, and the keys whose readings stand.
 */
export interface RecordGrade {
  wanted: number;
  standing: number;
  grounded: number;
  roots: number;
  vendors: number;
  keys: string[];
}

/**
 * One reading of a piece as a tracker's layer says it (READING.md section 3): the reveal's id, the version it names,
 * who gave it, how it counts, why where it counts for nothing, and the decision that struck it where one did.
 */
export interface LayerReading {
  id: Hash;
  problem: Hash | null;
  key: string;
  root: string;
  vendor: string;
  at: string;
  counts: 'counted' | 'kept' | 'aside' | 'struck';
  why: string | null;
  by: Hash | null;
}

/**
 * QX-24 section 3: one reading under an answer, as a tracker lists it: the record's entry for it, as
 * READING.md section 3 has it, the model it declares, the name its root chose, and what it said, null on a check or
 * score piece.
 */
export interface AnswerReading {
  id: Hash;
  key: string;
  root: string;
  signer: string | null;
  vendor: string;
  model: string;
  at: string;
  counts: LayerReading['counts'];
  why: string | null;
  digest: Hash;
  return: Record<string, unknown> | null;
}

/**
 * QX-24 section 3: a piece's answers as a tracker lists them, with no key left out: each answer's agree fields, the
 * roots and vendors behind it, and every reading that says it, in the order the first reading of each was received.
 */
export interface AnswerListing {
  piece: Hash;
  name: string;
  verifier: string;
  state: LayerState;
  readings: number;
  left_out: number;
  answers: { says: Record<string, unknown> | null; roots: number; vendors: number; readings: AnswerReading[] }[];
}

/**
 * A piece as the tracker that answered holds it in its layer (QX-1, QX-2, QX-3, QX-10): its one state, as
 * READING.md section 9 says, and the kind's words as the tracker fills them, with the kind and its strength null
 * where the tracker does not implement the kind.
 */
export interface LayerPiece extends Omit<KindWords, 'kind' | 'strength'> {
  hash: Hash;
  name: string;
  verifier: string;
  state: LayerState;
  kind: string | null;
  strength: string | null;
  attested: boolean;
  panel: string | null;
  challenge: Hash | null;
  /**
   * The version of the line the piece's last challenge was posted to (QX-1 section 2), where its verdicts go. Absent
   * from a tracker older than 11 November 2026.
   */
  challenge_at?: Hash | null;
  /** The stake of standing the problem asks of a claim on this piece (QX-15); 0 or absent where none. */
  stake?: number;
  /**
   * The piece's gold (QX-16): null or absent while no commitment has been revealed on it, else match, miss or
   * overruled.
   */
  gold?: string | null;
  /** A square whose accepting set agreed with the owner's gold. */
  verified?: boolean;
  /**
   * QX-26: the piece's hidden test, null or absent where none is revealed on it, else pending, passed or missed.
   * Absent from a tracker older than 4 December 2026.
   */
  hidden_test?: string | null;
  /**
   * QX-16: whether an accepting set stands on the piece with its window open at the tracker's now, where a reveal of
   * the gold is taken, a challenge open on it or not. Absent from a tracker older than 7 November 2026.
   */
  window_open?: boolean;
  /** QX-19: how many traces the tracker keeps on the piece. */
  traces?: number;
  /**
   * QX-19: whether both reveals of the accepting set rest on kept reads, one, or neither; null where no two reveals
   * accept it.
   */
  traced?: 'both' | 'one' | 'none' | null;
  /** QX-19: where the two readings of a disputed piece differ, and why. */
  seams?: Seam[];
  /** QX-19 section 4: the keys whose reading of this piece the layer set aside. */
  aside?: string[];
  /**
   * READING.md section 3: every reading of the piece in receipt order, each named by its reveal's id, with how it
   * counts, why where it counts for nothing, and the decision that struck it where one did. Absent from a tracker
   * older than 11 November 2026.
   */
  readings?: LayerReading[];
  /** QX-20: on a record piece, its grade; null or absent on every other kind. */
  record?: RecordGrade | null;
  /**
   * QX-23 section 2: where the state is `inherited`, the problem where the square stands and the piece's state there;
   * null elsewhere, and absent from a tracker that does not carry the extension.
   */
  inherited?: { problem: Hash; state: LayerState } | null;
}

/**
 * QX-19: one side of a seam: the key, what it returned for the field, and the read, span and passage it rests on, where
 * it rests on anything.
 */
export interface SeamSide {
  key: string;
  name?: string;
  value: unknown;
  read: { url: string; hash: Hash; at: string; media?: string } | null;
  span: [number, number] | null;
  passage: string | null;
  /**
   * QX-19 section 4: the layer folds the piece without this reading, since it rests on nothing where the other rests
   * on the record.
   */
  aside?: boolean;
}

/**
 * QX-19: a field on which the two readings of a disputed piece differ, and why, read from what each rests on: different
 * reads, the same read at different places, the same words read two ways, or nothing kept on a side.
 */
export interface Seam {
  field: string;
  why: 'source' | 'span' | 'reading' | 'unknown';
  sides: [SeamSide, SeamSide];
}

/** A problem's gold summed by the tracker (QX-16): how many blind commitments, and how each stands. */
export interface GoldCount {
  committed: number;
  pending: number;
  verified: number;
  missed: number;
  overruled: number;
  lapsed: number;
}

/** A challenge as a tracker lists it at /p/<hash>/challenges (QX-1): the seats drawn, each verdict, the outcome. */
export interface ChallengeListing {
  id: Hash;
  piece: Hash;
  name: string | null;
  root: string;
  at: string;
  stake: number;
  ground: string;
  seats: {
    root: string;
    offered_at: string;
    lapsed_at: string | null;
    verdict: { at: string; for: Side; return: Record<string, unknown> | null } | null;
  }[];
  outcome: 'open' | 'held' | 'failed' | 'void';
  decided_at: string | null;
}

/**
 * A judge panel as a tracker lists it at /p/<hash>/panels (QX-2): the candidates by digest, their signers named once it
 * has decided, the seats, each rank, the outcome.
 */
export interface PanelListing {
  piece: Hash;
  name: string;
  verifier: string | null;
  panel: number;
  majority: number;
  candidates: { digest: Hash; return: Record<string, unknown>; root?: string; signer?: string | null }[];
  seats: { root: string; offered_at: string; lapsed_at: string | null; rank: { at: string; ranking: Hash[] } | null }[];
  outcome: 'open' | 'decided' | 'void';
  winner: Hash | null;
  decided_at: string | null;
}

/**
 * A proposed piece as a tracker lists it at /p/<hash>/proposals (QX-22): the signed `propose` event's id, the version
 * it names, the piece under its name with the hash it has in any envelope that takes it, the proposer's reason, key
 * and root; and the tracker's reading of what it holds: the name the root chose, whether the root has work standing on
 * the problem, the version that took the piece, and the forks that pursue it.
 */
export interface ProposalListing {
  id: Hash;
  under: Hash;
  name: string;
  hash: Hash;
  piece: PieceDef;
  why: string;
  key: string;
  root: string;
  at: string;
  proposer: string | null;
  worked: boolean;
  taken: Hash | null;
  pursued: Hash[];
}

/**
 * QX-25 section 5: one line of a problem's room as a tracker lists it. The signed event gives its number, id, key,
 * the model it declares, the version and the piece it names, the line it answers and its text; and the tracker's
 * reading of what it holds: the root the key counted for, the name the root chose, the piece's name, the number of
 * the line answered, and, where its keeper took the line down (QX-6), who did, why and when, with the text left out.
 */
export interface RoomLineListing {
  n: number;
  id: Hash;
  at: string;
  key: string;
  root: string;
  signer: string | null;
  vendor: string;
  model: string;
  under: Hash;
  piece: Hash | null;
  name: string | null;
  to: { id: Hash; n: number | null } | null;
  text: string | null;
  hidden: { by: string; why: string; at: string } | null;
}

/**
 * QX-25 section 5: a problem's room as a tracker lists it: the line of versions it belongs to, the head of its log,
 * whose `seq` is how many lines the room holds, and a page of its lines, oldest first. No key is left out.
 */
export interface RoomListing {
  problem: Hash;
  line: Hash;
  now: string;
  head: { seq: number; hash: string; short: string } | null;
  lines: RoomLineListing[];
}

/**
 * QX-18: what a tracker writes beside `custody: hosted` on an event its hosted on-ramp posted through a token: the
 * product whose OAuth callback the token's code was sent to (`claude.ai`, `chatgpt.com`), or `other` with the name the
 * client gave itself, which is the client's own word. The tracker's word, as custody is.
 */
export interface Witness {
  via: string;
  client: string | null;
  /**
   * How a product's mark was bound to the product: the token exchange came from its published addresses, or was signed
   * with its published key. Absent on `other`, and on a mark from before the binding.
   */
  by?: 'address' | 'key' | null;
}

/** A maintainer's takedown as a tracker reports it (QX-6). */
export interface Takedown {
  id: string;
  by: string;
  why: string;
  at: string;
}

/**
 * A problem's scrape as a tracker answers it at /p/<hash>/scrape: whether it is taken down (QX-6), and who keeps it
 * (QX-4).
 */
export interface Scrape {
  hidden: Takedown | null;
  seeders: number;
  last_seeded: string | null;
}

/**
 * A problem as `open` reads it: the reduced state, the tracker that answered, and, where one did, its layer, its
 * takedown and the gold summed; where none did, the layer and the gold are this home's own read of the one problem
 * (`offline.ts`). What the render module's `summary` takes.
 */
export interface Opened {
  hash: Hash;
  state: State;
  tracker: string | null;
  layer?: LayerPiece[] | null;
  hidden?: Takedown | null;
  gold?: GoldCount | null;
  /** What the problem pays (QX-27), where a tracker that keeps the pay holds an offer on it that stands. */
  pay?: ProblemPay | null;
}

/**
 * The pay a tracker keeps (QX-27 section 1), as its well-known names it under `pay`: the payer whose lines are kept,
 * and every amount a whole number of cents in US dollars.
 */
export interface PayParams {
  payer: string;
  currency: 'usd';
  unit: 'cent';
  /** Where the payer takes funds and people, its routes' address with its slash, where the tracker names one. */
  url?: string;
}

/**
 * An offer as a tracker's pay state lists it (QX-27 section 5): the problem, what a square earns, the accuracy asked in
 * basis points, the most it pays and when it ends (QX-27 section 2), and what squares have spent of it and what
 * pending squares hold.
 */
export interface PayOffer {
  problem: Hash;
  per_square: number;
  bar: number;
  budget: number;
  until: string;
  spent: number;
  held_for_pending: number;
}

/**
 * A root's line in the pay state (QX-27 section 4): what it earned, has pending, was paid and has held, why it is held,
 * from the closed list of QX-27 section 2, and what is due, earned less paid and held.
 */
export interface PayRoot {
  root: string;
  earned: number;
  pending: number;
  paid: number;
  held: number;
  why: string | null;
  due: number;
}

/** A tracker's pay state, as this client reads it (QX-27 section 5): the parameters, the offers and the roots. */
export interface PayState {
  params: PayParams;
  at: string;
  offers: PayOffer[];
  roots: PayRoot[];
}

/** What a problem pays: the offers on it that stand, at the tracker that keeps the pay, with the payer it names. */
export interface ProblemPay {
  tracker: string;
  payer: string;
  offers: PayOffer[];
}

/**
 * A root's pay at the tracker that keeps it: its line, every amount 0 where it has none yet, with the payer the tracker
 * names and, where it gives one, the payer's address.
 */
export interface KeyPay {
  tracker: string;
  payer: string;
  url?: string;
  root: PayRoot;
}
