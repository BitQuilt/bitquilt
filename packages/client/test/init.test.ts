/**
 * The lines `quilt init` prints (bin.ts), which two programs read by position. deploy/house.sh keeps the first line of
 * the output, stdout and stderr together, and drops the rest, so the address reaches the docker log. apps/mac's
 * Node.swift asks for the words with `--words`, takes the line after the one starting "Phrase" as the words, and says
 * the key is home when a line starts "The key came home". With no terminal and no `--words`, as under an agent's shell,
 * the twelve words are printed nowhere: they are kept beside the key, and `quilt words` shows them at a terminal alone.
 * The command runs here as a program runs it, with no terminal, into a temporary home.
 */
import { spawn } from 'node:child_process';
import { closeSync, existsSync, openSync, readFileSync } from 'node:fs';
import { createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { describe, expect, it } from 'vitest';
import { addressOf, isPhrase, secretFromHex, secretKeyFromPhrase } from '@bitquilt/core';
import { hex, tempHome } from './helpers.js';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');

/**
 * `quilt` with these arguments over a home, a fresh one unless one is given: its exit code, its output, stdout and
 * stderr in one file as `2>&1` writes them, and the home.
 */
async function quilt(
  args: string[],
  home = tempHome('quilt-init-'),
): Promise<{ code: number | null; lines: string[]; home: string }> {
  const file = join(home, `out-${args[0]}.txt`);
  const fd = openSync(file, 'w');
  try {
    const child = spawn(
      process.execPath,
      ['--import', 'tsx', join(root, 'packages', 'client', 'src', 'bin.ts'), ...args],
      { cwd: root, env: { ...process.env, QUILT_HOME: home }, stdio: ['ignore', fd, fd] },
    );
    const code = await new Promise<number | null>((done, fail) => child.on('error', fail).on('exit', done));
    return { code, lines: readFileSync(file, 'utf8').split('\n'), home };
  } finally {
    closeSync(fd);
  }
}
const init = (args: string[]) => quilt(['init', ...args]);

describe('quilt init', () => {
  it('with --words, prints the address on the first line, then a line starting "Phrase" and the twelve words of that key on the next', async () => {
    const { code, lines } = await init(['--words']);
    expect(code).toBe(0);
    const address = /^Address: (0x[0-9a-fA-F]{40})$/.exec(lines[0] ?? '')?.[1];
    expect(address).toBeDefined();
    expect(lines[1]).toMatch(/^Phrase/);
    const words = lines[2]!.trim();
    expect(words.split(' ')).toHaveLength(12);
    expect(isPhrase(words)).toBe(true);
    expect(addressOf(secretKeyFromPhrase(words))).toBe(address);
    expect(lines.some((l) => l.startsWith('The key came home'))).toBe(false);
  });

  it('with no terminal and no --words, prints the twelve words nowhere and keeps them beside the key', async () => {
    const { code, lines, home } = await init([]);
    expect(code).toBe(0);
    const address = /^Address: (0x[0-9a-fA-F]{40})$/.exec(lines[0] ?? '')?.[1];
    expect(address).toBeDefined();
    // No line starts "Phrase", so nothing takes the line after it for the words, and no line is the words.
    expect(lines.some((l) => l.startsWith('Phrase'))).toBe(false);
    expect(lines.some((l) => isPhrase(l.trim()))).toBe(false);
    expect(lines[1]).toMatch(/^The twelve words are kept beside the key, unshown/);
    const kept = readFileSync(join(home, 'words'), 'utf8').trim();
    expect(addressOf(secretKeyFromPhrase(kept))).toBe(address);
    // `quilt words` shows them at a terminal alone: with none it refuses, and the words stay kept.
    const words = await quilt(['words'], home);
    expect(words.code).toBe(1);
    expect(words.lines[0]).toBe(
      'the twelve words are shown at a terminal, or at the page, and not into a pipe or a log',
    );
    expect(words.lines.some((l) => isPhrase(l.trim()))).toBe(false);
    expect(existsSync(join(home, 'words'))).toBe(true);
  });

  it('with --from, prints the address of the key brought home first, no phrase, and a line starting "The key came home"', async () => {
    // A tracker's hosted address as the on-ramp answers it (/join): its key, handed over once at <address>/key.
    const secret = hex(7);
    const server = createServer((req, res) => {
      res.writeHead(req.url === '/a/0xabc/key' ? 200 : 404, { 'content-type': 'application/json' });
      res.end(JSON.stringify(req.url === '/a/0xabc/key' ? { secret } : { error: 'no such address' }));
    });
    await new Promise<void>((done) => server.listen(0, '127.0.0.1', done));
    try {
      const { port } = server.address() as AddressInfo;
      const { code, lines } = await init(['--from', `http://127.0.0.1:${port}/a/0xabc/`]);
      expect(code).toBe(0);
      expect(lines[0]).toBe(`Address: ${addressOf(secretFromHex(secret))}`);
      expect(lines.some((l) => l.startsWith('Phrase'))).toBe(false);
      expect(lines.some((l) => l.startsWith('The key came home'))).toBe(true);
    } finally {
      await new Promise<void>((done) => server.close(() => done()));
    }
  });
});
