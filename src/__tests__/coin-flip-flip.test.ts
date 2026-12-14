import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock, currentUserMock, db, dbCoinFlip, stripeMock, randomIntMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  currentUserMock: vi.fn(),
  db: {
    getItemById: vi.fn(),
    getOrCreateUser: vi.fn(),
    createOrder: vi.fn(),
    cancelOrderAndReleaseItem: vi.fn(),
    sendMessage: vi.fn(),
    createNotification: vi.fn(),
    updateOrderStatus: vi.fn(),
    setOrderPaymentIntent: vi.fn(),
  },
  dbCoinFlip: {
    getCoinFlipOfferById: vi.fn(),
    updateCoinFlipOfferStatus: vi.fn(),
    updateCoinFlipOfferStatusConditional: vi.fn(),
    incrementPaymentStrike: vi.fn(),
    suspendUser: vi.fn(),
  },
  stripeMock: {
    paymentMethods: { list: vi.fn() },
    paymentIntents: { create: vi.fn() },
  },
  randomIntMock: vi.fn(),
}));
vi.mock('@clerk/nextjs/server', () => ({ auth: () => authMock(), currentUser: () => currentUserMock() }));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));
vi.mock('@/lib/db', () => ({ ...db, ensureUser: vi.fn() }));
vi.mock('@/lib/db-coin-flip', () => dbCoinFlip);
vi.mock('@/lib/stripe', () => ({ getStripe: () => stripeMock }));
vi.mock('crypto', async () => {
  const actual = await vi.importActual<typeof import('crypto')>('crypto');
  return { ...actual, randomInt: randomIntMock };
});

import { POST } from '@/app/api/coin-flip/[id]/flip/route';
import { NextRequest } from 'next/server';

const offer = {
  id: 'cf1', buyerId: 'buyer1', sellerId: 'seller1', itemId: 'i1',
  itemPrice: 100, winAmount: 50, lossAmount: 150,
  status: 'accepted' as const, flipResult: null, stripePaymentIntentId: null,
  createdAt: Date.now(), updatedAt: Date.now(),
  expiresAt: Date.now() + 72 * 60 * 60 * 1000,
};
const buyerUser = { id: 'buyer1', stripeCustomerId: 'cus_123', accountStatus: 'active' };
const sellerUser = { id: 'seller1', stripeAccountId: 'acct_456', stripeAccountReady: true };
const item = { id: 'i1', title: 'Jacket', price: 100, sold: false };

function post(id = 'cf1') {
  return [
    new NextRequest('http://localhost/api/coin-flip/cf1/flip', { method: 'POST' }),
    { params: Promise.resolve({ id }) },
  ] as const;
}

beforeEach(() => {
  vi.resetAllMocks();
  process.env.COIN_FLIP_ENABLED = 'true';
  authMock.mockResolvedValue({ userId: 'buyer1' });
  currentUserMock.mockResolvedValue({ username: 'testbuyer' });
  dbCoinFlip.getCoinFlipOfferById.mockResolvedValue({ ...offer });
  dbCoinFlip.updateCoinFlipOfferStatusConditional.mockResolvedValue(true);
  dbCoinFlip.incrementPaymentStrike.mockResolvedValue(1);
  db.getOrCreateUser.mockImplementation((id: string) =>
    id === 'buyer1' ? { ...buyerUser } : { ...sellerUser },
  );
  db.getItemById.mockResolvedValue({ ...item });
  randomIntMock.mockReturnValue(0); // win by default
  stripeMock.paymentMethods.list.mockResolvedValue({ data: [{ id: 'pm_1' }] });
  stripeMock.paymentIntents.create.mockResolvedValue({ id: 'pi_123' });
});

describe('POST /api/coin-flip/[id]/flip - feature gate', () => {
  it('404 when coin flip is disabled', async () => {
    process.env.COIN_FLIP_ENABLED = 'false';
    const res = await POST(...post());
    expect(res.status).toBe(404);
  });
});

