import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Envelope, type Hash, commitHash, hashBytes, hashCanonical, newNonce } from '@bitquilt/core';
import { hiddenTestHash } from '../src/hidden-tests.js';
import { addr, boot, envelope, key } from './helpers.js';

/**
 * QX-26, hidden tests (docs/ext/QX-26.md), through a booted tracker: the owner's commitments taken and a stranger's
 * refused (section 1); a reveal refused before the piece is accepted, at a path outside the check's folder, from a
 * stranger, on a piece worked before the commitment, and a second time on one piece; a run refused from the patch's
 * author, from the owner, at a digest no patch has, and twice from one root; two runs that agree passing a square and
 * two missing one, and a split that waits for a third (section 4); what the state route and the route hand a reader,
 * each author's accuracy among it (section 5); and the commitments not revealed lapsing once the problem settles.
 */
const owner = key(9),
  A = key(1),
  B = key(2),
  C = key(3),
  D = key(4),
  E = key(5),
  F = key(6);
const by = (model: string) => ({ model, client: 'test/0', can: ['shell' as const] });
const workspace = { repo: 'https://example.org/r', base: 'abc' };
const piece = (name: string) => ({
  verifier: 'check',
  requires: ['shell' as const],
  brief: `Make the check of ${name} pass.`,
  workspace,
  check: { file: `checks/${name}/check` },
});
const pieces = { pass: piece('pass'), miss: piece('miss'), split: piece('split'), worked: piece('worked') };

const HOUR = 3_600_000;
const t = boot('2026-12-04T12:00:00.000Z', { limits: { keyPerHour: 1000, ipPerHour: 10000 } });
const { ev, post, get, accepted, refused } = t;
beforeAll(() => t.listen());
afterAll(() => t.close());

async function publish(e: Envelope): Promise<Hash> {
  const r = await post('/p', { envelope: e });
  expect(r.status, await r.clone().text()).toBe(201);
  return ((await r.json()) as { hash: Hash }).hash;
}

type Piece = { name: string; hash: Hash; state: string; hidden_test: string | null };
type State = { pieces: Piece[]; hidden_tests: Record<string, number> };

