/**
 * The owner's hidden tests as a client keeps them (QX-26): tests kept back from a code piece, each committed blind
 * before the work, bound to its piece, the path it is laid at and the hash of its bytes under its own nonce, so the
 * ledger counts them and names no piece; and revealed piece by piece once a patch makes the square, the test's bytes
 * put at the trackers first so a runner can fetch them. The tests and nonces stay in the home's library until the
 * reveal. Each works through the door its Quilt hands it (door.ts); the Quilt's `commitHiddenTests`,
 * `revealHiddenTest` and `revealTestsDue` call these.
 */
import { type Hash, commitHash, eventId, hashBytes, isHash, newNonce, withSlash } from '@bitquilt/core';
import type { Door } from './door.js';
import { windowOpen } from './gold.js';
import type { Library } from './library.js';
import type { LayerPiece } from './listings.js';
import { layerByHash } from './render.js';
import type { Posted } from './resolver.js';
import { putBlob } from './trace.js';

/** A test for a piece: the path in the workspace it is laid at, and its text. */
export interface TestGiven {
  file: string;
  text: string;
}

/**
 * Why a test may not be laid at `file` for a piece whose check file is `checkFile`, or null: the tracker's rule
 * (QX-26 section 2) said again here, so a bad path is refused before the commitment and not at the reveal, after the
 * work. Relative, with no part that leaves the workspace, inside the check file's folder, or at the root where the
 * check file is, and not the check file itself.
 */
export function testPathProblem(file: string, checkFile: string): string | null {
  if (!file || file.length > 200 || file.startsWith('/') || file.includes('\\'))
    return 'the test is laid at a relative path of at most 200 characters';
  if (file.split('/').some((part) => part === '' || part === '.' || part === '..'))
    return 'the path has no empty, . or .. part';
  const cut = checkFile.lastIndexOf('/');
  const folder = cut < 0 ? '' : checkFile.slice(0, cut);
  if (folder ? !file.startsWith(`${folder}/`) : file.includes('/'))
    return `the test sits in the folder of the check file, ${checkFile}`;
  if (file === checkFile) return 'the test is not the check file itself';
  return null;
}

/**
 * The owner's hidden tests on a problem, by piece name: each test's bytes hashed and committed with the piece and its
 * path under its own nonce, the commitments posted in one `hidden_tests` in hash order, so the order says nothing of
 * which piece is which, and the tests kept in the library. A piece already worked takes none, since the reveal on it
 * would be refused.
 */
export async function commitHiddenTests(
  door: Door,
  problem: Hash,
  tests: Record<string, TestGiven>,
): Promise<{ pieces: number }> {
  const opened = await door.open(problem);
  const commitments: Hash[] = [];
  const kept: NonNullable<Library['hiddenTests']>[string] = {};
  for (const [name, t] of Object.entries(tests)) {
    const v = opened.state.pieces.find((x) => x.piece.name === name);
    if (!v) throw new Error(`no piece named ${name}`);
    if (v.piece.verifier !== 'check' || !v.piece.check) throw new Error(`${name} is no check piece`);
    if (v.claims.length || v.commits.length || v.reveals.length || v.runs.length)
      throw new Error(`${name} is already worked, and a reveal on it would be refused`);
    const why = testPathProblem(t.file, v.piece.check.file);
    if (why) throw new Error(`${name}: ${why}`);
    const test = hashBytes(new TextEncoder().encode(t.text));
    const nonce = newNonce();
    commitments.push(commitHash({ piece: v.piece.hash, file: t.file, test }, nonce));
    kept[v.piece.hash] = { name, file: t.file, text: t.text, test, nonce };
  }
  if (commitments.length === 0) throw new Error('no tests to commit');
  commitments.sort();
  const r = await door.post(
    door.sign({
      quilt: 1,
      type: 'hidden_tests',
      problem,
      key: door.needKey().address,
      ts: door.stamp(),
      body: { commitments },
    }),
    problem,
    door.trackersFor(problem),
  );
  if (r.error && !r.queued) throw new Error(r.error);
  door.library.hiddenTests ??= {};
  door.library.hiddenTests[problem] = { ...(door.library.hiddenTests[problem] ?? {}), ...kept };
  door.save();
  return { pieces: Object.keys(kept).length };
}

/**
 * The owner's reveal of the test kept on a piece: its bytes put at the problem's trackers as a blob under its hash,
 * then the reveal posted, naming the path, the hash and the nonce. A test no tracker took is refused before anything
 * is signed.
 */
export async function revealHiddenTest(
  door: Door,
  problem: Hash,
  piece: Hash,
  fetchImpl: typeof fetch = fetch,
): Promise<Posted & { id: Hash; name: string }> {
  const kept = door.library.hiddenTests?.[problem]?.[piece];
  if (!kept)
    throw new Error(
      "no hidden test kept here for that piece: the test and its nonce are the owner's, in the library of the home that committed it",
    );
  const trackers = door.trackersFor(problem);
  const bytes = new TextEncoder().encode(kept.text);
  let put = false;
  for (const t of trackers) put = (await putBlob(withSlash(t), kept.test, bytes, fetchImpl)) || put;
  if (!put) throw new Error('no tracker took the test');
  const { event, posted } = await door.postSigned(
    {
      quilt: 1,
      type: 'hidden_test_reveal',
      problem,
      piece,
      key: door.needKey().address,
      ts: door.stamp(),
      body: { file: kept.file, test: kept.test, nonce: kept.nonce },
    },
    problem,
    trackers,
    'reveal',
  );
  kept.revealed = event.ts;
  door.save();
  return { id: eventId(event), ...posted, name: kept.name };
}

/** A piece whose hidden test is due: committed from this home, not revealed, and its window open at the tracker. */
export interface TestDue {
  problem: Hash;
  piece: Hash;
  name: string;
}

/** The pieces of a problem whose test is due, from the library and the tracker's layer over the problem. */
export function testsDue(library: Library, problem: Hash, over: Map<Hash, LayerPiece>): TestDue[] {
  const due: TestDue[] = [];
  for (const [piece, t] of Object.entries(library.hiddenTests?.[problem] ?? {})) {
    const l = over.get(piece as Hash);
    if (l && !t.revealed && !l.hidden_test && windowOpen(l)) due.push({ problem, piece: piece as Hash, name: t.name });
  }
  return due;
}

/** One reveal of a run: posted, or why not. */
export interface TestRevealed extends TestDue {
  error: string | null;
}

/**
 * The owner's reveals of hidden tests, run with nobody asked, as the gold's are (gold.ts, `revealDue`): every problem
 * this home holds tests on read from its tracker, and each piece whose test is due revealed in turn. A reveal refused
 * is recorded with its reason and left for the next run. With `post` false the due pieces are listed and nothing is
 * posted.
 */
export async function revealTestsDue(
  door: Door,
  post = true,
  fetchImpl: typeof fetch = fetch,
): Promise<TestRevealed[]> {
  const out: TestRevealed[] = [];
  for (const problem of Object.keys(door.library.hiddenTests ?? {}).filter((h) => isHash(h)) as Hash[]) {
    const layer = await door.firstAnswer(door.trackersFor(problem), (t) => door.layerOf(problem, t));
    for (const d of testsDue(door.library, problem, layerByHash(layer))) {
      if (!post) {
        out.push({ ...d, error: null });
        continue;
      }
      try {
        await revealHiddenTest(door, problem, d.piece, fetchImpl);
        out.push({ ...d, error: null });
      } catch (e) {
        out.push({ ...d, error: (e as Error).message });
      }
    }
  }
  return out;
}
