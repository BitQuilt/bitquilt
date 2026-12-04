#!/usr/bin/env tsx
/**
 * bitquilt-runner: the runner from the environment (`runnerEnv`, every name in `.env.example`), one pass every
 * `QUILT_RUNNER_EVERY` seconds, or one pass and no more where it is 0. Each pass is printed as one line of JSON: the
 * runner's address, the runs it made with the tracker that took each, and what it left and why. Exits 2 when the
 * environment is short. A stop between passes ends it; a stop during a pass ends it once the pass is done. Nothing it
 * prints carries the key.
 */
import { platform, arch } from 'node:os';
import { runnerEnv } from './env.js';
import { runPass } from './runner.js';
import { dockerSandbox } from './sandbox.js';

let env: ReturnType<typeof runnerEnv>;
try {
  env = runnerEnv(process.env);
} catch (e) {
  console.error(`usage: ${(e as Error).message}`);
  process.exit(2);
}

let stopping = false;
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => (stopping = true));

const options = { ...env, sandbox: dockerSandbox(), host: `${platform()}/${arch()}` };

for (;;) {
  try {
    console.log(JSON.stringify(await runPass(options)));
  } catch (e) {
    console.error(`the pass failed: ${(e as Error).message}`);
  }
  if (env.every === 0 || stopping) break;
  for (let waited = 0; waited < env.every && !stopping; waited++) await new Promise((r) => setTimeout(r, 1000));
  if (stopping) break;
}
