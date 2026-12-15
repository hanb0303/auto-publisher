import { google } from 'googleapis';
import { Readable } from 'stream';
import { CaptionsMap, LangKey, YouTubeVideoStats } from './types';
import { getSocialAccount, saveSocialAccount } from './store';
import { createDownloadPresignedUrl, getPublicMediaUrl, isR2Configured } from './r2';
import { generateHindiYouTubeAssets, HindiYouTubeAssets } from './hindi';

const YT_LANG_MAP: Record<LangKey, string> = {
  ko: 'ko',
  zh: 'zh-Hans',
  en: 'en',
};

const inFlightRefresh = new Map<string, Promise<unknown>>();

async function withRefreshLock<T>(key: string, fn: () => Promise<T>): Promise<T> {
  const existing = inFlightRefresh.get(key) as Promise<T> | undefined;
  if (existing) return existing;
  const p = fn().finally(() => {
    inFlightRefresh.delete(key);
  });
  inFlightRefresh.set(key, p);
  return p;
}

async function getYouTubeClient(channelId?: string) {
  const acc = await getSocialAccount('youtube', channelId);
  if (!acc) {
    throw new Error('유튜브 계정이 연결되어 있지 않아요.');
  }
  const oauth2Client = new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
  const expiryMs = acc.expiresAt ? new Date(acc.expiresAt).getTime() : 0;
  oauth2Client.setCredentials({
    access_token: acc.accessToken,
    refresh_token: acc.refreshToken ?? undefined,
    ...(expiryMs ? { expiry_date: expiryMs } : {}),
  });

  if (acc.refreshToken && (!expiryMs || expiryMs < Date.now() + 120_000)) {
    const credentials = await withRefreshLock(`yt:${channelId || 'default'}`, async () => {
      const { credentials: creds } = await oauth2Client.refreshAccessToken();
      if (creds.access_token) {
        await saveSocialAccount({
          channelId,
          platform: 'youtube',
          accessToken: creds.access_token,
          refreshToken: creds.refresh_token ?? acc.refreshToken,
          expiresAt: creds.expiry_date
            ? new Date(creds.expiry_date).toISOString()
            : null,
        });
      }
      return creds;
    });
    if (credentials.access_token) {
      oauth2Client.setCredentials(credentials);
    }
  }
  return google.youtube({ version: 'v3', auth: oauth2Client });
}

export async function fetchYouTubeVideoStats(
  channelId: string,
  videoIds: string[],
  knownHindiCaptionIds?: Set<string>
): Promise<Record<string, YouTubeVideoStats>> {
  const uniqueIds = Array.from(new Set(videoIds.filter(Boolean)));
  if (uniqueIds.length === 0) return {};

  const youtube = await getYouTubeClient(channelId);
  const now = new Date().toISOString();
  const out: Record<string, YouTubeVideoStats> = {};

  for (let i = 0; i < uniqueIds.length; i += 50) {
    const batch = uniqueIds.slice(i, i + 50);
    const res = await youtube.videos.list({
      part: ['statistics', 'localizations'],
      id: batch,
    });
    for (const item of res.data.items || []) {
      if (!item.id) continue;
      out[item.id] = {
        views: Number(item.statistics?.viewCount || 0),
        likes: Number(item.statistics?.likeCount || 0),
        comments: Number(item.statistics?.commentCount || 0),
        hasHindiLoc: Boolean(item.localizations && 'hi' in item.localizations),
        updatedAt: now,
      };
    }
  }

  // Only check captions.list for videos not already confirmed (saves 50 quota units/video)
  const toCheckCaptions = uniqueIds
    .filter((vid) => out[vid] && !knownHindiCaptionIds?.has(vid))
    .slice(0, 10);

  await Promise.allSettled(
    toCheckCaptions.map(async (vid) => {
      try {
        const capRes = await youtube.captions.list({
          part: ['snippet'],
          videoId: vid,
        });
        const hasHi = (capRes.data.items || []).some(
          (c) => c.snippet?.language === 'hi'
        );
        out[vid].hasHindiCaption = hasHi;
      } catch {
        // Leave hasHindiCaption undefined if permission missing
      }
    })
  );

  return out;
}

