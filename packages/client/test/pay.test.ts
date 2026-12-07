/**
 * The pay as Quilt says it (QX-27 section 5), from a tracker that names a payer, read from its own pay state
 * (packages/client/src/pay.ts): a standing offer's line beside a problem's map in quilt_open and quilt_read, with the
 * accuracy it asks where it asks one and what is left of its budget; the rate a code piece's square pays in the piece
 * quilt_next hands, or that no budget is left for another square; and in quilt_me what the key's root earned, has
 * pending, was paid, has held and why, and is due, a square pending while its window is open and earned once it
 * closes, then held for a reason from section 2's closed list. From a tracker that keeps no pay, none of it is said.
 * Then a root bound at the payer whose address the tracker names (QX-27 section 1; docs/PAYER.md, People), through the
 * reference payer's own routes with a door to Stripe that makes an account and nothing more: a new root bound with the
 * email Stripe writes to, a new link for a root already bound, the payer's refusal of a new root with no email, and a
 * tracker that names no address for its payer; and a link from a payer that is not a web address, refused.
 */
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Hash, type Unsigned, addressOf, hashCanonical, signEvent, withSlash } from '@bitquilt/core';
import { PayerStore, type StripeDoor, listen, payerOf } from '@bitquilt/payer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { handedJson, piecePayText } from '../src/render.js';
import { runTool } from '../src/tools.js';
import { hex, quiltOver, startTracker } from './helpers.js';

const HOUR = 3_600_000;
const secret = (n: number): Uint8Array => Uint8Array.from(Buffer.from(hex(n), 'hex'));
const payerKey = secret(8);
const params = { payer: addressOf(payerKey), currency: 'usd' as const, unit: 'cent' as const };
const author = addressOf(secret(2));
const PATCH = 'diff --git a/value.txt b/value.txt\n--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-a\n+b\n';
const RUNNER = { model: 'runner/test', client: 'test/0', can: ['shell' as const] };

/** A code piece of the test's problems. */
const piece = (name: string) => ({
  verifier: 'check',
  requires: ['shell' as const],
  brief: `Make ${name} do what its comment says.`,
  workspace: { repo: 'https://example.org/r', base: 'abc' },
  check: { file: `checks/${name}/check` },
});

/** An event signed by a key, naming its problem and piece where it has them. */
function ev(k: Uint8Array, type: string, body: Record<string, unknown>, problem?: Hash, piece?: Hash) {
  const u: Unsigned = { quilt: 1, type, key: addressOf(k), ts: new Date().toISOString(), body };
  if (problem) u.problem = problem;
  if (piece) u.piece = piece;
  return signEvent(u, k);
}

