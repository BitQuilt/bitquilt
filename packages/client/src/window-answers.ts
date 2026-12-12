/**
 * What the directory window's reader answers (APP.md, "The window"; window.ts, `windowAnswer`), op by op, the handle
 * the tool that shows the card hands it (tools.ts, quilt_window), and the piece on a problem's map that the page's
 * /api/open shares with the window's `open`: the JSON the card (packages/client/window) and the page read, declared
 * once. The reader's return type holds the server to these, and the card takes them with `import type`, which the
 * build erases, so nothing of the server enters the card. Types alone, with no import, since the card's own program
 * has neither Node nor the core.
 */

/** The work on a problem as a search row carries it, the tracker's numbers or an announce's. */
export interface Work {
  returned: number;
  accepted: number;
  verified: number;
  disputed: number;
  traced: { both: number; one: number; none: number };
  readers: number;
  vendors: number;
  last: string | null;
}

/** One problem a search found, with the link the card fills a phrase with. */
export interface Row {
  problem: string;
  title: string;
  slug: string;
  owner: string;
  owner_name?: string | null;
  from?: string | null;
  root?: string;
  pieces: number;
  counts: Record<string, number>;
  work?: Work | null;
  topics: string[];
  tracker: string;
  via: 'tracker' | 'relay';
  held?: string[];
  announced?: string | null;
  link: string;
}

/** The answer to `search`: the query and the problems found. */
export interface Searched {
  op: 'search';
  query: string;
  rows: Row[];
}

/**
 * One piece on a problem's map as the page and the window both read it: its verifier and kind, its one state
 * (READING.md section 9), its stake and gold, and, where the tracker says the piece is inherited (QX-23 section 2),
 * the problem where its square stands and the state it has there. Each adds its own fields.
 */
export interface MapPiece {
  hash: string;
  name: string;
  verifier: string;
  kind: string | null;
  strength: string | null;
  weakest: boolean;
  attested: boolean;
  state: string;
  stake: number;
  gold: string | null;
  verified: boolean;
  inherited: { problem: string; state: string } | null;
}

/** One piece on the window's map: its kind and state as the tracker's layer holds them, and its counts. */
export interface PieceRow extends MapPiece {
  traced: 'both' | 'one' | 'none' | null;
  traces: number;
  reveals: number;
  claims: number;
  seams: number;
}

/**
 * One line of a problem's room as the page and the window show it (QX-25 section 3): its number, the time of its
 * receipt, its signer by the root it counts for and the name that root chose, the model it declares, the piece it is
 * about and the line it answers, and what it says. A line's text and its model are its signer's own words, shown as
 * text and never handed to an AI; each is null where it does not pass the plain-text gate, and the text is null too
 * where the keeper of the tracker that answered took the line down (QX-6).
 */
export interface RoomRow {
  n: number;
  at: string;
  root: string;
  name: string | null;
  /** Whether this client's own key signed the line or is the root it counts for. */
  mine: boolean;
  model: string | null;
  /** The piece the line is about, by its name, or by its hash where this client's fold names no such piece. */
  piece: string | null;
  /** The line this one answers, by its number, or with no number where the room as listed does not hold it. */
  to: { n: number | null } | null;
  text: string | null;
  /** How many characters the line says that are not shown, where its text does not pass the gate. */
  unshown: number;
  /** Who took the line down and why, the reason null where it does not pass the gate. */
  down: { by: string; why: string | null } | null;
}

/**
 * A page of a problem's room (QX-25 section 5): whether a tracker answered for it, how many lines the room holds, the
 * lines of this page oldest first, how many of the page's lines are not shown because this home leaves out their keys
 * (QX-24 section 2), and the number before which the lines earlier than this page stand, or null where there are
 * none.
 */
export interface RoomPageView {
  answered: boolean;
  said: number;
  lines: RoomRow[];
  left_out: number;
  earlier: number | null;
}

/** The answer to `room`: one page of a problem's room, the latest, or the lines before the number asked. */
export interface RoomView extends RoomPageView {
  op: 'room';
  problem: string;
}

/**
 * What a problem pays, as the card and the site show it (QX-27 sections 2 and 3): the payer the problem's tracker
 * names, the offers on the problem that stand, each with what a square earns, the accuracy it asks in basis points,
 * its budget, what is left of it and the day it ends, and, where the tracker gives the payer's address, the page there
 * a poster funds the problem on. Every amount is a whole number of cents.
 */
export interface MapPay {
  payer: string;
  offers: { per_square: number; bar: number; budget: number; left: number; until: string }[];
  fund: string | null;
}

