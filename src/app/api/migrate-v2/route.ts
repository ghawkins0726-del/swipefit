import { NextRequest, NextResponse } from 'next/server';
import { isAdminRequest } from '@/lib/admin-auth';
import { runMigrations } from '@/lib/migrations/runner';

export async function POST(req: NextRequest) {
  if (!isAdminRequest(req)) {
    return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
  }

  const result = await runMigrations();
  const status = result.errors.length > 0 ? 207 : 200;
  return NextResponse.json(result, { status });
}
