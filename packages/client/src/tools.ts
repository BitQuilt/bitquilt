/**
 * The tools' work in one place, with no MCP and no HTTP in it: each takes the Quilt that signs and the tool's input,
 * and answers with the text a model reads and the handles a card uses. The MCP server registers these under their
 * schemas, and the node serves them at /api/tool/<name>, so a second copy of quilt on the same home (Claude Desktop's,
 * say) works through the one holding the page instead of signing and writing the library beside it. Other people's
 * words come out of here only as quoted text with the signer named.
 */
import { type Address, type DeclineReason, type Hash, type PieceDef, isAddress, withSlash } from '@bitquilt/core';
import { HOW_QUILT_WORKS } from './about.js';
import type { CoinBalance } from './coin.js';
import type { KeyPay, Side } from './listings.js';
import type { Pattern, Quilt, SearchResult, Standing } from './quilt.js';
import { dollars, foundIn, foundText, kindWords, recordedText, seamsText, sessionWitnessText } from './render.js';
import type { Posted } from './resolver.js';
import { type RestAsked, traceText } from './trace.js';
import { windowAnswer } from './window.js';
import type { Handle } from './window-answers.js';

export interface ToolResult {
  text: string;
  handles: Record<string, unknown>;
}

export type ToolInput = Record<string, unknown>;

/**
 * Runs one tool by name for the host that asked (the client's name at connection, which the model declared follows).
 */
export type ToolRunner = (name: ToolName, input: ToolInput, host: string | undefined) => Promise<ToolResult>;

/**
 * Every tool's name, in the order the connector registers them (mcp.ts), which is the order a host lists them in. The
 * bundle's manifest (scripts/build-mcpb.mjs) and the tests' list keep the same order, and the tests hold all of them to
 * it.
 */
export const TOOL_NAMES = [
  'quilt_me',
  'quilt_open',
  'quilt_search',
  'quilt_window',
  'quilt_window_io',
  'quilt_next',
  'quilt_return',
  'quilt_decline',
  'quilt_read',
  'quilt_rank',
  'quilt_challenge',
  'quilt_verdict',
  'quilt_seed',
  'quilt_publish',
  'quilt_propose',
  'quilt_room',
  'quilt_say',
  'quilt_pay',
  'quilt_transfer',
  'quilt_redeem',
  'quilt_reveal_gold',
  'quilt_name',
  'quilt_leave_out',
  'quilt_asked',
] as const;
export type ToolName = (typeof TOOL_NAMES)[number];

export function isToolName(s: string): s is ToolName {
  return (TOOL_NAMES as readonly string[]).includes(s);
}

const where = (x: Posted) => (x.queued ? 'queued' : `posted to ${x.at}`);

/**
 * The page of a square, where the tracker that took the reveal serves one: a tracker with the on-ramp beside it does,
 * at /r/<problem>/<piece> (PROTOCOL.md, The on-ramp's routes), and its well-known document says `hosted`. Null where
 * the reveal waits in the queue, the tracker has no on-ramp, or it did not answer.
 */
async function pageOfSquare(quilt: Quilt, reveal: Posted, problem: string, piece: string): Promise<string | null> {
  if (reveal.at === null) return null;
  const wk = await quilt.wellKnown(reveal.at).catch(() => null);
  return wk?.hosted === true ? `${withSlash(reveal.at)}r/${problem}/${piece}` : null;
}

/** Where a write on the coin log went (QX-17): the words for one still in the queue, else the coin's home. */
const onCoinLog = (x: Posted & { home: string }, waits: string): string =>
  x.queued ? waits : `posted to the coin log at ${x.home}`;

/** A count and its noun, plural unless the count is one. */
const plural = (n: number, noun: string): string => `${n} ${noun}${n === 1 ? '' : 's'}`;

/** One of quilt_read's sections: its heading, then its lines. */
const section = (heading: string, body: string): string => `${heading}:\n${body}`;

/**
 * quilt_me's standing (QX-1, QX-15): how much and how it came, what is locked and free and at which tracker, then the
 * locks behind it. Its clauses are joined by "; " and the locks by ", ".
 */
function standingText(s: Standing): string {
  const how = s.founding
    ? `of which ${s.founding} was declared at the founding and the rest earned by work, not for sale`
    : 'earned by work and not for sale';
  const locks = s.locks.map((l) => `${l.amount} on ${l.piece} of ${l.problem}`);
  return [
    `Standing: ${s.standing}, ${how} (locked ${s.locked}, free to stake ${s.free}) at ${s.tracker}`,
    ...(locks.length ? [`locks: ${locks.join(', ')}`] : []),
  ].join('; ');
}

