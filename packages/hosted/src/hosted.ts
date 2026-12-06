/**
 * The hosted on-ramp (PROTOCOL.md, Identity; APP.md, Three things in one process): for a person who cannot run
 * anything, a tracker makes a root key, holds it encrypted at rest, and mounts Quilt's connector at an address they
 * paste into their AI. Every receipt for its events says custody: hosted, so a reader can tell. The key is theirs:
 * they can fetch it with their address and move it into a Quilt of their own. An AI that holds no MCP client calls the
 * same tools at the address over plain HTTP, a POST a call, naming its model in each. Where the person's own client
 * holds a root, the address's key is that root's delegate: by the root's own `delegate`, which asks nothing of this
 * file, or by a `rotate` the client wrote, which is signed here as the old root at `/mcp/<token>/rotate`. What only
 * that root signs waits here for it: a publish the person's AI drafted is kept under the member's home, listed at
 * `/mcp/<token>/waiting`, and published when the root's client sends its signatures. Where the tracker keeps the pay
 * and names the payer's address (QX-27), an address whose key is its own root binds that root to a person at the payer
 * at `/mcp/<token>/payee`, the statement signed here, and the sheet says what the root earned.
 *
 * With a token key set, the on-ramp is also the authorization server for its addresses (QX-18, oauth.ts): a product
 * that connects at `/mcp` holds a token for an address its person presented, and the events posted through that
 * token say which product's callback the code was sent to, `via` beside custody, in the same wrapper.
 */
import { createCipheriv, createDecipheriv, createHash, randomBytes, randomUUID } from 'node:crypto';
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { join } from 'node:path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { ErrorCode, isInitializeRequest } from '@modelcontextprotocol/sdk/types.js';
import { appendFileSync } from 'node:fs';
import {
  type Address,
  type Envelope,
  type Event,
  type Hash,
  type Unsigned,
  addressOf,
  canonical,
  eventId,
  eventProblems,
  eventSigner,
  isRecord,
  isSignature,
  problemHash,
  randomSecretKey,
  rotateSecondSigner,
  secretFromHex,
  secretToHex,
  signEvent,
  signedBy,
  withSlash,
} from '@bitquilt/core';
import { PRIVATE_RANGES, type Store, clientAddress, custodyHeaders, json, rangesOf } from '@bitquilt/tracker';
import {
  ASK_SHOWN_HOURS,
  ASK_WAITS_HOURS,
  AWAY_LOG,
  type Ask,
  type Config,
  DEFAULT_CONFIG,
  type OwnerTurn,
  type Published,
  Quilt,
  Resolver,
  type WaitingPublish,
  WINDOW_HTML,
  WINDOW_OPS,
  WINDOW_READ_OPS,
  type WindowAnswer,
  type Witness,
  createMcpServer,
  heldWords,
  isToolName,
  localRunner,
  makeLink,
  ownerTurn,
  publicFetch,
  sheetOf,
  shared,
  windowAnswer,
} from 'quilt';
import { joinPage } from './join-page.js';
import { pagePolicy } from './page-policy.js';
import { squarePage, squareView } from './square-page.js';
import { type OAuthServer, createOAuth } from './oauth.js';
import { type Sentence, vendorSentence } from './sentence.js';
import { SHEET_PAGE } from './sheet-page.js';

export interface HostedOptions {
  store: Store;
  /**
   * The tracker's own address, which the connector posts to and which addresses are made from; a function when it is
   * known only once the tracker listens.
   */
  trackerUrl: string | (() => string);
  /** The secret the keys are encrypted with at rest; from the environment, never from code. */
  keySecret: string;
  /** A folder for each member's cache, library and queue. */
  home: string;
  /** The secret the tracker recognises as its own connector's, so it marks custody. */
  custodySecret: string;
  /** How many addresses one network address may be handed in an hour (20). */
  joinsPerHour?: number;
  /**
   * How many reads of the site's window reader (`/window/io`) one network address may make in an hour; 1200 unless set.
   */
  readsPerHour?: number;
  /** What the tracker calls itself, named on the authorization page; its address when none. */
  name?: string;
  /**
   * The authorization server (QX-18): the key its tokens are signed with, from the environment and never from code;
   * the issuer its metadata names, the tracker's address without the trailing slash when none is given; how many
   * registrations, authorizations and token requests one network address may make in an hour (600); and the address
   * ranges each product publishes for its servers, products.ts's when none are given. Absent, the on-ramp has no
   * OAuth and an address is its own credential, as before.
   */
  oauth?: { secret: string; issuer?: string; perHour?: number; ranges?: Readonly<Record<string, readonly string[]>> };
  /**
   * The proxies whose X-Forwarded-For is believed, as the tracker takes them (address.ts); the private networks and the
   * machine itself when none are given.
   */
  trustedProxies?: readonly string[];
  now?: () => string;
  fetchImpl?: typeof fetch;
  /**
   * The sentence a brief lacks, for the owners' turn (QX-19 section 4): the vendor the environment names when left out;
   * the tests' way in.
   */
  sentence?: Sentence | null;
  /** The environment the sentence's vendor key is read from; the process's when left out. */
  env?: NodeJS.ProcessEnv;
  /**
   * The relays a member's Quilt searches and announces on (QX-14), so a hosted search reaches past this tracker; none
   * when left out.
   */
  relays?: string[];
}

/** One owner's turn as the on-ramp ran it: whose, and what it did. */
export interface MemberTurn extends OwnerTurn {
  address: Address;
}

