/**
 * The text runTool gives a model for each tool tool-text.test.ts does not pin, pinned whole: quilt_window, quilt_next,
 * quilt_return, quilt_decline, quilt_rank, quilt_challenge, quilt_verdict, quilt_seed, quilt_publish, quilt_propose,
 * quilt_pay, quilt_transfer, quilt_redeem, quilt_reveal_gold and quilt_name. With tool-text.test.ts, that is every
 * tool whose text a model reads; quilt_window_io answers the card with JSON, which window.test.ts holds. The Quilt
 * answers each with fixed values, so what is held is the framing tools.ts builds around them: a change that moves a
 * space, a separator or a clause fails here. The inputs take each side of every condition tools.ts puts on that text,
 * and of each condition in traceText, which quilt_return's text ends with.
 */
import { describe, expect, it } from 'vitest';
import type { Address, Hash } from '@bitquilt/core';
import { type Config, DEFAULT_CONFIG } from '../src/config.js';
import type { Seam } from '../src/listings.js';
import { type Handed, Quilt } from '../src/quilt.js';
import { Resolver } from '../src/resolver.js';
import { runTool } from '../src/tools.js';
import { tempHome } from './helpers.js';

type Answers = Partial<
  Pick<
    Quilt,
    | 'me'
    | 'next'
    | 'pieceText'
    | 'return'
    | 'decline'
    | 'rank'
    | 'challenge'
    | 'verdict'
    | 'seed'
    | 'publish'
    | 'propose'
    | 'pay'
    | 'transfer'
    | 'redeem'
    | 'revealGold'
    | 'setName'
    | 'wellKnown'
  >
>;

/** A Quilt whose reads and writes answer fixed values; the text around them is still built by runTool. */
function answering(answers: Answers): Quilt {
  const config: Config = { ...DEFAULT_CONFIG, trackers: ['https://t.example/'] };
  return Object.assign(new Quilt(config, null, new Resolver(config, tempHome())), answers);
}

const A64 = `sha256:${'a'.repeat(64)}` as Hash;
const B64 = `sha256:${'b'.repeat(64)}` as Hash;
const T = 'https://t.example/';
const posted = { at: T, queued: false };
const queued = { at: null, queued: true };
const text = async (quilt: Quilt, name: Parameters<typeof runTool>[1], input: Record<string, unknown> = {}) =>
  (await runTool(quilt, name, input)).text;

type Me = ReturnType<Quilt['me']>;
const me =
  (over: Partial<Me>): (() => Me) =>
  () => ({
    address: '0x1111111111111111111111111111111111111111',
    name: 'Ada',
    model: 'anthropic/claude',
    can: [],
    trackers: [T, 'https://u.example/'],
    mirrors: [],
    relays: [],
    queued: 0,
    problems: 0,
    wordsDue: false,
    witness: null,
    ...over,
  });

describe('quilt_window', () => {
  it('names who this client is and what the window searches over: the trackers and the relays, one or many or none', async () => {
    const tail = ': a search over the problems they know, each with its pieces and counts, and who this client is.';
    expect(await text(answering({ me: me({ relays: ['wss://a/', 'wss://b/'] }) }), 'quilt_window')).toBe(
      `The directory window for 0x1111111111111111111111111111111111111111 (Ada), over https://t.example/, https://u.example/ and 2 relays${tail}`,
    );
    expect(
      await text(
        answering({ me: me({ address: null, name: null, trackers: [T], relays: ['wss://a/'] }) }),
        'quilt_window',
      ),
    ).toBe(`The directory window for a key not yet made, over https://t.example/ and 1 relay${tail}`);
    expect(await text(answering({ me: me({ trackers: [T] }) }), 'quilt_window')).toBe(
      `The directory window for 0x1111111111111111111111111111111111111111 (Ada), over https://t.example/${tail}`,
    );
  });
});

