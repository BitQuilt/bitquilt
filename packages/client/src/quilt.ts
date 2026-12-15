/**
 * Quilt: the one thing that signs with the home's key, reads the trackers, and says what it read as text for a model.
 * The MCP server (mcp.ts, tools.ts) and the page (page.ts) are thin shells over it; the text itself is made in
 * render.ts from what is read here. Other people's words come out only as quoted text with the signer named.
 */
import {
  type Address,
  type Capability,
  type Client,
  type DeclineReason,
  type Envelope,
  type Event,
  type Hash,
  type Pick,
  type Piece,
  type PieceDef,
  type PieceView,
  type Problem,
  type State,
  type Unsigned,
  DECLINE_REASONS,
  SEAL_DUE,
  type SealStanding,
  commitHash,
  eventId,
  expandPieces,
  hashBytes,
  inputsBy,
  isHash,
  newNonce,
  next,
  pickOf,
  plainTextProblems,
  problemHash,
  readersOf,
  readingsWanted,
  renderInputs,
  returnProblems,
  sayBodyProblems,
  sealStanding,
  signEvent,
  vendorOf,
  withSlash,
} from '@bitquilt/core';
import * as coin from './coin.js';
import type { CoinBalance } from './coin.js';
import { type Config, type Identity, createKey, loadKey, whileAway, wordsDue } from './config.js';
import { draftEnvelope, patternProblems, patternProblemsText } from './pattern.js';
import type { Door } from './door.js';
import * as gold from './gold.js';
import * as hidden from './hidden-tests.js';
import { type Link, makeLink, parseLink } from './link.js';
import { ASKABLE, phrase, say } from './phrases.js';
import { type RestAsked, type TraceOutcome, putBlob, traceAfterReveal } from './trace.js';
import {
  ACCEPTED_STATES,
  type ChallengeListing,
  type GoldCount,
  type LayerPiece,
  type Opened,
  type AnswerListing,
  type KeyPay,
  type PanelListing,
  type ProblemPay,
  type ProposalListing,
  type RoomListing,
  type Scrape,
  SIDES,
  type Seam,
  type SeamSide,
  type Side,
  type Takedown,
  type Witness,
} from './listings.js';
import { type AnnouncedWork, NO_WORK, announcementEvent, postToRelays, searchRelays } from './relay.js';
import type { Library } from './library.js';
import { readAlone } from './offline.js';
import * as paying from './pay.js';
import { type PostLog, type Posted, type Resolver, askJson } from './resolver.js';
import { inParallel } from './pool.js';
import * as proposing from './propose.js';
import type { Forked, Proposed, Taken } from './propose.js';
import * as sharpen from './sharpen.js';
import type { Sharpened } from './sharpen.js';
import * as staking from './stake.js';
import type { CoinPlan } from './stake.js';
import {
  type SentenceAsk,
  acceptedText,
  challengesText,
  disputedText,
  inheritedOf,
  kindWords,
  layerByHash,
  nameOf,
  answersText,
  panelsText,
  pieceText,
  proposedText,
  roomShown,
  roomText,
  summary,
  waitsText,
  witnessesOf,
} from './render.js';
import type { RoomPageView } from './window-answers.js';

export type { CoinBalance } from './coin.js';
export type { Door } from './door.js';
export type { Library } from './library.js';
export type { Posted } from './resolver.js';
export type { Forked, Proposed, Taken } from './propose.js';
export type { Sharpened } from './sharpen.js';

/**
 * QX-23 section 3: a piece is done elsewhere where its square there is final, "`accepted`, `unreachable` or `recorded`
 * there".
 */
const INHERITED_DONE: ReadonlySet<string> = new Set(['accepted', 'unreachable', 'recorded']);

/** The vendor and model a host declares, from the name it gives at connection. */
export function modelFor(hostName: string | undefined, override?: string): string {
  if (override) return override;
  const n = (hostName ?? '').toLowerCase();
  if (!n) return 'unknown/unknown';
  if (n.includes('claude')) return `anthropic/${n.replace(/\s+/g, '-')}`;
  if (n.includes('openai') || n.includes('chatgpt') || n.includes('codex')) return `openai/${n.replace(/\s+/g, '-')}`;
  if (n.includes('gemini') || n.includes('google')) return `google/${n.replace(/\s+/g, '-')}`;
  return `${n.replace(/\s+/g, '-')}/${n.replace(/\s+/g, '-')}`;
}

/** One thing waiting on this key's person, for a shell's list of what is wanted from them. */
export interface AttentionItem {
  problem: Hash;
  title: string;
  piece: Hash | null;
  name: string | null;
  /**
   * rank: drawn to a judge panel and not yet ranked; verdict: drawn to a challenge and not yet answered; disputed: a
   * piece this key returned is disputed; person: a human piece in a kept problem has a seat open; gold: a piece this
   * key committed gold on is accepted and awaits the reveal.
   */
  why: 'rank' | 'verdict' | 'disputed' | 'person' | 'gold';
  tracker: string | null;
}

/**
 * What `publish` and the owner's sharpening answer: where the envelope went, what refused it, and the gold committed.
 */
export interface Published {
  hash: Hash;
  link: string;
  posted: string[];
  refused: string[];
  relays: string[];
  gold: { pieces: number; stake: number } | null;
  /**
   * Where the key signs for a root held elsewhere and the draft was kept for that root's signature: the root, and
   * what of the pattern a root's approval does not post. Nothing is published while this is set.
   */
  waiting?: { root: Address; left: string[] };
}

/**
 * A publish that waits on a root held elsewhere (CORE.md section 4): the envelope without its `sig`, owned by the
 * root, with its blobs and the topics its announce will carry, and what of the pattern is left off.
 */
/**
 * An ask (APP.md, "What a person asks from their own app"): one of the phrases an ask may carry and, where the phrase
 * takes a link, the problem's hash; when it was asked, and when a tool handed it to an AI.
 */
export interface Ask {
  id: string;
  phrase: string;
  problem: Hash | null;
  at: string;
  handed: string | null;
}

/** How long an ask waits to be handed, how long a handed one is kept for the app to show, and how many may wait. */
export const ASK_WAITS_HOURS = 48;
export const ASK_SHOWN_HOURS = 24;
export const ASKS_MAX = 8;

export interface WaitingPublish {
  root: Address;
  unsigned: Omit<Envelope, 'sig'>;
  blobs: Map<Hash, Uint8Array>;
  topics: string[];
  left: string[];
}

/**
 * A problem as a search finds it (APP.md, Search): a tracker's row with the work on it, or a relay's announce (QX-13),
 * and every place that had it.
 */
export interface SearchResult {
  problem: Hash;
  title: string;
  slug: string;
  owner: string;
  owner_name: string | null;
  /**
   * The problem this one forks (CORE.md section 2), and the root of its group in this answer: itself where it forks
   * nothing in the answer.
   */
  from: Hash | null;
  root: Hash;
  pieces: number;
  counts: Record<string, number>;
  kinds: Record<string, number> | null;
  work: AnnouncedWork | null;
  topics: string[];
  /** Where to open it: the tracker that had it, or the first the announce named, or the relay. */
  tracker: string;
  via: 'tracker' | 'relay';
  held: string[];
  /** For a row from a relay alone: who announced it and when, since its numbers are a snapshot. */
  announcer: string | null;
  announced: string | null;
}

/**
 * A problem as a person writes it for `publish`: the title, what done looks like, a slug, and the pieces as the core's
 * envelope takes them, with the data rows inline under the blob names the pieces draw on, and topics for the index
 * (QX-13). `publish` fills what is left out: the settings' defaults (a 48-hour challenge window, a 2-hour lease, the
 * endgame at 10 pieces, a budget of 1000, a patch of at most 100000 characters), `prev` and `from` as null, the owner
 * as this key, and the hints as this client's trackers and mirrors.
 */
export interface Pattern {
  title: string;
  done_when: string;
  slug: string;
  prev?: Hash | null;
  from?: Hash | null;
  settings?: Partial<Problem['settings']>;
  pieces: Problem['pieces'];
  /** Blob names to their rows, inline. */
  data?: Record<string, unknown[]>;
  topics?: string[];
  /**
   * The stake of standing a claim on the pieces is backed by (QX-15): `min` on every piece, or on the families and
   * pieces named.
   */
  stake?: { min: number; pieces?: string[] };
  /**
   * The owner's gold (QX-16): the answers to some pieces by name, committed by hash before the work; the stake, left
   * out, is the sum of the pieces' shares (two a piece where no stake rule applies).
   */
  gold?: { answers: Record<string, Record<string, unknown>>; stake?: number };
}

/**
 * This key's standing as a tracker computes it (QX-1, QX-15): what it has, what is locked behind its claims, what is
 * free to stake.
 */
export interface Standing {
  tracker: string;
  /**
   * The root the key counts for at that tracker (CORE.md section 6, Roots and delegates): the key itself, or the root
   * that delegated to it or that it was rotated to. The standing is that root's.
   */
  root: Address;
  standing: number;
  locked: number;
  free: number;
  /**
   * The part of `standing` the tracker declared for this root at its founding (QX-1 section 2 as amended); 0 for nearly
   * everyone.
   */
  founding: number;
  locks: { problem: Hash; piece: Hash; amount: number; at: string }[];
}

/**
 * A piece handed to this key by `next`: the pick, where the claim went, the owner by name, and what was locked before
 * the claim.
 */
/**
 * A sealed return as `seal` answers it (QX-28 section 1): where the commit went, the readings the piece wants, the
 * roots reading it now with this one, and when this key's claim on it lapses, the latest a reading is held.
 */
export interface Sealing {
  commit: Posted;
  wanted: number;
  readers: number;
  until: string | null;
}

/**
 * What `revealSealed` did with each sealed reading this home holds (QX-28 section 2): `opened`, revealed now, and why;
 * `waiting`, held still, with the roots reading the piece and the readings it wants; `gone`, let go, revealed already,
 * its commit abandoned, or its reveal refused, with the tracker's reason.
 */
export interface SealReport {
  opened: { problem: Hash; piece: Hash; name: string; standing: string; posted: Posted }[];
  waiting: { problem: Hash; piece: Hash; name: string; standing: string; readers: number; wanted: number | null }[];
  gone: { problem: Hash; piece: Hash; name: string; standing: string; why?: string }[];
}

export interface Handed {
  hash: Hash;
  pick: Pick;
  posted: Posted;
  /** The owner as a person is told it: the name its key has taken, where it has one, else the key's address. */
  owner: string;
  /** The owner's key, its address as the envelope gives it: a name is no key, so a program reads this. */
  ownerKey: Address;
  stake: number;
  lock: 'standing' | 'coin' | null;
  /**
   * QX-19: where the two readings of a disputed piece differ and what each rests on, as the tracker handed them over;
   * empty otherwise.
   */
  seams: Seam[];
  /**
   * When this key claimed the piece, where `next` handed again a piece the key holds and has not answered, and claimed
   * nothing; null where this `next` claimed it.
   */
  held: string | null;
}

/**
 * The piece `next` would claim on a problem, chosen and not claimed, with what the claim needs; or the piece this key
 * holds and has not answered, with when it was claimed, which `next` hands again and does not claim.
 */
interface Chosen {
  hash: Hash;
  state: State;
  pick: Pick;
  stake: number;
  /** Coin in place of standing (QX-17), where the stake is paid that way. */
  plan: CoinPlan | null;
  seams: Seam[];
  held: string | null;
}

/** Whether a string is one of the core's fixed decline reasons. */
/** A line said in a problem's room (QX-25): where it went, its event's id, and its number once a tracker took it. */
export interface Said extends Posted {
  id: Hash;
  problem: Hash;
  /** The line's number in the room, or null where it waits in the queue or the room did not answer. */
  n: number | null;
  piece: Hash | null;
  to: number | null;
}

/** Where a page of a room begins and how long it is (QX-25 section 5): after a line, before one, or the latest. */
export interface RoomPage {
  since?: number | undefined;
  before?: number | undefined;
  limit?: number | undefined;
}

