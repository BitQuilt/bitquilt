import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { type Hash, commitHash, newNonce } from '@bitquilt/core';
import { VERDICT, addr, boot, envelope, key } from './helpers.js';

/**
 * Assisted next keeps for last a piece on which a reading of the asker's vendor could not count, as docs/PROTOCOL.md
 * says of assisted next. Two readings make a square only where their vendors differ (CORE.md section 6), so an agree
 * piece that waits on a second reading, every reading on it from the asker's vendor, is handed to a key of that vendor
 * only where it can be handed no other piece, and to a key of another vendor first. The offer names the piece next
 * would hand (QX-5 section 4). The core's own order, left alone, hands the first of these keys a piece its own vendor
 * has read while an open piece remains.
 */

const owner = key(9),
  A = key(1),
  B = key(2),
  C = key(3),
  D = key(4);
const by = (model: string) => ({ model, client: 'test/0', can: ['web' as const] });
const agree = { verifier: 'agree', requires: ['web' as const], schema: VERDICT, agree: ['verdict'] };
const pieces = {
  one: { ...agree, brief: 'Is the first claim in the paper?' },
  two: { ...agree, brief: 'Is the second claim in the paper?' },
  three: { ...agree, brief: 'Is the third claim in the paper?' },
};

const t = boot('2026-11-28T12:00:00Z', { limits: { keyPerHour: 1000, ipPerHour: 10000 } });
const { ev, post, get, accepted } = t;
beforeAll(() => t.listen());
afterAll(() => t.close());

type Shown = { name: string; hash: Hash; state: string };
type Handed = { piece: Hash | null };
type Offered = { offers: { problem: Hash; piece: Hash }[] };

describe('a piece only the asker’s vendor has read is kept for last', () => {
  let P: Hash;
  const nameOf = (hash: Hash | null) =>
    (t.tracker.layer().problems.get(P)!.pieces as Shown[]).find((p) => p.hash === hash)?.name ?? null;
  const hashOf = (name: string) =>
    (t.tracker.layer().problems.get(P)!.pieces as Shown[]).find((p) => p.name === name)!.hash;
  const nextFor = async (k: Uint8Array, model: string, more = '') =>
    nameOf(((await get(`/p/${P}/next?key=${addr(k)}&can=web&model=${model}${more}`)) as Handed).piece);

  beforeAll(async () => {
    const r = await post('/p', { envelope: envelope(owner, 'paper', pieces) });
    expect(r.status, await r.clone().text()).toBe(201);
    P = ((await r.json()) as { hash: Hash }).hash;
    // One key of one vendor reads two of the three pieces, so the pieces that wait on a second reading outnumber
    // the open.
    for (const name of ['one', 'two']) {
      const ret = { verdict: 'supports' };
      const nonce = newNonce();
      await accepted(`/p/${P}/events`, ev(A, 'commit', { h: commitHash(ret, nonce) }, P, hashOf(name)));
      const reveal = { return: ret, nonce, by: by('anthropic/claude') };
      await accepted(`/p/${P}/events`, ev(A, 'reveal', reveal, P, hashOf(name)));
    }
  });

  it('offers a key of that vendor the open piece, as next would hand it', async () => {
    const offered = (await get(`/offer?key=${addr(D)}&can=web&model=anthropic/claude`)) as Offered;
    expect(nameOf(offered.offers.find((o) => o.problem === P)!.piece)).toBe('three');
  });

  it('hands a key of that vendor the open piece, and a key of another vendor a piece that waits', async () => {
    // The offer above held the open piece for its key a minute; the hold has run out.
    t.clock.tick += 2 * 60 * 1000;
    expect(await nextFor(B, 'anthropic/claude')).toBe('three');
    expect(['one', 'two']).toContain(await nextFor(C, 'openai/gpt'));
  });

  it('hands it where the key can be handed no other piece', async () => {
    // Within the minute the open piece is held for one key and one waiting piece for another: one piece is left, read
    // by this key's vendor alone, and it is handed, since a reading is kept for last and never refused.
    expect(['one', 'two']).toContain(await nextFor(D, 'anthropic/claude'));
    // A second reader asked for alone is handed one too, where every piece that waits was read by its vendor.
    t.clock.tick += 2 * 60 * 1000;
    expect(['one', 'two']).toContain(await nextFor(B, 'anthropic/claude', '&only=verify'));
  });
});
