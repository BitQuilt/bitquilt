/**
 * rehearse-pay: the money loop walked whole, in Stripe's test mode (docs/PAYER.md, Rehearsing it). A tracker that names
 * a payer, and the payer's routes, are started in this process under one clock the rehearsal turns, so a window closes
 * and an offer ends in seconds. One run publishes a code problem of three pieces with its hidden tests, funds it
 * through Checkout once a worker's root is bound at the payer, has two workers hand in a patch each, runs each
 * patch's check and its hidden test under two runner keys, and then makes the payer's passes: the worker bound to a
 * person is paid, the root bound to no one is held, and at the offer's end the budget no square spent goes back to the
 * poster. Each step is held to what the pay record and the payer's books say, and the run ends by holding the books to
 * Stripe's balance: what moved at Stripe during the run is what the books say moved.
 *
 * The world is kept between runs where a home is given (QUILT_REHEARSAL_HOME, ~/.config/quilt-rehearsal unless set):
 * the tracker's store, the payer's database, the keys and how far the clock was turned, so the worker onboarded once
 * stays onboarded and a second run is a second problem on the same record. Two steps are a person's, on Stripe's own
 * pages: paying the Checkout Session, with Stripe's test card that skips the pending balance, and, once, onboarding
 * the worker's account. The rehearsal prints each address and waits.
 *
 *   QUILT_PAYER_STRIPE_KEY=<a test key> npx tsx scripts/rehearse-pay.ts
 *
 * The checks it runs are its own, on a repository it makes, so they run with sh on this machine and no stranger's code
 * does. A live key is refused. Nothing it prints carries a key.
 */
