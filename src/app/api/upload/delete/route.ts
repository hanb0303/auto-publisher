import { NextRequest, NextResponse } from 'next/server';
import { deleteR2Object } from '@/lib/r2';
import { countJobsByR2Key } from '@/lib/store';

export async function POST(req: NextRequest) {
  try {
    const { objectKey } = await req.json();
    if (typeof objectKey === 'string' && objectKey.startsWith('uploads/')) {
      const refs = await countJobsByR2Key(objectKey);
      if (refs > 0) {
        return NextResponse.json(
          { error: '프로젝트에서 사용 중인 파일은 프로젝트 삭제로 지워주세요.' },
          { status: 409 }
        );
      }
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