describe('quilt_next', () => {
  const seam: Seam = {
    field: 'verdict',
    why: 'source',
    sides: [
      {
        key: '0xaaa',
        name: 'Ada',
        value: 'supports',
        read: { url: 'https://a.example/', hash: A64, at: '2026-11-07T00:00:00.000Z' },
        span: [3, 12],
        passage: 'the words',
      },
      { key: '0xbbb', value: 'contradicts', read: null, span: null, passage: null, aside: true },
    ],
  };
  const handed =
    (over: Partial<Handed>): (() => Promise<Handed>) =>
    async () => ({
      hash: A64,
      // The pick as far as the handles read it; the piece's text is pieceText's, answered below.
      pick: {
        piece: { hash: B64, name: 'cite/1', verifier: 'agree' },
        requires: [],
        lease_h: 2,
        agree: [],
      } as unknown as Handed['pick'],
      posted,
      owner: 'Ada',
      ownerKey: '0x00000000000000000000000000000000000000Ad' as Address,
      stake: 0,
      lock: null,
      seams: [],
      held: null,
      ...over,
    });
  const quilt = (over: Partial<Handed>) =>
    answering({
      next: handed(over),
      pieceText: (h, _pick, owner, stake) => `The piece of ${h} by ${owner}, stake ${stake}.`,
    });

  it('says the piece, then its seams one a line, then where the claim went and the lock posted before it', async () => {
    expect(await text(quilt({ seams: [seam], stake: 3, lock: 'coin' }), 'quilt_next')).toBe(
      [
        `The piece of ${A64} by Ada, stake 3.`,
        `On verdict, the two rest on different reads: Ada rests it on "the words" at https://a.example/ (${A64}, bytes 3 to 12); 0xbbb rests it on nothing kept, and that reading is set aside until it does.`,
        'The claim was posted to https://t.example/, after a lock of 3 backed by coin on the coin log.',
      ].join('\n'),
    );
    expect(await text(quilt({ stake: 2, lock: 'standing' }), 'quilt_next')).toBe(
      [`The piece of ${A64} by Ada, stake 2.`, 'The claim was posted to https://t.example/, after a lock of 2.'].join(
        '\n',
      ),
    );
    expect(await text(quilt({}), 'quilt_next')).toBe(
      [`The piece of ${A64} by Ada, stake 0.`, 'The claim was posted to https://t.example/.'].join('\n'),
    );
    expect(await text(quilt({ posted: queued }), 'quilt_next')).toBe(
      [`The piece of ${A64} by Ada, stake 0.`, 'The claim waits in the queue; no tracker answered.'].join('\n'),
    );
  });

  it('says a piece this key holds and has not answered was handed again, and nothing more claimed (QX-28)', async () => {
    expect(await text(quilt({ held: '2026-12-12T10:00:00.000Z' }), 'quilt_next')).toBe(
      [
        `The piece of ${A64} by Ada, stake 0.`,
        'This key claimed this piece at 2026-12-12T10:00:00.000Z and has not answered it yet, so nothing more was claimed.',
      ].join('\n'),
    );
  });
});

