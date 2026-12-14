#!/usr/bin/env tsx
/**
 * quilt: the thing a person opens, and the MCP server their AI connects to.
 *
 *   quilt init [--phrase "twelve words"] [--secret <hex>] [--from <address>] [--words]
 *                                                         make or import the key; --from brings a hosted address's key
 *                                                         home. The twelve words are shown once at a terminal; with no
 *                                                         terminal they are kept beside the key, unshown, unless
 *                                                         --words asks for them
 *   quilt words                                           the twelve words kept at the key's making, shown once, at a
 *                                                         terminal alone
 *   quilt me                                              the address, name, model, trackers, queue, and the standing a
 *                                                         tracker computes (what is locked, what is free)
 *   quilt mcp                                             the MCP server over stdio, with the page on localhost (what a
 *                                                         chat client starts); through the node already holding this
 *                                                         home's page when there is one
 *   quilt serve [--port 3978]                             the page and the node alone
 *   quilt open <link>
 *   quilt search <words>
 *   quilt read <link>                                     open and read print the text quilt_open and quilt_read give
 *                                                         (tools.ts), so the command line and the connector say one
 *                                                         thing
 *   quilt next [problem] [--json]                         next prints the text quilt_next gives; --json: the piece as
 *                                                         one object, its seams quoted with their signers named, for a
 *                                                         program that works it
 *   quilt return <problem> <piece> '<json>' ['<rests json>']
 *                                                         the rests (QX-19): [{ field, url, passage }], what each field
 *                                                         rests on; the page is fetched and the trace posted
 *   quilt return <problem> <piece> --patch <file>         the return of a code piece, { patch }, read from a file as
 *                                                         git wrote it; a piece is named by its hash or its name
 *   quilt return <problem> <piece> '<json>' --seal        a sealed return (QX-28): the commit posted and the answer
 *                                                         kept in this home until the readings the piece wants are
 *                                                         committed or the claim on it is about to lapse
 *   quilt reveal [--all] [--wait <minutes>]               the sealed answers this home holds, each revealed once due;
 *                                                         --all reveals every one now, --wait asks again each half
 *                                                         minute until none is held or the minutes pass
 *   quilt decline <problem> <piece> <reason>
 *   quilt seed <problem> on|off                           keep a problem: a seed event on its log, and the problem in
 *                                                         the standing list
 *   quilt publish <pattern.json>
 *   quilt name <name>
 *   quilt flush
 *   quilt keep                                            the keeper's loop once: the queue sent, then every problem
 *                                                         this node holds pulled again from where it is held, its chain
 *                                                         kept where it only grew, the reads its traces name fetched
 *                                                         (the page runs it every half hour, the away turn every hour)
 *   quilt stake <problem> <min> [<family> ...]            the owner's stake rule (QX-15): what a claim on the pieces
 *                                                         locks; 0 asks nothing
 *   quilt gold commit <problem> <answers.json>            the owner's gold after publishing (QX-16): piece names to
 *                                                         answers, as a pattern's gold.answers; the stake follows the
 *                                                         shares
 *   quilt gold reveal [<problem> <piece>]                 the owner's reveal of the gold committed on a piece (QX-16),
 *                                                         from this home's library; with no piece, every piece whose
 *                                                         gold is due (its window open and not yet revealed), as each
 *                                                         `quilt away` turn does before its agent
 *   quilt gold due                                        the pieces whose gold is due, with nothing posted
 *   quilt tests commit <problem> <tests.json>             the owner's hidden tests (QX-26): piece names to the path
 *                                                         each test is laid at and the file it is read from,
 *                                                         { "<piece>": { "file", "from" } }, committed blind
 *   quilt tests reveal [<problem> <piece>]                the owner's reveal of the test committed on a piece, its
 *                                                         bytes put first; with no piece, every piece whose test is
 *                                                         due, as each `quilt away` turn does
 *   quilt tests due                                       the pieces whose hidden test is due, with nothing posted
 *   quilt sharpen [<problem>]                             the owner's sharpening of a brief two grounded readings read
 *                                                         apart (QX-19), the sentence from the agent CLI on this
 *                                                         machine; every owned problem, or one
 *   quilt freeze <problem> [off]                          the owner's freeze of a brief in this home: no sharpening
 *                                                         from then on, so no version republishes it; off thaws it
 *   quilt propose <problem> <name> <piece.json> <why>     a piece proposed beside a problem (QX-22): its name, the
 *                                                         piece as a pattern writes one, and the reason for it
 *   quilt proposals <problem> [--json]                    the pieces proposed beside a problem, as quilt_read says
 *                                                         them; --json: the list as the tracker gives it
 *   quilt take [<problem> [<name> ...]]                   the owner's take of proposed pieces into a version (QX-22):
 *                                                         every owned problem, or one, by the default; a name, a hash
 *                                                         or an event's id takes that piece and raises the budget to
 *                                                         fit
 *   quilt fork <problem> [<name> ...]                     a fork of a problem under this home's key (QX-23): every
 *                                                         piece kept under the hash it had, and each proposed piece
 *                                                         named, by its name, its hash or its event's id, added
 *   quilt room <problem> [--since <n>] [--before <n>] [--limit <n>] [--json]
 *                                                         a problem's room (QX-25): the lines said beside it, as
 *                                                         quilt_room says them, the latest or those after or before a
 *                                                         line; --json: the listing as the tracker gives it
 *   quilt say <problem> <text> [--piece <name>] [--to <n>]
 *                                                         one line said in a problem's room (QX-25), about a piece
 *                                                         where one is named and answering the line numbered
 *   quilt pay <problem> <amount> <per_square>             coin escrowed to a problem on the coin's home (QX-17), paid
 *                                                         per accepted square
 *   quilt balance                                         this key's coin at the first tracker that carries one
 *   quilt transfer <to> <amount>                          coin moved to an address on the coin log, from the time the
 *                                                         home's parameters name
 *   quilt redeem <amount> [to]                            coin taken off the ledger for minting on the chain (the door
 *                                                         out)
 *   quilt payee [<email>]                                 this key's root bound to a person at the payer its trackers
 *                                                         name (QX-27, docs/PAYER.md): the email Stripe writes to, for
 *                                                         a root new to the payer; prints the link to Stripe's
 *                                                         onboarding, good for an hour
 *   quilt challenge <problem> <piece> <stake> <ground>
 *   quilt verdict <problem> <piece> <challenge> <challenger|author> ['<json>']
 *   quilt rank <problem> <piece> <digest> [<digest>...]   a judge's ranking of a piece's candidates, first choice first
 *   quilt hide <id or hash> <why> [--lift]                a maintainer's takedown on this client's trackers, or its
 *                                                         lift
 *   quilt install claude [--anyway]                       the connector written into Claude Desktop's config (run it
 *                                                         while Claude is closed)
 *   quilt away [--cap N] [--install|--uninstall|--status|--summary] [--json]
 *                                                         one piece an hour while nobody is here, through Claude Code
 *                                                         or Codex on the person's own plan (away.ts): a turn, the cap,
 *                                                         the schedule, where it stands
 *   quilt help                                            the commands, one a line (USAGE); --help and -h print it
 *                                                         too, after any command
 *
 * Started by a chat client (no TTY on stdin) with no command, it runs `mcp`. Logs go to stderr; stdout is the protocol.
 */
