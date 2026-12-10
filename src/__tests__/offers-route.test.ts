import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock, db } = vi.hoisted(() => ({
  authMock: vi.fn(),
  db: {
    createOffer: vi.fn(),
    getOffersByUser: vi.fn(),
    getOfferById: vi.fn(),
    updateOfferStatus: vi.fn(),
    getItemById: vi.fn(),
    createNotification: vi.fn(),
    sendMessage: vi.fn(),
  },
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: () => authMock(), currentUser: vi.fn() }));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), offersLimiter: {}, defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));

vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));

import { PATCH } from '@/app/api/offers/route';
import { NextRequest } from 'next/server';

type Status = 'pending' | 'accepted' | 'declined' | 'countered';
const offer = (status: Status) => ({ id: 'of1', itemId: 'i1', buyerId: 'buyer', sellerId: 'seller', amount: 50, status });

function patch(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/offers', {
    method: 'PATCH',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

beforeEach(() => {
  vi.resetAllMocks();
  authMock.mockResolvedValue({ userId: 'seller' });
  db.getOfferById.mockResolvedValue(offer('pending'));
  db.updateOfferStatus.mockResolvedValue(true);
  db.getItemById.mockResolvedValue({ title: 'Jacket' });
});

describe('PATCH /api/offers - validation and auth', () => {
  it('401 unauthenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    expect((await PATCH(patch({ offerId: 'of1', status: 'accepted' }))).status).toBe(401);
  });
  it('400 on malformed JSON, non-object body, missing offerId', async () => {
    expect((await PATCH(patch(null, '{bad'))).status).toBe(400);
    expect((await PATCH(patch(null, 'null'))).status).toBe(400);
    expect((await PATCH(patch({ status: 'accepted' }))).status).toBe(400);
  });
  it.each(['pending', 'cancelled', 'expired', 'rejected', 'ACCEPTED', undefined, 5])(
    'rejects client-supplied status %j with 400',
    async status => {
      expect((await PATCH(patch({ offerId: 'of1', status }))).status).toBe(400);
      expect(db.updateOfferStatus).not.toHaveBeenCalled();
    },
  );
  it.each([undefined, 0, -5, 'abc', 1e9, null])('counter requires a valid amount (got %j)', async amt => {
    const res = await PATCH(patch({ offerId: 'of1', status: 'countered', counterAmount: amt }));
    expect(res.status).toBe(400);
    expect(db.updateOfferStatus).not.toHaveBeenCalled();
  });
  it('404 for unknown offer', async () => {
    db.getOfferById.mockResolvedValue(null);
    expect((await PATCH(patch({ offerId: 'nope', status: 'accepted' }))).status).toBe(404);
  });
  it('403 when the caller is the buyer, not the seller', async () => {
    authMock.mockResolvedValue({ userId: 'buyer' });
    expect((await PATCH(patch({ offerId: 'of1', status: 'accepted' }))).status).toBe(403);
    expect(db.updateOfferStatus).not.toHaveBeenCalled();
  });
});

describe('PATCH /api/offers - state machine', () => {
  it.each<[Status, 'accepted' | 'declined' | 'countered']>([
    ['pending', 'accepted'], ['pending', 'declined'], ['pending', 'countered'],
    ['countered', 'accepted'], ['countered', 'declined'], ['countered', 'countered'],
  ])('%s -> %s is allowed', async (from, to) => {
    db.getOfferById.mockResolvedValue(offer(from));
    const res = await PATCH(patch({ offerId: 'of1', status: to, counterAmount: to === 'countered' ? 40 : undefined }));
    expect(res.status).toBe(200);
    expect(db.updateOfferStatus).toHaveBeenCalledWith('of1', to, to === 'countered' ? 40 : undefined);
    expect(db.createNotification).toHaveBeenCalledTimes(1);
  });

  it.each<[Status, 'accepted' | 'declined' | 'countered']>([
    ['accepted', 'declined'], ['accepted', 'countered'], ['accepted', 'accepted'],
    ['declined', 'accepted'], ['declined', 'countered'], ['declined', 'declined'],
  ])('%s -> %s is rejected with 409 and no write', async (from, to) => {
    db.getOfferById.mockResolvedValue(offer(from));
    const res = await PATCH(patch({ offerId: 'of1', status: to, counterAmount: 40 }));
    expect(res.status).toBe(409);
    expect(db.updateOfferStatus).not.toHaveBeenCalled();
    expect(db.createNotification).not.toHaveBeenCalled();
  });

  it('409 and no notification when a concurrent writer wins (SQL guard returns false)', async () => {
    db.updateOfferStatus.mockResolvedValue(false);
    const res = await PATCH(patch({ offerId: 'of1', status: 'accepted' }));
    expect(res.status).toBe(409);
    expect(db.createNotification).not.toHaveBeenCalled();
  });
});
