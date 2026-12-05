/**
 * What the payer's tests share: fixed keys; a door to Stripe kept in memory, which takes a key once and can be told to
 * fail; Stripe's signature over an event's body, as its library checks it; and a world of its own: a tracker on a free
 * port that names the payer under a clock the test turns, a problem of `check` pieces, squares made by a worker's
 * patch and two runners' runs, and the payer's routes on a free port beside it. vitest runs `*.test.ts` alone, so this
 * file is no test of its own.
 */
import { createHmac } from 'node:crypto';
import type { Server } from 'node:http';
import {
  type Envelope,
  type Hash,
  type Unsigned,
  addressOf,
  commitHash,
  hashCanonical,
  newNonce,
  problemHash,
  signEvent,
  signObject,
} from '@bitquilt/core';
import { Store, createTracker } from '@bitquilt/tracker';
import type { StripeDoor } from '../src/door.js';
import { type Payer, payerOf } from '../src/payer.js';
import { listen } from '../src/server.js';
import { PayerStore } from '../src/store.js';

/** A fixed secret key: thirty-one zero bytes and `n`. */
export const key = (n: number): Uint8Array => {
  const k = new Uint8Array(32);
  k[31] = n;
  return k;
};
export const addr = addressOf;

export const HOUR = 3_600_000;
export const DAY = 24 * HOUR;

/** The signing secret the fake endpoint's events are signed with. */
export const WEBHOOK_SECRET = 'whsec_test_payer';

/** Stripe's signature header over an event's body at a time in seconds: `t=<time>,v1=<HMAC-SHA256 of "t.body">`. */
export function stripeSignature(body: string, secret: string, t = Math.floor(Date.now() / 1000)): string {
  return `t=${t},v1=${createHmac('sha256', secret).update(`${t}.${body}`).digest('hex')}`;
}

/** An event Stripe would send about a Checkout Session, as its body and its signature. */
export function checkoutEvent(type: string, session: string, id = `evt_${session}_${type}`) {
  const body = JSON.stringify({
    id,
    object: 'event',
    type,
    data: { object: { id: session, object: 'checkout.session' } },
  });
  return { body, signature: stripeSignature(body, WEBHOOK_SECRET) };
}

/** A door to Stripe kept in memory, with the handles a test turns. */
export function fakeStripe() {
  let n = 0;
  const sessions = new Map<
    string,
    { fund: string; amount: number; email: string | null; status: string; paid: boolean; payment: string | null }
  >();
  const accounts = new Map<string, { person: string; email: string; status: string }>();
  const transfers = new Map<string, { id: string; account: string; amount: number }>();
  const refunds = new Map<string, { id: string; payment: string; amount: number }>();
  const balance = { available: 0, pending: 0 };
  const fail = { transfers: 0, lostAfterSending: 0 };
  /** How long Stripe takes to answer for a session, so two readers can wait on it at once. */
  const slow = { session: 0 };
  const door: StripeDoor = {
    async checkout(p) {
      const id = `cs_test_${++n}`;
      sessions.set(id, { fund: p.fund, amount: p.amount, email: p.email, status: 'open', paid: false, payment: null });
      return { id, url: `https://checkout.stripe.test/${id}` };
    },
    async session(id) {
      if (slow.session) await new Promise((r) => setTimeout(r, slow.session));
      const s = sessions.get(id);
      if (!s) throw new Error('No such checkout.session');
      return { id, status: s.status, paid: s.paid, payment: s.payment, amount: s.amount, email: s.email };
    },
    async fee() {
      return 30;
    },
    async account(p) {
      for (const [id, a] of accounts) if (a.person === p.person) return id;
      const id = `acct_test_${++n}`;
      accounts.set(id, { person: p.person, email: p.email, status: 'restricted' });
      return id;
    },
    async canReceive(account) {
      const status = accounts.get(account)?.status ?? 'none';
      return { active: status === 'active', status };
    },
    async link(p) {
      return `https://connect.stripe.test/${p.use}/${p.account}/${++n}`;
    },
    async transfer(p) {
      const kept = transfers.get(p.key);
      if (kept) return kept.id;
      if (fail.transfers > 0) {
        fail.transfers--;
        throw new Error('Insufficient funds in Stripe account');
      }
      if (accounts.get(p.account)?.status !== 'active') throw new Error('The destination cannot take transfers');
      const id = `tr_test_${++n}`;
      transfers.set(p.key, { id, account: p.account, amount: p.amount });
      balance.available -= p.amount;
      if (fail.lostAfterSending > 0) {
        fail.lostAfterSending--;
        throw new Error('the connection closed before Stripe answered');
      }
      return id;
    },
    async sent(key) {
      return transfers.get(key)?.id ?? null;
    },
    async refund(p) {
      const kept = refunds.get(p.key);
      if (kept) return kept.id;
      const id = `re_test_${++n}`;
      refunds.set(p.key, { id, payment: p.payment, amount: p.amount });
      balance.available -= p.amount;
      return id;
    },
    async balance() {
      return { ...balance };
    },
    event(raw, signature) {
      const t = /t=(\d+)/.exec(signature)?.[1] ?? '';
      if (signature !== stripeSignature(raw, WEBHOOK_SECRET, Number(t))) throw new Error('bad signature');
      const e = JSON.parse(raw) as { id: string; type: string; data: { object: { id: string } } };
      return { id: e.id, type: e.type, object: e.data.object.id };
    },
  };
  return {
    door,
    sessions,
    accounts,
    transfers,
    refunds,
    balance,
    fail,
    slow,
    /** A session paid, as Stripe would have it after the poster pays: the money in the payer's balance. */
    pay(session: string, email: string) {
      const s = sessions.get(session)!;
      Object.assign(s, { status: 'complete', paid: true, payment: `pi_test_${++n}`, email });
      balance.available += s.amount - 30;
    },
    /** An account onboarded: Stripe says it can take a transfer. */
    activate(account: string) {
      accounts.get(account)!.status = 'active';
    },
  };
}

