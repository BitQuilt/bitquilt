/**
 * The directory window (APP.md, "The window"): the Napster-like view the connector serves as an MCP app, one HTML
 * document at a ui:// resource a host shows beside a tool result, and the reader behind it. The document is built by
 * scripts/build-window.mjs into window.generated.ts from packages/client/window. Its address carries the hash of its
 * text, since a host keeps a card by its address and a changed card must have a new one; the plain address stays
 * served for results from before. The card draws everything from `windowAnswer`, reached through the app-only tool
 * `quilt_window_io` over the same session, so the server knows who asks and the card loads nothing from anywhere
 * else; what the card hands the person's AI is one of the person's own phrases (phrases.ts) with a link filled in,
 * never anyone else's words, and what the person asked from their own app is such a sentence too, written at the
 * home. The model-visible tools' structuredContent is unchanged: the owners' titles the reader
 * returns are data for the card, as the page shows them, and the same words quilt_search and quilt_open quote. What
 * the reader answers is declared once, in window-answers.ts, which the card imports as types alone.
 */
import { createHash } from 'node:crypto';
import { type Address, type Hash, isAddress, problemHash } from '@bitquilt/core';
import { makeLink, parseLink } from './link.js';
import { phrase, say } from './phrases.js';
import { inParallel } from './pool.js';
import type { Quilt } from './quilt.js';
import { heldWords, inheritedOf, kindWords, layerByHash, nameOf } from './render.js';
import { type Library, publicLibrary } from './library.js';
import { askJson } from './resolver.js';
import type { Asked, Hot, MapPay, MePay, WindowAnswer } from './window-answers.js';
import { WINDOW_HTML } from './window.generated.js';

export const WINDOW_URI = 'ui://quilt/window.html';
/** This build of the card, by its content. */
export const WINDOW_HASH = createHash('sha256').update(WINDOW_HTML).digest('hex').slice(0, 10);
export const WINDOW_URI_NOW = `ui://quilt/window.${WINDOW_HASH}.html`;
/** What the card may ask the reader for. */
export const WINDOW_OPS = [
  'search',
  'open',
  'room',
  'library',
  'hot',
  'follow',
  'me',
  'totals',
  'phrases',
  'asked',
  'handed',
] as const;
export type WindowOp = (typeof WINDOW_OPS)[number];
/**
 * What a reader with no person behind it answers, the on-ramp's `/window/io` for a site: nothing of a home, and nothing
 * written.
 */
export const WINDOW_READ_OPS: readonly WindowOp[] = ['search', 'open', 'room', 'totals', 'phrases'];
/** The phrases the card's buttons hand the person's AI, each with `{link}` where a problem's link goes (phrases.ts). */
export const WINDOW_PHRASES = [
  'open_problem',
  'take_piece',
  'keep_problem',
  'read_room',
  'say_in_room',
  'find_something_to_do',
  'who_am_i',
] as const;
/** QX-25 section 5: how many lines of a room one page of a screen shows, the tracker's own page where none is asked. */
export const ROOM_SHOWN = 30;

/** The keys this person follows, as the card lists them: the hot list is a choice at the edge that no rule reads. */
async function hot(quilt: Quilt, library: Library): Promise<Hot> {
  const follows = Object.entries(library.follows ?? {});
  const standings = await inParallel(follows, 4, ([key]) => quilt.standingOf(key as Address).catch(() => null));
  return {
    op: 'hot',
    keys: follows.map(([key, f], i) => ({
      key,
      name: f.name ?? null,
      since: f.since,
      standing: standings[i]?.standing ?? null,
    })),
  };
}

/**
 * The problems no place answered a title for, each by its hash with when it may be asked for again. The card reads
 * the asks every twenty seconds while it is shown, and a problem nobody holds is not looked for at each read.
 */
const UNTITLED = new Map<string, number>();
const UNTITLED_MS = 10 * 60000;