function isDeclineReason(s: string): s is DeclineReason {
  return (DECLINE_REASONS as readonly string[]).includes(s);
}

/** The refusal of an owner's act from a key that signs for a root it does not hold (CORE.md section 4). */
const heldElsewhere = (root: Address): string =>
  `This key signs for the root ${root}, which is held elsewhere, and a problem is published by a root (CORE.md section 4). Nothing was posted.`;

/**
 * A Quilt holds the home's key, its config and a resolver, and keeps three things true. It signs with the home's one
 * key and nothing else: every event leaves through `sign`. A post goes to the trackers the library remembers for the
 * problem, then the config's (`trackersFor`), and waits in the resolver's queue when none takes it. The library records
 * what this key opened, claimed, returned, seeded and committed, and is saved after each. The coin (coin.ts), the
 * gold (gold.ts), the stake (stake.ts), the owner's sharpening (sharpen.ts), the proposed pieces (propose.ts) and the
 * trace (trace.ts) do their work through the door it hands them, built here from its private methods.
 */
export class Quilt {
  readonly hostName: string | undefined;
  /**
   * A tracker's well-known document, kept for ten minutes: long enough to spare the tracker, short enough that one
   * restarted with the coin is seen.
   */
  private readonly wellKnownCache = new Map<string, { at: number; answer: Promise<Record<string, unknown> | null> }>();
  /**
   * What coin.ts, gold.ts, stake.ts, sharpen.ts, propose.ts and trace.ts are handed (door.ts): the key, the config,
   * the library, and this Quilt's own signing, posting and reading.
   */
  private readonly door: Door;

  private held: Identity | null;

  /**
   * `witness` is set by the hosted on-ramp alone (QX-18): the product whose OAuth callback this session's token came
   * through, which the tracker writes beside custody on each event this Quilt posts. Null for a home of one's own.
   */
  constructor(
    readonly config: Config,
    identity: Identity | null,
    readonly resolver: Resolver,
    hostName?: string,
    readonly witness: Witness | null = null,
  ) {
    this.held = identity;
    this.hostName = hostName;
    const q = this;
    this.door = {
      config,
      get identity() {
        return q.identity;
      },
      get library() {
        return q.library;
      },
      needKey: () => q.needKey(),
      stamp: (after) => q.stamp(after),
      sign: (unsigned) => q.sign(unsigned),
      post: (event, log, trackers) => q.resolver.post(event, log, trackers),
      postSigned: (unsigned, log, trackers, what) => q.postSigned(unsigned, log, trackers, what),
      trackersFor: (problem, first) => q.trackersFor(problem, first),
      ask: (url) => q.ask(url),
      firstAnswer: (trackers, ask) => q.firstAnswer(trackers, ask),
      wellKnown: (tracker) => q.wellKnown(tracker),
      layerOf: (hash, tracker) => q.layerOf(hash, tracker),
      open: (input, opened) => q.open(input, opened),
      save: () => q.save(),
      pickOnly: (state, piece, now) => q.pickOnly(state, piece, now),
      resolve: (link) => q.resolver.resolve(link),
      publishEnvelope: (envelope, blobs, problem, topics) => q.publishEnvelope(envelope, blobs, problem, topics),
    };
  }

  /** The person at the page hands in as a person: the same key and resolver, model `human`, capability `person`. */
  static asPerson(config: Config, identity: Identity | null, resolver: Resolver): Quilt {
    return new Quilt({ ...config, model: 'human', can: ['person', 'web', 'files'] }, identity, resolver, 'human');
  }

  /**
   * This Quilt as a run while away asks (away.ts): the same key and resolver, the model the run declares, and what a
   * run while away can do (`whileAway`), so the trackers answer it as they answer the run's own connector.
   */
  awayAs(model: string): Quilt {
    const config = { ...this.config, model, can: whileAway(this.config.can) };
    return new Quilt(config, this.identity, this.resolver, this.hostName, this.witness);
  }

  /** The home's library, held by the resolver: every Quilt over one resolver reads and writes the same one. */
  get library(): Library {
    return this.resolver.library;
  }

  /**
   * The model this client declares on its claims and reveals: the config's where it names one, else the host's vendor
   * and name.
   */
  model(): string {
    return modelFor(this.hostName, this.config.model);
  }

  /** The declaration a claim, a reveal and a run carry: the model, this client, and what it can do. */
  by(can: Capability[] = this.config.can) {
    return { model: this.model(), client: 'quilt/0.1', can };
  }

  /** What the core's `next` asks of a client: what it can do and the model it declares. */
  private client(): Client {
    return { can: this.config.can, model: this.model() };
  }

  private save(): void {
    this.resolver.saveLibrary();
  }

  /**
   * The key this Quilt signs with: the one given, else the one at the home, read when first asked for, so a key made by
   * another Quilt over the same home (the connector's, the page's) is seen by this one.
   */
  get identity(): Identity | null {
    if (this.held === null) this.held = loadKey(this.resolver.home);
    return this.held;
  }

  /**
   * The key, made at first use where the home has none: nobody sits at a terminal when a bundle is first asked to sign,
   * so the key is made then and its twelve words kept for the page to show once (`takeWords` in config.ts); `quilt_me`
   * says so until they are seen.
   */
  private needKey(): Identity {
    if (!this.identity) this.held = createKey(this.resolver.home, { keepWords: true }).identity;
    return this.identity!;
  }

  private sign(unsigned: Unsigned): Event {
    return signEvent(unsigned, this.needKey().secret);
  }

  /**
   * Now, or a millisecond or two later than now, so that events this call posts together fold in the order they were
   * written (reduce.ts, orderReceipts): the lock before the claim, the commit before the reveal.
   */
  private stamp(after = 0): string {
    return new Date(Date.now() + after).toISOString();
  }

  /**
   * Signs an event and posts it to the trackers in order: the first that takes it is `at`; none taking it, it waits in
   * the queue. A refusal throws, with the tracker's reason under `what`; a queued event does not, since it is signed
   * and will go out, and the caller records it as written.
   */
  private async postSigned(
    unsigned: Unsigned,
    log: PostLog,
    trackers: string[],
    what: string,
  ): Promise<{ event: Event; posted: Posted }> {
    const event = this.sign(unsigned);
    const posted = await this.resolver.post(event, log, trackers);
    if (posted.error && !posted.queued)
      throw new Error(`${log === 'coin' ? "the coin's home" : 'the tracker'} refused the ${what}: ${posted.error}`);
    return { event, posted };
  }

  /** A tracker's JSON through this Quilt's own way to the network, or null. */
  ask<T>(url: string): Promise<T | null> {
    return askJson<T>(url, 8000, this.resolver.fetchImpl);
  }

  /**
   * Where posts about a problem go, each once: the trackers named `first` (the one that answered, a link's), then the
   * ones the library remembers for it, then the config's.
   */
  private trackersFor(problem: Hash, first: string[] = []): string[] {
    return [...new Set([...first, ...(this.library.problems[problem]?.trackers ?? []), ...this.config.trackers])];
  }

  /**
   * The first tracker that answers: `ask` is put to each in order, and the first answer that is not null is it; null
   * when none answers.
   */
  private async firstAnswer<T>(trackers: string[], ask: (tracker: string) => Promise<T | null>): Promise<T | null> {
    for (const t of trackers) {
      const answer = await ask(t);
      if (answer !== null) return answer;
    }
    return null;
  }

  /**
   * A patch the gate would refuse in a return, as code with a link or markup is, put on the problem's trackers as a
   * blob under its hash, with the hash handed in its place: a runner reads the patch from the blob
   * (docs/RUNNER.md, A patch by its hash). A return that is not a lone patch, a patch that is a hash already, and a
   * return on a piece this client knows is no `check` or `score` piece are handed in as they are, and a patch the gate
   * takes is handed in whole, its last newline given back where a shell dropped it. A patch no tracker took is thrown,
   * before anything is signed.
   */
  private async patchByHash(
    ret: Record<string, unknown>,
    verifier: string | undefined,
    trackers: string[],
  ): Promise<Record<string, unknown>> {
    if (verifier !== undefined && verifier !== 'check' && verifier !== 'score') return ret;
    if (Object.keys(ret).length !== 1 || typeof ret.patch !== 'string' || isHash(ret.patch)) return ret;
    // A patch a shell handed over without its last newline, as command substitution leaves it, is given the newline
    // back: git calls a patch without it corrupt, and a runner could not apply it (docs/RUNNER.md, The tree).
    const patch = ret.patch === '' || ret.patch.endsWith('\n') ? ret.patch : `${ret.patch}\n`;
    if (!plainTextProblems(patch, 'return').length) return { patch };
    const bytes = new TextEncoder().encode(patch);
    const hash = hashBytes(bytes);
    let took = false;
    for (const t of trackers) took = (await putBlob(withSlash(t), hash, bytes, this.resolver.fetchImpl)) || took;
    if (!took) throw new Error('no tracker took the patch as a blob');
    return { patch: hash };
  }

  /** Every string in a return through the plain-text gate; the first problem found is thrown. */
  private gate(ret: Record<string, unknown>): void {
    // A string that is exactly a hash names a blob and is no text, and the door does not hold it to the gate either
    // (`gatedStrings` in packages/tracker/src/admit.ts): the gate's rule for a telephone number reads the figures a
    // hash may begin with as one.
    for (const s of Object.values(ret))
      if (typeof s === 'string' && !isHash(s)) {
        const issues = plainTextProblems(s, 'return');
        if (issues.length) throw new Error(issues[0]);
      }
  }

  /**
   * This client as it knows itself, from memory and the library alone: the address, name, model, capabilities,
   * trackers, mirrors, relays, what waits in the queue, and how many problems the library holds.
   */
  me() {
    return {
      address: this.identity?.address ?? null,
      name: this.config.name ?? null,
      model: this.model(),
      can: this.config.can,
      trackers: this.config.trackers,
      mirrors: this.config.mirrors,
      relays: this.config.relays,
      queued: this.resolver.queued(),
      problems: Object.keys(this.library.problems).length,
      wordsDue: wordsDue(this.resolver.home),
      witness: this.witness,
    };
  }

  /** This key's standing as the first tracker that answers computes it; null with no key or no tracker. */
  async standing(): Promise<Standing | null> {
    const address = this.identity?.address;
    return address ? this.standingOf(address) : null;
  }

  /** Any key's standing as the first tracker that answers computes it (QX-1); null where no tracker answers. */
  async standingOf(address: Address): Promise<Standing | null> {
    return this.firstAnswer(this.config.trackers, async (t) => {
      const j = await this.ask<Omit<Standing, 'tracker'>>(`${t}k/${address}/standing`);
      return (
        j && {
          tracker: t,
          root: j.root ?? address,
          standing: j.standing,
          locked: j.locked,
          free: j.free,
          founding: j.founding ?? 0,
          locks: j.locks,
        }
      );
    });
  }

  /**
   * The root this key counts for, as the first tracker that answers folds it (CORE.md section 6, Roots and delegates):
   * the key itself, or the root it was delegated by or rotated to; null where no tracker answers.
   */
  private async rootOf(address: Address): Promise<Address | null> {
    return this.firstAnswer(
      this.config.trackers,
      async (t) => (await this.ask<{ root?: Address }>(`${t}k/${address}/standing`))?.root ?? null,
    );
  }

  /**
   * The hot list (APP.md, "The window"): a key followed or dropped, in this home's library alone; nothing is signed or
   * posted.
   */
  async follow(address: Address, on: boolean, name: string | null = null): Promise<void> {
    const follows = (this.library.follows ??= {});
    if (on)
      follows[address] = {
        name: name ?? follows[address]?.name ?? null,
        since: follows[address]?.since ?? this.stamp(),
      };
    else delete follows[address];
    this.save();
  }

  /**
   * QX-24 section 2: the keys this home's reads leave out, by address. The list is this home's own.
   */
  leftOut(): NonNullable<Library['left_out']> {
    return this.library.left_out ?? {};
  }

