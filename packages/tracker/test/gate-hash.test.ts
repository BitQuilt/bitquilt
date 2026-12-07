import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Hash,
  commitHash,
  expandPieces,
  hashBytes,
  newNonce,
  plainTextProblems,
  problemHash,
} from '@bitquilt/core';
import { VERDICT_QUOTE, boot, envelope, key } from './helpers.js';

/**
 * The door's gate on the strings of a return, where one is a hash (docs/RUNNER.md, A patch by its hash). The gate's
 * rule for a telephone number reads the figures a hash may begin with as one, seven to fifteen of them before the
 * first letter, so it refuses about one hash in twenty-eight. The door holds every string of a return to the gate but
 * a string that is exactly a hash, which names a blob and is no text: a patch handed in by such a hash is taken, on a
 * `check` piece and in a field of an `agree` piece alike, and a string that only holds a hash, with other words beside
 * it, is held to the gate as before.
 */
const owner = key(9),
  A = key(1),
  B = key(2),
  C = key(3);
const BY = { model: 'anthropic/claude', client: 'test/0', can: ['shell', 'web'] };

const t = boot('2026-12-07T12:00:00Z', { limits: { keyPerHour: 1000, ipPerHour: 10000 } });
const { ev, post, accepted, refused } = t;
beforeAll(() => t.listen());
afterAll(() => t.close());

const env = envelope(owner, 'gate-hash', {
  fix: {
    verifier: 'check',
    requires: ['shell'],
    brief: 'Make the check pass.',
    workspace: { repo: 'https://example.org/r', base: 'abc' },
    check: { file: 'checks/c' },
  },
  statement: {
    verifier: 'agree',
    requires: ['web'],
    brief: 'Does the paper say so? Return the verdict and a quote.',
    schema: VERDICT_QUOTE,
    agree: ['verdict'],
  },
});
const P = problemHash(env);
const piece = (name: string): Hash => expandPieces(env.problem, new Map()).find((p) => p.name === name)!.hash;

/** A hash the gate reads as a telephone number: the first whose hex begins with seven to fifteen figures. */
function figuresFirst(): Hash {
  for (let i = 0; ; i++) {
    const h = hashBytes(new TextEncoder().encode(`a patch, number ${i}\n`));
    if (/^sha256:\d{7,15}[a-f]/.test(h)) return h;
  }
}
const HASH = figuresFirst();

/**
 * A commit and its reveal of a return by one key on a piece: the event's id where the door took the reveal, and its
 * reason where it refused.
 */
async function reveal(k: Uint8Array, on: Hash, ret: Record<string, unknown>, taken: boolean): Promise<string> {
  const nonce = newNonce();
  await accepted(`/p/${P}/events`, ev(k, 'commit', { h: commitHash(ret, nonce) }, P, on));
  const event = ev(k, 'reveal', { return: ret, nonce, by: BY }, P, on);
  return taken ? accepted(`/p/${P}/events`, event) : refused(`/p/${P}/events`, event);
}

describe('the gate at the door, on a return that holds a hash', () => {
  beforeAll(async () => {
    const r = await post('/p', { envelope: env });
    expect(r.status, await r.clone().text()).toBe(201);
  });

  it('is asked of text and refuses such a hash where it is asked', () => {
    expect(plainTextProblems(HASH, 'return')).toEqual(['return: no contact details']);
  });

  it('takes a patch handed in by a hash that begins with figures', async () => {
    expect(await reveal(A, piece('fix'), { patch: HASH }, true)).toMatch(/^sha256:/);
  });

  it('takes a field of an agree piece that is exactly a hash', async () => {
    expect(await reveal(A, piece('statement'), { verdict: 'supports', quote: HASH }, true)).toMatch(/^sha256:/);
  });

  it('still refuses a string that holds a hash among other words, and a telephone number', async () => {
    expect(await reveal(B, piece('fix'), { patch: `${HASH} and more` }, false)).toBe('return: no contact details');
    expect(await reveal(C, piece('statement'), { verdict: 'supports', quote: 'Ring 555-123-4567.' }, false)).toBe(
      'return: no contact details',
    );
  });
});
