/**
 * The link (CORE.md section 8): `quilt:sha256:<hex>?dn=&tr=&mr=`, `quilt:<owner>/<slug>?tr=`, or a tracker's own
 * `https://<tracker>/p/sha256:<hex>`. A bare hash is a link with no hints. Beside the link, a client takes a room's
 * name as bitquilt.org writes it (QX-25 section 5): `#<slug>`, or `#<slug>~` and the first eight hex characters of the
 * hash where two problems share a slug, alone or after the # of a page's address, and the same without the # where it
 * stands alone. A name is no part of the wire: the resolver finds the problem it names by asking the trackers' search.
 */
import { type Hash, isAddress, isHash, withSlash } from '@bitquilt/core';

// The trailing slash a tracker's address carries is the core's rule; it stays reachable from here for what imports it
// from the link module.
export { withSlash } from '@bitquilt/core';

export interface Link {
  hash?: Hash;
  owner?: string;
  slug?: string;
  name?: string;
  /** A room's name: the problem's slug, and the first eight hex characters of its hash where one was given. */
  room?: RoomName;
  trackers: string[];
  mirrors: string[];
}

/** A room's name: a problem's slug, by the envelope's rule, and the start of its hash where a tilde gives it. */
export interface RoomName {
  slug: string;
  prefix: string | null;
}

const ROOM_NAME = /^#([a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)(?:~([0-9a-f]{8}))?$/;

/** The room a name names, or null where the text is not a room's name. */
export function roomName(text: string): RoomName | null {
  const m = ROOM_NAME.exec(text.trim());
  return m ? { slug: m[1]!, prefix: m[2] ?? null } : null;
}

export function parseLink(input: string): Link {
  const s = input.trim();
  if (isHash(s)) return { hash: s, trackers: [], mirrors: [] };
  // A slug alone, as a person or an agent types a problem's name, is read as the room's name it is without the #.
  const room = roomName(s) ?? roomName(`#${s}`);
  if (room) return { room, trackers: [], mirrors: [] };
  if (s.startsWith('quilt:')) {
    const rest = s.slice('quilt:'.length);
    const q = rest.indexOf('?');
    const head = q < 0 ? rest : rest.slice(0, q);
    const params = new URLSearchParams(q < 0 ? '' : rest.slice(q + 1));
    const link: Link = { trackers: params.getAll('tr').map(withSlash), mirrors: params.getAll('mr').map(withSlash) };
    const dn = params.get('dn');
    if (dn) link.name = dn;
    if (isHash(head)) link.hash = head;
    else {
      const m = /^(0x[0-9a-fA-F]{40})\/([a-z0-9-]{1,64})$/.exec(head);
      if (!m || !isAddress(m[1])) throw new Error('not a quilt link: a hash, or an owner and a slug');
      link.owner = m[1];
      link.slug = m[2]!;
    }
    return link;
  }
  if (/^https?:\/\//.test(s)) {
    const u = new URL(s);
    const m = /^\/p\/(sha256:[0-9a-f]{64})/.exec(u.pathname);
    if (m) return { hash: m[1] as Hash, trackers: [withSlash(u.origin + '/')], mirrors: [] };
    const n = /^\/n\/(0x[0-9a-fA-F]{40})\/([a-z0-9-]{1,64})$/.exec(u.pathname);
    if (n) return { owner: n[1]!, slug: n[2]!, trackers: [withSlash(u.origin + '/')], mirrors: [] };
    // A page that shows a room at its name after the #, as bitquilt.org does; the trackers it names with ?tr= are
    // asked first, and its own host is no tracker.
    const named = roomName(decodeURIComponent(u.hash));
    if (named) return { room: named, trackers: u.searchParams.getAll('tr').map(withSlash), mirrors: [] };
  }
  throw new Error('not a quilt link');
}

/** A link for a problem, with the trackers it is known at. */
export function makeLink(hash: Hash, trackers: string[], name?: string, mirrors: string[] = []): string {
  const params = new URLSearchParams();
  if (name) params.set('dn', name);
  for (const t of trackers) params.append('tr', t);
  for (const m of mirrors) params.append('mr', m);
  const q = params.toString();
  return `quilt:${hash}${q ? `?${q}` : ''}`;
}
