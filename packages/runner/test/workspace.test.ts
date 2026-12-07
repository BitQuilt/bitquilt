/**
 * The tree a check runs in (docs/RUNNER.md, The tree): a check file's path held inside the workspace; the part laid
 * over from the clean tree, the check's folder or the file at the root; a patch applied to a copy at base, one that
 * lost its last newline among them; the owner's check laid back over a patch that rewrote it; a patch that does not
 * apply, a patch that is not a string, and a patch that puts a link on the check's path, none applied; a check file
 * not at base said; a repository fetched once into its cache; and each run's folder removed after it.
 */
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync, rmSync, symlinkSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkPart, checkPathProblem, prepare } from '../src/workspace.js';
import { CHEAT, FILES, FIX, repoWith, scratch } from './helpers.js';

describe('a check file path', () => {
  it('is relative and stays inside the workspace', () => {
    expect(checkPathProblem('checks/one.sh')).toBeNull();
    expect(checkPathProblem('check.sh')).toBeNull();
    expect(checkPathProblem('/etc/passwd')).toBe('the check file is not a relative path');
    expect(checkPathProblem('')).toBe('the check file is not a relative path');
    expect(checkPathProblem('checks\\one.sh')).toBe('the check file is not a relative path');
    expect(checkPathProblem('../one.sh')).toBe('the check file is not inside the workspace');
    expect(checkPathProblem('checks/../../one.sh')).toBe('the check file is not inside the workspace');
    expect(checkPathProblem('.')).toBe('the check file is not inside the workspace');
  });

  // A runner runs on Linux or macOS (docs/RUNNER.md, Where it runs), where a path in the tree is written with slashes.
  it.skipIf(process.platform === 'win32')('lays over its folder, or itself at the root', () => {
    expect(checkPart('checks/one.sh')).toBe('checks');
    expect(checkPart('a/b/one.sh')).toBe('a/b');
    expect(checkPart('check.sh')).toBe('check.sh');
  });
});

describe('the tree', () => {
  const { repo, base } = repoWith(FILES);
  const work = scratch('tree');
  const tree = (patch: unknown, file = 'checks/one.sh') => prepare({ work, repo, base, patch, file });

  // A runner runs on Linux or macOS (docs/RUNNER.md, Where it runs), where the check is laid down as a program.
  it.skipIf(process.platform === 'win32')('is the workspace at base with the patch applied', async () => {
    const t = await tree(FIX);
    expect([t.applied, t.checkThere, t.commit]).toEqual([true, true, base]);
    expect(readFileSync(join(t.dir, 'src/value.txt'), 'utf8')).toBe('fixed\n');
    await t.close();
    expect(existsSync(t.dir)).toBe(false);
  });

  // On Linux or macOS alone, as the case above: a runner runs there (docs/RUNNER.md, Where it runs).
  it.skipIf(process.platform === 'win32')(
    'applies a patch that lost its last newline, as a shell hands one over',
    async () => {
      // `$(git diff)` drops the newline a diff ends on, and git calls the patch corrupt without it.
      expect(FIX.endsWith('\n')).toBe(true);
      const t = await tree(FIX.slice(0, -1));
      expect(t.applied).toBe(true);
      expect(readFileSync(join(t.dir, 'src/value.txt'), 'utf8')).toBe('fixed\n');
      await t.close();
    },
  );

  it("lays the owner's check back over a patch that rewrote it", async () => {
    const t = await tree(CHEAT);
    expect(t.applied).toBe(true);
    expect(readFileSync(join(t.dir, 'checks/one.sh'), 'utf8')).toContain('grep -qx fixed');
    await t.close();
  });

  it('applies no patch that is not a diff of the tree, nor one that is not a string', async () => {
    for (const patch of ['not a diff\n', 42, null]) {
      const t = await tree(patch);
      expect(t.applied, String(patch)).toBe(false);
      await t.close();
    }
    const empty = await tree('');
    expect(empty.applied).toBe(true);
    await empty.close();
  });

  it("applies no patch that puts a link on the check's path", async () => {
    const other = repoWith(FILES);
    const git = (...args: string[]) =>
      execFileSync('git', ['-c', 'user.email=t@t.test', '-c', 'user.name=t', ...args], { cwd: other.repo }).toString();
    rmSync(join(other.repo, 'checks'), { recursive: true });
    symlinkSync('/tmp', join(other.repo, 'checks'));
    git('add', '--all');
    const linked = git('diff', '--cached', '--binary');
    expect(linked).toContain('new file mode 120000');
    const t = await tree(linked);
    expect(t.applied).toBe(false);
    await t.close();
  });

  it('says when the check file is not at base', async () => {
    const t = await tree(FIX, 'checks/none.sh');
    expect(t.checkThere).toBe(false);
    await t.close();
  });

  it('fetches a repository once, and reads it from its cache after', async () => {
    const own = repoWith(FILES);
    const first = await prepare({ work, repo: own.repo, base: own.base, patch: FIX, file: 'checks/one.sh' });
    await first.close();
    rmSync(own.repo, { recursive: true, force: true });
    const again = await prepare({ work, repo: own.repo, base: own.base, patch: FIX, file: 'checks/one.sh' });
    expect(again.applied).toBe(true);
    await again.close();
  });
});