  /**
   * QX-24 section 2: a key left out of this home's reads, or brought back, in this home's library alone; nothing is
   * signed or posted, and the key's readings stay on the record for every other reader.
   */
  async leaveOut(address: Address, on: boolean, why: string | null = null): Promise<void> {
    const list = (this.library.left_out ??= {});
    const held = Object.keys(list).find((a) => a.toLowerCase() === address.toLowerCase());
    if (on) list[held ?? address] = { since: list[held ?? address]?.since ?? this.stamp(), why: why ?? null };
    else if (held) delete list[held];
    this.save();
  }

  // The asks (APP.md, "What a person asks from their own app"): what the person asked from their own app, kept in the
  // home until their AI takes it. An ask is a phrase's name and a problem's hash, so the sentence an AI is handed is
  // written here from the phrases and no words cross with an ask.

  /**
   * The asks this home holds, oldest first: those not handed to an AI within ASK_WAITS_HOURS of being asked and those
   * handed more than ASK_SHOWN_HOURS ago are dropped as they are read.
   */
  asks(): Ask[] {
    const held = this.library.asks ?? [];
    const now = Date.parse(this.stamp());
    const kept = held.filter((a) =>
      a.handed === null
        ? now - Date.parse(a.at) < ASK_WAITS_HOURS * 3600000
        : now - Date.parse(a.handed) < ASK_SHOWN_HOURS * 3600000,
    );
    if (kept.length !== held.length) {
      this.library.asks = kept;
      this.save();
    }
    return kept.map((a) => ({ ...a, problem: a.problem as Hash | null }));
  }

  /** An ask as the sentence an AI is handed: its phrase said with the problem's link, made here from the hash. */
  askSentence(a: { phrase: string; problem: Hash | null }): string {
    return say(a.phrase, a.problem ? { link: makeLink(a.problem, this.config.trackers) } : {});
  }

  /**
   * Keeps an ask: one of the phrases an ask may carry, with a problem's hash where the phrase takes a link and none
   * where it takes nothing. The same ask made again while it waits is the one already kept. Refused, with the reason,
   * where the phrase is not one an ask carries, the problem is not a hash, or ASKS_MAX already wait.
   */
  keepAsk(name: string, problem: string | null): Ask {
    if (!ASKABLE.includes(name)) throw new Error(`an ask carries one of: ${ASKABLE.join(', ')}`);
    const takes = phrase(name).args.includes('link');
    if (takes && (problem === null || !isHash(problem)))
      throw new Error(`${name} takes a problem: its hash, sha256 and sixty-four characters`);
    if (!takes && problem !== null) throw new Error(`${name} takes no problem`);
    const waiting = this.asks().filter((a) => a.handed === null);
    const same = waiting.find((a) => a.phrase === name && a.problem === problem);
    if (same) return same;
    if (waiting.length >= ASKS_MAX) throw new Error(`${ASKS_MAX} asks wait here already`);
    const made: Ask = {
      id: globalThis.crypto.randomUUID().replaceAll('-', ''),
      phrase: name,
      problem: problem as Hash | null,
      at: this.stamp(),
      handed: null,
    };
    (this.library.asks ??= []).push(made);
    this.save();
    return made;
  }

  /** The asks that wait, each marked as handed to an AI now: what the tool that lists them answers with. */
  handAsks(): Ask[] {
    const waiting = this.asks().filter((a) => a.handed === null);
    if (waiting.length === 0) return [];
    const at = this.stamp();
    for (const a of this.library.asks ?? []) if (a.handed === null) a.handed = at;
    this.save();
    return waiting.map((a) => ({ ...a, handed: at }));
  }

  /**
   * One ask that waits, marked as handed to an AI now, by its id: what the card does once its button has handed the
   * chat the ask's sentence. False where none by that id waits.
   */
  handAsk(id: string): boolean {
    this.asks();
    const waiting = (this.library.asks ?? []).find((a) => a.id === id && a.handed === null);
    if (!waiting) return false;
    waiting.handed = this.stamp();
    this.save();
    return true;
  }

  /** An ask taken back by the person, by its id; false where the home holds none by it. */
  dropAsk(id: string): boolean {
    const held = this.library.asks ?? [];
    const kept = held.filter((a) => a.id !== id);
    if (kept.length === held.length) return false;
    this.library.asks = kept;
    this.save();
    return true;
  }

  /**
   * A tracker's well-known document, asked again after ten minutes or when the last answer was nothing; null when it
   * does not answer.
   */
  wellKnown(tracker: string): Promise<Record<string, unknown> | null> {
    const t = tracker.endsWith('/') ? tracker : `${tracker}/`;
    const kept = this.wellKnownCache.get(t);
    if (kept && Date.now() - kept.at < 10 * 60_000) return kept.answer;
    const answer = this.ask<Record<string, unknown>>(`${t}.well-known/quilt`);
    this.wellKnownCache.set(t, { at: Date.now(), answer });
    // A tracker that did not answer is asked again next time.
    answer.then(
      (a) => {
        if (a === null) this.wellKnownCache.delete(t);
      },
      () => this.wellKnownCache.delete(t),
    );
    return answer;
  }

  /**
   * The tracker's state for a problem: its pieces as the layer sees them, and the owner's gold summed (QX-16). Null
   * when the tracker does not answer.
   */
  async trackerState(
    hash: Hash,
    tracker: string,
  ): Promise<{ pieces: LayerPiece[]; gold: GoldCount | null; superseded: Hash | null } | null> {
    const j = await this.ask<{ pieces?: LayerPiece[]; gold?: GoldCount; superseded?: Hash | null }>(
      `${tracker}p/${hash}/state`,
    );
    return j && Array.isArray(j.pieces)
      ? { pieces: j.pieces, gold: j.gold ?? null, superseded: isHash(j.superseded) ? j.superseded : null }
      : null;
  }

  /**
   * The tracker's own states for a problem's pieces, with each kind and its strength: where its layer (the challenge
   * window, the verifier kinds) says more than the core this client computes. Null when the tracker does not answer.
   */
  async layerOf(hash: Hash, tracker: string): Promise<LayerPiece[] | null> {
    return (await this.trackerState(hash, tracker))?.pieces ?? null;
  }

  /**
   * The tracker's scrape of a problem: whether it has taken it down (QX-6) and why, in its own word, and who keeps it
   * (QX-4). Null when the tracker does not answer.
   */
  async scrapeOf(hash: Hash, tracker: string): Promise<Scrape | null> {
    const j = await this.ask<{ hidden?: Takedown | null; seeders?: number; last_seeded?: string | null }>(
      `${tracker}p/${hash}/scrape`,
    );
    return j && { hidden: j.hidden ?? null, seeders: j.seeders ?? 0, last_seeded: j.last_seeded ?? null };
  }

  /**
   * The problem behind a link or hash, resolved and reduced, with the tracker's own view of its pieces and its scrape
   * where one answered, and the witness on each reveal its receipts name (QX-18); the library remembers it and where it
   * was found. Where no tracker's state answered, the pieces are this home's own read of the one problem by reading
   * 2 (`readAlone`), so the layer is null only for a problem the core refuses. With `opened` false the read is the
   * node's own, as the owner's turn makes it each hour: the library keeps the time the person last opened the
   * problem, which the sheet and the card order their lists by.
   */
  async open(
    input: string,
    opened = true,
  ): Promise<
    Opened & {
      link: Link;
      layer: LayerPiece[] | null;
      hidden: Takedown | null;
      gold: GoldCount | null;
      scrape: Scrape | null;
      witnessed: Map<string, Witness>;
      superseded: Hash | null;
    }
  > {
    const link = parseLink(input);
    const resolved = await this.resolver.resolve(link);
    if (!resolved) throw new Error('no resolver answered for that hash');
    const state = this.resolver.state(resolved);
    const now = this.stamp();
    const trackers = this.trackersFor(resolved.hash, [
      ...(resolved.tracker ? [resolved.tracker] : []),
      ...link.trackers,
    ]);
    const entry = this.library.problems[resolved.hash];
    // The rest of the entry stays: the version it was replaced by, its topics, and the mark of the last announce
    // (QX-13 section 3).
    this.library.problems[resolved.hash] = {
      ...entry,
      title: state.envelope.problem.title,
      slug: state.envelope.problem.slug,
      trackers,
      first: entry?.first ?? now,
      last: opened || !entry ? now : entry.last,
    };
    this.save();
    const answered = resolved.tracker ? await this.trackerState(resolved.hash, resolved.tracker) : null;
    // READING.md section 1: the ledger is what a reader holds, so with no tracker's state the one problem is read here.
    const st = answered ?? readAlone(resolved, now, (h) => this.resolver.chains.getBlob(h));
    const scrape = resolved.tracker ? await this.scrapeOf(resolved.hash, resolved.tracker) : null;
    return {
      link,
      hash: resolved.hash,
      state,
      tracker: resolved.tracker,
      layer: st?.pieces ?? null,
      hidden: scrape?.hidden ?? null,
      gold: st?.gold ?? null,
      scrape,
      witnessed: witnessesOf(resolved.receipts),
      superseded: st?.superseded ?? null,
    };
  }

  /**
   * Problems whose title, slug, topics or statement of done carry the words, from every tracker this client knows,
   * asked together, and from the relays (QX-14), each problem once: a tracker's row where one has it, with the work on
   * it (APP.md, Search), else a relay's announce with the work the announce stated (QX-13); `held` names every place
   * that had it. A fork (CORE.md section 2, `from`) sits under the problem it forks when that is in the answer, the
   * problem first and its forks by the work on each; the groups come in the order of their latest reading.
   */
  async search(query: string): Promise<SearchResult[]> {
    type Row = {
      problem: Hash;
      title: string;
      slug: string;
      owner: string;
      owner_name?: string | null;
      from?: Hash | null;
      pieces: number;
      counts: Record<string, number>;
      kinds?: Record<string, number>;
      work?: AnnouncedWork | null;
      topics: string[];
    };
    const out = new Map<string, SearchResult>();
    const answers = await inParallel(this.config.trackers, 4, (t) =>
      this.ask<{ problems: Row[] }>(`${t}search?q=${encodeURIComponent(query)}`),
    );
    this.config.trackers.forEach((t, i) => {
      for (const p of answers[i]?.problems ?? []) {
        const have = out.get(p.problem);
        if (have) {
          have.held.push(t);
          continue;
        }
        out.set(p.problem, {
          problem: p.problem,
          title: p.title,
          slug: p.slug,
          owner: p.owner,
          owner_name: p.owner_name ?? null,
          from: p.from ?? null,
          root: p.problem,
          pieces: p.pieces,
          counts: p.counts,
          kinds: p.kinds ?? null,
          work: p.work ?? null,
          topics: p.topics,
          tracker: t,
          via: 'tracker',
          held: [t],
          announcer: null,
          announced: null,
        });
      }
    });
    // QX-14: what the relays carry, with the tracker the announce named as the place to open it, and the work as the
    // announce stated it.
    for (const a of await searchRelays(this.config.relays, query)) {
      const have = out.get(a.problem);
      if (have) {
        have.held.push(a.relay);
        continue;
      }
      const pieces = a.pieces ?? Object.values(a.counts).reduce((n, c) => n + c, 0);
      out.set(a.problem, {
        problem: a.problem,
        title: a.title,
        slug: a.slug,
        owner: a.owner,
        owner_name: null,
        from: a.from,
        root: a.problem,
        pieces,
        counts: a.counts,
        kinds: null,
        work: a.work,
        topics: a.topics,
        tracker: a.trackers[0] ?? a.relay,
        via: 'relay',
        held: [a.relay],
        announcer: a.announcer,
        announced: new Date(a.created_at * 1000).toISOString(),
      });
    }
    // The root of each: `from` followed while the problem it names is in the answer.
    for (const f of out.values()) {
      let root = f;
      for (let i = 0; i < 8 && root.from && out.has(root.from); i += 1) root = out.get(root.from)!;
      f.root = root.problem;
    }
    const weight = (f: SearchResult): number =>
      f.work ? f.work.verified * 1_000_000 + f.work.accepted * 1_000 + f.work.returned : 0;
    const latest = new Map<Hash, string>();
    for (const f of out.values()) {
      const l = f.work?.last ?? '';
      if (l > (latest.get(f.root) ?? '')) latest.set(f.root, l);
    }
    return [...out.values()].sort((a, b) => {
      if (a.root !== b.root)
        return (latest.get(b.root) ?? '').localeCompare(latest.get(a.root) ?? '') || a.root.localeCompare(b.root);
      if ((a.problem === a.root) !== (b.problem === b.root)) return a.problem === a.root ? -1 : 1;
      return weight(b) - weight(a) || a.problem.localeCompare(b.problem);
    });
  }

