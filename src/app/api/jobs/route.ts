import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createJob, listJobs } from '@/lib/store';
import { CaptionsMap, PublishJob } from '@/lib/types';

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

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const rawProjectName = body.project_name ?? body.projectName;
    const projectName = typeof rawProjectName === 'string' ? rawProjectName.trim() || null : null;
    const videoFilename = String(body.video_filename || body.videoFilename || '문구_전용_저장.mp4');
    const rawKey = body.r2_object_key ?? body.r2ObjectKey;
    const r2ObjectKey = rawKey ? String(rawKey) : null;
    const fileSize = Number(body.file_size ?? body.fileSize ?? 0);
    const captions = (body.captions || {
      ko: { title: '', body: '' },
      zh: { title: '', body: '' },
      en: { title: '', body: '' },
    }) as CaptionsMap;

    const now = new Date().toISOString();
    const job: PublishJob = {
      id: crypto.randomUUID(),
      project_name: projectName,
      overall_status: 'draft',
      video_filename: videoFilename,
      r2_object_key: r2ObjectKey,
      file_size: fileSize,
      captions,
      yt_enabled: false,
      yt_status: 'skipped',
      tt_enabled: false,
      tt_status: 'skipped',
      ig_enabled: false,
      ig_lang: 'ko',
      ig_schedule_at: null,
      ig_status: 'skipped',
      created_at: now,
      updated_at: now,
    };

    const created = await createJob(job);
    return NextResponse.json({ job: created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '프로젝트 생성에 실패했어요.' },
      { status: 500 }
    );
  }
}
