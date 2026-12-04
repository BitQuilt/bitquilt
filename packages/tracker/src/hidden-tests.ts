/**
 * QX-26, hidden tests (docs/ext/QX-26.md): the owner's gold for code. The commitments, the reveals and the runs read
 * from a problem's record in receipt order (`hiddenTestsOf`), each revealed test's standing and each author's
 * accuracy; and what the door asks before it takes one of the three types (`admitHiddenTest`), the same rules asked of
 * the event as it arrives. A layer over the fold the core's read gives, as the coin is: it moves no piece's state, no
 * set and no standing, and a core client folds none of it.
 */
import {
  type Address,
  type Admission,
  CAPABILITIES,
  type Event,
  type Hash,
  NONCE_RE,
  type PieceView,
  type ProblemLayer,
  type State,
  commitHash,
  firstProductionAt,
  isHash,
  isRecord,
  orderReceipts,
  ownerOf,
  rootFor,
  windowOpen,
} from '@bitquilt/core';

/** The types QX-26 adds to a problem's log. The door admits each through its own row of `problemDoor` in admit.ts. */
export const HIDDEN_TEST_EVENTS: ReadonlySet<string> = new Set([
  'hidden_tests',
  'hidden_test_reveal',
  'hidden_test_run',
]);

/** The extension's number, as the well-known document names it. */
export const HIDDEN_TESTS = 'QX-26';

/** The most commitments one `hidden_tests` carries (QX-26 section 1). */
export const COMMITMENTS_MAX = 1000;

/** The longest path a hidden test is laid at. */
export const TEST_FILE_MAX = 200;

/** Where a revealed test stands (QX-26 section 4). */
export type HiddenTestState = 'pending' | 'passed' | 'missed';

/** A kept run of a revealed test on a patch. */
export interface HiddenTestRun {
  id: Hash;
  key: Address;
  root: Address;
  at: string;
  digest: Hash;
  exit: number;
}

/** A revealed test: where it is laid, its bytes' hash, the patch it is decided on, its runs and where it stands. */
export interface HiddenTestView {
  piece: Hash;
  name: string;
  /** The id of the `hidden_test_reveal`. */
  reveal: Hash;
  at: string;
  file: string;
  test: Hash;
  /** The digest of the accepted patch it is decided on, and that patch's author; null where nothing is accepted. */
  digest: Hash | null;
  author: Address | null;
  state: HiddenTestState;
  /** When the run that decided it was received; null while it is pending. */
  decided_at: string | null;
  runs: HiddenTestRun[];
}

/** A decision on a patch: the test's piece, the patch's digest and author, the outcome, and when it was decided. */
export interface HiddenTestDecision {
  piece: Hash;
  digest: Hash;
  author: Address;
  outcome: 'passed' | 'missed';
  at: string;
}

/** A problem's hidden tests as a reader is handed them (QX-26 section 5). */
export interface HiddenTestsView {
  problem: Hash;
  counts: { committed: number; revealed: number; pending: number; lapsed: number; passed: number; missed: number };
  tests: HiddenTestView[];
  /** Every decision, on the patch in force and on any patch a test was run on before its set was struck. */
  decisions: HiddenTestDecision[];
  /** Each author's squares whose hidden test was decided, and how many of them passed (QX-26 section 4, Accuracy). */
  accuracy: { root: Address; decided: number; passed: number }[];
}

/** The commitment a hidden test makes: the core's commit recipe over the piece, the path and the file's hash. */
export function hiddenTestHash(piece: Hash, file: string, test: Hash, nonce: string): Hash {
  return commitHash({ piece, file, test }, nonce);
}

/**
 * Why a path is not one a hidden test may be laid at for a piece whose check file is `checkFile`, or null: relative,
 * with no part that leaves the workspace, inside the check file's folder, or at the root where the check file is, and
 * not the check file itself (QX-26 section 2).
 */
