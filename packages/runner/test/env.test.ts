/**
 * What bitquilt-runner reads from the environment (docs/RUNNER.md, Running one): the key, the trackers and the
 * problems, each refused with the name that is short; the bounds as JSON over the defaults; and the defaults where a
 * name is unset.
 */
import { describe, expect, it } from 'vitest';
import { DEFAULT_IMAGE, runnerEnv } from '../src/env.js';
import { LIMITS } from '../src/sandbox.js';

const KEY = '11'.repeat(32);
const HASH = `sha256:${'ab'.repeat(32)}`;
const base = { QUILT_RUNNER_KEY: KEY, QUILT_RUNNER_TRACKERS: 'https://t.example/' };

describe('the runner from the environment', () => {
  it('refuses with the name that is short', () => {
    expect(() => runnerEnv({})).toThrow(/QUILT_RUNNER_KEY/);
    expect(() => runnerEnv({ QUILT_RUNNER_KEY: 'beef' })).toThrow(/QUILT_RUNNER_KEY/);
    expect(() => runnerEnv({ QUILT_RUNNER_KEY: KEY })).toThrow(/QUILT_RUNNER_TRACKERS/);
    expect(() => runnerEnv({ ...base, QUILT_RUNNER_PROBLEMS: 'not-a-hash' })).toThrow(/QUILT_RUNNER_PROBLEMS/);
    expect(() => runnerEnv({ ...base, QUILT_RUNNER_LIMITS: '{"seconds":0}' })).toThrow(/QUILT_RUNNER_LIMITS/);
    expect(() => runnerEnv({ ...base, QUILT_RUNNER_LIMITS: 'not json' })).toThrow(/QUILT_RUNNER_LIMITS/);
    expect(() => runnerEnv({ ...base, QUILT_RUNNER_EVERY: '-1' })).toThrow(/QUILT_RUNNER_EVERY/);
    expect(() => runnerEnv({ ...base, QUILT_RUNNER_MAX: '0' })).toThrow(/QUILT_RUNNER_MAX/);
  });

  it('runs checks in Docker unless told Vercel, and on Vercel asks for its token, team and project', () => {
    expect(runnerEnv(base).sandbox).toEqual({ kind: 'docker' });
    expect(() => runnerEnv({ ...base, QUILT_RUNNER_SANDBOX: 'kubernetes' })).toThrow(/QUILT_RUNNER_SANDBOX/);
    const vercel = { ...base, QUILT_RUNNER_SANDBOX: 'vercel' };
    expect(() => runnerEnv(vercel)).toThrow(/QUILT_RUNNER_VERCEL_TOKEN/);
    expect(() => runnerEnv({ ...vercel, QUILT_RUNNER_VERCEL_TOKEN: 't' })).toThrow(/QUILT_RUNNER_VERCEL_TEAM/);
    expect(() => runnerEnv({ ...vercel, QUILT_RUNNER_VERCEL_TOKEN: 't', QUILT_RUNNER_VERCEL_TEAM: 'team_1' })).toThrow(
      /QUILT_RUNNER_VERCEL_PROJECT/,
    );
    const e = runnerEnv({
      ...vercel,
      QUILT_RUNNER_VERCEL_TOKEN: 't',
      QUILT_RUNNER_VERCEL_TEAM: 'team_1',
      QUILT_RUNNER_VERCEL_PROJECT: 'prj_1',
    });
    expect(e.sandbox).toEqual({ kind: 'vercel', token: 't', teamId: 'team_1', projectId: 'prj_1' });
    expect(e.image).toBe('node24');
  });

  it('takes the defaults where a name is unset', () => {
    const e = runnerEnv({ ...base, QUILT_RUNNER_KEY: `0x${KEY}` });
    expect(e.secret).toHaveLength(32);
    expect(e.trackers).toEqual(['https://t.example/']);
    expect(e.problems).toBeNull();
    expect(e.image).toBe(DEFAULT_IMAGE);
    expect(e.limits).toEqual(LIMITS);
    expect([e.every, e.max]).toEqual([60, 10]);
    expect(e.work).toMatch(/bitquilt-runner$/);
  });

  it('reads the problems, the image, the bounds over the defaults, its folder and its pace', () => {
    const e = runnerEnv({
      ...base,
      QUILT_RUNNER_PROBLEMS: `${HASH}, ${HASH}`,
      QUILT_RUNNER_IMAGE: 'python:3.12-slim',
      QUILT_RUNNER_LIMITS: '{"seconds":120,"memory":"1g"}',
      QUILT_RUNNER_WORK: '/var/lib/runner',
      QUILT_RUNNER_EVERY: '0',
      QUILT_RUNNER_MAX: '3',
    });
    expect(e.problems).toEqual([HASH, HASH]);
    expect(e.image).toBe('python:3.12-slim');
    expect(e.limits).toEqual({ ...LIMITS, seconds: 120, memory: '1g' });
    expect([e.work, e.every, e.max]).toEqual(['/var/lib/runner', 0, 3]);
  });
});
