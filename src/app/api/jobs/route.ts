import { NextResponse } from 'next/server';
import { listJobs } from '@/lib/store';

export async function GET() {
  try {
    const jobs = await listJobs();
    return NextResponse.json({ jobs });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '대기함 목록을 불러오지 못했어요.' },
      { status: 500 }
    );
  }
}
