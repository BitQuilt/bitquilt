/** The types of examples/worker-loop.mjs, for the test beside the client. */
export interface Piece {
  name: string;
  hash: string;
  brief: string;
  properties: Record<string, { type?: string; enum?: string[]; maxLength?: number }>;
  required: string[];
  seams?: string[];
}
export interface WorkerArgs {
  problem: string | undefined;
  evidenceFile: string | undefined;
  model: string;
  max: number;
  secondOnly: boolean;
  all: boolean;
}
export function parseArgs(args: string[], defaultModel: string): WorkerArgs;
/** What a worker's claims say it can do (QUILT_CAN): web and files, and never the shell. */
export const WORKER_CAN: string;
/** The environment the loop runs the CLI in: no model's key, what a worker can do, the second opinion's switch. */
export function cliEnv(
  base: Record<string, string | undefined>,
  o: { secondOnly: boolean },
): Record<string, string | undefined>;
/** A stop (SIGTERM) as the loop reads it between pieces: the piece in hand is finished and no other taken. */
export function stopOn(signals?: { once(event: 'SIGTERM', listener: () => void): unknown }): { asked: boolean };
/** The piece as `quilt next --json` hands it (render.ts, handedJson), or null where it has no schema with fields. */
export function pieceFrom(handed: unknown): Piece | null;
/** A model's refusal, which the loop declines with the reason `refuse`. */
export function refusal(message: string): Error & { refusal: true };
export function schemaOf(piece: Piece): {
  type: 'object';
  additionalProperties: false;
  required: string[];
  properties: Record<string, unknown>;
};
export function instruction(note: string): string;
export function question(piece: Piece, evidence: string, without?: string): string;
export function runWorker(o: {
  vendor: string;
  keyName: string;
  defaultModel: string;
  file: string;
  ask: (a: {
    piece: Piece;
    schema: unknown;
    evidence: string;
    note: string;
    model: string;
    key: string;
  }) => Promise<Record<string, unknown>>;
}): Promise<void>;
export function plain(answer: Record<string, unknown>): Record<string, unknown>;
export function fit(piece: Piece, answer: Record<string, unknown>): Record<string, unknown>;
export function gateRefusal(said: string): string | null;
export function schemaRefusal(said: string): string | null;
/** What `quilt next` says when it has nothing to hand out, which the loop logs as quiet rather than as a stop. */
export const quiet: RegExp;
/** QX-19: what a field rests on, as the model is asked for it beside the answer. */
export interface Rest {
  field: string;
  url: string;
  passage: string;
}
export const RESTS: {
  type: 'array';
  items: {
    type: 'object';
    additionalProperties: false;
    required: string[];
    properties: Record<string, { type: 'string' }>;
  };
};
export const REST_ASK: string;
export function takeRests(answer: Record<string, unknown>): Rest[];
export function traceSaid(
  t: {
    posted: { queued: boolean; at?: string; error?: string } | null;
    reads: number;
    rested: string[];
    missing: { field: string; url: string; why: string }[];
  } | null,
  rests?: Rest[],
): string;
