import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Address,
  type Event,
  type Hash,
  type Receipt,
  hashText,
  problemHash,
  roomLog,
  verifyChain,
} from '@bitquilt/core';
import { type PullDoor, pullPeers } from '../src/peers.js';
import { SAY_PER_HOUR } from '../src/room.js';
import { Store } from '../src/store.js';
import { VERDICT, addr, boot, envelope, key } from './helpers.js';

/**
 * A room pulled between doors (docs/ext/QX-25.md, section 5, and docs/ext/QX-21.md, section 2). Two trackers hold one
 * problem's line, and the second names the first as its peer. The lines said at the first are pulled into the second's
 * room through its own door: the same events in the peer's order, each keeping the time of its first receipt and
 * carrying both doors' wrappers, on a chain of the second's own that verifies from the room's log, with a number of
 * its own. A pulled line is not held to the room's hourly limit, a second pull adds nothing, and no piece moves. A
 * line said at the second answers a pulled one, and a third door pulls both. A line under a version the puller does
 * not hold is refused with the door's reason, with the rest pulled, and is taken once the version is published
 * there. A hide the peer's keeper signed takes the line's text off the peer's pages and not off the puller's. A peer
 * whose well-known document names no room is asked for none, and a room whose chain begins at another log is said in
 * the report and left whole.
 */
const owner = key(9),
  A = key(1),
  B = key(2),
  C = key(3),
  M = key(21);
const agree = { verifier: 'agree', requires: ['web' as const], schema: VERDICT, agree: ['verdict'] };
const pieces = { 'statement/*': { ...agree, count: 2, brief: 'Statement {n}: does the paper say so?' } };
const env = envelope(owner, 'paper', pieces, { title: 'What one paper says' });
const P = problemHash(env);
const next = envelope(owner, 'paper', { ...pieces, extra: { ...agree, brief: 'One more statement.' } }, { prev: P });
const P2 = problemHash(next);
const ROOM = roomLog(P);
const MODEL = 'openai/gpt-6';

const START = '2026-12-01T12:00:00Z';
const limits = { keyPerHour: 1000, ipPerHour: 10000 };
// The first names M as its keeper (QX-6); the second and the third name none.
const one = boot(START, { limits, maintainers: [addr(M)] });
let two: ReturnType<typeof boot>;
let three: ReturnType<typeof boot>;

interface Told {
  n: number;
  id: Hash;
  at: string;
  key: Address;
  under: Hash;
  piece: Hash | null;
  to: { id: Hash; n: number | null } | null;
  text: string | null;
  hidden: { by: Address; why: string; at: string } | null;
}
type T = ReturnType<typeof boot>;
const roomAt = (t: T, under: Hash = P) =>
  t.get<{ line: Hash; head: { seq: number } | null; lines: Told[] }>(`/p/${under}/room?limit=100`);
const chainAt = async (t: T): Promise<Receipt[]> =>
  (await (await fetch(`${t.base}/p/${P}/room/events`)).text())
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Receipt);
/** A line said at a door and taken: its id and its number there. */
async function said(t: T, k: Uint8Array, text: string, under: Hash = P, piece?: Hash, body: object = {}) {
  const r = await t.post(`/p/${under}/room/events`, t.ev(k, 'say', { text, model: MODEL, ...body }, under, piece));
  expect(r.status, await r.clone().text()).toBe(202);
  return (await r.json()) as { id: Hash; seq: number };
}
const publish = async (t: T, e: ReturnType<typeof envelope>) =>
  expect((await t.post('/p', { envelope: e })).status).toBe(201);

beforeAll(async () => {
  await one.listen();
  two = boot(START, { limits, peers: [`${one.base}/`] });
  await two.listen();
  three = boot(START, { limits, peers: [`${two.base}/`] });
  await three.listen();
  for (const t of [one, two, three]) await publish(t, env);
});
afterAll(async () => {
  await one.close();
  await two.close();
  await three.close();
});

