import { NextRequest, NextResponse } from 'next/server';
import { listDueInstagramJobs, updateJob } from '@/lib/store';
import { publishToInstagramReels } from '@/lib/platforms';
import { deleteR2Object } from '@/lib/r2';

export async function GET(req: NextRequest) {
  const cronSecret = process.env.CRON_SECRET;
  if (cronSecret) {
    const auth = req.headers.get('authorization');
    if (auth !== `Bearer ${cronSecret}`) {
      return NextResponse.json({ error: 'Unauthorized' }, { status: 401 });
    }
  }

  const dueJobs = await listDueInstagramJobs();
  const results = [];

  for (const job of dueJobs) {
    await updateJob(job.id, { ig_status: 'processing' });
    try {
      if (!job.r2_object_key) {
        throw new Error('영상 파일 키가 없어요.');
      }
      const lang = job.ig_lang || 'ko';
      const cap = job.captions[lang];
      const fullCaption = [cap.title, cap.body].filter(Boolean).join('\n\n');
      const { mediaId } = await publishToInstagramReels({
        r2ObjectKey: job.r2_object_key,
        caption: fullCaption,
      });
      await updateJob(job.id, { ig_status: 'published', ig_media_id: mediaId });
      if (!job.yt_enabled && !job.tt_enabled) {
        await deleteR2Object(job.r2_object_key).catch(() => {});
      }
      results.push({ id: job.id, status: 'published', mediaId });
    } catch (err) {
      const msg = err instanceof Error ? err.message : '인스타 게시 실패';
      await updateJob(job.id, { ig_status: 'failed', ig_error: msg });
      results.push({ id: job.id, status: 'failed', error: msg });
    }
  }

  return NextResponse.json({ processed: results.length, results });
}