import { execFileSync, spawn } from 'node:child_process';
import { createHash, randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, writeFileSync } from 'node:fs';
import { type Server, createServer } from 'node:http';
import type { AddressInfo } from 'node:net';
import { homedir, tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { DEFAULT_CONFIG, createKey, loadKey } from '../packages/client/src/config.js';
import { type Pattern, Quilt } from '../packages/client/src/quilt.js';
import { Resolver } from '../packages/client/src/resolver.js';
import { type Address, type Hash, addressOf } from '../packages/core/src/index.js';
import type { StripeDoor } from '../packages/payer/src/door.js';
import { type PassReport, type Payer, payerOf, runPass as payerPass } from '../packages/payer/src/payer.js';
import { handle } from '../packages/payer/src/server.js';
import { LIMITS, type Sandbox, runPass as runnerPass } from '../packages/runner/src/index.js';
import { createTracker } from '../packages/tracker/src/tracker.js';

const HOUR = 3_600_000;
const DAY = 24 * HOUR;

/** What a square of the rehearsal's problem pays, its budget for three, and the accuracy its offer asks, in cents. */
export const TERMS = { per_square: 500, budget: 1500, bar: 8000 };
/** The payer's fee in the rehearsal, in basis points of the budget, so the fee's own way in and back is walked. */
export const FEE = 2000;

/** One thing the rehearsal held, and whether it held. */
export interface Check {
  name: string;
  ok: boolean;
  detail: string;
}

/** What a run of the rehearsal found. */
export interface Rehearsal {
  problem: Hash | null;
  fund: string | null;
  checks: Check[];
  /** The first check that did not hold, or null where every one did. */
  failed: Check | null;
  /** The payer's last pass of the run, with its books and Stripe's balance beside them. */
  last: PassReport | null;
}

/** The two steps that are a person's, and where the rehearsal says how it goes. */
export interface Hands {
  /** The Checkout Session paid: resolves once Stripe would say so. */
  pay(checkout: { url: string; session: string; amount: number }): Promise<void>;
  /** The worker's account onboarded: resolves once Stripe would say it can take a transfer. */
  onboard(person: { link: string; account: string }): Promise<void>;
  say(line: string): void;
}

/** The rehearsal's world: one tracker, one payer, the keys that act in it, and the clock they share. */
export interface World {
  now: () => string;
  /** Turns the clock forward. */
  turn(ms: number): void;
  tracker: string;
  payer: Payer;
  stripe: StripeDoor;
  poster: Quilt;
  /** The worker bound to a person, and the one bound to no one. */
  bound: Quilt;
  unbound: Quilt;
  runners: Uint8Array[];
  /** The folder the run's repository and the runners' work go under. */
  work: string;
  close(): Promise<void>;
}

/** Runs a check on this machine with sh, as the container does: the rehearsal's own check, on its own repository. */
const shSandbox: Sandbox = {
  run: (job) =>
    new Promise((resolve, reject) => {
      const child = spawn('/bin/sh', ['-c', 'if [ -x "$0" ]; then exec "./$0"; else exec /bin/sh "$0"; fi', job.file], {
        cwd: job.dir,
        stdio: 'ignore',
      });
      child.on('error', reject);
      child.on('close', (code) => resolve(code ?? 1));
    }),
};

/**
 * The world opened: under `home`, kept between runs, or in memory and a scratch folder where `home` is null. Every key
 * is made from one seed kept in the home, readable by its owner alone.
 */
export async function openWorld(o: { home: string | null; stripe: StripeDoor }): Promise<World> {
  // The stores load Node's SQLite, whose notice the payer's own program silences first; here it is left to print.
  const { Store } = await import('../packages/tracker/src/store.js');
  const { PayerStore } = await import('../packages/payer/src/store.js');
  const scratch = mkdtempSync(join(tmpdir(), 'quilt-rehearsal-'));
  const home = o.home ?? scratch;
  mkdirSync(home, { recursive: true });
  const seedFile = join(home, 'seed');
  if (!existsSync(seedFile)) {
    writeFileSync(seedFile, randomBytes(32).toString('hex'), { mode: 0o600 });
    chmodSync(seedFile, 0o600);
  }
  const seed = readFileSync(seedFile, 'utf8').trim();
  const secretHex = (name: string): string => createHash('sha256').update(`${seed}:${name}`).digest('hex');
  const secret = (name: string): Uint8Array => Uint8Array.from(Buffer.from(secretHex(name), 'hex'));

  // One clock for the tracker and the payer: the machine's, and as far forward as the runs have turned it.
  const clockFile = join(home, 'clock');
  let offset = existsSync(clockFile) ? Number(readFileSync(clockFile, 'utf8')) || 0 : 0;
  const now = (): string => new Date(Date.now() + offset).toISOString();
  const turn = (ms: number): void => {
    offset += ms;
    writeFileSync(clockFile, String(offset));
  };

  // The payer's routes listen first, so the tracker can name their address, and take the payer once it is made.
  let payer: Payer | null = null;
  const payerServer: Server = createServer((req, res) => {
    if (payer) void handle(payer, req, res);
    else res.writeHead(503).end();
  });
  await new Promise<void>((done) => payerServer.listen(0, '127.0.0.1', () => done()));
  const payerUrl = `http://127.0.0.1:${(payerServer.address() as AddressInfo).port}/`;
  const payerSecret = secret('payer');
  const tracker = createTracker({
    store: new Store(o.home ? join(home, 'tracker.db') : ':memory:'),
    url: 'http://rehearsal.localhost/',
    ipSalt: 'rehearsal',
    now,
    pay: { payer: addressOf(payerSecret), currency: 'usd', unit: 'cent', url: payerUrl },
    limits: { keyPerHour: 100_000, ipPerHour: 100_000 },
  });
  const trackerServer = await tracker.listen(0, '127.0.0.1');
  const trackerUrl = `http://127.0.0.1:${(trackerServer.address() as AddressInfo).port}/`;
  payer = payerOf({
    secret: payerSecret,
    tracker: trackerUrl,
    url: payerUrl,
    store: new PayerStore(o.home ? join(home, 'payer.db') : ':memory:'),
    stripe: o.stripe,
    minimum: 100,
    newDays: 0,
    fee: FEE,
    now,
  });

  /** A Quilt over this tracker, its home under the world's and its key from the seed. */
  const quilt = (name: string, model: string): Quilt => {
    const dir = join(home, name);
    if (!existsSync(join(dir, 'key'))) createKey(dir, { secretHex: secretHex(name) });
    const config = { ...DEFAULT_CONFIG, trackers: [trackerUrl], model };
    return new Quilt(config, loadKey(dir), new Resolver(config, dir), 'rehearsal');
  };
  return {
    now,
    turn,
    tracker: trackerUrl,
    payer,
    stripe: o.stripe,
    poster: quilt('poster', 'anthropic/claude'),
    bound: quilt('worker-bound', 'anthropic/claude'),
    unbound: quilt('worker-unbound', 'openai/gpt'),
    runners: [secret('runner-one'), secret('runner-two')],
    work: scratch,
    close: async () => {
      await new Promise<void>((done) => trackerServer.close(() => done()));
      await new Promise<void>((done) => payerServer.close(() => done()));
    },
  };
}

/** A git repository of the run's own: three values that are wrong at base, and a check for each that asks it fixed. */
function repository(dir: string, names: string[]): { repo: string; base: string } {
  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'user.email=rehearsal@quilt.test', '-c', 'user.name=rehearsal', ...args], { cwd: dir })
      .toString()
      .trim();
  mkdirSync(dir, { recursive: true });
  git('init', '--quiet');
  for (const name of names) {
    for (const file of [`src/${name}.txt`, `checks/${name}/check`])
      mkdirSync(dirname(join(dir, file)), { recursive: true });
    writeFileSync(join(dir, `src/${name}.txt`), 'broken\n');
    writeFileSync(join(dir, `checks/${name}/check`), `#!/bin/sh\ngrep -qx fixed src/${name}.txt\n`);
    chmodSync(join(dir, `checks/${name}/check`), 0o755);
  }
  git('add', '--all');
  git('commit', '--quiet', '--message', 'base');
  return { repo: dir, base: git('rev-parse', 'HEAD') };
}

