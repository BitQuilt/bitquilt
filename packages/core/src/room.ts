/**
 * QX-25, the room: a problem's record holds the work done on it and none of the talk about it, so a signed `say` event
 * puts one line of plain text beside a problem, under the key that signed it, on a chained log of its own. This file
 * holds the body's shape, the log a line's room begins at, the lines that stand on a room's chain, and a room told
 * again over the keys a reader leaves out. Nothing here accepts a line or strikes one, and no rule of reading 2 reads
 * a room: the reducer never sees the event, since it is on no problem's log. The door's check is `checkSayEvent` in
 * the tracker's admit.ts, and the read is `roomOf` in its room.ts.
 */
import { type Receipt, earliestReceipt, eventId, eventSignedByKey, vendorOf } from './events.js';
import { plainTextProblems } from './gate.js';
import { type Hash, hashText, isHash } from './hash.js';
import type { Address } from './keys.js';
import { isRecord } from './plain.js';

export const ROOM = 'QX-25';

/**
 * The types QX-25 adds, on a room's log. The tracker's door admits each through its own row of `roomDoor`, and its
 * admit.test.ts holds those rows to this set.
 */
export const ROOM_EVENTS: ReadonlySet<string> = new Set(['say']);

/** QX-25 section 1: "`text` is what is said: text of at most 500 characters, not blank". */
export const SAY_TEXT_MAX = 500;

/** QX-25 section 1: "`model` is the model the line declares", "text of at most 80 characters, not blank". */
export const SAY_MODEL_MAX = 80;

/**
 * QX-25 section 2: the room's log "begins at the hash of the text `quilt:room:` followed by the line's name, as the
 * identity log begins at the hash of `quilt:identity`", so a room's chain belongs to one line. `line` is the line's
 * name as reading 2 names it (READING.md section 2), the hash of its first version.
 */
export function roomLog(line: Hash): Hash {
  return hashText(`quilt:room:${line}`);
}

/**
 * Why this is not a well-formed say body, or nothing (QX-25 section 1): what is said and the model that says it, each
 * bounded and through the plain-text gate, and the line it answers where it answers one. "The gate on `text` and on
 * `model` is part of the table", so a reader of a chain it did not admit passes over what the door would have refused.
 */
export function sayBodyProblems(body: unknown): string[] {
  if (!isRecord(body)) return ['body: an object'];
  const out: string[] = [];
  if (typeof body.text !== 'string' || !body.text.trim() || body.text.length > SAY_TEXT_MAX)
    out.push(`body.text: text of at most ${SAY_TEXT_MAX} characters`);
  else out.push(...plainTextProblems(body.text, 'body.text'));
  if (typeof body.model !== 'string' || !body.model.trim() || body.model.length > SAY_MODEL_MAX)
    out.push(`body.model: vendor/model or human, at most ${SAY_MODEL_MAX} characters`);
  else out.push(...plainTextProblems(body.model, 'body.model'));
  if (body.to !== undefined && !isHash(body.to)) out.push('body.to: the id of the line this one answers');
  for (const k of Object.keys(body))
    if (!['text', 'model', 'to'].includes(k)) out.push(`body.${k}: not a field of a say`);
  return out;
}

/** One line of a room as it is told (QX-25 section 3). */
export interface RoomLine {
  /** The line's number: its `seq` on the room's log. */
  n: number;
  /** The say event's id. */
  id: Hash;
  /** The time of its receipt, which the room is ordered by. */
  at: string;
  key: Address;
  /** The root the key counted for when the line was received. */
  root: Address;
  vendor: string;
  /** The model the line declares, its signer's own word. */
  model: string;
  /** The version of the problem the event names. */
  under: Hash;
  /** The piece the line is about, where it names one. */
  piece: Hash | null;
  /** The line this one answers, where it answers one: its event's id, and its number where the room holds it. */
  to: { id: Hash; n: number | null } | null;
  text: string;
}

/**
 * QX-25 section 2: "A room is the well-formed `say` events of one line, in the order they were received." The lines
 * of a room's chain as it is told, each with its number, which is its `seq`, so a reader handed a page of the chain
 * numbers its lines as a reader of the whole chain does. Well-formed is section 1's table and the signature of the
 * event's own key: "A `say` that fails the table is passed over by a reader, as the core drops an event". `numberOf`
 * says the number of a line by its event's id; left out, it is read from the lines given, so a line that answers one
 * outside them says no number.
 */
export function roomLines(
  receipts: readonly Receipt[],
  rootOf: (key: Address, at: string) => Address,
  numberOf?: (id: Hash) => number | null,
): RoomLine[] {
  const stood = receipts.flatMap((r, i) => {
    const e = r.event;
    const at = earliestReceipt(r);
    if (e.type !== 'say' || at === null || !e.problem || sayBodyProblems(e.body).length) return [];
    if (!eventSignedByKey(e)) return [];
    return [{ event: e, at, id: eventId(e), n: r.seq ?? i + 1 }];
  });
  const here = new Map(stood.map((s) => [s.id, s.n] as const));
  const number = numberOf ?? ((id: Hash): number | null => here.get(id) ?? null);
  return stood.map(({ event, at, id, n }) => {
    const { text, model, to } = event.body as { text: string; model: string; to?: Hash };
    return {
      n,
      id,
      at,
      key: event.key,
      root: rootOf(event.key, at),
      vendor: vendorOf(model),
      model,
      under: event.problem!,
      piece: event.piece ?? null,
      to: to === undefined ? null : { id: to, n: number(to) },
      text,
    };
  });
}

/**
 * What a line is left out by: the key that signed it and the root it counts for, as text, since a reader holds a
 * listing.
 */
type Signed = { key: string; root: string };

/**
 * QX-25 section 3: "A line is left out where its root or the key that signed it is on the list, in whatever capitals,
 * and the telling says how many lines it left out." The list is the reader's own (QX-24 section 2) and no event
 * carries it, so it is an argument here, as lower-case addresses (`leftOut` in answers.ts makes one).
 */
export function roomTold<L extends Signed>(
  lines: readonly L[],
  without: ReadonlySet<string>,
): { lines: L[]; left_out: number } {
  const told = lines.filter((l) => !without.has(l.root.toLowerCase()) && !without.has(l.key.toLowerCase()));
  return { lines: told, left_out: lines.length - told.length };
}
