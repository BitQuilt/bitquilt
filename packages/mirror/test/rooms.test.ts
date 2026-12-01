import { existsSync, mkdtempSync, readFileSync, readdirSync } from 'node:fs';
import type { Server } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  type Envelope,
  type Hash,
  type Receipt,
  type Unsigned,
  eventId,
  problemHash,
  roomLines,
  roomLog,
  signEvent,
  signObject,
  verifyChain,
} from '@bitquilt/core';
import { Store } from '@bitquilt/tracker';
import { keep, mirror } from '../src/mirror.js';
import { VERDICT, addr, calendarBytes, key, startTracker } from './helpers.js';

/**
 * The room in the keeper and the mirror (docs/ext/QX-25.md, section 5; docs/NODE.md, sections 5 and 6): the room of a
 * problem's line is taken from the source the problem was taken from, verified whole from the log the room begins at,
 * and kept on a chain of the keeper's own under that log's hash, each line with the source's wrapper and the keeper's.
 * The chain only grows, a second run adds nothing, and a room nobody has spoken in is not taken. The index says each
 * problem's room by its line's name and its log, the one room for every version of a line, and by the source's name
 * for the line where the mirror holds the line part of the way. A line the tracker's keeper took down is kept among
 * the rest, with the hide on the identity log beside it. A room's head is anchored with the other heads, a node keeps
 * a room in its store by the same steps, and a room whose chain does not verify is refused with its line named.
 */
const owner = key(9),
  A = key(1),
  B = key(2),
  M = key(21);
const MODEL = 'openai/gpt-6';

function envelope(slug: string, prev: Hash | null = null, extra = false): Envelope {
  const one = { verifier: 'agree', brief: `A statement of ${slug}.`, schema: VERDICT, agree: ['verdict'] };
  const problem: Envelope['problem'] = {
    title: `A report (${slug})`,
    done_when: 'Done.',
    owner: addr(owner),
    slug,
    prev,
    from: null,
    settings: { challenge_window_h: 1, lease_h: 2, endgame_at: 1, budget: 10, patch_max: 0 },
    pieces: extra ? { first: one, second: { ...one, brief: 'One more statement.' } } : { first: one },
    data: {},
  };
  const unsigned = { quilt: 1 as const, problem, hints: { trackers: [], mirrors: [] } };
  return { ...unsigned, sig: signObject(unsigned, owner) };
}

let tick = Date.parse('2026-12-01T09:00:00Z');
const now = () => new Date((tick += 1000)).toISOString();
function ev(k: Uint8Array, type: string, body: Record<string, unknown>, problem?: Hash) {
  const u: Unsigned = { quilt: 1, type, key: addr(k), ts: new Date(tick).toISOString(), body };
  if (problem) u.problem = problem;
  return signEvent(u, k);
}
const post = (base: string, path: string, body: unknown) =>
  fetch(base + path, { method: 'POST', body: JSON.stringify(body), headers: { 'content-type': 'application/json' } });
async function said(base: string, k: Uint8Array, under: Hash, text: string, body: object = {}): Promise<Hash> {
  const r = await post(base, `p/${under}/room/events`, ev(k, 'say', { text, model: MODEL, ...body }, under));
  expect(r.status, await r.clone().text()).toBe(202);
  return ((await r.json()) as { id: Hash }).id;
}
const publish = async (base: string, e: Envelope) => expect((await post(base, 'p', { envelope: e })).status).toBe(201);
const linesOf = (out: string, log: Hash): Receipt[] =>
  readFileSync(join(out, 'ledger', `${log}.jsonl`), 'utf8')
    .split('\n')
    .filter(Boolean)
    .map((l) => JSON.parse(l) as Receipt);
const indexOf = (out: string) =>
  (
    JSON.parse(readFileSync(join(out, 'index.json'), 'utf8')) as {
      problems: { hash: Hash; room: { line: Hash; log: Hash } | null }[];
    }
  ).problems;

const talked = envelope('talked');
const P = problemHash(talked);
const next = envelope('talked', P, true);
const P2 = problemHash(next);
const quiet = envelope('quiet');
const Q = problemHash(quiet);
const ROOM = roomLog(P);

let one: { server: Server; base: string };
const out = mkdtempSync(join(tmpdir(), 'bitquilt-mirror-rooms-'));
let first: Hash, second: Hash;

