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