export function testFileProblem(file: unknown, checkFile: string): string | null {
  if (typeof file !== 'string' || !file || file.length > TEST_FILE_MAX)
    return `body.file: a path of at most ${TEST_FILE_MAX} characters`;
  if (file.startsWith('/') || file.includes('\\')) return 'body.file: a relative path';
  if (file.split('/').some((part) => part === '' || part === '.' || part === '..'))
    return 'body.file: a path with no empty, . or .. part';
  const cut = checkFile.lastIndexOf('/');
  const folder = cut < 0 ? '' : checkFile.slice(0, cut);
  if (folder ? !file.startsWith(`${folder}/`) : file.includes('/'))
    return "body.file: a path inside the folder of the piece's check file";
  if (file === checkFile) return "body.file: a path other than the piece's check file";
  return null;
}

/** Why a run's `by` is not a program's or a model's declaration as a `run` carries it, or null. */
function byProblem(by: unknown): string | null {
  if (!isRecord(by)) return 'body.by: model, client and can';
  if (typeof by.model !== 'string' || !by.model || by.model.length > 80) return 'body.by.model: vendor/model';
  if (typeof by.client !== 'string' || !by.client || by.client.length > 80) return 'body.by.client: a name';
  if (!Array.isArray(by.can) || !by.can.every((c) => (CAPABILITIES as readonly string[]).includes(c as string)))
    return `body.by.can: from ${CAPABILITIES.join(', ')}`;
  return null;
}

/** Why a body is not the shape its type has (QX-26 section 1), or null. */
function shapeProblem(type: string, body: unknown, checkFile: string | undefined): string | null {
  if (!isRecord(body)) return 'body: an object';
  if (type === 'hidden_tests') {
    const c = body.commitments;
    if (!Array.isArray(c) || c.length < 1 || c.length > COMMITMENTS_MAX || !c.every(isHash))
      return `body.commitments: 1 to ${COMMITMENTS_MAX} hashes`;
    if (new Set(c).size !== c.length) return 'body.commitments: each once';
    return null;
  }
  if (type === 'hidden_test_reveal') {
    if (!isHash(body.test)) return 'body.test: the hash of the test file';
    if (typeof body.nonce !== 'string' || !NONCE_RE.test(body.nonce)) return 'body.nonce: 32 hex characters';
    return checkFile === undefined ? null : testFileProblem(body.file, checkFile);
  }
  if (!isHash(body.reveal)) return 'body.reveal: the id of the reveal';
  if (!isHash(body.digest)) return 'body.digest: the hash of the patch';
  if (!Number.isInteger(body.exit)) return 'body.exit: a whole number';
  if (body.image !== undefined && typeof body.image !== 'string') return 'body.image: the image';
  if (typeof body.host !== 'string' || body.host.length > 200) return 'body.host: the platform';
  return byProblem(body.by);
}

/** What the layer keeps of a problem's hidden tests as it reads them in receipt order. */
interface Kept {
  commitments: Map<Hash, { at: string; revealed: boolean }>;
  tests: Map<Hash, HiddenTestView>;
}

/** The reveal on a piece whose patch has this digest, which names the patch's author. */
const patchAt = (view: PieceView, digest: Hash) => view.reveals.find((r) => r.digest === digest);

