import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createJob, getChannel, getJob, listJobs, upsertPublishTarget } from '@/lib/store';
import { CaptionsMap, LangKey, PublishJob } from '@/lib/types';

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

    // Optional: pin the draft to a channel (and its language)
    const rawChannelId = body.channel_id ?? body.channelId;
    const channel =
      typeof rawChannelId === 'string' && rawChannelId.trim()
        ? await getChannel(rawChannelId.trim())
        : null;
    if (rawChannelId && !channel) {
      return NextResponse.json({ error: '지정한 채널을 찾을 수 없어요.' }, { status: 400 });
    }
    const rawLang = body.lang;
    const lang: LangKey =
      rawLang === 'ko' || rawLang === 'en' || rawLang === 'zh'
        ? rawLang
        : channel?.default_lang || 'ko';

    const captions = (body.captions || {
      ko: { title: '', body: '' },
      zh: { title: '', body: '' },
      en: { title: '', body: '' },
    }) as CaptionsMap;
    // Shorthand: { title, body } goes into the project's language slot
    if (!body.captions && (typeof body.title === 'string' || typeof body.body === 'string')) {
      captions[lang] = {
        title: typeof body.title === 'string' ? body.title : '',
        body: typeof body.body === 'string' ? body.body : '',
      };
    }

    const rawScope = body.platform_scope ?? body.platformScope;
    const platformScope = (['youtube', 'tiktok', 'instagram', 'all'].includes(String(rawScope))
      ? String(rawScope)
      : 'all') as 'youtube' | 'tiktok' | 'instagram' | 'all';

    const now = new Date().toISOString();
    const job: PublishJob = {
      id: crypto.randomUUID(),
      project_name: projectName,
      platform_scope: platformScope,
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
      ig_lang: lang,
      ig_schedule_at: null,
      ig_status: 'skipped',
      created_at: now,
      updated_at: now,
    };

    const created = await createJob(job);

    if (channel) {
      await upsertPublishTarget({
        id: crypto.randomUUID(),
        job_id: created.id,
        channel_id: channel.id,
        lang,
        yt_enabled: false,
        yt_status: 'skipped',
        tt_enabled: false,
        tt_status: 'skipped',
        ig_enabled: false,
        ig_lang: lang,
        ig_schedule_at: null,
        ig_status: 'skipped',
        created_at: now,
        updated_at: now,
      });
    }

    const full = await getJob(created.id);
    return NextResponse.json({ job: full || created }, { status: 201 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '프로젝트 생성에 실패했어요.' },
      { status: 500 }
    );
  }
}