/**
 * A problem's title where this home can read it: from its library, from an envelope it keeps under that hash, or from
 * the envelope fetched by the hash, which is kept, so it is fetched once. Null where no place answers within four
 * seconds, since the card's buttons do not wait on a title, and then for ten minutes without asking again.
 */
async function titleOf(quilt: Quilt, hash: Hash): Promise<string | null> {
  const known = quilt.library.problems[hash]?.title;
  if (known) return known;
  const kept = quilt.resolver.cachedEnvelope(hash);
  if (kept && problemHash(kept) === hash) return kept.problem.title;
  if ((UNTITLED.get(hash) ?? 0) > Date.now()) return null;
  const link = parseLink(makeLink(hash, quilt.config.trackers));
  let late: ReturnType<typeof setTimeout> | undefined;
  const got = await Promise.race([
    quilt.resolver.envelope(hash, link).catch(() => null),
    new Promise<null>((answer) => {
      late = setTimeout(() => answer(null), 4000);
    }),
  ]);
  clearTimeout(late);
  if (got) return got.envelope.problem.title;
  if (UNTITLED.size > 1000) UNTITLED.clear();
  UNTITLED.set(hash, Date.now() + UNTITLED_MS);
  return null;
}

/**
 * What the person asked from their own app and no AI has been handed (APP.md, "What a person asks from their own app"),
 * as the card lists it: each ask with its phrase's title, its problem's title where this home can read one, and the
 * sentence a button hands the chat, which the home writes from the phrase and the hash as quilt_asked does.
 */
async function asked(quilt: Quilt): Promise<Asked> {
  const waiting = quilt.asks().filter((a) => a.handed === null);
  const titles = await inParallel(waiting, 4, (a) => (a.problem ? titleOf(quilt, a.problem) : Promise.resolve(null)));
  return {
    op: 'asked',
    asks: waiting.map((a, i) => ({
      id: a.id,
      phrase: a.phrase,
      title: phrase(a.phrase).title,
      problem: a.problem,
      about: titles[i] ?? null,
      sentence: quilt.askSentence(a),
      at: a.at,
    })),
  };
}

/**
 * What a problem pays, as the card shows it (QX-27 sections 2 and 3): the offers that stand on it, each with what is
 * left of its budget, and the page a poster funds it on where the tracker gives the payer's address; null where its
 * trackers keep no pay, or name no address and hold no offer on it.
 */
async function mapPay(quilt: Quilt, problem: Hash): Promise<MapPay | null> {
  const [pay, fund] = await Promise.all([quilt.problemPay(problem), quilt.fundPage(problem)]);
  const payer = pay?.payer ?? fund?.payer;
  if (!payer) return null;
  return {
    payer,
    offers: (pay?.offers ?? []).map((o) => ({
      per_square: o.per_square,
      bar: o.bar,
      budget: o.budget,
      left: Math.max(0, o.budget - o.spent - o.held_for_pending),
      until: o.until,
    })),
    fund: fund?.url ?? null,
  };
}

/**
 * What this client's key earned, as the card shows it (QX-27 section 4): the pay is kept by root, so it is read under
 * the root the standing names, else this key's address; null with no key, or where no tracker keeps the pay.
 */
async function mePay(quilt: Quilt, root: string | null): Promise<MePay | null> {
  const p = root ? await quilt.keyPay(root as Address) : null;
  return p && { tracker: p.tracker, ...p.root, why: p.root.why && heldWords(p.root.why), binds: Boolean(p.url) };
}

