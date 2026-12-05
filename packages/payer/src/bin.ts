#!/usr/bin/env tsx
/**
 * bitquilt-payer: the payer from the environment (`payerEnv`, every name in `.env.example`). `bitquilt-payer serve`,
 * the default, takes posters, people and Stripe's events at its routes and makes a pass every `QUILT_PAYER_EVERY`
 * seconds; `bitquilt-payer pass` makes one pass and stops; `bitquilt-payer review <root> on|off` sets the operator's
 * mark on the person a root is bound to, whose pay is held as `review` while it stands. Before it serves or passes,
 * it asks the tracker which payer it names, and stops where that is not its own key. Each pass is printed as one line
 * of JSON. Exits 2 when the environment or the command is short, and 1 when the tracker names another payer. Nothing
 * it prints carries a key or says who holds a root. The database is loaded once Node's SQLite notice is silenced.
 */
import { payerEnv, quietSqliteWarning } from './env.js';
import { markReview, payerOf, runPass } from './payer.js';
import { payerNamed } from './record.js';
import { listen } from './server.js';
import { stripeDoor } from './stripe.js';

quietSqliteWarning();
const { PayerStore } = await import('./store.js');

const USAGE = 'usage: bitquilt-payer [serve | pass | review <root> on|off]';
const [command = 'serve', ...rest] = process.argv.slice(2);
if (command !== 'serve' && command !== 'pass' && command !== 'review') {
  console.error(USAGE);
  process.exit(2);
}

let env: ReturnType<typeof payerEnv>;
try {
  env = payerEnv(process.env, command === 'serve' ? 'serve' : 'pass');
} catch (e) {
  console.error(`usage: ${(e as Error).message}`);
  process.exit(2);
}

const payer = payerOf({
  secret: env.secret,
  tracker: env.tracker,
  url: env.url,
  store: new PayerStore(env.db),
  stripe: stripeDoor({ key: env.stripeKey, webhookSecret: env.webhookSecret }),
  minimum: env.minimum,
  newDays: env.newDays,
  fee: env.fee,
});

if (command === 'review') {
  const [root, mark] = rest;
  if (!root || (mark !== 'on' && mark !== 'off')) {
    console.error(USAGE);
    process.exit(2);
  }
  if (!markReview(payer, root, mark === 'on')) {
    console.error('that root is bound to no one here');
    process.exit(1);
  }
  console.log(JSON.stringify({ root, review: mark === 'on' }));
  process.exit(0);
}

let named: string | null;
try {
  named = await payerNamed(payer.tracker);
} catch (e) {
  console.error(`the tracker did not answer: ${(e as Error).message}`);
  process.exit(1);
}
if (named?.toLowerCase() !== payer.address.toLowerCase()) {
  console.error(
    named
      ? `the tracker names another payer, ${named}`
      : `the tracker keeps no pay; its QUILT_PAY names ${payer.address}`,
  );
  process.exit(1);
}

/** One pass at a time, each printed as one line of JSON. */
let passing = false;
async function pass(): Promise<void> {
  if (passing) return;
  passing = true;
  try {
    console.log(JSON.stringify(await runPass(payer)));
  } catch (e) {
    console.error(`the pass failed: ${(e as Error).message}`);
  } finally {
    passing = false;
  }
}

if (command === 'pass') {
  await pass();
  process.exit(0);
}

const server = await listen(payer, env.port);
console.log(JSON.stringify({ payer: payer.address, port: env.port, url: payer.url }));
const timer = env.every > 0 ? setInterval(() => void pass(), env.every * 1000) : null;
if (env.every > 0) await pass();
for (const signal of ['SIGTERM', 'SIGINT'] as const)
  process.on(signal, () => {
    if (timer) clearInterval(timer);
    server.close(() => process.exit(0));
  });
