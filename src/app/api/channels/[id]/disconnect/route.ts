import { NextRequest, NextResponse } from 'next/server';
import { disconnectSocialAccount } from '@/lib/store';
import { Platform } from '@/lib/types';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const platform = String(body.platform || '');
    if (!['youtube', 'tiktok', 'instagram'].includes(platform)) {
      return NextResponse.json({ error: '지원하지 않는 플랫폼이에요.' }, { status: 400 });
    }
    await disconnectSocialAccount(id, platform as Platform);
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '계정 연결 해제에 실패했어요.' },
      { status: 500 }
    );
  }
}
