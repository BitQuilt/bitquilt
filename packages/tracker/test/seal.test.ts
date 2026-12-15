import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Hash, commitHash, newNonce, problemHash } from '@bitquilt/core';
import { addr, boot, envelope, key } from './helpers.js';

/**
 * Sealed readings at the tracker (docs/ext/QX-28.md sections 3 to 5). A reading sealed on a record piece, its commit in
 * and its reveal held: assisted next hands that piece to another root before any open piece, and the offer names it
 * first, while the holder is handed another; a root that has claimed it is a partner on its way, so a third is handed
 * an open piece; once the readings it wants are committed, the core's order hands an open piece again; and a record
 * piece whose readings are all on their way is handed to nobody else, even where nothing else is left. The state
 * counts the commits sealed and says each reading blind where its commit was received before any other root's reveal
 * on the piece: both readings of the sealed pair, and on a piece revealed at once, the first and not the second. A
 * record piece a reading stands on, revealed with no partner, is handed next: before every piece nobody has read, by
 * assisted next and by the offer, to anyone but its reader, until a second root has claimed it; an agree piece with one
 * reading open is left to the core's order.
 */
const owner = key(9),
  A = key(1),
  B = key(2),
  C = key(3),
  D = key(4);
const by = (model: string) => ({ model, client: 'test/0', can: ['web' as const] });
const schema = {
  type: 'object' as const,
  additionalProperties: false as const,
  required: ['events'],
  properties: { events: { type: 'integer' as const } },
};
const pieces = {
  'slice/*': { count: 3, verifier: 'record:2', requires: ['web' as const], brief: 'Slice {n}', schema },
  pair: { verifier: 'agree', requires: ['web' as const], brief: 'A pair', schema },
};

const t = boot('2026-12-12T10:00:00Z', { limits: { keyPerHour: 1000, ipPerHour: 10000 } });
const { ev, post, get, accepted } = t;
beforeAll(() => t.listen());
afterAll(() => t.close());

const env = envelope(owner, 'sealed', pieces, { title: 'Sealed slices' });
const P = problemHash(env);
type Reading = { id: Hash; key: string; blind: boolean };
type PieceState = { name: string; hash: Hash; state: string; sealed: number; reveals: number; readings: Reading[] };
const stateOf = () => get<{ pieces: PieceState[] }>(`/p/${P}/state`);
const pieceNamed = async (name: string) => (await stateOf()).pieces.find((p) => p.name === name)!;
const nextFor = async (k: Uint8Array) =>
  (await get<{ piece: Hash | null }>(`/p/${P}/next?key=${addr(k)}&can=web&model=anthropic%2Fclaude`)).piece;
const offerFor = async (k: Uint8Array) =>
  (await get<{ offers: { problem: Hash; piece: Hash }[] }>(`/offer?key=${addr(k)}&can=web&model=openai%2Fgpt-5`))
    .offers;
/** A minute and a second on, past the minute a piece handed out is held for its key. */
const pastHolds = () => {
  t.clock.tick += 61_000;
};

/** A sealed return: the claim and the commit, with the reveal kept for later. */
async function seal(k: Uint8Array, piece: Hash, events: number) {
  const ret = { events };
  const nonce = newNonce();
  await accepted(`/p/${P}/events`, ev(k, 'claim', { by: by('anthropic/claude') }, P, piece));
  await accepted(`/p/${P}/events`, ev(k, 'commit', { h: commitHash(ret, nonce) }, P, piece));
  return () =>
    accepted(`/p/${P}/events`, ev(k, 'reveal', { return: ret, nonce, by: by('anthropic/claude') }, P, piece));
}

/** A reading revealed at once on a piece of a problem: the claim, the commit and the reveal that opens it. */
async function readAtOnce(problem: Hash, k: Uint8Array, piece: Hash, events: number) {
  const ret = { events };
  const nonce = newNonce();
  await accepted(`/p/${problem}/events`, ev(k, 'claim', { by: by('anthropic/claude') }, problem, piece));
  await accepted(`/p/${problem}/events`, ev(k, 'commit', { h: commitHash(ret, nonce) }, problem, piece));
  await accepted(
    `/p/${problem}/events`,
    ev(k, 'reveal', { return: ret, nonce, by: by('anthropic/claude') }, problem, piece),
  );
}

let slice1: Hash;
let openA: () => Promise<Hash>;
let openB: () => Promise<Hash>;
// A second problem, where a reading is revealed with no partner.
const env2 = envelope(
  owner,
  'read-once',
  { ...pieces, 'slice/*': { ...pieces['slice/*'], count: 4 } },
  { title: 'Slices read once' },
);
const R = problemHash(env2);
const pieceOfR = async (name: string) =>
  (await get<{ pieces: PieceState[] }>(`/p/${R}/state`)).pieces.find((p) => p.name === name)!;
const nextOnR = async (k: Uint8Array, model = 'anthropic%2Fclaude') =>
  (await get<{ piece: Hash | null }>(`/p/${R}/next?key=${addr(k)}&can=web&model=${model}`)).piece;
let slice2: Hash;