/**
 * The reader: one op, one JSON answer, small enough for a card (a result over about 150,000 characters never reaches
 * one). `search` is `Quilt.search` with a quilt: link on each row, so the card fills a phrase with it; `open` is a
 * problem's map as the tracker's layer holds it, with each piece's kind, grade and how many have read it, and no
 * briefs, the latest lines of its room, and what it pays where its tracker keeps the pay (QX-27); `room` is one page
 * of that room (QX-25 section 5), the latest, or the lines before the number `before` names, told without the keys
 * this home leaves out, each line's words its signer's own, which the card sets as text and hands to no AI;
 * `library` is what the home keeps and serves, names and counts, with no gold answer in it; `hot` is the keys
 * this person follows and `follow` adds or drops one; `me` is who this client is, with its standing, its coin, what
 * its root earned where a tracker keeps the pay, and the phrase templates; `totals` is the swarm counted once per
 * problem, by hash, over every tracker's index, with what each tracker lists; `phrases` is the phrase templates
 * alone, for the card on a site, where there is no person to be;
 * `asked` is what the person asked from their own app that waits, and `handed` marks one of those as handed to an AI,
 * by its id, once the card's button has handed the chat its sentence, and answers with what still waits.
 */
const phrasesOf = (): Record<string, string> =>
  Object.fromEntries(WINDOW_PHRASES.map((name) => [name, say(name, { link: '{link}' })]));

