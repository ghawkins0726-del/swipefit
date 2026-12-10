import { NextRequest, NextResponse } from 'next/server';
import { auth, currentUser } from '@clerk/nextjs/server';
import { v4 as uuid } from 'uuid';
import { getItems, getSellerItems, createItem } from '@/lib/db';
import { classifyAndSave } from '@/lib/classification';
import { Item } from '@/lib/types';
import { checkRateLimit, listingLimiter } from '@/lib/ratelimit';
import { parseMoney, isOneOf, str, optStr, strList, imageList, priceRangeFor, CONDITIONS, CATEGORIES } from '@/lib/validate';

function clampInt(v: string | null, def: number, min: number, max: number): number {
  const n = parseInt(v ?? '', 10);
  return Number.isFinite(n) ? Math.min(max, Math.max(min, n)) : def;
}

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const sellerId = searchParams.get('sellerId');
  if (sellerId) {
    // Public lookup: all items for a given seller
    const items = await getSellerItems(sellerId);
    return NextResponse.json(items);
  }
  const limit = clampInt(searchParams.get('limit'), 20, 1, 50);
  const offset = clampInt(searchParams.get('offset'), 0, 0, 10_000);
  const items = await getItems(limit, offset);
  return NextResponse.json(items);
}

export async function POST(req: NextRequest) {
  const { userId } = await auth();
  if (!userId) return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });

  const limited = await checkRateLimit(listingLimiter, userId);
  if (limited) return limited;

  const clerkUser = await currentUser();
  const displayName = clerkUser?.username
    || `${clerkUser?.firstName ?? ''} ${clerkUser?.lastName ?? ''}`.trim()
    || 'SwipeFit User';

  const body = await req.json().catch(() => null) as Record<string, unknown> | null;
  if (!body || typeof body !== 'object') return NextResponse.json({ error: 'Invalid body' }, { status: 400 });

  const title = str(body.title, 120);
  const priceNum = parseMoney(body.price);
  const images = imageList(body.images);
  if (!title || priceNum == null || !images || !isOneOf(body.category, CATEGORIES)) {
    return NextResponse.json({ error: 'Invalid or missing fields (title, price, category, images)' }, { status: 400 });
  }
  const category = body.category;
  const description = optStr(body.description, 2000);
  const brand = optStr(body.brand, 80);
  const size = optStr(body.size, 20);
  const subcategory = optStr(body.subcategory, 60);
  const styles = body.styles === undefined ? [] : strList(body.styles, 20, 40);
  const colors = body.colors === undefined ? [] : strList(body.colors, 20, 40);
  // The sell form sends '' when no condition was picked; treat that as the default.
  const condition = body.condition === undefined || body.condition === '' ? 'good' : body.condition;
  if (description == null || brand == null || size == null || subcategory == null || !styles || !colors || !isOneOf(condition, CONDITIONS)) {
    return NextResponse.json({ error: 'Invalid field value' }, { status: 400 });
  }
  const priceRange = priceRangeFor(priceNum);

  const item: Item = {
    id: uuid(),
    sellerId: userId,
    sellerName: displayName,
    title, description,
    price: priceNum,
    images, category,
    subcategory: subcategory || category,
    styles, colors,
    size: size || 'one size',
    brand: brand || 'Unknown',
    condition,
    priceRange, createdAt: Date.now(),
    likes: 0, views: 0, sold: false,
  };

  await createItem(item);

  // Fire-and-forget: classify the item so it's ready for taste-based ranking.
  // classifyAndSave uses keyword heuristics first; only calls Claude when
  // keyword confidence is below 0.35 — so most items cost 0 AI tokens.
  classifyAndSave({
    id: item.id,
    sellerId: item.sellerId,
    title: item.title,
    description: item.description,
    brand: item.brand,
    price: item.price,
    category: item.category,
    condition: item.condition,
  }).catch(() => {
    // Non-critical — classification failure must not block listing creation
  });

  return NextResponse.json(item, { status: 201 });
}