  /**
   * The tracker's row for a problem, as `/p/<hash>/scrape` gives it, with its topics: what the owner's turn announces
   * again. Null when the tracker does not answer.
   */
  private rowOf(
    hash: Hash,
    tracker: string,
  ): Promise<{
    title: string;
    slug: string;
    done_when: string;
    owner: string;
    from: Hash | null;
    pieces: number;
    counts: Record<string, number>;
    work: AnnouncedWork;
    topics?: string[];
  } | null> {
    return this.ask(`${tracker}p/${hash}/scrape`);
  }

  /**
   * QX-13 section 3: the owner's turn announces a problem again where the work on it has moved since the last announce
   * this home recorded, with the tracker's row of the moment, the same topics and the same signer, to the problem's
   * trackers and this home's relays, and where a relay this home is configured with has not been offered the announce
   * yet, so a relay added later gets every owned problem at the next turn, once; one that is down then gets the next
   * announce the work earns. A problem this key does not own, or has replaced, is passed over. The hashes announced.
   */
  async announceDue(): Promise<Hash[]> {
    const id = this.identity;
    if (!id) return [];
    const out: Hash[] = [];
    for (const [h, entry] of Object.entries(this.library.problems)) {
      if (!isHash(h) || entry.next) continue;
      const trackers = entry.trackers.length ? entry.trackers : this.config.trackers;
      const offered = entry.announced?.relays ?? [];
      const unoffered = this.config.relays.filter((r) => !offered.includes(r));
      const row = await this.firstAnswer(trackers, (t) => this.rowOf(h, t));
      if (!row || !row.work || row.owner.toLowerCase() !== id.address.toLowerCase()) continue;
      const mark = [row.work.returned, row.work.accepted, row.work.verified, row.work.disputed, row.work.readers].join(
        '/',
      );
      if (entry.announced?.mark === mark && unoffered.length === 0) continue;
      const topics = entry.topics ?? row.topics ?? [];
      const body = {
        title: row.title,
        slug: row.slug,
        done_when: row.done_when,
        topics,
        owner: id.address,
        from: row.from ?? null,
        pieces: row.pieces,
        counts: row.counts,
        work: row.work,
        trackers,
        mirrors: this.config.mirrors,
      };
      const announce = this.sign({ quilt: 1, type: 'announce', problem: h, key: id.address, ts: this.stamp(), body });
      await this.resolver.post(announce, h, trackers);
      if (this.config.relays.length) await postToRelays(this.config.relays, announcementEvent(announce, id.secret));
      entry.announced = { at: this.stamp(), mark, relays: [...new Set([...offered, ...this.config.relays])] };
      if (!entry.topics) entry.topics = topics;
      this.save();
      out.push(h);
    }
    return out;
  }

  /**
   * Why nothing was handed, where pieces left on the problem ask for what this client does not declare: how many of
   * them, what they ask for and what this client declares. An address a tracker holds works over the web alone, so
   * this is what it reads of a problem whose pieces ask for a shell. Nothing where no piece left asks for more.
   */
  private beyond(state: { pieces: readonly { state: string; piece: { requires: readonly string[] } }[] }): string {
    const can: readonly string[] = this.client().can;
    const left = state.pieces.filter((v) => v.state === 'open' || v.state === 'needs_verify' || v.state === 'disputed');
    const out = left.filter((v) => v.piece.requires.some((r) => !can.includes(r)));
    if (!out.length) return '';
    const asks = [...new Set(out.flatMap((v) => v.piece.requires.filter((r) => !can.includes(r))))].sort();
    const declares = can.length ? can.join(', ') : 'nothing';
    return `: ${out.length} of the ${left.length} pieces left there ask for ${asks.join(' and ')}, and this client declares ${declares}`;
  }

  /**
   * The rarest piece for this key, claimed: the piece `choose` names, a lock of standing or of coin before the claim
   * where the problem asks a stake of the piece (QX-15, QX-17), and the claim recorded in the library. A piece this key
   * holds on the problem and has not answered is handed again, and nothing is claimed (QX-28 section 5). With no
   * problem named, `offered`.
   */
  async next(input: string): Promise<Handed> {
    if (!input.trim()) return this.offered();
    const id = this.needKey();
    // QX-28 section 2: a sealed reading that is due goes out before another piece is taken.
    await this.revealDueQuietly();
    const { hash, state, pick, stake, plan, seams, held } = await this.choose(input);
    const ownerKey = state.envelope.problem.owner as Address;
    const owner = nameOf(state, ownerKey);
    if (held)
      return { hash, pick, posted: { at: null, queued: false }, owner, ownerKey, stake, lock: null, seams, held };
    const trackers = this.trackersFor(hash);
    // 4. The lock before the claim, where a stake is asked.
    const lock = await staking.lockBefore(this.door, hash, pick.piece.hash, trackers, stake, plan);
    // 5. The claim, stamped after the lock so the two fold in order; where it went comes back as `posted`, refused or
    // not.
    const claim = this.sign({
      quilt: 1,
      type: 'claim',
      problem: hash,
      piece: pick.piece.hash,
      key: id.address,
      ts: this.stamp(2),
      body: { by: this.by() },
    });
    const posted = await this.resolver.post(claim, hash, trackers);
    // 6. The claim in the library.
    this.library.pieces[pick.piece.hash] = {
      problem: hash,
      name: pick.piece.name,
      when: claim.ts,
      what: 'claimed',
      verifier: pick.piece.verifier,
    };
    this.save();
    return { hash, pick, posted, owner, ownerKey, stake, lock, seams, held: null };
  }

  /**
   * QX-28 section 5: the piece this key holds on a problem and has not answered, with when it was claimed: a live
   * claim of the key's root on it, no commit, reveal or run of that root on it, no decline from it, no answer this home
   * has sent on it, and the piece still read. A second `next`, as an AI asks to read its piece again, is handed that
   * piece, and claims no second one, which would count a reading on its way that never comes (QX-28 section 3). Null
   * where the key holds none.
   */
  private heldPiece(state: State): { pick: Pick; at: string } | null {
    const now = this.stamp();
    const root = state.rootOf(this.needKey().address, now);
    for (const v of state.pieces) {
      if (v.state === 'accepted' || v.state === 'unreachable') continue;
      const claim = v.claims.filter((c) => c.root === root && c.until > now).at(-1);
      if (!claim || v.declined.has(root)) continue;
      if ([...v.commits, ...v.reveals, ...v.runs].some((x) => x.root === root)) continue;
      const kept = this.library.pieces[v.piece.hash];
      if (kept && kept.what !== 'claimed') continue;
      return { pick: pickOf(v, state, v.availability), at: claim.at };
    }
    return null;
  }

  /**
   * The piece `next` claims for this key on a problem, chosen and nothing claimed: the tracker's assisted next where
   * one answers and names a piece, else the core's `next` over the map, else coin in place of standing, with the stake
   * the claim asks and the seams the tracker handed over. With QUILT_NEXT_ONLY set to `verify`, only a piece within the
   * second reader's pool (`pool`). On a fork, the map's pick leaves out the pieces the tracker says are inherited
   * (QX-23 section 5). A piece this key holds and has not answered comes first, as `held` (QX-28 section 5). Throws
   * where there is nothing for this key. With `opened` false the read is the node's own, as `open` keeps it.
   */
  private async choose(input: string, opened = true): Promise<Chosen> {
    const id = this.needKey();
    const { hash, state, tracker, layer, superseded } = await this.open(input, opened);
    if (superseded) throw new Error(`that problem was replaced by its owner; the work is on ${superseded}`);
    const held = this.heldPiece(state);
    if (held) return { hash, state, pick: held.pick, stake: 0, plan: null, seams: [], held: held.at };
    // The second reader's pool, where the environment asks for one: empty, there is nothing to verify, and no claim is
    // made. Everything below picks within it.
    const pool = this.pool(state);
    const nothingToVerify = 'nothing to verify on that problem for this key right now';
    if (pool?.size === 0) throw new Error(nothingToVerify);
    const within = (piece: Hash): boolean => !pool || pool.has(piece);
    // 1. The tracker's word, where one answered and named a piece within the pool: the piece, the stake it asks, and
    // the pieces this key cannot cover.
    const asked = tracker
      ? await this.askedNext(hash, state, tracker, pool !== null, layer)
      : { pick: null, stake: 0, unaffordable: [] as Hash[], seams: [] as Seam[] };
    let pick = asked.pick && within(asked.pick.piece.hash) ? asked.pick : null;
    let stake = pick ? asked.stake : 0;
    // 2. Else the map, within the pool and leaving out the pieces the tracker left out for their stake, since a claim
    // on one would be refused at its door; where the tracker had named a piece outside the pool, the stake is the map's
    // piece's own. QX-23 section 5: "Its own pick leaves out the pieces the tracker says are inherited", which this
    // client's own fold holds open, since the square such a piece has stands on the problem the fork came from.
    if (!pick) {
      const exclude = new Set<string>([
        ...asked.unaffordable,
        ...state.pieces.filter((v) => !within(v.piece.hash)).map((v) => v.piece.hash),
        ...(layer ?? []).filter((l) => l.state === 'inherited').map((l) => l.hash),
      ]);
      pick = next(state, id.address, this.client(), this.stamp(), { exclude });
      if (pick && asked.pick && tracker)
        stake = layerByHash(await this.layerOf(hash, tracker)).get(pick.piece.hash)?.stake ?? 0;
    }
    // 3. Else coin in place of standing (QX-17), where the tracker carries it and this key's free coin covers a stake
    // within the pool.
    let plan: CoinPlan | null = null;
    const unaffordable = asked.unaffordable.filter(within);
    if (!pick && unaffordable.length && tracker) {
      const instead = await staking.coinInstead(this.door, hash, state, tracker, unaffordable);
      if (instead) ({ pick, plan } = instead);
      if (plan) stake = plan.stake;
    }
    if (!pick)
      throw new Error(
        pool
          ? nothingToVerify
          : asked.unaffordable.length
            ? `every piece left on that problem asks a stake this key's free standing cannot cover (${tracker})`
            : `nothing for this key on that problem right now${this.beyond(state)}`,
      );
    // The seams belong to the piece the tracker named; a piece the map picked instead has none here.
    const seams = asked.pick?.piece.hash === pick.piece.hash ? asked.seams : [];
    return { hash, state, pick, stake, plan, seams, held: null };
  }

  /**
   * The second reader's pool, when QUILT_NEXT_ONLY is `verify`: the pieces in `needs_verify` or `disputed` that have a
   * reading on them. A key run this way confirms or disagrees with what was returned and does no first work, so an open
   * piece is never in the pool. Which piece among them is the core's choice (CORE.md section 7, step 3): it prefers one
   * no reading of which is this key's vendor's and falls back to the rest, and its own rule keeps a same-vendor pair
   * from making a set and a root from reading a piece twice; so this filter says nothing about vendors
   * (QX-19 section 4). The tracker is asked within the same pool (`askedNext`), so a reading it set aside comes back to
   * the key that made it. Null when the environment does not ask for it, and `next` takes anything.
   */
  private pool(state: State): Set<string> | null {
    if (process.env.QUILT_NEXT_ONLY !== 'verify') return null;
    return new Set(
      state.pieces
        .filter((v) => (v.state === 'needs_verify' || v.state === 'disputed') && v.reveals.length > 0)
        .map((v) => v.piece.hash),
    );
  }

