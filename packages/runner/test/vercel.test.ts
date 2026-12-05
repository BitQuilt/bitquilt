/**
 * The sandbox on Vercel (docs/RUNNER.md, The sandbox): what a microVM is made with, its network denied, a stock
 * runtime asked for as one and any other image read from the registry, the vCPUs a job's bound asks, and nothing but
 * the credentials beside them; a run through an SDK the test hands in, the tree written as one archive with no Mac
 * metadata and unpacked, the check started detached in it with its output sent nowhere and its exit said, a check
 * past its bound said as 124, a wait dropped while the check runs waited again, and one dropped where the VM is gone,
 * a tree that does not unpack and a VM not made thrown as the runner's own failures, and the VM stopped and deleted
 * whatever happened. Where Vercel's credentials are set, as they are not on CI, real checks run in a microVM: an exit,
 * a check stopped at its bound, and no network.
 */
import { execFileSync } from 'node:child_process';
import { chmodSync, mkdirSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { type Job, LIMITS, TIMED_OUT } from '../src/sandbox.js';
import { VERCEL_START, type VercelBox, createParams, vcpusFor, vercelSandbox } from '../src/vercel.js';
import { scratch } from './helpers.js';

const CREDENTIALS = { token: 't', teamId: 'team_1', projectId: 'prj_1' };

/** A tree holding one check with this body. */
function treeWith(body: string): string {
  const dir = scratch('vercel');
  mkdirSync(join(dir, 'checks'));
  writeFileSync(join(dir, 'checks/c'), `#!/bin/sh\n${body}\n`);
  chmodSync(join(dir, 'checks/c'), 0o755);
  return dir;
}
const job = (dir: string, over: Partial<Job> = {}): Job => ({
  dir,
  image: 'node24',
  file: 'checks/c',
  limits: LIMITS,
  name: 'quilt-test',
  ...over,
});

describe('what a microVM is made with', () => {
  it('denies the network, names a runtime or a registry image, and carries the credentials alone', () => {
    const p = createParams(job('/w'), { ...CREDENTIALS, kind: 'vercel' } as typeof CREDENTIALS);
    expect(p).toEqual({
      ...CREDENTIALS,
      runtime: 'node24',
      resources: { vcpus: 2 },
      timeout: (LIMITS.seconds + 300) * 1000,
      networkPolicy: 'deny-all',
      persistent: false,
      tags: { quilt: 'run' },
    });
    expect(createParams(job('/w', { image: 'node:22-bookworm' }), CREDENTIALS)).toMatchObject({
      image: 'node:22-bookworm',
    });
    expect(createParams(job('/w', { image: 'python3.13' }), CREDENTIALS)).toMatchObject({ runtime: 'python3.13' });
  });

  it('gives 1 vCPU, or an even number up to the 8 Pro allows', () => {
    expect([0.5, 1, 2, 3, 4, 7, 9, 32].map(vcpusFor)).toEqual([1, 1, 2, 4, 4, 8, 8, 8]);
  });
});

/** A box that records what it was asked, keeps the archive where a test can read it, and answers as told. */
function fakeBox(answer: { unpack?: number; exit?: number; waitMs?: number; drops?: number; gone?: boolean } = {}) {
  const calls: string[] = [];
  let archive: Uint8Array | null = null;
  const box: VercelBox = {
    async writeFiles(files) {
      calls.push(`write ${files.map((f) => f.path).join(',')}`);
      archive = files[0]!.content;
    },
    async runCommand(p) {
      calls.push(`run ${p.cwd} ${p.args.join(' ')} ${p.timeoutMs} ${p.detached}`);
      const check = p.args[1] === VERCEL_START;
      let drops = check ? (answer.drops ?? 0) : 0;
      return {
        cmdId: check ? 'check' : 'unpack',
        async wait() {
          if (check) await new Promise((r) => setTimeout(r, answer.waitMs ?? 0));
          if (drops-- > 0) throw new Error('the wait dropped');
          return { exitCode: check ? (answer.exit ?? 0) : (answer.unpack ?? 0) };
        },
      };
    },
    async getCommand(id) {
      calls.push(`ask ${id}`);
      if (answer.gone) throw new Error('404 no such session');
      return { exitCode: null };
    },
    async stop() {
      calls.push('stop');
    },
    async delete() {
      calls.push('delete');
    },
  };
  return { box, calls, archive: () => archive };
}

describe('a run on Vercel, through an SDK the test hands in', () => {
  // A runner runs on Linux or macOS (docs/RUNNER.md, Where it runs); Windows's tar keeps no Unix mode to read back.
  it.skipIf(process.platform === 'win32')(
    'writes the tree as one archive, starts the check, says its exit, and stops and deletes the VM',
    async () => {
      const { box, calls, archive } = fakeBox({ exit: 3 });
      const made: Record<string, unknown>[] = [];
      const sdk = { create: async (p: Record<string, unknown>) => (made.push(p), box) };
      expect(await vercelSandbox(CREDENTIALS, sdk).run(job(treeWith('exit 3')))).toBe(3);
      expect(made).toHaveLength(1);
      expect(calls).toEqual([
        'write /vercel/sandbox/tree.tar',
        'run /vercel/sandbox -c mkdir -p work && tar -xf tree.tar -C work && rm tree.tar 120000 true',
        `run /vercel/sandbox/work -c ${VERCEL_START} checks/c ${LIMITS.seconds * 1000} true`,
        'stop',
        'delete',
      ]);
      const listed = scratch('archive');
      writeFileSync(join(listed, 'tree.tar'), archive()!);
      const entries = execFileSync('tar', ['-tvf', join(listed, 'tree.tar')]).toString();
      expect(entries).toMatch(/-rwxr-xr-x.*checks\/c/);
      expect(entries).not.toMatch(/\._/);
    },
  );

  it("runs the check as the shell's child, with its input and output nowhere", () => {
    expect(VERCEL_START).not.toMatch(/exec/);
    expect(VERCEL_START).toMatch(/<\/dev\/null >\/dev\/null 2>&1/);
  });

  it('says a check past its bound as 124', async () => {
    const { box } = fakeBox({ waitMs: 80 });
    const limits = { ...LIMITS, seconds: 0.05 };
    expect(
      await vercelSandbox(CREDENTIALS, { create: async () => box }).run(job(treeWith('sleep 1'), { limits })),
    ).toBe(TIMED_OUT);
  });

  it('waits again where a wait drops while the check runs', async () => {
    const { box, calls } = fakeBox({ exit: 4, drops: 2 });
    expect(await vercelSandbox(CREDENTIALS, { create: async () => box }).run(job(treeWith('exit 4')))).toBe(4);
    expect(calls.filter((c) => c === 'ask check')).toHaveLength(2);
  });

  it("throws a wait dropped where the VM is gone as the runner's failure, and stops and deletes the VM", async () => {
    const { box, calls } = fakeBox({ drops: 1, gone: true });
    await expect(vercelSandbox(CREDENTIALS, { create: async () => box }).run(job(treeWith('exit 0')))).rejects.toThrow(
      '404 no such session',
    );
    expect(calls.slice(-2)).toEqual(['stop', 'delete']);
  });

  it("throws a tree that does not unpack as the runner's own failure, and stops and deletes the VM", async () => {
    const { box, calls } = fakeBox({ unpack: 2 });
    await expect(vercelSandbox(CREDENTIALS, { create: async () => box }).run(job(treeWith('exit 0')))).rejects.toThrow(
      'the tree could not be unpacked in the sandbox',
    );
    expect(calls.slice(-2)).toEqual(['stop', 'delete']);
  });

  it('throws where Vercel makes no VM', async () => {
    const sdk = {
      create: async () => {
        throw new Error('402 over the plan');
      },
    };
    await expect(vercelSandbox(CREDENTIALS, sdk).run(job(treeWith('exit 0')))).rejects.toThrow('402 over the plan');
  });
});

const live = {
  token: process.env.QUILT_RUNNER_VERCEL_TOKEN ?? '',
  teamId: process.env.QUILT_RUNNER_VERCEL_TEAM ?? '',
  projectId: process.env.QUILT_RUNNER_VERCEL_PROJECT ?? '',
};

describe.skipIf(!live.token || !live.teamId || !live.projectId)('a check in a real microVM', () => {
  const box = vercelSandbox(live);
  const limits = { ...LIMITS, seconds: 60, cpus: 1 };

  it('says the exit as the check gave it', async () => {
    expect(await box.run(job(treeWith('exit 0'), { limits }))).toBe(0);
    expect(await box.run(job(treeWith('exit 3'), { limits }))).toBe(3);
  }, 300_000);

  it('says a check stopped at its bound as 124', async () => {
    expect(await box.run(job(treeWith('sleep 120'), { limits: { ...limits, seconds: 5 } }))).toBe(TIMED_OUT);
  }, 300_000);

  it('gives the check no network', async () => {
    const body = [
      "node -e \"fetch('https://example.com', { signal: AbortSignal.timeout(20000) })",
      '.then(() => process.exit(0), () => process.exit(7))"',
    ].join('');
    expect(await box.run(job(treeWith(body), { limits }))).toBe(7);
  }, 300_000);
});