describe('hidden tests through the door (QX-26)', () => {
  let P: Hash;
  const h = new Map<string, Hash>();
  const events = () => `/p/${P}/events`;
  const stateOf = () => get<State>(`/p/${P}/state`);
  /** Each piece's test: the path it is laid at, its bytes' hash and its nonce. */
  const tests = new Map<string, { file: string; test: Hash; nonce: string }>();
  const digests = new Map<string, Hash>();
  const reveals = new Map<string, Hash>();

  /** A patch revealed on a piece by its author; returns the digest a run of it names. */
  async function patched(k: Uint8Array, name: string, patch: string): Promise<Hash> {
    const ret = { patch };
    const nonce = newNonce();
    await accepted(events(), ev(k, 'commit', { h: commitHash(ret, nonce) }, P, h.get(name)));
    await accepted(events(), ev(k, 'reveal', { return: ret, nonce, by: by('anthropic/claude') }, P, h.get(name)));
    return hashCanonical(ret);
  }
  const run = (k: Uint8Array, name: string, digest: Hash, exit: number) =>
    ev(k, 'run', { digest, exit, host: 'linux/x64', by: by('runner/test') }, P, h.get(name));
  const testRun = (k: Uint8Array, name: string, exit: number, digest = digests.get(name)!) =>
    ev(
      k,
      'hidden_test_run',
      { reveal: reveals.get(name), digest, exit, host: 'linux/x64', by: by('runner/test') },
      P,
      h.get(name),
    );
  const reveal = (k: Uint8Array, name: string, over: Record<string, unknown> = {}) =>
    ev(k, 'hidden_test_reveal', { ...tests.get(name)!, ...over }, P, h.get(name));

  it("takes the owner's commitments, blind, and refuses a stranger's", async () => {
    P = await publish(envelope(owner, 'hidden-tests', pieces));
    for (const p of (await stateOf()).pieces) h.set(p.name, p.hash);
    // A worker takes up one piece before the owner commits to it.
    await accepted(events(), ev(A, 'claim', { by: by('anthropic/claude') }, P, h.get('worked')));
    for (const name of Object.keys(pieces)) {
      const bytes = new TextEncoder().encode(`#!/bin/sh\n# the owner's test of ${name}\n`);
      tests.set(name, { file: `checks/${name}/hidden.test.js`, test: hashBytes(bytes), nonce: newNonce() });
    }
    const commitments = [...tests.entries()].map(([name, x]) => hiddenTestHash(h.get(name)!, x.file, x.test, x.nonce));
    commitments.push(hashBytes(new TextEncoder().encode('a decoy')));
    expect(await refused(events(), ev(A, 'hidden_tests', { commitments }, P))).toBe(
      'the owner alone commits hidden tests',
    );
    await accepted(events(), ev(owner, 'hidden_tests', { commitments: commitments.sort() }, P));
    expect(await refused(events(), ev(owner, 'hidden_tests', { commitments: [commitments[0]] }, P))).toBe(
      'a commitment is kept already',
    );
    expect((await stateOf()).hidden_tests).toEqual({
      committed: 5,
      revealed: 0,
      pending: 5,
      lapsed: 0,
      passed: 0,
      missed: 0,
    });
  });

  it('refuses a reveal before the square, outside the check folder, from a stranger, or on a piece worked before', async () => {
    digests.set('pass', await patched(A, 'pass', 'a patch for pass'));
    expect(await refused(events(), reveal(owner, 'pass'))).toBe('nothing accepted on this piece yet');
    await accepted(events(), run(C, 'pass', digests.get('pass')!, 0));
    await accepted(events(), run(D, 'pass', digests.get('pass')!, 0));
    expect(await refused(events(), reveal(owner, 'pass', { file: 'src/value.js' }))).toBe(
      "body.file: a path inside the folder of the piece's check file",
    );
    expect(await refused(events(), reveal(A, 'pass'))).toBe('the owner alone reveals a hidden test');
    expect(await refused(events(), reveal(owner, 'pass', { nonce: newNonce() }))).toBe(
      'the reveal matches no commitment kept on this problem',
    );
    reveals.set('pass', await accepted(events(), reveal(owner, 'pass')));
    expect(await refused(events(), reveal(owner, 'pass'))).toBe('a hidden test is revealed on this piece');
    digests.set('worked', await patched(A, 'worked', 'a patch for worked'));
    await accepted(events(), run(C, 'worked', digests.get('worked')!, 0));
    await accepted(events(), run(D, 'worked', digests.get('worked')!, 0));
    expect(await refused(events(), reveal(owner, 'worked'))).toBe(
      'the commitment names a piece already worked: worked',
    );
  });

  it("refuses a run from the patch's author, the owner, at a digest no patch has, and a second from one root", async () => {
    expect(await refused(events(), testRun(A, 'pass', 0))).toBe(
      "a run counts from a root unrelated to the patch's author",
    );
    expect(await refused(events(), testRun(owner, 'pass', 0))).toBe('a run counts from a root unrelated to the owner');
    expect(await refused(events(), testRun(C, 'pass', 0, hashBytes(new TextEncoder().encode('no patch'))))).toBe(
      'the digest is no revealed patch of the piece',
    );
    await accepted(events(), testRun(C, 'pass', 0));
    expect(await refused(events(), testRun(C, 'pass', 0))).toBe('this root has run this hidden test');
  });

  it('passes a square on two runs that agree, misses one on two that fail, and waits on a split', async () => {
    expect((await stateOf()).pieces.find((p) => p.name === 'pass')!.hidden_test).toBe('pending');
    await accepted(events(), testRun(D, 'pass', 0));
    for (const [name, author] of [
      ['miss', A],
      ['split', B],
    ] as const) {
      digests.set(name, await patched(author, name, `a patch for ${name}`));
      await accepted(events(), run(C, name, digests.get(name)!, 0));
      await accepted(events(), run(D, name, digests.get(name)!, 0));
      reveals.set(name, await accepted(events(), reveal(owner, name)));
    }
    await accepted(events(), testRun(C, 'miss', 1));
    await accepted(events(), testRun(D, 'miss', 2));
    await accepted(events(), testRun(C, 'split', 0));
    await accepted(events(), testRun(D, 'split', 1));
    const words = () =>
      stateOf().then((s) => Object.fromEntries(s.pieces.map((p) => [p.name, [p.state, p.hidden_test]])));
    expect(await words()).toEqual({
      pass: ['accepted_provisional', 'passed'],
      miss: ['accepted_provisional', 'missed'],
      split: ['accepted_provisional', 'pending'],
      worked: ['accepted_provisional', null],
    });
    await accepted(events(), testRun(E, 'split', 0));
    expect((await words()).split).toEqual(['accepted_provisional', 'passed']);
  });

  it("hands a reader the counts, each test with its runs, and each author's accuracy", async () => {
    const view = await get<{
      counts: Record<string, number>;
      tests: { name: string; state: string; file: string; author: string; runs: unknown[] }[];
      accuracy: { root: string; decided: number; passed: number }[];
    }>(`/p/${P}/hidden-tests`);
    expect(view.counts).toEqual({ committed: 5, revealed: 3, pending: 2, lapsed: 0, passed: 2, missed: 1 });
    expect(view.tests.map((x) => [x.name, x.state, x.file, x.author, x.runs.length])).toEqual([
      ['pass', 'passed', 'checks/pass/hidden.test.js', addr(A), 2],
      ['miss', 'missed', 'checks/miss/hidden.test.js', addr(A), 2],
      ['split', 'passed', 'checks/split/hidden.test.js', addr(B), 3],
    ]);
    expect(view.accuracy).toEqual([
      { root: addr(A), decided: 2, passed: 1 },
      { root: addr(B), decided: 1, passed: 1 },
    ]);
    expect((await get<{ hidden_tests: { extension: string } }>('/.well-known/quilt')).hidden_tests).toEqual({
      extension: 'QX-26',
    });
  });

  it('lapses the commitments not revealed once the problem settles, and moves no state', async () => {
    t.clock.tick += 49 * HOUR;
    const s = await stateOf();
    expect(s.pieces.map((p) => p.state)).toEqual(['accepted', 'accepted', 'accepted', 'accepted']);
    expect(s.hidden_tests).toEqual({ committed: 5, revealed: 3, pending: 0, lapsed: 2, passed: 2, missed: 1 });
    // A run after the window decides nothing more: the square passed already.
    await accepted(events(), testRun(F, 'pass', 1));
    expect((await stateOf()).pieces.find((p) => p.name === 'pass')!.hidden_test).toBe('passed');
  });
});
