/**
 * What `next` says where it hands nothing because pieces left on the problem ask for more than this client declares
 * (`beyond` in packages/client/src/quilt.ts): how many of them, what they ask for and what the client declares. An
 * address a tracker holds works over the web alone, so this is what it reads of a problem of code pieces, where it
 * once read only that nothing was there. Where no piece left asks for more, the words are as they were.
 */
import type { Server } from 'node:http';
import type { Capability, Hash } from '@bitquilt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, createKey, loadKey } from '../src/config.js';
import { type Pattern, Quilt } from '../src/quilt.js';
import { Resolver } from '../src/resolver.js';
import { hex, quiltOver, startTracker, tempHome } from './helpers.js';

const NOTHING = 'nothing for this key on that problem right now';
const code = (name: string) => ({
  verifier: 'check',
  requires: ['shell' as const],
  brief: `Make ${name} do what its comment says.`,
  workspace: { repo: 'https://example.org/r', base: 'abc' },
  check: { file: `checks/${name}/check` },
});
const statement = {
  verifier: 'agree',
  requires: ['web' as const],
  brief: 'Does the paper say so? Answer holds or fails.',
  schema: {
    type: 'object' as const,
    additionalProperties: false as const,
    required: ['verdict'],
    properties: { verdict: { enum: ['holds', 'fails'] } },
  },
  agree: ['verdict'],
};

let server: Server;
let base: string;
let coded: Hash, mixed: Hash, read: Hash;

/** A Quilt of its own home over the test's tracker that declares only what it is given. */
function declaring(n: number, can: Capability[]): Quilt {
  const home = tempHome(`quilt-beyond-${n}-`);
  createKey(home, { secretHex: hex(n) });
  const config = { ...DEFAULT_CONFIG, trackers: [base], can, model: 'anthropic/claude' };
  return new Quilt(config, loadKey(home), new Resolver(config, home));
}

beforeAll(async () => {
  ({ server, base } = await startTracker());
  const owner = quiltOver(base)(9);
  const publish = async (slug: string, pieces: Pattern['pieces']) =>
    (await owner.publish({ title: `Pieces to work, ${slug}`, done_when: 'Each is done.', slug, pieces })).hash;
  coded = await publish('coded', { fix: code('fix'), next: code('next') });
  mixed = await publish('mixed', { fix: code('fix'), statement });
  read = await publish('read', { statement });
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('next, where it hands nothing', () => {
  it('says that the pieces left ask for a shell, to a client that declares the web alone', async () => {
    await expect(declaring(1, ['web']).next(coded)).rejects.toThrow(
      `${NOTHING}: 2 of the 2 pieces left there ask for shell, and this client declares web`,
    );
  });

  it('counts the pieces left that ask for more, once the one it could work is claimed and handed back', async () => {
    const q = declaring(2, ['web']);
    const held = (await q.next(mixed)).pick.piece;
    expect(held.name).toBe('statement');
    // Asked again while it holds the piece, `next` hands it that piece (QX-28 section 5); declined, it is let go.
    expect((await q.next(mixed)).held).toEqual(expect.any(String));
    await q.decline(mixed, held.hash, 'no_time');
    await expect(q.next(mixed)).rejects.toThrow(
      `${NOTHING}: 1 of the 1 pieces left there ask for shell, and this client declares web`,
    );
  });

  it('says only that nothing is there where no piece left asks for more than the client declares', async () => {
    // A key is not handed a piece it declined, and this problem has no other.
    const q = declaring(3, ['web', 'files', 'shell']);
    const held = (await q.next(read)).pick.piece;
    expect(held.name).toBe('statement');
    await q.decline(read, held.hash, 'no_time');
    await expect(q.next(read)).rejects.toThrow(new RegExp(`^${NOTHING}$`));
  });
});