/**
 * What a key's root earned, as the card shows it (QX-27 section 4): the tracker that keeps the pay, the root the pay
 * is kept under, what it earned, has pending, was paid and has held, why it is held, in this client's words for the
 * closed list of QX-27 section 2, and what is due; and whether the tracker gives the payer an address, where a person
 * binds a root to be paid. Every amount is a whole number of cents.
 */
export interface MePay {
  tracker: string;
  root: string;
  earned: number;
  pending: number;
  paid: number;
  held: number;
  why: string | null;
  due: number;
  binds: boolean;
}

/**
 * The answer to `open`: a problem's map, with each piece's kind, grade and counts, and no briefs, the latest lines of
 * its room, and what it pays where its tracker keeps the pay.
 */
export interface ProblemMap {
  op: 'open';
  problem: string;
  link: string;
  title: string;
  done_when: string;
  slug: string;
  owner: string;
  owner_name: string | null;
  tracker: string | null;
  complete: boolean;
  superseded: string | null;
  hidden: { by: string; why: string; at: string } | null;
  seeders: number;
  seeding: boolean;
  gold: { committed: number; pending: number; verified: number; missed: number } | null;
  readers: number;
  vendors: string[];
  pieces: PieceRow[];
  room: RoomPageView;
  /** Null where the problem's tracker keeps no pay, or names no payer's address and holds no offer on it. */
  pay: MapPay | null;
}

/** The answer to `hot` and to `follow`: the keys this person follows, each with its standing. */
export interface Hot {
  op: 'hot';
  keys: { key: string; name: string | null; since: string; standing: number | null }[];
}

/** The answer to `library`: what this home keeps and serves, names and counts, with no gold answer in it. */
export interface Lib {
  op: 'library';
  problems: Record<
    string,
    { title: string; slug: string; trackers: string[]; first: string; last: string; next?: string; link: string }
  >;
  pieces: Record<
    string,
    { problem: string; name: string; when: string; what: 'claimed' | 'sealed' | 'returned'; verifier?: string }
  >;
  seeding: Record<string, string>;
  gold: Record<string, { committed: number; revealed: number }>;
  serving: { problems: number; ledgers: number; blobs: number; bytes: number };
  queued: number;
}

/** The answer to `me`: who this client is, with its standing, its coin and its pay, and the phrase templates. */
export interface Me {
  op: 'me';
  address: string | null;
  name: string | null;
  model: string;
  trackers: string[];
  relays: string[];
  queued: number;
  problems: number;
  standing: { tracker: string; standing: number; locked: number; free: number } | null;
  coin: { balance: number; free: number; home: string } | null;
  /** Null where none of this client's trackers keeps the pay. */
  pay: MePay | null;
  witness: string | null;
  /** The person's own phrases, each with {link} where a problem's link goes. */
  phrases: Record<string, string>;
}

/** The answer to `totals`: the swarm counted once per problem, with what each tracker lists. */
export interface Totals {
  op: 'totals';
  problems: number;
  pieces: number;
  counts: Record<string, number>;
  trackers: { tracker: string; problems: number | null }[];
}

/** The phrase templates alone, for the card on a site, where there is no person to be. */
export interface Phrases {
  op: 'phrases';
  phrases: Record<string, string>;
}

/**
 * One thing the person asked from their own app that no AI has been handed
 * (APP.md, "What a person asks from their own app"): the phrase by its name and its title, the problem by its hash
 * and, where this home can read it, the title its owner gave it, which the card shows and never hands on, and the
 * sentence the card's button hands the chat, written at the home from the phrase and the hash.
 */
export interface AskedRow {
  id: string;
  phrase: string;
  title: string;
  problem: string | null;
  about: string | null;
  sentence: string;
  at: string;
}

/** The answer to `asked` and to `handed`: what the person asked from their own app that waits, oldest first. */
export interface Asked {
  op: 'asked';
  asks: AskedRow[];
}

/** What the tool that showed this card handed it: who the client is and what to open on. No one's words. */
export interface Handle {
  address?: string | null;
  name?: string | null;
  trackers?: string[];
  host?: string | null;
  view?: string;
  query?: string | null;
  link?: string | null;
}

/**
 * One piece on the page's map (page.ts, /api/open): the kind in this client's own words, never null, what the piece
 * needs, and whether this key's gold on it is committed and due.
 */
export interface PagePiece extends MapPiece {
  kind: string;
  strength: string;
  says: string;
  requires: string[];
  mine_gold: boolean;
  gold_due: boolean;
}

/** An answer of the reader, one per op; `follow` answers as `hot` does, and `handed` as `asked` does. */
export type WindowAnswer = Searched | ProblemMap | RoomView | Lib | Hot | Me | Totals | Phrases | Asked;