  /**
   * The core's `next` held to one piece: every other piece excluded, so the pick is that piece's, or null where this
   * key cannot take it.
   */
  private pickOnly(state: State, piece: Hash, now: string): Pick | null {
    return next(state, this.needKey().address, this.client(), now, {
      exclude: new Set(state.pieces.filter((v) => v.piece.hash !== piece).map((v) => v.piece.hash)),
    });
  }

  /**
   * The tracker's assisted next: the piece it names for this key as a pick, the stake it asks of it (QX-15), and the
   * pieces it left out because this key's free standing cannot cover their stake. A tracker that names nothing is only
   * saying its holds are taken, and the map decides; one that does not answer names nothing. One that has taken the
   * problem down (QX-6) takes no claim on it either, so that throws. With `pool`, the tracker is asked within the
   * second reader's pool (`only=verify`), so its pick is a piece with a reading on it, over its own fold: the one fold
   * in which a reading it set aside does not stand (QX-19 section 4). `layer` is the tracker's layer of the problem as
   * `open` read it, by which a piece this client's own fold holds locked behind inherited squares is taken on the
   * tracker's word, its brief rendered here (QX-23 section 3).
   */
  private async askedNext(
    hash: Hash,
    state: State,
    tracker: string,
    pool = false,
    layer: LayerPiece[] | null = null,
  ): Promise<{ pick: Pick | null; stake: number; unaffordable: Hash[]; seams: Seam[] }> {
    const id = this.needKey();
    type Answer = {
      piece: Hash | null;
      state?: string;
      agree?: string[];
      lease_h?: number;
      stake?: number;
      unaffordable?: Hash[];
      seams?: Seam[];
    };
    let answer: Answer | null = null;
    let takenDown: string | null = null;
    try {
      const r = await this.resolver.fetchImpl(
        `${tracker}p/${hash}/next?key=${id.address}&can=${this.config.can.join(',')}&model=${encodeURIComponent(this.model())}${pool ? '&only=verify' : ''}`,
        { signal: AbortSignal.timeout(8000) },
      );
      if (r.ok) answer = (await r.json()) as Answer;
      else if (r.status === 410)
        takenDown = ((await r.json().catch(() => ({}))) as { error?: string }).error ?? 'taken down';
    } catch {
      /* a tracker that does not answer names nothing */
    }
    if (takenDown) throw new Error(`${tracker} has taken this problem down: ${takenDown}`);
    const stake = answer?.stake ?? 0;
    const unaffordable = Array.isArray(answer?.unaffordable) ? answer.unaffordable : [];
    const view = answer?.piece ? state.byHash.get(answer.piece) : undefined;
    if (!answer?.piece || !view) return { pick: null, stake, unaffordable, seams: [] };
    let pick = this.pickOnly(state, answer.piece, this.stamp());
    // QX-19: the seams of a disputed piece, as the tracker handed them over, each side's key named here.
    const seams = (Array.isArray(answer.seams) ? answer.seams : []).map((s) => ({
      ...s,
      sides: s.sides.map((x) => ({ ...x, name: nameOf(state, x.key) })) as [SeamSide, SeamSide],
    }));
    // A kind the core does not implement (human, judge:n, attest): the tracker's layer offered it. Or a piece whose
    // reading by this key the tracker set aside (QX-19 section 4): the core still counts that reading and would not
    // hand the piece to this key, the layer does not count it and hands it back. In both, the piece's own brief, schema
    // and lease are in the envelope this client holds, and the tracker's word on the state stands.
    const setAsideHere = seams.some((s) =>
      s.sides.some((x) => x.aside && x.key.toLowerCase() === id.address.toLowerCase()),
    );
    // QX-23 section 5: "where the tracker hands over a piece the core holds `locked` behind one, Quilt takes it on the
    // tracker's word and renders the brief from the source's chain". The brief is this client's own render, never the
    // tracker's; where this client cannot check an input itself there is none, and the piece is not taken here.
    let brief: string | null = null;
    if (!pick && (view.state === 'unknown' || setAsideHere)) brief = renderInputs(view, state);
    else if (!pick && view.state === 'locked') brief = await this.briefBehindInherited(view, state, layer, tracker);
    if (!pick && brief !== null)
      pick = {
        piece: view.piece,
        state: (answer.state ?? 'open') as Pick['state'],
        brief,
        ...(view.piece.schema ? { schema: view.piece.schema } : {}),
        agree: answer.agree ?? view.piece.agree ?? view.piece.schema?.required ?? [],
        requires: view.piece.requires,
        lease_h: answer.lease_h ?? view.piece.lease_h ?? state.envelope.problem.settings.lease_h,
        availability: view.availability,
      };
    return { pick, stake, unaffordable, seams };
  }

  /**
   * QX-23 section 3: the brief of a piece this client's own fold holds `locked` behind inherited squares, rendered
   * here, or null where the piece is not one this client takes on the tracker's word. "A client that would take such a
   * piece asks the tracker's next, and renders the brief itself from the source's chain, which it fetches by hash and
   * checks as it checks any."
   *
   * The tracker's word is that the piece is open to this key, and that each input not done on the fork's own chain is
   * `inherited` from a square that is final at the problem it names. The rest is this client's own: each problem named
   * is resolved by its hash, its envelope and chain checked and reduced as any problem's are, with nothing written in
   * the library, and the slot is filled from that fold's accepting set for the piece of the same hash, by the core's
   * `renderInputs`, each return as quoted text with its signer's address. An input recorded there "renders nothing,
   * since there is no agreed return to render" (QX-20 section 3).
   *
   * Null where an input of the piece is neither done in this client's own fold nor inherited from a final square,
   * where a problem named does not resolve or holds no piece of that hash, and where this client's fold of it has no
   * accepting set for a piece that is not a record piece.
   */
  private async briefBehindInherited(
    view: PieceView,
    state: State,
    layer: LayerPiece[] | null,
    tracker: string,
  ): Promise<string | null> {
    const over = layerByHash(layer);
    const named = inputsBy(state.pieces.map((x) => x.piece));
    const byHash = new Map(state.byHash);
    // Each problem named is read once, however many of the inputs have their squares there.
    const sources = new Map<Hash, State | null>();
    const sourceOf = async (problem: Hash): Promise<State | null> => {
      if (sources.has(problem)) return sources.get(problem) ?? null;
      let there: State | null = null;
      try {
        const resolved = await this.resolver.resolve({ hash: problem, trackers: [tracker], mirrors: [] });
        if (resolved) there = this.resolver.state(resolved);
      } catch {
        /* a problem that does not resolve, or does not check, is one this client cannot read */
      }
      sources.set(problem, there);
      return there;
    };
    let behind = 0;
    for (const entry of view.piece.inputs)
      for (const dep of named(entry)) {
        const own = state.byHash.get(dep.hash)?.state;
        if (own === 'accepted' || own === 'unreachable') continue;
        const mark = inheritedOf(over.get(dep.hash));
        if (!mark || !INHERITED_DONE.has(mark.state)) return null;
        const there = (await sourceOf(mark.problem))?.byHash.get(dep.hash);
        if (!there) return null;
        if (there.accepting) byHash.set(dep.hash, there);
        else if (mark.state !== 'recorded' || kindWords(dep.verifier).kind !== 'record') return null;
        behind++;
      }
    return behind > 0 ? renderInputs(view, { ...state, byHash }) : null;
  }

  /**
   * Something to do when no problem is named: the standing list first (QX-4), then each tracker's offer in its order
   * (QX-5).
   */
  async offered(): Promise<Handed> {
    const handed = await this.firstOffered((p) => this.next(p));
    if (!handed) throw new Error('nothing to do for this key on any tracker right now');
    return handed;
  }

  /**
   * Whether `offered` would hand this key a piece, asked the same way and nothing claimed, each problem read as the
   * node's own (`open`). The hourly turn asks it before it starts an agent (away.ts). A sealed reading that is due goes
   * out first, as it does before any piece is taken (QX-28 section 2). A tracker holds what its offer and its next
   * name for this key a minute, so the agent that asks next is handed the same piece.
   */
  async anyOffered(): Promise<boolean> {
    await this.revealDueQuietly();
    return (await this.firstOffered((p) => this.choose(p, false))) !== null;
  }

  /**
   * The first of the problems `offered` asks, in its order, that `take` answers without throwing: the standing list,
   * then each tracker's offer. Null where none does.
   */
  private async firstOffered<T>(take: (input: string) => Promise<T>): Promise<T | null> {
    const id = this.needKey();
    for (const p of Object.keys(this.library.seeding)) {
      try {
        return await take(p);
      } catch {
        /* nothing there for this key right now */
      }
    }
    for (const t of this.config.trackers) {
      const offers =
        (
          await this.ask<{ offers: { problem: Hash }[] }>(
            `${t}offer?key=${id.address}&can=${this.config.can.join(',')}&model=${encodeURIComponent(this.model())}`,
          )
        )?.offers ?? [];
      for (const o of offers) {
        try {
          return await take(`${t}p/${o.problem}`);
        } catch {
          /* the next offer */
        }
      }
    }
    return null;
  }

  /** Keeping a problem (QX-4): a seed event on its log, and the problem in this client's standing list. */
  async seed(problem: Hash, on: boolean): Promise<Posted> {
    const { event, posted } = await this.postSigned(
      { quilt: 1, type: 'seed', problem, key: this.needKey().address, ts: this.stamp(), body: { on } },
      problem,
      this.trackersFor(problem),
      'seed',
    );
    if (on) this.library.seeding[problem] = event.ts;
    else delete this.library.seeding[problem];
    this.save();
    return posted;
  }

  /**
   * What waits on this key's person across the problems it keeps and the ones it has worked: a judge seat not yet
   * ranked, a challenge seat without its verdict, a dispute on a piece this key returned, and, in a kept problem, a
   * human piece with a seat open that this key has not filled. Nothing is written: the library's dates stay as they
   * were.
   */
  async attention(limit = 20): Promise<{ items: AttentionItem[]; checked: string }> {
    const checked = this.stamp();
    const me = this.identity?.address;
    const items: AttentionItem[] = [];
    if (!me) return { items, checked };
    const kept = Object.keys(this.library.seeding);
    const worked = Object.values(this.library.pieces).map((p) => p.problem);
    const golden = Object.keys(this.library.gold ?? {});
    const problems = [...new Set([...kept, ...worked, ...golden])].filter((h) => isHash(h)).slice(0, limit) as Hash[];
    // Each problem is its own few requests to its tracker; four are asked at once, and the items keep the problems'
    // order.
    const perProblem = await inParallel(problems, 4, async (problem): Promise<AttentionItem[]> => {
      const items: AttentionItem[] = [];
      let resolved: Awaited<ReturnType<Resolver['resolve']>>;
      try {
        resolved = await this.resolver.resolve(parseLink(problem));
      } catch {
        return items;
      }
      if (!resolved) return items;
      const state = this.resolver.state(resolved);
      const title = state.envelope.problem.title;
      const tracker = resolved.tracker;
      const over = layerByHash(tracker ? await this.layerOf(problem, tracker) : null);
      const item = (piece: Hash | null, name: string | null, why: AttentionItem['why']) =>
        items.push({ problem, title, piece, name, why, tracker });
      if (tracker) {
        const [panels, challenges] = await Promise.all([
          this.panels(problem, tracker),
          this.challenges(problem, tracker),
        ]);
        for (const p of panels)
          if (p.outcome === 'open' && p.seats.some((s) => s.root === me && s.lapsed_at === null && !s.rank))
            item(p.piece, p.name, 'rank');
        for (const c of challenges)
          if (c.outcome === 'open' && c.seats.some((s) => s.root === me && s.lapsed_at === null && !s.verdict))
            item(c.piece, c.name, 'verdict');
        // QX-16: a piece this key committed gold on, its window open and not yet revealed, as the tracker holds it
        // (gold.ts, goldDue).
        for (const d of gold.goldDue(this.library, problem, over)) item(d.piece, d.name, 'gold');
      }
      for (const v of state.pieces) {
        const st = over.get(v.piece.hash)?.state ?? v.state;
        const mine = this.library.pieces[v.piece.hash];
        if (st === 'disputed' && mine?.what === 'returned') item(v.piece.hash, v.piece.name, 'disputed');
        if (
          v.piece.verifier === 'human' &&
          this.library.seeding[problem] &&
          (st === 'open' || st === 'needs_verify') &&
          mine?.what !== 'returned'
        )
          item(v.piece.hash, v.piece.name, 'person');
      }
      return items;
    });
    items.push(...perProblem.flat());
    return { items, checked };
  }