import { readFileSync } from 'node:fs';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { type DeclineReason, type Hash, type PieceDef, isHash } from '@bitquilt/core';
import { NEEDS_AGENT, RUN_TIMEOUT_MS, agentSentence, findAgent, searchDirs } from './agents.js';
import { awayCli } from './away.js';
import { type SentenceAsk, handedJson, sentenceAsk } from './render.js';
import { type Config, createKey, ensureHome, loadConfig, loadKey, quiltHome, saveConfig, takeWords } from './config.js';
import { entryHere, installHere } from './install.js';
import type { Side } from './listings.js';
import type { RestAsked } from './trace.js';
import { createMcpServer } from './mcp.js';
import { probeNode, remoteRunner } from './node.js';
import { createPage } from './page.js';
import { type Pattern, Quilt } from './quilt.js';
import { Resolver } from './resolver.js';
import { type ToolRunner, localRunner, runTool } from './tools.js';

const args = process.argv.slice(2);
const flag = (name: string): string | undefined => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
// The command is the first argument that is neither a flag nor the value after one; none at a terminal means `me`, none
// under a chat client (no TTY) means `mcp`.
const command =
  args.find((a) => !a.startsWith('--') && args[args.indexOf(a) - 1]?.startsWith('--') !== true) ??
  (process.stdin.isTTY ? 'me' : 'mcp');
