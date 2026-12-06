/**
 * A hosted address bound at the payer (docs/PAYER.md, People; QX-27 section 5), through the on-ramp's own route and
 * the reference payer's routes, with a door to Stripe that makes an account and nothing more: the sheet at an address
 * says what its root earned, whether the tracker names an address for its payer, and whether the key held here is the
 * root; `/mcp/<token>/payee` signs the statement with the key the on-ramp holds, so a new root is bound with the email
 * Stripe writes to and a root already bound gets a new link; the payer's refusals come back in its own words; an
 * address whose key signs for a root held elsewhere is refused before anything is sent; the route is held to its
 * hourly limit for each address; and a tracker that names no address, or keeps no pay, binds nothing. Then the sheet
 * page: its form posts the binding, and the payer's link is a link only where it is a web address.
 */
import type { Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { type Address, addressOf, signEvent } from '@bitquilt/core';
import { PayerStore, type StripeDoor, listen, payerOf } from '@bitquilt/payer';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SHEET_PAGE } from '../src/sheet-page.js';
import { type OpenDoor, openDoor, quiltOver } from './helpers.js';

const secret = (n: number): Uint8Array => Uint8Array.from(Buffer.from(n.toString(16).padStart(64, '0'), 'hex'));
const payerKey = secret(8);
const params = { payer: addressOf(payerKey), currency: 'usd' as const, unit: 'cent' as const };

type Sheet = {
  pay: null | {
    tracker: string;
    root: string;
    earned: number;
    pending: number;
    paid: number;
    held: number;
    why: string | null;
    reason: string | null;
    due: number;
    binds: boolean;
    own: boolean;
    payer: string;
    url: string | null;
  };
};

let door: OpenDoor;
let payerServer: Server;
let payerBase: string;
const accounts: { person: string; email: string }[] = [];

const join = async (at: OpenDoor = door): Promise<{ address: Address; url: string }> =>
  (await (await fetch(`${at.base}join`, { method: 'POST' })).json()) as { address: Address; url: string };
const post = (url: string, body: unknown) =>
  fetch(url, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) });
const sheet = async (url: string): Promise<Sheet> => (await (await fetch(`${url}/sheet`)).json()) as Sheet;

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
  door = await openDoor({ tracker: { pay: { ...params, url: payerBase } } });
  // A tracker that holds no problem folds no root, so the door holds one before a delegate is asked after.
  const held = await quiltOver(door.base, 0x09).publish({
    title: 'A problem held',
    done_when: 'Done.',
    slug: 'held',
    pieces: {
      one: {
        verifier: 'agree',
        brief: 'Say one.',
        schema: { type: 'object', additionalProperties: false, required: ['n'], properties: { n: { enum: ['one'] } } },
      },
    },
  });
  expect(held.posted).toHaveLength(1);
});
afterAll(async () => {
  await new Promise<void>((done) => door.server.close(() => done()));
  await new Promise<void>((done) => payerServer.close(() => done()));
});