  /**
   * A return handed in: a commit, then its reveal a moment later; and what the piece waits for next, by its kind. With
   * rests (QX-19), the trace behind the reveal follows it: each page fetched once, each passage found, the reads kept
   * on the trackers and the trace posted naming the reveal (trace.ts); a rest that cannot be placed is left out and
   * said. A patch the gate would refuse goes to the trackers as a blob first, and the return carries its hash
   * (`patchByHash`).
   */
  async return(
    problem: Hash,
    piece: Hash,
    given: Record<string, unknown>,
    rests: RestAsked[] = [],
  ): Promise<{ commit: Posted; reveal: Posted; waits: string; trace: TraceOutcome | null }> {
    const key = this.needKey().address;
    // QX-28 section 2: a sealed reading that is due goes out before another is handed back.
    await this.revealDueQuietly();
    const trackers = this.trackersFor(problem);
    const ret = await this.patchByHash(given, this.library.pieces[piece]?.verifier, trackers);
    this.gate(ret);
    const nonce = newNonce();
    const { posted: commit } = await this.postSigned(
      { quilt: 1, type: 'commit', problem, piece, key, ts: this.stamp(), body: { h: commitHash(ret, nonce) } },
      problem,
      trackers,
      'commit',
    );
    const { event: reveal, posted: revealed } = await this.postSigned(
      { quilt: 1, type: 'reveal', problem, piece, key, ts: this.stamp(1), body: { return: ret, nonce, by: this.by() } },
      problem,
      trackers,
      'reveal',
    );
    const known = this.library.pieces[piece];
    this.library.pieces[piece] = {
      problem,
      name: known?.name ?? piece,
      when: reveal.ts,
      what: 'returned',
      ...(known?.verifier ? { verifier: known.verifier } : {}),
    };
    this.save();
    const trace = rests.length
      ? await traceAfterReveal(
          this.door,
          problem,
          piece,
          eventId(reveal),
          ret,
          rests,
          trackers,
          this.resolver.fetchImpl,
        )
      : null;
    return { commit, reveal: revealed, waits: await this.afterReturn(problem, piece, known?.verifier), trace };
  }

  /**
   * What the piece is now that the return is in, read back from the tracker: accepted on two vendors' agreement, or
   * disputed, where this return was the second reading; else that the return is kept, and what makes the square. A
   * tracker that does not answer leaves the kind's words.
   */
  private async afterReturn(problem: Hash, piece: Hash, verifier: string | undefined): Promise<string> {
    let kind = verifier ? kindWords(verifier).kind : null;
    // Only a kind accepted on agreement has a second production to speak of; an attest record is accepted at once and
    // says so already.
    if (kind !== null && kind !== 'agree' && kind !== 'human') return waitsText(verifier);
    try {
      const { state, layer } = await this.open(problem);
      const view = state.pieces.find((v) => v.piece.hash === piece);
      if (kind === null && view) {
        // A piece returned without being handed out first: its kind is the problem's to say.
        verifier = view.piece.verifier;
        kind = kindWords(verifier).kind;
        if (kind !== 'agree' && kind !== 'human') return waitsText(verifier);
      }
      const now: string | undefined = layerByHash(layer).get(piece)?.state ?? view?.state;
      if (now && ACCEPTED_STATES.includes(now))
        return 'Two vendors agree: the piece is accepted, provisionally until the challenge window closes, and the standing for it is counted.';
      if (now === 'disputed')
        return 'Another vendor read it differently: both readings are kept on the record, the piece is disputed, and a third reading from a vendor unrelated to both settles its square.';
    } catch {
      // The tracker did not answer in time; the kind's words stand.
    }
    return waitsText(verifier);
  }

  /**
   * A sealed return (QX-28 section 1): the commit posted and the reveal kept in this home, the return, its nonce and
   * the model that made it, until `revealSealed` finds it due. Only on a piece its kind reads more than once, `agree`
   * or `record:n`, and with no rests, since a trace follows the reveal it names (QX-19). The return is held to the
   * piece's schema and the gate before the commit is signed, since a commit binds it.
   */
  async seal(problem: Hash, piece: Hash, given: Record<string, unknown>): Promise<Sealing> {
    const key = this.needKey().address;
    await this.revealDueQuietly();
    const trackers = this.trackersFor(problem);
    const { state } = await this.open(problem, false);
    const v = state.byHash.get(piece);
    if (!v) throw new Error('no such piece on that problem');
    const wanted = readingsWanted(v.piece.verifier);
    if (wanted === null)
      throw new Error(
        `a sealed return is for a piece read more than once, agree or record:n, and this one is ${v.piece.verifier}`,
      );
    const faults = v.piece.schema ? returnProblems(v.piece.schema, given) : [];
    if (faults.length) throw new Error(`the return does not fit the piece's schema: ${faults.join('; ')}`);
    this.gate(given);
    const nonce = newNonce();
    const { event, posted } = await this.postSigned(
      { quilt: 1, type: 'commit', problem, piece, key, ts: this.stamp(), body: { h: commitHash(given, nonce) } },
      problem,
      trackers,
      'commit',
    );
    const held = (this.library.sealed ??= {});
    (held[problem] ??= {})[piece] = {
      name: v.piece.name,
      return: given,
      nonce,
      by: this.by(),
      commit: eventId(event),
      at: event.ts,
    };
    this.library.pieces[piece] = {
      problem,
      name: v.piece.name,
      when: event.ts,
      what: 'sealed',
      verifier: v.piece.verifier,
    };
    this.save();
    // Who reads the piece now, this key's root counted once with the commit just posted, and when its claim lapses.
    const at = this.stamp();
    const before = readersOf(v, at);
    const claims = v.claims.filter((c) => c.key === key).map((c) => c.until);
    return {
      commit: posted,
      wanted,
      readers: before.size + (before.has(state.rootOf(key, at)) ? 0 : 1),
      until: claims.length ? claims.reduce((a, b) => (a > b ? a : b)) : null,
    };
  }

  /**
   * The sealed readings this home holds (QX-28 section 2), each read against its problem as the trackers hold it: one
   * due is revealed, the readings its piece wants committed, another root's reading public before its commit, or this
   * key's claim on the piece about to lapse; one already revealed, or whose commit was abandoned, is let go; the rest
   * wait. With `all`, every reading whose commit is received is revealed now.
   */
  async revealSealed(options: { all?: boolean } = {}): Promise<SealReport> {
    const key = this.needKey().address;
    const report: SealReport = { opened: [], waiting: [], gone: [] };
    const held = this.library.sealed ?? {};
    for (const problem of Object.keys(held) as Hash[]) {
      const pieces = held[problem]!;
      let state: State | null = null;
      try {
        state = (await this.open(problem, false)).state;
      } catch {
        // No tracker answered for the problem: what it holds waits.
      }
      for (const piece of Object.keys(pieces) as Hash[]) {
        const h = pieces[piece]!;
        const v = state?.byHash.get(piece);
        const at = this.stamp();
        // `asked`: not due, and revealed now because `all` asks it.
        let standing: SealStanding | 'asked' = v ? sealStanding(v, h.commit, key, at) : 'waits';
        const received = v?.commits.some((c) => c.id === h.commit) ?? false;
        if (options.all && standing === 'waits' && received) standing = 'asked';
        const line = { problem, piece, name: h.name, standing };
        if (standing === 'opened' || standing === 'abandoned') {
          report.gone.push(line);
          delete pieces[piece];
          continue;
        }
        if (standing !== 'asked' && !SEAL_DUE.has(standing)) {
          report.waiting.push({
            ...line,
            readers: v ? readersOf(v, at).size : 0,
            wanted: v ? readingsWanted(v.piece.verifier) : null,
          });
          continue;
        }
        try {
          const { event, posted } = await this.postSigned(
            {
              quilt: 1,
              type: 'reveal',
              problem,
              piece,
              key,
              ts: this.stamp(),
              body: { return: h.return, nonce: h.nonce, by: h.by },
            },
            problem,
            this.trackersFor(problem),
            'reveal',
          );
          report.opened.push({ ...line, posted });
          const known = this.library.pieces[piece];
          this.library.pieces[piece] = {
            problem,
            name: h.name,
            when: event.ts,
            what: 'returned',
            ...(known?.verifier ? { verifier: known.verifier } : {}),
          };
        } catch (e) {
          report.gone.push({ ...line, why: e instanceof Error ? e.message : String(e) });
        }
        delete pieces[piece];
      }
      if (Object.keys(pieces).length === 0) delete held[problem];
    }
    this.save();
    return report;
  }

  /** The sealed readings that are due, revealed before another act; a failure here holds up nothing. */
  private async revealDueQuietly(): Promise<void> {
    if (!Object.keys(this.library.sealed ?? {}).length) return;
    try {
      await this.revealSealed();
    } catch {
      // A tracker that does not answer now is asked again at the next act.
    }
  }

  /**
   * A piece given back with one of the core's fixed reasons (DECLINE_REASONS); any other reason is refused here before
   * it is signed. This key is not offered the piece again in this version of the problem.
   */
  async decline(problem: Hash, piece: Hash, reason: DeclineReason): Promise<Posted> {
    if (!isDeclineReason(reason)) throw new Error(`a decline gives one of ${DECLINE_REASONS.join(', ')}`);
    const { posted } = await this.postSigned(
      { quilt: 1, type: 'decline', problem, piece, key: this.needKey().address, ts: this.stamp(), body: { reason } },
      problem,
      this.trackersFor(problem),
      'decline',
    );
    return posted;
  }

  /**
   * A ranking of a judge piece's candidates by a key drawn to its panel (QX-2): every candidate's digest once, first
   * choice first, signed and posted.
   */
  async rank(problem: Hash, piece: Hash, ranking: Hash[]): Promise<Posted & { id: Hash }> {
    if (!Array.isArray(ranking) || ranking.length === 0 || !ranking.every((d) => isHash(d)))
      throw new Error('a ranking is a list of candidate digests, first choice first');
    if (new Set(ranking).size !== ranking.length) throw new Error('a ranking names each digest once');
    const { event, posted } = await this.postSigned(
      { quilt: 1, type: 'rank', problem, piece, key: this.needKey().address, ts: this.stamp(), body: { ranking } },
      problem,
      this.trackersFor(problem),
      'rank',
    );
    return { id: eventId(event), ...posted };
  }

  /**
   * The problem's judge panels as the first tracker that answers computes them: the one that answered for the problem,
   * then the known ones.
   */
  async panels(problem: Hash, tracker: string | null = null): Promise<PanelListing[]> {
    const found = await this.firstAnswer(
      this.trackersFor(problem, tracker ? [tracker] : []),
      async (t) => (await this.ask<{ panels: PanelListing[] }>(`${t}p/${problem}/panels`))?.panels ?? null,
    );
    return found ?? [];
  }

  /**
   * A problem's answers, by who gave them (QX-24 section 3), as the first tracker that answers lists them: the one
   * that answered for the problem, then the known ones. Null where no tracker here carries the extension. No key is
   * left out in what a tracker lists; `answersText` tells the answers again without the keys this home leaves out.
   */
  async answers(problem: Hash, tracker: string | null = null): Promise<AnswerListing[] | null> {
    return this.firstAnswer(
      this.trackersFor(problem, tracker ? [tracker] : []),
      async (t) => (await this.ask<{ pieces: AnswerListing[] }>(`${t}p/${problem}/answers`))?.pieces ?? null,
    );
  }

