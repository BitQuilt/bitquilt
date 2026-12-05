/**
 * The runner against a tracker of its own (docs/RUNNER.md; CORE.md section 6): two runners under roots unrelated to
 * each other, to the patch's author and to the owner make a check piece's square; a runner runs a patch once, none its
 * own root revealed, and nothing on a problem its root owns; a patch that rewrites the check is judged by the owner's
 * check; a patch that does not apply is a failing run with exit 1, and a return that is not `{ patch }` is dropped by
 * the core and never run; a patch the gate refuses as a return goes as a blob under its hash, and is run once a
 * tracker holds the blob; and a check file not at base is left, with why, and nothing posted. The check runs with `sh`
 * on this machine here, in place of Docker, which `sandbox.test.ts` runs where it is present.
 */
import { type Hash, expandPieces, hashBytes } from '@bitquilt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { NOT_APPLIED, type RunnerOptions, runPass } from '../src/runner.js';
import { LIMITS } from '../src/sandbox.js';
import {
  CHEAT,
  FILES,
  FIX,
  MARKUP,
  addr,
  checkProblem,
  handIn,
  key,
  localSandbox,
  publish,
  putBlob,
  repoWith,
  scratch,
  startTracker,
  statesAt,
} from './helpers.js';

const OWNER = key(1);
const WORKER = key(2);
const RUNNER_A = key(3);
const RUNNER_B = key(4);
const WORKER_TWO = key(5);

let tracker: Awaited<ReturnType<typeof startTracker>>;
let problem: Hash;
const pieces = new Map<string, Hash>();
const work = scratch('work');

beforeAll(async () => {
  tracker = await startTracker();
  const workspace = repoWith(FILES);
  const e = checkProblem(OWNER, workspace, {
    fix: 'checks/one.sh',
    cheat: 'checks/one.sh',
    broken: 'checks/two.sh',
    bare: 'checks/two.sh',
    markup: 'checks/three.sh',
    missing: 'checks/none.sh',
  });
  problem = await publish(tracker.base, e);
  for (const p of expandPieces(e.problem, new Map())) pieces.set(p.name, p.hash);
});
afterAll(() => tracker.close());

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

const piece = (name: string): Hash => pieces.get(name)!;

// A runner runs on Linux or macOS (docs/RUNNER.md, Where it runs): a check runs through sh, so on Windows this is
// skipped.
describe.skipIf(process.platform === 'win32')('the runner', () => {
  it('runs a patch, and a second runner from an unrelated root makes the square', async () => {
    await handIn(tracker.base, problem, piece('fix'), WORKER, FIX);
    const first = await runPass(options(RUNNER_A));
    expect(first.ran.map((r) => [r.name, r.exit, r.posted])).toEqual([['fix', 0, tracker.base]]);
    expect((await statesAt(tracker.base, problem)).fix).toBe('needs_verify');
    const second = await runPass(options(RUNNER_B));
    expect(second.ran.map((r) => [r.name, r.exit])).toEqual([['fix', 0]]);
    expect((await statesAt(tracker.base, problem)).fix).toBe('accepted_provisional');
  });

  it('runs a patch once, none of its own root, and nothing on a problem its root owns', async () => {
    expect((await runPass(options(RUNNER_A))).ran).toEqual([]);
    await handIn(tracker.base, problem, piece('cheat'), RUNNER_A, await putBlob(tracker.base, CHEAT));
    expect((await runPass(options(RUNNER_A))).ran).toEqual([]);
    expect((await runPass(options(OWNER))).ran).toEqual([]);
  });

  it("judges a patch that rewrites the check by the owner's check", async () => {
    const ran = (await runPass(options(RUNNER_B))).ran;
    expect(ran.map((r) => [r.name, r.exit])).toEqual([['cheat', 1]]);
  });

  it('posts a failing run for a patch that does not apply, and never runs a return that is not { patch }', async () => {
    await handIn(tracker.base, problem, piece('broken'), WORKER_TWO, 'this is not a diff\n');
    await handIn(tracker.base, problem, piece('bare'), WORKER_TWO, 42);
    const ran = (await runPass(options(RUNNER_B))).ran;
    expect(ran.map((r) => [r.name, r.exit, r.posted])).toEqual([['broken', NOT_APPLIED, tracker.base]]);
  });

  it('runs a patch carried as a blob under its hash, once a tracker holds the blob', async () => {
    await expect(handIn(tracker.base, problem, piece('markup'), WORKER, MARKUP)).rejects.toThrow(/no links or markup/);
    const hash = hashBytes(new TextEncoder().encode(MARKUP));
    await handIn(tracker.base, problem, piece('markup'), WORKER, hash);
    const before = await runPass(options(RUNNER_A));
    expect(before.ran.filter((r) => r.name === 'markup')).toEqual([]);
    expect(before.left).toContainEqual({
      problem,
      piece: piece('markup'),
      name: 'markup',
      why: 'the patch is a blob no tracker holds yet',
    });
    expect(await putBlob(tracker.base, MARKUP)).toBe(hash);
    const after = (await runPass(options(RUNNER_A))).ran;
    expect(after.map((r) => [r.name, r.exit])).toEqual([['markup', 0]]);
  });

  it('leaves a check file that is not at base, with why, and posts nothing', async () => {
    await handIn(tracker.base, problem, piece('missing'), WORKER, FIX);
    const pass = await runPass(options(RUNNER_A));
    expect(pass.ran.filter((r) => r.name === 'missing')).toEqual([]);
    expect(pass.left).toContainEqual({
      problem,
      piece: piece('missing'),
      name: 'missing',
      why: 'the check file is not at base',
    });
    expect(pass.runner).toBe(addr(RUNNER_A));
  });
});
