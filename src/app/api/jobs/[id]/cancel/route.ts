import { NextRequest, NextResponse } from 'next/server';
import { cancelScheduledInstagramJob } from '@/lib/store';

export async function POST(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const result = await cancelScheduledInstagramJob(id);
    if (!result.ok) {
      return NextResponse.json({ error: result.reason }, { status: 409 });
    }
    return NextResponse.json({ job: result.job });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '예약 취소에 실패했어요.' },
      { status: 500 }
    );
  }
}
