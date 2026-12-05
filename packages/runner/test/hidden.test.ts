/**
 * The runner and the owner's hidden tests (docs/ext/QX-26.md section 3; docs/RUNNER.md), against a tracker of its
 * own: once a patch makes a square and the owner reveals the test committed on it, each runner lays the test beside
 * the accepted patch, runs it and posts a hidden test run; two that pass pass the square, two that fail miss it, and a
 * runner runs a test once. A test whose bytes no tracker holds yet is left, with why, and nothing posted.
 */
import { type Hash, type Unsigned, addressOf, commitHash, expandPieces, hashBytes, newNonce } from '@bitquilt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type RunnerOptions, runPass } from '../src/runner.js';
import { LIMITS } from '../src/sandbox.js';
import {
  FILES,
  FIX,
  checkProblem,
  handIn,
  key,
  localSandbox,
  postEvent,
  publish,
  putBlob,
  repoWith,
  scratch,
  startTracker,
} from './helpers.js';

const OWNER = key(1);
const WORKER = key(2);
const RUNNER_A = key(3);
const RUNNER_B = key(4);

/** Each piece's hidden test: a passing one, one that fails whatever the patch, and one whose bytes are not put. */
const TESTS = {
  pass: { file: 'checks/hidden-pass', text: '#!/bin/sh\ngrep -qx fixed src/value.txt\n' },
  miss: { file: 'checks/hidden-miss', text: '#!/bin/sh\nexit 3\n' },
  unput: { file: 'checks/hidden-unput', text: '#!/bin/sh\nexit 0\n' },
};

let tracker: Awaited<ReturnType<typeof startTracker>>;
let problem: Hash;
const pieces = new Map<string, Hash>();
const nonces = new Map<string, string>();
const work = scratch('hidden');

const options = (secret: Uint8Array): RunnerOptions => ({
  secret,
  trackers: [tracker.base],
  problems: [problem],
  image: 'unused-here',
  limits: LIMITS,
  work,
  max: 20,
  sandbox: localSandbox,
  host: 'test/sh',
});
const signed = (type: string, body: Record<string, unknown>, piece?: Hash): Unsigned => ({
  quilt: 1,
  type,
  problem,
  ...(piece ? { piece } : {}),
  key: addressOf(OWNER),
  ts: new Date().toISOString(),
  body,
});
const testHash = (name: keyof typeof TESTS) => hashBytes(new TextEncoder().encode(TESTS[name].text));

beforeAll(async () => {
  tracker = await startTracker();
  const e = checkProblem(OWNER, repoWith(FILES), {
    pass: 'checks/one.sh',
    miss: 'checks/two.sh',
    unput: 'checks/one.sh',
  });
  problem = await publish(tracker.base, e);
  for (const p of expandPieces(e.problem, new Map())) pieces.set(p.name, p.hash);
  const commitments = (Object.keys(TESTS) as (keyof typeof TESTS)[]).map((name) => {
    nonces.set(name, newNonce());
    return commitHash({ piece: pieces.get(name), file: TESTS[name].file, test: testHash(name) }, nonces.get(name)!);
  });
  await postEvent(tracker.base, problem, signed('hidden_tests', { commitments: commitments.sort() }), OWNER);
  for (const name of Object.keys(TESTS)) await handIn(tracker.base, problem, pieces.get(name)!, WORKER, FIX);
  await runPass(options(RUNNER_A));
  await runPass(options(RUNNER_B));
  for (const name of Object.keys(TESTS) as (keyof typeof TESTS)[]) {
    if (name !== 'unput') expect(await putBlob(tracker.base, TESTS[name].text)).toBe(testHash(name));
    const body = { file: TESTS[name].file, test: testHash(name), nonce: nonces.get(name) };
    await postEvent(tracker.base, problem, signed('hidden_test_reveal', body, pieces.get(name)), OWNER);
  }
}, 120_000);
afterAll(() => tracker.close());

/** Each piece's square and its hidden test, as the tracker's state route says them. */
async function words(): Promise<Record<string, [string, string | null]>> {
  const r = await fetch(`${tracker.base}p/${problem}/state`);
  const s = (await r.json()) as { pieces: { name: string; state: string; hidden_test: string | null }[] };
  return Object.fromEntries(s.pieces.map((p) => [p.name, [p.state, p.hidden_test]]));
}

// A runner runs on Linux or macOS (docs/RUNNER.md, Where it runs): a check runs through sh, so on Windows this is
// skipped.
describe.skipIf(process.platform === 'win32')("a runner and the owner's hidden tests", () => {
  it('runs each revealed test on the accepted patch, and two runs decide it', async () => {
    expect(await words()).toEqual({
      pass: ['accepted_provisional', 'pending'],
      miss: ['accepted_provisional', 'pending'],
      unput: ['accepted_provisional', 'pending'],
    });
    const first = await runPass(options(RUNNER_A));
    expect(first.ran.map((r) => [r.name, r.exit, r.hidden, r.posted])).toEqual([
      ['pass', 0, true, tracker.base],
      ['miss', 3, true, tracker.base],
    ]);
    expect(first.left).toContainEqual({
      problem,
      piece: pieces.get('unput'),
      name: 'unput',
      why: 'the hidden test is a blob no tracker holds yet',
    });
    await runPass(options(RUNNER_B));
    expect(await words()).toEqual({
      pass: ['accepted_provisional', 'passed'],
      miss: ['accepted_provisional', 'missed'],
      unput: ['accepted_provisional', 'pending'],
    });
  });

  it('runs a test once, and none on its own patch or its own problem', async () => {
    expect((await runPass(options(RUNNER_A))).ran).toEqual([]);
    expect((await runPass(options(WORKER))).ran).toEqual([]);
    expect((await runPass(options(OWNER))).ran).toEqual([]);
  });
});
