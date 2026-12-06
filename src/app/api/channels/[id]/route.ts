import { NextRequest, NextResponse } from 'next/server';
import { deleteChannel, updateChannel } from '@/lib/store';
import { LangKey } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const rawLang = body.default_lang;
    const default_lang: LangKey | undefined =
      rawLang === 'ko' || rawLang === 'zh' || rawLang === 'en' ? rawLang : undefined;
    const channel = await updateChannel(id, {
      name: typeof body.name === 'string' ? body.name : undefined,
      color: typeof body.color === 'string' ? body.color : undefined,
      default_lang,
    });
    if (!channel) {
      return NextResponse.json({ error: '채널을 찾을 수 없어요.' }, { status: 404 });
    }
    return NextResponse.json({ channel });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '채널 수정에 실패했어요.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    await deleteChannel(id);
    return NextResponse.json({ ok: true });
  } catch (err) {
    const msg = err instanceof Error ? err.message : '채널 삭제에 실패했어요.';
    const status =
      msg.includes('기본 채널') || msg.includes('마지막 채널') || msg.includes('찾을 수 없어요')
        ? 400
        : 500;
    return NextResponse.json({ error: msg }, { status });
  }
}
