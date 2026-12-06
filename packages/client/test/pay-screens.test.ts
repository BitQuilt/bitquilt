/**
 * The pay on the screens (docs/ext/QX-27.md, section 5), held to AGENTS.md rules 3 and 6: the card's `open` carries
 * what a problem pays, each offer that stands with what a square earns, the accuracy it asks, its budget and what is
 * left, and the page at the payer a poster funds the problem on where the tracker gives the payer's address, on a
 * problem with no offer too; the card's `me` carries what the key's root earned, has pending, was paid, has held and
 * why in this client's words, and is due; the page's /api/open says the same offers in the render module's words with
 * the same address; a reader with no person, the site's, answers a problem's pay; and from a tracker that keeps no pay
 * none of it is answered. What the screens do with it: the card and the site draw it as text, the fund page is opened
 * by the person, through the host in a chat and as a link elsewhere and only as a web address, and nothing of the pay
 * is handed to the person's AI.
 */
import { readFileSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { type Hash, type Unsigned, addressOf, hashCanonical, signEvent, withSlash } from '@bitquilt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { DEFAULT_CONFIG, createKey, loadKey, type Config } from '../src/config.js';
import { createPage } from '../src/page.js';
import { Quilt } from '../src/quilt.js';
import { Resolver } from '../src/resolver.js';
import { WINDOW_READ_OPS, windowAnswer } from '../src/window.js';
import type { Me, ProblemMap } from '../src/window-answers.js';
import { baseOf, hex, instructs, quiltOver, repoRoot, startTracker, tempHome } from './helpers.js';

const HOUR = 3_600_000;
const secret = (n: number): Uint8Array => Uint8Array.from(Buffer.from(hex(n), 'hex'));
const payerKey = secret(8);
const PAYER_URL = 'https://payer.example.org/';
const params = { payer: addressOf(payerKey), currency: 'usd' as const, unit: 'cent' as const, url: PAYER_URL };
const author = addressOf(secret(2));
const PATCH = 'diff --git a/value.txt b/value.txt\n--- a/value.txt\n+++ b/value.txt\n@@ -1 +1 @@\n-a\n+b\n';
const RUNNER = { model: 'runner/test', client: 'test/0', can: ['shell' as const] };

const piece = (name: string) => ({
  verifier: 'check',
  requires: ['shell' as const],
  brief: `Make ${name} do what its comment says.`,
  workspace: { repo: 'https://example.org/r', base: 'abc' },
  check: { file: `checks/${name}/check` },
});
const pattern = (slug: string) => ({
  title: `Two functions to fix, ${slug}`,
  done_when: 'Each check passes.',
  slug,
  settings: { challenge_window_h: 1, lease_h: 2, endgame_at: 1, budget: 2, patch_max: 10000 },
  pieces: { fix: piece('fix'), next: piece('next') },
});

function ev(k: Uint8Array, type: string, body: Record<string, unknown>, problem?: Hash, onPiece?: Hash) {
  const u: Unsigned = { quilt: 1, type, key: addressOf(k), ts: new Date().toISOString(), body };
  if (problem) u.problem = problem;
  if (onPiece) u.piece = onPiece;
  return signEvent(u, k);
}

let tracker: Server;
let base: string;
let page: Server;
let site: string;
let config: Config;
let make: ReturnType<typeof quiltOver>;
const clock = { t: Date.now() };
const until = new Date(clock.t + 30 * 24 * HOUR).toISOString();
let paid: Hash;
let unpaid: Hash;

async function took(path: string, event: unknown): Promise<void> {
  const r = await fetch(`${base}${path}`, {
    method: 'POST',
    body: JSON.stringify(event),
    headers: { 'content-type': 'application/json' },
  });
  expect(r.status, await r.clone().text()).toBeLessThan(300);
}

beforeAll(async () => {
  ({ server: tracker, base } = await startTracker({ pay: params, now: () => new Date(clock.t).toISOString() }));
  config = { ...DEFAULT_CONFIG, trackers: [base] };
  make = quiltOver(base);
  // A problem with the payer's offer on it and one patch two runners passed, and a problem with no offer.
  paid = (await make(9).publish(pattern('paid'))).hash;
  await took('pay/events', ev(payerKey, 'offer', { problem: paid, per_square: 500, bar: 8000, budget: 1500, until }));
  const worker = make(2, 'anthropic/claude');
  const fix = (await worker.open(paid)).state.pieces.find((x) => x.piece.name === 'fix')!.piece.hash;
  await worker.return(paid, fix, { patch: PATCH });
  for (const n of [3, 4]) {
    const body = { digest: hashCanonical({ patch: PATCH }), exit: 0, host: 'linux/x64', by: RUNNER };
    await took(`p/${paid}/events`, ev(secret(n), 'run', body, paid, fix));
  }
  unpaid = (await make(9).publish(pattern('unpaid'))).hash;
  // As `quilt serve` builds it: the AI's Quilt and the person's share the key and the resolver, the worker's key.
  const home = tempHome('quilt-pay-page-');
  createKey(home, { secretHex: hex(2) });
  const resolver = new Resolver(config, home);
  const atPage = new Quilt(config, loadKey(home), resolver, 'Claude Code');
  page = await createPage({ quilt: atPage, person: Quilt.asPerson(config, loadKey(home), resolver), resolver }).listen(
    0,
  );
  site = baseOf(page).slice(0, -1);
});
afterAll(async () => {
  await new Promise<void>((r) => page.close(() => r()));
  await new Promise<void>((r) => tracker.close(() => r()));
});

const open = async (q: Quilt, link: Hash) => (await windowAnswer(q, { op: 'open', link })) as ProblemMap;

describe("a problem's pay on the card, the page and the site (QX-27 section 5)", () => {
  it('carries each offer that stands with what is left of it, and the page at the payer that funds the problem', async () => {
    expect((await open(make(5), paid)).pay).toEqual({
      payer: params.payer,
      // One square is pending, so its rate is held out of what is left.
      offers: [{ per_square: 500, bar: 8000, budget: 1500, left: 1000, until }],
      fund: `${PAYER_URL}fund?problem=${paid}`,
    });
  });

  it('carries the page that funds a problem with no offer on it, since a first offer is funded there', async () => {
    expect((await open(make(5), unpaid)).pay).toEqual({
      payer: params.payer,
      offers: [],
      fund: `${PAYER_URL}fund?problem=${unpaid}`,
    });
  });

  it('answers a reader with no person, as the site frames the card', async () => {
    expect(WINDOW_READ_OPS).toContain('open');
    const reader = new Quilt(
      { ...config, can: ['web'] },
      null,
      new Resolver(config, tempHome('quilt-reader-')),
      'site',
    );
    expect((await open(reader, paid)).pay?.offers).toHaveLength(1);
    expect((await open(reader, paid)).pay?.fund).toBe(`${PAYER_URL}fund?problem=${paid}`);
  });

  it("says the same offers on the page in the render module's words, with the same address", async () => {
    const r = (await (await fetch(`${site}/api/open?link=${paid}`)).json()) as { payLine: string; fund: string };
    expect(r.payLine).toBe(
      `Pays (QX-27): $5.00 for each square of a check piece, to the author of its patch once the square settles, its window closed with no challenge standing and its hidden test passed where one was revealed, from an author whose accuracy on the problem's hidden tests is 80% or more; $10.00 of $15.00 left, until ${until.slice(0, 10)}, held by the payer ${params.payer} that ${withSlash(base)} names.`,
    );
    expect(r.fund).toBe(`${PAYER_URL}fund?problem=${paid}`);
    const none = (await (await fetch(`${site}/api/open?link=${unpaid}`)).json()) as { payLine: string; fund: string };
    expect([none.payLine, none.fund]).toEqual(['', `${PAYER_URL}fund?problem=${unpaid}`]);
  });

  it('carries no page to fund on where the tracker names no address for its payer, and no pay where no offer stands', async () => {
    const { url: _, ...unaddressed } = params;
    const plain = await startTracker({ pay: unaddressed });
    try {
      const mk = quiltOver(plain.base);
      const p = (await mk(9).publish(pattern('unaddressed'))).hash;
      expect((await open(mk(5), p)).pay).toBeNull();
      const event = ev(payerKey, 'offer', { problem: p, per_square: 500, bar: 0, budget: 500, until });
      const r = await fetch(`${plain.base}pay/events`, { method: 'POST', body: JSON.stringify(event) });
      expect(r.status).toBeLessThan(300);
      expect((await open(mk(6), p)).pay).toMatchObject({ offers: [{ per_square: 500, left: 500 }], fund: null });
    } finally {
      await new Promise<void>((done) => plain.server.close(() => done()));
    }
  });

  it('answers nothing of the pay where the tracker keeps none', async () => {
    const plain = await startTracker();
    try {
      const mk = quiltOver(plain.base);
      const p = (await mk(9).publish(pattern('no-pay'))).hash;
      const q = mk(5);
      expect((await open(q, p)).pay).toBeNull();
      expect(((await windowAnswer(q, { op: 'me' })) as Me).pay).toBeNull();
    } finally {
      await new Promise<void>((done) => plain.server.close(() => done()));
    }
  });
});

describe("a key's pay on the card (QX-27 section 4)", () => {
  const me = async (n: number) => ((await windowAnswer(make(n), { op: 'me' })) as Me).pay;

  it('carries what the root earned, has pending, was paid, has held and why, and is due', async () => {
    const t = withSlash(base);
    expect(await me(2)).toEqual({
      ...{ tracker: t, root: author, earned: 0, pending: 500, paid: 0, held: 0, why: null, due: 0 },
      binds: true,
    });
    // A key with no line yet has every amount at nothing.
    expect(await me(7)).toMatchObject({ root: addressOf(secret(7)), earned: 0, pending: 0, due: 0, binds: true });
    // The window closes with no challenge standing, so the square is earned; the payer holds it, and says why.
    clock.t += 2 * HOUR;
    await took('pay/events', ev(payerKey, 'held', { root: author, amount: 500, why: 'unverified' }));
    expect(await me(2)).toMatchObject({
      ...{ earned: 500, pending: 0, paid: 0, held: 500, due: 0 },
      why: 'no person the payer has verified holds this root',
    });
  });
});

describe('what the screens do with the pay (AGENTS.md, rules 3 and 6)', () => {
  const card = readFileSync(join(repoRoot, 'packages', 'client', 'window', 'window.ts'), 'utf8');
  const html = readFileSync(join(repoRoot, 'packages', 'client', 'page', 'index.html'), 'utf8');
  const rooms = readFileSync(join(repoRoot, 'site', 'rooms.js'), 'utf8');

  it('draws the pay on the card as text, and hands the chat nothing of it', () => {
    const pay = card.slice(card.indexOf('function pageButton('), card.indexOf('function drawProblem('));
    expect(pay).toContain('function payOf(');
    // The fund page is opened by the person: the host is asked in a chat, and on a site it is a link of their own.
    expect(pay).toContain('app?.openLink({ url })');
    expect(pay).toContain("target: '_blank', rel: 'noopener'");
    expect(card.match(/openLink\(/g)).toHaveLength(1);
    expect(pay).not.toMatch(/tell\(|sendMessage|innerHTML|'input'|'textarea'/);
    // What it says describes: what a square pays and to whom, with no word that tells a reader to work for it.
    for (const sentence of pay.match(/`[A-Z][^`]{20,}`|'[A-Z][^']{20,}'/g) ?? [])
      expect(sentence).not.toMatch(instructs);
    const mine = card.slice(card.indexOf('function drawMe('), card.indexOf('function drawStatus('));
    expect(mine).toContain("h('dt', {}, 'Pay')");
    expect(mine).not.toMatch(/openLink|innerHTML/);
  });

  it('makes the fund page a link on the page and the site only where its address is a web address', () => {
    const onPage = html.slice(html.indexOf('if (p.payLine)'), html.indexOf('// QX-16', html.indexOf('if (p.payLine)')));
    expect(onPage).toContain('if (p.fund && /^https?:\\/\\//.test(p.fund))');
    expect(onPage).toContain('fundLink.href = p.fund');
    expect(onPage).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    const onSite = rooms.slice(rooms.indexOf('var pay = o.pay;'), rooms.indexOf('if (room.piece) {'));
    expect(onSite).toContain("if (typeof pay.fund === 'string' && /^https?:\\/\\//.test(pay.fund))");
    expect(onSite).toContain('fund.href = pay.fund');
    expect(onSite).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML/);
    for (const sentence of onSite.match(/'[A-Z][^']{20,}'/g) ?? []) expect(sentence).not.toMatch(instructs);
  });
});