export async function windowAnswer(quilt: Quilt, input: Record<string, unknown>): Promise<WindowAnswer> {
  const op = String(input.op ?? '');
  const str = (k: string): string => (typeof input[k] === 'string' ? (input[k] as string) : '');
  switch (op) {
    case 'search': {
      const query = str('query').slice(0, 200);
      const found = await quilt.search(query);
      return {
        op,
        query,
        rows: found.map((p) => ({ ...p, link: makeLink(p.problem, p.via === 'tracker' ? [p.tracker] : [], p.slug) })),
      };
    }
    case 'open': {
      const { hash, state, tracker, layer, hidden, gold, scrape, superseded } = await quilt.open(str('link'));
      // The room is asked of the trackers only where one answered for the problem: a problem read from what this home
      // keeps, with no tracker reached, has no room to show, and is not made to wait on one.
      // The pay is asked for the same way: of a tracker that answered, and not at all of a home read alone.
      const [listed, pay] = await Promise.all([
        tracker ? quilt.room(hash, tracker, { limit: ROOM_SHOWN }) : null,
        tracker ? mapPay(quilt, hash) : null,
      ]);
      const room = quilt.roomShown(listed, state);
      const over = layerByHash(layer);
      const p = state.envelope.problem;
      const roots = new Set<string>();
      const vendors = new Set<string>();
      for (const v of state.pieces)
        for (const r of v.reveals) {
          roots.add(r.root);
          vendors.add(r.vendor);
        }
      const pieces = state.pieces.map((v) => {
        const l = over.get(v.piece.hash);
        const k = kindWords(v.piece.verifier);
        return {
          hash: v.piece.hash,
          name: v.piece.name,
          verifier: v.piece.verifier,
          kind: l?.kind ?? k.kind,
          strength: l?.strength ?? k.strength,
          weakest: l?.weakest ?? k.weakest,
          attested: l?.attested ?? false,
          state: l?.state ?? v.state,
          stake: l?.stake ?? 0,
          gold: l?.gold ?? null,
          verified: l?.verified ?? false,
          inherited: inheritedOf(l),
          traced: l?.traced ?? null,
          traces: l?.traces ?? 0,
          reveals: v.reveals.length,
          claims: v.claims.length,
          seams: l?.seams?.length ?? 0,
        };
      });
      const owner = nameOf(state, p.owner);
      return {
        op,
        problem: hash,
        link: makeLink(hash, tracker ? [tracker] : [], p.slug),
        title: p.title,
        done_when: p.done_when,
        slug: p.slug,
        owner: p.owner,
        owner_name: owner === p.owner ? null : owner,
        tracker,
        complete: state.complete,
        superseded,
        hidden: hidden ? { by: hidden.by, why: hidden.why, at: hidden.at } : null,
        seeders: scrape?.seeders ?? 0,
        seeding: Boolean(quilt.library.seeding[hash]),
        gold,
        readers: roots.size,
        vendors: [...vendors].sort(),
        pieces,
        room,
        pay,
      };
    }
    case 'room': {
      // A page of a room: the latest, or the lines before a number. A number is the one a page's `earlier` gave.
      const asked = input.before === undefined || input.before === '' ? null : Number(input.before);
      if (asked !== null && (!Number.isInteger(asked) || asked < 1))
        throw new Error('before: the number of a line, a whole number from 1');
      const { hash, state, tracker } = await quilt.open(str('link'));
      const page = asked === null ? { limit: ROOM_SHOWN } : { before: asked, limit: ROOM_SHOWN };
      return { op, problem: hash, ...quilt.roomShown(tracker ? await quilt.room(hash, tracker, page) : null, state) };
    }
    case 'library': {
      const lib = publicLibrary(quilt.library, quilt.resolver.serving());
      // Each problem with its link, so the card fills a phrase with it, as the page's search does.
      const problems = Object.fromEntries(
        Object.entries(lib.problems).map(([h, e]) => [h, { ...e, link: makeLink(h as Hash, e.trackers, e.slug) }]),
      );
      return { op, ...lib, problems, queued: quilt.resolver.queued() };
    }
    case 'hot':
      return hot(quilt, quilt.library);
    case 'follow': {
      const key = str('key');
      if (!isAddress(key)) throw new Error('key: an address');
      const name = str('name').slice(0, 60);
      await quilt.follow(key, input.on !== false, name || null);
      return hot(quilt, quilt.library);
    }
    case 'me': {
      const me = quilt.me();
      const [standing, coin] = await Promise.all([quilt.standing(), quilt.coin()]);
      return {
        op,
        address: me.address,
        name: me.name,
        model: me.model,
        trackers: me.trackers,
        relays: me.relays,
        queued: me.queued,
        problems: me.problems,
        standing,
        coin,
        pay: await mePay(quilt, standing?.root ?? me.address),
        witness: me.witness?.via ?? null,
        phrases: phrasesOf(),
      };
    }
    case 'phrases':
      return { op, phrases: phrasesOf() };
    case 'asked':
      return asked(quilt);
    case 'handed': {
      const id = str('id');
      if (!/^[0-9a-f]{32}$/.test(id)) throw new Error("id: an ask's id, thirty-two hex characters");
      // One that another card or quilt_asked already handed is no fault: the answer is what waits now.
      quilt.handAsk(id);
      return asked(quilt);
    }
    case 'totals': {
      // Doors that fold each other hold the same problems (QX-21), so the swarm is counted once per problem, by hash,
      // over every tracker's index; where two differ on one, the row further along its chain is read. Each tracker says
      // how many it lists, or null where it gave no answer.
      type Row = { problem?: string; pieces?: number; counts?: Record<string, number>; head?: { seq?: number } | null };
      const indexes = await inParallel(quilt.config.trackers, 4, async (tracker) => ({
        tracker,
        rows:
          (await askJson<{ problems?: Row[] }>(`${tracker}search?q=`, 8000, quilt.resolver.fetchImpl))?.problems ??
          null,
      }));
      const byHash = new Map<string, Row>();
      for (const { rows } of indexes) {
        for (const r of rows ?? []) {
          if (!r.problem) continue;
          const had = byHash.get(r.problem);
          if (!had || (r.head?.seq ?? 0) > (had.head?.seq ?? 0)) byHash.set(r.problem, r);
        }
      }
      const counts: Record<string, number> = {};
      let pieces = 0;
      for (const r of byHash.values()) {
        pieces += r.pieces ?? 0;
        for (const [k, n] of Object.entries(r.counts ?? {})) counts[k] = (counts[k] ?? 0) + n;
      }
      return {
        op,
        problems: byHash.size,
        pieces,
        counts,
        trackers: indexes.map(({ tracker, rows }) => ({ tracker, problems: rows ? rows.length : null })),
      };
    }
    default:
      throw new Error(`op: one of ${WINDOW_OPS.join(', ')}`);
  }
}
