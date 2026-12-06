/**
 * One node, with roles (NODE.md section 1). `admit` is being a door: the reference tracker's routes over the store, and
 * its pull of the peers' chains through that door (QX-21). `work` is signing with the home's key: a Quilt and its page
 * on localhost, which the connector works through, and the keep of what the home opened from the places it came from.
 * `keep` is the keeper's pull over the store (the mirror's: every source's events the store lacks, by id, with the
 * source's wrappers kept and this node's added, the sources' peers one hop, the reads a trace names), run every half
 * hour; a node with a door keeps through the door instead, since the door's layer says what it admits. `host` is
 * custody for people who cannot run one: the hosted on-ramp mounted beside the door, with the owners' turn every hour.
 * The store is one, the tracker's, which answers the client's `Chains` and the mirror's store: what the door admits is
 * what the node serves and keeps, and a line on a node's chain is a line whether a door or a keep wrote it. A tracker
 * is a node with `admit`; a mirror a node with `keep`, with the files it publishes written beside; a worker a node with
 * `work`; the hosted on-ramp a node with `admit` and `host`.
 *
 * The programs, and the roles each runs. bitquilt-node alone calls `start`; each of the others runs its roles through
 * the same parts `start` runs, and is a program of its own for the reason its row gives.
 *   bitquilt-node     the roles QUILT_ROLES names, admit,keep unless set, which runs as admit, since a node with a
 *                     door keeps through the door (bin.ts)
 *   bitquilt-tracker  admit: `createTracker` and `schedulePeerPulls`; a release executable is built from it that holds
 *                     the tracker and the core alone (scripts/build-binaries.mjs)
 *   bitquilt-hosted   admit and host: `hostedDoor` and `scheduleOwnersTurn`, with the members' homes at
 *                     QUILT_HOSTED_HOME and no node home; the hosted package cannot import the node's, which imports it
 *   bitquilt-mirror   keep: `mirror`, the pull `keep` runs, over its folder of files and with the publication written
 *                     after it; its binary alone imports the coin, to check each credit against the chain
 *   quilt serve       work and keep: `createPage` with its keep loop, `Resolver.keep`, over the home's files; the
 *                     client imports the core alone
 * The deploy runs bitquilt-node for both doors, and the image's command is the same (Dockerfile).
 */
import { mkdirSync } from 'node:fs';
import type { Server } from 'node:http';
import { join } from 'node:path';
import { type Config, type KeepReport, KEEP_EVERY_MS, Quilt, Resolver, createPage, loadConfig, loadKey } from 'quilt';
import {
  type PeerPull,
  Store,
  type Tracker,
  type TrackerOptions,
  createTracker,
  schedulePeerPulls,
} from '@bitquilt/tracker';
import { type Hosted, type HostedOptions, hostedDoor, scheduleOwnersTurn } from '@bitquilt/hosted';
import { type MirrorReport, keep as keepSwarm } from '@bitquilt/mirror';

export type Role = 'admit' | 'work' | 'keep' | 'host';
export const ROLES: readonly Role[] = ['admit', 'work', 'keep', 'host'];

export interface StartOptions {
  /**
   * The node's folder: its store (`node.db` unless `store` names another), and for `work` the key, the config and the
   * library a Quilt home holds.
   */
  home: string;
  roles: Iterable<Role>;
  /** The store's path; `<home>/node.db` unless given, as a door that kept a database before gives it. */
  store?: string;
  /**
   * The door (`admit`): where it listens, and what the tracker takes besides its store; its `url` is written into every
   * receipt.
   */
  door?: { port: number; host?: string } & Omit<TrackerOptions, 'store' | 'custodySecret' | 'extra' | 'extraWellKnown'>;
  /**
   * The person's page (`work`): its port on localhost, the home's config when none; trackers and relays that override
   * the home's config.
   */
  page?: { port?: number; trackers?: string[]; relays?: string[] };
  /**
   * The hosted on-ramp (`host`, which needs its key secret): what createHosted takes besides the store, the door's
   * address and the custody secret; the members' homes under the node's home unless given.
   */
  host?: Omit<HostedOptions, 'store' | 'trackerUrl' | 'custodySecret' | 'home'> & { home?: string };
  /** The sources a node with `keep` and no door pulls from: the door's peers and the config's trackers unless given. */
  sources?: string[];
  /**
   * What this node's own wrapper says on a line its keep appends: the door's url, else this; `node` unless either is
   * set.
   */
  by?: string;
  /**
   * The loops: the keep every half hour, the peers' pull every five minutes and the owners' turn every hour; false runs
   * none, as the tests ask.
   */
  loops?: boolean;
  say?: (line: string) => void;
  fetchImpl?: typeof fetch;
}

export interface Node {
  home: string;
  roles: Set<Role>;
  store: Store;
  config: Config;
  resolver: Resolver;
  quilt: Quilt | null;
  tracker: Tracker | null;
  hosted: Hosted | null;
  door: Server | null;
  page: Server | null;
  /**
   * One keep now: what the home opened, kept from the places it came from (`kept`); the swarm pulled over the store
   * (`swarm`, a node with `keep` and no door); the peers' chains through the door (`pulls`).
   */
  keep(): Promise<{ kept: KeepReport; swarm: MirrorReport | null; pulls: PeerPull[] }>;
  close(): Promise<void>;
}

