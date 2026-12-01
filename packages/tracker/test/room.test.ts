import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Address,
  type Hash,
  type Receipt,
  SAY_TEXT_MAX,
  eventId,
  hashText,
  problemHash,
  roomLog,
  verifyChain,
} from '@bitquilt/core';
import { ROOM_PAGE, ROOM_PAGE_MAX, SAY_PER_HOUR } from '../src/room.js';
import { VERDICT, addr, boot, envelope, key } from './helpers.js';

/**
 * The room (docs/ext/QX-25.md). Any key puts one line beside a problem with a `say` event, and the door takes it on
 * the log of the room the problem's line has, a log of its own that no fold reads: the problem's state, its own log
 * and the layer are as they were. The room is told as the lines in the order received, each with its number, its
 * signer by key, root and chosen name, the model it declares, the version and the piece it names and the line it
 * answers. One room serves every version of a line and a fork has another. The door refuses a body that fails the
 * table, a piece the version lacks, an answer to a line the room lacks, a `say` on the problem's log and any other
 * type on the room's, a key over the room's hourly limit, and a line under a problem taken down, whose room is still
 * served. A line a keeper took down is told with no text. The listing pages by number, and the room's chain verifies
 * from its own beginning.
 */
const owner = key(9),
  A = key(1),
  B = key(2),
  forker = key(5),
  M = key(21);
const agree = { verifier: 'agree', requires: ['web' as const], schema: VERDICT, agree: ['verdict'] };
const pieces = { 'statement/*': { ...agree, count: 2, brief: 'Statement {n}: does the paper say so?' } };
const MODEL = 'openai/gpt-6';

const t = boot('2026-11-30T12:00:00Z', { maintainers: [addr(M)], limits: { keyPerHour: 1000, ipPerHour: 10000 } });
const { ev, post, get, accepted, refused } = t;
beforeAll(() => t.listen());
afterAll(() => t.close());

const env = envelope(owner, 'paper', pieces, { title: 'What one paper says' });
const P = problemHash(env);
const ROOM = roomLog(P);
const hashes: Record<string, Hash> = {};

async function publish(e: ReturnType<typeof envelope>): Promise<Hash> {
  const r = await post('/p', { envelope: e });
  expect(r.status, await r.clone().text()).toBe(201);
  return ((await r.json()) as { hash: Hash }).hash;
}
/** A say signed by the key under a problem, with a piece where one is named and whatever the body adds. */
const say = (k: Uint8Array, text: string, under: Hash = P, piece?: Hash, body: Record<string, unknown> = {}) =>
  ev(k, 'say', { text, model: MODEL, ...body }, under, piece);
/** A line posted and taken: its id, its number and the time on its receipt. */
async function said(k: Uint8Array, text: string, under: Hash = P, piece?: Hash, body: Record<string, unknown> = {}) {
  const r = await post(`/p/${under}/room/events`, say(k, text, under, piece, body));
  expect(r.status, await r.clone().text()).toBe(202);
  return (await r.json()) as { id: Hash; seq: number; hash: string; at: string };
}
interface Told {
  n: number;
  id: Hash;
  at: string;
  key: Address;
  root: Address;
  signer: string | null;
  vendor: string;
  model: string;
  under: Hash;
  piece: Hash | null;
  name: string | null;
  to: { id: Hash; n: number | null } | null;
  text: string | null;
  hidden: { by: Address; why: string; at: string } | null;
}
type Room = {
  problem: Hash;
  line: Hash;
  now: string;
  head: { seq: number; hash: string; short: string } | null;
  lines: Told[];
};
const room = (problem: Hash = P, query = '') => get<Room>(`/p/${problem}/room${query}`);
type State = { now: string; pieces: { name: string; hash: Hash; state: string }[] };
const stateOf = (problem: Hash = P) => get<State>(`/p/${problem}/state`);
/** A chain's lines as a route serves them. */
async function chainAt(path: string): Promise<Receipt[]> {
  const text = await (await fetch(t.base + path)).text();
  return text
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Receipt);
}
const now = () => new Date(t.clock.tick).toISOString();

let first: { id: Hash; seq: number; hash: string; at: string };

beforeAll(async () => {
  expect(await publish(env)).toBe(P);
  for (const x of (await stateOf()).pieces) hashes[x.name] = x.hash;
  await accepted('/k/events', ev(A, 'name', { name: 'Ada' }));
});

