import { NextResponse } from 'next/server';
import { listJobs } from '@/lib/store';

export async function GET() {
  try {
    const jobs = await listJobs();
    return NextResponse.json({ jobs });
  } catch (err) {
    console.error('GET /api/jobs error:', err);
    const errObj = typeof err === 'object' && err !== null ? (err as Record<string, unknown>) : null;
    const message =
      err instanceof Error
        ? err.message
        : errObj && typeof errObj.message === 'string'
          ? errObj.message
          : '대기함 목록을 불러오지 못했어요.';
    return NextResponse.json(
      {
        error: message,
        code: errObj?.code ?? null,
        details: errObj?.details ?? null,
        hint: errObj?.hint ?? null,
      },
      { status: 500 }
    );
  }
}
