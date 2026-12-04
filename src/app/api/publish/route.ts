import { NextRequest, NextResponse } from 'next/server';
import crypto from 'crypto';
import { createJob, updateJob, getAccountStatuses } from '@/lib/store';
import { uploadToYouTubePrivate, uploadToTikTokPrivate } from '@/lib/platforms';
import { isR2Configured } from '@/lib/r2';
import { CaptionsMap, LangKey, PublishJob } from '@/lib/types';

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const videoFilename = String(body.videoFilename || 'untitled.mp4');
    const r2ObjectKey = body.r2ObjectKey ? String(body.r2ObjectKey) : null;
    const fileSize = Number(body.fileSize || 0);
    const captions = body.captions as CaptionsMap;
    const ytEnabled = Boolean(body.ytEnabled);
    const ttEnabled = Boolean(body.ttEnabled);
    const igEnabled = Boolean(body.igEnabled);
    const igLang = (['ko', 'zh', 'en'].includes(body.igLang) ? body.igLang : 'ko') as LangKey;
    const igScheduleAt = body.igScheduleAt ? new Date(body.igScheduleAt).toISOString() : null;

    if (igEnabled && (!igScheduleAt || new Date(igScheduleAt).getTime() < Date.now() + 60_000)) {
      return NextResponse.json(
        { error: '인스타그램 예약 시간은 현재 시간보다 최소 1분 이후여야 해요.' },
        { status: 400 }
      );
    }

    const now = new Date().toISOString();
    const job: PublishJob = {
      id: crypto.randomUUID(),
      video_filename: videoFilename,
      r2_object_key: r2ObjectKey,
      file_size: fileSize,
      captions,
      yt_enabled: ytEnabled,
      yt_status: ytEnabled ? 'pending' : 'skipped',
      tt_enabled: ttEnabled,
      tt_status: ttEnabled ? 'pending' : 'skipped',
      ig_enabled: igEnabled,
      ig_lang: igLang,
      ig_schedule_at: igEnabled ? igScheduleAt : null,
      ig_status: igEnabled ? 'scheduled' : 'skipped',
      created_at: now,
      updated_at: now,
    };

    await createJob(job);

    const accounts = await getAccountStatuses();
    const r2Ready = isR2Configured() && Boolean(r2ObjectKey);

    // Run YouTube and TikTok uploads asynchronously without blocking response
    // (For production Vercel Hobby/Pro with huge files, offload to Trigger.dev/Inngest)
    if (ytEnabled) {
      if (accounts.youtube && r2Ready && r2ObjectKey) {
        updateJob(job.id, { yt_status: 'uploading' })
          .then(() => uploadToYouTubePrivate({ r2ObjectKey, captions }))
          .then(({ videoId }) =>
            updateJob(job.id, { yt_status: 'completed', yt_video_id: videoId })
          )
          .catch((err) =>
            updateJob(job.id, {
              yt_status: 'failed',
              yt_error: err instanceof Error ? err.message : '유튜브 업로드 실패',
            })
          );
      } else {
        await updateJob(job.id, {
          yt_status: 'failed',
          yt_error: !accounts.youtube
            ? '유튜브 계정이 연결되지 않았어요.'
            : 'R2 스토리지 설정이 필요해요.',
        });
      }
    }

    if (ttEnabled) {
      if (accounts.tiktok && r2Ready && r2ObjectKey) {
        updateJob(job.id, { tt_status: 'uploading' })
          .then(() => uploadToTikTokPrivate({ r2ObjectKey, captions }))
          .then(({ publishId }) =>
            updateJob(job.id, { tt_status: 'completed', tt_publish_id: publishId })
          )
          .catch((err) =>
            updateJob(job.id, {
              tt_status: 'failed',
              tt_error: err instanceof Error ? err.message : '틱톡 업로드 실패',
            })
          );
      } else {
        await updateJob(job.id, {
          tt_status: 'failed',
          tt_error: !accounts.tiktok
            ? '틱톡 계정이 연결되지 않았어요.'
            : 'R2 스토리지 설정이 필요해요.',
        });
      }
    }

    const latestJobs = await (await import('@/lib/store')).listJobs();
    const saved = latestJobs.find((j) => j.id === job.id) || job;

    return NextResponse.json({ job: saved }, { status: 202 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '발행 요청 처리에 실패했어요.' },
      { status: 500 }
    );
  }
}
