/**
 * What a runner runs: each patch revealed on a `check` piece that a run of its root could still count for, oldest
 * first. CORE.md section 6 accepts a check piece on "a revealed { patch }, and two run events with exit 0 at that
 * patch's digest, in the declared image, from roots unrelated to each other and to the root that revealed the patch",
 * and "a run counts only from a root unrelated to the owner and to the patch's author". So a runner runs nothing on a
 * problem its root owns, no patch its own root revealed, no patch it ran before, and nothing on a piece already
 * accepted. A `score` piece waits: how its check reports a score is a rule to write first
 * (docs/history/PAID-PLAN.md section 3).
 */
import {
  type Address,
  type Check,
  type Hash,
  type Reveal,
  type State,
  type Workspace,
  byAtThenId,
} from '@bitquilt/core';

/** One patch to run: where it is posted, the piece, the patch as revealed, and the workspace and check it is run in. */
export interface Due {
  /** The version the runner read, where its run is posted. */
  problem: Hash;
  piece: Hash;
  /** The piece's name, for the report. */
  name: string;
  patch: Reveal;
  workspace: Workspace;
  check: Check;
}

/** The patches a key's root has still to run on a problem, as its state stands at `now`, the oldest reveal first. */
export function due(state: State, key: Address, now: string): Due[] {
  const root = state.rootOf(key, now);
  if (state.related(root, state.envelope.problem.owner as Address, now)) return [];
  const out: Due[] = [];
  for (const v of state.pieces) {
    const { piece } = v;
    if (piece.verifier !== 'check' || !piece.workspace || !piece.check || v.accepting) continue;
    for (const patch of v.reveals) {
      if (state.related(patch.root, root, patch.at)) continue;
      if (v.runs.some((r) => r.digest === patch.digest && state.related(r.root, root, r.at))) continue;
      out.push({
        problem: state.problem,
        piece: piece.hash,
        name: piece.name,
        patch,
        workspace: piece.workspace,
        check: piece.check,
      });
    }
  }
  return out.sort((a, b) => byAtThenId(a.patch, b.patch));
}

/**
 * A revealed hidden test as a tracker lists it at `GET /p/<hash>/hidden-tests`: the shape
 * `packages/tracker/src/hidden-tests.ts` serves there; keep the two the same.
 */
export interface HiddenTestListing {
  piece: Hash;
  name: string;
  reveal: Hash;
  file: string;
  test: Hash;
  digest: Hash | null;
  author: Address | null;
  state: 'pending' | 'passed' | 'missed';
  runs: { root: Address; at: string }[];
}

/** One hidden test to run: the piece's patch due as above, the reveal it is run against, and the test's place. */
export interface DueTest extends Due {
  reveal: Hash;
  file: string;
  test: Hash;
}

/**
 * The hidden tests a key's root has still to run (docs/ext/QX-26.md section 3): each still pending on an accepted patch
 * the runner's own fold holds, on a problem its root does not own, on a patch it did not author, and not run by it
 * already. Which tests are revealed is the tracker's word; a run on one it made up would count for nothing.
 */
export function dueTests(state: State, tests: HiddenTestListing[], key: Address, now: string): DueTest[] {
  const root = state.rootOf(key, now);
  if (state.related(root, state.envelope.problem.owner as Address, now)) return [];
  const out: DueTest[] = [];
  for (const t of tests) {
    if (t.state !== 'pending' || !t.digest) continue;
    const v = state.byHash.get(t.piece);
    const patch = v?.reveals.find((r) => r.digest === t.digest);
    if (!v || !patch || !v.piece.workspace || !v.piece.check || state.related(patch.root, root, patch.at)) continue;
    if (t.runs.some((r) => state.related(r.root, root, r.at))) continue;
    out.push({
      problem: state.problem,
      piece: t.piece,
      name: t.name,
      patch,
      workspace: v.piece.workspace,
      check: v.piece.check,
      reveal: t.reveal,
      file: t.file,
      test: t.test,
    });
  }
  return out;
}
