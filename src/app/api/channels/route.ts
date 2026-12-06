import { NextRequest, NextResponse } from 'next/server';
import { createChannel, listChannelsWithAccounts } from '@/lib/store';
import { LangKey } from '@/lib/types';

export async function GET() {
  try {
    const channels = await listChannelsWithAccounts();
    return NextResponse.json({ channels });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '채널 목록을 불러오지 못했어요.' },
      { status: 500 }
    );
  }
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const name = typeof body.name === 'string' ? body.name.trim() : '';
    const color = typeof body.color === 'string' ? body.color : undefined;
    const rawLang = body.default_lang;
    const default_lang: LangKey =
      rawLang === 'ko' || rawLang === 'zh' || rawLang === 'en' ? rawLang : 'ko';
    if (!name) {
      return NextResponse.json({ error: '채널 이름을 입력해 주세요.' }, { status: 400 });
    }
    const channel = await createChannel({ name, color, default_lang });
    return NextResponse.json({ channel }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '채널 생성에 실패했어요.' },
      { status: 500 }
    );
  }
}