export async function uploadToYouTubePrivate(params: {
  r2ObjectKey: string;
  captions: CaptionsMap;
  channelId?: string;
  lang?: LangKey;
}): Promise<{ videoId: string }> {
  if (!isR2Configured()) {
    throw new Error('R2 스토리지 환경변수가 설정되지 않았어요.');
  }

  const youtube = await getYouTubeClient(params.channelId);

  const downloadUrl = await createDownloadPresignedUrl(params.r2ObjectKey);
  const mediaRes = await fetch(downloadUrl);
  if (!mediaRes.ok || !mediaRes.body) {
    throw new Error('R2에서 영상을 가져오지 못했어요.');
  }
  const contentLength = Number(mediaRes.headers.get('content-length') || '0');
  let videoBuffer: Buffer | null = null;
  let nodeStream: Readable;
  if (contentLength > 0 && contentLength <= 15 * 1024 * 1024) {
    videoBuffer = Buffer.from(await mediaRes.arrayBuffer());
    nodeStream = Readable.from(videoBuffer);
  } else {
    nodeStream = Readable.fromWeb(mediaRes.body as unknown as import('stream/web').ReadableStream);
  }

  const primaryLang: LangKey = params.lang || 'ko';
  const primaryCap = params.captions[primaryLang];
  const primaryTitle = (primaryCap?.title || 'Untitled').slice(0, 100);
  const primaryDesc = primaryCap?.body || '';

  const localizations: Record<string, { title: string; description: string }> = {};
  for (const l of ['ko', 'zh', 'en'] as LangKey[]) {
    if (l === primaryLang) continue;
    const cap = params.captions[l];
    if (cap?.title || cap?.body) {
      localizations[YT_LANG_MAP[l]] = {
        title: (cap.title || primaryTitle).slice(0, 100),
        description: cap.body || '',
      };
    }
  }

  let hindiAssets: HindiYouTubeAssets | null = null;
  try {
    hindiAssets = await generateHindiYouTubeAssets({
      title: primaryTitle,
      body: primaryDesc,
      videoBuffer,
    });
    if (hindiAssets) {
      localizations['hi'] = {
        title: hindiAssets.title,
        description: hindiAssets.description,
      };
    }
  } catch (err) {
    console.warn('Hindi localization/SRT generation skipped:', err);
  }

  const res = await youtube.videos.insert({
    part: ['snippet', 'status', 'localizations'],
    requestBody: {
      snippet: {
        title: primaryTitle.includes('#Shorts') ? primaryTitle : `${primaryTitle} #Shorts`.slice(0, 100),
        description: primaryDesc,
        defaultLanguage: YT_LANG_MAP[primaryLang],
        categoryId: '22',
      },
      status: {
        privacyStatus: 'private',
        selfDeclaredMadeForKids: false,
      },
      localizations,
    },
    media: {
      mimeType: 'video/mp4',
      body: nodeStream,
    },
  });

  if (!res.data.id) {
    throw new Error('유튜브 업로드 응답에 videoId가 없어요.');
  }

  if (hindiAssets?.srt) {
    try {
      await youtube.captions.insert({
        part: ['snippet'],
        requestBody: {
          snippet: {
            videoId: res.data.id,
            language: 'hi',
            name: 'Hindi',
            isDraft: false,
          },
        },
        media: {
          mimeType: 'application/x-subrip',
          body: Readable.from(Buffer.from(hindiAssets.srt, 'utf-8')),
        },
      });
    } catch (err) {
      console.warn('YouTube Hindi caption upload skipped (re-auth with youtube.force-ssl may be needed):', err);
    }
  }

  return { videoId: res.data.id };
}

