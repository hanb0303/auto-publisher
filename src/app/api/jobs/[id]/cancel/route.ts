import { NextRequest, NextResponse } from 'next/server';
import {
  cancelScheduledInstagramJob,
  cancelScheduledInstagramTarget,
  getJob,
} from '@/lib/store';

export async function POST(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json().catch(() => ({}));
    const targetId = typeof body?.targetId === 'string' && body.targetId ? body.targetId : null;

    if (targetId) {
      const result = await cancelScheduledInstagramTarget(targetId);
      if (!result.ok) {
        return NextResponse.json({ error: result.reason }, { status: 409 });
      }
      const job = await getJob(id);
      return NextResponse.json({ target: result.target, job });
    }

    const result = await cancelScheduledInstagramJob(id);
    if (!result.ok) {
      return NextResponse.json({ error: result.reason }, { status: 409 });
    }
    const job = await getJob(id);
    return NextResponse.json({ job: job || result.job });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '예약 취소에 실패했어요.' },
      { status: 500 }
    );
  }
}
