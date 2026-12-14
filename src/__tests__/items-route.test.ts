import { describe, it, expect, vi, beforeEach } from 'vitest';

const { authMock, db, classifyMock } = vi.hoisted(() => ({
  authMock: vi.fn(),
  db: {
    getItems: vi.fn(),
    getSellerItems: vi.fn(),
    createItem: vi.fn(),
    ensureUser: vi.fn(),
  },
  classifyMock: vi.fn(),
}));

vi.mock('@clerk/nextjs/server', () => ({
  auth: () => authMock(),
  currentUser: vi.fn().mockResolvedValue({ username: 'seller_user', firstName: null, lastName: null, emailAddresses: [] }),
}));
vi.mock('@/lib/ratelimit', () => ({ checkRateLimit: vi.fn(), listingLimiter: {}, defaultLimiter: {} }));
vi.mock('@/lib/admin-auth', () => ({ isAdminRequest: vi.fn(), isCronRequest: vi.fn() }));
vi.mock('@/lib/db', () => db);
vi.mock('@/lib/classification', () => ({ classifyAndSave: classifyMock }));
vi.mock('next/server', async () => {
  const actual = await vi.importActual<typeof import('next/server')>('next/server');
  return { ...actual, after: vi.fn((fn: Function) => fn()) };
});

import { GET, POST } from '@/app/api/items/route';
import { NextRequest } from 'next/server';

function get(params: Record<string, string> = {}) {
  const url = new URL('http://localhost/api/items');
  Object.entries(params).forEach(([k, v]) => url.searchParams.set(k, v));
  return new NextRequest(url);
}

function post(body: unknown, raw?: string) {
  return new NextRequest('http://localhost/api/items', {
    method: 'POST',
    body: raw ?? JSON.stringify(body),
    headers: { 'content-type': 'application/json' },
  });
}

const validItem = {
  title: 'Vintage Jacket', price: 50, category: 'outerwear',
  images: ['https://images.unsplash.com/photo-123?w=400'], description: 'Great jacket',
  brand: 'Nike', size: 'M',
};

beforeEach(() => {
  vi.resetAllMocks();
  authMock.mockResolvedValue({ userId: 'user1' });
  db.getItems.mockResolvedValue([]);
  db.getSellerItems.mockResolvedValue([]);
  classifyMock.mockResolvedValue(undefined);
});

describe('GET /api/items', () => {
  it('returns items with default pagination', async () => {
    db.getItems.mockResolvedValue([{ id: 'i1' }]);
    const res = await GET(get());
    expect(res.status).toBe(200);
    expect(db.getItems).toHaveBeenCalledWith(20, 0);
  });

  it('respects limit and offset params', async () => {
    await GET(get({ limit: '10', offset: '5' }));
    expect(db.getItems).toHaveBeenCalledWith(10, 5);
  });

  it('clamps limit to 50 max', async () => {
    await GET(get({ limit: '999' }));
    expect(db.getItems).toHaveBeenCalledWith(50, 0);
  });

  it('returns seller items when sellerId is provided', async () => {
    db.getSellerItems.mockResolvedValue([{ id: 'i1', sellerId: 'seller1' }]);
    const res = await GET(get({ sellerId: 'seller1' }));
    expect(res.status).toBe(200);
    expect(db.getSellerItems).toHaveBeenCalledWith('seller1');
    expect(db.getItems).not.toHaveBeenCalled();
  });
});

describe('POST /api/items', () => {
  it('401 when not authenticated', async () => {
    authMock.mockResolvedValue({ userId: null });
    expect((await POST(post(validItem))).status).toBe(401);
  });

  it('400 on malformed JSON', async () => {
    expect((await POST(post(null, '{bad'))).status).toBe(400);
  });

  it('400 when required fields are missing', async () => {
    expect((await POST(post({}))).status).toBe(400);
    expect((await POST(post({ title: 'X' }))).status).toBe(400);
    expect((await POST(post({ title: 'X', price: 50 }))).status).toBe(400);
  });

  it('400 when category is invalid', async () => {
    expect((await POST(post({ ...validItem, category: 'weapons' }))).status).toBe(400);
  });

  it('400 when condition is invalid', async () => {
    expect((await POST(post({ ...validItem, condition: 'destroyed' }))).status).toBe(400);
  });

  it('400 when price is not a valid number', async () => {
    expect((await POST(post({ ...validItem, price: 'free' }))).status).toBe(400);
    expect((await POST(post({ ...validItem, price: -5 }))).status).toBe(400);
  });

  it('creates item with 201 on valid input', async () => {
    const res = await POST(post(validItem));
    expect(res.status).toBe(201);
    expect(db.createItem).toHaveBeenCalledOnce();

    const created = db.createItem.mock.calls[0][0];
    expect(created.title).toBe('Vintage Jacket');
    expect(created.price).toBe(50);
    expect(created.sellerId).toBe('user1');
    expect(created.sold).toBe(false);
    expect(created.likes).toBe(0);
  });

  it('defaults condition to good when empty string', async () => {
    await POST(post({ ...validItem, condition: '' }));
    expect(db.createItem.mock.calls[0][0].condition).toBe('good');
  });

  it('defaults size to "one size" when not provided', async () => {
    const { size, ...noSize } = validItem;
    await POST(post(noSize));
    expect(db.createItem.mock.calls[0][0].size).toBe('one size');
  });

  it('defaults brand to "Unknown" when not provided', async () => {
    const { brand, ...noBrand } = validItem;
    await POST(post(noBrand));
    expect(db.createItem.mock.calls[0][0].brand).toBe('Unknown');
  });
});