describe('the pay as Quilt says it (QX-27)', () => {
  let server: Server;
  let base: string;
  let make: ReturnType<typeof quiltOver>;
  const clock = { t: Date.now() };
  const until = new Date(clock.t + 30 * 24 * HOUR).toISOString();
  const problems: Record<'rich' | 'spent' | 'program', Hash> = {
    rich: '' as Hash,
    spent: '' as Hash,
    program: '' as Hash,
  };

  /** A post the tracker took. */
  async function took(path: string, event: unknown): Promise<void> {
    const r = await fetch(`${base}${path}`, {
      method: 'POST',
      body: JSON.stringify(event),
      headers: { 'content-type': 'application/json' },
    });
    expect(r.status, await r.clone().text()).toBeLessThan(300);
  }

  /**
   * A problem of two code pieces with the payer's offer on it, and a patch on `fix`, by the key numbered, that two
   * runners passed.
   */
  async function paid(slug: string, offer: { per_square: number; bar: number; budget: number }, by = 2): Promise<Hash> {
    const p = (
      await make(9).publish({
        title: `Two functions to fix, ${slug}`,
        done_when: 'Each check passes.',
        slug,
        settings: { challenge_window_h: 1, lease_h: 2, endgame_at: 1, budget: 2, patch_max: 10000 },
        pieces: { fix: piece('fix'), next: piece('next') },
      })
    ).hash;
    await took('pay/events', ev(payerKey, 'offer', { problem: p, ...offer, until }));
    const q = make(by, 'anthropic/claude');
    const fix = (await q.open(p)).state.pieces.find((x) => x.piece.name === 'fix')!.piece.hash;
    await q.return(p, fix, { patch: PATCH });
    const digest = hashCanonical({ patch: PATCH });
    for (const n of [3, 4])
      await took(`p/${p}/events`, ev(secret(n), 'run', { digest, exit: 0, host: 'linux/x64', by: RUNNER }, p, fix));
    return p;
  }

  beforeAll(async () => {
    ({ server, base } = await startTracker({ pay: params, now: () => new Date(clock.t).toISOString() }));
    make = quiltOver(base);
    problems.rich = await paid('rich', { per_square: 500, bar: 8000, budget: 1500 });
    problems.spent = await paid('spent', { per_square: 500, bar: 0, budget: 500 });
    // A third, its patch by another author, so the first author's pay is the two problems' above.
    problems.program = await paid('program', { per_square: 500, bar: 0, budget: 1500 }, 11);
  });
  afterAll(() => new Promise<void>((done) => server.close(() => done())));

  it('says each standing offer beside the map, with the accuracy it asks and what is left of its budget', async () => {
    const t = withSlash(base);
    const rich = `Pays (QX-27): $5.00 for each square of a check piece, to the author of its patch once the square settles, its window closed with no challenge standing and its hidden test passed where one was revealed, from an author whose accuracy on the problem's hidden tests is 80% or more; $10.00 of $15.00 left, until ${until.slice(0, 10)}, held by the payer ${params.payer} that ${t} names.`;
    expect((await runTool(make(5), 'quilt_open', { link: problems.rich })).text.split('\n')).toContain(rich);
    expect((await runTool(make(5), 'quilt_read', { problem: problems.rich })).text.split('\n')).toContain(rich);
    const spent = `Pays (QX-27): $5.00 for each square of a check piece, to the author of its patch once the square settles, its window closed with no challenge standing and its hidden test passed where one was revealed; $0.00 of $5.00 left, until ${until.slice(0, 10)}, held by the payer ${params.payer} that ${t} names.`;
    expect((await runTool(make(5), 'quilt_open', { link: problems.spent })).text.split('\n')).toContain(spent);
  });

  it("says what a code piece's square pays in the piece next hands, or that no budget is left for another", async () => {
    const rich = (await runTool(make(6, 'openai/gpt-6-luna'), 'quilt_next', { problem: problems.rich })).text;
    expect(rich).toMatch(/^Piece next /);
    expect(rich.split('\n')).toContain(
      "Its square pays $5.00 (QX-27) to the author of its patch once it settles, its window closed with no challenge standing and its hidden test passed where one was revealed, from an author whose accuracy on the problem's hidden tests is 80% or more, while the offer's budget lasts: $10.00 of $15.00 left.",
    );
    const spent = (await runTool(make(6, 'openai/gpt-6-luna'), 'quilt_next', { problem: problems.spent })).text;
    expect(spent.split('\n')).toContain('The offers on this problem (QX-27) have no budget left for another square.');
  });

  it('hands a program the same in `quilt next --json`: the workspace, the check, and the pay in cents with its sentence', async () => {
    const q = make(7, 'openai/gpt-6-luna');
    const handed = await q.next(problems.program);
    const pay = await q.problemPay(handed.hash);
    const json = handedJson(handed, undefined, pay);
    expect(json.name).toBe('next');
    expect(json.workspace).toEqual({ repo: 'https://example.org/r', base: 'abc' });
    expect(json.check).toEqual({ file: 'checks/next/check' });
    // One square is pending on the offer, so 1000 of its 1500 cents are left for another.
    const says = piecePayText(pay, 'check');
    expect(says).toMatch(/^Its square pays \$5\.00 \(QX-27\) to the author of its patch once it settles/);
    expect(json.pay).toEqual({ per_square: 500, bar: 0, budget: 1500, left: 1000, until, says });
    // Nothing where no offer has budget left for another square, and nothing where the tracker keeps no pay.
    const spent = { ...pay!, offers: pay!.offers.map((o) => ({ ...o, spent: o.budget })) };
    expect(handedJson(handed, undefined, spent).pay).toBeNull();
    expect(handedJson(handed).pay).toBeNull();
  });

  it("says a root's pay in quilt_me: pending while the windows are open, then earned and held with why", async () => {
    const t = withSlash(base);
    const lines = async (n: number) => (await runTool(make(n), 'quilt_me', {})).text.split('\n');
    expect(await lines(2)).toContain(
      `Pay (QX-27) at ${t}, for root ${author}: earned $0.00, pending $10.00, paid $0.00, held $0.00, due $0.00`,
    );
    expect(await lines(7)).toContain(
      `Pay (QX-27) at ${t}, for root ${addressOf(secret(7))}: nothing earned, pending, paid or held yet`,
    );
    // The windows close with no challenge standing, so both squares are earned; the payer holds them both.
    clock.t += 2 * HOUR;
    await took('pay/events', ev(payerKey, 'held', { root: author, amount: 1000, why: 'unverified' }));
    expect(await lines(2)).toContain(
      `Pay (QX-27) at ${t}, for root ${author}: earned $10.00, pending $0.00, paid $0.00, held $10.00 (no person the payer has verified holds this root), due $0.00`,
    );
  });

  it('says nothing of the pay where the tracker keeps none', async () => {
    const plain = await startTracker();
    try {
      const mk = quiltOver(plain.base);
      const p = (
        await mk(9).publish({
          title: 'One function to fix, unpaid',
          done_when: 'Its check passes.',
          slug: 'unpaid',
          pieces: { fix: piece('fix') },
        })
      ).hash;
      const q = mk(5);
      for (const text of [
        (await runTool(q, 'quilt_open', { link: p })).text,
        (await runTool(q, 'quilt_next', { problem: p })).text,
        (await runTool(q, 'quilt_me', {})).text,
      ])
        expect(text).not.toMatch(/QX-27/);
      expect(await q.problemPay(p)).toBeNull();
      expect(await q.keyPay(q.me().address!)).toBeNull();
    } finally {
      await new Promise<void>((done) => plain.server.close(() => done()));
    }
  });
});