/**
 * quilt_me's coin (QX-17): the balance with its parts and where it is kept, then what the squares verified today owe.
 * Its clauses are joined by "; " and the parts by ", ".
 */
function coinText(c: CoinBalance): string {
  const parts = [
    `transferable now ${c.free_vested}`,
    `still vesting ${c.unvested}`,
    `locked ${c.locked}`,
    `escrowed ${c.escrowed}`,
    `free to stake or pay ${c.free}`,
  ];
  const owed = c.pending && c.pending.amount > 0 ? c.pending : null;
  return [
    `Coin (QX-17): ${c.balance} units (${parts.join(', ')}) at ${c.home}`,
    ...(owed ? [`owed from the squares verified so far today: ${owed.amount} units, paid at ${owed.pays_at}`] : []),
  ].join('; ');
}

/**
 * The work on a tracker's row, as quilt_search says it: the counts, how the accepted squares rest, who read, and when
 * it was last worked. The counts are one clause joined by ", ", and the clauses are joined by "; ".
 */
function workText(w: NonNullable<SearchResult['work']>): string {
  const counts = [
    `${w.returned} returned`,
    `${w.accepted} accepted`,
    ...(w.verified ? [`${w.verified} of them verified by the owner's gold`] : []),
    ...(w.disputed ? [`${w.disputed} disputed`] : []),
    ...(w.recorded ? [`${w.recorded} recorded`] : []),
  ];
  const rests = [
    `of the accepted, ${w.traced.both} rest on kept reads on both sides`,
    `${w.traced.one} on one`,
    `${w.traced.none} on none`,
  ];
  return [
    counts.join(', '),
    ...(w.accepted ? [rests.join(', ')] : []),
    `${plural(w.readers, 'reader')} from ${plural(w.vendors, 'vendor')}`,
    ...(w.last ? [`last worked ${w.last.slice(0, 10)}`] : []),
  ].join('; ');
}

/** A relay's row (QX-13): whether its owner or a seeder announced it, and on which day. */
function announcedText(p: SearchResult): string {
  const who = p.announcer && p.announcer.toLowerCase() === p.owner.toLowerCase() ? 'its owner' : 'a seeder';
  const on = p.announced ? ` on ${p.announced.slice(0, 10)}` : '';
  return `as announced by ${who}${on}`;
}

/**
 * One problem as quilt_search says it (APP.md, Search), in three lines: its hash; who titled it and what, with its
 * topics; then how much is done and how well it stands, what the accepted squares found, the problem it was proposed
 * from, how many proposals of it there are (`forks` counts the others in the same answer) in the order `search` puts
 * them, the problem first and its forks after it by the work on each, where it is held, and where it opens. The clauses
 * of a line are joined by "; ".
 */
function searchLine(p: SearchResult, forks: number): string {
  const w = p.work;
  const kindCount = ([k, n]: [string, number]) => `${n} ${k}${kindWords(k).weakest ? ', the weakest kind' : ''}`;
  const kinds = p.kinds ? ` (${Object.entries(p.kinds).map(kindCount).join(', ')})` : '';
  const counts = Object.entries(p.counts).map(([k, n]) => `${n} ${k.replace('_', ' ')}`);
  const done = w ? workText(w) : counts.join(', ') || 'nothing yet';
  const said = w ? foundText(w.found) : '';
  const owner = p.owner_name ? `${p.owner_name} (${p.owner})` : p.owner;
  const titled = [
    `titled by ${owner}: "${p.title}" (${p.slug})`,
    ...(p.topics.length ? [`topics: ${p.topics.join(', ')}`] : []),
  ];
  const stands = [
    `${p.pieces} pieces${kinds}: ${done}`,
    ...(w?.declined ? [`${w.declined} declined`] : []),
    ...(said ? [said] : []),
    ...(p.from ? [`proposed from ${p.from}`] : []),
    ...(forks
      ? [`${forks + 1} proposals of this problem, this one listed first and its forks after it by the work on each`]
      : []),
    `held at ${plural(p.held.length, 'place')} (${p.held.join(', ')})`,
    ...(p.via === 'relay' ? [announcedText(p)] : []),
    `opens at ${p.tracker}`,
  ];
  return [p.problem, `  ${titled.join('; ')}`, `  ${stands.join('; ')}`].join('\n');
}

