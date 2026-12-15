/**
 * docs/ext/QX-28.md sections 1 to 4, the core's part of sealed readings, over folds built here: the readings each kind
 * wants; a sealed reading that waits for its partner, and for whom, a live claim counted as a reading on its way; a
 * record piece whose readings are all on their way, spoken for, and wanted again once a claimant declines it; a record
 * piece that wants another reading, and from whom; each standing of a sealed reading, due and not; and a blind reading
 * told from one made after another root's answer was public.
 */
import { describe, expect, it } from 'vitest';
import { type Envelope, problemHash } from '../src/envelope.js';
import { type Receipt, type Unsigned, commitHash, eventId, newNonce, signEvent } from '../src/events.js';
import type { Hash } from '../src/hash.js';
import { signObject } from '../src/keys.js';
import { reduce } from '../src/reduce.js';
import {
  blindReadings,
  onTheWay,
  readersOf,
  readingsWanted,
  sealStanding,
  spokenFor,
  waitsForPartner,
  wantsAnother,
} from '../src/seal.js';
import { addr, byOf, clock, key } from './helpers.js';

const owner = key(9),
  A = key(1),
  B = key(2),
  C = key(3);
const t = clock('2026-12-12T10:00:00Z');
const by = byOf('anthropic/claude', ['web']);
const schema = {
  type: 'object' as const,
  additionalProperties: false as const,
  required: ['verdict'],
  properties: { verdict: { enum: ['supports', 'contradicts'] } },
};

const problem: Envelope['problem'] = {
  title: 'T',
  done_when: 'D',
  owner: addr(owner),
  slug: 'sealed',
  prev: null,
  from: null,
  // A lease of two hours: a claim lapses two hours after its receipt, and a commit is abandoned four hours after its.
  settings: { challenge_window_h: 48, lease_h: 2, endgame_at: 1, budget: 100, patch_max: 1000 },
  pieces: {
    'pair/*': { count: 3, verifier: 'agree', requires: ['web'], brief: 'Pair {n}', schema, agree: ['verdict'] },
    record: { verifier: 'record:3', requires: ['web'], brief: 'Record', schema, agree: ['verdict'] },
    lint: {
      verifier: 'check',
      requires: ['web'],
      brief: 'Lint.',
      workspace: { repo: 'r', base: 'b' },
      check: { file: 'f' },
    },
  },
  data: {},
};
const unsigned = { quilt: 1 as const, problem, hints: { trackers: [], mirrors: [] } };
const env: Envelope = { ...unsigned, sig: signObject(unsigned, owner) };
const P = problemHash(env);
const fold = (receipts: Receipt[], now: string) => reduce({ envelopes: [env], blobs: new Map(), receipts, now });
const hashOf = (name: string) => fold([], t(0)).pieces.find((v) => v.piece.name === name)!.piece.hash;

function ev(k: Uint8Array, type: string, at: string, body: Record<string, unknown>, piece: Hash): Receipt {
  const u: Unsigned = { quilt: 1, type, key: addr(k), ts: at, body, problem: P, piece };
  return { event: signEvent(u, k), received: [{ by: 'https://t.example/', at }] };
}
/** A commit and the reveal that opens it, each received at its own time. */
function reading(k: Uint8Array, piece: Hash, committed: string, revealed: string | null, verdict = 'supports') {
  const ret = { verdict };
  const nonce = newNonce();
  const commit = ev(k, 'commit', committed, { h: commitHash(ret, nonce) }, piece);
  const reveal = revealed ? ev(k, 'reveal', revealed, { return: ret, nonce, by }, piece) : null;
  return {
    commit,
    id: eventId(commit.event),
    reveal: reveal ? eventId(reveal.event) : null,
    lines: reveal ? [commit, reveal] : [commit],
  };
}
const claim = (k: Uint8Array, piece: Hash, at: string) => ev(k, 'claim', at, { by }, piece);
const viewOf = (receipts: Receipt[], now: string, piece: Hash) => {
  const s = fold(receipts, now);
  return { v: s.byHash.get(piece)!, s };
};

