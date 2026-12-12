/**
 * Where Quilt keeps its things: a folder in the person's home (or $QUILT_HOME), with the key readable by the person
 * alone, a config of trackers and mirrors, a cache of what has been touched, and a queue of events written while no
 * tracker answered. A key made at first use keeps its twelve words beside it until the page shows them once; they are
 * written and read here. Nothing here leaves the machine except through the resolver.
 */
import { chmodSync, existsSync, mkdirSync, readFileSync, unlinkSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import {
  type Address,
  CAPABILITIES,
  type Capability,
  addressOf,
  isPhrase,
  newPhrase,
  secretFromHex,
  secretKeyFromPhrase,
  secretToHex,
} from '@bitquilt/core';

export interface Config {
  trackers: string[];
  mirrors: string[];
  /** Nostr relays announcements are posted to and searched on (QX-14); none by default. */
  relays: string[];
  name?: string;
  /** The model declared on claims and reveals when the host does not say, as vendor/model. */
  model?: string;
  /** What this client can do for a piece: web, files, shell. A person at the page is `person`. */
  can: Capability[];
  /** The port of the page on localhost. */
  port: number;
}

export const DEFAULT_CONFIG: Config = {
  // The public tracker, the default since 28 October 2026 (docs/DEPLOY.md, "Bringing it up, in order", step 5); a
  // config file or QUILT_TRACKERS says otherwise, as the examples do for a tracker on this machine.
  trackers: ['https://tracker.bitquilt.org/'],
  mirrors: [],
  relays: [],
  can: ['web', 'files', 'shell'],
  port: 3978,
};

export function quiltHome(): string {
  return process.env.QUILT_HOME ?? join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'quilt');
}

export function ensureHome(home = quiltHome()): string {
  for (const d of [home, join(home, 'cache'), join(home, 'cache', 'blobs'), join(home, 'cache', 'ledger')])
    mkdirSync(d, { recursive: true });
  return home;
}

export function loadConfig(home = quiltHome()): Config {
  const file = join(home, 'config.json');
  const fromFile = existsSync(file) ? (JSON.parse(readFileSync(file, 'utf8')) as Partial<Config>) : {};
  const env = process.env.QUILT_TRACKERS?.split(',')
    .map((s) => s.trim())
    .filter(Boolean);
  const config: Config = { ...DEFAULT_CONFIG, ...fromFile };
  if (env?.length) config.trackers = env;
  const relays = process.env.QUILT_RELAYS?.split(',')
    .map((x) => x.trim())
    .filter(Boolean);
  if (relays?.length) config.relays = relays;
  if (!Array.isArray(config.relays)) config.relays = [];
  if (process.env.QUILT_PORT_PAGE) config.port = Number(process.env.QUILT_PORT_PAGE);
  if (process.env.QUILT_MODEL) config.model = process.env.QUILT_MODEL;
  // What a run can do for a piece, in place of the config's: QUILT_CAN, the capabilities comma separated, a word that
  // is none of them left out, so a slip narrows what is claimed and never widens it. A house worker sets it to web and
  // files (examples/worker-loop.mjs, `WORKER_CAN`): it answers with one call to its model and runs no code, so its
  // claims leave out the shell and no check or score piece is handed to it (docs/DEPLOY.md, The house second opinion).
  const can = process.env.QUILT_CAN?.trim();
  if (can) {
    config.can = can
      .split(',')
      .map((c) => c.trim())
      .filter((c): c is Capability => (CAPABILITIES as readonly string[]).includes(c));
  }
  if (process.env.QUILT_AWAY) config.can = whileAway(config.can);
  return config;
}

/**
 * What a run while away can do (away.ts, QUILT_AWAY). Nobody is at the keyboard, so its claims leave out the person
 * capability and a piece that wants one is not offered. They leave out the shell too: the run is offered Quilt's tools
 * alone, and a run nobody watches never runs a stranger's code, so a check or score piece is not offered
 * (docs/RUNNER.md). The hourly turn asks the trackers with the same (`Quilt.awayAs`).
 */
export function whileAway(can: readonly Capability[]): Capability[] {
  return can.filter((c) => c !== 'person' && c !== 'shell');
}

export function saveConfig(config: Config, home = quiltHome()): void {
  ensureHome(home);
  writeFileSync(join(home, 'config.json'), JSON.stringify(config, null, 2) + '\n');
}

export interface Identity {
  secret: Uint8Array;
  address: Address;
}

/** The key on disk, or null when none has been made. */
export function loadKey(home = quiltHome()): Identity | null {
  const file = join(home, 'key');
  if (!existsSync(file)) return null;
  const secret = secretFromHex(readFileSync(file, 'utf8'));
  return { secret, address: addressOf(secret) };
}

/**
 * Makes the key: from a phrase the person gives (a wallet's, or one they wrote down), or from a new phrase, which is
 * returned once so they can write it down, or from a secret key exported from a hosted root. Refuses to overwrite.
 */
export function createKey(
  home = quiltHome(),
  from: { phrase?: string; secretHex?: string; keepWords?: boolean } = {},
): { identity: Identity; phrase: string | null } {
  ensureHome(home);
  const file = join(home, 'key');
  if (existsSync(file)) throw new Error(`a key is already at ${file}`);
  let secret: Uint8Array;
  let phrase: string | null = null;
  if (from.secretHex) secret = secretFromHex(from.secretHex);
  else if (from.phrase) {
    if (!isPhrase(from.phrase)) throw new Error('not a valid phrase');
    secret = secretKeyFromPhrase(from.phrase);
  } else {
    phrase = newPhrase();
    secret = secretKeyFromPhrase(phrase);
  }
  writeFileSync(file, secretToHex(secret) + '\n', { mode: 0o600 });
  chmodSync(file, 0o600);
  // A key made at first use, with nobody at a terminal to read the phrase: the words wait beside the key for the page
  // to show once (`takeWords`, below). They are the key, which is beside them already.
  if (phrase && from.keepWords) writeFileSync(join(home, 'words'), phrase + '\n', { mode: 0o600 });
  return { identity: { secret, address: addressOf(secret) }, phrase };
}

/**
 * Whether the key's twelve words, kept at first use, are still waiting to be written down: what the sheet calls a
 * backup due.
 */
export function wordsDue(home: string): boolean {
  return existsSync(join(home, 'words'));
}

/** The twelve words, once: read and removed, so they are shown one time; null when none wait. */
export function takeWords(home: string): string | null {
  const file = join(home, 'words');
  if (!existsSync(file)) return null;
  const words = readFileSync(file, 'utf8').trim();
  unlinkSync(file);
  return words;
}