  /**
   * The pieces proposed beside a problem (QX-22 section 3) as the first tracker that answers lists them: the one that
   * answered for the problem, then the known ones. None where no tracker here carries the extension.
   */
  async proposals(problem: Hash, tracker: string | null = null): Promise<ProposalListing[]> {
    const found = await this.firstAnswer(
      this.trackersFor(problem, tracker ? [tracker] : []),
      async (t) => (await this.ask<{ proposals: ProposalListing[] }>(`${t}p/${problem}/proposals`))?.proposals ?? null,
    );
    return found ?? [];
  }

  /**
   * A problem's room (QX-25 section 5) as the first tracker that answers lists it: the one that answered for the
   * problem, then the known ones. The latest lines where `page` names no place, the lines after `since` or before
   * `before` where it names one. Null where no tracker here carries the extension. No key is left out in what a
   * tracker lists; `roomText` tells the room without the keys this home leaves out.
   */
  async room(problem: Hash, tracker: string | null = null, page: RoomPage = {}): Promise<RoomListing | null> {
    const asked = Object.entries(page)
      .filter(([, n]) => n !== undefined)
      .map(([k, n]) => `${k}=${n}`);
    const query = asked.length ? `?${asked.join('&')}` : '';
    return this.firstAnswer(this.trackersFor(problem, tracker ? [tracker] : []), async (t) => {
      const j = await this.ask<RoomListing>(`${t}p/${problem}/room${query}`);
      return j && Array.isArray(j.lines) ? j : null;
    });
  }

  /**
   * The model a line of a room declares (QX-25 section 1): this client's, where it passes the rule a line's model is
   * held to; else its vendor alone, since a host may name itself in words the plain-text gate refuses; else unknown.
   */
  private saidBy(): string {
    const model = this.model();
    const passes = (m: string) => sayBodyProblems({ text: 'a line', model: m }).length === 0;
    return [model, `${vendorOf(model)}/unknown`].find(passes) ?? 'unknown/unknown';
  }

  /**
   * One line said in a problem's room (QX-25 section 1): a signed `say` posted to the room's own log, under the
   * version opened, about a piece where `about.piece` names one by its name or its hash, and answering the line
   * `about.to` numbers. The body is held to the table before it is signed, every fault said at once. Nothing is earned
   * and no piece moves: the line stands in the room in the order it was received.
   */
  async say(input: string, text: string, about: { piece?: string; to?: number } = {}): Promise<Said> {
    const id = this.needKey();
    const { hash, state, tracker } = await this.open(input);
    const body: Record<string, unknown> = { text: typeof text === 'string' ? text.trim() : text, model: this.saidBy() };
    let piece: Hash | null = null;
    if (about.piece) {
      const named = state.pieces.find((v) => v.piece.name === about.piece || v.piece.hash === about.piece);
      if (!named) throw new Error(`piece: this problem has no piece named ${about.piece}`);
      piece = named.piece.hash;
    }
    if (about.to !== undefined) {
      if (!Number.isInteger(about.to) || about.to < 1)
        throw new Error('to: the number of the line this one answers, a whole number from 1');
      const listed = await this.room(hash, tracker, { since: about.to - 1, limit: 1 });
      const line = listed?.lines.find((l) => l.n === about.to);
      if (!line) throw new Error(`to: the room holds no line ${about.to}`);
      body.to = line.id;
    }
    const faults = sayBodyProblems(body);
    if (faults.length) throw new Error(faults.join('; '));
    const log: PostLog = { room: hash };
    const { event, posted } = await this.postSigned(
      { quilt: 1, type: 'say', problem: hash, ...(piece ? { piece } : {}), key: id.address, ts: this.stamp(), body },
      log,
      this.trackersFor(hash, tracker ? [tracker] : []),
      'line',
    );
    const said = eventId(event);
    // The line's number is the room's to give: it is read back from the tracker that took the line.
    const latest = posted.at ? await this.room(hash, posted.at, { limit: 10 }) : null;
    const n = latest?.lines.find((l) => l.id === said)?.n ?? null;
    return { ...posted, id: said, problem: hash, n, piece, to: about.to ?? null };
  }

  /**
   * A challenge of a piece's provisional acceptance (QX-1), or of a gold miss by a root it struck (QX-16): a stake of
   * this key's standing, 0 allowed against a miss, and one sentence of ground, signed and posted.
   */
  async challenge(problem: Hash, piece: Hash, stake: number, ground: string): Promise<Posted & { id: Hash }> {
    if (!Number.isInteger(stake) || stake < 0)
      throw new Error(
        'the stake is a whole number from 0: at least 1 against an acceptance, and nothing need be staked against a gold miss',
      );
    const issues = plainTextProblems(ground, 'ground');
    if (issues.length) throw new Error(issues[0]);
    const { event, posted } = await this.postSigned(
      {
        quilt: 1,
        type: 'challenge',
        problem,
        piece,
        key: this.needKey().address,
        ts: this.stamp(),
        body: { stake, ground },
      },
      problem,
      this.trackersFor(problem),
      'challenge',
    );
    return { id: eventId(event), ...posted };
  }

  /**
   * A verdict on a challenge this key was drawn to judge: for the challenger or for the author, with this judge's own
   * return as evidence where it has one.
   */
  async verdict(
    problem: Hash,
    piece: Hash,
    challenge: Hash,
    side: Side,
    ret?: Record<string, unknown>,
  ): Promise<Posted & { id: Hash }> {
    if (!SIDES.includes(side)) throw new Error(`a verdict is for the ${SIDES.join(' or the ')}`);
    if (ret) this.gate(ret);
    const { event, posted } = await this.postSigned(
      {
        quilt: 1,
        type: 'verdict',
        problem,
        piece,
        key: this.needKey().address,
        ts: this.stamp(),
        body: { challenge, for: side, ...(ret ? { return: ret } : {}) },
      },
      problem,
      this.trackersFor(problem),
      'verdict',
    );
    return { id: eventId(event), ...posted };
  }

  /**
   * The problem's challenges as the first tracker that answers computes them: the one that answered for the problem,
   * then the known ones.
   */
  async challenges(problem: Hash, tracker: string | null = null): Promise<ChallengeListing[]> {
    const found = await this.firstAnswer(
      this.trackersFor(problem, tracker ? [tracker] : []),
      async (t) =>
        (await this.ask<{ challenges: ChallengeListing[] }>(`${t}p/${problem}/challenges`))?.challenges ?? null,
    );
    return found ?? [];
  }

  /**
   * A maintainer's takedown (QX-6): a hide event on the identity log of this client's trackers; lifted with `on` false.
   */
  async hide(id: string, why: string, on = true): Promise<Posted> {
    const issues = plainTextProblems(why, 'why');
    if (issues.length) throw new Error(issues[0]);
    const { posted } = await this.postSigned(
      { quilt: 1, type: 'hide', key: this.needKey().address, ts: this.stamp(), body: { id, why, on } },
      null,
      this.config.trackers,
      'hide',
    );
    return posted;
  }

  /** A name event for this key on the identity log of this client's trackers. */
  async setName(name: string): Promise<Posted> {
    const issues = plainTextProblems(name, 'name');
    if (issues.length) throw new Error(issues[0]);
    const { posted } = await this.postSigned(
      { quilt: 1, type: 'name', key: this.needKey().address, ts: this.stamp(), body: { name } },
      null,
      this.config.trackers,
      'name',
    );
    return posted;
  }

  /**
   * Builds, signs and publishes an envelope from a pattern, with its blobs; then announces it, and posts the stake rule
   * and the gold where the pattern carries them.
   */
  async publish(pattern: Pattern): Promise<Published> {
    const id = this.needKey();
    // CORE.md section 4: an owner's acts are its root's. Where this key signs for a root held elsewhere, the draft is
    // the root's: it is checked whole under this key's signature, which stands in for the root's and is left off
    // what is kept, and it waits for the root to sign (`waitOnRoot`).
    const root = (await this.rootOf(id.address)) ?? id.address;
    const hints = { trackers: this.config.trackers, mirrors: this.config.mirrors };
    // Every fault at once (pattern.ts), so an AI drafting the pattern from a conversation fixes them in one turn.
    const drafted = draftEnvelope(pattern, { secret: id.secret, address: root }, hints);
    const problems = patternProblems(pattern, drafted);
    if (problems.length) throw new Error(patternProblemsText(problems));
    const { envelope, blobs, problem } = drafted;
    if (root !== id.address) {
      const { sig: _stand, ...unsigned } = envelope;
      const left = [...(pattern.stake ? ['stake'] : []), ...(pattern.gold ? ['gold'] : [])];
      return this.waitOnRoot({ root, unsigned, blobs, topics: pattern.topics ?? [], left });
    }
    const out = await this.postEnvelope(envelope, blobs, pattern.topics ?? []);
    if (out.posted.length) {
      if (pattern.stake) await staking.ruleAtPublish(this.door, out, pattern.stake);
      if (pattern.gold) {
        try {
          out.gold = await this.commitGold(
            out.hash,
            pattern.gold.answers,
            pattern.gold.stake,
            expandPieces(problem, blobs),
            out.posted,
            pattern.stake,
          );
        } catch (err) {
          out.refused.push(`gold: ${(err as Error).message}`);
        }
      }
    }
    return out;
  }

  /**
   * A publish whose owner is a root this key signs for and does not hold. A Quilt of a person's own has nowhere to
   * keep one, so nothing is posted and the refusal names the root; the hosted on-ramp keeps it for the root's
   * client to sign (packages/hosted/src/hosted.ts).
   */
  protected waitOnRoot(waiting: WaitingPublish): Promise<Published> {
    return Promise.reject(new Error(heldElsewhere(waiting.root)));
  }

  /**
   * A signed envelope posted to every tracker with its blobs; then, where it went, the announce with the topics, the
   * relays and the version event; the home's library notes the problem.
   */
  private async publishEnvelope(
    envelope: Envelope,
    blobs: Map<Hash, Uint8Array>,
    _problem: Problem,
    topics: string[],
  ): Promise<Published> {
    const id = this.needKey();
    // CORE.md section 4: a `version` is "Signed by a root", and an owner's acts are its root's. A key that signs for
    // another root, delegated by it or rotated to it, would publish a problem its own events could not keep, so
    // nothing is posted and the refusal names the root.
    const root = await this.rootOf(id.address);
    if (root && root !== id.address) throw new Error(heldElsewhere(root));
    return this.postEnvelope(envelope, blobs, topics);
  }