describe('POST /api/coin-flip/[id]/flip - auth and state guards', () => {
  it('401 when unauthenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    const res = await POST(...post());
    expect(res.status).toBe(401);
  });

  it('404 when offer does not exist', async () => {
    dbCoinFlip.getCoinFlipOfferById.mockResolvedValue(null);
    const res = await POST(...post());
    expect(res.status).toBe(404);
  });

  it('403 when caller is not the buyer', async () => {
    authMock.mockResolvedValue({ userId: 'seller1' });
    const res = await POST(...post());
    expect(res.status).toBe(403);
  });

  it('409 when offer is not in accepted state', async () => {
    dbCoinFlip.getCoinFlipOfferById.mockResolvedValue({ ...offer, status: 'pending' });
    const res = await POST(...post());
    expect(res.status).toBe(409);
  });

  it('410 when offer has expired', async () => {
    dbCoinFlip.getCoinFlipOfferById.mockResolvedValue({ ...offer, expiresAt: Date.now() - 1000 });
    const res = await POST(...post());
    expect(res.status).toBe(410);
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'expired');
  });
});

describe('POST /api/coin-flip/[id]/flip - pre-flip validation', () => {
  it('404 when item no longer exists', async () => {
    db.getItemById.mockResolvedValue(null);
    const res = await POST(...post());
    expect(res.status).toBe(404);
  });

  it('409 when item is already sold', async () => {
    db.getItemById.mockResolvedValue({ ...item, sold: true });
    const res = await POST(...post());
    expect(res.status).toBe(409);
  });

  it('403 when buyer is suspended', async () => {
    db.getOrCreateUser.mockImplementation((id: string) =>
      id === 'buyer1' ? { ...buyerUser, accountStatus: 'suspended_pending_review' } : { ...sellerUser },
    );
    const res = await POST(...post());
    expect(res.status).toBe(403);
  });

  it('409 when seller payout not ready', async () => {
    db.getOrCreateUser.mockImplementation((id: string) =>
      id === 'buyer1' ? { ...buyerUser } : { ...sellerUser, stripeAccountReady: false },
    );
    const res = await POST(...post());
    expect(res.status).toBe(409);
  });

  it('422 when buyer has no payment method', async () => {
    stripeMock.paymentMethods.list.mockResolvedValue({ data: [] });
    const res = await POST(...post());
    expect(res.status).toBe(422);
  });
});

describe('POST /api/coin-flip/[id]/flip - double-flip and order guards', () => {
  it('409 double-flip guard (conditional update returns false)', async () => {
    dbCoinFlip.updateCoinFlipOfferStatusConditional.mockResolvedValue(false);
    const res = await POST(...post());
    expect(res.status).toBe(409);
    expect(db.createOrder).not.toHaveBeenCalled();
  });

  it('409 when createOrder throws ITEM_ALREADY_SOLD', async () => {
    db.createOrder.mockRejectedValue(new Error('ITEM_ALREADY_SOLD'));
    const res = await POST(...post());
    expect(res.status).toBe(409);
    const body = await res.json();
    expect(body.code).toBe('item_already_sold');
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'cancelled', expect.objectContaining({ flipResult: 'win' }));
  });

  it('429 when createOrder throws TOO_MANY_PENDING_ORDERS', async () => {
    db.createOrder.mockRejectedValue(new Error('TOO_MANY_PENDING_ORDERS'));
    const res = await POST(...post());
    expect(res.status).toBe(429);
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'cancelled', expect.objectContaining({ flipResult: 'win' }));
  });
});