export type FakeStripe = ReturnType<typeof fakeStripe>;

/** A check piece of the problem the tests fund. */
const piece = (name: string): Envelope['problem']['pieces'][string] => ({
  verifier: 'check',
  brief: `Make the check of ${name} pass.`,
  requires: ['shell'],
  workspace: { repo: 'https://example.org/r', base: 'abc' },
  check: { file: `checks/${name}/check` },
});

export const OWNER = key(9);
export const PAYER = key(8);
/** The two runners whose runs make a square, unrelated to every worker and to the owner. */
export const RUNNERS = [key(30), key(31)];

/** A world: a tracker that names the payer, under a clock the test turns, and a problem of eight check pieces. */
export async function world(start = '2026-12-04T12:00:00.000Z') {
  const clock = { tick: Date.parse(start) };
  const now = () => new Date(clock.tick).toISOString();
  const store = new Store(':memory:');
  const pay = { payer: addr(PAYER), currency: 'usd' as const, unit: 'cent' as const };
  const tracker = createTracker({
    store,
    now,
    ipSalt: 's',
    url: 'http://tracker.test/',
    pay,
    limits: { keyPerHour: 10_000, ipPerHour: 100_000 },
  });
  const server = await tracker.listen(0, '127.0.0.1');
  const a = server.address();
  const base = typeof a === 'object' && a ? `http://127.0.0.1:${a.port}/` : '';
  const names = ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h'];
  const problem: Envelope['problem'] = {
    title: 'Dates to fix',
    done_when: 'Every check passes.',
    owner: addr(OWNER),
    slug: 'dates-to-fix',
    prev: null,
    from: null,
    settings: { challenge_window_h: 48, lease_h: 2, endgame_at: 1, budget: 10, patch_max: 10000 },
    pieces: Object.fromEntries(names.map((name) => [name, piece(name)])),
    data: {},
  };
  const unsigned = { quilt: 1 as const, problem, hints: { trackers: [], mirrors: [] } };
  const envelope: Envelope = { ...unsigned, sig: signObject(unsigned, OWNER) };
  const posted = await fetch(`${base}p`, {
    method: 'POST',
    body: JSON.stringify({ envelope, blobs: {} }),
    headers: { 'content-type': 'application/json' },
  });
  if (posted.status !== 201) throw new Error(`publish: ${posted.status} ${await posted.text()}`);
  const P = problemHash(envelope);
  const state = (await (await fetch(`${base}p/${P}/state`)).json()) as { pieces: { name: string; hash: Hash }[] };
  const pieces = new Map(state.pieces.map((p) => [p.name, p.hash]));

  /** An event signed by `k` at the clock's time, a second after the last, posted to the problem's log. */
  async function post(k: Uint8Array, type: string, body: Record<string, unknown>, at: Hash): Promise<void> {
    clock.tick += 1000;
    const u: Unsigned = { quilt: 1, type, key: addr(k), ts: now(), problem: P, piece: at, body };
    const r = await fetch(`${base}p/${P}/events`, {
      method: 'POST',
      body: JSON.stringify(signEvent(u, k)),
      headers: { 'content-type': 'application/json' },
    });
    if (r.status !== 202) throw new Error(`${type}: ${r.status} ${await r.text()}`);
  }

  return {
    clock,
    now,
    base,
    problem: P,
    /** A square made: the worker's patch committed and revealed on a piece, and two runners' passing runs on it. */
    async square(worker: Uint8Array, name: string): Promise<void> {
      const at = pieces.get(name)!;
      const ret = { patch: `a patch for ${name}` };
      const nonce = newNonce();
      const by = { model: 'anthropic/claude', client: 'test/0', can: ['shell'] };
      await post(worker, 'commit', { h: commitHash(ret, nonce) }, at);
      await post(worker, 'reveal', { return: ret, nonce, by }, at);
      const runBy = { model: 'runner/bitquilt-runner', client: 'test/0', can: ['shell'] };
      for (const r of RUNNERS)
        await post(r, 'run', { digest: hashCanonical(ret), exit: 0, host: 'linux/x64', by: runBy }, at);
    },
    /** The pay the tracker computes now. */
    async payState() {
      return (await (await fetch(`${base}pay/state`)).json()) as {
        offers: { id: string; budget: number; spent: number; held_for_pending: number }[];
        squares: { name: string; root: string; status: string; why: string | null }[];
        roots: { root: string; earned: number; pending: number; paid: number; held: number; why: string | null }[];
      };
    },
    /** A root's line of the pay state, by its key. */
    async rootOf(k: Uint8Array) {
      return (await this.payState()).roots.find((r) => r.root === addr(k)) ?? null;
    },
    close: () => new Promise<void>((r) => server.close(() => r())),
  };
}

