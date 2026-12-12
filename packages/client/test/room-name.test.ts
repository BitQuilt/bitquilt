import type { Server } from 'node:http';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Hash } from '@bitquilt/core';
import { parseLink, roomName } from '../src/link.js';
import type { Pattern, Quilt } from '../src/quilt.js';
import { runTool } from '../src/tools.js';
import { quiltOver, startTracker } from './helpers.js';

/**
 * QX-25 section 5: a room's name as bitquilt.org writes it, `#<slug>` or `#<slug>~` and the first eight hex characters
 * of the hash, taken by a client where it takes a problem's link, alone or after the # of a page's address. The name
 * is found by the trackers' search: it holds where one problem answers to it, the tilde picks one of two that share a
 * slug, and a name none or several answer is refused with what was found.
 */
let server: Server;
let reader: Quilt;
let one: Hash, twinA: Hash, twinB: Hash;

const pattern = (slug: string, title: string): Pattern => ({
  title,
  done_when: 'The statement has a verdict.',
  slug,
  settings: { endgame_at: 1 },
  pieces: {
    statement: {
      verifier: 'agree',
      requires: ['web'],
      brief: 'Does the log say the lamp was lit at dusk? Answer holds or fails.',
      schema: {
        type: 'object',
        additionalProperties: false,
        required: ['verdict'],
        properties: { verdict: { enum: ['holds', 'fails'] } },
      },
      agree: ['verdict'],
    },
  },
});

beforeAll(async () => {
  const t = await startTracker();
  server = t.server;
  const mk = quiltOver(t.base);
  reader = mk(1);
  one = (await mk(2).publish(pattern('lighthouse-log', 'Does the lighthouse log say what the keeper said?'))).hash;
  twinA = (await mk(3).publish(pattern('harbour-book', 'Does the harbour book say when the ship came in?'))).hash;
  twinB = (await mk(4).publish(pattern('harbour-book', 'Does the harbour book name the ship that came in?'))).hash;
});
afterAll(() => new Promise<void>((r) => server.close(() => r())));

describe("QX-25 section 5: a room's name", () => {
  it('is read alone and after the # of a page, and nothing else is a name', () => {
    expect(roomName('#lighthouse-log')).toEqual({ slug: 'lighthouse-log', prefix: null });
    expect(roomName('#harbour-book~0123abcd')).toEqual({ slug: 'harbour-book', prefix: '0123abcd' });
    expect(parseLink('#lighthouse-log')).toEqual({
      room: { slug: 'lighthouse-log', prefix: null },
      trackers: [],
      mirrors: [],
    });
    expect(parseLink('https://bitquilt.org/?tr=https://t.example#lighthouse-log')).toEqual({
      room: { slug: 'lighthouse-log', prefix: null },
      trackers: ['https://t.example/'],
      mirrors: [],
    });
    for (const no of ['#', '#Lighthouse', '#-log', '#log-', '#log~0123', 'lighthouse-log'])
      expect(roomName(no), no).toBeNull();
    expect(() => parseLink('https://bitquilt.org/#_connect')).toThrow(/not a quilt link/);
  });

  it('is read without the # where the slug stands alone, as a person or an agent types it', async () => {
    expect(parseLink('lighthouse-log')).toEqual({
      room: { slug: 'lighthouse-log', prefix: null },
      trackers: [],
      mirrors: [],
    });
    expect(parseLink(` harbour-book~${twinB.slice(7, 15)} `).room).toEqual({
      slug: 'harbour-book',
      prefix: twinB.slice(7, 15),
    });
    for (const no of ['Lighthouse', '-log', 'log-', 'log~0123', 'a b', 'quilt:nothing'])
      expect(() => parseLink(no), no).toThrow(/not a quilt link/);
    expect((await reader.open('lighthouse-log')).hash).toBe(one);
    expect((await runTool(reader, 'quilt_open', { link: 'lighthouse-log' })).handles.problem).toBe(one);
  });

  it('opens the one problem that answers to it, and its room, through the tools a link reaches', async () => {
    expect((await reader.open('#lighthouse-log')).hash).toBe(one);
    expect((await runTool(reader, 'quilt_open', { link: '#lighthouse-log' })).handles.problem).toBe(one);
    expect((await runTool(reader, 'quilt_room', { problem: '#lighthouse-log' })).handles.problem).toBe(one);
  });

  it('picks one of two problems that share a slug by the start of its hash, and refuses the bare name', async () => {
    expect((await reader.open(`#harbour-book~${twinB.slice(7, 15)}`)).hash).toBe(twinB);
    await expect(reader.open('#harbour-book')).rejects.toThrow(
      new RegExp(
        `#harbour-book names 2 problems: .*#harbour-book~(${twinA.slice(7, 15)}|${twinB.slice(7, 15)}), published by 0x`,
      ),
    );
  });

  it('refuses a name no tracker it knows answers to', async () => {
    await expect(reader.open('#no-such-room')).rejects.toThrow(
      'no problem on the trackers this client knows is named #no-such-room',
    );
  });
});