export interface Hosted {
  routes(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean>;
  /**
   * What the tracker's well-known document says of the on-ramp: the witness it binds (QX-18), where the authorization
   * server is on.
   */
  describe(): Record<string, unknown>;
  /**
   * The owners' turn (the part of `quilt away` that needs no agent): for every member whose home holds a problem or a
   * gold, the gold due revealed, the briefs sharpened and the proposed pieces taken (QX-22 section 4), signed with the
   * key this tracker holds for them, each turn's line written to the member's away.log. Both binaries run it every
   * hour (`scheduleOwnersTurn`, mount.ts); a member with nothing to do is passed over.
   */
  turn(): Promise<MemberTurn[]>;
}

/**
 * Who a connector session is for: the member, by the hash of their address token, and the witness its token carries, or
 * none for the bare address.
 */
interface Seat {
  member: string;
  witness: Witness | null;
}

const SESSION_IDLE_MS = 60 * 60 * 1000;

/** The name a call over plain HTTP connects under, which the member's library records as the connector's. */
const PLAIN_CLIENT = 'plain-http';

/**
 * The model a call over plain HTTP names: a vendor and a name with a slash between, as a return declares one. The
 * vendor `human` is a person's word at Quilt's page (verifiers.md section 2), and this route is an AI's.
 */
const PLAIN_MODEL = /^(?!human\/)[a-z0-9][a-z0-9.-]*\/[A-Za-z0-9][A-Za-z0-9._:-]*$/;

/**
 * The sheet's policy (page-policy.ts): its own script and style by hash, its reads from this tracker, and nothing else.
 */
const SHEET_POLICY = pagePolicy(SHEET_PAGE);

function encrypt(keySecret: string, plain: string): string {
  const key = createHash('sha256').update(keySecret).digest();
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  const enc = Buffer.concat([cipher.update(plain, 'utf8'), cipher.final()]);
  return `${iv.toString('hex')}.${cipher.getAuthTag().toString('hex')}.${enc.toString('hex')}`;
}

function decrypt(keySecret: string, stored: string): string {
  const key = createHash('sha256').update(keySecret).digest();
  const [ivHex, tagHex, encHex] = stored.split('.');
  const decipher = createDecipheriv('aes-256-gcm', key, Buffer.from(ivHex!, 'hex'));
  decipher.setAuthTag(Buffer.from(tagHex!, 'hex'));
  return Buffer.concat([decipher.update(Buffer.from(encHex!, 'hex')), decipher.final()]).toString('utf8');
}

const tokenHash = (token: string): string => createHash('sha256').update(token).digest('hex');

/** Whether a tool is the card's, which only a chat that shows MCP apps has a use for. */
const isCardTool = (name: string): boolean => name.startsWith('quilt_window');

/** A body that does not parse as JSON, which the connector refuses with the transport's parse error. */
const NOT_JSON: unique symbol = Symbol('not JSON');

/** A request's body as JSON: nothing where it is empty, and NOT_JSON where it does not parse. */
async function readJson(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  const text = Buffer.concat(chunks).toString('utf8');
  if (!text) return undefined;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    return NOT_JSON;
  }
}

/**
 * A body that is not JSON is the caller's fault, so the connector answers it as MCP's HTTP transport answers one: 400
 * with JSON-RPC's parse error, "Invalid JSON was received by the server", written as the SDK's transport writes it.
 * Inside a session the transport writes it itself; this writes it at a session's start, where no transport is made
 * yet, and before the transport's checks of the headers, as the on-ramp's 400 for a body that is not an initialize is.
 */
function parseError(res: ServerResponse): void {
  res.writeHead(400, { 'content-type': 'application/json' });
  res.end(
    JSON.stringify({
      jsonrpc: '2.0',
      error: { code: ErrorCode.ParseError, message: 'Parse error: Invalid JSON' },
      id: null,
    }),
  );
}

/**
 * The refusal of a redeem for a member, which gives COIN.md's reason (What it is not): "A tracker keeps a record and
 * never money; a custodial root holds coin as a record like any other and redeems it after taking the key home."
 */
const CUSTODIAL_REDEEM =
  'the on-ramp refused the redeem: a tracker keeps a record and not money, so a custodial root redeems its coin after taking the key home; the sheet at its long address says how';

/**
 * The Quilt the on-ramp signs with for a member: every act of Quilt's own but a redeem, which it refuses before
 * anything is signed, for COIN.md's reason above. A redeem that names `to` is refused as well, since the rule is the
 * custodial root's and not the address's: a redeem takes coin off the record for the chain, and this tracker, which
 * holds the root's key, keeps a record and never money, wherever the chain mints the line. A pay and a transfer stay
 * on the ledger, and go through as Quilt's do.
 */
class CustodialQuilt extends Quilt {
  /** Where a publish that waits on the member's root is kept, which the on-ramp sets for a member's Quilt. */
  keep: ((waiting: WaitingPublish, id: Hash) => void) | null = null;

  override redeem(): Promise<never> {
    return Promise.reject(new Error(CUSTODIAL_REDEEM));
  }

  /**
   * A publish from an address whose key signs for a root the person's own client holds
   * (PROTOCOL.md, Identity: roots and delegates). CORE.md section 4 has the envelope and its `version` signed by the
   * root, so the draft is kept under the member's home, named by the hash the problem will have, and nothing is
   * posted. A draft the root has already signed is a problem this tracker holds, and is answered as published.
   */
  protected override async waitOnRoot(waiting: WaitingPublish): Promise<Published> {
    if (!this.keep) return super.waitOnRoot(waiting);
    const hash = problemHash(waiting.unsigned as Envelope);
    const link = makeLink(hash, this.config.trackers, waiting.unsigned.problem.slug);
    const out: Published = { hash, link, posted: [], refused: [], relays: [], gold: null };
    for (const t of this.config.trackers) {
      const held = await this.resolver
        .fetchImpl(`${t}p/${hash}`, { signal: AbortSignal.timeout(8000) })
        .catch(() => null);
      if (held?.status === 200) out.posted.push(t);
    }
    if (out.posted.length) return out;
    this.keep(waiting, hash);
    return { ...out, waiting: { root: waiting.root, left: waiting.left } };
  }
}

/**
 * A publish kept for a root held elsewhere, as its file under the member's home holds it: the hash the problem will
 * have, which names it, when it was kept, the root, the envelope without its `sig` as canonical JSON, which is the
 * text the root signs, the blobs in base64, the topics its announce will carry, and what of the pattern was left off.
 */
