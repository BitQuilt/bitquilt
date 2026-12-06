/**
 * The limits on the payer's routes (docs/PAYER.md, Routes): how many times an hour one network address, and every
 * address together, may ask for each thing that costs the payer a call to Stripe, a read of the tracker or a row of
 * its database, and how many people it makes in a day. A stranger can reach every route, and without a limit one
 * could have the payer make Checkout Sessions and connected accounts at Stripe without end. The hour's counts are kept
 * in memory, so a restart clears them; the day's count of people is read from the database, so a restart does not. A
 * proxy in front may bound the routes more tightly: these are the payer's own, and hold where there is none.
 */
import type { IncomingMessage } from 'node:http';
import { BlockList, isIP } from 'node:net';

/** What is counted on a route, and how many of it an hour: from one network address, and from all together. */
export const LIMITS = {
  /** A fund asked for: a Checkout Session made at Stripe, and a fund kept. */
  fund: { each: 20, all: 200, named: 'funds asked for' },
  /** The page a poster funds on: a read of the tracker. */
  page: { each: 120, all: 2400, named: 'reads of the page' },
  /** A code for a statement: a row kept for its minutes. */
  code: { each: 30, all: 600, named: 'codes' },
  /** A statement taken: its signatures recovered, and for a root new to the payer an account made at Stripe. */
  payee: { each: 30, all: 300, named: 'statements' },
  /** A link to onboarding followed: a link made at Stripe. */
  onboard: { each: 30, all: 600, named: 'links followed' },
} as const;

/** One of the things the payer counts. */
export type Counted = keyof typeof LIMITS;

/** The most people the payer makes in a day, each a connected account at Stripe. */
export const PEOPLE_A_DAY = 100;

const HOUR_MS = 3_600_000;

/** A request past a limit: the reason, and the seconds until the hour that counted it ends. */
export interface Over {
  why: string;
  retryAfter: number;
}

/**
 * The hour's counts. A request is counted only where it is taken, and all together take no more than each thing's
 * limit, so the counts hold no more addresses than that however many ask.
 */
export class Counts {
  private hour = -1;
  private readonly taken = new Map<string, number>();

  /** One more of `what` from `address` at `now`, counted; or, past a limit, why it is not taken. */
  take(what: Counted, address: string, now: string): Over | null {
    const at = Date.parse(now);
    const hour = Math.floor(at / HOUR_MS);
    if (hour !== this.hour) {
      this.hour = hour;
      this.taken.clear();
    }
    const limit = LIMITS[what];
    const all = this.taken.get(what) ?? 0;
    const each = this.taken.get(`${what} ${address}`) ?? 0;
    const retryAfter = Math.max(1, Math.ceil(((hour + 1) * HOUR_MS - at) / 1000));
    if (all >= limit.all)
      return { why: `the payer has taken as many ${limit.named} as it takes in an hour`, retryAfter };
    if (each >= limit.each) return { why: `too many ${limit.named} from one network address this hour`, retryAfter };
    this.taken.set(what, all + 1);
    this.taken.set(`${what} ${address}`, each + 1);
    return null;
  }
}

/** The machine itself and the private networks a proxy sits on: the peers whose X-Forwarded-For is believed. */
const PROXIES = new BlockList();
for (const [net, prefix] of [
  ['127.0.0.0', 8],
  ['10.0.0.0', 8],
  ['172.16.0.0', 12],
  ['192.168.0.0', 16],
  ['169.254.0.0', 16],
] as const)
  PROXIES.addSubnet(net, prefix, 'ipv4');
PROXIES.addAddress('::1', 'ipv6');
PROXIES.addSubnet('fc00::', 7, 'ipv6');
PROXIES.addSubnet('fe80::', 10, 'ipv6');

/** An address as a socket or a header gives it, in one form: an IPv4 address mapped into IPv6 is IPv4 again. */
function plain(raw: string): string {
  let a = raw.trim();
  if (a.startsWith('[') && a.endsWith(']')) a = a.slice(1, -1);
  const zone = a.indexOf('%');
  if (zone >= 0) a = a.slice(0, zone);
  const mapped = /^::ffff:(\d+\.\d+\.\d+\.\d+)$/i.exec(a);
  return mapped ? mapped[1]! : a;
}

const isProxy = (a: string): boolean => {
  const family = isIP(a);
  return family === 4 ? PROXIES.check(a, 'ipv4') : family === 6 ? PROXIES.check(a, 'ipv6') : false;
};

/**
 * The network address a request came from, by the rule the tracker reads one by: the connection's peer, or, where the
 * peer is a proxy on this machine or a private network, the last address its X-Forwarded-For names that is not one.
 * Anyone can write that header, so it is believed only from such a peer, and read from the right; an entry that is not
 * an address ends the walk, and the peer stands for the client.
 */
export function clientAddressOf(peer: string, forwardedFor: string | undefined): string {
  const direct = plain(peer);
  if (!forwardedFor || !isProxy(direct)) return direct;
  const hops = forwardedFor
    .split(',')
    .map(plain)
    .filter((h) => h.length > 0);
  for (let i = hops.length - 1; i >= 0; i -= 1) {
    const hop = hops[i]!;
    if (!isIP(hop)) return direct;
    if (!isProxy(hop)) return hop;
  }
  return hops[0] ?? direct;
}

/** The network address of a request, by the rule above. */
export function clientAddress(req: IncomingMessage): string {
  const forwarded = req.headers['x-forwarded-for'];
  return clientAddressOf(
    req.socket.remoteAddress ?? 'unknown',
    Array.isArray(forwarded) ? forwarded.join(',') : forwarded,
  );
}