describe('sealed readings in the core (QX-28)', () => {
  it('wants two readings on an agree piece and n on a record piece, and seals no other kind', () => {
    expect(readingsWanted('agree')).toBe(2);
    expect(readingsWanted('record:3')).toBe(3);
    expect(readingsWanted('record:12')).toBe(12);
    for (const k of ['check', 'score', 'human', 'attest', 'judge:3', 'record:1', 'something'])
      expect(readingsWanted(k)).toBe(null);
  });

  it('has a sealed reading wait for a partner unrelated to its holder until the readings the piece wants are committed', () => {
    const pair = hashOf('pair/1');
    const a = reading(A, pair, t(5), null);
    let { v, s } = viewOf([claim(A, pair, t(0)), a.commit], t(6), pair);
    expect(v.state).toBe('sealed');
    expect([...readersOf(v, t(6))]).toEqual([addr(A)]);
    expect(waitsForPartner(v, addr(B), s.related, t(6))).toBe(true);
    // The holder is no partner of its own reading.
    expect(waitsForPartner(v, addr(A), s.related, t(6))).toBe(false);
    // A second commit from an unrelated root fills the pair: it waits for nobody now.
    const b = reading(B, pair, t(10), null);
    ({ v, s } = viewOf([claim(A, pair, t(0)), a.commit, b.commit], t(11), pair));
    expect(readersOf(v, t(11)).size).toBe(2);
    expect(waitsForPartner(v, addr(C), s.related, t(11))).toBe(false);
    // A commit abandoned four hours after its receipt reads the piece no more, and the piece waits for nobody.
    ({ v, s } = viewOf([a.commit], t(5 + 240), pair));
    expect(readersOf(v, t(5 + 240)).size).toBe(0);
    expect(waitsForPartner(v, addr(B), s.related, t(5 + 240))).toBe(false);
    // A record:3 piece with two roots' commits still waits for a third.
    const record = hashOf('record');
    ({ v, s } = viewOf([reading(A, record, t(5), null).commit, reading(B, record, t(6), null).commit], t(7), record));
    expect(waitsForPartner(v, addr(C), s.related, t(7))).toBe(true);
    // A check piece takes no sealed reading.
    const lint = hashOf('lint');
    ({ v, s } = viewOf([reading(A, lint, t(5), null).commit], t(6), lint));
    expect(waitsForPartner(v, addr(B), s.related, t(6))).toBe(false);
  });

  it('counts a live claim as a reading on its way, so a partner already under way fills the pair, and a record piece whose readings are all on their way is spoken for', () => {
    const pair = hashOf('pair/3');
    const a = reading(A, pair, t(5), null);
    // B has claimed the piece and not yet committed: the pair is on its way, and C is no partner of A.
    let { v, s } = viewOf([claim(A, pair, t(0)), a.commit, claim(B, pair, t(6))], t(7), pair);
    expect([...onTheWay(v, t(7))].sort()).toEqual([addr(A), addr(B)].sort());
    expect(readersOf(v, t(7)).size).toBe(1);
    expect(waitsForPartner(v, addr(C), s.related, t(7))).toBe(false);
    // Once B's claim of two hours lapses with nothing committed, A's reading waits for a partner again.
    ({ v, s } = viewOf([claim(A, pair, t(0)), a.commit, claim(B, pair, t(6))], t(6 + 120), pair));
    expect(waitsForPartner(v, addr(C), s.related, t(6 + 120))).toBe(true);
    // A record:3 piece with a commit and two claims is spoken for, to a fourth root and not to the claimants.
    const record = hashOf('record');
    const lines = [
      claim(A, record, t(0)),
      reading(A, record, t(5), null).commit,
      claim(B, record, t(6)),
      claim(C, record, t(7)),
    ];
    ({ v, s } = viewOf(lines, t(8), record));
    expect(spokenFor(v, addr(key(4)), s.related, t(8))).toBe(true);
    expect(spokenFor(v, addr(C), s.related, t(8))).toBe(false);
    // An agree piece is never spoken for: a third reading settles a dispute.
    ({ v, s } = viewOf([claim(A, pair, t(0)), a.commit, claim(B, pair, t(6))], t(7), pair));
    expect(spokenFor(v, addr(C), s.related, t(7))).toBe(false);
  });

  it('counts a claim its root declined as on its way to nothing, so a record piece it spoke for is wanted again', () => {
    const record = hashOf('record');
    const lines = [
      claim(A, record, t(0)),
      reading(A, record, t(5), null).commit,
      claim(B, record, t(6)),
      claim(C, record, t(7)),
      ev(C, 'decline', t(9), { reason: 'no_time' }, record),
    ];
    // C's claim is live for two hours yet, but C handed the piece back: two of the three wanted are on their way.
    const { v, s } = viewOf(lines, t(10), record);
    expect(v.claims.some((c) => c.root === addr(C) && c.until > t(10))).toBe(true);
    expect([...onTheWay(v, t(10))].sort()).toEqual([addr(A), addr(B)].sort());
    expect(spokenFor(v, addr(key(4)), s.related, t(10))).toBe(false);
    expect(waitsForPartner(v, addr(key(4)), s.related, t(10))).toBe(true);
  });

  it('has a record piece want another reading from a root unrelated to those on their way, until as many are as it wants', () => {
    const record = hashOf('record');
    // A has read it and revealed: of the three it wants, one root is on its way, and B or C could be the next.
    const a = reading(A, record, t(5), t(6));
    let { v, s } = viewOf(a.lines, t(7), record);
    expect(wantsAnother(v, addr(B), s.related, t(7))).toBe(true);
    // Its reader is no second reader of it.
    expect(wantsAnother(v, addr(A), s.related, t(7))).toBe(false);
    // B has claimed it: two are on their way, a third is wanted still, and B is not asked twice.
    ({ v, s } = viewOf([...a.lines, claim(B, record, t(8))], t(9), record));
    expect(wantsAnother(v, addr(C), s.related, t(9))).toBe(true);
    expect(wantsAnother(v, addr(B), s.related, t(9))).toBe(false);
    // C seals a reading: three are on their way, and it wants no more from anyone.
    const c = reading(C, record, t(10), null);
    ({ v, s } = viewOf([...a.lines, claim(B, record, t(8)), c.commit], t(11), record));
    expect(wantsAnother(v, addr(owner), s.related, t(11))).toBe(false);
    // B's claim lapses two hours after its receipt with nothing behind it, and a third reading is wanted again.
    ({ v, s } = viewOf([...a.lines, claim(B, record, t(8)), c.commit], t(8 + 121), record));
    expect(onTheWay(v, t(8 + 121)).size).toBe(2);
    expect(wantsAnother(v, addr(B), s.related, t(8 + 121))).toBe(true);
    // An agree piece is left to the core's order, and a check piece takes one patch.
    const pair = hashOf('pair/2');
    ({ v, s } = viewOf(reading(A, pair, t(5), t(6)).lines, t(7), pair));
    expect(wantsAnother(v, addr(B), s.related, t(7))).toBe(false);
    const lint = hashOf('lint');
    ({ v, s } = viewOf([], t(7), lint));
    expect(wantsAnother(v, addr(B), s.related, t(7))).toBe(false);
  });

  it('says where a sealed reading stands: waiting, due on its partners, on another answer seen, on the claim or the commit about to end, and done', () => {
    const pair = hashOf('pair/2');
    const a = reading(A, pair, t(5), t(30));
    const lines = [claim(A, pair, t(0)), a.commit];
    const standing = (rs: Receipt[], at: string) => sealStanding(viewOf(rs, at, pair).v, a.id, addr(A), at);
    // The commit not yet received waits; received, it waits for its partner while the claim runs.
    expect(standing([claim(A, pair, t(0))], t(6))).toBe('waits');
    expect(standing(lines, t(6))).toBe('waits');
    // The partner's commit makes it due.
    expect(standing([...lines, reading(B, pair, t(10), null).commit], t(11))).toBe('partners');
    // The claim, two hours long, is about to lapse five minutes before its end, and not six.
    expect(standing(lines, t(120 - 6))).toBe('waits');
    expect(standing(lines, t(120 - 5))).toBe('lapses');
    // With no claim, the commit's abandonment four hours on is the end, and after it the reveal would be dropped.
    expect(standing([a.commit], t(240 + 5 - 6))).toBe('waits');
    expect(standing([a.commit], t(240 + 5 - 5))).toBe('abandons');
    expect(standing([a.commit], t(240 + 5))).toBe('abandoned');
    // Revealed, it is done.
    expect(standing([...lines, a.lines[1]!], t(31))).toBe('opened');
    // Another root's answer public before the commit was received: the seal hides nothing. On a record:3 piece, where
    // the two roots reading it are fewer than it wants.
    const record = hashOf('record');
    const c = reading(C, record, t(1), t(2));
    const e = reading(A, record, t(5), null);
    const lines3 = [claim(A, record, t(0)), ...c.lines, e.commit];
    expect(sealStanding(viewOf(lines3, t(6), record).v, e.id, addr(A), t(6))).toBe('seen');
  });

  it('tells a blind reading, its commit received before any other root reveal on the piece, from one made after', () => {
    // Two sealed: both commits before either reveal, so both blind.
    const one = hashOf('pair/1');
    const a = reading(A, one, t(5), t(15));
    const b = reading(B, one, t(10), t(16));
    let v = viewOf([...a.lines, ...b.lines], t(20), one).v;
    expect([...blindReadings(v)].sort()).toEqual([a.reveal, b.reveal].sort());
    // Revealed at once, as a return was before this extension: the first is blind, the second came after it.
    const two = hashOf('pair/2');
    const c = reading(A, two, t(5), t(6));
    const d = reading(B, two, t(10), t(11));
    v = viewOf([...c.lines, ...d.lines], t(20), two).v;
    expect([...blindReadings(v)]).toEqual([c.reveal]);
  });
});
