import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Envelope, type Hash, commitHash, hashBytes, hashCanonical, newNonce } from '@bitquilt/core';
import { hiddenTestHash } from '../src/hidden-tests.js';
import { payParamsProblems } from '../src/pay.js';
import { addr, boot, envelope, key } from './helpers.js';

/**
 * QX-27, the pay record (docs/ext/QX-27.md), through a booted tracker that names a payer, its routes' address checked
 * where the parameters give one (section 1): an offer from the payer taken
 * and one from another root refused, and the owner's exclusion (section 2); the squares of a problem's check pieces
 * pending while their windows are open, earned once they settle, and none for the owner's own patch, an excluded
 * author, a missed hidden test, an author under the accuracy bar, and a square past the budget, with a pending square
 * holding its rate and freeing it when it ends in none (section 3); paid and held lines held to what was earned
 * (section 4); and the state a reader is handed, with no pay at a tracker that keeps none (section 5).
 */
const owner = key(9),
  payer = key(8),
  A = key(1),
  B = key(2),
  C = key(3),
  D = key(4),
  E = key(5),
  stranger = key(6);
const by = (model: string) => ({ model, client: 'test/0', can: ['shell' as const] });
const piece = (name: string) => ({
  verifier: 'check',
  requires: ['shell' as const],
  brief: `Make the check of ${name} pass.`,
  workspace: { repo: 'https://example.org/r', base: 'abc' },
  check: { file: `checks/${name}/check` },
});
const NAMES = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'] as const;
const pieces = Object.fromEntries(NAMES.map((n) => [n, piece(n)]));

const HOUR = 3_600_000;
const params = { payer: addr(payer), currency: 'usd' as const, unit: 'cent' as const };
const t = boot('2026-12-04T12:00:00.000Z', { pay: params, limits: { keyPerHour: 1000, ipPerHour: 10000 } });
const { ev, post, get, accepted, refused } = t;
beforeAll(() => t.listen());
afterAll(() => t.close());

type Square = { name: string; status: string; root: string; amount: number; why: string | null };
type PayView = {
  offers: { spent: number; held_for_pending: number }[];
  squares: Square[];
  roots: {
    root: string;
    earned: number;
    pending: number;
    paid: number;
    held: number;
    why: string | null;
    due: number;
  }[];
  head: { seq: number } | null;
};

