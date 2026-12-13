import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { Hash } from '@bitquilt/core';
import { publicLibrary } from '../src/library.js';
import type { Pattern, Quilt } from '../src/quilt.js';
import { json, quiltOver, startTracker } from './helpers.js';

/**
 * Sealed readings from the client's side (docs/ext/QX-28.md sections 1, 2 and 5). A sealed return posts its commit
 * alone and keeps the answer in the home, which the page and the card never show; it waits while no partner has
 * committed, the tracker hands its piece to the next reader first, and once that reader's sealed return is in, each
 * reveals what is due and both readings are blind. A claim about to lapse reveals a reading with no partner. A sealed
 * return on a kind read once, or one that does not fit its piece's schema, is refused before anything is signed. And
 * `next` hands a key the piece it holds and has not answered, claiming nothing more, until the key answers or declines
 * it (section 5).
 */
let server: Server;
let base: string;
let owner: Quilt, a: Quilt, b: Quilt;
let problem: Hash;

const schema = {
  type: 'object' as const,
  additionalProperties: false as const,
  required: ['events', 'hits'],
  properties: { events: { type: 'integer' as const }, hits: { type: 'integer' as const } },
};
const pattern: Pattern = {
  title: 'Sealed slices',
  done_when: 'Every slice read twice, blind.',
  slug: 'sealed-slices',
  settings: { lease_h: 1, endgame_at: 1 },
  pieces: {
    'slice/*': {
      count: 3,
      verifier: 'record:2',
      requires: ['web'],
      brief: 'Search slice {n}.',
      schema,
      agree: ['events'],
    },
    // Asked of a person, so `next` hands it to none of these clients and the seal is asked of it by hand.
    note: { verifier: 'attest', requires: ['person'], brief: 'Say that you looked.', schema },
  },
};
type Reading = { key: string; blind: boolean };
type PieceState = { name: string; hash: Hash; state: string; sealed: number; reveals: number; readings: Reading[] };
const pieceOf = async (hash: Hash) =>
  (await json<{ pieces: PieceState[] }>(`${base}p/${problem}/state`)).pieces.find((p) => p.hash === hash)!;
const sealedIn = (q: Quilt) => q.library.sealed?.[problem] ?? {};

beforeAll(async () => {
  ({ server, base } = await startTracker());
  const mk = quiltOver(base);
  owner = mk(9);
  a = mk(1, 'anthropic/claude');
  b = mk(2, 'openai/gpt-5', 'Codex');
  problem = (await owner.publish(pattern)).hash;
});
afterAll(() => {
  vi.useRealTimers();
  return new Promise<void>((r) => server.close(() => r()));
});

/**
 * The clock moved on by `ms`, the tracker's and the clients' alike, since both read Date; it runs on from there, and
 * it never goes back, since receipts on a problem are stamped strictly after the last.
 */
let faked = false;
function forward(ms: number): void {
  if (!faked) vi.useFakeTimers({ toFake: ['Date'], shouldAdvanceTime: true });
  faked = true;
  vi.setSystemTime(Date.now() + ms);
}

