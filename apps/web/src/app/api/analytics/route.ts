import { NextResponse } from 'next/server';
import { z } from 'zod';
import { recordAnalyticsEvent } from '@/lib/store';
import {
  createVisitorToken,
  extractVisitorTokenFromHeader,
  hashVisitorToken,
  visitorCookieHeaderValue,
} from '@/lib/visitor';

export const runtime = 'nodejs';

const ALLOWED_EVENTS = [
  'bazi_form_started',
  'bazi_sample_viewed',
  'checkout_started',
  'share_card_downloaded',
] as const;

const AnalyticsSchema = z.object({
  eventName: z.enum(ALLOWED_EVENTS),
  chartId: z.string().uuid().optional(),
  properties: z.record(z.string(), z.union([z.string(), z.number(), z.boolean()])).optional(),
});

export async function POST(req: Request) {
  let body: z.infer<typeof AnalyticsSchema>;
  try {
    body = AnalyticsSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid analytics payload' }, { status: 400 });
  }

  const existing = extractVisitorTokenFromHeader(req);
  const token = existing ?? createVisitorToken();
  const visitorAnonId = hashVisitorToken(token).slice(0, 16);

  await recordAnalyticsEvent({
    eventName: body.eventName,
    visitorAnonId,
    chartId: body.chartId ?? null,
    properties: body.properties ?? {},
  });

  const headers: Record<string, string> = {};
  if (!existing) headers['Set-Cookie'] = visitorCookieHeaderValue(token);

  return NextResponse.json({ ok: true }, { status: 200, headers });
}