async function safeJson(res: Response): Promise<Record<string, unknown>> {
  const text = await res.text().catch(() => '');
  try {
    return text ? (JSON.parse(text) as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

async function ensureFreshTikTokToken(channelId?: string): Promise<string> {
  const acc = await getSocialAccount('tiktok', channelId);
  if (!acc) throw new Error('틱톡 계정이 연결되어 있지 않아요.');

  const expiresAt = acc.expiresAt ? new Date(acc.expiresAt).getTime() : 0;
  if (expiresAt > Date.now() + 60_000) {
    return acc.accessToken;
  }
  if (!acc.refreshToken) {
    throw new Error('틱톡 토큰이 만료되었어요. 다시 연결해 주세요.');
  }
  const clientKey = process.env.TIKTOK_CLIENT_KEY;
  const clientSecret = process.env.TIKTOK_CLIENT_SECRET;
  if (!clientKey || !clientSecret) {
    throw new Error('TikTok OAuth 환경변수가 설정되지 않았어요.');
  }

  return withRefreshLock(`tt:${channelId || 'default'}`, async () => {
    const res = await fetch('https://open.tiktokapis.com/v2/oauth/token/', {
      method: 'POST',
      headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        client_key: clientKey,
        client_secret: clientSecret,
        grant_type: 'refresh_token',
        refresh_token: acc.refreshToken!,
      }),
    });
    const json = await safeJson(res);
    if (!res.ok || typeof json.access_token !== 'string') {
      throw new Error('틱톡 토큰 갱신에 실패했어요. 다시 연결해 주세요.');
    }
    await saveSocialAccount({
      channelId,
      platform: 'tiktok',
      accessToken: json.access_token,
      refreshToken: (typeof json.refresh_token === 'string' ? json.refresh_token : acc.refreshToken),
      expiresAt: new Date(Date.now() + (Number(json.expires_in) || 86400) * 1000).toISOString(),
    });
    return json.access_token;
  });
}

export async function uploadToTikTokPrivate(params: {
  r2ObjectKey: string;
  captions: CaptionsMap;
  channelId?: string;
  lang?: LangKey;
}): Promise<{ publishId: string }> {
  const accessToken = await ensureFreshTikTokToken(params.channelId);
  if (!isR2Configured()) {
    throw new Error('R2 스토리지 환경변수가 설정되지 않았어요.');
  }

  const downloadUrl = await createDownloadPresignedUrl(params.r2ObjectKey);

  // Probe total video size via Range 0-0 without loading full file into memory
  const probeRes = await fetch(downloadUrl, {
    headers: { Range: 'bytes=0-0' },
    signal: AbortSignal.timeout(20_000),
  });
  if (!probeRes.ok && probeRes.status !== 206) {
    throw new Error('R2에서 영상 정보를 가져오지 못했어요.');
  }
  const contentRange = probeRes.headers.get('content-range') || '';
  const totalMatch = contentRange.match(/\/(\d+)$/);
  const videoSize = totalMatch
    ? Number(totalMatch[1])
    : Number(probeRes.headers.get('content-length') || '0');
  await probeRes.body?.cancel().catch(() => {});

  if (!videoSize || Number.isNaN(videoSize)) {
    throw new Error('영상 파일 크기를 확인할 수 없어요.');
  }

  // Stream in <= 10 MB chunks so serverless memory never spikes
  const STREAM_CHUNK_SIZE = 10 * 1024 * 1024;
  const totalChunkCount =
    videoSize <= STREAM_CHUNK_SIZE ? 1 : Math.floor(videoSize / STREAM_CHUNK_SIZE);
  const chunkSize = totalChunkCount === 1 ? videoSize : STREAM_CHUNK_SIZE;

  const lang: LangKey = params.lang || 'ko';
  const cap = params.captions[lang];
  const fullCaption = [cap?.title, cap?.body]
    .filter(Boolean)
    .join('\n\n')
    .slice(0, 2200);

  let res = await fetch('https://open.tiktokapis.com/v2/post/publish/video/init/', {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${accessToken}`,
      'Content-Type': 'application/json; charset=UTF-8',
    },
    body: JSON.stringify({
      post_info: {
        title: fullCaption,
        privacy_level: 'SELF_ONLY',
        disable_duet: false,
        disable_comment: false,
        disable_stitch: false,
      },
      source_info: {
        source: 'FILE_UPLOAD',
        video_size: videoSize,
        chunk_size: chunkSize,
        total_chunk_count: totalChunkCount,
      },
    }),
  });

  let json = await safeJson(res);
  const errObj = (json.error as Record<string, unknown> | undefined) || {};
  const errCode = String(errObj.code || '');
  const errMsg = String(errObj.message || '');
  const isUnauditedRestriction =
    errCode === 'unaudited_client_can_only_post_to_private_accounts' ||
    errMsg.includes('content-sharing-guidelines');

  if (isUnauditedRestriction) {
    res = await fetch('https://open.tiktokapis.com/v2/post/publish/inbox/video/init/', {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${accessToken}`,
        'Content-Type': 'application/json; charset=UTF-8',
      },
      body: JSON.stringify({
        source_info: {
          source: 'FILE_UPLOAD',
          video_size: videoSize,
          chunk_size: chunkSize,
          total_chunk_count: totalChunkCount,
        },
      }),
    });
    json = await safeJson(res);
  }

  const finalErr = (json.error as Record<string, unknown> | undefined) || {};
  if (!res.ok || (finalErr.code && finalErr.code !== 'ok')) {
    throw new Error(
      typeof finalErr.message === 'string' ? finalErr.message : '틱톡 업로드 요청에 실패했어요.'
    );
  }

  const dataObj = (json.data as Record<string, unknown> | undefined) || {};
  const uploadUrl = typeof dataObj.upload_url === 'string' ? dataObj.upload_url : undefined;
  const publishId = typeof dataObj.publish_id === 'string' ? dataObj.publish_id : 'pending';
  if (!uploadUrl) {
    throw new Error('틱톡 업로드 URL(upload_url)을 받지 못했어요.');
  }

  for (let i = 0; i < totalChunkCount; i++) {
    const start = i * chunkSize;
    const end = i === totalChunkCount - 1 ? videoSize : (i + 1) * chunkSize;
    const rangeRes = await fetch(downloadUrl, {
      headers: { Range: `bytes=${start}-${end - 1}` },
      signal: AbortSignal.timeout(30_000),
    });
    if (!rangeRes.ok && rangeRes.status !== 206) {
      throw new Error(`R2 청크 읽기 실패 (HTTP ${rangeRes.status})`);
    }
    const chunkBuf = Buffer.from(await rangeRes.arrayBuffer());
    const putRes = await fetch(uploadUrl, {
      method: 'PUT',
      headers: {
        'Content-Type': 'video/mp4',
        'Content-Length': String(chunkBuf.length),
        'Content-Range': `bytes ${start}-${start + chunkBuf.length - 1}/${videoSize}`,
      },
      body: chunkBuf,
    });
    if (!putRes.ok && putRes.status !== 201 && putRes.status !== 206) {
      const errText = await putRes.text().catch(() => '');
      throw new Error(`틱톡 영상 전송 실패 (HTTP ${putRes.status}): ${errText.slice(0, 120)}`);
    }
  }

  return { publishId };
}

