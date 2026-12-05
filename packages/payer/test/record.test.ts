/**
 * The pay record as the payer reads and writes it (QX-27): its copy of the reasons a payer holds what was earned held
 * to the tracker's closed list (section 2), since the payer imports the core alone and writes the list a second time;
 * the pay state's shape held before a pass reads it (section 5); the payer a tracker names, and none at a tracker that
 * keeps no pay (section 1); and a line the door refuses told apart from one it did not answer.
 */
import { HELD_WHY as TRACKER_HELD_WHY, Store, createTracker } from '@bitquilt/tracker';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { HELD_WHY, payLine, payStateProblem, payerNamed, postLine } from '../src/record.js';
import { PAYER, addr, key, world, type World } from './helpers.js';

describe('the pay record as the payer reads it (QX-27)', () => {
  let w: World;
  beforeAll(async () => {
    w = await world();
  });
  afterAll(() => w.close());

  it("holds its reasons to the tracker's closed list", () => {
    expect([...HELD_WHY]).toEqual([...TRACKER_HELD_WHY]);
  });

  it('holds the pay state to its shape', () => {
    expect(payStateProblem({ at: 'x', offers: [], squares: [], roots: [] })).toBeNull();
    expect(payStateProblem(null)).toBe('the pay state names no time');
    expect(payStateProblem({ at: 'x', offers: [] })).toBe('the pay state lists no offers, squares or roots');
    expect(payStateProblem({ at: 'x', offers: [], squares: [], roots: [{ root: '0x', earned: -1 }] })).toBe(
      'a root of the pay state is not one',
    );
  });

  it('reads the payer a tracker names, and none where it keeps no pay', async () => {
    expect(await payerNamed(w.base)).toBe(addr(PAYER));
    const none = createTracker({ store: new Store(':memory:'), ipSalt: 's', url: 'http://none.test/' });
    const server = await none.listen(0, '127.0.0.1');
    try {
      const a = server.address();
      expect(await payerNamed(`http://127.0.0.1:${typeof a === 'object' && a ? a.port : 0}/`)).toBeNull();
    } finally {
      await new Promise<void>((r) => server.close(() => r()));
    }
  });

  it('tells a line the door refused from one it did not answer', async () => {
    const stranger = payLine(key(6), 'held', { root: addr(key(1)), amount: 0, why: 'minimum' }, w.now());
    expect(await postLine(w.base, stranger)).toEqual({ taken: false, refused: 'the payer alone posts a held line' });
    expect(await postLine('http://127.0.0.1:9/', stranger)).toEqual({ taken: false, refused: null });
  });
});