const home = ensureHome(quiltHome());
const config: Config = loadConfig(home);
const log = (s: string) => process.stderr.write(s + '\n');

/** The arguments that are neither a flag nor the value one of the flags in `valued` takes. */
const wordsOf = (list: string[], valued: string[]): string[] =>
  list.filter((a, i) => !a.startsWith('--') && !valued.includes(list[i - 1] ?? ''));

/** A Quilt over this home for one command, declaring the host named. */
function make(hostName?: string): Quilt {
  return new Quilt(config, loadKey(home), new Resolver(config, home), hostName);
}

/**
 * A problem as the command line names it: its hash, or a link or a slug, opened as `quilt next` opens one. A program
 * that was handed a piece by the problem's slug hands its answer back by the same word.
 */
async function problemOf(quilt: Quilt, problem: string): Promise<Hash> {
  return isHash(problem) ? problem : (await quilt.open(problem)).hash;
}

/**
 * A piece as the command line names it: its hash, or its name on the problem, which `quilt next` prints first and a
 * person or a program reaches for.
 */
async function pieceOf(quilt: Quilt, problem: Hash, piece: string): Promise<Hash> {
  if (isHash(piece)) return piece;
  const found = (await quilt.open(problem)).state.pieces.find((v) => v.piece.name === piece);
  if (!found) throw new Error(`no piece named ${piece} on that problem`);
  return found.piece.hash;
}

/**
 * The commands, one a line, as `quilt help` prints them. A program that drives quilt from a shell asks for help before
 * anything else, and a command line that answered `--help` by running a command posted an event to a problem named
 * `--help`.
 */
const USAGE = `quilt, a client of BitQuilt. Each command and what it takes:

  quilt init [--phrase "twelve words"] [--secret <hex>] [--from <address>] [--words]   make or import the key
  quilt words                                         the twelve words kept at the key's making, once, at a terminal
  quilt me                                            the address, the model, the trackers and the standing
  quilt mcp                                           the MCP server over stdio, as a chat client starts it
  quilt serve [--port 3978]                           the page on localhost, and the node
  quilt open <link>                                   a problem: what it asks and where it stands
  quilt search <words>                                the problems that hold every word
  quilt read <link>                                   what was accepted on a problem, and its answers by key
  quilt next [problem] [--json]                       a piece handed over and claimed; --json for a program
  quilt return <problem> <piece> '<json>' ['<rests json>']   an answer handed back, with what it rests on
  quilt return <problem> <piece> --patch <file>       a code piece's patch handed back, read from a file
  quilt return <problem> <piece> '<json>' --seal      an answer committed now and revealed once its partner commits
  quilt reveal [--all] [--wait <minutes>]             the sealed answers this home holds, revealed once due
  quilt decline <problem> <piece> <reason>            a piece handed back unanswered
  quilt seed <problem> on|off                         keep a problem
  quilt publish <pattern.json>                        publish a pattern
  quilt name <name>                                   a name for this key
  quilt flush                                         send the events that wait in the queue
  quilt keep                                          the keeper's loop once
  quilt stake <problem> <min> [<family> ...]          the owner's stake rule
  quilt gold commit|reveal|due ...                    the owner's gold
  quilt tests commit|reveal|due ...                   the owner's hidden tests
  quilt sharpen [<problem>]                           the owner's sharpening of a brief
  quilt freeze <problem> [off]                        the owner's freeze of a brief
  quilt propose <problem> <name> <piece.json> <why>   a piece proposed beside a problem
  quilt proposals <problem> [--json]                  the pieces proposed beside a problem
  quilt take [<problem> [<name> ...]]                 the owner's take of proposed pieces
  quilt fork <problem> [<name> ...]                   a fork of a problem
  quilt room <problem> [--since <n>] [--before <n>] [--limit <n>] [--json]   a problem's room
  quilt say <problem> <text> [--piece <name>] [--to <n>]   one line said in a problem's room
  quilt pay <problem> <amount> <per_square>           coin escrowed to a problem
  quilt balance                                       this key's coin
  quilt transfer <to> <amount>                        coin moved to an address
  quilt redeem <amount> [to]                          coin taken off the ledger for the chain
  quilt payee [<email>]                               this key bound to a person at the payer, to be paid
  quilt challenge <problem> <piece> <stake> <ground>  a challenge of an acceptance
  quilt verdict <problem> <piece> <challenge> <challenger|author> ['<json>']   a judge's verdict
  quilt rank <problem> <piece> <digest> [<digest>...] a judge's ranking of candidates
  quilt hide <id or hash> <why> [--lift]              a maintainer's takedown, or its lift
  quilt install claude [--anyway]                     the connector written into Claude Desktop's config
  quilt away [--cap N] [--install|--uninstall|--status|--summary] [--json]   a piece an hour while nobody is here
  quilt help                                          this list

A problem is named by its hash or a link, and a piece by its hash or its name on the problem.
QUILT_HOME names the folder the key is kept in, QUILT_TRACKERS the trackers asked, and QUILT_MODEL the model declared.
With no command, at a terminal it prints me, and started by a chat client it runs mcp.`;