/** Why the layer leaves an event of the three types out, by QX-26 section 1, judged at `at`; null where it keeps it. */
function whyNot(fold: State, kept: Kept, event: Event, at: string): string | null {
  const { type, body } = event;
  const owner = ownerOf(fold, at);
  if (type === 'hidden_tests') {
    if (event.piece !== undefined) return 'hidden tests name a problem and no piece';
    const shape = shapeProblem(type, body, undefined);
    if (shape) return shape;
    if (rootFor(fold, event.key, type, at) !== owner) return 'the owner alone commits hidden tests';
    if ((body.commitments as Hash[]).some((h) => kept.commitments.has(h))) return 'a commitment is kept already';
    return null;
  }
  if (!event.piece) return `a ${type.replaceAll('_', ' ')} names a problem and a piece`;
  const view = fold.byHash.get(event.piece);
  if (!view) return 'names a piece this problem does not have';
  if (view.piece.verifier !== 'check' || !view.piece.check) return 'a hidden test is for a check piece';
  const shape = shapeProblem(type, body, view.piece.check.file);
  if (shape) return shape;
  if (type === 'hidden_test_reveal') {
    if (rootFor(fold, event.key, type, at) !== owner) return 'the owner alone reveals a hidden test';
    if (kept.tests.has(event.piece)) return 'a hidden test is revealed on this piece';
    const h = hiddenTestHash(event.piece, body.file as string, body.test as Hash, body.nonce as string);
    const c = kept.commitments.get(h);
    if (!c || c.revealed) return 'the reveal matches no commitment kept on this problem';
    const first = firstProductionAt(view);
    if (first !== null && first <= c.at) return `the commitment names a piece already worked: ${view.piece.name}`;
    if (!view.accepting || view.accepting.completedAt > at) return 'nothing accepted on this piece yet';
    if (!windowOpen(view, at)) return 'the window has closed';
    return null;
  }
  const test = kept.tests.get(event.piece);
  if (!test || test.reveal !== body.reveal) return 'the run names no hidden test revealed on this piece';
  const patch = patchAt(view, body.digest as Hash);
  if (!patch) return 'the digest is no revealed patch of the piece';
  const declared = view.piece.check.image;
  if (declared !== undefined && body.image !== declared) return 'the run is not in the declared image';
  const root = rootFor(fold, event.key, type, at);
  if (!root) return 'this key may not sign a hidden test run';
  if (fold.related(root, owner, at)) return 'a run counts from a root unrelated to the owner';
  if (fold.related(root, patch.root, at)) return "a run counts from a root unrelated to the patch's author";
  if (test.runs.some((r) => fold.related(r.root, root, at))) return 'this root has run this hidden test';
  return null;
}

/** Keeps an event `whyNot` let through. */
function keep(fold: State, kept: Kept, event: Event, id: Hash, at: string): void {
  const { body } = event;
  if (event.type === 'hidden_tests') {
    for (const h of body.commitments as Hash[]) kept.commitments.set(h, { at, revealed: false });
    return;
  }
  const piece = event.piece!;
  if (event.type === 'hidden_test_reveal') {
    const h = hiddenTestHash(piece, body.file as string, body.test as Hash, body.nonce as string);
    kept.commitments.get(h)!.revealed = true;
    const name = fold.byHash.get(piece)!.piece.name;
    kept.tests.set(piece, {
      ...{ piece, name, reveal: id, at, file: body.file as string, test: body.test as Hash },
      ...{ digest: null, author: null, state: 'pending', decided_at: null, runs: [] },
    });
    return;
  }
  const root = rootFor(fold, event.key, event.type, at)!;
  kept.tests
    .get(piece)!
    .runs.push({ id, key: event.key, root, at, digest: body.digest as Hash, exit: body.exit as number });
}

/** Every event of the three types on the problem's record, kept or left out, in receipt order. */
function read(pl: ProblemLayer): Kept {
  const kept: Kept = { commitments: new Map(), tests: new Map() };
  for (const { receipt, at, id } of orderReceipts(pl.receipts.filter((r) => HIDDEN_TEST_EVENTS.has(r.event.type))))
    if (whyNot(pl.fold, kept, receipt.event, at) === null) keep(pl.fold, kept, receipt.event, id, at);
  return kept;
}

/**
 * QX-26 section 4: the runs at a digest, in receipt order, decided by the first two from roots unrelated to each other
 * whose exits agree, both 0 or both other than 0; pending until then.
 */
export function decide(
  fold: State,
  runs: HiddenTestRun[],
  digest: Hash,
): { state: HiddenTestState; at: string | null } {
  const at = runs.filter((r) => r.digest === digest);
  for (let j = 1; j < at.length; j++)
    for (let i = 0; i < j; i++) {
      const [a, b] = [at[i]!, at[j]!];
      if (fold.related(a.root, b.root, b.at) || (a.exit === 0) !== (b.exit === 0)) continue;
      return { state: b.exit === 0 ? 'passed' : 'missed', at: b.at };
    }
  return { state: 'pending', at: null };
}