describe('quilt_return', () => {
  type Returned = Awaited<ReturnType<Quilt['return']>>;
  const waits = 'The piece waits for a second return from another vendor.';
  /** A tracker's well-known document: one with no on-ramp beside it unless a case says otherwise. */
  const returned = (over: Partial<Returned>, wellKnown: Record<string, unknown> | null = { quilt: 1, hosted: false }) =>
    answering({
      return: async () => ({ commit: posted, reveal: posted, waits, trace: null, ...over }),
      wellKnown: async () => wellKnown,
    });
  const input = { problem: A64, piece: B64, return: { verdict: 'supports' } };
  const missing = [{ field: 'date', url: 'https://b.example/', why: 'the passage is not on the page' }];

  it('says where the commit and the reveal went and what the piece waits for, with no trace when none was asked', async () => {
    expect(await text(returned({}), 'quilt_return', input)).toBe(
      `Commit posted to https://t.example/; reveal posted to https://t.example/. ${waits}`,
    );
    expect(await text(returned({ commit: queued, reveal: queued }), 'quilt_return', input)).toBe(
      `Commit queued; reveal queued. ${waits}`,
    );
  });

  it("names the square's page on a line of its own where the tracker that took the reveal has the on-ramp", async () => {
    const head = `Commit posted to https://t.example/; reveal posted to https://t.example/. ${waits}`;
    const page = `https://t.example/r/${A64}/${B64}`;
    const hosted = { quilt: 1, hosted: true };
    expect(await text(returned({}, hosted), 'quilt_return', input)).toBe(
      `${head}\nThe square has a page anyone can open: ${page}`,
    );
    expect((await runTool(returned({}, hosted), 'quilt_return', input)).handles.page).toBe(page);
    // After the trace, where there is one.
    expect(
      await text(
        returned({ trace: { posted, reads: 1, rested: ['verdict'], missing: [] } }, hosted),
        'quilt_return',
        input,
      ),
    ).toBe(
      `${head} Trace posted to https://t.example/: verdict rests on 1 kept read (QX-19).\nThe square has a page anyone can open: ${page}`,
    );
    // No page where the reveal waits in the queue, the tracker did not answer, or it has no on-ramp.
    expect(await text(returned({ reveal: queued }, hosted), 'quilt_return', input)).toBe(
      `Commit posted to https://t.example/; reveal queued. ${waits}`,
    );
    expect(await text(returned({}, null), 'quilt_return', input)).toBe(head);
    expect((await runTool(returned({}), 'quilt_return', input)).handles.page).toBeNull();
  });

  it('ends with the trace: posted or queued, one read or many, refused, or not posted, and what was left out', async () => {
    const head = `Commit posted to https://t.example/; reveal posted to https://t.example/. ${waits}`;
    const traced = async (trace: Returned['trace']) => text(returned({ trace }), 'quilt_return', input);
    expect(await traced({ posted, reads: 1, rested: ['verdict'], missing: [] })).toBe(
      `${head} Trace posted to https://t.example/: verdict rests on 1 kept read (QX-19).`,
    );
    expect(await traced({ posted: queued, reads: 2, rested: ['verdict', 'date'], missing: [] })).toBe(
      `${head} Trace queued: verdict, date rest on 2 kept reads (QX-19).`,
    );
    expect(await traced({ posted, reads: 1, rested: ['verdict'], missing })).toBe(
      `${head} Trace posted to https://t.example/: verdict rests on 1 kept read (QX-19). Left out: date at https://b.example/ (the passage is not on the page).`,
    );
    expect(
      await traced({
        posted: { at: null, queued: false, error: 'the read is too large' },
        reads: 1,
        rested: [],
        missing,
      }),
    ).toBe(
      `${head} The trace was refused: the read is too large. Left out: date at https://b.example/ (the passage is not on the page).`,
    );
    expect(await traced({ posted: null, reads: 0, rested: [], missing })).toBe(
      `${head} No trace was posted: nothing the return names could be found. Left out: date at https://b.example/ (the passage is not on the page).`,
    );
    expect(await traced({ posted: null, reads: 0, rested: [], missing: [] })).toBe(
      `${head} No trace was posted: nothing the return names could be found.`,
    );
  });
});

describe('the writes that say only where they went', () => {
  const at = { ...posted, id: B64 };
  const waiting = { ...queued, id: B64 };

  it('quilt_decline says the reason and where the decline went', async () => {
    const input = { problem: A64, piece: B64, reason: 'unclear' };
    expect(await text(answering({ decline: async () => posted }), 'quilt_decline', input)).toBe(
      'Declined (unclear); posted to https://t.example/.',
    );
    expect(await text(answering({ decline: async () => queued }), 'quilt_decline', input)).toBe(
      'Declined (unclear); queued.',
    );
  });

  it('quilt_rank says where the ranking went', async () => {
    const input = { problem: A64, piece: B64, ranking: [A64, B64] };
    expect(await text(answering({ rank: async () => at }), 'quilt_rank', input)).toBe(
      'Ranking posted to https://t.example/.',
    );
    expect(await text(answering({ rank: async () => waiting }), 'quilt_rank', input)).toBe('Ranking queued.');
  });

  it('quilt_challenge names the challenge, where it went, and where the panel is drawn and listed', async () => {
    const tail = ". The panel is drawn from the challenge's receipt; quilt_read lists the seats.";
    const input = { problem: A64, piece: B64, stake: 1, ground: 'The quote is not on the page.' };
    expect(await text(answering({ challenge: async () => at }), 'quilt_challenge', input)).toBe(
      `Challenge ${B64} posted to https://t.example/${tail}`,
    );
    expect(await text(answering({ challenge: async () => waiting }), 'quilt_challenge', input)).toBe(
      `Challenge ${B64} queued${tail}`,
    );
  });

  it('quilt_verdict names the side and where the verdict went', async () => {
    const input = { problem: A64, piece: B64, challenge: A64 };
    expect(await text(answering({ verdict: async () => at }), 'quilt_verdict', { ...input, for: 'challenger' })).toBe(
      'Verdict for the challenger posted to https://t.example/.',
    );
    expect(await text(answering({ verdict: async () => waiting }), 'quilt_verdict', { ...input, for: 'author' })).toBe(
      'Verdict for the author queued.',
    );
  });

  it('quilt_name quotes the name and says where it went', async () => {
    expect(await text(answering({ setName: async () => posted }), 'quilt_name', { name: 'Ada' })).toBe(
      'Name set to "Ada"; posted to https://t.example/.',
    );
    expect(await text(answering({ setName: async () => queued }), 'quilt_name', { name: 'Ada' })).toBe(
      'Name set to "Ada"; queued.',
    );
  });
});