describe('a hosted address bound at the payer (PAYER.md, People)', () => {
  it('says on the sheet what the root earned, that the payer has an address, and that the key here is the root', async () => {
    const me = await join();
    expect((await sheet(me.url)).pay).toEqual({
      ...{ tracker: door.base, root: me.address, earned: 0, pending: 0, paid: 0, held: 0, why: null, due: 0 },
      ...{ reason: null, binds: true, own: true, payer: params.payer, url: payerBase },
    });
  });

  it('signs the statement with the key it holds: a new root bound with an email, then a new link for it', async () => {
    const me = await join();
    const made = accounts.length;
    const first = await post(`${me.url}/payee`, { email: ' Person@Example.org ' });
    const bound = (await first.json()) as { payer: string; url: string; link: string; until: string; roots: string[] };
    expect(first.status).toBe(200);
    expect(bound).toMatchObject({ payer: params.payer, url: payerBase, roots: [me.address] });
    expect(bound.link).toMatch(/^http:\/\/payer\.test\/onboard\/[0-9a-f]{64}$/);
    expect(accounts.slice(made)).toEqual([{ person: expect.any(String), email: 'person@example.org' }]);
    // Bound, it needs no email, and no second account is made.
    const again = await post(`${me.url}/payee`, {});
    const linked = (await again.json()) as { link: string; roots: string[] };
    expect([again.status, linked.roots]).toEqual([200, [me.address]]);
    expect(linked.link).not.toBe(bound.link);
    expect(accounts).toHaveLength(made + 1);
  });

  it("answers the payer's refusal in its own words, and a body that is no binding", async () => {
    const me = await join();
    const none = await post(`${me.url}/payee`, {});
    expect([none.status, await none.json()]).toEqual([
      400,
      { error: 'the payer refused: email: the address Stripe writes to, for a root new to this payer' },
    ]);
    const wrong = await post(`${me.url}/payee`, { email: 7 });
    expect(wrong.status).toBe(400);
    expect(((await wrong.json()) as { error: string }).error).toMatch(/^a binding is \{ "email"/);
    expect((await fetch(`${me.url}/payee`)).status).toBe(405);
    expect((await post(`${door.base}mcp/${'0'.repeat(64)}/payee`, {})).status).toBe(404);
  });

  it('refuses an address whose key signs for a root held elsewhere, and says so on its sheet', async () => {
    const me = await join();
    // The person's own root delegates to the address's key, as the phone app's root does.
    const root = secret(41);
    const delegate = signEvent(
      {
        quilt: 1,
        type: 'delegate',
        key: addressOf(root),
        ts: new Date().toISOString(),
        body: { to: me.address, scope: ['claim', 'commit', 'reveal', 'name'], expires: '2036-01-01T00:00:00.000Z' },
      },
      root,
    );
    expect((await post(`${door.base}k/events`, delegate)).status).toBeLessThan(300);
    expect((await sheet(me.url)).pay).toMatchObject({ root: addressOf(root), binds: true, own: false });
    const made = accounts.length;
    const r = await post(`${me.url}/payee`, { email: 'person@example.org' });
    expect([r.status, await r.json()]).toEqual([
      400,
      {
        error: `this key counts for the root ${addressOf(root)}, and the payer binds a root by that root's own signature`,
      },
    ]);
    expect(accounts).toHaveLength(made);
  });

  it('holds an address to its hourly limit of bindings', async () => {
    const me = await join();
    expect((await post(`${me.url}/payee`, { email: 'limit@example.org' })).status).toBe(200);
    for (let i = 1; i < 12; i++) expect((await post(`${me.url}/payee`, {})).status).toBe(200);
    const over = await post(`${me.url}/payee`, {});
    expect([over.status, await over.json()]).toEqual([
      429,
      { error: "over the hour's limit for binding from this address" },
    ]);
    // Another address is not held by it.
    const other = await join();
    expect((await post(`${other.url}/payee`, { email: 'other@example.org' })).status).toBe(200);
  });

  it('binds nothing where the tracker names no address for its payer, or keeps no pay', async () => {
    const unaddressed = await openDoor({ tracker: { pay: params } });
    const plain = await openDoor();
    try {
      const a = await join(unaddressed);
      expect((await sheet(a.url)).pay).toMatchObject({ binds: false, own: true, payer: params.payer, url: null });
      const r = await post(`${a.url}/payee`, { email: 'person@example.org' });
      expect(r.status).toBe(400);
      expect(((await r.json()) as { error: string }).error).toContain(
        'no tracker of this client names a payer with an address to bind a root at',
      );
      const b = await join(plain);
      expect((await sheet(b.url)).pay).toBeNull();
      expect((await post(`${b.url}/payee`, { email: 'person@example.org' })).status).toBe(400);
    } finally {
      await new Promise<void>((done) => unaddressed.server.close(() => done()));
      await new Promise<void>((done) => plain.server.close(() => done()));
    }
  });
});

describe("the sheet page's pay (AGENTS.md, rule 6)", () => {
  const pay = SHEET_PAGE.slice(SHEET_PAGE.indexOf('var dollars = function'), SHEET_PAGE.indexOf('var last = null;'));

  it("posts the binding to the address and shows the payer's link only as a web address, all of it as text", () => {
    expect(pay).toContain("location.pathname.replace(/\\/+$/, '') + '/payee'");
    expect(pay).toContain("typeof a.j.link !== 'string' || !/^https?:\\/\\//.test(a.j.link)");
    expect(pay).toContain('link.href = a.j.link');
    expect(pay).toContain("link.rel = 'noopener'");
    expect(pay).toContain('ev.preventDefault()');
    expect(SHEET_PAGE).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
    // The form is shown only where the payer has an address and the key held here is the root.
    expect(pay).toContain('payForm.hidden = !(p.binds && p.own)');
  });
});
