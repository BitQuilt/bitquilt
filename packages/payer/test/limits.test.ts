/**
 * The limits on the payer's routes (docs/PAYER.md, Routes): the hour's counts, one address held to its part and all
 * together to theirs, the next hour taking again; the network address a request came from, believed from a header
 * only where the peer is a proxy; each route that costs the payer a call to Stripe, a read of the tracker or a row held
 * to its limit, a refusal read by a client as JSON and by a person as a line of plain text, each saying when to ask
 * again; and no more people made in a day than the day's limit, whoever asks.
 */
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { Counts, LIMITS, PEOPLE_A_DAY, clientAddressOf } from '../src/limits.js';
import { bindStatement, newCode } from '../src/people.js';
import { DAY, HOUR, call, fakeStripe, key, payerIn, statement, world, type World } from './helpers.js';

const AT = '2026-12-04T12:10:00.000Z';

describe("the hour's counts (PAYER.md, Routes)", () => {
  it('holds one address to its part, and takes another address still', () => {
    const counts = new Counts();
    for (let i = 0; i < LIMITS.code.each; i++) expect(counts.take('code', '203.0.113.7', AT)).toBeNull();
    expect(counts.take('code', '203.0.113.7', AT)).toEqual({
      why: 'too many codes from one network address this hour',
      retryAfter: 50 * 60,
    });
    expect(counts.take('code', '203.0.113.8', AT)).toBeNull();
    // Each thing is counted apart.
    expect(counts.take('fund', '203.0.113.7', AT)).toBeNull();
  });

  it("holds all addresses together to the hour's whole, a refused request counted for nothing", () => {
    const counts = new Counts();
    for (let i = 0; i < LIMITS.fund.all; i++) expect(counts.take('fund', `198.51.100.${i}`, AT)).toBeNull();
    expect(counts.take('fund', '203.0.113.9', AT)).toEqual({
      why: 'the payer has taken as many funds asked for as it takes in an hour',
      retryAfter: 50 * 60,
    });
    // An address past its own part is told so once the whole has room again, and not before.
    const one = new Counts();
    for (let i = 0; i < LIMITS.fund.each + 5; i++) one.take('fund', '203.0.113.7', AT);
    for (let i = 0; i < LIMITS.fund.all - LIMITS.fund.each; i++)
      expect(one.take('fund', `198.51.100.${i}`, AT)).toBeNull();
    expect(one.take('fund', '198.51.100.250', AT)?.why).toBe(
      'the payer has taken as many funds asked for as it takes in an hour',
    );
  });

  it('takes again in the next hour, and says how long until it', () => {
    const counts = new Counts();
    for (let i = 0; i < LIMITS.payee.each; i++) counts.take('payee', '203.0.113.7', AT);
    expect(counts.take('payee', '203.0.113.7', '2026-12-04T12:59:59.500Z')?.retryAfter).toBe(1);
    expect(counts.take('payee', '203.0.113.7', '2026-12-04T13:00:00.000Z')).toBeNull();
  });
});

describe('the network address a request came from (PAYER.md, Routes)', () => {
  it('is the peer, whatever a header says, where the peer is no proxy', () => {
    expect(clientAddressOf('203.0.113.7', undefined)).toBe('203.0.113.7');
    expect(clientAddressOf('203.0.113.7', '198.51.100.1')).toBe('203.0.113.7');
    expect(clientAddressOf('::ffff:203.0.113.7', '198.51.100.1')).toBe('203.0.113.7');
  });

  it('is the last address a proxy on this machine or a private network names that is not one', () => {
    expect(clientAddressOf('127.0.0.1', '198.51.100.1')).toBe('198.51.100.1');
    expect(clientAddressOf('::1', '198.51.100.1, 10.0.0.4')).toBe('198.51.100.1');
    // An address a stranger wrote at the left is passed over: the proxy wrote the one at the right.
    expect(clientAddressOf('172.18.0.2', '192.0.2.99, 198.51.100.1')).toBe('198.51.100.1');
    expect(clientAddressOf('10.0.0.4', '192.168.1.5, 10.0.0.9')).toBe('192.168.1.5');
  });

  it('is the peer where an entry is no address', () => {
    expect(clientAddressOf('127.0.0.1', '198.51.100.1, not an address')).toBe('127.0.0.1');
    expect(clientAddressOf('127.0.0.1', '')).toBe('127.0.0.1');
  });
});

