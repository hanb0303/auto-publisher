import { NextRequest, NextResponse } from 'next/server';
import { deleteR2Object } from '@/lib/r2';

export async function POST(req: NextRequest) {
  try {
    const { objectKey } = await req.json();
    if (typeof objectKey === 'string' && objectKey.startsWith('uploads/')) {
      await deleteR2Object(objectKey);
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '파일 삭제에 실패했어요.' },
      { status: 500 }
    );
  }
}
