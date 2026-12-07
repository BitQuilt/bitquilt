/**
 * The page on localhost and the node: one HTTP server that serves Quilt's page, a small API the page talks to and
 * nothing else does, and read-only mirror routes for what this node holds in its cache, so another client can resolve a
 * hash from here. The page sets text with textContent, loads nothing from another server, and has no free-text box
 * beyond its forms, the line a person says in a problem's room among them (QX-25). The API answers the page and
 * programs on this machine: a request a browser marks as coming from another site is refused, since the page's key
 * signs what the API is asked to, and only the node's own routes carry the header that lets any site read them.
 */
import { readFileSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { type Hash, IDENTITY_LOG, isHash } from '@bitquilt/core';
import { awayState, awaySwitch, readSummary, recordSummary } from './away.js';
import { takeWords, wordsDue } from './config.js';
import { goldDue } from './gold.js';
import { claudeDesktopConfigPath, claudeHasQuilt, claudeRunning, entryHere, installHere } from './install.js';
import { makeLink } from './link.js';
import { sheetOf } from './phrases.js';
import { kept } from './pool.js';
import { type Pattern, Quilt } from './quilt.js';
import {
  goldText,
  handedJson,
  inheritedOf,
  inheritedText,
  kindWords,
  kindsText,
  layerByHash,
  payText,
  stakeText,
} from './render.js';
import { publicLibrary } from './library.js';
import { type Resolver, KEEP_EVERY_MS } from './resolver.js';
import { isToolName, runTool } from './tools.js';
import { ROOM_SHOWN, windowAnswer } from './window.js';
import type { PagePiece } from './window-answers.js';

/** The page's HTML: an asset of the single executable when this runs as one, else the file beside the source. */
function pageHtml(): string {
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const sea = (
      globalThis as {
        process?: { getBuiltinModule?: (n: string) => { isSea(): boolean; getAsset(k: string, enc: string): string } };
      }
    ).process?.getBuiltinModule?.('node:sea');
    if (sea?.isSea()) return sea.getAsset('index.html', 'utf8');
  } catch {
    /* not a single executable */
  }
  return readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'page', 'index.html'), 'utf8');
}

function json(res: ServerResponse, status: number, body: unknown, anySite = false): void {
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    ...(anySite ? { 'access-control-allow-origin': '*' } : {}),
  });
  res.end(JSON.stringify(body));
}

/**
 * Whether a browser sent this from a page of another origin: an Origin not ours, or a Sec-Fetch-Site that is not
 * same-origin. A program on this machine sends neither header.
 */
function fromAnotherSite(req: IncomingMessage): boolean {
  const origin = req.headers.origin;
  const site = req.headers['sec-fetch-site'];
  if (origin !== undefined && origin !== `http://${req.headers.host ?? ''}`) return true;
  return site !== undefined && site !== 'same-origin' && site !== 'none';
}

async function body(req: IncomingMessage): Promise<unknown> {
  const chunks: Buffer[] = [];
  for await (const c of req) chunks.push(c as Buffer);
  return JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}');
}

export interface PageOptions {
  quilt: Quilt;
  /**
   * The person at the page hands in as a person (`Quilt.asPerson`): the same key, model `human`, capability `person`.
   */
  person: Quilt;
  resolver: Resolver;
  /**
   * The keeper's loop while the page is up (NODE.md section 4); on unless false, which a node that runs the loop itself
   * passes.
   */
  keep?: boolean;
}

