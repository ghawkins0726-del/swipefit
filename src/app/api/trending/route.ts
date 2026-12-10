import { NextRequest, NextResponse } from 'next/server';
import { clampInt } from '@/lib/validate';
import { getTrendingItems } from '@/lib/db';

export async function GET(req: NextRequest) {
  const { searchParams } = new URL(req.url);
  const limit = clampInt(searchParams.get('limit'), 20, 1, 50);
  return NextResponse.json(await getTrendingItems(limit));
}