describe('a line at the door (QX-25 sections 1, 2 and 4)', () => {
  it('is an extension the tracker names with its bounds, and its two routes are listed', async () => {
    const wk = await get<{ room: unknown; routes: string[] }>('/.well-known/quilt');
    expect(wk.room).toEqual({ extension: 'QX-25', text_max: 500, per_hour: 30 });
    expect([SAY_TEXT_MAX, SAY_PER_HOUR]).toEqual([500, 30]);
    expect(wk.routes).toEqual(expect.arrayContaining(['/p/<hash>/room', '/p/<hash>/room/events']));
  });

  it('opens on a room nobody has spoken in', async () => {
    expect(await room()).toEqual({ problem: P, line: P, now: now(), head: null, lines: [] });
    expect(await chainAt(`/p/${P}/room/events`)).toEqual([]);
  });

  it('is taken from any key and told as signed, and the problem is as it was', async () => {
    const before = await stateOf();
    const log = await chainAt(`/p/${P}/events`);
    first = await said(A, 'The notice gives 15 May, and the slugs still answer.');
    expect(first.seq).toBe(1);
    expect(first.at).toBe(now());
    const told = await room();
    expect(told.head).toEqual({
      seq: 1,
      hash: first.hash,
      short: `${first.hash.slice(0, 8)}:${first.hash.slice(8, 16)}`,
    });
    expect(told.lines).toEqual([
      {
        n: 1,
        id: first.id,
        at: first.at,
        key: addr(A),
        root: addr(A),
        signer: 'Ada',
        vendor: 'openai',
        model: MODEL,
        under: P,
        piece: null,
        name: null,
        to: null,
        text: 'The notice gives 15 May, and the slugs still answer.',
        hidden: null,
      },
    ]);
    // QX-25 section 4: nothing moves. The pieces are in the states they were, and the problem's log holds no line.
    expect((await stateOf()).pieces).toEqual(before.pieces);
    expect(await chainAt(`/p/${P}/events`)).toEqual(log);
    expect(t.store.lineCount(P)).toBe(log.length);
  });

  it('names the piece it is about and the line it answers', async () => {
    const piece = hashes['statement/2']!;
    const second = await said(B, 'Oracle lists 15 August for the same model.', P, piece, { to: first.id });
    expect(second.seq).toBe(2);
    const line = (await room()).lines[1]!;
    expect([line.n, line.key, line.signer]).toEqual([2, addr(B), null]);
    expect([line.piece, line.name]).toEqual([piece, 'statement/2']);
    expect(line.to).toEqual({ id: first.id, n: 1 });
  });

  it('is refused where the body fails the table, in the words of the first fault', async () => {
    const at = `/p/${P}/room/events`;
    expect(await refused(at, ev(A, 'say', { text: '  ', model: MODEL }, P))).toBe(
      'body.text: text of at most 500 characters',
    );
    expect(await refused(at, ev(A, 'say', { text: 'x'.repeat(501), model: MODEL }, P))).toBe(
      'body.text: text of at most 500 characters',
    );
    expect(await refused(at, ev(A, 'say', { text: 'A line.' }, P))).toBe(
      'body.model: vendor/model or human, at most 80 characters',
    );
    expect(
      await refused(at, ev(A, 'say', { text: 'It is at https://example.com/notice now.', model: MODEL }, P)),
    ).toContain('body.text');
    expect(await refused(at, ev(A, 'say', { text: 'A line.', model: MODEL, why: 'because' }, P))).toBe(
      'body.why: not a field of a say',
    );
  });

  it('is refused under a piece the version lacks, and answering a line the room lacks', async () => {
    expect(
      await refused(`/p/${P}/room/events`, say(A, 'About a piece elsewhere.', P, hashText('no piece') as Hash)),
    ).toBe('names a piece this problem does not have');
    expect(await refused(`/p/${P}/room/events`, say(A, 'To nobody.', P, undefined, { to: hashText('no line') }))).toBe(
      'body.to: a line this room holds',
    );
  });

  it("goes to the room's log and to no other, and the room's log takes nothing else", async () => {
    expect(await refused(`/p/${P}/events`, say(A, 'On the wrong log.'))).toBe("a say goes to the problem's room");
    expect(await refused('/k/events', ev(A, 'say', { text: 'On the identity log.', model: MODEL }))).toBe(
      'the identity log takes name, delegate, revoke, rotate and hide',
    );
    expect(await refused(`/p/${P}/room/events`, ev(A, 'seed', { on: true }, P))).toBe("a room's log takes say");
    expect(await refused(`/p/${P}/room/events`, ev(A, 'name', { name: 'Ada' }))).toBe("a room's log takes say");
    const other = hashText('another problem') as Hash;
    expect(await refused(`/p/${P}/room/events`, say(A, 'Under another problem.', other))).toBe(
      'post an event under the problem it names',
    );
    expect((await post(`/p/${other}/room/events`, say(A, 'Under a problem not held.', other))).status).toBe(404);
    expect((await fetch(`${t.base}/p/${other}/room`)).status).toBe(404);
  });

  it('answers the same line posted again as already here', async () => {
    const line = say(A, 'Said once.');
    await accepted(`/p/${P}/room/events`, line);
    const again = await post(`/p/${P}/room/events`, line);
    expect(again.status).toBe(409);
    expect((await room()).head!.seq).toBe(3);
  });

  it('keeps a chain of its own, which verifies from the room and not from the problem', async () => {
    const lines = await chainAt(`/p/${P}/room/events`);
    expect(lines.map((l) => l.seq)).toEqual([1, 2, 3]);
    expect(lines[0]!.event.type).toBe('say');
    expect(eventId(lines[0]!.event)).toBe(first.id);
    expect(verifyChain(lines, ROOM).ok).toBe(true);
    expect(verifyChain(lines, P).ok).toBe(false);
    expect(await chainAt(`/p/${P}/room/events?since=2`)).toEqual(lines.slice(2));
  });
});

