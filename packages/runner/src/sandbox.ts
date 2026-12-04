/**
 * Where a check runs: a Docker container in the piece's declared image, or the runner's default where it names none,
 * with no network, a read-only root, the patched tree as its one writable folder, bounds on memory, processes and time,
 * no capabilities, and the runner's own unprivileged user (docs/RUNNER.md, The sandbox). The image is pulled before
 * the check's time starts. The check file is run as a program where it is one, and by `sh` where it is not. A check
 * stopped at its time bound exits 124, as `timeout` does, and is kept like any failing run (CORE.md section 4).
 * Docker's own failure, exit 125, or an image it cannot pull, is the runner's and not the patch's: no run is posted,
 * and the patch is run again next pass.
 *
 * A runner runs on a machine that holds no other key, never on a tracker's host, which holds the hosted keys' secret.
 */
import { spawn } from 'node:child_process';

/** The bounds a check runs within. */
export interface Limits {
  /** Seconds before the check is stopped. */
  seconds: number;
  /** Memory, as Docker writes it, `2g`; swap is held to the same. */
  memory: string;
  cpus: number;
  /** The most processes at once. */
  pids: number;
}

export const LIMITS: Limits = { seconds: 600, memory: '2g', cpus: 2, pids: 512 };

/** The exit of a check stopped at its time bound. */
export const TIMED_OUT = 124;

/** One check to run. */
export interface Job {
  /** The patched tree, mounted at `/work`. */
  dir: string;
  image: string;
  /** The check file's path in the tree. */
  file: string;
  limits: Limits;
  /** The container's name, so a check past its time can be stopped by it. */
  name: string;
}

/** What runs a check and says its exit; it throws where the failure is its own and not the check's. */
export interface Sandbox {
  run(job: Job): Promise<number>;
}

/** Runs the check file as a program where it is one, else with `sh`. */
const START = 'if [ -x "$0" ]; then exec "./$0"; else exec /bin/sh "$0"; fi';

/** `docker run`'s arguments for a job, the container as this file's header says; `user` as `uid:gid`, or null. */
export function dockerArgs(job: Job, user: string | null): string[] {
  const { limits } = job;
  return [
    'run',
    '--rm',
    '--name',
    job.name,
    '--network',
    'none',
    '--read-only',
    '--tmpfs',
    '/tmp:rw,size=512m',
    '--memory',
    limits.memory,
    '--memory-swap',
    limits.memory,
    '--cpus',
    String(limits.cpus),
    '--pids-limit',
    String(limits.pids),
    '--cap-drop',
    'ALL',
    '--security-opt',
    'no-new-privileges',
    ...(user ? ['--user', user] : []),
    '--env',
    'HOME=/tmp',
    '--volume',
    `${job.dir}:/work`,
    '--workdir',
    '/work',
    job.image,
    '/bin/sh',
    '-c',
    START,
    job.file,
  ];
}

/** The runner's own user as Docker takes it, where the platform has one. */
function ownUser(): string | null {
  return typeof process.getuid === 'function' && typeof process.getgid === 'function'
    ? `${process.getuid()}:${process.getgid()}`
    : null;
}

/** How long pulling an image may take, before a check's own time starts. */
const PULL_MS = 600_000;

/** A Docker command's exit and the end of what it said, within `ms`; a command past it is stopped and fails. */
function docked(docker: string, args: string[], ms: number): Promise<{ code: number | null; said: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(docker, args, { stdio: ['ignore', 'ignore', 'pipe'], timeout: ms });
    let said = '';
    child.stderr.on('data', (d: Buffer) => (said = (said + d.toString()).slice(-2000)));
    child.on('error', reject);
    child.on('close', (code) => resolve({ code, said: said.trim() }));
  });
}

/** The image on this machine, pulled where it is not, so a check's time bound counts the check and not the pull. */
async function pulled(docker: string, image: string): Promise<void> {
  if ((await docked(docker, ['image', 'inspect', '--format', '{{.Id}}', image], 60_000)).code === 0) return;
  const pull = await docked(docker, ['pull', '--quiet', image], PULL_MS);
  if (pull.code !== 0) throw new Error(`docker could not pull ${image}: ${pull.said || 'no exit'}`);
}

/** A sandbox over the Docker command line: the image pulled first, then the check run within its bounds. */
export function dockerSandbox(docker = 'docker'): Sandbox {
  return {
    run: async (job) => {
      await pulled(docker, job.image);
      return new Promise((resolve, reject) => {
        const child = spawn(docker, dockerArgs(job, ownUser()), { stdio: ['ignore', 'ignore', 'pipe'] });
        let said = '';
        let stopped = false;
        child.stderr.on('data', (d: Buffer) => (said = (said + d.toString()).slice(-2000)));
        const timer = setTimeout(() => {
          stopped = true;
          spawn(docker, ['kill', job.name], { stdio: 'ignore' }).on('error', () => {});
        }, job.limits.seconds * 1000);
        child.on('error', (e) => {
          clearTimeout(timer);
          reject(e);
        });
        child.on('close', (code) => {
          clearTimeout(timer);
          if (stopped) return resolve(TIMED_OUT);
          if (code === 125 || code === null) return reject(new Error(`docker: ${said.trim() || 'no exit'}`));
          resolve(code);
        });
      });
    },
  };
}
