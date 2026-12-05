/**
 * What a tracker binary reads from the environment, and nothing else: the port, host and database path the process
 * needs, and the options `createTracker` takes. The three binaries with a door, the tracker's, the hosted on-ramp's
 * and the node's, read it here.
 *   QUILT_PORT (3977)
 *   QUILT_HOST (127.0.0.1)
 *   QUILT_DB (./quilt-tracker.db)
 *   QUILT_URL (http://localhost:<port>/)
 *   QUILT_NAME
 *   QUILT_PEERS (comma-separated)
 *   QUILT_LIMIT_KEY_HOUR (120)
 *   QUILT_LIMIT_IP_HOUR (600)
 *   QUILT_STAMP_NAME (0)
 *   QUILT_IP_SALT
 *   QUILT_MAINTAINERS (addresses whose hide events this tracker honours, comma separated)
 *   QUILT_FOUNDING_STANDING (a founding standing declared per root, <address>=<amount> comma separated, QX-1 section 2
 *     as amended)
 *   QUILT_COIN (the coin's parameters as JSON, QX-17; absent, no coin log and no coin lock honoured)
 *   QUILT_PAY (the pay's parameters as JSON, QX-27, its payer named and where the payer takes funds and people; absent,
 *     no pay log)
 *   QUILT_FIRST_SEEDER (the one key whose seeded problems a key with no accepted work is offered first, QX-5 section 2)
 *   QUILT_TRUSTED_PROXIES (the proxies whose X-Forwarded-For is believed, ranges comma separated; the private networks
 *     and the machine itself unless set; `none` believes no header)
 * This file loads no store, so a binary can read it before Node's SQLite module is loaded and its warning silenced.
 */
import { type Address, isAddress } from '@bitquilt/core';
import { type CoinParams, coinParamsProblems } from './coin.js';
import { type PayParams, payParamsProblems } from './pay.js';
import type { TrackerOptions } from './tracker.js';

/**
 * What the environment says a tracker is: where it listens, where its store is, and the options its store is added to.
 */
export interface TrackerEnv {
  port: number;
  host: string;
  dbPath: string;
  options: Omit<TrackerOptions, 'store'>;
}

const list = (s: string | undefined): string[] =>
  (s ?? '')
    .split(',')
    .map((x) => x.trim())
    .filter(Boolean);

/**
 * `<address>=<amount>` pairs, comma separated: the founding standing declared per root; a pair that is not an address
 * and a whole number of at least 1 throws naming it.
 */
export function foundingFromEnv(s: string | undefined): Record<string, number> {
  const out: Record<string, number> = {};
  for (const pair of list(s)) {
    const [address, amount] = pair.split('=').map((x) => x.trim());
    if (!address || !/^0x[0-9a-fA-F]{40}$/.test(address) || !amount || !/^[1-9]\d*$/.test(amount))
      throw new Error(`QUILT_FOUNDING_STANDING: ${pair} is not <address>=<amount>`);
    out[address] = Number(amount);
  }
  return out;
}

/**
 * Reads the variables above; the coin's and the pay's parameters are checked for shape, and a malformed QUILT_COIN or
 * QUILT_PAY throws naming the field.
 */
export function trackerOptionsFromEnv(env: NodeJS.ProcessEnv): TrackerEnv {
  let coin: CoinParams | undefined;
  if (env.QUILT_COIN) {
    const parsed = JSON.parse(env.QUILT_COIN) as unknown;
    const problems = coinParamsProblems(parsed);
    if (problems.length) throw new Error(`QUILT_COIN: ${problems[0]}`);
    coin = parsed as CoinParams;
  }
  let pay: PayParams | undefined;
  if (env.QUILT_PAY) {
    const parsed = JSON.parse(env.QUILT_PAY) as unknown;
    const problems = payParamsProblems(parsed);
    if (problems.length) throw new Error(`QUILT_PAY: ${problems[0]}`);
    pay = parsed as PayParams;
  }
  const firstSeeder = env.QUILT_FIRST_SEEDER?.trim();
  if (firstSeeder && !isAddress(firstSeeder)) throw new Error('QUILT_FIRST_SEEDER: an address with its checksum');
  const port = Number(env.QUILT_PORT ?? 3977);
  return {
    port,
    host: env.QUILT_HOST ?? '127.0.0.1',
    dbPath: env.QUILT_DB ?? './quilt-tracker.db',
    options: {
      url: env.QUILT_URL ?? `http://localhost:${port}/`,
      ...(env.QUILT_NAME ? { name: env.QUILT_NAME } : {}),
      peers: list(env.QUILT_PEERS),
      limits: {
        keyPerHour: Number(env.QUILT_LIMIT_KEY_HOUR ?? 120),
        ipPerHour: Number(env.QUILT_LIMIT_IP_HOUR ?? 600),
      },
      stamp: { name: Number(env.QUILT_STAMP_NAME ?? 0) },
      ...(env.QUILT_IP_SALT ? { ipSalt: env.QUILT_IP_SALT } : {}),
      ...(env.QUILT_TRUSTED_PROXIES !== undefined
        ? {
            trustedProxies:
              env.QUILT_TRUSTED_PROXIES.trim().toLowerCase() === 'none' ? [] : list(env.QUILT_TRUSTED_PROXIES),
          }
        : {}),
      maintainers: list(env.QUILT_MAINTAINERS) as Address[],
      ...(env.QUILT_FOUNDING_STANDING ? { founding: foundingFromEnv(env.QUILT_FOUNDING_STANDING) } : {}),
      ...(coin ? { coin } : {}),
      ...(pay ? { pay } : {}),
      ...(firstSeeder ? { firstSeeder: firstSeeder as Address } : {}),
    },
  };
}

/**
 * Keeps Node's notice that its SQLite module is experimental out of the log, which the store's import would print at
 * every start.
 */
export function quietSqliteWarning(): void {
  const emitWarning = process.emitWarning.bind(process);
  process.emitWarning = ((warning: unknown, ...rest: unknown[]) => {
    if (String(warning).includes('SQLite is an experimental feature')) return;
    (emitWarning as (...a: unknown[]) => void)(warning, ...rest);
  }) as typeof process.emitWarning;
}
