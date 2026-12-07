/**
 * The tree a check runs in: the piece's workspace, its repository at `base` (CORE.md section 2), with the patch
 * applied to a throwaway copy, and the check laid over it from the clean tree, so a patch cannot change the test it
 * is judged by (docs/history/PAID-PLAN.md section 3). The check file and the folder it sits in come from the clean
 * tree; where the file sits at the workspace's root, the file alone does. Each repository is fetched once into a bare
 * cache under the runner's folder, and each run gets a folder of its own, removed after it.
 *
 * `git apply` refuses a path outside the tree and one past a symbolic link, and the copy is checked before the check is
 * laid over it: a link the patch put on the check's path ends the run as a patch that does not apply, since laying
 * the clean files down through it would write outside the tree.
 */
import { execFile, spawn } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, lstatSync } from 'node:fs';
import { chmod, mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises';
import { dirname, isAbsolute, join, normalize, sep } from 'node:path';
import { promisify } from 'node:util';

const run = promisify(execFile);

/** How long a fetch of a repository may take before the run is given up for this pass. */
const FETCH_MS = 300_000;

/** Why a check file's path is not one a runner runs, or null: it is relative, and stays inside the workspace. */
export function checkPathProblem(file: string): string | null {
  if (!file || isAbsolute(file) || file.includes('\\')) return 'the check file is not a relative path';
  const parts = normalize(file).split(sep);
  if (parts.includes('..') || parts[0] === '.') return 'the check file is not inside the workspace';
  return null;
}

/** The part of the tree the check is laid over from: the check file's folder, or the file where it sits at the root. */
export function checkPart(file: string): string {
  const dir = dirname(normalize(file));
  return dir === '.' ? normalize(file) : dir;
}

/** A tree ready to run a check in, and whether the patch applied and the check file is at `base`. */
export interface Prepared {
  /** The patched copy with the check laid over it. */
  dir: string;
  /** The commit `base` named. */
  commit: string;
  applied: boolean;
  checkThere: boolean;
  /** Removes the run's folder. */
  close(): Promise<void>;
}

export interface PrepareOptions {
  /** The runner's folder: the repositories' caches and each run's folder go under it. */
  work: string;
  repo: string;
  base: string;
  /** The patch as revealed; anything but a string does not apply. */
  patch: unknown;
  /** The check file's path in the workspace, already held to `checkPathProblem`. */
  file: string;
  /**
   * A file laid over the tree after the check, as a hidden test is at the path its reveal names
   * (docs/ext/QX-26.md section 3), made a program. A path that leaves the tree, or a link on its way, does not apply.
   */
  extra?: { file: string; bytes: Uint8Array };
}

/** Git with no prompt for a password, and no repository found above `ceiling`. */
function gitEnv(ceiling?: string): NodeJS.ProcessEnv {
  return { ...process.env, GIT_TERMINAL_PROMPT: '0', ...(ceiling ? { GIT_CEILING_DIRECTORIES: ceiling } : {}) };
}

/** The commit `rev` names in the cache, or null. */
async function commitOf(cache: string, rev: string): Promise<string | null> {
  try {
    const { stdout } = await run('git', ['--git-dir', cache, 'rev-parse', '--verify', '--quiet', `${rev}^{commit}`], {
      env: gitEnv(),
    });
    return stdout.trim() || null;
  } catch {
    return null;
  }
}

/** The repository's commit at `base` in its cache, fetched where it is not there yet: by itself first, then whole. */
async function fetched(work: string, repo: string, base: string): Promise<{ cache: string; commit: string }> {
  const cache = join(work, 'repos', `${createHash('sha256').update(repo).digest('hex').slice(0, 24)}.git`);
  if (!existsSync(cache)) {
    await mkdir(dirname(cache), { recursive: true });
    await run('git', ['init', '--bare', '--quiet', cache], { env: gitEnv() });
  }
  let commit = await commitOf(cache, base);
  if (commit) return { cache, commit };
  const fetch = (args: string[]) =>
    run('git', ['--git-dir', cache, 'fetch', '--quiet', '--no-tags', ...args], { env: gitEnv(), timeout: FETCH_MS });
  try {
    await fetch(['--depth', '1', repo, base]);
    commit = (await commitOf(cache, base)) ?? (await commitOf(cache, 'FETCH_HEAD'));
  } catch {
    commit = null;
  }
  if (!commit) {
    await fetch([repo, '+refs/heads/*:refs/remotes/origin/*']);
    commit = await commitOf(cache, base);
  }
  if (!commit) throw new Error(`${base} is no commit of ${repo}`);
  return { cache, commit };
}

/** The tree of `commit`, or the parts named, written under `into` from `git archive`. */
function extract(cache: string, commit: string, into: string, parts: string[] = []): Promise<void> {
  return new Promise((resolve, reject) => {
    const git = spawn('git', ['--git-dir', cache, 'archive', '--format=tar', commit, '--', ...parts], {
      env: gitEnv(),
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const tar = spawn('tar', ['-x', '-f', '-', '-C', into], { stdio: ['pipe', 'ignore', 'pipe'] });
    let said = '';
    git.stderr.on('data', (d: Buffer) => (said += d.toString()));
    tar.stderr.on('data', (d: Buffer) => (said += d.toString()));
    git.stdout.pipe(tar.stdin);
    // Each side's exit, which either may give first: the tree is whole only once both have closed with 0.
    const codes: { git?: number | null; tar?: number | null } = {};
    const closed = (side: 'git' | 'tar') => (code: number | null) => {
      codes[side] = code;
      if (!('git' in codes && 'tar' in codes)) return;
      if (codes.git === 0 && codes.tar === 0) resolve();
      else reject(new Error(`git archive: ${said.trim() || `git exit ${codes.git}, tar exit ${codes.tar}`}`));
    };
    git.on('close', closed('git'));
    tar.on('close', closed('tar'));
    git.on('error', reject);
    tar.on('error', reject);
  });
}

/** Whether any folder on the way to `part` inside `dir`, or `part` itself, is a symbolic link. */
function linkOnTheWay(dir: string, part: string): boolean {
  let at = dir;
  for (const step of normalize(part).split(sep)) {
    at = join(at, step);
    const s = lstatSync(at, { throwIfNoEntry: false });
    if (!s) return false;
    if (s.isSymbolicLink()) return true;
  }
  return false;
}

/** The workspace at `base` with the patch applied and the check laid over it, in a folder of the run's own. */
export async function prepare(o: PrepareOptions): Promise<Prepared> {
  const { cache, commit } = await fetched(o.work, o.repo, o.base);
  await mkdir(join(o.work, 'runs'), { recursive: true });
  const root = await mkdtemp(join(o.work, 'runs', 'run-'));
  const close = () => rm(root, { recursive: true, force: true });
  try {
    const clean = join(root, 'clean');
    const dir = join(root, 'work');
    await mkdir(clean);
    await mkdir(dir);
    await extract(cache, commit, clean);
    await extract(cache, commit, dir);
    const checkThere = lstatSync(join(clean, o.file), { throwIfNoEntry: false })?.isFile() ?? false;
    let applied = typeof o.patch === 'string';
    if (applied && (o.patch as string).trim()) {
      const file = join(root, 'patch.diff');
      // "A patch that lacks its last newline is given it before it is applied" (docs/RUNNER.md, The tree): a shell's
      // command substitution drops it, and git calls such a patch corrupt.
      const patch = o.patch as string;
      await writeFile(file, patch.endsWith('\n') ? patch : `${patch}\n`);
      try {
        await run('git', ['apply', '--whitespace=nowarn', file], { cwd: dir, env: gitEnv(root) });
      } catch {
        applied = false;
      }
    }
    const part = checkPart(o.file);
    if (applied && linkOnTheWay(dir, part)) applied = false;
    if (applied && checkThere) {
      await rm(join(dir, part), { recursive: true, force: true });
      await extract(cache, commit, dir, [part]);
    }
    if (applied && o.extra) {
      const at = o.extra.file;
      if (checkPathProblem(at) || linkOnTheWay(dir, at)) applied = false;
      else {
        await mkdir(dirname(join(dir, at)), { recursive: true });
        await writeFile(join(dir, at), o.extra.bytes);
        await chmod(join(dir, at), 0o755);
      }
    }
    return { dir, commit, applied, checkThere, close };
  } catch (e) {
    await close();
    throw e;
  }
}
