/**
 * People (docs/PAYER.md, People), through the payer's routes: a code given and good for its minutes; a statement
 * signed by a new root with an email making a person and a connected account; the refusals of a statement for another
 * payer, a code used or past its time, a statement its root did not sign, a new root with no email, and a root bound
 * to another person; a second root bound to a person by its own signature and one of theirs; a statement from a root
 * already bound answering a new link; and the link sending its person to Stripe's onboarding, then to the Express
 * Dashboard once the account can take a transfer, and nowhere once its hour is past.
 */
import { signObject } from '@bitquilt/core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { CODE_MINUTES, LINK_MINUTES, keptAs } from '../src/people.js';
import { GONE_WORDS } from '../src/server.js';
import { addr, call, fakeStripe, key, PAYER, payerIn, statement, world, type World } from './helpers.js';

const A = key(1),
  A2 = key(11),
  B = key(2);

describe('people (PAYER.md, People)', () => {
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
  const code = async (): Promise<string> => (await call(p.base, 'code', { method: 'POST' })).body.code as string;

  it('gives a code good for its minutes, kept by its hash alone', async () => {
    const r = await call(p.base, 'code', { method: 'POST' });
    expect(r.status).toBe(201);
    expect(r.body.code).toMatch(/^[0-9a-f]{32}$/);
    expect(Date.parse(r.body.until as string) - w.clock.tick).toBe(CODE_MINUTES * 60_000);
    const rows = p.payer.store.db.prepare('select hash from codes').all() as { hash: string }[];
    expect(rows.map((x) => x.hash)).toContain(keptAs(r.body.code as string));
    expect(rows.map((x) => x.hash)).not.toContain(r.body.code);
  });

  it('refuses a statement for another payer, with a code used or past, unsigned by its root, or with no email', async () => {
    const refused = async (body: unknown) => (await call(p.base, 'payee', { body })).body.error;
    const c = await code();
    const other = { ...statement(A, c, { email: 'a@example.org' }), payer: addr(key(7)) };
    expect(await refused({ ...other, sig: signObject(other, A) })).toBe('the statement names another payer');
    expect(await refused(statement(A, 'f'.repeat(32), { email: 'a@example.org' }))).toBe(
      'the code is not one this payer gave, or its time is past',
    );
    const forged = statement(B, c, { email: 'a@example.org' });
    expect(await refused({ ...forged, root: addr(A) })).toBe('the statement is not signed by its root');
    expect(await refused(statement(A, c))).toBe('email: the address Stripe writes to, for a root new to this payer');
    const late = await code();
    w.clock.tick += (CODE_MINUTES + 1) * 60_000;
    expect(await refused(statement(A, late, { email: 'a@example.org' }))).toBe(
      'the code is not one this payer gave, or its time is past',
    );
    expect(stripe.accounts.size).toBe(0);
  });

  let link: string;
  it('makes a person and a connected account from a new root, and takes the code once', async () => {
    const c = await code();
    const r = await call(p.base, 'payee', { body: statement(A, c, { email: 'A@Example.org' }) });
    expect(r.status, r.text).toBe(201);
    expect(r.body.roots).toEqual([addr(A).toLowerCase()]);
    link = r.body.link as string;
    expect(link).toMatch(/^http:\/\/payer\.test\/onboard\/[0-9a-f]{64}$/);
    expect([...stripe.accounts.values()]).toMatchObject([{ email: 'a@example.org' }]);
    expect((await call(p.base, 'payee', { body: statement(A, c, { email: 'a@example.org' }) })).body.error).toBe(
      'the code is not one this payer gave, or its time is past',
    );
    expect(stripe.accounts.size).toBe(1);
  });

  it("binds a second root to a person by its signature and one of theirs, and refuses another person's root", async () => {
    const c = await code();
    const s = { payer: addr(PAYER), code: c, root: addr(A2), with: addr(A) };
    const both = { ...s, sig: signObject(s, A2), sig_to: signObject(s, A) };
    const r = await call(p.base, 'payee', { body: both });
    expect(r.status, r.text).toBe(201);
    expect(r.body.roots).toEqual([addr(A).toLowerCase(), addr(A2).toLowerCase()]);
    expect(stripe.accounts.size).toBe(1);
    await call(p.base, 'payee', { body: statement(B, await code(), { email: 'b@example.org' }) });
    const c2 = await code();
    const steal = { payer: addr(PAYER), code: c2, root: addr(B), with: addr(A) };
    const r2 = await call(p.base, 'payee', {
      body: { ...steal, sig: signObject(steal, B), sig_to: signObject(steal, A) },
    });
    expect(r2.body.error).toBe('the root is bound to another person');
    const lone = { payer: addr(PAYER), code: c2, root: addr(key(12)), with: addr(A) };
    const r3 = await call(p.base, 'payee', {
      body: { ...lone, sig: signObject(lone, key(12)), sig_to: signObject(lone, B) },
    });
    expect(r3.body.error).toBe('sig_to is not signed by the root named in with');
  });

  it("sends a link's person to onboarding, then to the Express Dashboard, and nowhere once its hour is past", async () => {
    const path = new URL(link).pathname.slice(1);
    const first = await call(p.base, path);
    expect(first.status).toBe(303);
    expect(first.location).toMatch(/^https:\/\/connect\.stripe\.test\/onboarding\//);
    const account = [...stripe.accounts].find(([, a]) => a.email === 'a@example.org')![0];
    stripe.activate(account);
    const after = await call(p.base, path);
    expect(after.location).toMatch(/^https:\/\/connect\.stripe\.test\/dashboard\//);
    expect(p.payer.store.personOf(addr(A))?.active_since).not.toBeNull();
    const again = await call(p.base, 'payee', { body: statement(A2, await code()) });
    expect(again.status).toBe(201);
    w.clock.tick += (LINK_MINUTES + 1) * 60_000;
    const gone = await call(p.base, path);
    expect(gone.status).toBe(404);
    expect(gone.text.trim()).toBe(GONE_WORDS);
    expect((await call(p.base, new URL(again.body.link as string).pathname.slice(1))).status).toBe(404);
  });
});