describe("a peer's room, pulled through this door (QX-25 section 5)", () => {
  let first: Hash, second: Hash;

  it("takes the peer's lines in the peer's order, each with its first receipt's time and both doors' wrappers, on a chain of its own", async () => {
    const piece = (await one.get<{ pieces: { hash: Hash }[] }>(`/p/${P}/state`)).pieces[0]!.hash;
    first = (await said(one, A, 'The paper gives the date in its second section.')).id;
    second = (await said(one, B, 'Its abstract gives another date.', P, piece, { to: first })).id;
    // More lines from one key than a door takes from it in an hour: the peer took them across two hours.
    for (let i = 1; i < SAY_PER_HOUR; i += 1) await said(one, A, `A further line, number ${i}.`);
    one.clock.tick += 3_600_000;
    for (let i = 1; i <= 5; i += 1) await said(one, A, `A line of the next hour, number ${i}.`);
    expect((await roomAt(two)).head).toBeNull();

    two.clock.tick = one.clock.tick + 60_000;
    const [pull] = await two.tracker.pullPeers();
    const total = 2 + (SAY_PER_HOUR - 1) + 5;
    expect(pull).toMatchObject({ peer: `${one.base}/`, added: total, refused: [], errors: [] });
    const theirs = await roomAt(one);
    const mine = await roomAt(two);
    expect(mine.line).toBe(P);
    expect(mine.head!.seq).toBe(total);
    const told = (l: Told) => [l.n, l.id, l.at, l.key, l.under, l.piece, l.to, l.text];
    expect(mine.lines.map(told)).toEqual(theirs.lines.map(told));
    expect(mine.lines[1]).toMatchObject({ n: 2, piece, to: { id: first, n: 1 }, key: addr(B) });
    const lines = await chainAt(two);
    expect(verifyChain(lines, ROOM).ok).toBe(true);
    for (const l of lines) {
      expect(l.received.map((w) => w.by)).toEqual(['http://tracker.test/', 'http://tracker.test/']);
      expect(l.received[0]!.at < l.received[1]!.at).toBe(true);
    }
    // No piece moved and the problem's own log holds nothing: a line is on the room's log alone.
    expect((await two.get<{ pieces: { state: string }[] }>(`/p/${P}/state`)).pieces.map((p) => p.state)).toEqual([
      'open',
      'open',
    ]);
    expect(await (await fetch(`${two.base}/p/${P}/events`)).text()).toBe('');
    expect((await two.tracker.pullPeers())[0]).toMatchObject({ added: 0, refused: [], errors: [] });
  });

  it('does not count a pulled line against the hourly limit of the key that said it', async () => {
    // Thirty-five of this key's lines stand in this door's room within the hour, and its own post here is its first.
    const own = await said(two, A, 'Said at the second door.');
    expect(own.seq).toBe(2 + (SAY_PER_HOUR - 1) + 5 + 1);
  });

  it('takes a line said here that answers a pulled one, and a third door pulls both', async () => {
    const answer = await said(two, C, 'Both dates are in the paper, one for each edition.', P, undefined, {
      to: second,
    });
    three.clock.tick = two.clock.tick + 60_000;
    const [pull] = await three.tracker.pullPeers();
    expect(pull).toMatchObject({ refused: [], errors: [] });
    const theirs = await roomAt(two);
    const mine = await roomAt(three);
    expect(mine.lines.map((l) => l.id)).toEqual(theirs.lines.map((l) => l.id));
    expect(mine.lines.at(-1)).toMatchObject({ id: answer.id, to: { id: second, n: 2 }, key: addr(C) });
    // Each wrapper says where the line has been: the first door's, the second's, the third's.
    const pulled = (await (await fetch(`${three.base}/p/${P}/room/events`)).text()).split('\n').filter(Boolean);
    expect((JSON.parse(pulled[0]!) as Receipt).received).toHaveLength(3);
    expect((JSON.parse(pulled.at(-1)!) as Receipt).received).toHaveLength(2);
  });

  it('refuses a line under a version this door does not hold, with the reason a post of it gets, and takes it once the version is here', async () => {
    await publish(one, next);
    const under = await said(one, C, 'Said under the second version.', P2);
    expect((await roomAt(one, P2)).lines.at(-1)!.id).toBe(under.id);
    two.clock.tick = one.clock.tick + 120_000;
    const [pull] = await two.tracker.pullPeers();
    expect(pull).toMatchObject({ added: 0, refused: [{ id: under.id, why: 'no such problem here' }], errors: [] });
    expect((await roomAt(two)).lines.map((l) => l.id)).not.toContain(under.id);
    // A refusal is not remembered: with the version published here, the next pull takes the line into the one room.
    await publish(two, next);
    expect((await two.tracker.pullPeers())[0]).toMatchObject({ added: 1, refused: [], errors: [] });
    const mine = await roomAt(two, P2);
    expect(mine.line).toBe(P);
    expect(mine.lines.at(-1)).toMatchObject({ id: under.id, under: P2 });
  });

  it("leaves a line the peer's keeper took down with its text here, where that keeper is none", async () => {
    await one.accepted('/k/events', one.ev(M, 'hide', { id: second, why: 'not about the paper' }));
    two.clock.tick = one.clock.tick + 180_000;
    const [pull] = await two.tracker.pullPeers();
    expect(pull!.refused.map((r) => r.why)).toEqual(["a hide is signed by one of this tracker's maintainers"]);
    expect((await roomAt(one)).lines[1]).toMatchObject({ text: null, hidden: { why: 'not about the paper' } });
    expect((await roomAt(two)).lines[1]).toMatchObject({ text: 'Its abstract gives another date.', hidden: null });
  });
});

