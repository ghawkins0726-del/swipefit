import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock, currentUserMock, db, dbCoinFlip } = vi.hoisted(() => ({
  authMock: vi.fn(),
  currentUserMock: vi.fn(),
  db: {
    getItemById: vi.fn(),
    sendMessage: vi.fn(),
    createNotification: vi.fn(),
  },
  dbCoinFlip: {
    getCoinFlipOfferById: vi.fn(),
    updateCoinFlipOfferStatus: vi.fn(),
    updateCoinFlipOfferStatusConditional: vi.fn(),
  },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: () => authMock(), currentUser: () => currentUserMock() }));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));
vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));
vi.mock('@/lib/db-coin-flip', () => dbCoinFlip);

import { POST } from '@/app/api/coin-flip/[id]/respond/route';
import { NextRequest } from 'next/server';

const offer = {
  id: 'cf1', buyerId: 'buyer1', sellerId: 'seller1', itemId: 'i1',
  itemPrice: 100, winAmount: 50, lossAmount: 150,
  status: 'pending' as const, flipResult: null, stripePaymentIntentId: null,
  createdAt: Date.now(), updatedAt: Date.now(),
  expiresAt: Date.now() + 72 * 60 * 60 * 1000,
};

const item = { id: 'i1', title: 'Jacket', sold: false };

function post(body: unknown, id = 'cf1') {
  return [
    new NextRequest('http://localhost/api/coin-flip/cf1/respond', {
      method: 'POST',
      body: JSON.stringify(body),
      headers: { 'content-type': 'application/json' },
    }),
    { params: Promise.resolve({ id }) },
  ] as const;
}

beforeEach(() => {
  vi.resetAllMocks();
  process.env.COIN_FLIP_ENABLED = 'true';
  authMock.mockResolvedValue({ userId: 'seller1' });
  currentUserMock.mockResolvedValue({ username: 'testseller' });
  dbCoinFlip.getCoinFlipOfferById.mockResolvedValue({ ...offer });
  dbCoinFlip.updateCoinFlipOfferStatusConditional.mockResolvedValue(true);
  db.getItemById.mockResolvedValue({ ...item });
});

describe('POST /api/coin-flip/[id]/respond - feature gate', () => {
  it('404 when coin flip is disabled', async () => {
    process.env.COIN_FLIP_ENABLED = 'false';
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(404);
  });
});

describe('POST /api/coin-flip/[id]/respond - auth and validation', () => {
  it('401 when unauthenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(401);
  });

  it('404 when offer does not exist', async () => {
    dbCoinFlip.getCoinFlipOfferById.mockResolvedValue(null);
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(404);
  });

  it('403 when caller is not the seller', async () => {
    authMock.mockResolvedValue({ userId: 'buyer1' });
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(403);
  });

  it('409 when offer is already resolved (not pending)', async () => {
    dbCoinFlip.getCoinFlipOfferById.mockResolvedValue({ ...offer, status: 'accepted' });
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(409);
  });

  it('410 when offer has expired', async () => {
    dbCoinFlip.getCoinFlipOfferById.mockResolvedValue({ ...offer, expiresAt: Date.now() - 1000 });
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(410);
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'expired');
  });

  it('400 when body is missing', async () => {
    const req = new NextRequest('http://localhost/api/coin-flip/cf1/respond', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
    });
    const res = await POST(req, { params: Promise.resolve({ id: 'cf1' }) });
    expect(res.status).toBe(400);
  });

  it('400 when accepted is not a boolean', async () => {
    const res = await POST(...post({ accepted: 'yes' }));
    expect(res.status).toBe(400);
  });
});

describe('POST /api/coin-flip/[id]/respond - accept', () => {
  it('409 and auto-declines when item is already sold', async () => {
    db.getItemById.mockResolvedValue({ ...item, sold: true });
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(409);
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'declined');
    expect(db.sendMessage).toHaveBeenCalledTimes(1);
    expect(db.sendMessage.mock.calls[0][0].receiverId).toBe('buyer1');
    expect(db.createNotification).toHaveBeenCalledTimes(1);
    expect(db.createNotification.mock.calls[0][0].type).toBe('coin_flip_declined');
  });

  it('409 when concurrent writer wins (conditional update returns false)', async () => {
    dbCoinFlip.updateCoinFlipOfferStatusConditional.mockResolvedValue(false);
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(409);
    expect(db.sendMessage).not.toHaveBeenCalled();
  });

  it('200 on success, transitions to accepted, notifies buyer', async () => {
    const res = await POST(...post({ accepted: true }));
    expect(res.status).toBe(200);
    expect(dbCoinFlip.updateCoinFlipOfferStatusConditional).toHaveBeenCalledWith('cf1', 'pending', 'accepted');
    expect(db.sendMessage).toHaveBeenCalledTimes(1);
    expect(db.sendMessage.mock.calls[0][0].receiverId).toBe('buyer1');
    expect(db.createNotification).toHaveBeenCalledTimes(1);
    expect(db.createNotification.mock.calls[0][0].type).toBe('coin_flip_accepted');
  });
});

describe('POST /api/coin-flip/[id]/respond - decline', () => {
  it('200 on success, transitions to declined, notifies buyer', async () => {
    const res = await POST(...post({ accepted: false }));
    expect(res.status).toBe(200);
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'declined');
    expect(db.sendMessage).toHaveBeenCalledTimes(1);
    expect(db.sendMessage.mock.calls[0][0].receiverId).toBe('buyer1');
    expect(db.createNotification).toHaveBeenCalledTimes(1);
    expect(db.createNotification.mock.calls[0][0].type).toBe('coin_flip_declined');
  });
});