beforeAll(async () => {
  one = await startTracker(now, { maintainers: [addr(M)] });
  await publish(one.base, talked);
  await publish(one.base, quiet);
  first = await said(one.base, A, P, 'The report gives the date in its second section.');
  second = await said(one.base, B, P, 'Its summary gives another date.', { to: first });
});
afterAll(() => new Promise<void>((r) => one.server.close(() => r())));

// The mirror's files are named by hashes, `sha256:` and all, which a Windows file system does not list, as
// NODE.md section 2 says of a name with a colon. So the cases over them are skipped there, as mirror.test.ts is.
describe.skipIf(process.platform === 'win32')(
  "a problem's room in the mirror (QX-25 section 5; NODE.md sections 5 and 6)",
  () => {
    it("keeps the room's chain under the hash its log begins at, a chain of the mirror's own that verifies, and says the room in the index", async () => {
      const report = await mirror({ trackers: [one.base], out, now });
      expect(report.refused).toEqual([]);
      expect(report.rooms).toEqual([{ line: P, log: ROOM, lines: 2, added: 2 }]);
      const lines = linesOf(out, ROOM);
      expect(verifyChain(lines, ROOM).ok).toBe(true);
      expect(lines.map((l) => eventId(l.event))).toEqual([first, second]);
      for (const l of lines) expect(l.received.map((w) => w.by)).toEqual(['http://t.test/', 'mirror']);
      // A clone tells the room from the chain alone, as the door that took the lines tells it.
      const told = roomLines(lines, (k) => k);
      expect(told.map((l) => [l.n, l.text, l.to?.n ?? null])).toEqual([
        [1, 'The report gives the date in its second section.', null],
        [2, 'Its summary gives another date.', 1],
      ]);
      // A room nobody has spoken in is not taken: no file, and the index says none.
      expect(existsSync(join(out, 'ledger', `${roomLog(Q)}.jsonl`))).toBe(false);
      const index = indexOf(out);
      expect(index.find((p) => p.hash === P)!.room).toEqual({ line: P, log: ROOM });
      expect(index.find((p) => p.hash === Q)!.room).toBeNull();
    });

    it('only grows: a second run adds nothing, and a line said since is the one line added', async () => {
      expect((await mirror({ trackers: [one.base], out, now })).rooms).toEqual([
        { line: P, log: ROOM, lines: 2, added: 0 },
      ]);
      const third = await said(one.base, A, P, 'Both dates are in the report, one for each edition.', { to: second });
      const before = linesOf(out, ROOM);
      expect((await mirror({ trackers: [one.base], out, now })).rooms).toEqual([
        { line: P, log: ROOM, lines: 3, added: 1 },
      ]);
      const after = linesOf(out, ROOM);
      expect(after.slice(0, 2)).toEqual(before);
      expect(eventId(after[2]!.event)).toBe(third);
      expect(verifyChain(after, ROOM).ok).toBe(true);
    });

    it('keeps the one room for every version of a line, asked for once a run', async () => {
      await publish(one.base, next);
      await said(one.base, B, P2, 'Said under the second version.');
      let asked = 0;
      const counting: typeof fetch = (input, init) => {
        if (String(input).includes('/room/events')) asked += 1;
        return fetch(input, init);
      };
      const report = await mirror({ trackers: [one.base], out, now, fetchImpl: counting });
      expect(report.refused).toEqual([]);
      expect(report.rooms).toEqual([{ line: P, log: ROOM, lines: 4, added: 1 }]);
      expect(asked).toBe(1);
      const index = indexOf(out);
      for (const version of [P, P2])
        expect(index.find((p) => p.hash === version)!.room).toEqual({ line: P, log: ROOM });
      expect(readdirSync(join(out, 'ledger')).filter((f) => f === `${roomLog(P2)}.jsonl`)).toEqual([]);
    });

    it("keeps a line the tracker's keeper took down among the rest, with the hide on the identity log beside it", async () => {
      expect(
        (await post(one.base, 'k/events', ev(M, 'hide', { id: second, why: 'not about the report' }))).status,
      ).toBe(202);
      const told = (await (await fetch(`${one.base}p/${P}/room`)).json()) as { lines: { text: string | null }[] };
      expect(told.lines[1]!.text).toBeNull();
      const report = await mirror({ trackers: [one.base], out, now });
      expect(report.refused).toEqual([]);
      const kept = linesOf(out, ROOM)[1]!;
      expect(eventId(kept.event)).toBe(second);
      expect((kept.event.body as { text: string }).text).toBe('Its summary gives another date.');
      const identity = readFileSync(join(out, 'ledger', 'identity.jsonl'), 'utf8');
      expect(identity).toContain('"type":"hide"');
      expect(identity).toContain(second);
    });

    it("anchors a room's head with the other heads when asked", async () => {
      const fetchImpl: typeof fetch = async (input, init) =>
        String(input) === 'https://cal.test/digest' ? new Response(calendarBytes, { status: 200 }) : fetch(input, init);
      const report = await mirror({
        trackers: [one.base],
        out,
        now,
        anchor: { calendars: ['https://cal.test'] },
        fetchImpl,
      });
      expect(report.anchors?.failed).toEqual([]);
      expect(report.anchors?.stamped.map((a) => a.problem)).toContain(ROOM);
      const head = linesOf(out, ROOM).at(-1)!;
      expect(existsSync(join(out, 'anchors', ROOM, `${head.seq}.ots`))).toBe(true);
    });

    it("names a room by its source's name for the line, where the mirror holds the line part of the way", async () => {
      // A mirror that first runs after the first version was replaced takes the second alone, and names the line by it;
      // its source holds the whole line, and the room's log begins at the first version's name.
      const late = mkdtempSync(join(tmpdir(), 'bitquilt-mirror-rooms-late-'));
      const report = await mirror({ trackers: [one.base], out: late, now });
      expect(report.refused).toEqual([]);
      expect(existsSync(join(late, 'problems', `${P}.json`))).toBe(false);
      expect(report.rooms).toEqual([{ line: P, log: ROOM, lines: 4, added: 4 }]);
      expect(verifyChain(linesOf(late, ROOM), ROOM).ok).toBe(true);
      expect(indexOf(late).find((p) => p.hash === P2)!.room).toEqual({ line: P, log: ROOM });
    });
  },
);

