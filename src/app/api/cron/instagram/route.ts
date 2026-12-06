import { NextRequest, NextResponse } from 'next/server';
import {
  computeOverallStatus,
  getJob,
  listDueInstagramTargets,
  updateJob,
  updatePublishTarget,
} from '@/lib/store';
import { publishToInstagramReels } from '@/lib/platforms';

export const maxDuration = 60;

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get('authorization');
    if (auth !== 'Bearer ' + cronSecret) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const dueItems = await listDueInstagramTargets();
  const results = [];

  for (const { target, job } of dueItems) {
    await updatePublishTarget(target.id, { ig_status: 'processing' });
    try {
      if (!job.r2_object_key) {
        throw new Error('영상 파일 키가 없어요.');
      }
      const lang = target.lang || target.ig_lang || job.ig_lang || 'ko';
      const cap = job.captions[lang];
      const fullCaption = [cap?.title, cap?.body].filter(Boolean).join('\n\n');
      const { mediaId } = await publishToInstagramReels({
        channelId: target.channel_id,
        r2ObjectKey: job.r2_object_key,
        caption: fullCaption,
      });
      await updatePublishTarget(target.id, {
        ig_status: 'published',
        ig_media_id: mediaId,
        ig_error: null,
      });
      results.push({ targetId: target.id, jobId: job.id, status: 'published', mediaId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '인스타 게시 실패';
      await updatePublishTarget(target.id, {
        ig_status: 'failed',
        ig_error: msg,
      });
      results.push({ targetId: target.id, jobId: job.id, status: 'failed', error: msg });
    }

    const refreshed = await getJob(job.id);
    if (refreshed) {
      const overall = computeOverallStatus(refreshed, refreshed.targets || []);
      const first = refreshed.targets?.[0];
      await updateJob(job.id, {
        overall_status: overall,
        ...(first?.id === target.id
          ? {
              ig_status: first.ig_status,
              ig_media_id: first.ig_media_id ?? null,
              ig_error: first.ig_error ?? null,
            }
          : {}),
      });
    }
  }

  return NextResponse.json({ processed: results.length, results });
}
