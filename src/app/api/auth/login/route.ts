import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';

const loginAttempts = new Map<string, { count: number; resetAt: number }>();

function safeEqual(a: string, b: string): boolean {
  const bufA = Buffer.from(a);
  const bufB = Buffer.from(b);
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

async function signSessionToken(password: string, expUnix: number): Promise<string> {
  const secret = process.env.TOKEN_ENCRYPTION_KEY || password;
  const sig = crypto
    .createHmac('sha256', secret)
    .update(`ap-session:${password}:${expUnix}`)
    .digest('base64url');
  return `${expUnix}.${sig}`;
}

export async function POST(req: NextRequest) {
  const expected = process.env.APP_PASSWORD;
  if (!expected) {
    return NextResponse.json({ ok: true });
  }

  const ip = req.headers.get('x-forwarded-for')?.split(',')[0]?.trim() || 'unknown';
  const now = Date.now();
  const entry = loginAttempts.get(ip);
  if (entry && entry.resetAt > now && entry.count >= 10) {
    return NextResponse.json(
      { error: '로그인 시도가 너무 많아요. 5분 뒤 다시 시도해 주세요.' },
      { status: 429 }
    );
  }

  const body = await req.json().catch(() => ({}));
  const password = String(body.password || '');
  if (!safeEqual(password, expected)) {
    const nextCount = entry && entry.resetAt > now ? entry.count + 1 : 1;
    loginAttempts.set(ip, { count: nextCount, resetAt: now + 5 * 60_000 });
    return NextResponse.json({ error: '비밀번호가 올바르지 않아요.' }, { status: 401 });
  }

  loginAttempts.delete(ip);
  const maxAge = 60 * 60 * 24 * 30;
  const expUnix = Math.floor(now / 1000) + maxAge;
  const token = await signSessionToken(expected, expUnix);
  const res = NextResponse.json({ ok: true });
  res.cookies.set('ap_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge,
  });
  return res;
}
