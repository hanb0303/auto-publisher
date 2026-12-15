import { NextRequest, NextResponse } from 'next/server';

async function signSessionToken(password: string): Promise<string> {
  const secret = process.env.TOKEN_ENCRYPTION_KEY || password;
  const data = new TextEncoder().encode(`ap-session:${password}:${secret}`);
  const hash = await crypto.subtle.digest('SHA-256', data);
  return Array.from(new Uint8Array(hash))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function POST(req: NextRequest) {
  const expected = process.env.APP_PASSWORD;
  if (!expected) {
    return NextResponse.json({ ok: true });
  }
  const body = await req.json().catch(() => ({}));
  const password = String(body.password || '');
  if (password !== expected) {
    return NextResponse.json({ error: '비밀번호가 올바르지 않아요.' }, { status: 401 });
  }
  const token = await signSessionToken(expected);
  const res = NextResponse.json({ ok: true });
  res.cookies.set('ap_session', token, {
    httpOnly: true,
    sameSite: 'lax',
    secure: process.env.NODE_ENV === 'production',
    path: '/',
    maxAge: 60 * 60 * 24 * 30,
  });
  return res;
}