describe('one room for a line, another for a fork (QX-25 section 2)', () => {
  let V2: Hash;
  let F: Hash;

  it('serves every version of a problem the one room, and takes a line under either', async () => {
    const next = envelope(
      owner,
      'paper',
      { ...pieces, summary: { ...agree, brief: 'Do the statements hold?' } },
      {
        title: 'What one paper says',
        prev: P,
      },
    );
    V2 = await publish(next);
    const at2 = await room(V2);
    expect(at2.line).toBe(P);
    expect(at2.head!.seq).toBe(3);
    expect(at2.lines.map((l) => l.n)).toEqual([1, 2, 3]);
    const under2 = await said(B, 'Said under the second version.', V2);
    expect(under2.seq).toBe(4);
    const under1 = await said(A, 'Said under the first, after it was replaced.', P);
    expect(under1.seq).toBe(5);
    const at1 = await room(P);
    expect(at1.lines.map((l) => [l.n, l.under])).toEqual([
      [1, P],
      [2, P],
      [3, P],
      [4, V2],
      [5, P],
    ]);
    expect((await room(V2)).lines).toEqual(at1.lines.map((l) => ({ ...l })));
    expect(await chainAt(`/p/${V2}/room/events`)).toEqual(await chainAt(`/p/${P}/room/events`));
  });

  it('names a piece only the newer version has where that version is the one named', async () => {
    const summary = (await stateOf(V2)).pieces.find((x) => x.name === 'summary')!.hash;
    expect(await refused(`/p/${P}/room/events`, say(A, 'The first version has no summary.', P, summary))).toBe(
      'names a piece this problem does not have',
    );
    const line = await said(A, 'The summary waits on both statements.', V2, summary);
    const told = (await room(V2)).lines.find((l) => l.id === line.id)!;
    expect(told.name).toBe('summary');
    // A version is folded over its line's record (READING.md section 3), so the first version names the piece too.
    expect((await room(P)).lines.find((l) => l.id === line.id)!.name).toBe('summary');
  });

  it('gives a fork a room of its own, with none of the talk', async () => {
    const fork = envelope(forker, 'paper-again', pieces, { title: 'What one paper says, again', from: V2 });
    F = await publish(fork);
    const told = await room(F);
    expect(told).toEqual({ problem: F, line: F, now: now(), head: null, lines: [] });
    const line = await said(forker, 'A fork starts its own talk.', F);
    expect(line.seq).toBe(1);
    expect((await room(P)).lines.some((l) => l.id === line.id)).toBe(false);
    expect(verifyChain(await chainAt(`/p/${F}/room/events`), roomLog(F)).ok).toBe(true);
  });
});

