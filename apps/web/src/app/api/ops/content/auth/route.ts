import { NextResponse } from 'next/server';
import { z } from 'zod';
import { isOpsSecretMatch, OPS_COOKIE_NAME } from '@/lib/ops-content-auth';

export const runtime = 'nodejs';

const AuthBodySchema = z.object({
  secret: z.string().min(1).max(256),
});

export async function POST(req: Request) {
  let body: z.infer<typeof AuthBodySchema>;
  try {
    body = AuthBodySchema.parse(await req.json());
  } catch {
    return NextResponse.json({ error: 'Invalid request body.' }, { status: 400 });
  }

  if (!isOpsSecretMatch(body.secret)) {
    return NextResponse.json({ error: 'Invalid ops secret.' }, { status: 403 });
  }

  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set(OPS_COOKIE_NAME, body.secret.trim(), {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 12, // 12h
  });
  return res;
}

export async function DELETE() {
  const res = NextResponse.json({ ok: true }, { status: 200 });
  res.cookies.set(OPS_COOKIE_NAME, '', {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 0,
  });
  return res;
}
