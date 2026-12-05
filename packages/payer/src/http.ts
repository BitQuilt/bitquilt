/**
 * What the payer's routes answer with (docs/PAYER.md, Routes): a refusal with its status and its reason, JSON, a line
 * of plain text for a person, and a request's body read within a bound.
 */
import type { IncomingMessage, ServerResponse } from 'node:http';

/** A request refused, with the status the route answers and the reason it gives. */
export class Refusal extends Error {
  constructor(
    readonly status: number,
    message: string,
  ) {
    super(message);
  }
}

/** The most a request's body may hold: a statement or a fund's terms is far less, and an event Stripe sends is too. */
export const BODY_MAX = 256 * 1024;

export function json(res: ServerResponse, status: number, body: unknown): void {
  res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
  res.end(JSON.stringify(body));
}

/** A line for a person to read, as plain text, so nothing in it is ever read as markup. */
export function text(res: ServerResponse, status: number, line: string): void {
  res.writeHead(status, { 'content-type': 'text/plain; charset=utf-8', 'cache-control': 'no-store' });
  res.end(`${line}\n`);
}

/** A request's body as text, refused past `BODY_MAX`; what comes past it is read and dropped, so the answer arrives. */
export async function bodyOf(req: IncomingMessage): Promise<string> {
  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += (chunk as Buffer).length;
    if (size <= BODY_MAX) chunks.push(chunk as Buffer);
  }
  if (size > BODY_MAX) throw new Refusal(413, 'the body is too large');
  return Buffer.concat(chunks).toString('utf8');
}

/** A request's body as JSON, refused where it is not. */
export async function jsonOf(req: IncomingMessage): Promise<unknown> {
  const raw = await bodyOf(req);
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    throw new Refusal(400, 'the body is not JSON');
  }
}
