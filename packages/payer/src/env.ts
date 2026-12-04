/**
 * What `bitquilt-payer` reads from the environment (docs/PAYER.md, Running one), every name listed in `.env.example`:
 * its key, the tracker, Stripe's key and the endpoint's signing secret, its own address, port and database, and the
 * three numbers it pays by. A name that is short or malformed is refused with a sentence the program prints as usage.
 * In this version Stripe's key is a test key: a live one is refused, so no real money moves until the account and its
 * terms exist. Nothing here holds a key past the options it returns, and nothing prints one.
 */

export interface PayerEnv {
  secret: Uint8Array;
  tracker: string;
  stripeKey: string;
  webhookSecret: string;
  url: string;
  port: number;
  db: string;
  minimum: number;
  newDays: number;
  fee: number;
  /** Seconds between passes while serving; 0 makes none, and passes are run by hand. */
  every: number;
}

/** A whole number at least `min` from a name, or the default where it is unset; a refusal where it is neither. */
function wholeFrom(env: NodeJS.ProcessEnv, name: string, fallback: number, min: number, max?: number): number {
  const raw = env[name]?.trim();
  if (!raw) return fallback;
  const n = Number(raw);
  if (!Number.isInteger(n) || n < min || (max !== undefined && n > max))
    throw new Error(`${name} is a whole number from ${min}${max === undefined ? ' up' : ` to ${max}`}`);
  return n;
}

/** The payer's options, or a refusal saying which name is short; `serve` asks the two names its routes need. */
export function payerEnv(env: NodeJS.ProcessEnv, use: 'serve' | 'pass'): PayerEnv {
  const raw = (env.QUILT_PAYER_KEY ?? '').trim().replace(/^0x/, '');
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) throw new Error('QUILT_PAYER_KEY is the payer key, 64 hex characters');
  const tracker = env.QUILT_PAYER_TRACKER?.trim() ?? '';
  if (!/^https?:\/\/\S+$/.test(tracker)) throw new Error('QUILT_PAYER_TRACKER is the tracker that names this payer');
  const stripeKey = env.QUILT_PAYER_STRIPE_KEY?.trim() ?? '';
  if (/^(sk|rk)_live_/.test(stripeKey))
    throw new Error('QUILT_PAYER_STRIPE_KEY is a test key: this version moves no real money');
  if (!/^(sk|rk)_test_\S+$/.test(stripeKey))
    throw new Error("QUILT_PAYER_STRIPE_KEY is Stripe's secret or restricted key for test mode");
  const webhookSecret = env.QUILT_PAYER_STRIPE_WEBHOOK_SECRET?.trim() ?? '';
  if (use === 'serve' && !/^whsec_\S+$/.test(webhookSecret))
    throw new Error("QUILT_PAYER_STRIPE_WEBHOOK_SECRET is the signing secret of Stripe's endpoint for the payer");
  const port = wholeFrom(env, 'QUILT_PAYER_PORT', 8790, 0, 65535);
  const url = env.QUILT_PAYER_URL?.trim() || (use === 'pass' ? `http://localhost:${port}/` : '');
  if (!/^https?:\/\/\S+$/.test(url))
    throw new Error('QUILT_PAYER_URL is the address posters and people reach the payer at');
  return {
    secret: Uint8Array.from(Buffer.from(raw, 'hex')),
    tracker,
    stripeKey,
    webhookSecret,
    url,
    port,
    db: env.QUILT_PAYER_DB?.trim() || 'payer.db',
    minimum: wholeFrom(env, 'QUILT_PAYER_MINIMUM', 1000, 1),
    newDays: wholeFrom(env, 'QUILT_PAYER_NEW_DAYS', 7, 0),
    fee: wholeFrom(env, 'QUILT_PAYER_FEE', 0, 0, 10000),
    every: wholeFrom(env, 'QUILT_PAYER_EVERY', 86400, 0),
  };
}

/** Node's notice that its SQLite is experimental, silenced before the database loads, as the tracker's program does. */
export function quietSqliteWarning(): void {
  const emitWarning = process.emitWarning.bind(process);
  process.emitWarning = ((warning: unknown, ...rest: unknown[]) => {
    if (String(warning).includes('SQLite is an experimental feature')) return;
    (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
}