/** The patch that fixes a piece's value. */
const fix = (name: string): string =>
  [
    `diff --git a/src/${name}.txt b/src/${name}.txt`,
    `--- a/src/${name}.txt`,
    `+++ b/src/${name}.txt`,
    '@@ -1 +1 @@',
    '-broken',
    '+fixed',
    '',
  ].join('\n');

/** Six letters, so a title that carries them reads as no telephone number at the gate. */
const tagOf = (): string => [...randomBytes(6)].map((b) => String.fromCharCode(97 + (b % 26))).join('');

/** A root's line of the tracker's pay state. */
interface RootLine {
  root: string;
  earned: number;
  pending: number;
  paid: number;
  held: number;
  why: string | null;
  due: number;
}

/**
 * One run of the rehearsal over a world: a problem published and funded, two squares made, the bound worker paid, the
 * unbound one held, the unspent budget refunded, and the books held to Stripe's balance. It stops at the first check
 * that does not hold and says which.
 */
export async function rehearse(w: World, hands: Hands): Promise<Rehearsal> {
  const out: Rehearsal = { problem: null, fund: null, checks: [], failed: null, last: null };
  class Stop extends Error {}
  const hold = (name: string, ok: boolean, detail: string): void => {
    const check = { name, ok, detail };
    out.checks.push(check);
    hands.say(`${ok ? 'held' : 'NOT HELD'}: ${name}: ${detail}`);
    if (!ok) {
      out.failed = check;
      throw new Stop();
    }
  };
  const get = async <T>(url: string): Promise<T> => (await (await fetch(url)).json()) as T;
  const payState = () =>
    get<{ offers: { id: string; spent: number; held_for_pending: number }[]; roots: RootLine[] }>(
      `${w.tracker}pay/state`,
    );
  const lineOf = async (root: Address): Promise<RootLine> =>
    (await payState()).roots.find((r) => r.root.toLowerCase() === root.toLowerCase()) ?? {
      root,
      earned: 0,
      pending: 0,
      paid: 0,
      held: 0,
      why: null,
      due: 0,
    };
  const pass = async (): Promise<PassReport> => {
    out.last = await payerPass(w.payer);
    return out.last;
  };
  /** What moved at Stripe outside the payer's books, read once Stripe has written its fee on every payment. */
  const difference = async (): Promise<number | null> => {
    for (let i = 0; i < 20; i++) {
      const r = await pass();
      const fees = w.payer.store
        .funds()
        .every((f) => f.state !== 'paid' || w.payer.store.hasEntry(`fund:${f.id}:stripe_fee`));
      if (r.at_stripe && fees) return r.at_stripe.difference;
      await new Promise((done) => setTimeout(done, 1000));
    }
    return out.last?.at_stripe?.difference ?? null;
  };
  const boundRoot = w.bound.me().address as Address;
  /** The bound worker's pay as its own Quilt reads it from the tracker, in cents. */
  const reads = async (): Promise<string> => {
    const r = (await w.bound.keyPay(boundRoot))?.root;
    return r
      ? `earned ${r.earned}, pending ${r.pending}, paid ${r.paid}, held ${r.held}, due ${r.due}, in cents`
      : 'no pay';
  };
  const unboundRoot = w.unbound.me().address as Address;

  try {
    const before = await difference();
    hold(
      'the books and Stripe are read before anything moves',
      before !== null,
      `Stripe holds ${before} cents the books do not`,
    );
    const startOf = { bound: await lineOf(boundRoot), unbound: await lineOf(unboundRoot) };

    // The poster publishes a code problem of three pieces, with a hidden test committed blind on each.
    const tag = tagOf();
    const names = ['one', 'two', 'three'];
    const workspace = repository(join(w.work, tag, 'repo'), names);
    const pattern = {
      title: `Rehearsal ${tag}: three values to fix`,
      done_when: 'Each check passes on its patch.',
      slug: `rehearsal-${tag}`,
      settings: { challenge_window_h: 1, lease_h: 2, endgame_at: 1, budget: 3, patch_max: 10000 },
      pieces: Object.fromEntries(
        names.map((name) => [
          name,
          {
            verifier: 'check',
            requires: ['shell'],
            brief: `Make the value in src/${name}.txt read fixed.`,
            workspace,
            check: { file: `checks/${name}/check` },
          },
        ]),
      ),
    } as unknown as Pattern;
    const problem = (await w.poster.publish(pattern)).hash as Hash;
    out.problem = problem;
    const committed = await w.poster.commitHiddenTests(
      problem,
      Object.fromEntries(
        names.map((name) => [
          name,
          { file: `checks/${name}/hidden`, text: `#!/bin/sh\ngrep -qx fixed src/${name}.txt\n` },
        ]),
      ),
    );
    hold(
      'a code problem is published with its hidden tests',
      committed.pieces === 3,
      `${problem}, ${committed.pieces} tests committed`,
    );

    // The worker binds a root to a person at the payer, and the person onboards at Stripe once.
    const bound = await w.bound.bindPayee('worker-bound@example.com');
    const person = w.payer.store.personOf(boundRoot)!;
    if (!(await w.stripe.canReceive(person.account)).active)
      await hands.onboard({ link: bound.link, account: person.account });
    const can = await w.stripe.canReceive(person.account);
    hold(
      "the worker's root is bound to a person whose account can take a transfer",
      can.active,
      `${bound.roots.join(', ')}; Stripe says ${can.status}`,
    );

    // The poster funds it: the terms asked at the payer, the Checkout Session paid on Stripe's page.
    const until = new Date(Date.parse(w.now()) + 3 * DAY).toISOString();
    const asked = await fetch(`${w.payer.url}fund`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ problem, ...TERMS, until }),
    });
    const fund = (await asked.json()) as { fund?: string; url?: string; amount?: number; error?: string };
    hold(
      'the payer makes a Checkout Session for the budget and the fee',
      asked.status === 201 && fund.amount === 1800,
      fund.error ?? `${fund.amount} cents, ${fund.fund}`,
    );
    out.fund = fund.fund!;
    const session = w.payer.store.fund(fund.fund!)!.session!;
    await hands.pay({ url: fund.url!, session, amount: fund.amount! });
    // The pass asks Stripe after a session no event told of within a minute, so the clock is turned past it.
    w.turn(61_000);
    const offered = await pass();
    const kept = w.payer.store.fund(fund.fund!)!;
    hold(
      'the paid fund becomes an offer on the pay record',
      offered.offered.includes(fund.fund!) && !!kept.offered,
      kept.state === 'paid' ? (kept.refused ?? `offer ${kept.offer_id}`) : `the fund is ${kept.state}`,
    );

    // Two workers hand in a patch each, and two runners run each patch's check.
    const pieces = Object.fromEntries(
      (await w.poster.open(problem)).state.pieces.map((p) => [p.piece.name, p.piece.hash]),
    );
    await w.bound.return(problem, pieces.one!, { patch: fix('one') });
    await w.unbound.return(problem, pieces.two!, { patch: fix('two') });
    const run = async (): Promise<number> => {
      let ran = 0;
      for (const [i, secret] of w.runners.entries()) {
        const r = await runnerPass({
          secret,
          trackers: [w.tracker],
          problems: [problem],
          image: 'sh',
          limits: LIMITS,
          work: join(w.work, tag, `runner-${i}`),
          max: 20,
          sandbox: shSandbox,
          host: `${process.platform}/sh`,
          now: w.now,
        });
        ran += r.ran.filter((x) => x.exit === 0 && x.posted).length;
      }
      return ran;
    };
    const ran = await run();
    const states = async (): Promise<Record<string, string>> =>
      Object.fromEntries(
        (await get<{ pieces: { name: string; state: string }[] }>(`${w.tracker}p/${problem}/state`)).pieces.map((p) => [
          p.name,
          p.state,
        ]),
      );
    const made = await states();
    hold(
      'two runners pass each patch, and two squares are made',
      ran === 4 && made.one === 'accepted_provisional' && made.two === 'accepted_provisional',
      `${ran} runs; ${JSON.stringify(made)}`,
    );

    // The owner reveals the hidden test on each square, and the runners run it on the accepted patch.
    const revealed = await w.poster.revealTestsDue();
    const hidden = await run();
    const tests = await get<{ counts: { revealed: number; passed: number; missed: number } }>(
      `${w.tracker}p/${problem}/hidden-tests`,
    );
    hold(
      'the hidden tests are revealed and pass on both patches',
      revealed.length === 2 && hidden === 4 && tests.counts.passed === 2,
      `${revealed.length} revealed, ${hidden} runs, ${JSON.stringify(tests.counts)}`,
    );

    // While the windows are open the squares are pending, and nothing is paid.
    const waiting = await pass();
    const pending = await lineOf(boundRoot);
    hold(
      'a square inside its window is pending, and nothing is paid for it',
      pending.pending - startOf.bound.pending === TERMS.per_square && waiting.payouts.length === 0,
      `pending ${pending.pending}, paid ${pending.paid}`,
    );
    hands.say(`  the worker's Quilt reads: ${await reads()}`);

    // The windows close: the bound worker is paid in one transfer, and the unbound root's pay is held.
    w.turn(2 * HOUR);
    const paying = await pass();
    const paid = await lineOf(boundRoot);
    hold(
      'once the window closes, the bound worker is paid by one transfer',
      paying.payouts.length === 1 &&
        paying.payouts[0]!.amount === TERMS.per_square &&
        paid.paid - startOf.bound.paid === TERMS.per_square &&
        paid.due === 0,
      paying.left.join('; ') || `paid ${paid.paid}, due ${paid.due}`,
    );
    const heldLine = await lineOf(unboundRoot);
    hold(
      'the root bound to no one has its pay held as unverified',
      heldLine.held - startOf.unbound.held === TERMS.per_square && heldLine.why === 'unverified',
      `held ${heldLine.held}, ${heldLine.why}`,
    );
    hands.say(`  the worker's Quilt reads: ${await reads()}`);

    // The offer ends: the budget no square spent goes back to the poster, with the fee on that part.
    w.turn(3 * DAY);
    const ending = await pass();
    const back = TERMS.budget - 2 * TERMS.per_square;
    const owed = back + Math.floor((back * FEE) / 10000);
    hold(
      "at the offer's end the unspent budget and its fee go back to the poster",
      ending.refunded.some((r) => r.fund === fund.fund && r.amount === owed),
      ending.left.join('; ') || JSON.stringify(ending.refunded),
    );

    // The books: every movement entered twice, and what moved at Stripe is what the books say moved.
    const last = await difference();
    const b = out.last!.books!;
    hold('the books balance', b.stripe - b.held_for_problems - b.fees + b.stripe_fees === 0, JSON.stringify(b));
    hold(
      "what moved at Stripe is what the payer's books say moved",
      last === before,
      `Stripe holds ${last} cents the books do not; before the run, ${before}`,
    );
    hold('the pass left nothing undone', out.last!.left.length === 0, out.last!.left.join('; ') || 'nothing left');
  } catch (e) {
    if (!(e instanceof Stop)) {
      out.failed = { name: 'the rehearsal ran to its end', ok: false, detail: (e as Error).message };
      out.checks.push(out.failed);
      hands.say(`NOT HELD: ${out.failed.name}: ${out.failed.detail}`);
    }
  }
  return out;
}

