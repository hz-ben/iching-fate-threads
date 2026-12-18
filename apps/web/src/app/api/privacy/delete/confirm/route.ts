import { NextResponse } from 'next/server';
import { z } from 'zod';
import { confirmUserDataDeletionByToken } from '@/lib/store-commercial';

export const runtime = 'nodejs';

const ConfirmSchema = z.object({
  token: z.string().min(10),
});

export async function POST(req: Request) {
  let body: z.infer<typeof ConfirmSchema>;
  try {
    body = ConfirmSchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Missing confirmation token.' }, { status: 400 });
  }

  const res = await confirmUserDataDeletionByToken(body.token);
  if (!res.ok) {
    return NextResponse.json({ error: 'Invalid or expired deletion confirmation link.' }, { status: 400 });
  }

  return NextResponse.json({ ok: true, deletedOrders: res.deletedOrders });
}