async function main(): Promise<void> {
  // Help before any command, so `quilt return --help` runs nothing.
  if (command === 'help' || args.includes('--help') || args.includes('-h')) {
    console.log(USAGE);
    return;
  }
  switch (command) {
    case 'init': {
      // Two programs read the lines this prints by position, and test/init.test.ts holds them. deploy/house.sh keeps
      // the first line alone, the address, so the twelve words stay out of the docker log. apps/mac's Node.swift takes
      // the line after the one starting "Phrase" as the words, and reads a line starting "The key came home" as a key
      // home.
      const phrase = flag('--phrase');
      const from = flag('--from');
      let secret = flag('--secret');
      if (from) {
        // An address on a tracker (the hosted on-ramp, /join): its key, fetched once from <address>/key, comes home
        // with the standing and coin it earned; the address is spent from then.
        const r = await fetch(`${from.replace(/\/+$/, '')}/key`, { signal: AbortSignal.timeout(15000) });
        if (!r.ok) throw new Error(`the tracker did not hand over the key: ${r.status}`);
        const j = (await r.json()) as { secret?: string };
        if (typeof j.secret !== 'string') throw new Error('the address answered without a key');
        secret = j.secret;
      }
      // The twelve words go to a terminal, or to a program that asks for them with --words, as Node.swift does to show
      // them itself. With neither, as under an agent's shell or a pipe, they are kept beside the key for `quilt words`
      // or the page to show once (config.ts, `takeWords`), so no transcript or log holds the key; and the line that
      // says so starts with no "Phrase", so nothing reads the line after it as the words.
      const show = process.stdout.isTTY === true || args.includes('--words');
      const { identity, phrase: shown } = createKey(home, {
        ...(phrase ? { phrase } : {}),
        ...(secret ? { secretHex: secret } : {}),
        keepWords: !show,
      });
      saveConfig(config, home);
      console.log(`Address: ${identity.address}`);
      if (shown && show)
        console.log(`Phrase (shown once; it is the key, write it down and keep it to yourself):\n  ${shown}`);
      else if (shown)
        console.log(
          'The twelve words are kept beside the key, unshown: `quilt words` at a terminal shows them once, and so does the page.',
        );
      if (from) console.log('The key came home from the address; that address is spent now.');
      console.log(`Kept at ${home}`);
      return;
    }
    case 'words': {
      // The twelve words kept at the key's making, shown once and removed (config.ts, `takeWords`), at a terminal
      // alone, so that a pipe, a transcript or a log does not come to hold the key.
      if (process.stdout.isTTY !== true)
        throw new Error('the twelve words are shown at a terminal, or at the page, and not into a pipe or a log');
      const words = takeWords(home);
      console.log(
        words
          ? `Phrase (shown once; it is the key, write it down and keep it to yourself):\n  ${words}`
          : 'No words wait here: they were shown already, or the key came from a phrase or a secret.',
      );
      return;
    }
    case 'me': {
      const quilt = make();
      console.log(JSON.stringify({ ...quilt.me(), standing: await quilt.standing() }, null, 2));
      return;
    }
    case 'stake': {
      console.log(
        JSON.stringify(await make().stakeRule(args[1] as `sha256:${string}`, Number(args[2]), args.slice(3))),
      );
      return;
    }
    case 'pay': {
      console.log(
        JSON.stringify(await make().pay(args[1] as `sha256:${string}`, Number(args[2]), Number(args[3])), null, 2),
      );
      return;
    }
    case 'balance': {
      console.log(JSON.stringify(await make().coin(), null, 2));
      return;
    }
    case 'transfer': {
      console.log(JSON.stringify(await make().transfer(args[1] as `0x${string}`, Number(args[2])), null, 2));
      return;
    }
    case 'payee': {
      // PAYER.md, People: the root's statement signed here, the link printed for the person to open in a browser.
      console.log(JSON.stringify(await make().bindPayee(args[1] ?? null), null, 2));
      return;
    }
    case 'redeem': {
      console.log(
        JSON.stringify(await make().redeem(Number(args[1]), args[2] ? (args[2] as `0x${string}`) : undefined), null, 2),
      );
      return;
    }
    case 'tests': {
      if (args[1] === 'commit') {
        const file = JSON.parse(readFileSync(args[3] ?? '', 'utf8')) as Record<string, { file: string; from: string }>;
        const tests: Record<string, { file: string; text: string }> = {};
        for (const [name, t] of Object.entries(file))
          tests[name] = { file: t.file, text: readFileSync(t.from, 'utf8') };
        console.log(JSON.stringify(await make().commitHiddenTests(args[2] as `sha256:${string}`, tests), null, 2));
        return;
      }
      if (args[1] === 'due') {
        console.log(JSON.stringify(await make().revealTestsDue(false), null, 2));
        return;
      }
      if (args[1] !== 'reveal') {
        log('tests: commit, reveal and due are the subcommands');
        process.exit(2);
      }
      // No piece named: every piece whose test is due, as the away turn reveals them.
      if (!args[2]) {
        console.log(JSON.stringify(await make().revealTestsDue(), null, 2));
        return;
      }
      console.log(
        JSON.stringify(
          await make().revealHiddenTest(args[2] as `sha256:${string}`, args[3] as `sha256:${string}`),
          null,
          2,
        ),
      );
      return;
    }
    case 'gold': {
      if (args[1] === 'commit') {
        const file = JSON.parse(readFileSync(args[3] ?? '', 'utf8')) as
          | Record<string, Record<string, unknown>>
          | { answers: Record<string, Record<string, unknown>>; stake?: number };
        const given =
          'answers' in file && typeof file.answers === 'object'
            ? (file as { answers: Record<string, Record<string, unknown>>; stake?: number })
            : { answers: file as Record<string, Record<string, unknown>> };
        console.log(
          JSON.stringify(await make().commitGold(args[2] as `sha256:${string}`, given.answers, given.stake), null, 2),
        );
        return;
      }
      if (args[1] === 'due') {
        console.log(JSON.stringify(await make().revealDue(false), null, 2));
        return;
      }
      if (args[1] !== 'reveal') {
        log('gold: commit, reveal and due are the subcommands');
        process.exit(2);
      }
      // No piece named: every piece whose gold is due, as the away turn reveals them.
      if (!args[2]) {
        console.log(JSON.stringify(await make().revealDue(), null, 2));
        return;
      }
      console.log(
        JSON.stringify(await make().revealGold(args[2] as `sha256:${string}`, args[3] as `sha256:${string}`), null, 2),
      );
      return;
    }
    case 'mcp': {
      // One resolver, so every Quilt this process makes (one per host that connects, and the person's) shares one
      // library.
      const identity = loadKey(home);
      const resolver = new Resolver(config, home);
      const quiltFor = (hostName?: string) => new Quilt(config, identity, resolver, hostName);
      const alone = (): ToolRunner => {
        const quilt = quiltFor();
        const person = Quilt.asPerson(config, identity, resolver);
        createPage({ quilt, person, resolver })
          .listen(config.port)
          .then(() => log(`quilt page at http://localhost:${config.port}/`))
          .catch((e) => log(`page not started: ${(e as Error).message}`));
        return localRunner(quiltFor);
      };
      const node = await probeNode(config.port, identity?.address ?? null);
      let run: ToolRunner;
      if (node.found === 'mine') {
        log(`quilt works through the node at http://127.0.0.1:${config.port}/, which holds this home's page`);
        run = remoteRunner(`http://127.0.0.1:${config.port}/`, alone, fetch, log, config.model);
      } else {
        if (node.found === 'other')
          log(
            `port ${config.port} is held by another quilt (key ${node.address ?? 'none'}) or another program; this copy works alone, without the page`,
          );
        run = alone();
      }
      // The AI that connects is recorded for the menu bar (phrases.ts): through the node when there is one, else in
      // this copy's library.
      const connected = (host: string | null) => {
        if (node.found !== 'mine') return resolver.sawConnector(host);
        fetch(`http://127.0.0.1:${config.port}/api/connector`, {
          method: 'POST',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ host }),
          signal: AbortSignal.timeout(3000),
        }).catch(() => resolver.sawConnector(host));
      };
      const server = createMcpServer(run, { connected });
      await server.connect(new StdioServerTransport());
      log(`quilt mcp connected; key ${identity?.address ?? 'none yet; one is made at first use'}`);
      return;
    }
    case 'serve': {
      const quilt = make();
      const port = Number(flag('--port') ?? config.port);
      await createPage({
        quilt,
        person: Quilt.asPerson(config, quilt.identity, quilt.resolver),
        resolver: quilt.resolver,
      }).listen(port);
      console.log(`quilt page at http://localhost:${port}/`);
      return;
    }
    // open, read and next print the tools' own text (tools.ts, runTool), so a line added to a tool reaches the command
    // line with it.
    case 'open': {
      console.log((await runTool(make(), 'quilt_open', { link: args[1] ?? '' })).text);
      return;
    }
    case 'read': {
      console.log((await runTool(make(), 'quilt_read', { problem: args[1] ?? '' })).text);
      return;
    }
    case 'search': {
      const found = await make().search(args.slice(1).join(' '));
      console.log(JSON.stringify(found, null, 2));
      return;
    }
    case 'next': {
      const problem = args.slice(1).find((a) => a !== '--json') ?? '';
      // --json: the piece as one object a program reads (render.ts, handedJson), the seams in it as quilt_next says
      // them.
      if (args.includes('--json')) {
        const quilt = make();
        const handed = await quilt.next(problem);
        console.log(JSON.stringify(handedJson(handed, undefined, await quilt.problemPay(handed.hash)), null, 2));
        return;
      }
      // QX-19: quilt_next's text carries the seams of a piece whose two readings differ, so a person here sees them
      // too.
      console.log((await runTool(make(), 'quilt_next', { problem })).text);
      return;
    }
    case 'seed': {
      console.log(JSON.stringify(await make().seed(args[1] as `sha256:${string}`, (args[2] ?? 'on') !== 'off')));
      return;
    }
    case 'freeze': {
      console.log(JSON.stringify(await make().freeze(args[1] as `sha256:${string}`, (args[2] ?? 'on') !== 'off')));
      return;
    }
    case 'propose': {
      // QX-22 section 1: one piece put beside a problem, read from a file as a pattern writes one.
      const piece = JSON.parse(readFileSync(args[3] ?? '', 'utf8')) as PieceDef;
      const r = await make().propose(args[1] ?? '', args[2] ?? '', piece, args.slice(4).join(' '));
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'proposals': {
      // QX-22 section 5: the pieces proposed beside a problem, in the words quilt_read gives them; --json: the list as
      // the tracker gives it.
      const quilt = make();
      const { hash, state, tracker } = await quilt.open(args.slice(1).find((a) => a !== '--json') ?? '');
      const list = await quilt.proposals(hash, tracker);
      if (args.includes('--json')) console.log(JSON.stringify(list, null, 2));
      else console.log(quilt.proposedText(list, state) || 'No piece is proposed beside that problem.');
      return;
    }
    case 'room': {
      // QX-25 section 5: a problem's room, in the words quilt_room gives it; --json: the listing as the tracker gives
      // it. The page is the latest lines, or those after --since or before --before.
      const quilt = make();
      const whole = (name: string): number | undefined => (flag(name) === undefined ? undefined : Number(flag(name)));
      const page = { since: whole('--since'), before: whole('--before'), limit: whole('--limit') };
      const problem = wordsOf(args.slice(1), ['--since', '--before', '--limit'])[0] ?? '';
      if (args.includes('--json')) {
        const { hash, tracker } = await quilt.open(problem);
        console.log(JSON.stringify(await quilt.room(hash, tracker, page), null, 2));
      } else console.log((await runTool(quilt, 'quilt_room', { problem, ...page })).text);
      return;
    }
    case 'say': {
      // QX-25 section 1: one line said in a problem's room, about the piece --piece names and answering the line --to
      // numbers; the words after the problem are the line.
      const [problem, ...words] = wordsOf(args.slice(1), ['--piece', '--to']);
      const to = flag('--to');
      const said = await runTool(make(), 'quilt_say', {
        problem: problem ?? '',
        text: words.join(' '),
        ...(flag('--piece') ? { piece: flag('--piece') } : {}),
        ...(to === undefined ? {} : { to: Number(to) }),
      });
      console.log(said.text);
      return;
    }
    case 'take': {
      // QX-22 section 4: the owner's take of proposed pieces into a version. With no problem, every problem this key
      // owns, by the default; with names, those pieces, the budget raised to fit.
      const quilt = make();
      const taken = args[1] ? [await quilt.take(args[1] as `sha256:${string}`, args.slice(2))] : await quilt.takeDue();
      console.log(JSON.stringify(taken, null, 2));
      return;
    }
    case 'fork': {
      // QX-23 section 5: a fork of a problem under this home's key, its pieces kept as they are. With names, each
      // proposed piece named is added, the budget raised to fit.
      const forked = await make().fork(args[1] ?? '', args.slice(2));
      console.log(JSON.stringify(forked, null, 2));
      return;
    }
    case 'sharpen': {
      // QX-19 section 4: the owner's node sharpens its briefs, the sentence for each seam from the agent CLI on this
      // machine.
      const quilt = make();
      const agent = findAgent(searchDirs(process.env));
      if (!agent) {
        log(NEEDS_AGENT);
        process.exit(2);
      }
      const ask = (q: SentenceAsk) =>
        agentSentence(agent, sentenceAsk(q), { cwd: quilt.resolver.home, env: process.env, timeoutMs: RUN_TIMEOUT_MS });
      console.log(
        JSON.stringify(
          args[1] ? [await quilt.sharpen(args[1] as `sha256:${string}`, ask)] : await quilt.sharpenDue(ask),
          null,
          2,
        ),
      );
      return;
    }
    case 'return': {
      // QX-19: a fourth argument, the rests as JSON, is what each field rests on; the page is fetched and the trace
      // posted after the reveal.
      // --patch <file>: a code piece's return, { patch }, read from the file as git wrote it, so that no shell quotes a
      // diff or drops its last newline on the way.
      // --seal (QX-28 section 1): the commit posted and the answer kept in this home until `quilt reveal` finds it due.
      const patchFile = flag('--patch');
      const words = wordsOf(args, ['--patch']);
      const rests = !patchFile && words[4] ? (JSON.parse(words[4]) as RestAsked[]) : [];
      const quilt = make();
      const problem = await problemOf(quilt, words[1] ?? '');
      const piece = await pieceOf(quilt, problem, words[2] ?? '');
      if (args.includes('--seal')) {
        if (patchFile || rests.length) throw new Error('a sealed return takes no patch and no rests');
        const given = JSON.parse(words[3] ?? '{}') as Record<string, unknown>;
        console.log(JSON.stringify(await quilt.seal(problem, piece, given), null, 2));
        return;
      }
      const r = await quilt.return(
        problem,
        piece,
        patchFile
          ? { patch: readFileSync(patchFile, 'utf8') }
          : (JSON.parse(words[3] ?? '{}') as Record<string, unknown>),
        Array.isArray(rests) ? rests : [],
      );
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'reveal': {
      // QX-28 section 2: each sealed answer this home holds, revealed once it is due; --all reveals every one whose
      // commit is received; --wait asks again each half minute until none is held or the minutes pass.
      const quilt = make();
      const until = Date.now() + Number(flag('--wait') ?? 0) * 60_000;
      let report = await quilt.revealSealed({ all: args.includes('--all') });
      const opened = [...report.opened];
      const gone = [...report.gone];
      while (report.waiting.length && Date.now() < until) {
        await new Promise((r) => setTimeout(r, 30_000));
        report = await quilt.revealSealed();
        opened.push(...report.opened);
        gone.push(...report.gone);
      }
      console.log(JSON.stringify({ opened, waiting: report.waiting, gone }, null, 2));
      return;
    }
    case 'decline': {
      // One of the core's DECLINE_REASONS; `decline` refuses any other before it is signed.
      const quilt = make();
      const problem = await problemOf(quilt, args[1] ?? '');
      const r = await quilt.decline(
        problem,
        await pieceOf(quilt, problem, args[2] ?? ''),
        (args[3] ?? 'cannot') as DeclineReason,
      );
      console.log(JSON.stringify(r));
      return;
    }
    case 'challenge': {
      const r = await make().challenge(
        args[1] as `sha256:${string}`,
        args[2] as `sha256:${string}`,
        Number(args[3]),
        args.slice(4).join(' '),
      );
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'verdict': {
      const ret = args[5] ? (JSON.parse(args[5]) as Record<string, unknown>) : undefined;
      const r = await make().verdict(
        args[1] as `sha256:${string}`,
        args[2] as `sha256:${string}`,
        args[3] as `sha256:${string}`,
        args[4] as Side,
        ret,
      );
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'rank': {
      const r = await make().rank(
        args[1] as `sha256:${string}`,
        args[2] as `sha256:${string}`,
        args.slice(3) as `sha256:${string}`[],
      );
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'publish': {
      const pattern = JSON.parse(readFileSync(args[1] ?? '', 'utf8')) as Pattern;
      const r = await make().publish(pattern);
      console.log(JSON.stringify(r, null, 2));
      return;
    }
    case 'name': {
      console.log(JSON.stringify(await make().setName(args.slice(1).join(' '))));
      return;
    }
    case 'hide': {
      const lift = args.includes('--lift');
      console.log(
        JSON.stringify(
          await make().hide(
            args[1] ?? '',
            args
              .slice(2)
              .filter((a) => a !== '--lift')
              .join(' '),
            !lift,
          ),
        ),
      );
      return;
    }
    case 'install': {
      if ((args[1] ?? 'claude') !== 'claude') {
        log('install: claude is the one target so far');
        process.exit(2);
      }
      const r = installHere(home, args.includes('--anyway'));
      if (!r.written) {
        log(`not written: ${r.reason}`);
        process.exit(1);
      }
      console.log(
        `Written to ${r.file}:\n${JSON.stringify(entryHere(home), null, 2)}\nOpen Claude; the quilt tools are there in a new chat.`,
      );
      return;
    }
    case 'away': {
      // One piece an hour while nobody is at the keyboard (away.ts): a turn through an agent CLI on the person's own
      // plan, or the cap, the schedule, the status and the summary of it.
      const r = await awayCli(args, { home, env: process.env, entry: entryHere(home), quilt: () => make() });
      console.log(r.out);
      if (r.code) process.exit(r.code);
      return;
    }
    case 'flush': {
      console.log(JSON.stringify(await new Resolver(config, home).flush()));
      return;
    }
    case 'keep': {
      console.log(JSON.stringify(await new Resolver(config, home).keep()));
      return;
    }
    default:
      log(`unknown command ${command}; \`quilt help\` lists the commands`);
      process.exit(2);
  }
}

main().catch((err) => {
  log((err as Error).message);
  process.exit(1);
});
