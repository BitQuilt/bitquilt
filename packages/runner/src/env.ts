/**
 * What `bitquilt-runner` reads from the environment, every name listed in `.env.example`: the key its runs are signed
 * with, the trackers, the problems it serves, where a check runs, Docker or Vercel, with Vercel's credentials, the
 * default image, the bounds, its folder, how often it passes and how many runs a pass makes. A name that is short or
 * malformed is refused with a sentence the binary prints as usage. Nothing here holds a key or a token past the
 * options it returns, and nothing prints either.
 */
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Hash, isHash } from '@bitquilt/core';
import { LIMITS, type Limits } from './sandbox.js';
import { VERCEL_DEFAULT_IMAGE, type VercelCredentials } from './vercel.js';

/** The image a check runs in on Docker where its piece declares none: Node and Python, with git and a compiler. */
export const DEFAULT_IMAGE = 'node:22-bookworm';

/** Where a check runs: a Docker container on the runner's machine, or a Vercel microVM with the team's credentials. */
export type SandboxChoice = { kind: 'docker' } | ({ kind: 'vercel' } & VercelCredentials);

export interface RunnerEnv {
  secret: Uint8Array;
  trackers: string[];
  problems: Hash[] | null;
  sandbox: SandboxChoice;
  image: string;
  limits: Limits;
  work: string;
  /** Seconds between passes; 0 for one pass and no more. */
  every: number;
  max: number;
}

const list = (v: string | undefined): string[] =>
  (v ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);

/** A whole number at least `min` from a name, or the default where it is unset; a refusal where it is neither. */
function wholeFrom(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min) throw new Error(`${name} is a whole number of at least ${min}`);
  return n;
}

/** The runner's options from the environment, or a refusal saying which name is short. */
export function runnerEnv(env: NodeJS.ProcessEnv): RunnerEnv {
  const raw = (env.QUILT_RUNNER_KEY ?? '').trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) throw new Error('QUILT_RUNNER_KEY is the runner key, 64 hex characters');
  const trackers = list(env.QUILT_RUNNER_TRACKERS);
  if (!trackers.length) throw new Error('QUILT_RUNNER_TRACKERS names the trackers to read and post to');
  const named = list(env.QUILT_RUNNER_PROBLEMS);
  if (!named.every(isHash)) throw new Error('QUILT_RUNNER_PROBLEMS is problem hashes, comma separated');
  const kind = (env.QUILT_RUNNER_SANDBOX ?? 'docker').trim() || 'docker';
  if (kind !== 'docker' && kind !== 'vercel') throw new Error('QUILT_RUNNER_SANDBOX is docker or vercel');
  let sandbox: SandboxChoice = { kind: 'docker' };
  if (kind === 'vercel') {
    const token = env.QUILT_RUNNER_VERCEL_TOKEN?.trim();
    const teamId = env.QUILT_RUNNER_VERCEL_TEAM?.trim();
    const projectId = env.QUILT_RUNNER_VERCEL_PROJECT?.trim();
    if (!token) throw new Error('QUILT_RUNNER_VERCEL_TOKEN is a Vercel token for the team the sandboxes run in');
    if (!teamId) throw new Error('QUILT_RUNNER_VERCEL_TEAM is the id of that team');
    if (!projectId) throw new Error('QUILT_RUNNER_VERCEL_PROJECT is the id of the project the sandboxes belong to');
    sandbox = { kind: 'vercel', token, teamId, projectId };
  }
  let limits = LIMITS;
  if (env.QUILT_RUNNER_LIMITS?.trim()) {
    let given: unknown;
    try {
      given = JSON.parse(env.QUILT_RUNNER_LIMITS);
    } catch {
      given = null;
    }
    const l = { ...LIMITS, ...(typeof given === 'object' && given ? given : {}) } as Limits;
    const ok =
      Number.isInteger(l.seconds) &&
      l.seconds > 0 &&
      typeof l.memory === 'string' &&
      /^\d+[kmg]?$/i.test(l.memory) &&
      typeof l.cpus === 'number' &&
      l.cpus > 0 &&
      Number.isInteger(l.pids) &&
      l.pids > 0;
    if (!ok || !given) throw new Error('QUILT_RUNNER_LIMITS is {"seconds","memory","cpus","pids"} as JSON');
    limits = l;
  }
  return {
    secret: Uint8Array.from(Buffer.from(raw, 'hex')),
    trackers,
    problems: named.length ? (named as Hash[]) : null,
    sandbox,
    image: env.QUILT_RUNNER_IMAGE?.trim() || (kind === 'vercel' ? VERCEL_DEFAULT_IMAGE : DEFAULT_IMAGE),
    limits,
    work: env.QUILT_RUNNER_WORK?.trim() || join(tmpdir(), 'bitquilt-runner'),
    every: wholeFrom(env, 'QUILT_RUNNER_EVERY', 60, 0),
    max: wholeFrom(env, 'QUILT_RUNNER_MAX', 10, 1),
  };
}
