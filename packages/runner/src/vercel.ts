/**
 * Where a check runs on Vercel (docs/RUNNER.md, The sandbox): each run in a Firecracker microVM of its own, made for
 * the run and stopped and deleted after it, with its network denied from the start. The tree is written into it as
 * one tar archive, made here without following a link, and unpacked under the VM's writable folder, and the check is
 * run there within the job's time bound, as the Docker sandbox runs it. The VM is the boundary: the check runs as the
 * VM's own user, and nothing in the VM outlives the run. Its memory is Vercel's, 2 GB for each vCPU, so a job's bounds
 * on memory and processes are the VM's own. A stock runtime, `node22`, `node24`, `node26` or `python3.13`, is asked
 * for as a runtime, and any other image is read from the project's Vercel Container Registry, where it has to be put
 * first.
 *
 * A command is started detached and waited on for its exit alone, and the check's output is sent nowhere in the VM,
 * since the runner keeps none: a wait that streamed it would hold all of it in the runner's memory. A wait the
 * platform drops while the check runs is waited again. Vercel's SDK is loaded here alone, and only when a Vercel
 * sandbox runs, so a runner on Docker never loads it; a test hands in its own. A failure of Vercel's, a VM not made, a
 * tree not written or a command lost before its bound, is the runner's and not the patch's: it is thrown, no run is
 * posted, and the patch is run again next pass.
 */
import { spawn } from 'node:child_process';
import { type Job, type Sandbox, TIMED_OUT } from './sandbox.js';

/** The stock runtimes Vercel gives a sandbox; any other image is one in the project's registry. */
export const VERCEL_RUNTIMES: readonly string[] = ['node22', 'node24', 'node26', 'python3.13'];

/** The image a check runs in on Vercel where its piece declares none: Vercel's own Node 24 runtime. */
export const VERCEL_DEFAULT_IMAGE = 'node24';

/**
 * Runs the check file as a program where it is one, else with `sh`, as the Docker sandbox does, but as the shell's
 * child, so a check a signal stops ends the command with 128 and the signal's number, as Docker says it; and with its
 * input and output nowhere.
 */
export const VERCEL_START = 'if [ -x "$0" ]; then "./$0"; else /bin/sh "$0"; fi </dev/null >/dev/null 2>&1; exit $?';

/** The folder a sandbox can write to, and where the tree is unpacked. */
const HOME = '/vercel/sandbox';

/** The tree unpacked into `work`, and the archive taken away. */
const UNPACK = 'mkdir -p work && tar -xf tree.tar -C work && rm tree.tar';

/** How long unpacking the tree may take. */
const UNPACK_MS = 120_000;

/** How long past a command's bound the runner waits for the platform to say it ended. */
const GRACE_MS = 60_000;

/** A Vercel team's token and the project its sandboxes belong to. */
export interface VercelCredentials {
  token: string;
  teamId: string;
  projectId: string;
}

/** A command started in a sandbox: its id, and a wait for its exit. */
export interface VercelCommand {
  cmdId: string;
  wait(params?: { signal?: AbortSignal }): Promise<{ exitCode: number }>;
}

/** What the runner asks of a sandbox Vercel made: files written, a command started and asked after, and the end. */
export interface VercelBox {
  writeFiles(files: { path: string; content: Uint8Array }[]): Promise<void>;
  runCommand(params: {
    cmd: string;
    args: string[];
    cwd: string;
    timeoutMs: number;
    detached: true;
  }): Promise<VercelCommand>;
  getCommand(cmdId: string): Promise<{ exitCode: number | null }>;
  stop(): Promise<unknown>;
  delete?(): Promise<unknown>;
}

/** What the runner asks of Vercel's SDK: a sandbox made. */
export interface VercelSdk {
  create(params: Record<string, unknown>): Promise<VercelBox>;
}

/** Vercel's own SDK, loaded when a Vercel sandbox first runs. */
async function loadSdk(): Promise<VercelSdk> {
  const { Sandbox } = await import('@vercel/sandbox');
  return { create: (params) => Sandbox.create(params as never) as unknown as Promise<VercelBox> };
}