export function createPage(options: PageOptions): {
  handle(req: IncomingMessage, res: ServerResponse): Promise<void>;
  listen(port: number): Promise<Server>;
} {
  const { quilt, person, resolver } = options;
  const html = pageHtml();
  // What the menu bar asks for every few seconds needs every kept and worked problem from its tracker, which takes
  // seconds. The node keeps the last answer for a minute, answers from it at once while a fresh one is read, reads one
  // at a time, and sets it aside after anything is written here (pool.ts).
  const wanted = kept(
    () => Promise.all([person.attention(), quilt.standing().then((s) => s?.standing ?? null)]),
    60_000,
  );
  const awayHome = () => ({ home: resolver.home, env: process.env, entry: entryHere(resolver.home), quilt });
  const awaySummary = kept(() => readSummary(awayHome()), 60_000);

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    try {
      const u = new URL(req.url ?? '/', 'http://localhost/');
      const path = u.pathname.replace(/\/+$/, '') || '/';
      const method = req.method ?? 'GET';
      if (path.startsWith('/api/') && fromAnotherSite(req))
        return json(res, 403, {
          error: "the page's API answers the page and programs on this machine, not another site",
        });
      if (method === 'POST') {
        wanted.drop();
        awaySummary.drop();
      }
      if (path === '/' && method === 'GET') {
        res.writeHead(200, {
          'content-type': 'text/html; charset=utf-8',
          'content-security-policy':
            "default-src 'none'; script-src 'unsafe-inline'; style-src 'unsafe-inline'; connect-src 'self'; img-src 'self'",
        });
        res.end(html);
        return;
      }
      if (path === '/api/me') return json(res, 200, quilt.me());
      if (path === '/api/standing') {
        // Unlike /api/me, which answers from memory so a probe (node.ts) can read it at once, this one asks the
        // trackers.
        const [standing, coin] = await Promise.all([quilt.standing(), quilt.coin()]);
        // QX-27: the pay is kept by root, so it is read under the root the standing names, else this key's address.
        const address = quilt.me().address;
        const pay = address ? await quilt.keyPay(standing?.root ?? address) : null;
        return json(res, 200, { standing, coin, pay });
      }
      // Each result with its link, so the menu bar can say a phrase about it (phrases.ts).
      if (path === '/api/search')
        return json(res, 200, {
          problems: (await quilt.search(u.searchParams.get('q') ?? '')).map((r) => ({
            ...r,
            link: makeLink(r.problem, r.tracker ? [r.tracker] : [], r.slug),
          })),
        });
      if (path === '/api/open') {
        // Everything the problem tab draws, in one answer: the problem and its map, the lines said in the render
        // module's words, the panels this person judges, who keeps it, and the forms to offer.
        const opened = await quilt.open(u.searchParams.get('link') ?? '');
        const { hash, state, tracker, layer, hidden, gold, scrape } = opened;
        const over = layerByHash(layer);
        // The judge panels this person sits on with a seat still live: the page offers a ranking form for each.
        const me = person.identity?.address ?? null;
        const judging =
          me === null
            ? []
            : (await person.panels(hash, tracker)).filter(
                (p) => p.outcome === 'open' && p.seats.some((s) => s.root === me && s.lapsed_at === null && !s.rank),
              );
        // QX-16: the gold this key committed here, by piece, and the pieces whose reveal is due by the rule the owner's
        // turn reveals by (gold.ts, goldDue), so the page offers the reveal where the tracker takes it; QX-17: where
        // the coin lives, so it can offer a pay.
        const mineGold = Object.keys(quilt.library.gold?.[hash] ?? {});
        const due = new Set(goldDue(quilt.library, hash, over).map((d) => d.piece));
        const coin = tracker ? await quilt.coinAt(tracker) : null;
        // QX-25: the latest lines of the problem's room, as a screen shows them (render.ts, `roomShown`), asked only
        // where a tracker answered for the problem.
        const room = quilt.roomShown(tracker ? await quilt.room(hash, tracker, { limit: ROOM_SHOWN }) : null, state);
        // QX-27: what the problem pays, in the render module's words, and the page at the payer a poster funds it on,
        // asked only where a tracker answered for the problem.
        const [pay, fund] = tracker ? await Promise.all([quilt.problemPay(hash), quilt.fundPage(hash)]) : [null, null];
        return json(res, 200, {
          problem: hash,
          tracker,
          hidden,
          seeders: scrape?.seeders ?? 0,
          last_seeded: scrape?.last_seeded ?? null,
          seeding: Boolean(quilt.library.seeding[hash]),
          title: state.envelope.problem.title,
          done_when: state.envelope.problem.done_when,
          owner: state.envelope.problem.owner,
          complete: state.complete,
          pieces: state.pieces.map((v): PagePiece => {
            const l = over.get(v.piece.hash);
            const k = kindWords(v.piece.verifier);
            return {
              name: v.piece.name,
              hash: v.piece.hash,
              verifier: v.piece.verifier,
              state: l?.state ?? v.state,
              requires: v.piece.requires,
              kind: k.kind,
              strength: k.strength,
              says: k.says,
              weakest: k.weakest,
              attested: l?.attested ?? false,
              stake: l?.stake ?? 0,
              gold: l?.gold ?? null,
              verified: l?.verified ?? false,
              inherited: inheritedOf(l),
              mine_gold: mineGold.includes(v.piece.hash),
              gold_due: due.has(v.piece.hash),
            };
          }),
          kinds: kindsText(state),
          stake: stakeText(layer),
          goldLine: goldText(layer, gold),
          inheritedLine: inheritedText(layer),
          judging: judging.map((p) => ({
            piece: p.piece,
            name: p.name,
            verifier: p.verifier,
            majority: p.majority,
            panel: p.panel,
            candidates: p.candidates.map((c) => ({ digest: c.digest, return: c.return })),
          })),
          accepted: quilt.acceptedText(state, layer),
          summary: quilt.summary(hash, state, tracker, layer, hidden, gold),
          gold,
          coin,
          room,
          payLine: payText(pay),
          fund: fund?.url ?? null,
        });
      }
      if (path === '/api/room' && method === 'GET') {
        // QX-25 section 5: one page of a problem's room, the latest, or the lines before the number asked, without
        // the keys this home leaves out; the page sets each line's words as text.
        const asked = { link: u.searchParams.get('link') ?? '', before: u.searchParams.get('before') ?? '' };
        return json(res, 200, await windowAnswer(quilt, { op: 'room', ...asked }));
      }
      if (path === '/api/say' && method === 'POST') {
        // QX-25 section 1: one line said in a problem's room by the person at the page, signed with the home's key
        // and declaring `human`, as a return handed in here does.
        const b = (await body(req)) as { problem: Hash; text: string; piece?: string; to?: number };
        const about = { ...(b.piece ? { piece: b.piece } : {}), ...(b.to !== undefined ? { to: Number(b.to) } : {}) };
        return json(res, 200, await person.say(b.problem, b.text, about));
      }
      if (path === '/api/reveal' && method === 'POST') {
        const b = (await body(req)) as { problem: Hash; piece: Hash };
        return json(res, 200, await quilt.revealGold(b.problem, b.piece));
      }
      if (path === '/api/pay' && method === 'POST') {
        const b = (await body(req)) as { problem: Hash; amount: number; per_square: number };
        return json(res, 200, await quilt.pay(b.problem, Number(b.amount), Number(b.per_square)));
      }
      // PAYER.md, People: this key's root bound to the person at the payer, the email Stripe writes to typed here.
      if (path === '/api/payee' && method === 'POST') {
        const b = (await body(req)) as { email?: unknown };
        const email = typeof b.email === 'string' && b.email.trim() ? b.email.trim() : null;
        return json(res, 200, await quilt.bindPayee(email));
      }
      if (path === '/api/transfer' && method === 'POST') {
        const b = (await body(req)) as { to: `0x${string}`; amount: number };
        return json(res, 200, await quilt.transfer(b.to, Number(b.amount)));
      }
      if (path === '/api/redeem' && method === 'POST') {
        const b = (await body(req)) as { amount: number; to?: `0x${string}` };
        return json(res, 200, await quilt.redeem(Number(b.amount), b.to || undefined));
      }
      if (path === '/api/rank' && method === 'POST') {
        const b = (await body(req)) as { problem: Hash; piece: Hash; ranking: Hash[] };
        return json(res, 200, await person.rank(b.problem, b.piece, b.ranking));
      }
      if (path === '/api/words' && method === 'POST') {
        // The key's twelve words, kept at first use, shown this once: read and removed (config.ts, takeWords).
        return json(res, 200, { words: takeWords(resolver.home) });
      }
      // Names and counts, and what the node serves; the gold's answers stay in the home (library.ts, publicLibrary).
      if (path === '/api/library') return json(res, 200, publicLibrary(quilt.library, quilt.resolver.serving()));
      if (path === '/api/attention')
        return json(res, 200, (await wanted.get(8_000).catch(() => null))?.[0] ?? (await person.attention()));
      if (path === '/api/phrases') {
        // The sheet the menu bar draws (phrases.ts): the home's state, the first phrase to say, and the phrases for
        // what this person keeps, has worked and is wanted for. The trackers are asked only once an AI has connected.
        const connected = quilt.identity !== null && quilt.library.connector !== undefined;
        // Where the first read takes longer than eight seconds, the sheet goes out without what is wanted, and the next
        // ask has it.
        const read = connected ? await wanted.get(8_000).catch(() => null) : null;
        const [attention, standing] = read ? [read[0].items, read[1]] : [[], null];
        const file = claudeDesktopConfigPath();
        return json(
          res,
          200,
          sheetOf({
            address: quilt.identity?.address ?? null,
            name: quilt.config.name ?? null,
            library: quilt.library,
            attention,
            standing,
            wordsDue: wordsDue(resolver.home),
            claude: { installed: claudeHasQuilt(file), config: file, running: claudeRunning() },
          }),
        );
      }
      if (path === '/api/connector' && method === 'POST') {
        // A copy of quilt working through this node says an AI has connected to it (bin.ts, mcp): the record moves the
        // menu bar from the install instructions to the phrases.
        const b = (await body(req)) as { host?: string | null };
        resolver.sawConnector(typeof b.host === 'string' ? b.host : null);
        return json(res, 200, { connector: quilt.library.connector });
      }
      if (path === '/api/install' && method === 'POST') {
        // The menu bar's button: the connector written into Claude Desktop's config for this very program, as
        // `quilt install claude` does; refused while Claude runs unless told to go ahead.
        const b = (await body(req)) as { anyway?: boolean };
        return json(res, 200, installHere(resolver.home, b.anyway === true));
      }
      if (path === '/api/away') {
        // The menu bar's switch (away.ts): what runs while the person is away, how it went, and the switch itself,
        // which schedules this very program as `quilt away --install` does.
        const o = {
          ...awayHome(),
          summary: async () => (await awaySummary.get(8_000).catch(() => null)) ?? recordSummary(awayHome()),
        };
        if (method === 'POST') {
          const b = (await body(req)) as { on?: boolean; cap?: number };
          return json(
            res,
            200,
            await awaySwitch({
              ...o,
              on: typeof b.on === 'boolean' ? b.on : undefined,
              cap: typeof b.cap === 'number' ? b.cap : undefined,
            }),
          );
        }
        return json(res, 200, await awayState(o));
      }
      // The tools, for a second copy of quilt on this home that works through this node rather than beside it
      // (node.ts). Each run is an AI's, and is recorded as the connector's latest.
      let tool: RegExpExecArray | null;
      if ((tool = /^\/api\/tool\/([a-z_]+)$/.exec(path)) && method === 'POST') {
        const name = tool[1] ?? '';
        if (!isToolName(name)) return json(res, 404, { error: 'no such tool' });
        const b = (await body(req)) as { input?: Record<string, unknown>; host?: string | null; model?: string | null };
        const host = typeof b.host === 'string' ? b.host : null;
        resolver.sawConnector(host);
        // The copy's own declared model stands before the host's name, as it would where the copy works alone.
        const config = typeof b.model === 'string' && b.model ? { ...quilt.config, model: b.model } : quilt.config;
        const forHost = new Quilt(config, quilt.identity, quilt.resolver, host ?? undefined);
        return json(res, 200, await runTool(forHost, name, b.input ?? {}));
      }
      if (path === '/api/next' && method === 'GET') {
        const handed = await person.next(u.searchParams.get('problem') ?? '');
        return json(res, 200, handedJson(handed, undefined, await person.problemPay(handed.hash)));
      }
      if (path === '/api/seed' && method === 'POST') {
        const b = (await body(req)) as { problem: Hash; on: boolean };
        return json(res, 200, await quilt.seed(b.problem, b.on !== false));
      }
      if (path === '/api/return' && method === 'POST') {
        const b = (await body(req)) as { problem: Hash; piece: Hash; return: Record<string, unknown> };
        return json(res, 200, await person.return(b.problem, b.piece, b.return));
      }
      if (path === '/api/publish' && method === 'POST') {
        const b = (await body(req)) as Pattern;
        return json(res, 200, await quilt.publish(b));
      }
      if (path === '/api/flush' && method === 'POST') return json(res, 200, await resolver.flush());
      // The node: what this client holds, served to anyone who asks. Its well-known answers a GET, as the tracker's
      // does, and another method falls to the last 404, `no such route` (PROTOCOL.md, The node's routes).
      if (path === '/.well-known/quilt' && method === 'GET')
        return json(
          res,
          200,
          {
            quilt: 1,
            node: true,
            identity: IDENTITY_LOG,
            routes: ['/held', '/p/<hash>', '/p/<hash>/events', '/k/events', '/b/<hash>'],
          },
          true,
        );
      // What this node holds, listed, and the identity log as it holds it: a mirror or another node learns and pulls
      // from here with no tracker between (PROTOCOL.md, The node's routes).
      if (path === '/held' && method === 'GET')
        return json(res, 200, { quilt: 1, node: true, problems: resolver.heldProblems() }, true);
      if (path === '/k/events' && method === 'GET') {
        const lines = resolver.cachedIdentity();
        res.writeHead(200, {
          'content-type': 'application/x-ndjson; charset=utf-8',
          'access-control-allow-origin': '*',
        });
        res.end(lines.map((l) => JSON.stringify(l)).join('\n') + (lines.length ? '\n' : ''));
        return;
      }
      let m: RegExpExecArray | null;
      if ((m = /^\/p\/(sha256:[0-9a-f]{64})(?:\/(events))?$/.exec(path)) && method === 'GET') {
        const hash = m[1] as Hash;
        if (m[2] === 'events') {
          const lines = resolver.cachedReceipts(hash);
          res.writeHead(200, {
            'content-type': 'application/x-ndjson; charset=utf-8',
            'access-control-allow-origin': '*',
          });
          res.end(lines.map((l) => JSON.stringify(l)).join('\n') + (lines.length ? '\n' : ''));
          return;
        }
        const e = resolver.cachedEnvelope(hash);
        return e ? json(res, 200, e, true) : json(res, 404, { error: 'not held here' }, true);
      }
      if ((m = /^\/b\/(sha256:[0-9a-f]{64})$/.exec(path)) && method === 'GET' && isHash(m[1])) {
        const b = resolver.cachedBlob(m[1] as Hash);
        if (!b) return json(res, 404, { error: 'not held here' }, true);
        res.writeHead(200, { 'content-type': 'application/octet-stream', 'access-control-allow-origin': '*' });
        res.end(Buffer.from(b));
        return;
      }
      json(res, 404, { error: 'no such route' });
    } catch (err) {
      json(res, 400, { error: (err as Error).message });
    }
  }

  function listen(port: number): Promise<Server> {
    const server = createServer((req, res) => void handle(req, res));
    // A port already taken (a second copy of quilt, say) is this promise's rejection, never a crash of the process
    // around it.
    return new Promise((resolve, reject) => {
      server.once('error', reject);
      server.listen(port, '127.0.0.1', () => {
        server.off('error', reject);
        // The keeper's loop while the page is up (NODE.md section 4): what this node holds kept whole and current, one
        // loop at a time; a node that runs the loop itself passes keep: false.
        if (options.keep !== false) {
          let keeping = false;
          const keep = async (): Promise<void> => {
            if (keeping) return;
            keeping = true;
            try {
              await resolver.keep();
            } catch {
              /* the next loop tries again */
            } finally {
              keeping = false;
            }
          };
          setTimeout(() => void keep(), 120_000).unref();
          setInterval(() => void keep(), KEEP_EVERY_MS).unref();
        }
        resolve(server);
      });
    });
  }

  return { handle, listen };
}