describe('POST /api/coin-flip/[id]/flip - payment failure', () => {
  beforeEach(() => {
    stripeMock.paymentIntents.create.mockRejectedValue(new Error('card_declined'));
  });

  it('402 on payment failure, cancels order, increments strikes', async () => {
    const res = await POST(...post());
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.code).toBe('payment_failed');
    expect(body.strikes).toBe(1);
    expect(db.cancelOrderAndReleaseItem).toHaveBeenCalled();
    expect(dbCoinFlip.incrementPaymentStrike).toHaveBeenCalledWith('buyer1');
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'payment_failed', expect.objectContaining({ flipResult: 'win' }));
  });

  it('sends failure message and notification to buyer', async () => {
    await POST(...post());
    expect(db.sendMessage).toHaveBeenCalledTimes(1);
    expect(db.sendMessage.mock.calls[0][0].receiverId).toBe('buyer1');
    expect(db.createNotification).toHaveBeenCalledTimes(1);
    expect(db.createNotification.mock.calls[0][0].type).toBe('coin_flip_payment_failed');
  });

  it('suspends account on 3rd strike', async () => {
    dbCoinFlip.incrementPaymentStrike.mockResolvedValue(3);
    const res = await POST(...post());
    expect(res.status).toBe(402);
    const body = await res.json();
    expect(body.strikes).toBe(3);
    expect(dbCoinFlip.suspendUser).toHaveBeenCalledWith('buyer1');
    // 2 messages: failure + suspension
    expect(db.sendMessage).toHaveBeenCalledTimes(2);
    expect(db.createNotification).toHaveBeenCalledTimes(2);
  });

  it('does not suspend on strike 2', async () => {
    dbCoinFlip.incrementPaymentStrike.mockResolvedValue(2);
    await POST(...post());
    expect(dbCoinFlip.suspendUser).not.toHaveBeenCalled();
    expect(db.sendMessage).toHaveBeenCalledTimes(1);
  });
});

describe('POST /api/coin-flip/[id]/flip - success', () => {
  it('win: charges winAmount, creates order at pending_payment then promotes', async () => {
    randomIntMock.mockReturnValue(0); // 0 = win
    const res = await POST(...post());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.flipResult).toBe('win');
    expect(body.chargeAmount).toBe(50);
    expect(body.orderId).toBeDefined();

    // Order created with pending_payment
    const orderArg = db.createOrder.mock.calls[0][0];
    expect(orderArg.status).toBe('pending_payment');
    expect(orderArg.amount).toBe(50);

    // Charge: 50 * 100 = 5000 cents, 10% fee = 500
    expect(stripeMock.paymentIntents.create).toHaveBeenCalledWith(expect.objectContaining({
      amount: 5000,
      application_fee_amount: 500,
      transfer_data: { destination: 'acct_456' },
    }));

    // Order promoted to processing
    expect(db.updateOrderStatus).toHaveBeenCalledWith(expect.any(String), 'processing');
    expect(db.setOrderPaymentIntent).toHaveBeenCalledWith(expect.any(String), 'pi_123');
  });

  it('loss: charges lossAmount', async () => {
    randomIntMock.mockReturnValue(1); // 1 = loss
    const res = await POST(...post());
    expect(res.status).toBe(200);
    const body = await res.json();
    expect(body.flipResult).toBe('loss');
    expect(body.chargeAmount).toBe(150);

    // Charge: 150 * 100 = 15000 cents
    expect(stripeMock.paymentIntents.create).toHaveBeenCalledWith(expect.objectContaining({
      amount: 15000,
    }));
  });

  it('notifies both buyer and seller of the result', async () => {
    await POST(...post());
    // 2 messages: one to buyer, one to seller
    expect(db.sendMessage).toHaveBeenCalledTimes(2);
    const receivers = db.sendMessage.mock.calls.map((c: unknown[]) => (c[0] as { receiverId: string }).receiverId);
    expect(receivers).toContain('buyer1');
    expect(receivers).toContain('seller1');
    // 2 notifications
    expect(db.createNotification).toHaveBeenCalledTimes(2);
  });

  it('records flip result in offer status', async () => {
    randomIntMock.mockReturnValue(0);
    await POST(...post());
    expect(dbCoinFlip.updateCoinFlipOfferStatusConditional).toHaveBeenCalledWith('cf1', 'accepted', 'flipped', { flipResult: 'win' });
    expect(dbCoinFlip.updateCoinFlipOfferStatus).toHaveBeenCalledWith('cf1', 'completed', expect.objectContaining({
      flipResult: 'win',
      stripePaymentIntentId: 'pi_123',
    }));
  });
});
