import { NextRequest, NextResponse } from 'next/server';
import { listJobs } from '@/lib/store';
import { createDownloadPresignedUrl, isR2Configured } from '@/lib/r2';

export async function GET(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const jobs = await listJobs();
    const job = jobs.find((j) => j.id === id);
    if (!job || !job.r2_object_key) {
      return NextResponse.json({ error: '저장된 영상이 없어요.' }, { status: 404 });
    }
    if (!isR2Configured()) {
      return NextResponse.json(
        { error: 'R2 스토리지가 설정되지 않아 다운로드 링크를 만들 수 없어요.' },
        { status: 400 }
      );
    }
    const url = await createDownloadPresignedUrl(job.r2_object_key, job.video_filename);
    return NextResponse.json({ url });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '다운로드 링크 생성에 실패했어요.' },
      { status: 500 }
    );
  }
}
