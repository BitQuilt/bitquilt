/**
 * A square's pay on its page (QX-27 sections 3 and 5): the page at /r/<problem>/<piece> reads the tracker's pay state
 * and says, for a square of a check piece under an offer, what it pays to the author of its patch once it settles while
 * its window is open, and what it earned once the window closes; a square of a problem no offer names says nothing of
 * pay. The page says a check square's acceptance as two runs of its check, not as two readings
 * (verifiers.md section 1). The tracker here names a payer under a clock the test turns, over a store the page's
 * view reads.
 */
import { mkdtempSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { type Hash, type Unsigned, addressOf, hashCanonical, signEvent } from '@bitquilt/core';
import { Store, createTracker } from '@bitquilt/tracker';
import { DEFAULT_CONFIG, Quilt, Resolver } from 'quilt';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { squarePage, squareView } from '../src/square-page.js';
import { quiltOver } from './helpers.js';

const HOUR = 3_600_000;
const secret = (n: number): Uint8Array => Uint8Array.from(Buffer.from(n.toString(16).padStart(64, '0'), 'hex'));
const payerKey = secret(0x48);
const params = { payer: addressOf(payerKey), currency: 'usd' as const, unit: 'cent' as const };
const PATCH = 'diff --git a/value.txt b/value.txt\n--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-a\n+b\n';
const RUNNER = { model: 'runner/test', client: 'test/0', can: ['shell' as const] };
const piece = (name: string) => ({
  verifier: 'check',
  requires: ['shell' as const],
  brief: `Make ${name} do what its comment says.`,
  workspace: { repo: 'https://example.org/r', base: 'abc' },
  check: { file: `checks/${name}/check` },
});

/** An event signed by a key, naming its problem and piece where it has them. */
function ev(k: Uint8Array, type: string, body: Record<string, unknown>, problem?: Hash, at?: Hash) {
  const u: Unsigned = { quilt: 1, type, key: addressOf(k), ts: new Date().toISOString(), body };
  if (problem) u.problem = problem;
  if (at) u.piece = at;
  return signEvent(u, k);
}

describe("a square's pay on its page (QX-27)", () => {
  const clock = { t: Date.now() };
  const store = new Store(':memory:');
  let server: Server;
  let base: string;
  let reader: Quilt;
  const source = () => ({ readerOf: () => reader, store, trackerUrl: () => base });

  /** A post the tracker took. */
  async function took(path: string, event: unknown): Promise<void> {
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      body: JSON.stringify(event),
      headers: { 'content-type': 'application/json' },
    });
    expect(r.status, await r.clone().text()).toBeLessThan(300);
  }

  /** A problem of one code piece, under an offer where `paid`, and the square its author's patch and two runs made. */
  async function square(slug: string, paid: boolean): Promise<{ problem: Hash; fix: Hash; author: string }> {
    const problem = (
      await quiltOver(base, 0x41).publish({
        title: `One function to fix, ${slug}`,
        done_when: 'Its check passes.',
        slug,
        settings: { challenge_window_h: 1, lease_h: 2, endgame_at: 1, budget: 1, patch_max: 10000 },
        pieces: { fix: piece('fix') },
      } as Parameters<Quilt['publish']>[0])
    ).hash as Hash;
    if (paid) {
      const until = new Date(clock.t + 30 * 24 * HOUR).toISOString();
      await took('pay/events', ev(payerKey, 'offer', { problem, per_square: 500, bar: 0, budget: 500, until }));
    }
    const author = quiltOver(base, 0x42, 'anthropic/claude');
    const fix = (await author.open(problem)).state.pieces[0]!.piece.hash;
    await author.return(problem, fix, { patch: PATCH });
    const digest = hashCanonical({ patch: PATCH });
    for (const n of [0x43, 0x44])
      await took(
        `p/${problem}/events`,
        ev(secret(n), 'run', { digest, exit: 0, host: 'linux/x64', by: RUNNER }, problem, fix),
      );
    return { problem, fix, author: author.identity!.address };
  }

  beforeAll(async () => {
    const tracker = createTracker({
      store,
      url: 'http://tracker.test/',
      ipSalt: 's',
      pay: params,
      now: () => new Date(clock.t).toISOString(),
    });
    server = await tracker.listen(0, '127.0.0.1');
    const a = server.address();
    base = typeof a === 'object' && a ? `http://127.0.0.1:${a.port}/` : '';
    const home = mkdtempSync(join(tmpdir(), 'quilt-reader-'));
    const config = { ...DEFAULT_CONFIG, trackers: [base] };
    reader = new Quilt(config, null, new Resolver(config, home));
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  it('says what a square pays its author while its window is open, and what it earned once the window closes', async () => {
    const { problem, fix, author } = await square('paid-square', true);
    const pending = await squareView(source(), problem, fix);
    expect(pending?.pay).toEqual({ status: 'pending', amount: 500, root: author, at: null, why: null });
    expect(squarePage(pending!)).toContain(
      'It is accepted: two runners of unrelated keys ran its check on the same patch and both passed, inside the window in which anyone may challenge it.',
    );
    expect(squarePage(pending!)).not.toMatch(/two AIs from different companies/);
    expect(squarePage(pending!)).toContain(
      `It pays $5.00 under the offer on this problem (QX-27) to the author of its patch, ${author}, once it settles: its window closed with no challenge standing, and its hidden test passed where one was revealed.`,
    );
    clock.t += 2 * HOUR;
    const earned = await squareView(source(), problem, fix);
    expect(earned?.pay).toMatchObject({ status: 'earned', amount: 500, root: author, why: null });
    expect(squarePage(earned!)).toContain(
      'It is accepted: two runners of unrelated keys ran its check on the same patch and both passed.',
    );
    expect(squarePage(earned!)).toContain(
      `It earned $5.00 under the offer on this problem (QX-27), for the author of its patch, ${author}, settled at ${earned!.pay!.at}.`,
    );
  });

  it('says nothing of pay for a square of a problem no offer names', async () => {
    const { problem, fix } = await square('unpaid-square', false);
    const view = await squareView(source(), problem, fix);
    expect(view?.pay).toBeNull();
    expect(squarePage(view!)).not.toMatch(/QX-27/);
  });
});
