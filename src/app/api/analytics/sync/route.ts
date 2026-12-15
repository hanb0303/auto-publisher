import { NextRequest, NextResponse } from 'next/server';
import { fetchYouTubeVideoStats } from '@/lib/platforms';
import { listJobs, updateJob } from '@/lib/store';
import { YouTubeVideoStats } from '@/lib/types';

export const maxDuration = 60;

const SYNC_COOLDOWN_MS = 180_000; // 3 minutes

export async function POST(req: NextRequest) {
  try {
    const force = req.nextUrl.searchParams.get('force') === '1';
    const jobs = await listJobs(100);

    // Cooldown check to protect YouTube Data API daily quota
    if (!force) {
      let newestMs = 0;
      for (const j of jobs) {
        if (!j.yt_stats) continue;
        for (const st of Object.values(j.yt_stats)) {
          const ms = st.updatedAt ? new Date(st.updatedAt).getTime() : 0;
          if (ms > newestMs) newestMs = ms;
        }
      }
      if (newestMs > 0 && Date.now() - newestMs < SYNC_COOLDOWN_MS) {
        const waitSec = Math.ceil((SYNC_COOLDOWN_MS - (Date.now() - newestMs)) / 1000);
        return NextResponse.json({
          syncedVideos: 0,
          updatedJobs: 0,
          skippedByCooldown: true,
          waitSec,
          errors: [],
        });
      }
    }

    const byChannel = new Map<string, string[]>();
    const knownHindiCaptionIds = new Set<string>();
    const existingStatsByVideoId: Record<string, YouTubeVideoStats> = {};

    for (const job of jobs) {
      for (const t of job.targets || []) {
        if (t.yt_status === 'completed' && t.yt_video_id) {
          const list = byChannel.get(t.channel_id) || [];
          list.push(t.yt_video_id);
          byChannel.set(t.channel_id, list);
          const prev = job.yt_stats?.[t.yt_video_id];
          if (prev) {
            existingStatsByVideoId[t.yt_video_id] = prev;
            if (prev.hasHindiCaption === true) {
              knownHindiCaptionIds.add(t.yt_video_id);
            }
          }
        }
      }
    }

    const statsByVideoId: Record<string, YouTubeVideoStats> = {};
    const errors: string[] = [];

    await Promise.all(
      Array.from(byChannel.entries()).map(async ([channelId, videoIds]) => {
        try {
          const res = await fetchYouTubeVideoStats(channelId, videoIds, knownHindiCaptionIds);
          for (const [vid, st] of Object.entries(res)) {
            const prev = existingStatsByVideoId[vid];
            statsByVideoId[vid] = {
              ...st,
              hasHindiCaption:
                st.hasHindiCaption !== undefined ? st.hasHindiCaption : prev?.hasHindiCaption,
            };
          }
        } catch (err) {
          console.error('YouTube stats sync failed for channel', channelId, err);
          errors.push('유튜브 통계 조회 중 오류가 발생했어요.');
        }
      })
    );

    const jobsToUpdate: Array<{ id: string; nextStats: Record<string, YouTubeVideoStats>; captions: typeof jobs[number]['captions'] }> = [];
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
        jobsToUpdate.push({ id: job.id, nextStats, captions: job.captions });
      }
    }

    // Batch update concurrently without re-reading captions in store.ts
    for (let i = 0; i < jobsToUpdate.length; i += 10) {
      await Promise.allSettled(
        jobsToUpdate.slice(i, i + 10).map((item) =>
          updateJob(item.id, { yt_stats: item.nextStats, captions: item.captions })
        )
      );
    }

    return NextResponse.json({
      syncedVideos: Object.keys(statsByVideoId).length,
      updatedJobs: jobsToUpdate.length,
      errors,
    });
  } catch (err) {
    console.error('Analytics sync error:', err);
    return NextResponse.json(
      { error: '통계 동기화에 실패했어요.' },
      { status: 500 }
    );
  }
}
