import { searchCities } from '@iching/core';
import { NextResponse } from 'next/server';

export const runtime = 'nodejs';

export async function GET(req: Request) {
  const { searchParams } = new URL(req.url);
  const q = searchParams.get('q') ?? '';
  const countryCode = searchParams.get('country') ?? undefined;
  const limitRaw = Number(searchParams.get('limit') ?? 10);
  const limit = Number.isFinite(limitRaw) ? Math.min(Math.max(limitRaw, 1), 25) : 10;

  if (!q.trim()) {
    return NextResponse.json({ cities: [] });
  }
  const cities = searchCities(q, { countryCode, limit });
  return NextResponse.json({ cities });
}
