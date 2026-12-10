import { describe, it, expect } from 'vitest';
import { REFUND_WINDOW_MS } from '@/lib/order-policy';

describe('test infrastructure', () => {
  it('resolves the @/ path alias', () => {
    expect(REFUND_WINDOW_MS).toBe(48 * 3600 * 1000);
  });
});