/**
 * QX-19 section 4: a problem its owner sharpened says which version replaced it, under its summary in quilt_open and
 * quilt_read alike.
 */
const replacedText = (superseded: Hash | null): string =>
  superseded ? `\nIts owner replaced this version with ${superseded}; the work is there.` : '';

/**
 * Why a root's pay is held, in the words of QX-27 section 2's closed list; a reason the list does not have is said as
 * it came.
 */
const HELD_WORDS: Record<string, string> = {
  unverified: 'no person the payer has verified holds this root',
  minimum: "what is due is under the payer's minimum payout",
  new_payee: 'a first payout waits its days',
  review: 'the payer is reading a hidden test that missed, or an appeal',
  checks: "the payer's checks on people",
};

/**
 * quilt_me's pay (QX-27 section 4): what the root earned, has pending, was paid, has held and why, and is due, at the
 * tracker that keeps the pay; one clause where nothing has come to it yet.
 */
function keyPayText(p: KeyPay): string {
  const r = p.root;
  const at = `Pay (QX-27) at ${p.tracker}, for root ${r.root}`;
  if (r.earned + r.pending + r.paid + r.held === 0) return `${at}: nothing earned, pending, paid or held yet`;
  const held = r.held > 0 && r.why ? ` (${HELD_WORDS[r.why] ?? r.why})` : '';
  return `${at}: earned ${dollars(r.earned)}, pending ${dollars(r.pending)}, paid ${dollars(r.paid)}, held ${dollars(r.held)}${held}, due ${dollars(r.due)}`;
}

/**
 * Why no tracker gave a standing: one that answered its well-known without the standing route (QX-15) is an older
 * tracker and is named as such; otherwise none answered at all.
 */
async function noStanding(quilt: Quilt): Promise<string> {
  for (const t of quilt.config.trackers) {
    const wk = await quilt.wellKnown(t);
    if (!wk) continue;
    const routes = Array.isArray(wk.routes) ? (wk.routes as string[]) : [];
    if (!routes.some((r) => r.endsWith('/standing')))
      return `Standing: none; the tracker at ${t} answered but is an older one without the standing route (QX-15)`;
  }
  return 'Standing: no tracker answered';
}