/** The vCPUs a sandbox is made with for a job's bound: 1, or an even number up to 8, the most Pro gives. */
export function vcpusFor(cpus: number): number {
  if (cpus <= 1) return 1;
  return Math.min(8, 2 * Math.ceil(cpus / 2));
}

/** What `Sandbox.create` is asked for a job (docs/RUNNER.md, The sandbox), the credentials beside it. */
export function createParams(job: Job, credentials: VercelCredentials): Record<string, unknown> {
  const { token, teamId, projectId } = credentials;
  return {
    token,
    teamId,
    projectId,
    ...(VERCEL_RUNTIMES.includes(job.image) ? { runtime: job.image } : { image: job.image }),
    resources: { vcpus: vcpusFor(job.limits.cpus) },
    // The VM outlives the check's own bound by the minutes the tree takes to write and unpack, and the waits' grace.
    timeout: (job.limits.seconds + 300) * 1000,
    networkPolicy: 'deny-all',
    persistent: false,
    tags: { quilt: 'run' },
  };
}

/** The tree under `dir` as one tar archive, its files' modes kept, a link kept as a link, and no Mac metadata. */
function tarOf(dir: string): Promise<Uint8Array> {
  return new Promise((resolve, reject) => {
    const tar = spawn('tar', ['-cf', '-', '-C', dir, '.'], {
      stdio: ['ignore', 'pipe', 'pipe'],
      env: { ...process.env, COPYFILE_DISABLE: '1' },
    });
    const chunks: Buffer[] = [];
    let said = '';
    tar.stdout.on('data', (d: Buffer) => chunks.push(d));
    tar.stderr.on('data', (d: Buffer) => (said = (said + d.toString()).slice(-2000)));
    tar.on('error', reject);
    tar.on('close', (code) =>
      code === 0 ? resolve(new Uint8Array(Buffer.concat(chunks))) : reject(new Error(`tar: ${said.trim()}`)),
    );
  });
}

/**
 * A command's exit once it ends. A wait that fails while the command still runs is waited again; one that fails where
 * the sandbox can no longer say how the command stands is thrown, and so is a wait still open at `until`.
 */
async function exitOf(box: VercelBox, command: VercelCommand, until: number): Promise<number> {
  for (;;) {
    try {
      return (await command.wait({ signal: AbortSignal.timeout(Math.max(1, until - Date.now())) })).exitCode;
    } catch (e) {
      if (Date.now() >= until) throw e;
      const now = await box.getCommand(command.cmdId);
      if (now.exitCode !== null) return now.exitCode;
    }
  }
}

/** A sandbox over Vercel: one microVM a run, its network denied, the tree written in and the check run there. */
export function vercelSandbox(credentials: VercelCredentials, sdk?: VercelSdk): Sandbox {
  return {
    run: async (job) => {
      const tree = await tarOf(job.dir);
      const box = await (sdk ?? (await loadSdk())).create(createParams(job, credentials));
      try {
        await box.writeFiles([{ path: `${HOME}/tree.tar`, content: tree }]);
        const unpack = await box.runCommand({
          cmd: '/bin/sh',
          args: ['-c', UNPACK],
          cwd: HOME,
          timeoutMs: UNPACK_MS,
          detached: true,
        });
        if ((await exitOf(box, unpack, Date.now() + UNPACK_MS + GRACE_MS)) !== 0) {
          throw new Error('the tree could not be unpacked in the sandbox');
        }
        const bound = job.limits.seconds * 1000;
        const started = Date.now();
        const check = await box.runCommand({
          cmd: '/bin/sh',
          args: ['-c', VERCEL_START, job.file],
          cwd: `${HOME}/work`,
          timeoutMs: bound,
          detached: true,
        });
        try {
          const exit = await exitOf(box, check, started + bound + GRACE_MS);
          return Date.now() - started >= bound ? TIMED_OUT : exit;
        } catch (e) {
          // A check lost past its bound was stopped there, by the sandbox or by the VM's own end.
          if (Date.now() - started >= bound) return TIMED_OUT;
          throw e;
        }
      } finally {
        await box.stop().catch(() => {});
        await box.delete?.().catch(() => {});
      }
    },
  };
}
