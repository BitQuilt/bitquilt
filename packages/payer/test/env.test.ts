/**
 * What `bitquilt-payer` reads from the environment (docs/PAYER.md, Running one): each name refused with the sentence
 * that says it, the defaults, the two names serving asks and a pass does not, and a live key of Stripe's refused, since
 * this version moves no real money.
 */
import { describe, expect, it } from 'vitest';
import { payerEnv } from '../src/env.js';

const base = {
  QUILT_PAYER_KEY: `0x${'1'.repeat(64)}`,
  QUILT_PAYER_TRACKER: 'https://tracker.bitquilt.org/',
  QUILT_PAYER_STRIPE_KEY: 'sk_test_example',
  QUILT_PAYER_STRIPE_WEBHOOK_SECRET: 'whsec_example',
  QUILT_PAYER_URL: 'https://payer.bitquilt.org/',
};

describe("the payer's environment (PAYER.md, Running one)", () => {
  it('reads every name, with its default where it is unset', () => {
    const env = payerEnv(base, 'serve');
    expect(env).toMatchObject({
      tracker: 'https://tracker.bitquilt.org/',
      stripeKey: 'sk_test_example',
      webhookSecret: 'whsec_example',
      url: 'https://payer.bitquilt.org/',
      port: 8790,
      db: 'payer.db',
      minimum: 1000,
      newDays: 7,
      fee: 0,
      every: 86400,
    });
    expect(env.secret).toHaveLength(32);
    const set = payerEnv(
      {
        ...base,
        QUILT_PAYER_PORT: '9000',
        QUILT_PAYER_DB: '/data/payer.db',
        QUILT_PAYER_MINIMUM: '2500',
        QUILT_PAYER_NEW_DAYS: '0',
        QUILT_PAYER_FEE: '1500',
        QUILT_PAYER_EVERY: '0',
      },
      'serve',
    );
    expect(set).toMatchObject({ port: 9000, db: '/data/payer.db', minimum: 2500, newDays: 0, fee: 1500, every: 0 });
  });

  it('refuses each name that is short or malformed with the sentence that says it', () => {
    const refused =
      (env: NodeJS.ProcessEnv, use: 'serve' | 'pass' = 'serve') =>
      () =>
        payerEnv(env, use);
    expect(refused({ ...base, QUILT_PAYER_KEY: 'abc' })).toThrow('QUILT_PAYER_KEY is the payer key, 64 hex characters');
    expect(refused({ ...base, QUILT_PAYER_TRACKER: '' })).toThrow('QUILT_PAYER_TRACKER is the tracker');
    expect(refused({ ...base, QUILT_PAYER_STRIPE_KEY: 'pk_test_x' })).toThrow("Stripe's secret or restricted key");
    expect(refused({ ...base, QUILT_PAYER_STRIPE_WEBHOOK_SECRET: '' })).toThrow('QUILT_PAYER_STRIPE_WEBHOOK_SECRET');
    expect(refused({ ...base, QUILT_PAYER_URL: 'payer' })).toThrow('QUILT_PAYER_URL is the address');
    expect(refused({ ...base, QUILT_PAYER_FEE: '10001' })).toThrow('QUILT_PAYER_FEE is a whole number from 0 to 10000');
    expect(refused({ ...base, QUILT_PAYER_MINIMUM: '0' })).toThrow('QUILT_PAYER_MINIMUM is a whole number from 1 up');
  });

  it("refuses Stripe's live keys, since this version moves no real money", () => {
    for (const live of ['sk_live_x', 'rk_live_x'])
      expect(() => payerEnv({ ...base, QUILT_PAYER_STRIPE_KEY: live }, 'pass')).toThrow(
        'QUILT_PAYER_STRIPE_KEY is a test key: this version moves no real money',
      );
    expect(payerEnv({ ...base, QUILT_PAYER_STRIPE_KEY: 'rk_test_x' }, 'pass').stripeKey).toBe('rk_test_x');
  });

  it('asks the endpoint secret and its own address only of a payer that serves', () => {
    const { QUILT_PAYER_STRIPE_WEBHOOK_SECRET: _s, QUILT_PAYER_URL: _u, ...pass } = base;
    expect(payerEnv(pass, 'pass')).toMatchObject({ webhookSecret: '', url: 'http://localhost:8790/' });
    expect(() => payerEnv(pass, 'serve')).toThrow('QUILT_PAYER_STRIPE_WEBHOOK_SECRET');
  });
});