/** Whether a problem has settled at `at`: complete, with every window closed (QX-16 section 3). */
function settled(pl: ProblemLayer, at: string): boolean {
  return pl.complete && pl.fold.pieces.every((v) => v.windowEnd === null || v.windowEnd <= at);
}

/** A problem's hidden tests at `at`, as QX-26 section 5 hands them to a reader. */
export function hiddenTestsOf(pl: ProblemLayer, at: string): HiddenTestsView {
  const kept = read(pl);
  const tests = [...kept.tests.values()].map((t) => {
    const set = pl.fold.byHash.get(t.piece)?.accepting;
    const patch = set && set.kind !== 'agree' ? set.patch : null;
    const decided = patch ? decide(pl.fold, t.runs, patch.digest) : { state: 'pending' as const, at: null };
    return {
      ...t,
      digest: patch?.digest ?? null,
      author: patch?.root ?? null,
      state: decided.state,
      decided_at: decided.at,
    };
  });
  // Every decision on every patch a test was run on, a set struck since among them, each with its author and when.
  const decisions: HiddenTestDecision[] = [];
  for (const t of tests) {
    const view = pl.fold.byHash.get(t.piece)!;
    for (const digest of new Set(t.runs.map((r) => r.digest))) {
      const { state: outcome, at: when } = decide(pl.fold, t.runs, digest);
      const author = patchAt(view, digest)?.root;
      if (outcome === 'pending' || !author || !when) continue;
      decisions.push({ piece: t.piece, digest, author, outcome, at: when });
    }
  }
  const accuracy = accuracyAt(decisions, null);
  const unrevealed = [...kept.commitments.values()].filter((c) => !c.revealed).length;
  const done = settled(pl, at);
  return {
    problem: pl.problem,
    counts: {
      committed: kept.commitments.size,
      revealed: tests.length,
      pending: done ? 0 : unrevealed,
      lapsed: done ? unrevealed : 0,
      passed: tests.filter((t) => t.state === 'passed').length,
      missed: tests.filter((t) => t.state === 'missed').length,
    },
    tests,
    decisions,
    accuracy,
  };
}

/**
 * Each author's accuracy over the decisions made at or before `at`, or over all of them where `at` is null: of the
 * patches it authored whose hidden test was decided, how many passed (QX-26 section 4, Accuracy).
 */
export function accuracyAt(
  decisions: readonly HiddenTestDecision[],
  at: string | null,
): { root: Address; decided: number; passed: number }[] {
  const by = new Map<Address, { root: Address; decided: number; passed: number }>();
  for (const d of decisions) {
    if (at !== null && d.at > at) continue;
    const a = by.get(d.author) ?? { root: d.author, decided: 0, passed: 0 };
    a.decided += 1;
    if (d.outcome === 'passed') a.passed += 1;
    by.set(d.author, a);
  }
  return [...by.values()];
}

/** Each piece's word in the state route: null where nothing is revealed on it, else where its test stands. */
export function hiddenTestWords(view: HiddenTestsView): Map<Hash, HiddenTestState> {
  return new Map(view.tests.map((t) => [t.piece, t.state]));
}

/**
 * What the door asks of an event of the three types arriving at `at` (QX-26 section 1): the layer as the record
 * stands, then the same rules of the event, with one more for a run, that its digest is the accepted patch's now.
 */
export function admitHiddenTest(pl: ProblemLayer, event: Event, at: string): Admission {
  const why = whyNot(pl.fold, read(pl), event, at);
  if (why) return { ok: false, why };
  if (event.type === 'hidden_test_run') {
    const set = pl.fold.byHash.get(event.piece!)?.accepting;
    if (!set || set.kind === 'agree' || set.patch.digest !== event.body.digest)
      return { ok: false, why: "the digest is not the accepted patch's" };
  }
  return { ok: true };
}