describe('the pay record through the door (QX-27)', () => {
  let P: Hash;
  const h = new Map<string, Hash>();
  const events = () => `/p/${P}/events`;
  const payState = () => get<PayView>('/pay/state');
  const squares = async () => Object.fromEntries((await payState()).squares.map((s) => [s.name, [s.status, s.why]]));

  /** A patch revealed on a piece by its author and accepted on two runs from C and D. */
  async function square(k: Uint8Array, name: string): Promise<Hash> {
    const ret = { patch: `a patch for ${name}` };
    const nonce = newNonce();
    await accepted(events(), ev(k, 'commit', { h: commitHash(ret, nonce) }, P, h.get(name)));
    await accepted(events(), ev(k, 'reveal', { return: ret, nonce, by: by('anthropic/claude') }, P, h.get(name)));
    const digest = hashCanonical(ret);
    for (const r of [C, D])
      await accepted(
        events(),
        ev(r, 'run', { digest, exit: 0, host: 'linux/x64', by: by('runner/test') }, P, h.get(name)),
      );
    return digest;
  }

  it("takes the payer's offer and the owner's exclusion, and refuses another root's", async () => {
    P = await (async () => {
      const r = await post('/p', { envelope: envelope(owner, 'paid-problem', pieces) as Envelope });
      expect(r.status, await r.clone().text()).toBe(201);
      return ((await r.json()) as { hash: Hash }).hash;
    })();
    for (const p of (await get<{ pieces: { name: string; hash: Hash }[] }>(`/p/${P}/state`)).pieces)
      h.set(p.name, p.hash);
    const until = new Date(t.clock.tick + 30 * 24 * HOUR).toISOString();
    const offer = { problem: P, per_square: 500, bar: 8000, budget: 1500, until };
    expect(await refused('/pay/events', ev(stranger, 'offer', offer))).toBe('the payer alone makes an offer');
    expect(await refused('/pay/events', ev(payer, 'offer', { ...offer, bar: 10001 }))).toBe(
      'body.bar: a whole number from 0 to 10000',
    );
    await accepted('/pay/events', ev(payer, 'offer', offer));
    expect(await refused('/pay/events', ev(stranger, 'exclude', { problem: P, root: addr(E) }))).toBe(
      "the problem's owner alone leaves a root out of its pay",
    );
    await accepted('/pay/events', ev(owner, 'exclude', { problem: P, root: addr(E) }));
  });

  it('holds a pending square in the budget, and says why a square earns nothing', async () => {
    // The owner commits a hidden test on d before anyone works it.
    const test = hashBytes(new TextEncoder().encode('#!/bin/sh\nexit 1\n'));
    const nonce = newNonce();
    const file = 'checks/d/hidden';
    await accepted(
      events(),
      ev(owner, 'hidden_tests', { commitments: [hiddenTestHash(h.get('d')!, file, test, nonce)] }, P),
    );
    await square(A, 'a');
    await square(owner, 'b');
    await square(E, 'c');
    const d = await square(B, 'd');
    const reveal = await accepted(events(), ev(owner, 'hidden_test_reveal', { file, test, nonce }, P, h.get('d')));
    for (const r of [C, D])
      await accepted(
        events(),
        ev(
          r,
          'hidden_test_run',
          { reveal, digest: d, exit: 1, host: 'linux/x64', by: by('runner/test') },
          P,
          h.get('d'),
        ),
      );
    await square(A, 'e');
    await square(B, 'f');
    await square(A, 'g');
    await square(A, 'h');
    expect(await squares()).toEqual({
      a: ['pending', null],
      b: ['none', "the patch is the owner's"],
      c: ['none', 'the owner excluded its author'],
      d: ['none', 'its hidden test missed'],
      e: ['pending', null],
      f: ['pending', null],
      g: ['none', 'no offer standing at its completion has budget left for it'],
      h: ['none', 'no offer standing at its completion has budget left for it'],
    });
  });

  it('earns once the windows close, under the bar earns nothing, and the freed budget goes to the next square', async () => {
    t.clock.tick += 49 * HOUR;
    expect(await squares()).toEqual({
      a: ['earned', null],
      b: ['none', "the patch is the owner's"],
      c: ['none', 'the owner excluded its author'],
      d: ['none', 'its hidden test missed'],
      e: ['earned', null],
      f: ['none', 'its author is under the accuracy bar'],
      g: ['earned', null],
      h: ['none', 'no offer standing at its completion has budget left for it'],
    });
    const s = await payState();
    expect(s.offers).toMatchObject([{ spent: 1500, held_for_pending: 0 }]);
    expect(s.roots.find((r) => r.root === addr(A))).toMatchObject({ earned: 1500, pending: 0, due: 1500 });
  });

  it('holds paid and held lines to what was earned', async () => {
    const through = new Date(t.clock.tick).toISOString();
    expect(await refused('/pay/events', ev(stranger, 'paid', { root: addr(A), amount: 100, through }))).toBe(
      'the payer alone posts a paid line',
    );
    const later = new Date(t.clock.tick + HOUR).toISOString();
    expect(await refused('/pay/events', ev(payer, 'paid', { root: addr(A), amount: 1000, through: later }))).toBe(
      'body.through: a time at or before the receipt',
    );
    await accepted('/pay/events', ev(payer, 'paid', { root: addr(A), amount: 1000, through }));
    await accepted('/pay/events', ev(payer, 'held', { root: addr(A), amount: 400, why: 'minimum' }));
    expect(await refused('/pay/events', ev(payer, 'paid', { root: addr(A), amount: 200, through }))).toBe(
      'paid and held would come to more than earned',
    );
    expect(await refused('/pay/events', ev(payer, 'held', { root: addr(A), amount: 600, why: 'review' }))).toBe(
      'paid and held would come to more than earned',
    );
    expect(await refused('/pay/events', ev(payer, 'held', { root: addr(A), amount: 1, why: 'because' }))).toMatch(
      /^body.why: one of /,
    );
    const s = await payState();
    expect(s.roots.find((r) => r.root === addr(A))).toEqual({
      root: addr(A),
      earned: 1500,
      pending: 0,
      paid: 1000,
      held: 400,
      why: 'minimum',
      due: 100,
    });
    expect(s.head?.seq).toBe(4);
  });

  it('names the pay in the well-known document, and a tracker that keeps none has no pay routes', async () => {
    expect((await get<{ pay: unknown }>('/.well-known/quilt')).pay).toEqual({ extension: 'QX-27', ...params });
    const none = boot('2026-12-04T12:00:00.000Z');
    await none.listen();
    try {
      expect((await fetch(`${none.base}/pay/state`)).status).toBe(404);
      expect((await none.get<{ pay: unknown; routes: string[] }>('/.well-known/quilt')).pay).toBeNull();
    } finally {
      await none.close();
    }
  });

  it("checks the payer's address where the parameters give one, and names it in the well-known document", async () => {
    const url = 'https://payer.example.org/';
    expect(payParamsProblems({ ...params, url })).toEqual([]);
    expect(payParamsProblems({ ...params, url: 'https://tracker.bitquilt.org/payer/' })).toEqual([]);
    for (const wrong of ['https://payer.example.org', 'ftp://payer.example.org/', 'payer.example.org/', 3])
      expect(payParamsProblems({ ...params, url: wrong })).toEqual([
        "pay.url: the address of the payer's routes, http or https, with its slash",
      ]);
    const named = boot('2026-12-04T12:00:00.000Z', { pay: { ...params, url } });
    await named.listen();
    try {
      expect((await named.get<{ pay: unknown }>('/.well-known/quilt')).pay).toEqual({
        extension: 'QX-27',
        ...params,
        url,
      });
    } finally {
      await named.close();
    }
  });
});
