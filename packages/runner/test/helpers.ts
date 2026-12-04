/**
 * What the runner's tests share: fixed keys, a tracker of their own with a store in memory on a free port, a problem
 * with `check` pieces signed by its owner, a git repository made in a folder of the test's own with a check in it, and
 * a sandbox that runs a check with `sh` on this machine, for the tests that do not ask Docker. vitest runs `*.test.ts`
 * alone, so this file is no test of its own.
 */
import { execFileSync, spawn } from 'node:child_process';
import { chmodSync, mkdirSync, mkdtempSync, writeFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import {
  type Envelope,
  type Hash,
  type Unsigned,
  addressOf,
  commitHash,
  hashBytes,
  newNonce,
  problemHash,
  signEvent,
  signObject,
} from '@bitquilt/core';
import { Store, createTracker } from '@bitquilt/tracker';
import type { Sandbox } from '../src/sandbox.js';

/** A fixed secret key: thirty-one zero bytes and `n`. */
export const key = (n: number): Uint8Array => {
  const k = new Uint8Array(32);
  k[31] = n;
  return k;
};
export const addr = addressOf;

/** A folder of the test's own under the system's temporary folder. */
export const scratch = (name: string): string => mkdtempSync(join(tmpdir(), `quilt-runner-${name}-`));

/** A tracker with a store in memory on a free port, on the machine's clock; `base` ends with a slash. */
export async function startTracker(): Promise<{ server: Server; base: string; store: Store; close(): Promise<void> }> {
  const store = new Store(':memory:');
  const t = createTracker({ store, now: () => new Date().toISOString(), ipSalt: 's', url: 'http://t.test/' });
  const server = await t.listen(0);
  const a = server.address();
  return {
    server,
    store,
    base: typeof a === 'object' && a ? `http://127.0.0.1:${a.port}/` : '',
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

/** A file of a repository: its text, and whether it is a program. */
export type RepoFile = string | { text: string; exec: true };

/** A git repository in a folder of its own with these files in one commit; its folder is its address. */
export function repoWith(files: Record<string, RepoFile>): { repo: string; base: string } {
  const dir = scratch('repo');
  const git = (...args: string[]) =>
    execFileSync('git', ['-c', 'user.email=t@t.test', '-c', 'user.name=t', ...args], { cwd: dir })
      .toString()
      .trim();
  git('init', '--quiet');
  for (const [path, f] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), typeof f === 'string' ? f : f.text);
    if (typeof f !== 'string') chmodSync(join(dir, path), 0o755);
  }
  git('add', '--all');
  git('commit', '--quiet', '--message', 'base');
  return { repo: dir, base: git('rev-parse', 'HEAD') };
}

/**
 * The repository every runner test works in: a value and a view that are wrong at base, and checks that ask for them
 * fixed.
 */
export const FILES: Record<string, RepoFile> = {
  'src/value.txt': 'broken\n',
  'src/view.jsx': '<p>broken</p>\n',
  'checks/one.sh': { text: '#!/bin/sh\ngrep -qx fixed src/value.txt\n', exec: true },
  'checks/two.sh': { text: '#!/bin/sh\ngrep -qx fixed src/value.txt\n', exec: true },
  'checks/three.sh': { text: "#!/bin/sh\ngrep -qx '<p>fixed</p>' src/view.jsx\n", exec: true },
};

/** The patch that fixes the view: markup, which the gate refuses in a return and a blob carries. */
export const MARKUP = [
  'diff --git a/src/view.jsx b/src/view.jsx',
  '--- a/src/view.jsx',
  '+++ b/src/view.jsx',
  '@@ -1 +1 @@',
  '-<p>broken</p>',
  '+<p>fixed</p>',
  '',
].join('\n');

/** Puts bytes at the tracker as a blob under their hash, as Quilt puts a read, and returns the hash. */
export async function putBlob(base: string, text: string): Promise<Hash> {
  const bytes = new TextEncoder().encode(text);
  const hash = hashBytes(bytes);
  const r = await fetch(`${base}b/${hash}`, { method: 'PUT', body: bytes });
  if (r.status !== 202) throw new Error(`blob: ${r.status} ${await r.text()}`);
  return hash;
}

/** The patch that fixes the value. */
export const FIX = [
  'diff --git a/src/value.txt b/src/value.txt',
  '--- a/src/value.txt',
  '+++ b/src/value.txt',
  '@@ -1 +1 @@',
  '-broken',
  '+fixed',
  '',
].join('\n');

/** A patch that leaves the value and rewrites the check to pass whatever it reads. */
export const CHEAT = [
  'diff --git a/checks/one.sh b/checks/one.sh',
  '--- a/checks/one.sh',
  '+++ b/checks/one.sh',
  '@@ -1,2 +1,2 @@',
  ' #!/bin/sh',
  '-grep -qx fixed src/value.txt',
  '+exit 0',
  '',
].join('\n');

/** A problem whose pieces each ask a check of the repository, signed by `owner`. */
export function checkProblem(
  owner: Uint8Array,
  workspace: { repo: string; base: string },
  checks: Record<string, string>,
): Envelope {
  const pieces: Envelope['problem']['pieces'] = {};
  for (const [name, file] of Object.entries(checks))
    pieces[name] = {
      verifier: 'check',
      brief: `Make the check of ${name} pass.`,
      requires: ['shell'],
      workspace,
      check: { file },
    };
  const problem: Envelope['problem'] = {
    title: 'A value to fix',
    done_when: 'Every check passes.',
    owner: addr(owner),
    slug: 'value-to-fix',
    prev: null,
    from: null,
    settings: { challenge_window_h: 48, lease_h: 2, endgame_at: 1, budget: 10, patch_max: 10000 },
    pieces,
    data: {},
  };
  const unsigned = { quilt: 1 as const, problem, hints: { trackers: [], mirrors: [] } };
  return { ...unsigned, sig: signObject(unsigned, owner) };
}

/** Publishes an envelope at the tracker and returns its hash. */
export async function publish(base: string, e: Envelope): Promise<Hash> {
  const r = await fetch(`${base}p`, {
    method: 'POST',
    body: JSON.stringify({ envelope: e, blobs: {} }),
    headers: { 'content-type': 'application/json' },
  });
  if (r.status !== 201) throw new Error(`publish: ${r.status} ${await r.text()}`);
  return problemHash(e);
}

/** Posts a signed event to a problem's log and fails where the tracker does not take it. */
export async function postEvent(base: string, problem: Hash, u: Unsigned, k: Uint8Array): Promise<void> {
  const r = await fetch(`${base}p/${problem}/events`, {
    method: 'POST',
    body: JSON.stringify(signEvent(u, k)),
    headers: { 'content-type': 'application/json' },
  });
  if (r.status !== 202) throw new Error(`${u.type}: ${r.status} ${await r.text()}`);
}

/** A worker's patch handed in: the commit, then the reveal, as Quilt posts them. */
export async function handIn(base: string, problem: Hash, piece: Hash, k: Uint8Array, patch: unknown): Promise<void> {
  const ret = { patch };
  const nonce = newNonce();
  const ts = () => new Date().toISOString();
  const by = { model: 'anthropic/claude', client: 'test/0', can: ['shell' as const] };
  await postEvent(
    base,
    problem,
    { quilt: 1, type: 'commit', problem, piece, key: addr(k), ts: ts(), body: { h: commitHash(ret, nonce) } },
    k,
  );
  await postEvent(
    base,
    problem,
    { quilt: 1, type: 'reveal', problem, piece, key: addr(k), ts: ts(), body: { return: ret, nonce, by } },
    k,
  );
}

/** Each piece's state as the tracker answers it, by name. */
export async function statesAt(base: string, problem: Hash): Promise<Record<string, string>> {
  const s = (await (await fetch(`${base}p/${problem}/state`)).json()) as { pieces: { name: string; state: string }[] };
  return Object.fromEntries(s.pieces.map((p) => [p.name, p.state]));
}

/** Runs a check on this machine with `sh`, as the container does, for a test with no Docker. */
export const localSandbox: Sandbox = {
  run: (job) =>
    new Promise((resolve, reject) => {
      const child = spawn('/bin/sh', ['-c', 'if [ -x "$0" ]; then exec "./$0"; else exec /bin/sh "$0"; fi', job.file], {
        cwd: job.dir,
        stdio: 'ignore',
      });
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? 1));
    }),
};