export async function start(options: StartOptions): Promise<Node> {
  const roles = new Set(options.roles);
  for (const r of roles)
    if (!ROLES.includes(r)) throw new Error(`${r} is not a role; the roles are ${ROLES.join(', ')}`);
  if (roles.has('host') && !roles.has('admit'))
    throw new Error('host is a role beside admit: custody is custody at a door');
  if (roles.has('admit') && !options.door) throw new Error('admit needs a door: its port and its url');
  // The on-ramp's options where the node holds custody. Without the key secret the door would open and fail at the
  // first join.
  const custody = roles.has('host') ? options.host : undefined;
  if (roles.has('host') && !custody?.keySecret)
    throw new Error('host needs a key secret: the keys a node holds are encrypted with it');
  mkdirSync(options.home, { recursive: true });
  const say = options.say ?? (() => {});
  const fetchImpl = options.fetchImpl ?? fetch;
  // A door folds the whole store on every read and keeps what it reads; a node with no door reads each log afresh.
  const store = new Store(options.store ?? join(options.home, 'node.db'), { keep: roles.has('admit') });
  const config: Config = {
    ...loadConfig(options.home),
    ...(options.page?.trackers ? { trackers: options.page.trackers } : {}),
    ...(options.page?.relays ? { relays: options.page.relays } : {}),
  };
  // The one store: the resolver keeps in and serves from the door's store, so a node's chain is one chain.
  const resolver = new Resolver(config, options.home, fetchImpl, null, store);
  const by = options.door?.url ?? options.by ?? 'node';
  const sources = options.sources ?? [...new Set([...(options.door?.peers ?? []), ...config.trackers])];

  let tracker: Tracker | null = null;
  let hosted: Hosted | null = null;
  let door: Server | null = null;
  if (roles.has('admit')) {
    const { port, host, ...rest } = options.door!;
    if (custody) {
      const { home: membersHome, ...hostRest } = custody;
      ({ tracker, hosted } = hostedDoor({
        store,
        tracker: rest,
        hosted: { ...hostRest, trackerUrl: rest.url, home: membersHome ?? join(options.home, 'hosted'), fetchImpl },
      }));
    } else tracker = createTracker({ ...rest, store });
    door = await tracker.listen(port, host ?? '127.0.0.1');
  }

  let quilt: Quilt | null = null;
  let page: Server | null = null;
  if (roles.has('work')) {
    const identity = loadKey(options.home);
    quilt = new Quilt(config, identity, resolver);
    // The page's own keep loop is left off: the node runs the keep below, one loop for every role.
    page = await createPage({
      quilt,
      person: Quilt.asPerson(config, identity, resolver),
      resolver,
      keep: false,
    }).listen(options.page?.port ?? config.port);
  }

  /** The swarm pulled over the store, where this node keeps without a door; with one, the door's pull is the keep. */
  const swarm = (): Promise<MirrorReport | null> =>
    roles.has('keep') && !tracker
      ? keepSwarm({ store, sources, by, fetchImpl, coin: false, pay: false })
      : Promise.resolve(null);

  const timers: NodeJS.Timeout[] = [];
  const once = (run: () => Promise<void>): (() => void) => {
    let running = false;
    return () => {
      if (running) return;
      running = true;
      void run()
        .catch((err: Error) => say(`${err.message}`))
        .finally(() => {
          running = false;
        });
    };
  };
  if (options.loops !== false) {
    if (roles.has('work') || (roles.has('keep') && !tracker)) {
      const loop = once(async () => {
        if (roles.has('work')) {
          const k = await resolver.keep();
          say(
            `kept: ${k.problems} problems, ${k.added} lines, ${k.reads} reads${k.sent ? `, ${k.sent} sent from the queue` : ''}${k.refused.length ? `; ${k.refused.length} refused` : ''}`,
          );
        }
        const s = await swarm();
        if (s)
          say(
            `swarm: ${s.sources.length} sources, ${s.problems.length} problems, ${s.problems.reduce((n, p) => n + p.added, 0) + s.identity.added} lines${s.refused.length ? `; ${s.refused.length} refused` : ''}`,
          );
      });
      timers.push(setTimeout(loop, 120_000).unref(), setInterval(loop, KEEP_EVERY_MS).unref());
    }
    if (tracker) schedulePeerPulls(tracker, options.door?.peers ?? [], say);
    if (hosted) timers.push(...scheduleOwnersTurn(hosted, say));
  }

  async function keep(): Promise<{ kept: KeepReport; swarm: MirrorReport | null; pulls: PeerPull[] }> {
    const kept = await resolver.keep();
    const pulled = await swarm();
    const pulls = tracker ? await tracker.pullPeers() : [];
    return { kept, swarm: pulled, pulls };
  }

  const closeServer = (s: Server | null): Promise<void> =>
    new Promise((resolve) => (s ? s.close(() => resolve()) : resolve()));
  async function close(): Promise<void> {
    for (const t of timers) clearTimeout(t);
    await closeServer(page);
    await closeServer(door);
    store.close();
  }

  return { home: options.home, roles, store, config, resolver, quilt, tracker, hosted, door, page, keep, close };
}
