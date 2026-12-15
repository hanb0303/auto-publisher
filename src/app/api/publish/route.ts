import { NextRequest, NextResponse, after } from 'next/server';
import crypto from 'crypto';
import {
  computeOverallStatus,
  createJob,
  getAccountStatuses,
  getDefaultChannel,
  getJob,
  updateJob,
  updatePublishTarget,
  upsertPublishTarget,
} from '@/lib/store';
import { uploadToTikTokPrivate, uploadToYouTubePrivate } from '@/lib/platforms';
import { isR2Configured } from '@/lib/r2';
import { CaptionsMap, LangKey, PublishJob, PublishTarget } from '@/lib/types';

export const maxDuration = 60;

interface TargetInput {
  channelId: string;
  lang: LangKey;
  ytEnabled: boolean;
  ttEnabled: boolean;
  igEnabled: boolean;
  igLang: LangKey;
  igScheduleAt: string | null;
}

async function syncParentJobFromTargets(jobId: string) {
  const latest = await getJob(jobId);
  if (!latest) return;
  const targets = latest.targets || [];
  const first = targets[0];
  const overall = computeOverallStatus(latest, targets);
  await updateJob(latest.id, {
    overall_status: overall,
    ...(first
      ? {
          yt_enabled: first.yt_enabled,
          yt_status: first.yt_status,
          yt_video_id: first.yt_video_id ?? null,
          yt_error: first.yt_error ?? null,
          tt_enabled: first.tt_enabled,
          tt_status: first.tt_status,
          tt_publish_id: first.tt_publish_id ?? null,
          tt_error: first.tt_error ?? null,
          ig_enabled: first.ig_enabled,
          ig_lang: first.ig_lang,
          ig_schedule_at: first.ig_schedule_at,
          ig_status: first.ig_status,
          ig_media_id: first.ig_media_id ?? null,
          ig_error: first.ig_error ?? null,
        }
      : {}),
  });
}