describe('sealed readings from the client (QX-28)', () => {
  let piece: Hash;

  it('posts the commit alone and keeps the answer in the home, shown nowhere', async () => {
    piece = (await a.next(problem)).pick.piece.hash;
    const sealed = await a.seal(problem, piece, { events: 0, hits: 77 });
    expect(sealed).toMatchObject({ wanted: 2, readers: 1 });
    expect(sealed.until).not.toBe(null);
    expect(await pieceOf(piece)).toMatchObject({ state: 'sealed', sealed: 1, reveals: 0 });
    expect(sealedIn(a)[piece]).toMatchObject({ return: { events: 0, hits: 77 } });
    expect(a.library.pieces[piece]?.what).toBe('sealed');
    // What the page and the card read of the library carries no sealed answer.
    expect(JSON.stringify(publicLibrary(a.library, a.resolver.serving()))).not.toContain('"hits"');
  });

  it('waits while no partner has committed, and the piece goes to the next reader first', async () => {
    const report = await a.revealSealed();
    expect(report.opened).toEqual([]);
    expect(report.waiting).toEqual([expect.objectContaining({ piece, standing: 'waits', readers: 1, wanted: 2 })]);
    // Past the minute the tracker holds a piece it handed out for that key.
    forward(61_000);
    expect((await b.next(problem)).pick.piece.hash).toBe(piece);
  });

  it('reveals both readings once the partner has committed, each blind', async () => {
    expect(await b.seal(problem, piece, { events: 0, hits: 77 })).toMatchObject({ wanted: 2, readers: 2 });
    const one = await a.revealSealed();
    expect(one.opened).toEqual([expect.objectContaining({ piece, standing: 'partners' })]);
    // The partner reveals what is due before it takes its next piece.
    await b.next(problem);
    expect(sealedIn(a)[piece]).toBeUndefined();
    expect(sealedIn(b)[piece]).toBeUndefined();
    const s = await pieceOf(piece);
    expect(s).toMatchObject({ state: 'recorded', sealed: 0, reveals: 2 });
    expect(s.readings.map((r) => r.blind)).toEqual([true, true]);
    expect(a.library.pieces[piece]?.what).toBe('returned');
  });

  it('reveals a reading with no partner as its claim is about to lapse', async () => {
    const handed = await a.next(problem);
    const lone = handed.pick.piece.hash;
    await a.seal(problem, lone, { events: 1, hits: 3 });
    expect((await a.revealSealed()).waiting).toHaveLength(1);
    // The lease is an hour: four minutes before the claim ends, the reading is due.
    forward(56 * 60 * 1000);
    const report = await a.revealSealed();
    expect(report.opened).toEqual([expect.objectContaining({ piece: lone, standing: 'lapses' })]);
    expect((await pieceOf(lone)).reveals).toBe(1);
  });

  it('refuses a sealed return on a kind read once, and one that does not fit its schema, before anything is signed', async () => {
    const state = (await a.open(problem)).state;
    const note = state.pieces.find((v) => v.piece.name === 'note')!.piece.hash;
    const slice = state.pieces.find((v) => v.piece.name === 'slice/3')!.piece.hash;
    await expect(a.seal(problem, note, { events: 0, hits: 0 })).rejects.toThrow(
      'a sealed return is for a piece read more than once',
    );
    await expect(a.seal(problem, slice, { events: 'none' } as never)).rejects.toThrow(
      "does not fit the piece's schema",
    );
    expect((await pieceOf(note)).sealed + (await pieceOf(slice)).sealed).toBe(0);
    expect(Object.keys(sealedIn(a))).toEqual([]);
  });
});

describe('a piece this key holds and has not answered (QX-28 section 5)', () => {
  it('is handed again by next with nothing more claimed, and let go once it is answered or declined', async () => {
    const c = quiltOver(base)(4, 'anthropic/claude');
    const held = (await owner.publish({ ...pattern, title: 'Held slices', slug: 'held-slices' })).hash;
    const claims = async () =>
      (await (await fetch(`${base}p/${held}/events`)).text())
        .split('\n')
        .filter(Boolean)
        .map((l) => JSON.parse(l).event)
        .filter((e) => e.type === 'claim' && e.key === c.identity!.address).length;
    const first = await c.next(held);
    expect(first.held).toBe(null);
    // Asked again, as an AI asks to read its piece a second time: the same piece, and no second claim.
    const again = await c.next(held);
    expect(again.pick.piece.hash).toBe(first.pick.piece.hash);
    expect(again.pick.brief).toBe(first.pick.brief);
    expect(again.held).toEqual(expect.any(String));
    expect(again.posted).toEqual({ at: null, queued: false });
    expect(await claims()).toBe(1);
    // Answered, sealed here, the piece is let go and next claims another.
    await c.seal(held, first.pick.piece.hash, { events: 0, hits: 1 });
    const second = await c.next(held);
    expect(second.held).toBe(null);
    expect(second.pick.piece.hash).not.toBe(first.pick.piece.hash);
    // Declined, the piece is let go too.
    await c.decline(held, second.pick.piece.hash, 'no_time');
    const third = await c.next(held);
    expect(third.held).toBe(null);
    expect([first.pick.piece.hash, second.pick.piece.hash]).not.toContain(third.pick.piece.hash);
    expect(await claims()).toBe(3);
  });
});
