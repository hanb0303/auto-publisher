import { NextResponse } from 'next/server';
import { fetchYouTubeVideoStats } from '@/lib/platforms';
import { listJobs, updateJob } from '@/lib/store';
import { YouTubeVideoStats } from '@/lib/types';

export const maxDuration = 60;

export async function POST() {
  try {
    const jobs = await listJobs(100);
    const byChannel = new Map<string, string[]>();

    for (const job of jobs) {
      for (const t of job.targets || []) {
        if (t.yt_status === 'completed' && t.yt_video_id) {
          const list = byChannel.get(t.channel_id) || [];
          list.push(t.yt_video_id);
          byChannel.set(t.channel_id, list);
        }
      }
    }

    const statsByVideoId: Record<string, YouTubeVideoStats> = {};
    const errors: string[] = [];

    await Promise.all(
      Array.from(byChannel.entries()).map(async ([channelId, videoIds]) => {
        try {
          const res = await fetchYouTubeVideoStats(channelId, videoIds);
          Object.assign(statsByVideoId, res);
        } catch (err) {
          errors.push(err instanceof Error ? err.message : '유튜브 통계 조회 실패');
        }
      })
    );

    let updatedJobs = 0;
    for (const job of jobs) {
      const nextStats: Record<string, YouTubeVideoStats> = { ...(job.yt_stats || {}) };
      let changed = false;
      for (const t of job.targets || []) {
        if (t.yt_video_id && statsByVideoId[t.yt_video_id]) {
          nextStats[t.yt_video_id] = statsByVideoId[t.yt_video_id];
          changed = true;
        }
      }
      if (changed) {
        await updateJob(job.id, { yt_stats: nextStats });
        updatedJobs++;
      }
    }

    return NextResponse.json({
      syncedVideos: Object.keys(statsByVideoId).length,
      updatedJobs,
      errors,
    });
  } catch (err) {
    return NextResponse.json(
      { error: err instanceof Error ? err.message : '통계 동기화에 실패했어요.' },
      { status: 500 }
    );
  }
}
