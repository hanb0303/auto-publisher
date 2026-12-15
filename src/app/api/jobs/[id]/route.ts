import crypto from 'crypto';
import { NextRequest, NextResponse } from 'next/server';
import {
  countJobsByR2Key,
  deleteDraftTargets,
  deleteJob,
  getChannel,
  getJob,
  updateJob,
  upsertPublishTarget,
} from '@/lib/store';
import { deleteR2Object } from '@/lib/r2';
import { CaptionsMap, LangKey, PlatformScope, PublishJob } from '@/lib/types';

export async function PATCH(
  req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const body = await req.json();
    const patch: Partial<PublishJob> = {};

    if ('project_name' in body || 'projectName' in body) {
      const raw = body.project_name ?? body.projectName;
      patch.project_name = typeof raw === 'string' && raw.trim() ? raw.trim() : null;
    }
    if ('video_filename' in body || 'videoFilename' in body) {
      const raw = body.video_filename ?? body.videoFilename;
      if (typeof raw === 'string' && raw.trim()) {
        patch.video_filename = raw.trim();
      }
    }
    if ('r2_object_key' in body || 'r2ObjectKey' in body) {
      const raw = body.r2_object_key ?? body.r2ObjectKey;
      patch.r2_object_key = raw ? String(raw) : null;
    }
    if ('file_size' in body || 'fileSize' in body) {
      const raw = body.file_size ?? body.fileSize;
      patch.file_size = Number(raw || 0);
    }
    if ('captions' in body && body.captions) {
      patch.captions = body.captions as CaptionsMap;
    }

    const rawScope = body.platform_scope ?? body.platformScope;
    if (['youtube', 'tiktok', 'instagram', 'all'].includes(String(rawScope))) {
      patch.platform_scope = String(rawScope) as PlatformScope;
    }

    const rawLang = body.lang;
    const lang: LangKey | undefined =
      rawLang === 'ko' || rawLang === 'en' || rawLang === 'zh' ? rawLang : undefined;
    if (lang) {
      patch.ig_lang = lang;
    }

    const updated = await updateJob(id, patch);
    if (!updated) {
      return NextResponse.json({ error: '프로젝트를 찾을 수 없어요.' }, { status: 404 });
    }

    const existingFull = await getJob(id);
    const hasPublishedOrActiveTarget = (existingFull?.targets || []).some(
      (t) => t.yt_enabled || t.tt_enabled || t.ig_enabled
    );

    const rawChannelId = body.channel_id ?? body.channelId;
    if (!hasPublishedOrActiveTarget && (typeof rawChannelId === 'string' || lang)) {
      const targetChannel =
        typeof rawChannelId === 'string' && rawChannelId.trim()
          ? await getChannel(rawChannelId.trim())
          : null;
      await deleteDraftTargets(id);
      if (targetChannel) {
        const now = new Date().toISOString();
        const resolvedLang = lang || targetChannel.default_lang || 'ko';
        await upsertPublishTarget({
          id: crypto.randomUUID(),
          job_id: id,
          channel_id: targetChannel.id,
          lang: resolvedLang,
          yt_enabled: false,
          yt_status: 'skipped',
          tt_enabled: false,
          tt_status: 'skipped',
          ig_enabled: false,
          ig_lang: resolvedLang,
          ig_schedule_at: null,
          ig_status: 'skipped',
          created_at: now,
          updated_at: now,
        });
      }
    }

    const full = await getJob(id);
    return NextResponse.json({ job: full || updated });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '프로젝트 수정에 실패했어요.' },
      { status: 500 }
    );
  }
}

export async function DELETE(
  _req: NextRequest,
  context: { params: Promise<{ id: string }> }
) {
  try {
    const { id } = await context.params;
    const job = await getJob(id);
    await deleteJob(id);
    if (job?.r2_object_key) {
      const remaining = await countJobsByR2Key(job.r2_object_key);
      if (remaining === 0) {
        await deleteR2Object(job.r2_object_key).catch((err) => {
          console.warn('R2 delete cleanup failed:', err);
        });
      }
    }
    return NextResponse.json({ ok: true });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '프로젝트 삭제에 실패했어요.' },
      { status: 500 }
    );
  }
}