interface Waiting {
  id: Hash;
  kind: 'publish';
  at: string;
  root: Address;
  envelope: string;
  blobs: Record<string, string>;
  topics: string[];
  left: string[];
}

/** How long a draft waits for its root, how many wait at one address, and how large one may be with its blobs. */
const WAITING_DAYS = 7;
/** How many times an hour one address may ask the payer to bind its root, each a code and a statement there. */
const PAYEE_PER_HOUR = 12;
const WAITING_MAX = 8;
const WAITING_BYTES = 4 * 1024 * 1024;

export function createHosted(options: HostedOptions): Hosted {
  const { store, keySecret, custodySecret } = options;
  const trackerUrl = (): string =>
    withSlash(typeof options.trackerUrl === 'function' ? options.trackerUrl() : options.trackerUrl);
  const now = options.now ?? (() => new Date().toISOString());
  // Every request a Quilt here makes, and the authorization server's, goes to this tracker as it is and, where the
  // connector is shared (QUILT_READS=public, which both binaries set with env.ts's guardReads), anywhere else through
  // the guarded fetch: a tracker, a mirror or a coin's home that a link or a document names, and a client's metadata
  // document, reach nothing on this machine or its networks.
  const base = options.fetchImpl ?? fetch;
  const own = (href: string): boolean => {
    try {
      const u = new URL(href);
      const door = new URL(trackerUrl());
      return u.origin === door.origin && u.pathname.startsWith(door.pathname);
    } catch {
      return false;
    }
  };
  const outward: typeof fetch = (input, init) => {
    const href = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    return !shared() || own(href) ? base(input, init) : publicFetch(input, init);
  };
  const joinsPerHour = options.joinsPerHour ?? 20;
  const readsPerHour = options.readsPerHour ?? 1200;

  // The site's reader (APP.md, "The window"): the card at /window and its read-only ops at /window/io, answered by a
  // Quilt with no key over this tracker and the relays, as a member's search sees the swarm. What it opens is kept
  // under a home of its own beside the members', which store.members() never lists. Each answer is kept twenty seconds,
  // since a site's visitors ask the same things.
  let readerQuilt: Quilt | null = null;
  const readerOf = (): Quilt => {
    if (!readerQuilt) {
      const config: Config = {
        ...DEFAULT_CONFIG,
        trackers: [trackerUrl()],
        relays: options.relays ?? [],
        can: ['web'],
      };
      readerQuilt = new Quilt(config, null, new Resolver(config, join(options.home, 'reader'), outward), 'site');
    }
    return readerQuilt;
  };
  const readerKept = new Map<string, { at: number; answer: Promise<WindowAnswer> }>();

  function readerAnswer(op: string, input: Record<string, string>): Promise<WindowAnswer> {
    const key = JSON.stringify([op, input]);
    const t = Date.now();
    const had = readerKept.get(key);
    if (had && t - had.at < 20_000) return had.answer;
    if (readerKept.size > 500) readerKept.clear();
    const answer = windowAnswer(readerOf(), { op, ...input });
    readerKept.set(key, { at: t, answer });
    answer.catch(() => readerKept.delete(key));
    return answer;
  }
  mkdirSync(options.home, { recursive: true });
  const sessions = new Map<
    string,
    {
      transport: StreamableHTTPServerTransport;
      server: McpServer;
      member: string;
      witness: Witness | null;
      last: number;
    }
  >();
  const joinHtml = joinPage(options.oauth !== undefined);
  const joinPolicy = pagePolicy(joinHtml);
  /** The member a pasted address belongs to: the long address, or its last part. */
  const memberOf = (presented: string): string | null => {
    const m = /(?:^|\/mcp\/)([0-9a-f]{64})(?:\/(?:key|sheet|rotate))?\/?$/.exec(presented.trim());
    return m && store.getMember(tokenHash(m[1]!)) ? tokenHash(m[1]!) : null;
  };
  const trustedProxies = rangesOf(options.trustedProxies ?? PRIVATE_RANGES);
  const oauth: OAuthServer | null = options.oauth
    ? createOAuth({
        store,
        trackerUrl,
        now,
        memberOf,
        secret: options.oauth.secret,
        perHour: options.oauth.perHour ?? 600,
        issuer: () => options.oauth?.issuer ?? trackerUrl().replace(/\/$/, ''),
        name: options.name ?? trackerUrl(),
        bucketFor: (req) => addressHash(req),
        clientAddress: (req) => clientAddress(req, trustedProxies),
        fetchImpl: outward,
        ...(options.oauth.ranges ? { ranges: options.oauth.ranges } : {}),
      })
    : null;

  function mint(): { token: string; address: Address; url: string } {
    const token = randomBytes(32).toString('hex');
    const secret = randomSecretKey();
    const address = addressOf(secret);
    store.putMember(tokenHash(token), address, encrypt(keySecret, secretToHex(secret)), now());
    return { token, address, url: `${trackerUrl()}mcp/${token}` };
  }

  /**
   * The Quilt that signs for a member, by the hash of their address token, posting to this tracker with the custody
   * secret and the session's witness, and to any other with neither; a custodial one, which signs no redeem.
   */
  function quiltFor(
    hash: string,
    hostName: string | undefined,
    witness: Witness | null = null,
    model?: string,
  ): Quilt | null {
    const member = store.getMember(hash);
    if (!member) return null;
    const secret = secretFromHex(decrypt(keySecret, member.keyEnc));
    // A model the caller named stands before the host's name, as a home's own configuration does.
    const config: Config = {
      ...DEFAULT_CONFIG,
      trackers: [trackerUrl()],
      relays: options.relays ?? [],
      can: ['web'],
      ...(model ? { model } : {}),
    };
    const home = join(options.home, hash);
    const resolver = new Resolver(config, home, outward, {
      to: trackerUrl(),
      headers: custodyHeaders(custodySecret, witness),
    });
    const q = new CustodialQuilt(config, { secret, address: addressOf(secret) }, resolver, hostName, witness);
    q.keep = (waiting, id) => keepWaiting(hash, waiting, id);
    return q;
  }

  // What waits on a member's root: one file a draft under the member's home, so a draft outlives a restart.
  const waitingDir = (hash: string): string => join(options.home, hash, 'waiting');
  const waitingFile = (hash: string, id: Hash): string => join(waitingDir(hash), `${id.slice('sha256:'.length)}.json`);

  /** A member's drafts that still wait, the newest first. One kept longer than the days above is dropped here. */
  function waitingOf(hash: string): Waiting[] {
    let names: string[];
    try {
      names = readdirSync(waitingDir(hash));
    } catch {
      return [];
    }
    const cutoff = new Date(Date.parse(now()) - WAITING_DAYS * 86400000).toISOString();
    const out: Waiting[] = [];
    for (const name of names) {
      const file = join(waitingDir(hash), name);
      try {
        const w = JSON.parse(readFileSync(file, 'utf8')) as Waiting;
        if (w.at < cutoff) rmSync(file, { force: true });
        else out.push(w);
      } catch {
        rmSync(file, { force: true });
      }
    }
    return out.sort((a, b) => (a.at < b.at ? 1 : -1));
  }

  /** Keeps a draft for its root. The same draft kept again keeps its place; past the most, the oldest gives way. */
  function keepWaiting(hash: string, waiting: WaitingPublish, id: Hash): void {
    const blobs = Object.fromEntries([...waiting.blobs].map(([h, b]) => [h, Buffer.from(b).toString('base64')]));
    const kept: Waiting = {
      id,
      kind: 'publish',
      at: now(),
      root: waiting.root,
      envelope: canonical(waiting.unsigned),
      blobs,
      topics: waiting.topics,
      left: waiting.left,
    };
    const text = JSON.stringify(kept);
    if (text.length > WAITING_BYTES)
      throw new Error(
        `This key signs for the root ${waiting.root}, which is held elsewhere, and the draft with its data is ${text.length} bytes, over the ${WAITING_BYTES} kept here for a root to sign. Nothing was posted.`,
      );
    const before = waitingOf(hash).filter((w) => w.id !== id);
    for (const old of before.slice(WAITING_MAX - 1)) rmSync(waitingFile(hash, old.id), { force: true });
    mkdirSync(waitingDir(hash), { recursive: true });
    writeFileSync(waitingFile(hash, id), text);
  }

  /**
   * The root's answer to a draft that waits (PROTOCOL.md, Identity: roots and delegates). To publish, the root's
   * client sends its signature over the envelope as kept and the `version` it signed: CORE.md section 4 has a version
   * "Signed by a root", with the body `{ slug, hash }`. The envelope is posted with its blobs, then the announce
   * under the address's key, which any key may sign (QX-13 section 3), and the root's version. A `decline` drops the
   * draft and posts nothing. The draft is gone once it is published or declined.
   */
  async function answerWaiting(
    hash: string,
    id: Hash,
    body: unknown,
  ): Promise<{ hash: Hash; link: string; posted: string[] } | { declined: Hash } | { status: number; error: string }> {
    const w = waitingOf(hash).find((x) => x.id === id);
    if (!w) return { status: 404, error: 'nothing waits here under that hash' };
    if (isRecord(body) && body.decline === true) {
      rmSync(waitingFile(hash, id), { force: true });
      return { declined: id };
    }
    const asks = "the root's answer: { sig, version }, or { decline: true }";
    if (!isRecord(body) || !isSignature(body.sig) || !isRecord(body.version)) return { status: 400, error: asks };
    const envelope = { ...(JSON.parse(w.envelope) as Omit<Envelope, 'sig'>), sig: body.sig } as Envelope;
    if (!signedBy(envelope as unknown as Record<string, unknown>, w.root))
      return { status: 400, error: "sig is the root's signature over the envelope as it waits" };
    const version = body.version as unknown as Event;
    const shape = eventProblems(version);
    if (shape.length) return { status: 400, error: shape[0]! };
    const vb = version.body as { slug?: unknown; hash?: unknown };
    if (
      version.type !== 'version' ||
      version.key !== w.root ||
      version.problem !== id ||
      vb.hash !== id ||
      vb.slug !== envelope.problem.slug
    )
      return { status: 400, error: "version is the root's version of this problem: its key, problem, slug and hash" };
    if (eventSigner(version) !== w.root) return { status: 400, error: 'version is signed by the root' };
    if (Math.abs(Date.parse(version.ts) - Date.parse(now())) > 10 * 60 * 1000)
      return { status: 400, error: "the version's ts is within ten minutes of now" };
    const q = quiltFor(hash, undefined);
    if (!q) return { status: 404, error: 'no such address here' };
    const blobs = new Map(
      Object.entries(w.blobs).map(([h, b]) => [h as Hash, Uint8Array.from(Buffer.from(b, 'base64'))]),
    );
    const out = await q.postEnvelope(envelope, blobs, w.topics, version);
    if (!out.posted.length)
      return { status: 503, error: `no tracker took it: ${out.refused.join('; ') || 'none answered'}` };
    rmSync(waitingFile(hash, id), { force: true });
    return { hash: id, link: out.link, posted: out.posted };
  }

  // QX-19 section 4, QX-16, QX-22 section 4: the owners' turn. A person who runs nothing has no node to reveal their
  // gold, sharpen their briefs or take the pieces proposed to them, so the on-ramp, which signs for them, does it for
  // every member whose home holds a problem or a gold.
  const sentence: Sentence | null =
    options.sentence === undefined ? vendorSentence(options.env ?? process.env, base) : options.sentence;
  async function turn(): Promise<MemberTurn[]> {
    const out: MemberTurn[] = [];
    for (const hash of store.members()) {
      const q = quiltFor(hash, undefined);
      if (!q || (Object.keys(q.library.problems).length === 0 && Object.keys(q.library.gold ?? {}).length === 0))
        continue;
      const log = join(options.home, hash, AWAY_LOG);
      const t = await ownerTurn(
        q,
        sentence,
        (line) => appendFileSync(log, `${line}\n`),
        () => new Date(now()),
      );
      if (t.said) appendFileSync(log, `${now()} ${t.said}\n`);
      out.push({ address: q.identity!.address, ...t });
    }
    return out;
  }

  function sweep(): void {
    const cutoff = Date.now() - SESSION_IDLE_MS;
    for (const [id, s] of sessions)
      if (s.last < cutoff) {
        sessions.delete(id);
        void s.transport.close().catch(() => undefined);
      }
  }

  async function mcp(req: IncomingMessage, res: ServerResponse, seat: Seat): Promise<void> {
    if (!store.getMember(seat.member)) {
      json(res, 404, { error: 'no such address here' });
      return;
    }
    // The funnel (counts.ts): the day this address was first used by an AI; the mark moves once and nothing else.
    store.markMemberUsed(seat.member, now());
    sweep();
    const sid = req.headers['mcp-session-id'];
    const sessionId = Array.isArray(sid) ? sid[0] : sid;
    const method = req.method ?? 'GET';
    if (sessionId && sessions.has(sessionId)) {
      const s = sessions.get(sessionId)!;
      if (s.member !== seat.member) {
        json(res, 403, { error: 'that session belongs to another address' });
        return;
      }
      s.last = Date.now();
      // A body that is not JSON goes to the transport as no body. The stream is read, so the transport reads it
      // empty and writes its own parse error, after its own checks of the accept and the body's type.
      const body = method === 'POST' ? await readJson(req) : undefined;
      await s.transport.handleRequest(req, res, body === NOT_JSON ? undefined : body);
      return;
    }
    if (method !== 'POST') {
      json(res, 400, { error: 'a session begins with an initialize request' });
      return;
    }
    const body = await readJson(req);
    if (body === NOT_JSON) return parseError(res);
    if (!isInitializeRequest(body)) {
      json(res, 400, { error: 'no session with that id; begin with an initialize request' });
      return;
    }
    const server = connector(seat);
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      // the callback runs inside handleRequest, after both exist
      onsessioninitialized: (id: string) => {
        sessions.set(id, { transport, server, member: seat.member, witness: seat.witness, last: Date.now() });
      },
    });
    transport.onclose = () => {
      if (transport.sessionId) sessions.delete(transport.sessionId);
    };
    await server.connect(transport);
    await transport.handleRequest(req, res, body);
  }

  /**
   * The connector for a seat, which signs as its member; with a model, every return declares it. The AI that connects
   * is recorded in the member's library, as a home's node records it, so the sheet at the address moves from the
   * connecting words to the phrases; a caller that only lists the tools is not recorded.
   */
  function connector(seat: Seat, model?: string, recorded = true): McpServer {
    return createMcpServer(
      localRunner((hostName) => {
        const q = quiltFor(seat.member, hostName, seat.witness, model);
        if (!q) throw new Error('this address is gone');
        return q;
      }),
      recorded
        ? {
            connected: (host) => {
              quiltFor(seat.member, host ?? undefined)?.resolver.sawConnector(host);
            },
          }
        : {},
    );
  }

  /**
   * One exchange with the connector for a caller that holds no MCP client: a connector for the seat and a client
   * joined to it in memory, so a call over plain HTTP is held to each tool's schema and answered in the connector's
   * words.
   */
  async function plain<T>(seat: Seat, model: string | undefined, work: (client: Client) => Promise<T>): Promise<T> {
    const server = connector(seat, model, model !== undefined);
    const client = new Client({ name: PLAIN_CLIENT, version: '1' });
    const [here, there] = InMemoryTransport.createLinkedPair();
    await server.connect(there);
    await client.connect(here);
    try {
      return await work(client);
    } finally {
      await client.close();
    }
  }

  /** The tools a caller over plain HTTP may call, each with its words and its input's schema, the card's left out. */
  async function plainTools(seat: Seat): Promise<{ name: string; description: string; inputSchema: unknown }[]> {
    const { tools } = await plain(seat, undefined, (client) => client.listTools());
    return tools
      .filter((t) => !isCardTool(t.name))
      .map((t) => ({ name: t.name, description: t.description ?? '', inputSchema: t.inputSchema }));
  }

  /**
   * One tool called over plain HTTP: the text a model reads and the handles the next call takes, or the error, a
   * tracker's refusal and an input its schema refuses among them.
   */
  async function plainCall(
    seat: Seat,
    model: string,
    name: string,
    input: Record<string, unknown>,
  ): Promise<{ text: string; handles: unknown } | { error: string }> {
    try {
      const r = await plain(seat, model, (client) => client.callTool({ name, arguments: input }));
      const text = (r.content as { type: string; text?: string }[]).map((c) => c.text ?? '').join('\n');
      if (r.isError) return { error: text };
      const said = r.structuredContent as { text?: string; handles?: unknown } | undefined;
      return { text: said?.text ?? text, handles: said?.handles ?? {} };
    } catch (e) {
      return { error: (e as Error).message };
    }
  }

  /**
   * The network address a request came from, as the rate-limit buckets of a join and of the authorization server name
   * it. It is hashed with the custody secret, which only this process knows and which changes at each start, so a
   * bucket in the store is not read back to an address and the tracker's own buckets, salted differently, say nothing
   * about it either.
   */
  function addressHash(req: IncomingMessage): string {
    return createHash('sha256')
      .update(custodySecret + clientAddress(req, trustedProxies))
      .digest('hex')
      .slice(0, 16);
  }

  /**
   * The sheet for a hosted address, as the menu bar reads one from a home's node (`sheetOf`): the state, the first
   * phrase, the groups of phrases for what is wanted and kept, with the standing and coin the tracker computes for the
   * key and what it is owed today. Read by the sheet page at the address, and by anyone holding the address.
   */
  async function sheet(token: string): Promise<Record<string, unknown> | null> {
    const member = store.getMember(tokenHash(token));
    const q = quiltFor(tokenHash(token), undefined);
    if (!member || !q) return null;
    const connected = q.library.connector !== undefined;
    const [standing, coin, attention] = await Promise.all([
      q.standing(),
      q.coin(),
      connected ? q.attention().then((a) => a.items) : Promise.resolve([]),
    ]);
    // QX-27: the pay is kept by root, so it is read under the root the standing names, else the address itself. The
    // payer binds a root by that root's own signature (PAYER.md, People), so this address binds one only where the key
    // held here is the root, which `own` says; a client that holds the root itself, a phone's app, binds it at the
    // payer's own address, which `payer` and `url` give.
    const root = (standing?.root ?? member.address) as Address;
    const kept = await q.keyPay(root);
    const pay = kept && {
      tracker: kept.tracker,
      ...kept.root,
      why: kept.root.why && heldWords(kept.root.why),
      // The reason as the record's closed list names it (QX-27 section 2), for a client that says it in its own words.
      reason: kept.root.why,
      binds: Boolean(kept.url),
      own: root.toLowerCase() === member.address.toLowerCase(),
      payer: kept.payer,
      url: kept.url ?? null,
    };
    const made = sheetOf({
      address: member.address as Address,
      // The on-ramp keeps no name for a member, so the sheet offers the phrase that chooses one.
      name: null,
      library: q.library,
      attention,
      standing: standing?.standing ?? null,
      wordsDue: false,
      claude: { installed: false, config: '', running: false },
    });
    return { ...made, url: `${trackerUrl()}mcp/${token}`, standing, coin, pay };
  }

  /**
   * An address's root bound to a person at the payer this tracker names (PAYER.md, People): "A person binds a root by
   * signing a statement with its key", and the key of a hosted address is held here, so the statement is signed here,
   * as Quilt signs one for a key on a person's own machine. It answers the payer's link to Stripe's hosted onboarding.
   * An address whose key signs for a root the person holds elsewhere is refused, since that root alone signs for
   * itself. Held to an hourly limit for each address, since each call asks the payer for a code and a statement.
   */
  async function payee(
    hash: string,
    body: unknown,
  ): Promise<Record<string, unknown> | { status: number; error: string }> {
    const q = quiltFor(hash, undefined);
    if (!q) return { status: 404, error: 'no such address here' };
    if (!isRecord(body) || (body.email !== undefined && typeof body.email !== 'string'))
      return {
        status: 400,
        error: 'a binding is { "email": the address Stripe writes to }, or {} once the root is bound',
      };
    if (store.hit(`payee:${hash}`, now().slice(0, 13), PAYEE_PER_HOUR))
      return { status: 429, error: "over the hour's limit for binding from this address" };
    const email = typeof body.email === 'string' ? body.email.trim() : '';
    try {
      return { ...(await q.bindPayee(email || null)) };
    } catch (e) {
      return { status: 400, error: (e as Error).message };
    }
  }

  /**
   * A member's root rotated to a key the person holds (PROTOCOL.md, Identity: roots and delegates: "A person who wants
   * a wallet's key as root can `rotate` to it, and everything done so far becomes the new root's"). CORE.md section 4
   * asks two signatures of a rotate: "Signed by the old root in `sig`; `sig_to` is the new root's signature over the
   * event without `sig` and `sig_to`". The person's client writes the event and signs it as the new root, and the old
   * root's key is held here, so this signs `sig` and posts the event to this tracker's identity log. The event is the
   * caller's whole: its `key` is the member's address, its `ts` is within ten minutes of now, and its `sig_to` recovers
   * to `body.to`. The same event sent again is answered as the first was, since the door holds it. Whether the
   * rotation is kept is the fold's to say, which a key's standing answers with its root.
   */
  async function rotate(
    hash: string,
    member: { address: string; keyEnc: string },
    body: unknown,
  ): Promise<{ id: Hash; root: Address } | { status: number; error: string }> {
    const asks = 'a rotate event without its sig: { quilt, type, key, ts, body: { to }, sig_to }';
    if (!isRecord(body) || body.sig !== undefined) return { status: 400, error: asks };
    if (body.type !== 'rotate') return { status: 400, error: asks };
    if (body.key !== member.address) return { status: 400, error: "the rotate's key is this address's own" };
    const event = signEvent(body as unknown as Unsigned, secretFromHex(decrypt(keySecret, member.keyEnc))) as Event;
    const shape = eventProblems(event);
    if (shape.length) return { status: 400, error: shape[0]! };
    const to = (event.body as { to: Address }).to;
    if (rotateSecondSigner(event) !== to)
      return { status: 400, error: "sig_to is the new root's signature over the event without sig and sig_to" };
    if (Math.abs(Date.parse(event.ts) - Date.parse(now())) > 10 * 60 * 1000)
      return { status: 400, error: "the rotate's ts is within ten minutes of now" };
    const q = quiltFor(hash, undefined);
    if (!q) return { status: 404, error: 'no such address here' };
    const posted = await q.resolver.post(event, null, [trackerUrl()]);
    if (posted.queued) return { status: 503, error: 'the tracker did not answer, and the rotation waits in the queue' };
    if (posted.error) return { status: 400, error: posted.error };
    return { id: eventId(event), root: to };
  }

  async function routes(req: IncomingMessage, res: ServerResponse, url: URL): Promise<boolean> {
    const path = url.pathname.replace(/\/+$/, '') || '/';
    const method = req.method ?? 'GET';
    if (oauth && (await oauth.routes(req, res, url))) return true;
    // QX-18: the connector for a token from this server, with no address in its path; without a good token, the
    // challenge that leads a client to the metadata.
    if (path === '/mcp' && oauth) {
      const b = oauth.bearer(req);
      if (b.kind !== 'granted') oauth.challenge(res, b.kind === 'refused' ? b.why : undefined);
      else await mcp(req, res, { member: b.member, witness: b.witness });
      return true;
    }
    // The page of one square (square-page.ts): public and read-only, built here with no script, under the reader's
    // hourly limit.
    const square = /^\/r\/(sha256:[0-9a-f]{64})\/(sha256:[0-9a-f]{64})$/.exec(path);
    if (square && method === 'GET') {
      const headers = {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy': "default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'; form-action 'none'",
        'cache-control': 'public, max-age=60',
      };
      if (store.hit(`window:${addressHash(req)}`, now().slice(0, 13), readsPerHour)) {
        res.writeHead(429, headers);
        res.end("<!doctype html><title>Over the limit</title><p>Over the hour's limit for reads from here.</p>");
        return true;
      }
      const view = await squareView({ readerOf, store, trackerUrl }, square[1] as Hash, square[2] as Hash);
      res.writeHead(view ? 200 : 404, headers);
      res.end(
        view
          ? squarePage(view)
          : '<!doctype html><title>No such square</title><p>This tracker holds no such square.</p>',
      );
      return true;
    }
    // The directory window for a site (APP.md, "The window"): the card as a page, which any site may frame, since it
    // holds nothing of anyone's and reads what /search reads; and the read-only ops beside it, over the reader with no
    // key.
    if (path === '/window' && method === 'GET') {
      res.writeHead(200, {
        'content-type': 'text/html; charset=utf-8',
        'content-security-policy':
          "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; frame-ancestors *; base-uri 'none'",
        'cache-control': 'public, max-age=300',
      });
      res.end(WINDOW_HTML);
      return true;
    }
    if (path === '/window/io') {
      if (method !== 'GET') {
        json(res, 405, { error: 'GET' });
        return true;
      }
      const op = url.searchParams.get('op') ?? '';
      if (!(WINDOW_OPS as readonly string[]).includes(op)) {
        json(res, 404, { error: `the window's reader answers ${WINDOW_OPS.join(', ')}` });
        return true;
      }
      // A bearer token from this server's authorization server names a member (QX-18): every op is answered over that
      // member's own Quilt, as the connector would, so a site holding the token shows the person their own. Without
      // one, the read-only ops over the reader with no key; a personal op is refused with the challenge that names the
      // authorization server.
      let member: { hash: string; witness: Witness } | null = null;
      if (oauth) {
        const b = oauth.bearer(req);
        if (b.kind === 'refused') {
          oauth.challenge(res, b.why);
          return true;
        }
        if (b.kind === 'granted') member = { hash: b.member, witness: b.witness };
      }
      if (!member && !(WINDOW_READ_OPS as readonly string[]).includes(op)) {
        if (oauth) oauth.challenge(res);
        else json(res, 404, { error: `the site's reader answers ${WINDOW_READ_OPS.join(', ')}` });
        return true;
      }
      if (store.hit(`window:${addressHash(req)}`, now().slice(0, 13), readsPerHour)) {
        json(res, 429, { error: "over the hour's limit for reads from here" });
        return true;
      }
      const s = (k: string, max: number): string => (url.searchParams.get(k) ?? '').slice(0, max);
      const input = { query: s('query', 200), link: s('link', 400), before: s('before', 12) };
      try {
        if (member) {
          const q = quiltFor(member.hash, member.witness.client ?? 'site', member.witness);
          if (!q) {
            json(res, 404, { error: 'no such address here' });
            return true;
          }
          json(
            res,
            200,
            await windowAnswer(q, {
              op,
              ...input,
              key: s('key', 64),
              name: s('name', 60),
              id: s('id', 32),
              ...(url.searchParams.has('on') ? { on: url.searchParams.get('on') !== 'false' } : {}),
            }),
          );
        } else json(res, 200, await readerAnswer(op, input));
      } catch (e) {
        json(res, 400, { error: (e as Error).message });
      }
      return true;
    }
    if (path === '/join') {
      if (method === 'GET') {
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': joinPolicy });
        res.end(joinHtml);
        return true;
      }
      if (method === 'POST') {
        if (store.hit(`join:${addressHash(req)}`, now().slice(0, 13), joinsPerHour)) {
          json(res, 429, { error: "over the hour's limit for new addresses from here" });
          return true;
        }
        const made = mint();
        json(res, 201, { address: made.address, url: made.url });
        return true;
      }
    }
    let m: RegExpExecArray | null;
    // The tools over plain HTTP, for an AI that can make a request and holds no MCP client: the list, and one POST a
    // call. The address is the credential here as it is for the connector, and a token for another address is refused.
    if ((m = /^\/mcp\/([0-9a-f]{64})\/tools(?:\/([a-z_]+))?$/.exec(path))) {
      const hash = tokenHash(m[1]!);
      const name = m[2];
      const takes = name === undefined ? 'GET' : 'POST';
      if (method !== takes) {
        json(res, 405, { error: takes });
        return true;
      }
      if (!store.getMember(hash)) {
        json(res, 404, { error: 'no such address here' });
        return true;
      }
      const b = oauth?.bearer(req) ?? { kind: 'none' as const };
      if (b.kind === 'granted' && b.member !== hash) {
        json(res, 403, { error: 'that token is for another address' });
        return true;
      }
      const seat: Seat = { member: hash, witness: b.kind === 'granted' ? b.witness : null };
      if (name === undefined) {
        json(res, 200, { tools: await plainTools(seat) });
        return true;
      }
      if (!isToolName(name) || isCardTool(name)) {
        json(res, 404, { error: 'no such tool' });
        return true;
      }
      const body = await readJson(req);
      if (
        !isRecord(body) ||
        typeof body.model !== 'string' ||
        body.model.length > 80 ||
        !PLAIN_MODEL.test(body.model)
      ) {
        json(res, 400, { error: 'a call names the model that makes it: { "model": "vendor/name", "input": { } }' });
        return true;
      }
      if (body.input !== undefined && !isRecord(body.input)) {
        json(res, 400, { error: "input is an object of the tool's fields" });
        return true;
      }
      const said = await plainCall(seat, body.model, name, body.input ?? {});
      json(res, 'error' in said ? 400 : 200, said);
      return true;
    }
    // What waits on the root of an address whose key is a delegate: the drafts, and the root's answer to one.
    if ((m = /^\/mcp\/([0-9a-f]{64})\/waiting(?:\/(sha256:[0-9a-f]{64}))?$/.exec(path))) {
      const member = tokenHash(m[1]!);
      const id = m[2] as Hash | undefined;
      if (method !== (id ? 'POST' : 'GET')) {
        json(res, 405, { error: id ? 'POST' : 'GET' });
        return true;
      }
      if (!store.getMember(member)) {
        json(res, 404, { error: 'no such address here' });
        return true;
      }
      if (!id) {
        const waiting = waitingOf(member).map(({ blobs: _blobs, ...w }) => ({
          ...w,
          expires: new Date(Date.parse(w.at) + WAITING_DAYS * 86400000).toISOString(),
        }));
        json(res, 200, { waiting });
        return true;
      }
      const said = await answerWaiting(member, id, await readJson(req));
      json(res, 'error' in said ? said.status : 200, 'error' in said ? { error: said.error } : said);
      return true;
    }
    // What the person asked from their own app (APP.md, "What a person asks from their own app"): the asks kept at the
    // address, one made, and one taken back. The token in the path is the person's, as it is for the tools.
    if ((m = /^\/mcp\/([0-9a-f]{64})\/asks(?:\/([0-9a-f]{32}))?$/.exec(path))) {
      const q = quiltFor(tokenHash(m[1]!), undefined);
      const id = m[2];
      if (id ? method !== 'DELETE' : method !== 'GET' && method !== 'POST') {
        json(res, 405, { error: id ? 'DELETE' : 'GET, POST' });
        return true;
      }
      if (!q) {
        json(res, 404, { error: 'no such address here' });
        return true;
      }
      const shown = (a: Ask) => ({
        ...a,
        sentence: q.askSentence(a),
        // An ask not yet handed is dropped two days after it was made, and a handed one a day after it was handed.
        expires: new Date(
          a.handed === null
            ? Date.parse(a.at) + ASK_WAITS_HOURS * 3600000
            : Date.parse(a.handed) + ASK_SHOWN_HOURS * 3600000,
        ).toISOString(),
      });
      if (id) {
        if (!q.dropAsk(id)) json(res, 404, { error: 'no such ask at this address' });
        else json(res, 200, { dropped: id });
        return true;
      }
      if (method === 'GET') {
        json(res, 200, { asks: q.asks().map(shown) });
        return true;
      }
      const body = await readJson(req);
      if (
        !isRecord(body) ||
        typeof body.phrase !== 'string' ||
        (body.problem !== undefined && typeof body.problem !== 'string')
      ) {
        json(res, 400, {
          error: 'an ask is { "phrase": a phrase\'s name, "problem": the hash where the phrase takes one }',
        });
        return true;
      }
      try {
        json(res, 201, { ask: shown(q.keepAsk(body.phrase, body.problem ?? null)) });
      } catch (e) {
        json(res, 400, { error: (e as Error).message });
      }
      return true;
    }
    if ((m = /^\/mcp\/([0-9a-f]{64})(?:\/(key|sheet|rotate|payee))?$/.exec(path))) {
      const token = m[1]!;
      if (m[2] === 'sheet') {
        if (method !== 'GET') {
          json(res, 405, { error: 'GET' });
          return true;
        }
        const s = await sheet(token);
        if (!s) {
          json(res, 404, { error: 'no such address here' });
          return true;
        }
        json(res, 200, s);
        return true;
      }
      // A browser at the address gets the person's sheet; the AI's connector, which asks for JSON or an event stream,
      // gets the MCP transport.
      if (m[2] === undefined && method === 'GET' && (req.headers.accept ?? '').includes('text/html')) {
        if (!store.getMember(tokenHash(token))) {
          json(res, 404, { error: 'no such address here' });
          return true;
        }
        res.writeHead(200, { 'content-type': 'text/html; charset=utf-8', 'content-security-policy': SHEET_POLICY });
        res.end(SHEET_PAGE);
        return true;
      }
      if (m[2] === 'key') {
        if (method !== 'GET') {
          json(res, 405, { error: 'GET' });
          return true;
        }
        const member = store.getMember(tokenHash(token));
        if (!member) {
          json(res, 404, { error: 'no such address here' });
          return true;
        }
        // The funnel (counts.ts): the day the key went home.
        store.markMemberKeyTaken(tokenHash(token), now());
        json(res, 200, {
          address: member.address,
          secret: decrypt(keySecret, member.keyEnc),
          note: 'This is the key itself. Import it into Quilt with quilt init --secret or --from, and treat this address as spent.',
        });
        return true;
      }
      if (m[2] === 'payee') {
        if (method !== 'POST') {
          json(res, 405, { error: 'POST' });
          return true;
        }
        const said = await payee(tokenHash(token), await readJson(req));
        if ('error' in said && typeof said.status === 'number') json(res, said.status, { error: said.error });
        else json(res, 200, said);
        return true;
      }
      if (m[2] === 'rotate') {
        if (method !== 'POST') {
          json(res, 405, { error: 'POST' });
          return true;
        }
        const member = store.getMember(tokenHash(token));
        if (!member) {
          json(res, 404, { error: 'no such address here' });
          return true;
        }
        const said = await rotate(tokenHash(token), member, await readJson(req));
        json(res, 'error' in said ? said.status : 200, 'error' in said ? { error: said.error } : said);
        return true;
      }
      // The bare address is its own credential, as it always was, so a header this server did not issue changes
      // nothing; a token it did is for this address, and brings its witness.
      const b = oauth?.bearer(req) ?? { kind: 'none' as const };
      if (b.kind === 'granted' && b.member !== tokenHash(token)) {
        json(res, 403, { error: 'that token is for another address' });
        return true;
      }
      await mcp(req, res, { member: tokenHash(token), witness: b.kind === 'granted' ? b.witness : null });
      return true;
    }
    return false;
  }

  return { routes, describe: () => oauth?.describe() ?? {}, turn };
}
