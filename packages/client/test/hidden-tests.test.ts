/**
 * The owner's hidden tests as Quilt keeps them (docs/ext/QX-26.md sections 1 and 2): committed blind by piece name, a
 * path outside the check's folder, a piece that is no check piece and a piece already worked refused before anything
 * is signed; and once a patch makes the square, the reveal that is due posted, the test's bytes put at the tracker
 * first, the tracker marking the piece's test pending, and nothing due after.
 */
import type { Server } from 'node:http';
import {
  type Envelope,
  addressOf,
  type Hash,
  expandPieces,
  hashBytes,
  hashCanonical,
  problemHash,
  signEvent,
  signObject,
} from '@bitquilt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Quilt } from '../src/quilt.js';
import { hex, quiltOver, startTracker } from './helpers.js';

const secret = (n: number) => Uint8Array.from(Buffer.from(hex(n), 'hex'));
const TEST = '#!/bin/sh\n# the owner kept this one back\nexit 0\n';
const PATCH = 'diff --git a/value.txt b/value.txt\n--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-a\n+b\n';

let server: Server;
let base: string;
let problem: Hash;
let owner: Quilt;
const pieces = new Map<string, Hash>();

beforeAll(async () => {
  ({ server, base } = await startTracker());
  owner = quiltOver(base)(1);
  const piece = (name: string, verifier = 'check') =>
    verifier === 'check'
      ? {
          verifier,
          brief: `Make the check of ${name} pass.`,
          requires: ['shell' as const],
          workspace: { repo: 'https://example.org/r', base: 'abc' },
          check: { file: `checks/${name}/check` },
        }
      : {
          verifier,
          brief: 'Say whether it holds.',
          schema: {
            type: 'object' as const,
            additionalProperties: false as const,
            required: ['verdict'],
            properties: { verdict: { enum: ['yes', 'no'] } },
          },
        };
  const unsigned = {
    quilt: 1 as const,
    problem: {
      title: 'Views to fix',
      done_when: 'Each check passes.',
      owner: owner.me().address!,
      slug: 'views-to-fix',
      prev: null,
      from: null,
      settings: { challenge_window_h: 48, lease_h: 2, endgame_at: 1, budget: 10, patch_max: 10000 },
      pieces: { view: piece('view'), value: piece('value'), verdict: piece('verdict', 'agree') },
      data: {},
    },
    hints: { trackers: [], mirrors: [] },
  };
  const envelope: Envelope = { ...unsigned, sig: signObject(unsigned, secret(1)) };
  const r = await fetch(`${base}p`, {
    method: 'POST',
    body: JSON.stringify({ envelope, blobs: {} }),
    headers: { 'content-type': 'application/json' },
  });
  expect(r.status, await r.clone().text()).toBe(201);
  problem = problemHash(envelope);
  for (const p of expandPieces(envelope.problem, new Map())) pieces.set(p.name, p.hash);
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

/** Each piece's state and hidden test as the tracker says them, and the problem's counts. */
async function stateNow() {
  const s = (await (await fetch(`${base}p/${problem}/state`)).json()) as {
    pieces: { name: string; state: string; hidden_test: string | null }[];
    hidden_tests: Record<string, number>;
  };
  return { words: Object.fromEntries(s.pieces.map((p) => [p.name, [p.state, p.hidden_test]])), counts: s.hidden_tests };
}

/** A run of a piece's patch with exit 0, signed by the runner key `n` and posted to the tracker. */
async function run(n: number, piece: Hash, digest: Hash): Promise<void> {
  const event = signEvent(
    {
      quilt: 1,
      type: 'run',
      problem,
      piece,
      key: addressOf(secret(n)),
      ts: new Date().toISOString(),
      body: { digest, exit: 0, host: 'linux/x64', by: { model: 'runner/test', client: 'test/0', can: ['shell'] } },
    },
    secret(n),
  );
  const r = await fetch(`${base}p/${problem}/events`, {
    method: 'POST',
    body: JSON.stringify(event),
    headers: { 'content-type': 'application/json' },
  });
  expect(r.status, await r.clone().text()).toBe(202);
}

describe("the owner's hidden tests in Quilt", () => {
  it('refuses a path outside the check folder, a piece that is no check piece, and a piece already worked', async () => {
    await expect(owner.commitHiddenTests(problem, { view: { file: 'src/view.js', text: TEST } })).rejects.toThrow(
      'view: the test sits in the folder of the check file, checks/view/check',
    );
    await expect(owner.commitHiddenTests(problem, { verdict: { file: 'x', text: TEST } })).rejects.toThrow(
      'verdict is no check piece',
    );
    await quiltOver(base)(2).return(problem, pieces.get('value')!, { patch: PATCH });
    await expect(
      owner.commitHiddenTests(problem, { value: { file: 'checks/value/hidden', text: TEST } }),
    ).rejects.toThrow('value is already worked, and a reveal on it would be refused');
  });

  it('commits a test blind, and reveals it once the square is made, its bytes put first', async () => {
    expect(await owner.commitHiddenTests(problem, { view: { file: 'checks/view/hidden', text: TEST } })).toEqual({
      pieces: 1,
    });
    expect((await stateNow()).counts).toMatchObject({ committed: 1, revealed: 0, pending: 1 });
    expect(await owner.revealTestsDue(false)).toEqual([]);
    await quiltOver(base)(2).return(problem, pieces.get('view')!, { patch: PATCH });
    const digest = hashCanonical({ patch: PATCH });
    for (const n of [3, 4]) await run(n, pieces.get('view')!, digest);
    expect((await stateNow()).words.view).toEqual(['accepted_provisional', null]);
    expect(await owner.revealTestsDue(false)).toEqual([
      { problem, piece: pieces.get('view'), name: 'view', error: null },
    ]);
    expect(await owner.revealTestsDue()).toEqual([{ problem, piece: pieces.get('view'), name: 'view', error: null }]);
    expect((await stateNow()).words.view).toEqual(['accepted_provisional', 'pending']);
    expect(await (await fetch(`${base}b/${hashBytes(new TextEncoder().encode(TEST))}`)).text()).toBe(TEST);
    expect(await owner.revealTestsDue(false)).toEqual([]);
  });
});
