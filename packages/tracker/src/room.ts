/**
 * QX-25, the room, at this door: the log a problem's room is kept on here, the room's hourly limit, and a room as the
 * tracker tells it, a page at a time. A room belongs to a problem's line of versions and is kept on a chained log of
 * its own, beside the problem's and no part of it, so no fold reads a line and the map is what it was. The rules for
 * a line are the core's (room.ts there); the door's check of one is `checkSayEvent` in admit.ts. What a keeper took
 * down (QX-6) is told here with no text, and no key is left out: a reader's list is the reader's own.
 */
import { type Envelope, type Hash, lineNamed, roomLines, roomLog, shortHead } from '@bitquilt/core';
import { Refusal } from './http.js';
import type { Context } from './tracker.js';

/** QX-25 section 1: "A key is also held to thirty lines an hour, over every room together." */
export const SAY_PER_HOUR = 30;
/** QX-25 section 5: "`limit` is how many, 30 where none is given and 100 at most." */
export const ROOM_PAGE = 30;
export const ROOM_PAGE_MAX = 100;

/** What the room's read takes of the tracker's context (tracker.ts). */
type Reads = Pick<Context, 'store' | 'now' | 'view' | 'hidden'>;

/**
 * The line a version held here is of, and the log its room is kept on, from the version's hash and its chain along
 * `prev` as a fold holds it. QX-25 section 2: "every version of a problem has the one room", and "A reader that holds
 * a line part of the way names it by the oldest version its chain reaches."
 */
export function roomHeld(hash: Hash, chain: readonly Envelope[]): { line: Hash; log: Hash } {
  const line = lineNamed(hash, chain);
  return { line, log: roomLog(line) };
}

/** A whole number a query names, at least `min`, or null where the query does not name it. */
function whole(query: URLSearchParams, name: string, min: number): number | null {
  const asked = query.get(name);
  if (asked === null) return null;
  const n = Number(asked);
  if (!Number.isInteger(n) || n < min) throw new Refusal(400, `${name}: a whole number from ${min}`);
  return n;
}

/**
 * A problem's room at now (QX-25 section 5): the line it belongs to, the head of its log, and its lines oldest first,
 * the latest where the query names no place, the lines after `since` or the lines before `before` where it names
 * one. Each line is told as QX-25 section 3 says, with the name its root chose and the name of its piece as the fold
 * of the version asked holds it, which is over the line's record, so a piece of another version of the line is named
 * too. "The tracker then tells the line with no text and with who took it down, why and when": a hide that names a
 * line's event (QX-6) leaves the line in its place and takes its words out.
 */
export function roomOf({ store, now, view, hidden }: Reads, hash: Hash, query: URLSearchParams) {
  const since = whole(query, 'since', 0);
  const before = whole(query, 'before', 1);
  if (since !== null && before !== null) throw new Refusal(400, 'since or before, and not both');
  const limit = whole(query, 'limit', 1) ?? ROOM_PAGE;
  if (limit > ROOM_PAGE_MAX) throw new Refusal(400, `limit: at most ${ROOM_PAGE_MAX}`);
  const pl = view(hash)!;
  const { line, log } = roomHeld(hash, pl.fold.chain);
  const head = store.head(log);
  // A page of the chain by its numbers: the lines after `since`, or the last `limit` of those before `end`.
  const end = before !== null ? Math.min(before - 1, head?.seq ?? 0) : (head?.seq ?? 0);
  const from = since ?? Math.max(0, end - limit);
  const many = since !== null ? limit : end - from;
  const page = many > 0 ? store.receipts(log, from, many) : [];
  const hid = hidden();
  const nameOf = (piece: Hash): string | null =>
    (pl.fold.byHash.get(piece) ?? pl.fold.ancestral.get(piece))?.piece.name ?? null;
  return {
    problem: hash,
    line,
    now: now(),
    head: head ? { seq: head.seq, hash: head.hash, short: shortHead(head.hash) } : null,
    lines: roomLines(page, pl.fold.rootOf, (id) => store.seqOf(log, id)).map((l) => {
      const down = hid.get(l.id);
      return {
        ...l,
        signer: pl.fold.names.get(l.root)?.name ?? null,
        name: l.piece ? nameOf(l.piece) : null,
        text: down ? null : l.text,
        hidden: down ? { by: down.by, why: down.why, at: down.at } : null,
      };
    }),
  };
}