describe('sealed readings at the tracker (QX-28)', () => {
  it('says it carries them', async () => {
    expect((await post('/p', { envelope: env })).status).toBe(201);
    expect(await get<{ sealed: unknown }>('/.well-known/quilt')).toMatchObject({ sealed: { extension: 'QX-28' } });
  });

  it('hands a piece whose sealed reading waits for its partner first, to anyone but its holder', async () => {
    slice1 = (await pieceNamed('slice/1')).hash;
    openA = await seal(A, slice1, 0);
    const s = await pieceNamed('slice/1');
    expect(s).toMatchObject({ state: 'sealed', sealed: 1, reveals: 0 });
    // Three pieces are open and rarer, and the sealed one comes first all the same.
    expect(await nextFor(B)).toBe(slice1);
    pastHolds();
    expect((await offerFor(C))[0]).toMatchObject({ problem: P, piece: slice1 });
    pastHolds();
    // The holder's claim keeps it from the holder, who is handed another piece.
    const forA = await nextFor(A);
    expect(forA).not.toBe(null);
    expect(forA).not.toBe(slice1);
  });

  it('counts a root that has claimed the piece as its partner on the way, and hands a third an open piece', async () => {
    pastHolds();
    await accepted(`/p/${P}/events`, ev(D, 'claim', { by: by('openai/gpt-5') }, P, slice1));
    pastHolds();
    const forC = await nextFor(C);
    expect(forC).not.toBe(null);
    expect(forC).not.toBe(slice1);
  });

  it('hands pieces in the core order again once the readings the piece wants are committed', async () => {
    pastHolds();
    openB = await seal(B, slice1, 0);
    expect(await pieceNamed('slice/1')).toMatchObject({ sealed: 2, reveals: 0 });
    pastHolds();
    expect(await nextFor(C)).not.toBe(slice1);
  });

  it('says both readings of the sealed pair blind once they are revealed', async () => {
    await openA();
    await openB();
    const s = await pieceNamed('slice/1');
    expect(s).toMatchObject({ state: 'recorded', sealed: 0, reveals: 2 });
    expect(s.readings.map((r) => [r.key, r.blind])).toEqual([
      [addr(A), true],
      [addr(B), true],
    ]);
  });

  it('hands a record piece whose readings are all on their way to nobody else, even where nothing else is left', async () => {
    const env1 = envelope(owner, 'sealed-alone', {
      only: { verifier: 'record:2', requires: ['web' as const], brief: 'The one slice', schema },
    });
    const Q = problemHash(env1);
    expect((await post('/p', { envelope: env1 })).status).toBe(201);
    const only = (await get<{ pieces: PieceState[] }>(`/p/${Q}/state`)).pieces[0]!.hash;
    const ret = { events: 0 };
    const nonce = newNonce();
    await accepted(`/p/${Q}/events`, ev(A, 'claim', { by: by('anthropic/claude') }, Q, only));
    await accepted(`/p/${Q}/events`, ev(A, 'commit', { h: commitHash(ret, nonce) }, Q, only));
    await accepted(`/p/${Q}/events`, ev(B, 'claim', { by: by('openai/gpt-5') }, Q, only));
    pastHolds();
    const forC = await get<{ piece: Hash | null }>(`/p/${Q}/next?key=${addr(C)}&can=web&model=anthropic%2Fclaude`);
    expect(forC.piece).toBe(null);
  });

  it('says the second reading of a piece revealed at once is not blind, and the first is', async () => {
    const pair = (await pieceNamed('pair')).hash;
    await (await seal(A, pair, 1))();
    await (await seal(C, pair, 1))();
    const s = await pieceNamed('pair');
    expect(s.readings.map((r) => [r.key, r.blind])).toEqual([
      [addr(A), true],
      [addr(C), false],
    ]);
  });

  it('hands a record piece a reading stands on next, before a piece nobody has read, to anyone but its reader', async () => {
    expect((await post('/p', { envelope: env2 })).status).toBe(201);
    slice2 = (await pieceOfR('slice/2')).hash;
    await readAtOnce(R, A, slice2, 0);
    expect(await pieceOfR('slice/2')).toMatchObject({ state: 'recording', sealed: 0, reveals: 1 });
    // Three slices and the pair are open and rarer, and the one that wants its second reading comes first all the same.
    pastHolds();
    expect(await nextOnR(B)).toBe(slice2);
    pastHolds();
    expect((await offerFor(C)).find((o) => o.problem === R)).toMatchObject({ piece: slice2 });
    pastHolds();
    // Its reader has read it, and is handed a piece nobody has.
    const forA = await nextOnR(A);
    expect(forA).not.toBe(null);
    expect(forA).not.toBe(slice2);
  });

  it('hands a third a piece nobody has read once a second root has claimed it, and leaves an agree piece to the core order', async () => {
    pastHolds();
    await accepted(`/p/${R}/events`, ev(D, 'claim', { by: by('openai/gpt-5') }, R, slice2));
    pastHolds();
    const forC = await nextOnR(C);
    expect(forC).not.toBe(null);
    expect(forC).not.toBe(slice2);
    // The pair has one reading open, from a vendor that is not the asker's: the core's order hands an open piece first.
    const pair = (await pieceOfR('pair')).hash;
    await readAtOnce(R, A, pair, 1);
    expect(await pieceOfR('pair')).toMatchObject({ state: 'needs_verify', reveals: 1 });
    pastHolds();
    const forB = await nextOnR(B, 'openai%2Fgpt-5');
    expect(forB).not.toBe(null);
    expect(forB).not.toBe(pair);
    expect(forB).not.toBe(slice2);
  });
});
