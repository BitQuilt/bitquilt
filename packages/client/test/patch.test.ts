/**
 * A patch by its hash (docs/RUNNER.md, A patch by its hash): Quilt hands a patch the gate would refuse in a return,
 * here markup, to the problem's tracker as a blob under its hash, and reveals the hash in its place, so the reveal
 * passes the door and a runner reads the diff from the blob; a patch the gate takes is revealed as it is; and a patch
 * no tracker takes is refused before anything is signed. A hash that begins with figures, which the gate reads as a
 * telephone number, passes the client and the door all the same, since a hash is no text. A patch a shell handed over
 * without its last newline is given it back before it is hashed or revealed (docs/RUNNER.md, The tree), and a patch
 * that is a hash already is handed in as it is.
 */
import type { Server } from 'node:http';
import {
  type Envelope,
  type Hash,
  expandPieces,
  hashBytes,
  plainTextProblems,
  problemHash,
  signObject,
} from '@bitquilt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { hex, quiltOver, startTracker } from './helpers.js';

const MARKUP = 'diff --git a/v.jsx b/v.jsx\n--- a/v.jsx\n+++ b/v.jsx\n@@ -1 +1 @@\n-<p>a</p>\n+<p>b</p>\n';
const PLAIN = 'diff --git a/value.txt b/value.txt\n--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-a\n+b\n';

let server: Server;
let base: string;
let problem: Hash;
const pieces = new Map<string, Hash>();

beforeAll(async () => {
  ({ server, base } = await startTracker());
  const owner = Uint8Array.from(Buffer.from(hex(1), 'hex'));
  const ownerAddress = quiltOver(base)(1).me().address!;
  const piece = (name: string) => ({
    verifier: 'check',
    brief: `Make the check of ${name} pass.`,
    requires: ['shell' as const],
    workspace: { repo: 'https://example.org/r', base: 'abc' },
    check: { file: 'checks/c' },
  });
  const unsigned = {
    quilt: 1 as const,
    problem: {
      title: 'Two views to fix',
      done_when: 'Each check passes.',
      owner: ownerAddress,
      slug: 'two-views',
      prev: null,
      from: null,
      settings: { challenge_window_h: 48, lease_h: 2, endgame_at: 1, budget: 10, patch_max: 10000 },
      pieces: { view: piece('view'), value: piece('value') },
      data: {},
    },
    hints: { trackers: [], mirrors: [] },
  };
  const envelope: Envelope = { ...unsigned, sig: signObject(unsigned, owner) };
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

/** The return each reveal on the problem carries, as the tracker's log holds it. */
async function revealed(): Promise<unknown[]> {
  const text = await (await fetch(`${base}p/${problem}/events?since=0`)).text();
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as { event: { type: string; body: { return?: unknown } } })
    .filter((l) => l.event.type === 'reveal')
    .map((l) => l.event.body.return);
}

describe('a patch by its hash', () => {
  it('goes as a blob where the gate would refuse it, and the reveal carries its hash', async () => {
    const q = quiltOver(base)(2);
    await q.return(problem, pieces.get('view')!, { patch: MARKUP });
    const hash = hashBytes(new TextEncoder().encode(MARKUP));
    expect(await revealed()).toEqual([{ patch: hash }]);
    expect(await (await fetch(`${base}b/${hash}`)).text()).toBe(MARKUP);
  });

  it('is revealed as it is where the gate takes it', async () => {
    const q = quiltOver(base)(3);
    await q.return(problem, pieces.get('value')!, { patch: PLAIN });
    expect((await revealed()).at(-1)).toEqual({ patch: PLAIN });
  });

  it('passes the client and the door where its hash begins with figures the gate reads as a telephone number', async () => {
    // The first markup patch whose hash the gate refuses as text: about one hash in twenty-eight is one.
    let patch = '';
    let hash = '' as Hash;
    for (let i = 0; !plainTextProblems(hash, 'return').length; i++) {
      patch = `${MARKUP}+<p>${i}</p>\n`;
      hash = hashBytes(new TextEncoder().encode(patch));
    }
    expect(plainTextProblems(hash, 'return')).toEqual(['return: no contact details']);
    const q = quiltOver(base)(5);
    await q.return(problem, pieces.get('view')!, { patch });
    expect((await revealed()).at(-1)).toEqual({ patch: hash });
    expect(await (await fetch(`${base}b/${hash}`)).text()).toBe(patch);
  });

  it('is given its last newline back where a shell dropped it, as text and as a blob', async () => {
    await quiltOver(base)(6).return(problem, pieces.get('value')!, { patch: PLAIN.slice(0, -1) });
    expect((await revealed()).at(-1)).toEqual({ patch: PLAIN });
    await quiltOver(base)(7).return(problem, pieces.get('view')!, { patch: MARKUP.slice(0, -1) });
    expect((await revealed()).at(-1)).toEqual({ patch: hashBytes(new TextEncoder().encode(MARKUP)) });
  });

  it('is handed in as it is where it is a hash already, and where it is empty', async () => {
    const hash = hashBytes(new TextEncoder().encode(MARKUP));
    await quiltOver(base)(8).return(problem, pieces.get('view')!, { patch: hash });
    expect((await revealed()).at(-1)).toEqual({ patch: hash });
    await quiltOver(base)(10).return(problem, pieces.get('value')!, { patch: '' });
    expect((await revealed()).at(-1)).toEqual({ patch: '' });
  });

  it('is refused before anything is signed where no tracker takes the blob', async () => {
    const q = quiltOver('http://127.0.0.1:9/')(4);
    await expect(q.return(problem, pieces.get('view')!, { patch: MARKUP })).rejects.toThrow(
      'no tracker took the patch as a blob',
    );
  });
});