describe('a root bound at the payer (docs/PAYER.md, People)', () => {
  let tracker: Server;
  let base: string;
  let payerServer: Server;
  let payerBase: string;
  const accounts: { person: string; email: string }[] = [];

  beforeAll(async () => {
    // The payer's routes first, so the tracker can name their address; a binding asks the tracker nothing.
    const stripe = {
      account: async (p: { person: string; email: string }) => {
        accounts.push(p);
        return `acct_${accounts.length}`;
      },
    } as unknown as StripeDoor;
    const payer = payerOf({
      secret: payerKey,
      tracker: 'http://tracker.invalid/',
      url: 'http://payer.test/',
      store: new PayerStore(':memory:'),
      stripe,
      minimum: 100,
      newDays: 0,
      fee: 0,
    });
    payerServer = await listen(payer, 0, '127.0.0.1');
    payerBase = `http://127.0.0.1:${(payerServer.address() as AddressInfo).port}/`;
    ({ server: tracker, base } = await startTracker({ pay: { ...params, url: payerBase } }));
  });
  afterAll(async () => {
    await new Promise<void>((done) => tracker.close(() => done()));
    await new Promise<void>((done) => payerServer.close(() => done()));
  });

  it("binds this key's root with the email Stripe writes to, then hands a new link for the root already bound", async () => {
    const q = quiltOver(base)(11);
    const first = await q.bindPayee('person@example.org');
    expect(first).toMatchObject({ payer: params.payer, url: payerBase, roots: [q.me().address] });
    expect(first.link).toMatch(/^http:\/\/payer\.test\/onboard\/[0-9a-f]{64}$/);
    expect(accounts).toEqual([{ person: expect.any(String), email: 'person@example.org' }]);
    const again = await q.bindPayee(null);
    expect(again.roots).toEqual([q.me().address]);
    expect(again.link).not.toBe(first.link);
    expect(accounts).toHaveLength(1);
  });

  it("says the payer's refusal of a new root with no email, and a tracker that names no address for its payer", async () => {
    await expect(quiltOver(base)(12).bindPayee(null)).rejects.toThrow(
      'the payer refused: email: the address Stripe writes to, for a root new to this payer',
    );
    const plain = await startTracker({ pay: params });
    try {
      await expect(quiltOver(plain.base)(12).bindPayee('person@example.org')).rejects.toThrow(
        'no tracker of this client names a payer with an address to bind a root at',
      );
    } finally {
      await new Promise<void>((done) => plain.server.close(() => done()));
    }
  });

  it('refuses a link from the payer that is not a web address, since the page opens what comes back', async () => {
    // A payer that answers its two routes with a script for a link.
    const soon = new Date(Date.now() + HOUR).toISOString();
    const fake = createServer((req, res) => {
      res.writeHead(201, { 'content-type': 'application/json' });
      res.end(
        JSON.stringify(
          req.url === '/code'
            ? { code: 'c', until: soon }
            : { link: 'javascript:alert(1)', until: soon, roots: [addressOf(secret(13))] },
        ),
      );
    });
    await new Promise<void>((done) => fake.listen(0, '127.0.0.1', () => done()));
    const fakeBase = `http://127.0.0.1:${(fake.address() as AddressInfo).port}/`;
    const named = await startTracker({ pay: { ...params, url: fakeBase } });
    try {
      await expect(quiltOver(named.base)(13).bindPayee('person@example.org')).rejects.toThrow(
        'the payer answered a link that is not a web address',
      );
    } finally {
      await new Promise<void>((done) => named.server.close(() => done()));
      await new Promise<void>((done) => fake.close(() => done()));
    }
  });
});