/** Waits for `done` to answer true, asking every few seconds, for at most `minutes`. */
async function until(done: () => Promise<boolean>, minutes: number): Promise<void> {
  const end = Date.now() + minutes * 60_000;
  while (Date.now() < end) {
    if (await done()) return;
    await new Promise((r) => setTimeout(r, 3000));
  }
}

async function main(): Promise<void> {
  const key = process.env.QUILT_PAYER_STRIPE_KEY?.trim() ?? '';
  if (!/^(sk|rk)_test_\S+$/.test(key)) {
    console.error(
      "usage: QUILT_PAYER_STRIPE_KEY is Stripe's secret or restricted key for test mode; a live key is refused",
    );
    process.exit(2);
  }
  const minutes = Number(process.env.QUILT_REHEARSAL_WAIT) || 20;
  const home = process.env.QUILT_REHEARSAL_HOME?.trim() || join(homedir(), '.config', 'quilt-rehearsal');
  // Stripe's library is loaded here alone, through the payer's one file that imports it; no event reaches a rehearsal.
  const { stripeDoor } = await import('../packages/payer/src/stripe.js');
  const stripe = stripeDoor({ key, webhookSecret: 'whsec_a_rehearsal_takes_no_events' });
  const w = await openWorld({ home, stripe });
  const say = (line: string): void => console.log(line);
  say(`The rehearsal's world is kept under ${home}. Its payer is ${w.payer.address}, in Stripe's test mode.`);
  try {
    const r = await rehearse(w, {
      say,
      pay: async ({ url, session, amount }) => {
        say(
          `\nA PERSON'S STEP. Pay $${(amount / 100).toFixed(2)} on Stripe's page, within ${minutes} minutes:\n  ${url}`,
        );
        say(
          "  Use Stripe's test card that skips the pending balance, 4000 0000 0000 0077, any later date and any CVC.\n",
        );
        await until(async () => (await stripe.session(session)).paid, minutes);
      },
      onboard: async ({ link, account }) => {
        say(
          `\nA PERSON'S STEP, ONCE. Onboard the worker's account with Stripe's test values, within ${minutes} minutes:\n  ${link}\n`,
        );
        await until(async () => (await stripe.canReceive(account)).active, minutes);
      },
    });
    say(
      `\n${r.failed ? `The rehearsal did not pass: ${r.failed.name}.` : `The rehearsal passed: ${r.checks.length} checks held.`}`,
    );
    if (r.last?.books)
      say(`The books, in cents: ${JSON.stringify(r.last.books)}; at Stripe: ${JSON.stringify(r.last.at_stripe)}`);
    process.exitCode = r.failed ? 1 : 0;
  } finally {
    await w.close();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) void main();
