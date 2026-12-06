import { existsSync, mkdtempSync, readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Envelope,
  type Hash,
  type Receipt,
  type Unsigned,
  commitHash,
  eventId,
  hashCanonical,
  newNonce,
  nextLine,
  problemHash,
  signEvent,
  signObject,
  verifyChain,
} from '@bitquilt/core';
import { type Store, PAY_LOG } from '@bitquilt/tracker';
import { mirror } from '../src/mirror.js';
import { addr, calendarBytes, key, startTracker } from './helpers.js';

/**
 * The pay at the mirror (QX-27 section 5; AGENTS.md, rule 15): the pay log is pulled whole, verified from the pay log's
 * hash and anchored beside the problems'; the pay state the tracker says it computed, what each square earned and what
 * each root earned, was paid and has held, is kept only where the mirror reproduces it over what the state says it was
 * folded over, the tracker's own chains as it serves them, cut at the heads the state names. A state that does not
 * reproduce is refused and none of it kept; so is one that names a head its served chains do not have, with the chain
 * named, and one folded outside the five seconds before its time. The payer's lines are held to what was earned: a
 * `paid` line the fold does not keep, which a door let past its own rule, is refused by name. A tracker that carries
 * the coin beside the pay names the coin log's head too, since its layer reads that log, and reproduces. A state that
 * does not say what it was folded over is left for the next run, and a tracker that keeps no pay has none taken.
 */
const owner = key(9),
  A = key(1),
  B = key(2),
  payer = key(8),
  runnerOne = key(30),
  runnerTwo = key(31);

const PATCH = 'diff --git a/value.txt b/value.txt\n--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-a\n+b\n';
const RUNNER = { model: 'runner/test', client: 'test/0', can: ['shell' as const] };
const params = { payer: addr(payer), currency: 'usd' as const, unit: 'cent' as const };

function envelope(slug: string): Envelope {
  const piece = (name: string) => ({
    verifier: 'check',
    requires: ['shell' as const],
    brief: `Make ${name} do what its comment says.`,
    workspace: { repo: 'https://example.org/r', base: 'abc' },
    check: { file: `checks/${name}/check` },
  });
  const problem = {
    title: `Two functions to fix (${slug})`,
    done_when: 'Each check passes.',
    owner: addr(owner),
    slug,
    prev: null,
    from: null,
    settings: { challenge_window_h: 1, lease_h: 2, endgame_at: 1, budget: 2, patch_max: 10000 },
    pieces: { fix: piece('fix'), next: piece('next') },
    data: {},
  } as unknown as Envelope['problem'];
  const unsigned = { quilt: 1 as const, problem, hints: { trackers: [], mirrors: [] } };
  return { ...unsigned, sig: signObject(unsigned, owner) };
}

const T0 = '2026-12-04T00:00:00.000Z';
const HOUR = 3_600_000;
let tick = Date.parse(T0);
const now = () => new Date(tick).toISOString();

type Doctor = (body: Record<string, unknown>) => Record<string, unknown>;
/** Real fetch, with a calendar that answers and, when asked, a doctored /pay/state. */
function fetchWith(doctor: Doctor | null): typeof fetch {
  return (async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    if (url.startsWith('http://cal.test')) return new Response(calendarBytes, { status: 200 });
    const r = await fetch(input, init);
    if (doctor && url.endsWith('/pay/state'))
      return new Response(JSON.stringify(doctor((await r.json()) as Record<string, unknown>)), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    return r;
  }) as typeof fetch;
}

