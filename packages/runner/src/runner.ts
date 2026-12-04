/**
 * One pass of the runner: for each problem it serves, read as the first tracker that answers serves it and reduced by
 * the core, each patch its root has still to run (`due`), oldest first, run in the sandbox and posted as a `run` event
 * signed by its own key (CORE.md section 4). Two runners under roots unrelated to each other, to the patch's author and
 * to the owner make a `check` piece's square (CORE.md section 6), so BitQuilt runs two, and anyone may run another: a
 * run anyone can repeat is checked by repeating it (docs/history/PAID-PLAN.md section 3).
 *
 * A patch is the diff itself, or the hash of a blob a tracker holds with the diff's bytes
 * (docs/RUNNER.md, A patch by its hash), since the gate every string of a return passes refuses a link or markup,
 * which code often holds (CORE.md section 11), and a hash passes it. A patch that does not apply at `base`, or a blob
 * longer than the problem's `patch_max`, is a failing run with exit 1, and its check does not run. A check file that
 * is not at `base`, or whose path leaves the workspace, is the owner's to mend: nothing is posted, and the pass says
 * why. A failure of the runner's own, a fetch, a blob no tracker holds yet, or Docker, posts nothing either, and the
 * patch is run again next pass.
 */
import { type Address, type By, type Event, type Hash, addressOf, isHash, reduce, signEvent } from '@bitquilt/core';
import { due } from './due.js';
import type { Limits, Sandbox } from './sandbox.js';
import { blobFrom, envelopeFrom, listed, postTo, servedInput } from './served.js';
import { type Prepared, type PrepareOptions, checkPathProblem, prepare } from './workspace.js';

/** The exit a run carries for a patch that does not apply at `base`, or a return with no patch. */
export const NOT_APPLIED = 1;

/** What a runner declares on its runs: not a model but a program, and what it can do. */
export const RUNNER_BY: By = { model: 'runner/bitquilt-runner', client: 'bitquilt-runner/1', can: ['shell'] };

export interface RunnerOptions {
  /** The runner's key: the 32-byte secret its runs are signed with. */
  secret: Uint8Array;
  /** The trackers read from and posted to, in order. */
  trackers: string[];
  /** The problems it serves, or null for every problem the first tracker lists. */
  problems: Hash[] | null;
  /** The image a check runs in where its piece declares none. */
  image: string;
  limits: Limits;
  /** The folder the repositories' caches and each run's folder go under. */
  work: string;
  /** The most runs a pass makes. */
  max: number;
  sandbox: Sandbox;
  /** What a run says it ran on: the platform. */
  host: string;
  fetchImpl?: typeof fetch;
  now?: () => string;
  /** Stands in for `prepare` in a test. */
  prepareImpl?: (o: PrepareOptions) => Promise<Prepared>;
}

/** One run made: the piece, the patch's digest, the exit, and the tracker that took it or why none did. */
export interface Ran {
  problem: Hash;
  piece: Hash;
  name: string;
  digest: Hash;
  exit: number;
  posted: string | null;
  error: string | null;
}

/** What a pass did: the runs it made, and why each patch it could not run was left. */
export interface Pass {
  at: string;
  runner: Address;
  problems: number;
  ran: Ran[];
  left: { problem: Hash; piece?: Hash; name?: string; why: string }[];
}

/** The reducer's input from the first tracker that serves the problem, or null. */
async function inputOf(o: RunnerOptions, problem: Hash, now: string) {
  for (const t of o.trackers) {
    const input = await servedInput(t, problem, now, o.fetchImpl);
    if (input) return input;
  }
  return null;
}

/** One pass over the problems the runner serves. */
export async function runPass(o: RunnerOptions): Promise<Pass> {
  const now = o.now ?? (() => new Date().toISOString());
  const at = now();
  const key = addressOf(o.secret);
  const pass: Pass = { at, runner: key, problems: 0, ran: [], left: [] };
  const problems = o.problems ?? (o.trackers[0] ? await listed(o.trackers[0], o.fetchImpl) : []);
  for (const problem of problems) {
    if (pass.ran.length >= o.max) break;
    // The envelope alone first, so a problem with no check piece costs one read and not its whole log.
    const top = await envelopeFrom(o.trackers, problem, o.fetchImpl);
    if (top && !Object.values(top.problem.pieces).some((p) => p.verifier === 'check')) continue;
    const input = top ? await inputOf(o, problem, now()) : null;
    if (!input) {
      pass.left.push({ problem, why: 'no tracker served the problem' });
      continue;
    }
    pass.problems += 1;
    const state = reduce(input);
    for (const d of due(state, key, now())) {
      if (pass.ran.length >= o.max) break;
      const where = { problem, piece: d.piece, name: d.name };
      const pathProblem = checkPathProblem(d.check.file);
      if (pathProblem) {
        pass.left.push({ ...where, why: pathProblem });
        continue;
      }
      let patch = d.patch.return.patch;
      if (isHash(patch)) {
        const bytes = await blobFrom(o.trackers, patch, o.fetchImpl);
        if (!bytes) {
          pass.left.push({ ...where, why: 'the patch is a blob no tracker holds yet' });
          continue;
        }
        patch = bytes.length <= state.envelope.problem.settings.patch_max ? new TextDecoder().decode(bytes) : null;
      }
      let tree: Prepared;
      try {
        tree = await (o.prepareImpl ?? prepare)({
          work: o.work,
          repo: d.workspace.repo,
          base: d.workspace.base,
          patch,
          file: d.check.file,
        });
      } catch (e) {
        pass.left.push({ ...where, why: (e as Error).message });
        continue;
      }
      let exit: number;
      const image = d.check.image ?? o.image;
      try {
        if (!tree.checkThere) {
          pass.left.push({ ...where, why: 'the check file is not at base' });
          continue;
        }
        exit = tree.applied
          ? await o.sandbox.run({
              dir: tree.dir,
              image,
              file: d.check.file,
              limits: o.limits,
              name: `quilt-run-${d.patch.digest.slice(7, 23)}-${Date.now()}`,
            })
          : NOT_APPLIED;
      } catch (e) {
        pass.left.push({ ...where, why: (e as Error).message });
        continue;
      } finally {
        await tree.close();
      }
      const event: Event = signEvent(
        {
          quilt: 1,
          type: 'run',
          problem: d.problem,
          piece: d.piece,
          key,
          ts: now(),
          body: { digest: d.patch.digest, exit, image, host: o.host, by: RUNNER_BY },
        },
        o.secret,
      );
      const posted = await postTo(o.trackers, d.problem, event, o.fetchImpl);
      pass.ran.push({ ...where, digest: d.patch.digest, exit, posted: posted.at, error: posted.error });
    }
  }
  return pass;
}