describe('the routes held to their limits (PAYER.md, Routes)', () => {
  let w: World;
  const stripe = fakeStripe();
  let p: Awaited<ReturnType<typeof payerIn>>;
  beforeAll(async () => {
    w = await world();
    p = await payerIn(w, stripe);
  });
  afterAll(async () => {
    await p.close();
    await w.close();
  });
  // The tests reach the payer from this machine, a proxy by the rule, so the header names each one's address.
  const from = (address: string) => ({ 'x-forwarded-for': address });
  const until = () => new Date(w.clock.tick + 30 * DAY).toISOString();
  const terms = () => ({ problem: w.problem, per_square: 500, bar: 0, budget: 1500, until: until() });

  it("refuses a code past one address's part of the hour, as JSON with when to ask again", async () => {
    for (let i = 0; i < LIMITS.code.each; i++)
      expect((await call(p.base, 'code', { method: 'POST', headers: from('203.0.113.7') })).status).toBe(201);
    const r = await fetch(`${p.base}code`, { method: 'POST', headers: from('203.0.113.7') });
    expect(r.status).toBe(429);
    expect(r.headers.get('retry-after')).toBe('3600');
    expect(await r.json()).toEqual({ error: 'too many codes from one network address this hour' });
    // Another address is taken, and so is this one once the hour turns.
    expect((await call(p.base, 'code', { method: 'POST', headers: from('203.0.113.8') })).status).toBe(201);
    w.clock.tick += HOUR;
    expect((await call(p.base, 'code', { method: 'POST', headers: from('203.0.113.7') })).status).toBe(201);
  });

  it('refuses a fund past the limit before anything is asked of Stripe', async () => {
    w.clock.tick += HOUR;
    for (let i = 0; i < LIMITS.fund.each; i++)
      expect((await call(p.base, 'fund', { body: terms(), headers: from('203.0.113.7') })).status).toBe(201);
    const sessions = stripe.sessions.size;
    const funds = p.payer.store.funds().length;
    const r = await call(p.base, 'fund', { body: terms(), headers: from('203.0.113.7') });
    expect([r.status, r.body.error]).toEqual([429, 'too many funds asked for from one network address this hour']);
    expect(stripe.sessions.size).toBe(sessions);
    expect(p.payer.store.funds()).toHaveLength(funds);
  });

  it('refuses a person in a browser with a line of plain text', async () => {
    // The page's form, from the address the test before took to its limit.
    const form = await fetch(`${p.base}fund`, {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded', ...from('203.0.113.7') },
      body: new URLSearchParams({ problem: w.problem, per_square: '5', budget: '15' }).toString(),
      redirect: 'manual',
    });
    expect([form.status, form.headers.get('content-type'), (await form.text()).trim()]).toEqual([
      429,
      'text/plain; charset=utf-8',
      'Too many funds asked for from one network address this hour.',
    ]);
    // The page itself, and a link to onboarding, each counted apart from the funds.
    w.clock.tick += HOUR;
    for (let i = 0; i < LIMITS.page.each; i++)
      expect((await fetch(`${p.base}fund?problem=${w.problem}`, { headers: from('203.0.113.9') })).status).toBe(200);
    const page = await fetch(`${p.base}fund?problem=${w.problem}`, { headers: from('203.0.113.9') });
    expect([page.status, (await page.text()).trim(), page.headers.get('retry-after')]).toEqual([
      429,
      'Too many reads of the page from one network address this hour.',
      '3600',
    ]);
    const token = 'a'.repeat(64);
    for (let i = 0; i < LIMITS.onboard.each; i++)
      expect((await fetch(`${p.base}onboard/${token}`, { headers: from('203.0.113.9') })).status).toBe(404);
    const link = await fetch(`${p.base}onboard/${token}`, { headers: from('203.0.113.9') });
    expect([link.status, (await link.text()).trim()]).toEqual([
      429,
      'Too many links followed from one network address this hour.',
    ]);
  });

  it("leaves the parameters, the plain lines and Stripe's events uncounted", async () => {
    for (let i = 0; i < LIMITS.page.each + 5; i++)
      expect((await fetch(p.base, { headers: from('203.0.113.9') })).status).toBe(200);
    expect((await fetch(`${p.base}funded`, { headers: from('203.0.113.9') })).status).toBe(200);
    expect((await call(p.base, 'stripe', { raw: '{}', headers: from('203.0.113.9') })).status).toBe(400);
  });
});

describe('the people made in a day (PAYER.md, People)', () => {
  let w: World;
  const stripe = fakeStripe();
  let p: Awaited<ReturnType<typeof payerIn>>;
  beforeAll(async () => {
    w = await world();
    p = await payerIn(w, stripe);
  });
  afterAll(async () => {
    await p.close();
    await w.close();
  });
  const bind = (n: number) =>
    bindStatement(p.payer, statement(key(100 + n), newCode(p.payer).code, { email: `worker${n}@example.org` }));

  it('makes no more people in a day than its limit, and no account at Stripe past it', async () => {
    for (let n = 0; n < PEOPLE_A_DAY; n++) await bind(n);
    expect(stripe.accounts.size).toBe(PEOPLE_A_DAY);
    await expect(bind(PEOPLE_A_DAY)).rejects.toMatchObject({
      status: 429,
      message: 'the payer has made as many people as it makes in a day',
    });
    expect(stripe.accounts.size).toBe(PEOPLE_A_DAY);
    // A root already bound still gets a new link, and a second root still binds to its person.
    const again = await bindStatement(p.payer, statement(key(100), newCode(p.payer).code));
    expect(again.roots).toHaveLength(1);
    // A day on, the payer makes people again.
    w.clock.tick += DAY + 1000;
    expect((await bind(PEOPLE_A_DAY)).roots).toHaveLength(1);
    expect(stripe.accounts.size).toBe(PEOPLE_A_DAY + 1);
  });
});
