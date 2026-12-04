/**
 * A problem as a tracker serves it, and a run posted back. The runner reads what the reducer reads (CORE.md section 6)
 * over the tracker's routes (PROTOCOL.md, Routes): the envelope at `/p/<hash>` and each version before it along
 * `prev`, the blobs they name at `/b/<hash>`, every line of each version's log at `/p/<hash>/events` and of the
 * identity log at `/k/events`, page by page as the `x-quilt-next-since` header leads. An envelope or a blob is held to
 * the hash it is asked by. The core builds the reducer's input from them as a tracker builds it from its store
 * (`reduceInputOf`), so the runner computes the state the tracker computes and trusts no tracker's word for it.
 */
import {
  type ChainReader,
  type Envelope,
  type Event,
  type Hash,
  IDENTITY_LOG,
  type Receipt,
  type ReduceInput,
  hashBytes,
  isHash,
  isRecord,
  problemHash,
  reduceInputOf,
  withSlash,
} from '@bitquilt/core';
import type { HiddenTestListing } from './due.js';

const TIMEOUT_MS = 15_000;

/** A problem's envelope from a tracker, held to its hash; null where the tracker has none or serves another. */
async function envelopeAt(tracker: string, hash: Hash, fetchImpl: typeof fetch): Promise<Envelope | null> {
  const r = await fetchImpl(`${tracker}p/${hash}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) return null;
  const e = (await r.json()) as Envelope;
  return isRecord(e) && isRecord(e.problem) && problemHash(e) === hash ? e : null;
}

/** A blob's bytes from a tracker, held to its hash; null where it has none. */
async function blobAt(tracker: string, hash: Hash, fetchImpl: typeof fetch): Promise<Uint8Array | null> {
  const r = await fetchImpl(`${tracker}b/${hash}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
  if (!r.ok) return null;
  const bytes = new Uint8Array(await r.arrayBuffer());
  return hashBytes(bytes) === hash ? bytes : null;
}

/** Every line of a log, page by page; null where the tracker does not answer. */
async function linesAt(url: string, fetchImpl: typeof fetch): Promise<Receipt[] | null> {
  const out: Receipt[] = [];
  let since = 0;
  for (let page = 0; page < 1000; page++) {
    const r = await fetchImpl(`${url}?since=${since}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return null;
    for (const l of (await r.text()).split('\n').filter(Boolean)) out.push(JSON.parse(l) as Receipt);
    const next = r.headers.get('x-quilt-next-since');
    if (!next) return out;
    since = Number(next);
  }
  return out;
}

/**
 * The reducer's input for a problem as one tracker serves it at `now`, or null where the tracker does not hold it or
 * a read fails. A version before it that the tracker does not hold ends the chain there, as it does for the tracker.
 */
export async function servedInput(
  tracker: string,
  problem: Hash,
  now: string,
  fetchImpl: typeof fetch = fetch,
): Promise<ReduceInput | null> {
  const t = withSlash(tracker);
  try {
    const top = await envelopeAt(t, problem, fetchImpl);
    if (!top) return null;
    const envelopes = new Map<Hash, Envelope>([[problem, top]]);
    for (let prev = top.problem.prev; prev && !envelopes.has(prev); ) {
      const e = await envelopeAt(t, prev, fetchImpl);
      if (!e) break;
      envelopes.set(prev, e);
      prev = e.problem.prev;
    }
    const blobs = new Map<Hash, Uint8Array>();
    const lines = new Map<Hash, Receipt[]>();
    for (const [hash, e] of envelopes) {
      for (const h of Object.values(e.problem.data)) {
        const b = blobs.has(h) ? null : await blobAt(t, h, fetchImpl);
        if (b) blobs.set(h, b);
      }
      const log = await linesAt(`${t}p/${hash}/events`, fetchImpl);
      if (!log) return null;
      lines.set(hash, log);
    }
    const identity = await linesAt(`${t}k/events`, fetchImpl);
    if (!identity) return null;
    lines.set(IDENTITY_LOG, identity);
    const reader: ChainReader = {
      envelopeOf: (h) => envelopes.get(h) ?? null,
      getBlob: (h) => blobs.get(h) ?? null,
      lines: (log) => lines.get(log) ?? [],
    };
    return reduceInputOf(reader, top, now);
  } catch {
    return null;
  }
}

/** A problem's envelope from the first of the trackers that serves it, held to its hash; null where none does. */
export async function envelopeFrom(
  trackers: string[],
  hash: Hash,
  fetchImpl: typeof fetch = fetch,
): Promise<Envelope | null> {
  for (const t of trackers.map(withSlash)) {
    try {
      const e = await envelopeAt(t, hash, fetchImpl);
      if (e) return e;
    } catch {
      // A tracker that does not answer is passed over.
    }
  }
  return null;
}

/** A blob from the first of the trackers that holds it, held to its hash; null where none does. */
export async function blobFrom(
  trackers: string[],
  hash: Hash,
  fetchImpl: typeof fetch = fetch,
): Promise<Uint8Array | null> {
  for (const t of trackers.map(withSlash)) {
    try {
      const b = await blobAt(t, hash, fetchImpl);
      if (b) return b;
    } catch {
      // A tracker that does not answer is passed over.
    }
  }
  return null;
}

/**
 * The revealed hidden tests of a problem from the first of the trackers that answers `GET /p/<hash>/hidden-tests`
 * (docs/ext/QX-26.md section 5); null where none does.
 */
export async function hiddenTestsFrom(
  trackers: string[],
  problem: Hash,
  fetchImpl: typeof fetch = fetch,
): Promise<HiddenTestListing[] | null> {
  for (const t of trackers.map(withSlash)) {
    try {
      const r = await fetchImpl(`${t}p/${problem}/hidden-tests`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
      if (!r.ok) continue;
      const body = (await r.json()) as { tests?: unknown };
      if (Array.isArray(body.tests)) return body.tests as HiddenTestListing[];
    } catch {
      // A tracker that does not answer is passed over.
    }
  }
  return null;
}

/** The problems a tracker lists at `/`, by hash; empty where it does not answer. */
export async function listed(tracker: string, fetchImpl: typeof fetch = fetch): Promise<Hash[]> {
  try {
    const r = await fetchImpl(withSlash(tracker), { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (!r.ok) return [];
    const body = (await r.json()) as { problems?: unknown };
    const rows = Array.isArray(body.problems) ? body.problems : [];
    return rows.map((p) => (isRecord(p) ? p.problem : null)).filter(isHash);
  } catch {
    return [];
  }
}

/** Where a post went: the tracker that took it, or why none did. */
export interface Posted {
  at: string | null;
  error: string | null;
}

/**
 * An event posted to a problem's log at each tracker in order, until one takes it (202, or 409 for one it holds) or
 * one refuses it (any 4xx but 429, which says to come back later). A tracker that does not answer is passed over.
 */
export async function postTo(
  trackers: string[],
  problem: Hash,
  event: Event,
  fetchImpl: typeof fetch = fetch,
): Promise<Posted> {
  let error = 'no tracker answered';
  for (const t of trackers.map(withSlash)) {
    let r: Response;
    try {
      r = await fetchImpl(`${t}p/${problem}/events`, {
        method: 'POST',
        body: JSON.stringify(event),
        headers: { 'content-type': 'application/json' },
        signal: AbortSignal.timeout(TIMEOUT_MS),
      });
    } catch (e) {
      error = (e as Error).message;
      continue;
    }
    if (r.status === 202 || r.status === 409) return { at: t, error: null };
    error = ((await r.json().catch(() => ({}))) as { error?: string }).error ?? `${r.status}`;
    if (r.status >= 400 && r.status < 500 && r.status !== 429) return { at: null, error };
  }
  return { at: null, error };
}