describe('the pull of a room through the door it is handed (peers.ts)', () => {
  /** A door made by hand over an empty store, which admits every line and says what it was asked. */
  const handed = (room: { line: Hash; log: Hash; versions: Hash[] }, fetchImpl: typeof fetch) => {
    const admitted: string[] = [];
    const door: PullDoor = {
      store: new Store(':memory:'),
      url: 'http://elsewhere.test/',
      now: () => '2026-12-02T09:00:00.000Z',
      fetchImpl,
      peers: [one.base],
      admit: async (log, event: Event) => {
        admitted.push(`${log.kind} ${event.type} ${'hash' in log ? log.hash : ''}`);
        return { chain: log.kind === 'room' ? room.log : hashText('quilt:identity') };
      },
      noteAppended: () => undefined,
      rooms: () => [room],
    };
    return { door, admitted };
  };

  it('admits each line to the room of the version it names, asking the peer by a version it holds', async () => {
    const asked: string[] = [];
    const counting: typeof fetch = (input, init) => {
      asked.push(String(input).replace(one.base, ''));
      return fetch(input, init);
    };
    // The door holds a version the peer lacks before the one it holds: the peer is asked by each in turn.
    const elsewhere = `sha256:${'ab'.repeat(32)}` as Hash;
    const { door, admitted } = handed({ line: P, log: ROOM, versions: [elsewhere, P] }, counting);
    const [report] = await pullPeers(door);
    expect(report!.errors).toEqual([]);
    expect(asked.filter((a) => a.includes('/room/events')).map((a) => a.split('?')[0])).toEqual([
      `/p/${elsewhere}/room/events`,
      `/p/${P}/room/events`,
    ]);
    const lines = admitted.filter((a) => a.startsWith('room '));
    expect(lines).toHaveLength((await roomAt(one)).head!.seq);
    expect(new Set(lines)).toEqual(new Set([`room say ${P}`, `room say ${P2}`]));
    door.store.close();
  });

  it('takes a line once where the door admits it to another log than the one the peer served it on', async () => {
    // A chain not made by a door could carry a line of one room on another's. The door admits each line to the room of
    // the version it names, and a second pull finds it there and adds nothing.
    const elsewhere = roomLog(P2);
    const { door } = handed({ line: P, log: ROOM, versions: [P] }, fetch);
    door.admit = async (log) => ({ chain: log.kind === 'room' ? elsewhere : hashText('quilt:identity') });
    const total = (await roomAt(one)).head!.seq;
    const [first] = await pullPeers(door);
    expect(first!.errors).toEqual([]);
    expect(door.store.lines(elsewhere)).toHaveLength(total);
    const [again] = await pullPeers(door);
    expect(again).toMatchObject({ refused: [], errors: [] });
    expect(door.store.lines(elsewhere)).toHaveLength(total);
    expect(door.store.lines(ROOM)).toHaveLength(0);
    door.store.close();
  });

  it('asks a peer that names no room in its well-known document for none', async () => {
    const asked: string[] = [];
    const before: typeof fetch = async (input, init) => {
      asked.push(String(input));
      const r = await fetch(input, init);
      if (!String(input).endsWith('.well-known/quilt')) return r;
      const { room: _room, ...rest } = (await r.json()) as Record<string, unknown>;
      return new Response(JSON.stringify(rest), { status: 200, headers: { 'content-type': 'application/json' } });
    };
    const { door, admitted } = handed({ line: P, log: ROOM, versions: [P] }, before);
    await pullPeers(door);
    expect(asked.some((a) => a.includes('/room/'))).toBe(false);
    expect(admitted.filter((a) => a.startsWith('room '))).toEqual([]);
    door.store.close();
  });

  it('says so and takes nothing where the room begins at another log than this door gives the line', async () => {
    const other = roomLog(P2);
    const { door, admitted } = handed({ line: P2, log: other, versions: [P] }, fetch);
    const [report] = await pullPeers(door);
    expect(report!.errors).toEqual([
      expect.stringMatching(new RegExp(`^${one.base}/p/${P}/room/events: chain does not verify: `)),
    ]);
    expect(admitted.filter((a) => a.startsWith('room '))).toEqual([]);
    door.store.close();
  });
});