export async function publishToInstagramReels(params: {
  r2ObjectKey: string;
  caption: string;
  channelId?: string;
}): Promise<{ mediaId: string }> {
  const acc = await getSocialAccount('instagram', params.channelId);
  if (!acc || !acc.platformUserId) {
    throw new Error('인스타그램 비즈니스 계정이 연결되어 있지 않아요.');
  }
  const videoUrl = getPublicMediaUrl(params.r2ObjectKey);
  if (!videoUrl) {
    throw new Error('인스타 업로드를 위해 R2_PUBLIC_BASE_URL 설정이 필요해요.');
  }

  const createRes = await fetch(
    `https://graph.facebook.com/v21.0/${acc.platformUserId}/media`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        media_type: 'REELS',
        video_url: videoUrl,
        caption: params.caption.slice(0, 2200),
        access_token: acc.accessToken,
      }),
    }
  );
  const createJson = await createRes.json();
  if (!createRes.ok || !createJson.id) {
    throw new Error(createJson.error?.message || '인스타 미디어 컨테이너 생성에 실패했어요.');
  }

  const creationId = createJson.id as string;
  let statusCode = 'IN_PROGRESS';
  for (let i = 0; i < 15; i++) {
    await new Promise((r) => setTimeout(r, 3000));
    const statusRes = await fetch(
      `https://graph.facebook.com/v21.0/${creationId}?fields=status_code&access_token=${encodeURIComponent(acc.accessToken)}`
    );
    const statusJson = await statusRes.json();
    statusCode = statusJson.status_code || 'ERROR';
    if (statusCode === 'FINISHED') break;
    if (statusCode === 'ERROR' || statusCode === 'EXPIRED') {
      throw new Error(`인스타 영상 처리 실패 (${statusCode})`);
    }
  }

  if (statusCode !== 'FINISHED') {
    throw new Error('인스타 영상 처리 시간이 초과되었어요.');
  }

  const pubRes = await fetch(
    `https://graph.facebook.com/v21.0/${acc.platformUserId}/media_publish`,
    {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        creation_id: creationId,
        access_token: acc.accessToken,
      }),
    }
  );
  const pubJson = await pubRes.json();
  if (!pubRes.ok || !pubJson.id) {
    throw new Error(pubJson.error?.message || '인스타 게시에 실패했어요.');
  }
  return { mediaId: pubJson.id };
}