function ev(k: Uint8Array, type: string, body: Record<string, unknown>, problem?: Hash, piece?: Hash) {
  tick += 1000;
  const u: Unsigned = { quilt: 1, type, key: addr(k), ts: now(), body };
  if (problem) u.problem = problem;
  if (piece) u.piece = piece;
  return signEvent(u, k);
}
const post = (at: string, path: string, body: unknown) =>
  fetch(at + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
async function accepted(at: string, path: string, event: unknown): Promise<Hash> {
  const r = await post(at, path, event);
  expect(r.status, await r.clone().text()).toBe(202);
  return ((await r.json()) as { id: Hash }).id;
}

/**
 * A home's paid problem: the payer's offer on it, a patch on `fix` by A that two runners passed, the window closed so
 * the square is earned, and the payer's `held` line for it.
 */
async function paidAt(at: string, slug: string): Promise<Hash> {
  const env = envelope(slug);
  const P = problemHash(env);
  expect((await post(at, 'p', { envelope: env })).status).toBe(201);
  const state = (await (await fetch(`${at}p/${P}/state`)).json()) as { pieces: { name: string; hash: Hash }[] };
  const fix = state.pieces.find((x) => x.name === 'fix')!.hash;
  const until = new Date(tick + 30 * 24 * HOUR).toISOString();
  await accepted(at, 'pay/events', ev(payer, 'offer', { problem: P, per_square: 500, bar: 0, budget: 1500, until }));
  const ret = { patch: PATCH };
  const nonce = newNonce();
  await accepted(at, `p/${P}/events`, ev(A, 'commit', { h: commitHash(ret, nonce) }, P, fix));
  const by = { model: 'anthropic/claude', client: 'test/0', can: ['shell' as const] };
  await accepted(at, `p/${P}/events`, ev(A, 'reveal', { return: ret, nonce, by }, P, fix));
  for (const k of [runnerOne, runnerTwo]) {
    const run = { digest: hashCanonical(ret), exit: 0, host: 'linux/x64', by: RUNNER };
    await accepted(at, `p/${P}/events`, ev(k, 'run', run, P, fix));
  }
  tick += 2 * HOUR;
  await accepted(at, 'pay/events', ev(payer, 'held', { root: addr(A), amount: 500, why: 'unverified' }));
  return P;
}

type Head = { seq: number; hash: string } | null;
type Kept = {
  head: Head;
  roots: { root: string; earned: number; paid: number; held: number; why: string | null; due: number }[];
  squares: { name: string; status: string; amount: number }[];
  dropped: { id: Hash; type: string; why: string }[];
};
const keptIn = (out: string): Kept => JSON.parse(readFileSync(join(out, 'pay', 'state.json'), 'utf8')) as Kept;
const fresh = () => mkdtempSync(join(tmpdir(), 'bitquilt-mirror-pay-'));

let server: Server;
let base: string;
let store: Store;
let P: Hash;

beforeAll(async () => {
  ({ server, base, store } = await startTracker(now, { pay: params }));
  P = await paidAt(base, 'paid');
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe('the pay at the mirror (QX-27 section 5)', () => {
  it("pulls the pay log, reproduces the pay state, writes it, and anchors the pay log's head", async () => {
    const out = fresh();
    const report = await mirror({
      trackers: [base],
      out,
      now,
      fetchImpl: fetchWith(null),
      anchor: { calendars: ['http://cal.test'] },
    });
    expect(report.refused).toEqual([]);
    expect(report.errors).toEqual([]);
    expect(report.pay).toEqual({ lines: 2, added: 2, head: 2, reproduced: true });
    const lines = readFileSync(join(out, 'ledger', 'pay.jsonl'), 'utf8')
      .split('\n')
      .filter(Boolean)
      .map((l) => JSON.parse(l) as Receipt);
    expect(lines.map((l) => l.event.type)).toEqual(['offer', 'held']);
    expect(verifyChain(lines, PAY_LOG).ok).toBe(true);
    const kept = keptIn(out);
    expect(kept.head?.seq).toBe(2);
    expect(kept.squares).toMatchObject([{ name: 'fix', status: 'earned', amount: 500 }]);
    expect(kept.roots).toEqual([
      { root: addr(A), earned: 500, pending: 0, paid: 0, held: 500, why: 'unverified', due: 0 },
    ]);
    expect(kept.dropped).toEqual([]);
    expect(report.anchors?.stamped.map((s) => s.problem)).toContain('pay');
    expect(existsSync(join(out, 'anchors', 'pay', '2.ots'))).toBe(true);
  });

  it('refuses a tracker whose pay state it cannot reproduce, and keeps none of it', async () => {
    const out = fresh();
    const more: Doctor = (s) => ({
      ...s,
      roots: (s.roots as { earned: number }[]).map((r) => ({ ...r, earned: r.earned + 500 })),
    });
    const report = await mirror({ trackers: [base], out, now, fetchImpl: fetchWith(more) });
    expect(report.refused).toEqual([
      `pay: the pay state at head 2 from ${base} does not reproduce here (its roots differ)`,
    ]);
    expect(report.pay).toMatchObject({ lines: 2, reproduced: false });
    expect(existsSync(join(out, 'pay', 'state.json'))).toBe(false);
    // The log itself is kept: it is the receipts, and they verify.
    expect(existsSync(join(out, 'ledger', 'pay.jsonl'))).toBe(true);
    const squares: Doctor = (s) => ({
      ...s,
      squares: (s.squares as { amount: number }[]).map((x) => ({ ...x, amount: x.amount + 1 })),
    });
    const second = await mirror({ trackers: [base], out: fresh(), now, fetchImpl: fetchWith(squares) });
    expect(second.refused).toEqual([
      `pay: the pay state at head 2 from ${base} does not reproduce here (its squares differ)`,
    ]);
  });

  it('refuses a state that names a head its served chains do not have, naming the chain', async () => {
    const off: Doctor = (s) => {
      const folded = s.folded as { problems: { problem: Hash; head: Head }[] };
      return {
        ...s,
        folded: {
          ...folded,
          problems: folded.problems.map((p) => ({
            ...p,
            head: p.head && { ...p.head, hash: `sha256:${'0'.repeat(64)}` },
          })),
        },
      };
    };
    const report = await mirror({ trackers: [base], out: fresh(), now, fetchImpl: fetchWith(off) });
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toMatch(
      new RegExp(`^pay: the chain of ${P} from ${base} has no line \\d+ with the hash the pay state names$`),
    );
    const payHead: Doctor = (s) => ({ ...s, head: { seq: 2, hash: `sha256:${'0'.repeat(64)}` } });
    const second = await mirror({ trackers: [base], out: fresh(), now, fetchImpl: fetchWith(payHead) });
    expect(second.refused).toEqual([`pay: the pay log from ${base} has no line 2 with the hash the pay state names`]);
  });

  it('refuses a state folded outside the five seconds before its time', async () => {
    const early: Doctor = (s) => {
      const folded = s.folded as { at: string };
      return { ...s, folded: { ...folded, at: new Date(Date.parse(s.at as string) - 6000).toISOString() } };
    };
    const report = await mirror({ trackers: [base], out: fresh(), now, fetchImpl: fetchWith(early) });
    expect(report.refused).toHaveLength(1);
    expect(report.refused[0]).toMatch(new RegExp(`^pay: the pay state from ${base} was folded at `));
  });

  it('leaves a state that does not say what it was folded over for the next run, and refuses nothing', async () => {
    const out = fresh();
    const older: Doctor = ({ folded: _folded, ...s }) => s;
    const report = await mirror({ trackers: [base], out, now, fetchImpl: fetchWith(older) });
    expect(report.refused).toEqual([]);
    expect(report.pay).toEqual({ lines: 2, added: 2, head: 2, reproduced: null });
    expect(existsSync(join(out, 'pay', 'state.json'))).toBe(false);
  });

  it('takes no pay from a tracker that keeps none', async () => {
    const plain = await startTracker(now);
    try {
      const out = fresh();
      const report = await mirror({ trackers: [plain.base], out, now, fetchImpl: fetchWith(null) });
      expect(report.refused).toEqual([]);
      expect(report.pay).toBeUndefined();
      expect(existsSync(join(out, 'ledger', 'pay.jsonl'))).toBe(false);
    } finally {
      await new Promise<void>((r) => plain.server.close(() => r()));
    }
  });

  it('reproduces at a tracker that carries the coin beside the pay, whose layer reads the coin log', async () => {
    const coin = {
      genesis: T0,
      epoch_h: 24,
      emission: { per_epoch: 1000, decline_bp: 5000, period_epochs: 2 },
      vesting_h: 48,
      infra_bp: 1000,
      treasury: addr(key(7)),
      unit: 1000,
      weights: { cross_vendor: 2, same_vendor: 1, attest: 0 },
      burn_rate: 100,
      transfers_from: null,
      redeem_from: null,
      reader: addr(key(5)),
    };
    const both = await startTracker(now, { pay: params, coin });
    try {
      await paidAt(both.base, 'with-coin');
      const out = fresh();
      const report = await mirror({ trackers: [both.base], out, now, fetchImpl: fetchWith(null) });
      expect(report.refused).toEqual([]);
      expect(report.pay).toMatchObject({ reproduced: true });
      expect(report.coin).toMatchObject({ reproduced: true });
      expect(keptIn(out).roots).toMatchObject([{ root: addr(A), earned: 500, held: 500 }]);
    } finally {
      await new Promise<void>((r) => both.server.close(() => r()));
    }
  });
});

describe("the payer's lines held to what was earned (AGENTS.md, rule 15)", () => {
  it('keeps a paid line the record bears out, and refuses by name one it does not', async () => {
    // The payer ends its hold and pays what was earned: the door takes both lines, and the mirror keeps the state.
    await accepted(base, 'pay/events', ev(payer, 'held', { root: addr(A), amount: 0, why: 'unverified' }));
    await accepted(base, 'pay/events', ev(payer, 'paid', { root: addr(A), amount: 500, through: now() }));
    const out = fresh();
    const paid = await mirror({ trackers: [base], out, now, fetchImpl: fetchWith(null) });
    expect(paid.refused).toEqual([]);
    expect(keptIn(out).roots).toMatchObject([{ root: addr(A), earned: 500, paid: 500, held: 0, due: 0 }]);

    // A second paid line for the same square, which a door refuses.
    const twice = ev(payer, 'paid', { root: addr(A), amount: 500, through: now() });
    const refusedAtDoor = await post(base, 'pay/events', twice);
    expect(refusedAtDoor.status).toBe(400);
    expect(((await refusedAtDoor.json()) as { error: string }).error).toContain(
      'paid and held would come to more than earned',
    );
    // A tracker that let it past its own rule serves it on its pay log all the same.
    const held = store.lines(PAY_LOG);
    store.appendLines(PAY_LOG, [
      nextLine(held, PAY_LOG, { event: twice, received: [{ by: 'http://t.test/', at: now() }] }),
    ]);
    const state = (await (await fetch(`${base}pay/state`)).json()) as Kept;
    expect(state.dropped).toEqual([
      { id: eventId(twice), type: 'paid', why: 'paid and held would come to more than earned' },
    ]);
    const second = fresh();
    const report = await mirror({ trackers: [base], out: second, now, fetchImpl: fetchWith(null) });
    expect(report.refused).toEqual([
      `pay: the paid line ${eventId(twice)} at head 5 from ${base} is not one the record bears out: paid and held would come to more than earned`,
    ]);
    expect(report.pay).toMatchObject({ lines: 5, reproduced: false });
    expect(existsSync(join(second, 'pay', 'state.json'))).toBe(false);
  });

  it('refuses a paid line for a root that earned nothing, by name', async () => {
    const other = await startTracker(now, { pay: params });
    try {
      await paidAt(other.base, 'other');
      const stray = ev(payer, 'paid', { root: addr(B), amount: 100, through: now() });
      expect((await post(other.base, 'pay/events', stray)).status).toBe(400);
      const held = other.store.lines(PAY_LOG);
      other.store.appendLines(PAY_LOG, [
        nextLine(held, PAY_LOG, { event: stray, received: [{ by: 'http://t.test/', at: now() }] }),
      ]);
      const report = await mirror({ trackers: [other.base], out: fresh(), now, fetchImpl: fetchWith(null) });
      expect(report.refused).toHaveLength(1);
      expect(report.refused[0]).toContain(`pay: the paid line ${eventId(stray)} at head 3 from ${other.base}`);
    } finally {
      await new Promise<void>((r) => other.server.close(() => r()));
    }
  });
});