describe("a room in a node's keep, and one that does not check (NODE.md section 5)", () => {
  it('keeps a room in a store by the same steps, under the hash its log begins at', async () => {
    const store = new Store(':memory:');
    const report = await keep({ store, sources: [one.base], by: 'http://node.test/', now, coin: false });
    expect(report.refused).toEqual([]);
    // As many lines as the source's room holds, whichever of the cases above ran and said theirs.
    const told = (await (await fetch(`${one.base}p/${P}/room`)).json()) as { head: { seq: number } };
    const said = told.head.seq;
    expect(said).toBeGreaterThanOrEqual(2);
    expect(report.rooms).toEqual([{ line: P, log: ROOM, lines: said, added: said }]);
    const lines = store.lines(ROOM);
    expect(verifyChain(lines, ROOM).ok).toBe(true);
    expect(lines[0]!.received.map((w) => w.by)).toEqual(['http://t.test/', 'http://node.test/']);
    store.close();
  });

  it.skipIf(process.platform === 'win32')(
    'refuses a room whose chain does not verify from the log of the line its source names, and keeps none of it',
    async () => {
      const fresh = mkdtempSync(join(tmpdir(), 'bitquilt-mirror-rooms-bad-'));
      // The source names another line than its chain begins at.
      const lying: typeof fetch = async (input, init) => {
        const r = await fetch(input, init);
        if (!/\/room\?limit=1$/.test(String(input))) return r;
        const told = (await r.json()) as Record<string, unknown>;
        return new Response(JSON.stringify({ ...told, line: Q }), { status: 200 });
      };
      const report = await mirror({ trackers: [one.base], out: fresh, now, fetchImpl: lying });
      expect(report.rooms).toEqual([]);
      expect(report.refused).toEqual([
        expect.stringMatching(new RegExp(`^room of ${Q}: chain from .*/room/events does not verify: `)),
      ]);
      expect(existsSync(join(fresh, 'ledger', `${roomLog(Q)}.jsonl`))).toBe(false);
      expect(existsSync(join(fresh, 'ledger', `${ROOM}.jsonl`))).toBe(false);
      expect(indexOf(fresh).every((p) => p.room === null)).toBe(true);
    },
  );
});
