/**
 * The sandbox (docs/RUNNER.md, The sandbox): the container's arguments, with no network, a read-only root, the tree as
 * its one writable folder, the bounds, no capabilities and the runner's own user; and, where Docker is present, as it
 * is on CI, real checks in a small image: an exit said as it is, a check stopped at its bound as 124, and no network
 * inside. Where Docker is absent the real checks are skipped, as the anvil test skips without Foundry.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Job, LIMITS, TIMED_OUT, dockerArgs, dockerSandbox } from '../src/sandbox.js';
import { scratch } from './helpers.js';

const job = (dir: string, over: Partial<Job> = {}): Job => ({
  dir,
  image: 'busybox:1.36',
  file: 'checks/c.sh',
  limits: LIMITS,
  name: `quilt-test-${process.pid}-${Math.random().toString(36).slice(2, 8)}`,
  ...over,
});

describe("the container's arguments", () => {
  it('holds the check as the header says', () => {
    const args = dockerArgs(job('/runs/r/work'), '1000:1000');
    const after = (flag: string) => args[args.indexOf(flag) + 1];
    expect(args[0]).toBe('run');
    expect(after('--network')).toBe('none');
    expect(args).toContain('--read-only');
    expect(after('--cap-drop')).toBe('ALL');
    expect(after('--security-opt')).toBe('no-new-privileges');
    expect([after('--memory'), after('--memory-swap')]).toEqual([LIMITS.memory, LIMITS.memory]);
    expect(after('--pids-limit')).toBe(String(LIMITS.pids));
    expect(after('--cpus')).toBe(String(LIMITS.cpus));
    expect(after('--user')).toBe('1000:1000');
    expect(after('--volume')).toBe('/runs/r/work:/work');
    expect(after('--workdir')).toBe('/work');
    expect(args.slice(-5)).toEqual(['busybox:1.36', '/bin/sh', '-c', args.at(-2), 'checks/c.sh']);
  });

  it('names no user where the platform has none', () => {
    expect(dockerArgs(job('/w'), null)).not.toContain('--user');
  });
});

const docker = (() => {
  try {
    execFileSync('docker', ['info'], { stdio: 'ignore', timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
})();

/** A tree holding one check with this body. */
function treeWith(body: string): string {
  const dir = scratch('box');
  mkdirSync(join(dir, 'checks'));
  writeFileSync(join(dir, 'checks/c.sh'), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, 'checks/c.sh'), 0o755);
  return dir;
}

// A runner's Docker runs Linux images (docs/RUNNER.md, Where it runs); a Windows host's Docker runs Windows ones.
describe.skipIf(!docker || process.platform === 'win32')('a check in Docker', () => {
  const box = dockerSandbox();

  it('says the exit as the check gave it', async () => {
    expect(await box.run(job(treeWith('exit 0')))).toBe(0);
    expect(await box.run(job(treeWith('exit 3')))).toBe(3);
  });

  it('stops a check at its bound and says 124', async () => {
    const limits = { ...LIMITS, seconds: 2 };
    expect(await box.run(job(treeWith('sleep 30'), { limits }))).toBe(TIMED_OUT);
  });

  it('gives the check no network', async () => {
    expect(await box.run(job(treeWith('wget -q -T 3 -O /dev/null http://1.1.1.1/')))).not.toBe(0);
  });
});