  /**
   * The posts of a publish, for an envelope its owner has signed: the envelope with its blobs to every tracker; then,
   * where it went, the announce under this key, which states the envelope's owner, and the version. The version is
   * this key's where it is the owner. Where the owner is a root held elsewhere, CORE.md section 4 asks the root's
   * signature on it, "Signed by a root", so the root's own client signs one and it is handed in.
   */
  async postEnvelope(
    envelope: Envelope,
    blobs: Map<Hash, Uint8Array>,
    topics: string[],
    signedVersion: Event | null = null,
  ): Promise<Published> {
    const id = this.needKey();
    const problem = envelope.problem;
    const hash = problemHash(envelope);
    const body = JSON.stringify({
      envelope,
      blobs: Object.fromEntries([...blobs].map(([h, b]) => [h, Buffer.from(b).toString('base64')])),
    });
    const posted: string[] = [];
    const refused: string[] = [];
    let relays: string[] = [];
    for (const t of this.config.trackers) {
      try {
        // A whole envelope with its blobs: fifteen seconds, where a read gets eight (askJson).
        const r = await this.resolver.fetchImpl(`${t}p`, {
          method: 'POST',
          body,
          headers: { 'content-type': 'application/json' },
          signal: AbortSignal.timeout(15000),
        });
        if (r.status === 201) posted.push(t);
        else refused.push(`${t}: ${((await r.json().catch(() => ({}))) as { error?: string }).error ?? r.status}`);
      } catch (err) {
        refused.push(`${t}: ${(err as Error).message}`);
      }
    }
    const pieces = expandPieces(problem, blobs).length;
    if (posted.length) {
      // The announce (QX-13: the owner, the fork, the pieces, every piece open, no work yet) and the version are posted
      // where the envelope went, and a refusal of either is not the publish's to report.
      const announce = this.sign({
        quilt: 1,
        type: 'announce',
        problem: hash,
        key: id.address,
        ts: this.stamp(),
        body: {
          title: problem.title,
          slug: problem.slug,
          done_when: problem.done_when,
          topics,
          owner: problem.owner,
          from: problem.from ?? null,
          pieces,
          counts: { open: pieces },
          work: NO_WORK,
          trackers: posted,
          mirrors: this.config.mirrors,
        },
      });
      await this.resolver.post(announce, hash, posted);
      if (this.config.relays.length)
        relays = (await postToRelays(this.config.relays, announcementEvent(announce, id.secret))).posted;
      const version =
        signedVersion ??
        this.sign({
          quilt: 1,
          type: 'version',
          problem: hash,
          key: id.address,
          ts: this.stamp(),
          body: { slug: problem.slug, hash },
        });
      await this.resolver.post(version, hash, posted);
    }
    const now = this.stamp();
    this.library.problems[hash] = {
      title: problem.title,
      slug: problem.slug,
      trackers: posted,
      first: now,
      last: now,
      topics,
      announced: { at: now, mark: [0, 0, 0, 0, 0].join('/'), relays: [...this.config.relays] },
    };
    this.save();
    return { hash, link: makeLink(hash, posted, problem.slug), posted, refused, relays, gold: null };
  }

  // What was read, said as text: the work is in render.ts, and these hand it the config's trackers where it needs them.

  /** A problem said whole, as quilt_open answers it (render.ts, `summary`). */
  summary(
    hash: Hash,
    state: State,
    tracker: string | null,
    layer: LayerPiece[] | null = null,
    hidden: Takedown | null = null,
    gold: GoldCount | null = null,
    pay: ProblemPay | null = null,
  ): string {
    return summary({ hash, state, tracker, layer, hidden, gold, pay }, this.config.trackers);
  }

  /** The piece said as text, as quilt_next answers it (render.ts, `pieceText`). */
  pieceText(hash: Hash, pick: Pick, owner: string, stake = 0, pay: ProblemPay | null = null): string {
    return pieceText(hash, pick, owner, stake, pay);
  }

  /** What a problem pays (QX-27), at the first of its trackers that keeps the pay and holds an offer on it (pay.ts). */
  problemPay(problem: Hash): Promise<ProblemPay | null> {
    return paying.problemPay(this.door, problem);
  }

  /** The page a poster funds a problem on, at the payer its trackers name with an address (pay.ts). */
  fundPage(problem: Hash): Promise<{ payer: string; url: string } | null> {
    return paying.fundPage(this.door, problem);
  }

  /** A root's pay (QX-27) at the first of this client's trackers that keeps the pay (pay.ts). */
  keyPay(root: Address): Promise<KeyPay | null> {
    return paying.keyPay(this.door, root);
  }

  /** This key's root bound to a person at the payer its trackers name, and the link to onboard through (pay.ts). */
  bindPayee(email: string | null): Promise<paying.Bound> {
    return paying.bindPayee(this.door, email, this.resolver.fetchImpl);
  }

  /**
   * The accepted returns as quoted text with the signers named, and the witness beside a name where the receipt carries
   * one (render.ts, `acceptedText`).
   */
  acceptedText(state: State, layer: LayerPiece[] | null = null, witnessed: Map<string, Witness> = new Map()): string {
    return acceptedText(state, layer, witnessed);
  }

  /**
   * The disputed pieces, each return quoted with its signer named and this key's marked (render.ts, `disputedText`).
   */
  disputedText(state: State, layer: LayerPiece[] | null = null): string {
    return disputedText(state, layer, this.identity?.address ?? null);
  }

  /** The challenges said as text (render.ts, `challengesText`). */
  challengesText(list: ChallengeListing[], state: State): string {
    return challengesText(list, state);
  }

  /** The panels said as text (render.ts, `panelsText`). */
  panelsText(list: PanelListing[], state: State): string {
    return panelsText(list, state);
  }

  /**
   * A problem's answers said as text, by who gave them, without the keys this home leaves out and with this key's
   * marked; empty where no piece has a reading (render.ts, `answersText`).
   */
  answersText(list: AnswerListing[] | null, state: State): string {
    return answersText(list ?? [], state, this.leftOut(), this.identity?.address ?? null);
  }

  /** The pieces proposed said as text, empty where there are none (render.ts, `proposedText`). */
  proposedText(list: ProposalListing[], state: State): string {
    return proposedText(list, state);
  }

  /**
   * A problem's room said as text, beside the map, without the keys this home leaves out and with this key's lines
   * marked (render.ts, `roomText`).
   */
  roomText(listing: RoomListing | null, state: State, layer: LayerPiece[] | null = null): string {
    return roomText(listing, state, layer, this.leftOut(), this.identity?.address ?? null);
  }

  /**
   * A page of a problem's room as the page and the card show it to a person, without the keys this home leaves out
   * and with this key's lines marked (render.ts, `roomShown`).
   */
  roomShown(listing: RoomListing | null, state: State): RoomPageView {
    return roomShown(listing, state, this.leftOut(), this.identity?.address ?? null);
  }

  // The stake (QX-15): the rule a problem's owner sets. The work is in stake.ts, through the door, with the lock
  // before a claim that `next` posts.

  /** The stake a problem asks of a claim on its pieces, replacing the one before (stake.ts, `stakeRule`). */
  stakeRule(problem: Hash, min: number, pieces?: string[]): Promise<Posted> {
    return staking.stakeRule(this.door, problem, min, pieces);
  }

  // The owner's sharpening (QX-19 section 4): a brief sharpened where two readings read it apart, a brief frozen in
  // this home, and the sharpening over every problem this key owns. The work is in sharpen.ts, through the door.

  /** A brief sharpened where two readings read it apart, the lease read by `now` (sharpen.ts, `sharpen`). */
  sharpen(problem: Hash, ask: (q: SentenceAsk) => Promise<string | null>, now?: string): Promise<Sharpened> {
    return sharpen.sharpen(this.door, problem, ask, now);
  }

  /** The owner's freeze of a problem's brief in this home, or with `on` false its thaw (sharpen.ts, `freeze`). */
  freeze(problem: Hash, on?: boolean): Promise<{ problem: Hash; frozen: string | null }> {
    return sharpen.freeze(this.door, problem, on);
  }

  /** The owner's sharpening over every problem the home knows and this key owns (sharpen.ts, `sharpenDue`). */
  sharpenDue(ask: (q: SentenceAsk) => Promise<string | null>, now?: string): Promise<Sharpened[]> {
    return sharpen.sharpenDue(this.door, ask, now);
  }

  // The proposed pieces (QX-22): one piece proposed beside a problem by any key, the owner's take of proposed pieces
  // into a version, and any key's fork that holds them (QX-23 section 5). The work is in propose.ts, through the door.

  /** One piece proposed beside a problem under a name, with the proposer's reason (propose.ts, `propose`). */
  propose(input: string, name: string, piece: PieceDef, why: string): Promise<Proposed> {
    return proposing.propose(this.door, input, name, piece, why);
  }

  /** The owner's take of proposed pieces into a version: the default, or those named (propose.ts, `take`). */
  take(problem: Hash, names?: string[], now?: string): Promise<Taken> {
    return proposing.take(this.door, problem, names, now);
  }

  /** The owner's default take over every problem the home knows and this key owns (propose.ts, `takeDue`). */
  takeDue(now?: string): Promise<Taken[]> {
    return proposing.takeDue(this.door, now);
  }

  /** A fork of a problem under this home's key, with each proposed piece named added (propose.ts, `fork`). */
  fork(input: string, names?: string[], now?: string): Promise<Forked> {
    return proposing.fork(this.door, input, names, now);
  }

  // The coin (QX-17): where it lives, what this key holds of it, and the three events that move it. The work is in
  // coin.ts, through the door.

  /** Where a tracker's coin lives and the burn rate there, or null where it honours none (coin.ts, `coinAt`). */
  coinAt(tracker: string): Promise<{ coinHome: string; burn_rate: number } | null> {
    return coin.coinAt(this.door, tracker);
  }

  /** This key's coin at a home, or null (coin.ts, `coinBalance`). */
  coinBalance(coinHome: string): Promise<CoinBalance | null> {
    return coin.coinBalance(this.door, coinHome);
  }

  /** This key's coin at the first of this client's trackers that carries one, or null (coin.ts, `balance`). */
  coin(): Promise<CoinBalance | null> {
    return coin.balance(this.door);
  }

  /** A pay to a problem: coin escrowed for its workers (coin.ts, `pay`). */
  pay(problem: Hash, amount: number, perSquare: number): Promise<Posted & { id: Hash; home: string }> {
    return coin.pay(this.door, problem, amount, perSquare);
  }

  /** A transfer of this key's vested free coin to an address (coin.ts, `transfer`). */
  transfer(to: Address, amount: number): Promise<Posted & { id: Hash; home: string }> {
    return coin.transfer(this.door, to, amount);
  }

  /** A redeem of this key's vested free coin, the door out to the chain (coin.ts, `redeem`). */
  redeem(amount: number, to?: Address): Promise<Posted & { id: Hash; home: string }> {
    return coin.redeem(this.door, amount, to);
  }

  // The owner's gold (QX-16): answers committed blind before the work, and revealed piece by piece once accepted. The
  // work is in gold.ts, through the door.

  /** The owner's gold on a problem, committed blind (gold.ts, `commitGold`). */
  commitGold(
    problem: Hash,
    answers: Record<string, Record<string, unknown>>,
    stakeAsked?: number,
    pieces?: Piece[],
    trackers?: string[],
    rule?: { min: number; pieces?: string[] },
  ): Promise<{ pieces: number; stake: number }> {
    return gold.commitGold(this.door, problem, answers, stakeAsked, pieces, trackers, rule);
  }

  /** The owner's reveal of the gold on a piece, and what the tracker decided (gold.ts, `revealGold`). */
  revealGold(problem: Hash, piece: Hash): Promise<Posted & { id: Hash; name: string; outcome: string | null }> {
    return gold.revealGold(this.door, problem, piece);
  }

  /**
   * The owner's reveals run with nobody asked: every piece whose gold is due, revealed in turn, or with `post` false
   * listed with nothing posted (gold.ts, `revealDue`).
   */
  revealDue(post = true): Promise<gold.Revealed[]> {
    return gold.revealDue(this.door, post);
  }

  // The owner's hidden tests (QX-26): tests kept back from a code piece, committed blind before the work and revealed
  // piece by piece once a patch makes the square. The tests and nonces live in the library (hidden-tests.ts).

  /** The owner's hidden tests on a problem, by piece name, committed blind (hidden-tests.ts, `commitHiddenTests`). */
  commitHiddenTests(problem: Hash, tests: Record<string, hidden.TestGiven>): Promise<{ pieces: number }> {
    return hidden.commitHiddenTests(this.door, problem, tests);
  }

  /** The owner's reveal of the test kept on a piece, its bytes put first (hidden-tests.ts, `revealHiddenTest`). */
  revealHiddenTest(problem: Hash, piece: Hash): Promise<Posted & { id: Hash; name: string }> {
    return hidden.revealHiddenTest(this.door, problem, piece, this.resolver.fetchImpl);
  }

  /** The tests due revealed, or with `post` false listed with nothing posted (hidden-tests.ts, `revealTestsDue`). */
  revealTestsDue(post = true): Promise<hidden.TestRevealed[]> {
    return hidden.revealTestsDue(this.door, post, this.resolver.fetchImpl);
  }
}