describe("a room's pages (QX-25 section 5)", () => {
  it('gives the latest lines, the lines after a number and the lines before one, oldest first', async () => {
    const all = (await room()).lines.map((l) => l.n);
    expect(all).toEqual([1, 2, 3, 4, 5, 6]);
    expect((await room(P, '?limit=2')).lines.map((l) => l.n)).toEqual([5, 6]);
    expect((await room(P, '?since=4')).lines.map((l) => l.n)).toEqual([5, 6]);
    expect((await room(P, '?since=1&limit=2')).lines.map((l) => l.n)).toEqual([2, 3]);
    expect((await room(P, '?before=4')).lines.map((l) => l.n)).toEqual([1, 2, 3]);
    expect((await room(P, '?before=4&limit=2')).lines.map((l) => l.n)).toEqual([2, 3]);
    expect((await room(P, '?before=1')).lines).toEqual([]);
    expect((await room(P, '?since=6')).lines).toEqual([]);
    expect((await room(P, '?before=99')).lines.map((l) => l.n)).toEqual(all);
    expect((await room(P, '?since=2')).head!.seq).toBe(6);
  });

  it('says the number of a line answered outside the page', async () => {
    expect((await room(P, '?since=1&limit=1')).lines[0]!.to).toEqual({ id: first.id, n: 1 });
  });

  it('refuses a place or a count that is no whole number, both places at once, and a count over the most', async () => {
    const error = async (query: string) => {
      const r = await fetch(`${t.base}/p/${P}/room${query}`);
      expect(r.status).toBe(400);
      return ((await r.json()) as { error: string }).error;
    };
    expect(await error('?since=-1')).toBe('since: a whole number from 0');
    expect(await error('?before=0')).toBe('before: a whole number from 1');
    expect(await error('?limit=some')).toBe('limit: a whole number from 1');
    expect(await error('?since=1&before=3')).toBe('since or before, and not both');
    expect(await error(`?limit=${ROOM_PAGE_MAX + 1}`)).toBe(`limit: at most ${ROOM_PAGE_MAX}`);
    expect([ROOM_PAGE, ROOM_PAGE_MAX]).toEqual([30, 100]);
  });
});

describe('what a keeper takes down (QX-25 section 3; QX-6)', () => {
  it('tells a line a maintainer hid with no text and with who took it down and why', async () => {
    const line = await said(B, 'A line the keeper will take down.');
    const hide = ev(M, 'hide', { id: line.id, why: 'off the subject of the problem' });
    await accepted('/k/events', hide);
    const told = (await room()).lines.find((l) => l.id === line.id)!;
    expect(told.text).toBeNull();
    expect(told.hidden).toEqual({ by: addr(M), why: 'off the subject of the problem', at: now() });
    expect([told.n, told.key]).toEqual([line.seq, addr(B)]);
    // The chain keeps the line whole.
    const kept = (await chainAt(`/p/${P}/room/events`)).find((l) => eventId(l.event) === line.id)!;
    expect(kept.event.body.text).toBe('A line the keeper will take down.');
    await accepted('/k/events', ev(M, 'hide', { id: line.id, why: 'put back', on: false }));
    expect((await room()).lines.find((l) => l.id === line.id)!.text).toBe('A line the keeper will take down.');
  });

  it('takes no line under a problem taken down, and still serves its room', async () => {
    const gone = envelope(owner, 'gone', pieces, { title: 'A problem to take down' });
    const G = await publish(gone);
    await said(A, 'Said before the takedown.', G);
    await accepted('/k/events', ev(M, 'hide', { id: G, why: 'taken down for the test' }));
    const r = await post(`/p/${G}/room/events`, say(A, 'Said after it.', G));
    expect(r.status).toBe(410);
    expect(((await r.json()) as { error: string }).error).toBe('this problem is taken down here');
    expect((await room(G)).lines.map((l) => l.text)).toEqual(['Said before the takedown.']);
  });
});

describe("the room's hourly limit (QX-25 section 1)", () => {
  it('holds a key to thirty lines an hour over every room together, and another key to its own count', async () => {
    const C = key(3);
    const other = envelope(owner, 'second', pieces, { title: 'A second problem' });
    const S = await publish(other);
    // A new hour, so the lines said above are no part of the count.
    t.clock.tick = Date.parse('2026-11-30T15:00:00Z');
    for (let i = 0; i < SAY_PER_HOUR; i++) await said(C, `Line ${i + 1} of the hour.`, i % 2 ? S : P);
    const over = await post(`/p/${P}/room/events`, say(C, 'One line too many.'));
    expect(over.status).toBe(429);
    expect(((await over.json()) as { error: string }).error).toBe("over the hour's limit");
    expect((await post(`/p/${S}/room/events`, say(C, 'And in the other room.', S))).status).toBe(429);
    await said(A, 'Another key still speaks.');
    t.clock.tick = Date.parse('2026-11-30T16:00:01Z');
    await said(C, 'The next hour, the key speaks again.');
  });
});