export type World = Awaited<ReturnType<typeof world>>;

/** The payer on the world's clock, with a database in memory and the fake door, its routes on a free port. */
export async function payerIn(
  w: World,
  stripe: FakeStripe,
  options: Partial<Pick<Payer, 'minimum' | 'newDays' | 'fee' | 'secret' | 'fetchImpl' | 'now'>> = {},
): Promise<{ payer: Payer; base: string; server: Server; close(): Promise<void> }> {
  const payer = payerOf({
    secret: options.secret ?? PAYER,
    tracker: w.base,
    url: 'http://payer.test/',
    store: new PayerStore(':memory:'),
    stripe: stripe.door,
    minimum: options.minimum ?? 100,
    newDays: options.newDays ?? 0,
    fee: options.fee ?? 0,
    now: options.now ?? w.now,
    ...(options.fetchImpl ? { fetchImpl: options.fetchImpl } : {}),
  });
  const server = await listen(payer, 0, '127.0.0.1');
  const a = server.address();
  const base = typeof a === 'object' && a ? `http://127.0.0.1:${a.port}/` : '';
  return { payer, base, server, close: () => new Promise<void>((r) => server.close(() => r())) };
}

/** A request to the payer's routes, its status and its body read as JSON or as text. */
export async function call(
  base: string,
  path: string,
  init: { method?: string; body?: unknown; raw?: string; headers?: Record<string, string> } = {},
): Promise<{ status: number; body: Record<string, unknown>; text: string; location: string | null }> {
  const body = init.raw ?? (init.body === undefined ? null : JSON.stringify(init.body));
  const r = await fetch(`${base}${path}`, {
    method: init.method ?? (body !== null ? 'POST' : 'GET'),
    body,
    headers: { 'content-type': 'application/json', ...init.headers },
    redirect: 'manual',
  });
  const text = await r.text();
  let read: Record<string, unknown> = {};
  try {
    read = JSON.parse(text) as Record<string, unknown>;
  } catch {
    read = {};
  }
  return { status: r.status, body: read, text, location: r.headers.get('location') };
}

/** A statement signed by `k` for the payer: its root and code, and any other field, such as an email. */
export function statement(k: Uint8Array, code: string, extra: Record<string, unknown> = {}): Record<string, unknown> {
  const s = { payer: addr(PAYER), code, root: addr(k), ...extra };
  return { ...s, sig: signObject(s, k) };
}

/**
 * A root bound and its person onboarded: a code asked, a statement with an email signed and taken, and Stripe told
 * the account can take a transfer where `active`; the account's id is returned.
 */
export async function onboard(base: string, stripe: FakeStripe, k: Uint8Array, email: string, active = true) {
  const { code } = (await call(base, 'code', { method: 'POST' })).body as { code: string };
  const bound = await call(base, 'payee', { body: statement(k, code, { email }) });
  if (bound.status !== 201) throw new Error(`payee: ${bound.status} ${bound.text}`);
  const account = [...stripe.accounts].find(([, a]) => a.email === email)![0];
  if (active) stripe.activate(account);
  return { account, link: bound.body.link as string };
}

/** A problem funded: the terms asked at the payer, the session paid at the fake, and Stripe's event sent. */
export async function fund(
  base: string,
  stripe: FakeStripe,
  w: World,
  terms: { per_square: number; budget: number; bar?: number; days?: number },
  email = 'poster@example.org',
): Promise<string> {
  const until = new Date(w.clock.tick + (terms.days ?? 30) * DAY).toISOString();
  const asked = await call(base, 'fund', {
    body: { problem: w.problem, per_square: terms.per_square, bar: terms.bar ?? 0, budget: terms.budget, until },
  });
  if (asked.status !== 201) throw new Error(`fund: ${asked.status} ${asked.text}`);
  const session = [...stripe.sessions].find(([, s]) => s.fund === asked.body.fund)![0];
  stripe.pay(session, email);
  const e = checkoutEvent('checkout.session.completed', session);
  const told = await call(base, 'stripe', { raw: e.body, headers: { 'stripe-signature': e.signature } });
  if (told.status !== 200) throw new Error(`stripe: ${told.status} ${told.text}`);
  return asked.body.fund as string;
}
