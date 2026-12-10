import { NextRequest, NextResponse } from 'next/server';
import { withAuthParams, parseJson, apiError } from '@/lib/api-helpers';
import { getItemById, updateItem } from '@/lib/db';
import { parseMoney, isOneOf, str, optStr, strList, imageList, priceRangeFor, CONDITIONS } from '@/lib/validate';

// Public GET — anyone can view an item.
export async function GET(
  _req: NextRequest,
  { params }: { params: Promise<{ id: string }> },
) {
  const { id } = await params;
  const item = await getItemById(id);
  if (!item) return NextResponse.json({ error: 'Not found' }, { status: 404 });
  return NextResponse.json(item);
}

const ALLOWED_FIELDS = [
  'title', 'description', 'price', 'originalPrice',
  'images', 'condition', 'brand', 'size', 'styles', 'colors',
] as const;

export const PATCH = withAuthParams<{ id: string }, unknown>(
  async (req, { params }, { userId }) => {
    const { id } = await params;

    const existing = await getItemById(id);
    if (!existing) return apiError.notFound();
    if (existing.sellerId !== userId) return apiError.forbidden();
    if (existing.sold) return apiError.conflict('Cannot edit a sold item');

    const body = await parseJson<Record<string, unknown>>(req);
    if (!body) return apiError.badRequest('Invalid body');

    // Validate each provided field; reject the whole request on any bad value.
    const updates: Record<string, unknown> = {};
    const bad = (field: string) => apiError.badRequest(`Invalid ${field}`);
    for (const key of ALLOWED_FIELDS) {
      if (!(key in body)) continue;
      const v = body[key];
      switch (key) {
        case 'title': { const t = str(v, 120); if (!t) return bad(key); updates.title = t; break; }
        case 'description': { const t = optStr(v, 2000); if (t == null) return bad(key); updates.description = t; break; }
        case 'brand': { const t = optStr(v, 80); if (t == null) return bad(key); updates.brand = t || 'Unknown'; break; }
        case 'size': { const t = optStr(v, 20); if (t == null) return bad(key); updates.size = t || 'one size'; break; }
        case 'price': {
          const p = parseMoney(v); if (p == null) return bad(key);
          updates.price = p; updates.priceRange = priceRangeFor(p); break;
        }
        case 'originalPrice': break; // accepted by the UI but never persisted
        case 'images': { const im = imageList(v); if (!im) return bad(key); updates.images = im; break; }
        case 'condition': if (!isOneOf(v, CONDITIONS)) return bad(key); updates.condition = v; break;
        case 'styles': case 'colors': { const l = strList(v, 20, 40); if (!l) return bad(key); updates[key] = l; break; }
      }
    }

    if (Object.keys(updates).length === 0) {
      return apiError.badRequest('No valid fields to update');
    }

    const updated = await updateItem(id, userId, updates);
    return NextResponse.json(updated);
  },
);
