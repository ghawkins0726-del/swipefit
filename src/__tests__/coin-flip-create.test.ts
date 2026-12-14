import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock, currentUserMock, db, dbCoinFlip, stripeMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  currentUserMock: vi.fn(),
  db: {
    getItemById: vi.fn(),
    getOrCreateUser: vi.fn(),
    sendMessage: vi.fn(),
    createNotification: vi.fn(),
  },
  dbCoinFlip: {
    createCoinFlipOffer: vi.fn(),
    getCoinFlipMonthCount: vi.fn(),
  },
  stripeMock: {
    paymentMethods: { list: vi.fn() },
  },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: () => authMock(), currentUser: () => currentUserMock() }));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));
vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));
vi.mock('@/lib/db-coin-flip', () => dbCoinFlip);
vi.mock('@/lib/stripe', () => ({ getStripe: () => stripeMock }));

import { POST } from '@/app/api/coin-flip/create/route';
import { NextRequest } from 'next/server';

const item = { id: 'i1', sellerId: 'seller1', title: 'Vintage Jacket', price: 100, sold: false };
const buyer = { id: 'buyer1', stripeCustomerId: 'cus_123', accountStatus: 'active' };
const seller = { id: 'seller1', stripeAccountId: 'acct_456', stripeAccountReady: true };

function post(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/coin-flip/create', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  process.env.COIN_FLIP_ENABLED = 'true';
  authMock.mockResolvedValue({ userId: 'buyer1' });
  currentUserMock.mockResolvedValue({ username: 'testbuyer' });
  db.getOrCreateUser.mockImplementation((id: string) =>
    id === 'buyer1' ? { ...buyer } : { ...seller },
  );
  db.getItemById.mockResolvedValue({ ...item });
  dbCoinFlip.getCoinFlipMonthCount.mockResolvedValue(0);
  stripeMock.paymentMethods.list.mockResolvedValue({ data: [{ id: 'pm_1' }] });
});

describe('POST /api/coin-flip/create - feature gate', () => {
  it('404 when COIN_FLIP_ENABLED is not true', async () => {
    process.env.COIN_FLIP_ENABLED = 'false';
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(404);
    expect(dbCoinFlip.createCoinFlipOffer).not.toHaveBeenCalled();
  });
});

describe('POST /api/coin-flip/create - auth and validation', () => {
  it('401 when unauthenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(401);
    expect(db.getOrCreateUser).not.toHaveBeenCalled();
  });

  it('403 when buyer account is suspended', async () => {
    db.getOrCreateUser.mockImplementation((id: string) =>
      id === 'buyer1' ? { ...buyer, accountStatus: 'suspended_pending_review' } : { ...seller },
    );
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(403);
    expect(dbCoinFlip.createCoinFlipOffer).not.toHaveBeenCalled();
  });

  it('400 when itemId is missing', async () => {
    const res = await POST(post({}));
    expect(res.status).toBe(400);
  });

  it('404 when item does not exist', async () => {
    db.getItemById.mockResolvedValue(null);
    const res = await POST(post({ itemId: 'nonexistent' }));
    expect(res.status).toBe(404);
  });

  it('409 when item is already sold', async () => {
    db.getItemById.mockResolvedValue({ ...item, sold: true });
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(409);
  });

  it('400 when buyer tries to flip their own item', async () => {
    db.getItemById.mockResolvedValue({ ...item, sellerId: 'buyer1' });
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/coin-flip/create - seller/buyer readiness', () => {
  it('409 when seller has no Stripe account', async () => {
    db.getOrCreateUser.mockImplementation((id: string) =>
      id === 'buyer1' ? { ...buyer } : { ...seller, stripeAccountId: null },
    );
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('seller_not_onboarded');
  });

  it('409 when seller Stripe account is not ready', async () => {
    db.getOrCreateUser.mockImplementation((id: string) =>
      id === 'buyer1' ? { ...buyer } : { ...seller, stripeAccountReady: false },
    );
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('seller_not_onboarded');
  });

  it('422 when buyer has no stripeCustomerId', async () => {
    db.getOrCreateUser.mockImplementation((id: string) =>
      id === 'buyer1' ? { ...buyer, stripeCustomerId: null } : { ...seller },
    );
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe('no_payment_method');
  });

  it('422 when buyer has no cards on file', async () => {
    stripeMock.paymentMethods.list.mockResolvedValue({ data: [] });
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(422);
    const body = await res.json();
    expect(body.code).toBe('no_payment_method');
  });
});

describe('POST /api/coin-flip/create - monthly limit', () => {
  it('429 when buyer has used all 3 monthly flips', async () => {
    dbCoinFlip.getCoinFlipMonthCount.mockResolvedValue(3);
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(429);
    const body = await res.json();
    expect(body.code).toBe('limit_reached');
    expect(dbCoinFlip.createCoinFlipOffer).not.toHaveBeenCalled();
  });

  it('allows when buyer has used 2 of 3', async () => {
    dbCoinFlip.getCoinFlipMonthCount.mockResolvedValue(2);
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(200);
  });
});

describe('POST /api/coin-flip/create - success', () => {
  it('creates offer with correct win (50%) and loss (150%) amounts', async () => {
    db.getItemById.mockResolvedValue({ ...item, price: 80 });
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(200);

    const offerArg = dbCoinFlip.createCoinFlipOffer.mock.calls[0][0];
    expect(offerArg.winAmount).toBe(40);   // 80 * 0.50
    expect(offerArg.lossAmount).toBe(120); // 80 * 1.50
    expect(offerArg.status).toBe('pending');
    expect(offerArg.buyerId).toBe('buyer1');
    expect(offerArg.sellerId).toBe('seller1');
    expect(offerArg.itemId).toBe('i1');
  });

  it('rounds amounts to 2dp for odd prices', async () => {
    db.getItemById.mockResolvedValue({ ...item, price: 33 });
    await POST(post({ itemId: 'i1' }));
    const offerArg = dbCoinFlip.createCoinFlipOffer.mock.calls[0][0];
    expect(offerArg.winAmount).toBe(16.5);  // 33 * 0.50
    expect(offerArg.lossAmount).toBe(49.5); // 33 * 1.50
  });

  it('sends a message and notification to the seller', async () => {
    const res = await POST(post({ itemId: 'i1' }));
    expect(res.status).toBe(200);
    expect(db.sendMessage).toHaveBeenCalledTimes(1);
    expect(db.sendMessage.mock.calls[0][0].receiverId).toBe('seller1');
    expect(db.createNotification).toHaveBeenCalledTimes(1);
    expect(db.createNotification.mock.calls[0][0].userId).toBe('seller1');
    expect(db.createNotification.mock.calls[0][0].type).toBe('coin_flip_received');
  });

  it('returns the new coinFlipId', async () => {
    const res = await POST(post({ itemId: 'i1' }));
    const body = await res.json();
    expect(body.coinFlipId).toBeDefined();
    expect(typeof body.coinFlipId).toBe('string');
  });

  it('sets expiresAt to 72h from creation', async () => {
    await POST(post({ itemId: 'i1' }));
    const offerArg = dbCoinFlip.createCoinFlipOffer.mock.calls[0][0];
    const diff = offerArg.expiresAt - offerArg.createdAt;
    expect(diff).toBe(72 * 60 * 60 * 1000);
  });
});