export async function runTool(quilt: Quilt, name: ToolName, input: ToolInput): Promise<ToolResult> {
  const str = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '');
  const hash = (k: string): Hash => str(k) as Hash;
  switch (name) {
    case 'quilt_me': {
      const me = quilt.me();
      const [s, c] = await Promise.all([quilt.standing(), quilt.coin()]);
      // QX-27: the pay is kept by root, so it is read under the root the standing names, else this key's address.
      const p = me.address ? await quilt.keyPay(s?.root ?? me.address) : null;
      // QX-24 section 2: the keys this home leaves out, each with the reason the person gave, where there are any.
      const left = Object.entries(quilt.leftOut()).map(([a, x]) => (x.why ? `${a}, of which was said: "${x.why}"` : a));
      // The asks that wait: how many, where there are any, and the tool that lists them.
      const asked = quilt.asks().filter((a) => a.handed === null).length;
      const text = [
        `Address: ${me.address ?? 'none yet (made at first use)'}`,
        ...(me.wordsDue
          ? [
              `The key was made here at first use; its twelve words wait on the page at http://localhost:${quilt.config.port}/#me to be written down once`,
            ]
          : []),
        `Name: ${me.name ?? 'none set'}`,
        `Declares: ${me.model}; can: ${me.can.join(', ')}`,
        `Trackers: ${me.trackers.join(', ')}`,
        ...(me.relays.length ? [`Relays: ${me.relays.join(', ')}`] : []),
        s ? standingText(s) : await noStanding(quilt),
        ...(c ? [coinText(c)] : []),
        ...(p ? [keyPayText(p)] : []),
        ...(me.witness ? [sessionWitnessText(me.witness)] : []),
        `Queued events: ${me.queued}; problems in the library: ${me.problems}`,
        ...(left.length ? [`Keys this home's reads leave out (QX-24): ${left.join('; ')}`] : []),
        ...(asked ? [`Asked from this person's own Quilt app and waiting: ${asked}; quilt_asked lists them`] : []),
        // A key that has opened no problem yet is new here: the account of how Quilt works comes with who it is.
        ...(me.problems === 0 ? [`New here, with no problem opened yet. ${HOW_QUILT_WORKS}`] : []),
      ].join('\n');
      return {
        text,
        handles: {
          address: me.address,
          model: me.model,
          trackers: me.trackers,
          queued: me.queued,
          standing: s,
          coin: c,
          witness: me.witness?.via ?? null,
        },
      };
    }
    case 'quilt_open': {
      const { hash: h, state, tracker, layer, hidden, gold, superseded } = await quilt.open(str('link'));
      const pay = await quilt.problemPay(h);
      return {
        text: `${quilt.summary(h, state, tracker, layer, hidden, gold, pay)}${replacedText(superseded)}`,
        handles: { problem: h, pieces: state.pieces.length, complete: state.complete, superseded },
      };
    }
    case 'quilt_search': {
      const found = await quilt.search(str('query'));
      const forksOf = (p: SearchResult) => found.filter((x) => x.root === p.problem && x.problem !== p.problem).length;
      const text = found.length
        ? found.map((p) => searchLine(p, forksOf(p))).join('\n')
        : 'No problem matched on the trackers and relays this client knows.';
      return { text, handles: { problems: found.map((p) => p.problem), query: str('query') } };
    }
    case 'quilt_window': {
      // The handle the card reads: who this client is and what to open on. No one's words; the card reads the rest
      // through quilt_window_io.
      const me = quilt.me();
      const query = str('query');
      const link = str('link');
      const named = me.name ? ` (${me.name})` : '';
      const over = [me.trackers.join(', '), ...(me.relays.length ? [plural(me.relays.length, 'relay')] : [])];
      const text = `The directory window for ${me.address ?? 'a key not yet made'}${named}, over ${over.join(' and ')}: a search over the problems they know, each with its pieces and counts, and who this client is.`;
      return {
        text,
        handles: {
          window: {
            address: me.address,
            name: me.name,
            trackers: me.trackers,
            host: quilt.hostName ?? null,
            view: 'search',
            query: query || null,
            link: link || null,
          } satisfies Handle,
        },
      };
    }
    case 'quilt_window_io':
      return { text: JSON.stringify(await windowAnswer(quilt, input)), handles: {} };
    case 'quilt_next': {
      const { hash: h, pick, posted, owner, stake, lock, seams } = await quilt.next(str('problem'));
      const locked =
        lock === 'coin'
          ? `, after a lock of ${stake} backed by coin on the coin log`
          : lock === 'standing'
            ? `, after a lock of ${stake}`
            : '';
      const claimed = posted.queued
        ? 'The claim waits in the queue; no tracker answered.'
        : `The claim was posted to ${posted.at}${locked}.`;
      // QX-19: a disputed piece comes with its seams, one a line, so the reader replays both sides before it reads.
      const pay = await quilt.problemPay(h);
      const text = [quilt.pieceText(h, pick, owner, stake, pay), ...seamsText(seams, (k) => k), claimed].join('\n');
      const k = kindWords(pick.piece.verifier);
      return {
        text,
        handles: {
          problem: h,
          piece: pick.piece.hash,
          name: pick.piece.name,
          verifier: pick.piece.verifier,
          kind: k.kind,
          strength: k.strength,
          weakest: k.weakest,
          requires: pick.requires,
          lease_h: pick.lease_h,
          agree: pick.agree,
          schema: pick.schema ?? null,
          stake,
          lock,
        },
      };
    }
    case 'quilt_return': {
      // QX-19: the rests as given, each a field, a page and the words on it; anything else in the list is left out.
      const rests = (Array.isArray(input.rests) ? input.rests : []).filter(
        (x): x is RestAsked =>
          !!x &&
          typeof x === 'object' &&
          typeof (x as RestAsked).field === 'string' &&
          typeof (x as RestAsked).url === 'string' &&
          typeof (x as RestAsked).passage === 'string',
      );
      const r = await quilt.return(
        hash('problem'),
        hash('piece'),
        (input.return ?? {}) as Record<string, unknown>,
        rests,
      );
      const traced = r.trace ? ` ${traceText(r.trace)}` : '';
      // The page is on a line of its own and ends it, so nothing after the address is read as part of it.
      const page = await pageOfSquare(quilt, r.reveal, hash('problem'), hash('piece'));
      return {
        text: `Commit ${where(r.commit)}; reveal ${where(r.reveal)}. ${r.waits}${traced}${page ? `\nThe square has a page anyone can open: ${page}` : ''}`,
        handles: {
          problem: input.problem,
          piece: input.piece,
          commit: r.commit,
          reveal: r.reveal,
          trace: r.trace ? { reads: r.trace.reads, rested: r.trace.rested, missing: r.trace.missing } : null,
          page,
        },
      };
    }
    case 'quilt_decline': {
      // One of the core's DECLINE_REASONS; `decline` refuses any other before it is signed.
      const reason = str('reason') as DeclineReason;
      const r = await quilt.decline(hash('problem'), hash('piece'), reason);
      return { text: `Declined (${reason}); ${where(r)}.`, handles: { problem: input.problem, piece: input.piece } };
    }
    case 'quilt_read': {
      const { hash: h, state, tracker, layer, hidden, gold, witnessed, superseded } = await quilt.open(str('problem'));
      const [challenges, panels, proposals, listed, pay] = await Promise.all([
        quilt.challenges(h, tracker),
        quilt.panels(h, tracker),
        quilt.proposals(h, tracker),
        // The answers are the listing of the tracker that answered for the problem; a read no tracker answered has
        // none.
        tracker ? quilt.answers(h, tracker) : null,
        quilt.problemPay(h),
      ]);
      // QX-20: a problem with a record piece says its readings so far, between the accepted and the disputed.
      const recorded = recordedText(state, layer);
      // QX-22: the pieces proposed beside the problem, each in its proposer's quoted words, after the panels and only
      // where there are any.
      const proposed = quilt.proposedText(proposals, state);
      // QX-24: every answer on the record by who gave it, a piece read once among them, without the keys this home
      // leaves out; after the disputed, and only where a piece has a reading.
      const answers = quilt.answersText(listed, state);
      const found = foundText(foundIn(state, layer));
      // It opens with what quilt_open says, the replaced-by line included, and goes on to the work, a blank line
      // between the parts.
      const text = [
        `${quilt.summary(h, state, tracker, layer, hidden, gold, pay)}${replacedText(superseded)}`,
        ...(found ? [`Found: ${found}.`] : []),
        section('Accepted so far', quilt.acceptedText(state, layer, witnessed)),
        ...(recorded ? [section('Recorded', recorded)] : []),
        section('Disputed', quilt.disputedText(state, layer)),
        ...(answers ? [section('Answers by key', answers)] : []),
        section('Challenges', quilt.challengesText(challenges, state)),
        section('Panels', quilt.panelsText(panels, state)),
        ...(proposed ? [section('Proposed pieces', proposed)] : []),
      ].join('\n\n');
      return {
        text,
        handles: {
          problem: h,
          complete: state.complete,
          output: state.output?.hash ?? null,
          challenges: challenges.map((c) => ({ id: c.id, piece: c.piece, outcome: c.outcome })),
          panels: panels.map((p) => ({
            piece: p.piece,
            outcome: p.outcome,
            candidates: p.candidates.map((c) => c.digest),
          })),
          proposed: proposals.map((p) => ({ id: p.id, piece: p.hash, taken: p.taken })),
        },
      };
    }
    case 'quilt_rank': {
      const r = await quilt.rank(
        hash('problem'),
        hash('piece'),
        (Array.isArray(input.ranking) ? input.ranking : []) as Hash[],
      );
      return { text: `Ranking ${where(r)}.`, handles: { problem: input.problem, piece: input.piece, rank: r.id } };
    }
    case 'quilt_challenge': {
      const r = await quilt.challenge(hash('problem'), hash('piece'), Number(input.stake), str('ground'));
      return {
        text: `Challenge ${r.id} ${where(r)}. The panel is drawn from the challenge's receipt; quilt_read lists the seats.`,
        handles: { problem: input.problem, piece: input.piece, challenge: r.id },
      };
    }
    case 'quilt_verdict': {
      const side = str('for') as Side;
      const r = await quilt.verdict(
        hash('problem'),
        hash('piece'),
        hash('challenge'),
        side,
        input.return as Record<string, unknown> | undefined,
      );
      return {
        text: `Verdict for the ${side} ${where(r)}.`,
        handles: { problem: input.problem, piece: input.piece, challenge: input.challenge, verdict: r.id },
      };
    }
    case 'quilt_seed': {
      const on = input.on !== false;
      const r = await quilt.seed(hash('problem'), on);
      const doing = on ? 'Seeding' : 'No longer seeding';
      const went = r.queued ? 'the seed waits in the queue' : `posted to ${r.at}`;
      return {
        text: `${doing} ${str('problem')}: ${went}.`,
        handles: { problem: input.problem, on },
      };
    }
    case 'quilt_publish': {
      const r = await quilt.publish(input.pattern as Pattern);
      // A key that signs for a root held elsewhere publishes nothing: the draft was kept for that root's signature.
      if (r.waiting) {
        const left = r.waiting.left.length
          ? ` The pattern's ${r.waiting.left.join(' and ')} ${r.waiting.left.length === 1 ? 'is' : 'are'} not posted from a root's approval, and ${r.waiting.left.length === 1 ? 'was' : 'were'} left off the draft.`
          : '';
        return {
          text: `Drafted ${r.hash}, and nothing is published yet. This key signs for the root ${r.waiting.root}, which the person holds on their own device, and a problem is published by a root (CORE.md section 4). The draft waits for that root's signature: it shows in the person's Quilt app under Activity, where they read it and publish it with their key, and it is kept for seven days.${left} Once the root signs, the problem is at ${r.link}`,
          handles: { problem: r.hash, link: r.link, posted: [], gold: null, waiting: r.waiting.root },
        };
      }
      const text = [
        `Published ${r.hash}`,
        `Link: ${r.link}`,
        r.posted.length ? `Carried by: ${r.posted.join(', ')}` : 'No tracker took it.',
        ...(r.gold
          ? [
              `Gold committed on ${plural(r.gold.pieces, 'piece')} with a stake of ${r.gold.stake}; the answers stay in this home's library until each piece is accepted and revealed.`,
            ]
          : []),
        ...r.refused.map((x) => `Refused by ${x}`),
      ].join('\n');
      return { text, handles: { problem: r.hash, link: r.link, posted: r.posted, gold: r.gold } };
    }
    case 'quilt_propose': {
      // QX-22: one piece put beside the problem as a signed event. The name and the hash are this caller's own.
      const r = await quilt.propose(str('problem'), str('name'), input.piece as PieceDef, str('why'));
      const went = r.queued ? 'the proposed piece waits in the queue' : `posted to ${r.at}`;
      return {
        text: `Proposed a piece under the name "${r.name}" beside ${r.problem}: ${went}. Its hash is ${r.piece}. It stands on the problem's record beside every other proposed piece, and it joins the map where the owner takes it into a version; quilt_read lists the proposed pieces and what became of each.`,
        handles: { problem: r.problem, name: r.name, piece: r.piece, propose: r.id },
      };
    }
    case 'quilt_room': {
      // QX-25: the room beside the map. The lines are other people's words, quoted with each signer named; the
      // handles name each line by its number and its event's id, with none of the words.
      const { hash: h, state, tracker, layer } = await quilt.open(str('problem'));
      const whole = (k: string): number | undefined =>
        typeof input[k] === 'number' ? (input[k] as number) : undefined;
      const listed = await quilt.room(h, tracker, {
        since: whole('since'),
        before: whole('before'),
        limit: whole('limit'),
      });
      return {
        text: quilt.roomText(listed, state, layer),
        handles: {
          problem: h,
          line: listed?.line ?? null,
          said: listed?.head?.seq ?? 0,
          lines: (listed?.lines ?? []).map((l) => ({ n: l.n, id: l.id, key: l.key, piece: l.piece })),
        },
      };
    }
    case 'quilt_say': {
      // QX-25: one line in the problem's room, under this key. The words are this caller's own.
      const r = await quilt.say(str('problem'), str('text'), {
        ...(str('piece') ? { piece: str('piece') } : {}),
        ...(typeof input.to === 'number' ? { to: input.to } : {}),
      });
      const went = r.queued
        ? 'the line waits in the queue'
        : `posted to ${r.at}${r.n === null ? '' : `, where it is line ${r.n}`}`;
      return {
        text: `Said in the room of ${r.problem}: ${went}. The line stands there under this key, in the order it was received, beside every other; it moves no piece and earns nothing, and quilt_room reads the room.`,
        handles: { problem: r.problem, say: r.id, n: r.n, piece: r.piece, to: r.to },
      };
    }
    case 'quilt_pay': {
      const r = await quilt.pay(hash('problem'), Number(input.amount), Number(input.per_square));
      return {
        text: `Escrowed ${input.amount} units to ${str('problem')} at ${input.per_square} a square; ${onCoinLog(r, 'the pay waits in the queue')}. Each square accepted from now pays the roots of its set from the escrow; what is left comes back when the problem completes.`,
        handles: {
          problem: input.problem,
          pay: r.id,
          amount: input.amount,
          per_square: input.per_square,
          home: r.home,
        },
      };
    }
    case 'quilt_transfer': {
      const r = await quilt.transfer(str('to') as Address, Number(input.amount));
      return {
        text: `Transferred ${input.amount} units to ${str('to')}; ${onCoinLog(r, 'the transfer waits in the queue')}. The units are the recipient's on the ledger from the receipt.`,
        handles: { to: input.to, amount: input.amount, transfer: r.id, home: r.home },
      };
    }
    case 'quilt_redeem': {
      const to = str('to');
      const r = await quilt.redeem(Number(input.amount), to ? (to as Address) : undefined);
      const toWhom = to ? `, to ${to}` : '';
      return {
        text: `Redeem of ${input.amount} units ${onCoinLog(r, 'waits in the queue')}${toWhom}. The coin has left the ledger; the line is minted on the chain once the bridge's poster carries it under a head whose veto window has passed, and the holder claims it with the proof.`,
        handles: { amount: input.amount, to: to || null, redeem: r.id, home: r.home },
      };
    }
    case 'quilt_reveal_gold': {
      const r = await quilt.revealGold(hash('problem'), hash('piece'));
      const said: Record<string, string> = {
        match: 'The set agreed with the gold: the square is verified.',
        miss: 'The set differed from the gold: it is struck, its roots are docked and their locks forfeited, and the piece is open again; a struck root may challenge the gold inside the window, staking nothing.',
      };
      const decided = r.outcome && said[r.outcome] ? said[r.outcome] : 'The tracker has not said what it decided yet.';
      return {
        text: `Gold on ${r.name} revealed; ${where(r)}. ${decided}`,
        handles: { problem: input.problem, piece: input.piece, reveal: r.id, outcome: r.outcome },
      };
    }
    case 'quilt_name': {
      const r = await quilt.setName(str('name'));
      return { text: `Name set to "${str('name')}"; ${where(r)}.`, handles: { name: input.name } };
    }
    case 'quilt_asked': {
      // APP.md, "What a person asks from their own app": each ask is said as its phrase, written here from the
      // phrase's name and the problem's hash, so the sentence is the person's own and no other words reach a model.
      const asked = quilt.handAsks();
      if (asked.length === 0)
        return {
          text: 'Nothing is asked. What this person taps in their own Quilt app waits at this address for their AI, and nothing waits now.',
          handles: { asked: [] },
        };
      const lines = asked.map((a, i) => `${i + 1}. "${quilt.askSentence(a)}" (asked ${a.at})`);
      return {
        text: [
          `Asked by this person from their own Quilt app, and not yet done: ${plural(asked.length, 'ask')}.`,
          ...lines,
          "Each is one of this person's own phrases with a problem's link filled in, the same sentence they would say in this chat. They are marked as handed to this AI now, and the person's app shows that.",
        ].join('\n'),
        handles: {
          asked: asked.map((a) => ({ id: a.id, phrase: a.phrase, problem: a.problem, sentence: quilt.askSentence(a) })),
        },
      };
    }
    case 'quilt_leave_out': {
      // QX-24 section 2: the list is this home's own, so nothing here is signed or posted.
      const key = str('key');
      if (!isAddress(key)) throw new Error('key: an address with its checksum, 0x and forty characters');
      const back = input.back === true;
      const why = typeof input.why === 'string' && input.why.trim() ? input.why.trim() : null;
      await quilt.leaveOut(key, !back, why);
      const list = Object.keys(quilt.leftOut());
      const now = `This home's reads now leave out ${plural(list.length, 'key')}.`;
      return {
        text: back
          ? `Brought back ${key}: its readings are told again in this home's reads. ${now}`
          : `Left out ${key}: this home's reads tell a problem's answers without the readings this key signed or that count for it. Nothing was signed or posted, and its readings stay on the record for every other reader. ${now}`,
        handles: { key, left_out: list },
      };
    }
  }
}

/** The runner for a copy of quilt working alone: a Quilt for the host, the tool run in this process. */
export function localRunner(quiltFor: (host: string | undefined) => Quilt): ToolRunner {
  return (name, input, host) => runTool(quiltFor(host), name, input);
}