export async function POST(req: NextRequest) {
  try {
    const body = await req.json();
    const jobId = typeof body.jobId === 'string' && body.jobId.trim() ? body.jobId.trim() : null;
    const existingJob = jobId ? await getJob(jobId) : null;

    const rawProjectName = body.projectName ?? body.project_name;
    const projectName =
      typeof rawProjectName === 'string' && rawProjectName.trim()
        ? rawProjectName.trim()
        : existingJob?.project_name ?? null;
    const videoFilename = String(
      body.videoFilename ?? body.video_filename ?? existingJob?.video_filename ?? 'untitled.mp4'
    );
    const rawR2 = body.r2ObjectKey ?? body.r2_object_key ?? existingJob?.r2_object_key;
    const r2ObjectKey = rawR2 ? String(rawR2) : null;
    const fileSize = Number(body.fileSize ?? body.file_size ?? existingJob?.file_size ?? 0);
    const captions = (body.captions || existingJob?.captions) as CaptionsMap;

    let rawTargets: Array<Record<string, unknown>>;
    if (Array.isArray(body.targets)) {
      rawTargets = body.targets;
    } else {
      const defChannel = await getDefaultChannel();
      rawTargets = [
        {
          channelId: defChannel.id,
          lang: body.lang,
          ytEnabled: Boolean(body.ytEnabled),
          ttEnabled: Boolean(body.ttEnabled),
          igEnabled: Boolean(body.igEnabled),
          igLang: body.igLang,
          igScheduleAt: body.igScheduleAt,
        },
      ];
    }

    if (rawTargets.length === 0) {
      return NextResponse.json({ error: '발행할 채널을 하나 이상 선택해주세요.' }, { status: 400 });
    }

    const targetsInput: TargetInput[] = rawTargets.map((t) => {
      const igEnabled = Boolean(t.igEnabled);
      const rawLang = String(t.lang ?? t.igLang ?? 'ko');
      const lang = (['ko', 'zh', 'en'].includes(rawLang) ? rawLang : 'ko') as LangKey;
      const igScheduleAt =
        igEnabled && t.igScheduleAt ? new Date(String(t.igScheduleAt)).toISOString() : null;
      return {
        channelId: String(t.channelId),
        lang,
        ytEnabled: Boolean(t.ytEnabled),
        ttEnabled: Boolean(t.ttEnabled),
        igEnabled,
        igLang: lang,
        igScheduleAt,
      };
    });

    for (const t of targetsInput) {
      const existingTarget = existingJob?.targets?.find((et) => et.channel_id === t.channelId);
      if (t.igEnabled && existingTarget?.ig_status !== 'published') {
        if (
          !t.igScheduleAt ||
          Number.isNaN(new Date(t.igScheduleAt).getTime()) ||
          new Date(t.igScheduleAt).getTime() < Date.now() + 60_000
        ) {
          return NextResponse.json(
            { error: '인스타그램 예약 시간은 현재 시간보다 최소 1분 이후여야 해요.' },
            { status: 400 }
          );
        }
      }
    }

    const rawScope = body.platform_scope ?? body.platformScope;
    const platformScope = (['youtube', 'tiktok', 'instagram', 'all'].includes(String(rawScope))
      ? String(rawScope)
      : existingJob?.platform_scope || 'all') as 'youtube' | 'tiktok' | 'instagram' | 'all';

    const now = new Date().toISOString();
    const firstIn = targetsInput[0];
    let savedJob: PublishJob;

    if (existingJob) {
      const updated = await updateJob(existingJob.id, {
        project_name: projectName,
        platform_scope: platformScope,
        video_filename: videoFilename,
        r2_object_key: r2ObjectKey,
        file_size: fileSize,
        captions,
        overall_status: 'active',
      });
      savedJob = updated || existingJob;
    } else {
      const newJob: PublishJob = {
        id: jobId || crypto.randomUUID(),
        project_name: projectName,
        platform_scope: platformScope,
        overall_status: 'active',
        video_filename: videoFilename,
        r2_object_key: r2ObjectKey,
        file_size: fileSize,
        captions,
        yt_enabled: firstIn.ytEnabled,
        yt_status: firstIn.ytEnabled ? 'pending' : 'skipped',
        tt_enabled: firstIn.ttEnabled,
        tt_status: firstIn.ttEnabled ? 'pending' : 'skipped',
        ig_enabled: firstIn.igEnabled,
        ig_lang: firstIn.lang,
        ig_schedule_at: firstIn.igScheduleAt,
        ig_status: firstIn.igEnabled ? 'scheduled' : 'skipped',
        created_at: now,
        updated_at: now,
      };
      savedJob = await createJob(newJob);
    }

    const r2Ready = isR2Configured() && Boolean(r2ObjectKey);
    const tasks: Array<() => Promise<void>> = [];

    for (const t of targetsInput) {
      const existing = existingJob?.targets?.find((et) => et.channel_id === t.channelId);
      const ytDone = existing?.yt_status === 'completed';
      const ttDone = existing?.tt_status === 'completed';
      const igDone = existing?.ig_status === 'published';

      const accounts = await getAccountStatuses(t.channelId);

      const canYt = t.ytEnabled && !ytDone && accounts.youtube && r2Ready && Boolean(r2ObjectKey);
      const canTt = t.ttEnabled && !ttDone && accounts.tiktok && r2Ready && Boolean(r2ObjectKey);

      const targetRow: PublishTarget = {
        id: existing?.id || crypto.randomUUID(),
        job_id: savedJob.id,
        channel_id: t.channelId,
        lang: t.lang,
        yt_enabled: ytDone ? true : t.ytEnabled,
        yt_status: ytDone
          ? 'completed'
          : !t.ytEnabled
          ? 'skipped'
          : canYt
          ? 'uploading'
          : 'failed',
        yt_video_id: ytDone ? existing?.yt_video_id ?? null : null,
        yt_error:
          !ytDone && t.ytEnabled && !canYt
            ? !accounts.youtube
              ? '유튜브 계정이 연결되지 않았어요.'
              : 'R2 스토리지 설정이 필요해요.'
            : null,
        tt_enabled: ttDone ? true : t.ttEnabled,
        tt_status: ttDone
          ? 'completed'
          : !t.ttEnabled
          ? 'skipped'
          : canTt
          ? 'uploading'
          : 'failed',
        tt_publish_id: ttDone ? existing?.tt_publish_id ?? null : null,
        tt_error:
          !ttDone && t.ttEnabled && !canTt
            ? !accounts.tiktok
              ? '틱톡 계정이 연결되지 않았어요.'
              : 'R2 스토리지 설정이 필요해요.'
            : null,
        ig_enabled: igDone ? true : t.igEnabled,
        ig_lang: igDone ? existing?.ig_lang || t.lang : t.lang,
        ig_schedule_at: igDone
          ? existing?.ig_schedule_at ?? t.igScheduleAt
          : t.igEnabled
          ? t.igScheduleAt
          : null,
        ig_status: igDone ? 'published' : t.igEnabled ? 'scheduled' : 'skipped',
        ig_media_id: igDone ? existing?.ig_media_id ?? null : null,
        ig_error: null,
        created_at: existing?.created_at || now,
        updated_at: now,
      };

      await upsertPublishTarget(targetRow);

      if (canYt && r2ObjectKey) {
        tasks.push(async () => {
          try {
            const { videoId } = await uploadToYouTubePrivate({
              channelId: t.channelId,
              r2ObjectKey,
              captions,
              lang: t.lang,
            });
            await updatePublishTarget(targetRow.id, {
              yt_status: 'completed',
              yt_video_id: videoId,
              yt_error: null,
            });
          } catch (err) {
            await updatePublishTarget(targetRow.id, {
              yt_status: 'failed',
              yt_error: err instanceof Error ? err.message : '유튜브 업로드 실패',
            });
          }
        });
      }

      if (canTt && r2ObjectKey) {
        tasks.push(async () => {
          try {
            const { publishId } = await uploadToTikTokPrivate({
              channelId: t.channelId,
              r2ObjectKey,
              captions,
              lang: t.lang,
            });
            await updatePublishTarget(targetRow.id, {
              tt_status: 'completed',
              tt_publish_id: publishId,
              tt_error: null,
            });
          } catch (err) {
            await updatePublishTarget(targetRow.id, {
              tt_status: 'failed',
              tt_error: err instanceof Error ? err.message : '틱톡 업로드 실패',
            });
          }
        });
      }
    }

    await syncParentJobFromTargets(savedJob.id);

    if (tasks.length > 0) {
      after(async () => {
        await Promise.allSettled(tasks.map((fn) => fn()));
        await syncParentJobFromTargets(savedJob.id);
      });
    }

    const finalJob = await getJob(savedJob.id);
    return NextResponse.json({ job: finalJob || savedJob }, { status: 202 });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '발행 요청 처리에 실패했어요.' },
      { status: 500 }
    );
  }
}