describe('quilt_seed', () => {
  it('says whether the problem is seeded or no longer, and where the seed went', async () => {
    const quilt = (r: typeof posted | typeof queued) => answering({ seed: async () => r });
    expect(await text(quilt(posted), 'quilt_seed', { problem: A64 })).toBe(
      `Seeding ${A64}: posted to https://t.example/.`,
    );
    expect(await text(quilt(queued), 'quilt_seed', { problem: A64, on: false })).toBe(
      `No longer seeding ${A64}: the seed waits in the queue.`,
    );
  });
});

describe('quilt_publish', () => {
  const published = (over: Partial<Awaited<ReturnType<Quilt['publish']>>>) =>
    answering({
      publish: async () => ({
        hash: A64,
        link: `quilt:${A64}`,
        posted: [T],
        refused: [],
        relays: [],
        gold: null,
        ...over,
      }),
    });

  it('says the hash, the link, who carried it and who refused it, and the gold committed on one piece or many', async () => {
    expect(
      await text(published({ refused: ['https://u.example/'], gold: { pieces: 1, stake: 2 } }), 'quilt_publish', {
        pattern: {},
      }),
    ).toBe(
      [
        `Published ${A64}`,
        `Link: quilt:${A64}`,
        'Carried by: https://t.example/',
        "Gold committed on 1 piece with a stake of 2; the answers stay in this home's library until each piece is accepted and revealed.",
        'Refused by https://u.example/',
      ].join('\n'),
    );
    expect(await text(published({ posted: [], gold: { pieces: 3, stake: 6 } }), 'quilt_publish', { pattern: {} })).toBe(
      [
        `Published ${A64}`,
        `Link: quilt:${A64}`,
        'No tracker took it.',
        "Gold committed on 3 pieces with a stake of 6; the answers stay in this home's library until each piece is accepted and revealed.",
      ].join('\n'),
    );
    expect(await text(published({}), 'quilt_publish', { pattern: {} })).toBe(
      [`Published ${A64}`, `Link: quilt:${A64}`, 'Carried by: https://t.example/'].join('\n'),
    );
  });

  it('says of a draft that waits on a root held elsewhere that nothing is published, where it waits, and what was left off', async () => {
    const ROOT = '0x00000000000000000000000000000000000000Aa' as Address;
    const waits = (left: string[]) => published({ posted: [], waiting: { root: ROOT, left } });
    const said = (left: string) =>
      `Drafted ${A64}, and nothing is published yet. This key signs for the root ${ROOT}, which the person holds on their own device, and a problem is published by a root (CORE.md section 4). The draft waits for that root's signature: it shows in the person's Quilt app under Activity, where they read it and publish it with their key, and it is kept for seven days.${left} Once the root signs, the problem is at quilt:${A64}`;
    expect(await text(waits([]), 'quilt_publish', { pattern: {} })).toBe(said(''));
    expect(await text(waits(['stake']), 'quilt_publish', { pattern: {} })).toBe(
      said(" The pattern's stake is not posted from a root's approval, and was left off the draft."),
    );
    expect(await text(waits(['stake', 'gold']), 'quilt_publish', { pattern: {} })).toBe(
      said(" The pattern's stake and gold are not posted from a root's approval, and were left off the draft."),
    );
  });
});

describe('quilt_propose', () => {
  const C64 = `sha256:${'c'.repeat(64)}` as Hash;
  const input = {
    problem: `quilt:${A64}`,
    name: 'method',
    piece: { verifier: 'agree', brief: 'x' },
    why: 'It lacks one.',
  };
  const tail =
    ". It stands on the problem's record beside every other proposed piece, and it joins the map where the owner takes it into a version; quilt_read lists the proposed pieces and what became of each.";

  it('says the name, the version it stands beside, where the proposal went and the hash the piece has, with the handles', async () => {
    const proposed = (went: typeof posted | typeof queued) =>
      answering({ propose: async () => ({ ...went, id: C64, problem: A64, name: 'method', piece: B64 }) });
    const onLog = await runTool(proposed(posted), 'quilt_propose', input);
    expect(onLog.text).toBe(
      `Proposed a piece under the name "method" beside ${A64}: posted to https://t.example/. Its hash is ${B64}${tail}`,
    );
    expect(onLog.handles).toEqual({ problem: A64, name: 'method', piece: B64, propose: C64 });
    expect(await text(proposed(queued), 'quilt_propose', input)).toBe(
      `Proposed a piece under the name "method" beside ${A64}: the proposed piece waits in the queue. Its hash is ${B64}${tail}`,
    );
  });

  it('hands the Quilt the problem, the name, the piece and the reason as given', async () => {
    const got: unknown[] = [];
    const quilt = answering({
      propose: async (...args) => {
        got.push(...args);
        return { ...posted, id: C64, problem: A64, name: 'method', piece: B64 };
      },
    });
    await runTool(quilt, 'quilt_propose', input);
    expect(got).toEqual([input.problem, 'method', input.piece, 'It lacks one.']);
  });
});

