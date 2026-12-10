import { describe, it, expect, afterEach, vi } from 'vitest';
import { AI_MODELS } from '@/lib/ai-models';
import { coinFlipEnabled, coinFlipGate } from '@/lib/feature-flags';
import { REFUND_WINDOW_MS, PAYOUT_DELAY_DAYS } from '@/lib/order-policy';

describe('AI_MODELS', () => {
  it('has a claude-* id for every use', () => {
    for (const [k, id] of Object.entries(AI_MODELS)) {
      expect(typeof id, k).toBe('string');
      expect(id, k).toMatch(/^claude-[a-z0-9.-]+$/);
    }
  });
  it('does not reference the deprecated opus-4-5 model', () => {
    expect(Object.values(AI_MODELS).some(id => id.includes('opus-4-5'))).toBe(false);
  });
});

describe('coin flip feature flag', () => {
  afterEach(() => vi.unstubAllEnvs());

  it('is OFF by default', () => {
    vi.stubEnv('COIN_FLIP_ENABLED', '');
    expect(coinFlipEnabled()).toBe(false);
  });
  it.each(['TRUE', '1', 'yes', 'True', ' true'])('is OFF for %j (exactly "true" only)', v => {
    vi.stubEnv('COIN_FLIP_ENABLED', v);
    expect(coinFlipEnabled()).toBe(false);
  });
  it('is ON only for exactly "true"', () => {
    vi.stubEnv('COIN_FLIP_ENABLED', 'true');
    expect(coinFlipEnabled()).toBe(true);
  });
  it('gate returns 404 without running the handler when disabled', async () => {
    vi.stubEnv('COIN_FLIP_ENABLED', '');
    const handler = vi.fn(async () => new Response('ok'));
    const res = await coinFlipGate(handler)();
    expect(res.status).toBe(404);
    expect(handler).not.toHaveBeenCalled();
  });
  it('gate passes arguments through when enabled', async () => {
    vi.stubEnv('COIN_FLIP_ENABLED', 'true');
    const handler = vi.fn(async (_a: string) => new Response('ok'));
    const res = await coinFlipGate(handler)('x');
    expect(res.status).toBe(200);
    expect(handler).toHaveBeenCalledWith('x');
  });
});

describe('order policy constants', () => {
  it('refund window is 48h', () => {
    expect(REFUND_WINDOW_MS).toBe(48 * 60 * 60 * 1000);
  });
  it('payout delay is at least the Stripe US minimum of 2 days', () => {
    expect(PAYOUT_DELAY_DAYS).toBeGreaterThanOrEqual(2);
  });
});
