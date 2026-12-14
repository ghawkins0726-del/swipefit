import { describe, it, expect, vi, beforeEach } from 'vitest';

const { stripeMock } = vi.hoisted(() => ({
  stripeMock: {
    checkout: {
      sessions: {
        expire: vi.fn(),
        retrieve: vi.fn(),
      },
    },
  },
}));
vi.mock('@/lib/stripe', () => ({ getStripe: () => stripeMock }));

import { expireCheckoutSession } from '@/lib/expire-checkout';

beforeEach(() => vi.resetAllMocks());

describe('expireCheckoutSession', () => {
  it('returns "expired" when Stripe expire succeeds', async () => {
    stripeMock.checkout.sessions.expire.mockResolvedValue({});
    const result = await expireCheckoutSession('cs_123');
    expect(result).toBe('expired');
    expect(stripeMock.checkout.sessions.expire).toHaveBeenCalledWith('cs_123');
  });

  it('returns "paid" when session is already complete', async () => {
    stripeMock.checkout.sessions.expire.mockRejectedValue(new Error('expired'));
    stripeMock.checkout.sessions.retrieve.mockResolvedValue({ status: 'complete' });
    const result = await expireCheckoutSession('cs_123');
    expect(result).toBe('paid');
  });

  it('returns "expired" when session was already expired', async () => {
    stripeMock.checkout.sessions.expire.mockRejectedValue(new Error('expired'));
    stripeMock.checkout.sessions.retrieve.mockResolvedValue({ status: 'expired' });
    const result = await expireCheckoutSession('cs_123');
    expect(result).toBe('expired');
  });

  it('rethrows when session is in an unexpected state', async () => {
    stripeMock.checkout.sessions.expire.mockRejectedValue(new Error('fail'));
    stripeMock.checkout.sessions.retrieve.mockResolvedValue({ status: 'open' });
    await expect(expireCheckoutSession('cs_123')).rejects.toThrow('fail');
  });
});