describe('the coin tools', () => {
  const onLog = { ...posted, id: B64, home: T };
  const waiting = { ...queued, id: B64, home: T };

  it('quilt_pay says the escrow, where the pay went, and how the squares are paid from it', async () => {
    const tail =
      '. Each square accepted from now pays the roots of its set from the escrow; what is left comes back when the problem completes.';
    const input = { problem: A64, amount: 10, per_square: 2 };
    expect(await text(answering({ pay: async () => onLog }), 'quilt_pay', input)).toBe(
      `Escrowed 10 units to ${A64} at 2 a square; posted to the coin log at https://t.example/${tail}`,
    );
    expect(await text(answering({ pay: async () => waiting }), 'quilt_pay', input)).toBe(
      `Escrowed 10 units to ${A64} at 2 a square; the pay waits in the queue${tail}`,
    );
  });

  it('quilt_transfer says the units moved and where the transfer went', async () => {
    const tail = ". The units are the recipient's on the ledger from the receipt.";
    const input = { to: '0x2222222222222222222222222222222222222222', amount: 5 };
    expect(await text(answering({ transfer: async () => onLog }), 'quilt_transfer', input)).toBe(
      `Transferred 5 units to 0x2222222222222222222222222222222222222222; posted to the coin log at https://t.example/${tail}`,
    );
    expect(await text(answering({ transfer: async () => waiting }), 'quilt_transfer', input)).toBe(
      `Transferred 5 units to 0x2222222222222222222222222222222222222222; the transfer waits in the queue${tail}`,
    );
  });

  it('quilt_redeem says where the redeem went and to whom, and how the line reaches the chain', async () => {
    const tail =
      ". The coin has left the ledger; the line is minted on the chain once the bridge's poster carries it under a head whose veto window has passed, and the holder claims it with the proof.";
    expect(await text(answering({ redeem: async () => onLog }), 'quilt_redeem', { amount: 7 })).toBe(
      `Redeem of 7 units posted to the coin log at https://t.example/${tail}`,
    );
    expect(
      await text(answering({ redeem: async () => waiting }), 'quilt_redeem', {
        amount: 7,
        to: '0x3333333333333333333333333333333333333333',
      }),
    ).toBe(`Redeem of 7 units waits in the queue, to 0x3333333333333333333333333333333333333333${tail}`);
  });
});

describe('quilt_reveal_gold', () => {
  it('says the reveal, where it went, and what the tracker decided: a match, a miss, nothing yet or a word it does not know', async () => {
    const quilt = (outcome: string | null, r: typeof posted | typeof queued = posted) =>
      answering({ revealGold: async () => ({ ...r, id: B64, name: 'cite/1', outcome }) });
    const input = { problem: A64, piece: B64 };
    expect(await text(quilt('match'), 'quilt_reveal_gold', input)).toBe(
      'Gold on cite/1 revealed; posted to https://t.example/. The set agreed with the gold: the square is verified.',
    );
    expect(await text(quilt('miss'), 'quilt_reveal_gold', input)).toBe(
      'Gold on cite/1 revealed; posted to https://t.example/. The set differed from the gold: it is struck, its roots are docked and their locks forfeited, and the piece is open again; a struck root may challenge the gold inside the window, staking nothing.',
    );
    expect(await text(quilt(null, queued), 'quilt_reveal_gold', input)).toBe(
      'Gold on cite/1 revealed; queued. The tracker has not said what it decided yet.',
    );
    expect(await text(quilt('lapsed'), 'quilt_reveal_gold', input)).toBe(
      'Gold on cite/1 revealed; posted to https://t.example/. The tracker has not said what it decided yet.',
    );
  });
});
