import { createClient, SupabaseClient } from '@supabase/supabase-js';
import crypto from 'crypto';
import fs from 'fs/promises';
import path from 'path';
import {
  Channel,
  LangKey,
  Platform,
  PlatformScope,
  ProjectOverallStatus,
  PublishJob,
  PublishTarget,
  SocialAccountStatus,
  YouTubeVideoStats,
} from './types';
import { encryptToken, decryptToken } from './crypto';

function extractPlatformScope(job: PublishJob): PlatformScope {
  const capMeta = (job.captions as unknown as Record<string, unknown>)?._platform;
  const raw = job.platform_scope || (typeof capMeta === 'string' ? capMeta : undefined);
  if (raw === 'youtube' || raw === 'tiktok' || raw === 'instagram' || raw === 'all') {
    return raw;
  }
  return 'all';
}

function extractYtStats(job: PublishJob): Record<string, YouTubeVideoStats> | undefined {
  if (job.yt_stats) return job.yt_stats;
  const raw = (job.captions as unknown as Record<string, unknown>)?._yt_stats;
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    return raw as Record<string, YouTubeVideoStats>;
  }
  return undefined;
}

function mapJob(row: PublishJob): PublishJob {
  return {
    ...row,
    platform_scope: extractPlatformScope(row),
    yt_stats: extractYtStats(row),
  };
}

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

let cachedSupabaseAdmin: SupabaseClient | null = null;

function getSupabaseAdmin(): SupabaseClient {
  if (!cachedSupabaseAdmin) {
    cachedSupabaseAdmin = createClient(
      process.env.NEXT_PUBLIC_SUPABASE_URL!,
      process.env.SUPABASE_SERVICE_ROLE_KEY!,
      { auth: { persistSession: false } }
    );
  }
  return cachedSupabaseAdmin;
}

interface LocalAccountRecord {
  channel_id: string;
  platform: Platform;
  platform_user_id?: string | null;
  account_name?: string | null;
  access_token_enc: string;
  refresh_token_enc?: string | null;
  token_expires_at?: string | null;
  status: 'active' | 'needs_reauth';
  updated_at: string;
}

interface LocalStore {
  channels: Channel[];
  accounts: Record<string, LocalAccountRecord>;
  jobs: PublishJob[];
  targets: PublishTarget[];
}

const LOCAL_STORE_PATH = path.join(process.cwd(), '.data', 'store.json');
const DEFAULT_LOCAL_CHANNEL_ID = '00000000-0000-0000-0000-000000000001';

function mapChannel(row: Channel): Channel {
  return {
    ...row,
    default_lang: row.default_lang || 'ko',
  };
}

function mapTarget(row: PublishTarget): PublishTarget {
  return {
    ...row,
    lang: row.lang || 'ko',
  };
}

async function readLocalStore(): Promise<LocalStore> {
  try {
    const raw = await fs.readFile(LOCAL_STORE_PATH, 'utf8');
    const parsed = JSON.parse(raw) as Partial<LocalStore>;
    const now = new Date().toISOString();
    const channels = (
      Array.isArray(parsed.channels) && parsed.channels.length > 0
        ? parsed.channels
        : [
            {
              id: DEFAULT_LOCAL_CHANNEL_ID,
              name: '기본 채널',
              color: '#3182F6',
              default_lang: 'ko' as LangKey,
              is_default: true,
              created_at: now,
              updated_at: now,
            },
          ]
    ).map(mapChannel);
    const defaultId = (channels.find((c) => c.is_default) || channels[0]).id;
    const rawAccounts = parsed.accounts || {};
    const accounts: Record<string, LocalAccountRecord> = {};
    for (const [key, val] of Object.entries(rawAccounts)) {
      if (!val) continue;
      if (key.includes(':')) {
        accounts[key] = val;
      } else {
        const plat = val.platform || (key as Platform);
        const chId = val.channel_id || defaultId;
        accounts[`${chId}:${plat}`] = { ...val, channel_id: chId, platform: plat };
      }
    }
    return {
      channels,
      accounts,
      jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
      targets: Array.isArray(parsed.targets) ? parsed.targets.map(mapTarget) : [],
    };
  } catch {
    const now = new Date().toISOString();
    return {
      channels: [
        {
          id: DEFAULT_LOCAL_CHANNEL_ID,
          name: '기본 채널',
          color: '#3182F6',
          default_lang: 'ko',
          is_default: true,
          created_at: now,
          updated_at: now,
        },
      ],
      accounts: {},
      jobs: [],
      targets: [],
    };
  }
}

async function writeLocalStore(data: LocalStore): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_STORE_PATH), { recursive: true });
  await fs.writeFile(LOCAL_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
}

export function computeOverallStatus(job: PublishJob, targets: PublishTarget[]): ProjectOverallStatus {
  const sources = targets.length > 0 ? targets : [job];
  const statuses: string[] = [];
  for (const s of sources) {
    if (s.yt_enabled) statuses.push(s.yt_status);
    if (s.tt_enabled) statuses.push(s.tt_status);
    if (s.ig_enabled) statuses.push(s.ig_status);
  }
  if (statuses.length === 0) return 'draft';
  if (statuses.some((st) => st === 'pending' || st === 'uploading' || st === 'scheduled' || st === 'processing')) {
    return 'active';
  }
  const okCount = statuses.filter((st) => st === 'completed' || st === 'published').length;
  const failCount = statuses.filter((st) => st === 'failed').length;
  if (failCount === 0 && okCount > 0) return 'completed';
  if (okCount > 0 && failCount > 0) return 'partial';
  if (failCount > 0 && okCount === 0) return 'failed';
  return 'draft';
}

// ==================== Channels CRUD ====================

export async function listChannels(): Promise<Channel[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('channels')
      .select('*')
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true });
    if (error) throw error;
    if (data && data.length > 0) return (data as Channel[]).map(mapChannel);
    const created = await getDefaultChannel();
    return [created];
  }
  const store = await readLocalStore();
  return [...store.channels].map(mapChannel).sort((a, b) => {
    if (a.is_default !== b.is_default) return a.is_default ? -1 : 1;
    return new Date(a.created_at).getTime() - new Date(b.created_at).getTime();
  });
}

export async function getChannel(id: string): Promise<Channel | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('channels')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    return data ? mapChannel(data as Channel) : null;
  }
  const store = await readLocalStore();
  const ch = store.channels.find((c) => c.id === id);
  return ch ? mapChannel(ch) : null;
}

export async function getDefaultChannel(): Promise<Channel> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('channels')
      .select('*')
      .order('is_default', { ascending: false })
      .order('created_at', { ascending: true })
      .limit(1)
      .maybeSingle();
    if (error) throw error;
    if (data) return mapChannel(data as Channel);
    const now = new Date().toISOString();
    const fallback: Channel = {
      id: crypto.randomUUID(),
      name: '기본 채널',
      color: '#3182F6',
      default_lang: 'ko',
      is_default: true,
      created_at: now,
      updated_at: now,
    };
    const { data: inserted, error: insertErr } = await supabase
      .from('channels')
      .insert(fallback)
      .select()
      .single();
    if (insertErr) throw insertErr;
    return mapChannel(inserted as Channel);
  }
  const store = await readLocalStore();
  const ch = store.channels.find((c) => c.is_default) || store.channels[0];
  return mapChannel(ch);
}

export async function createChannel(params: {
  name: string;
  color?: string;
  default_lang?: LangKey;
}): Promise<Channel> {
  const now = new Date().toISOString();
  const defaultLang: LangKey =
    params.default_lang && ['ko', 'zh', 'en'].includes(params.default_lang)
      ? params.default_lang
      : 'ko';
  const channel: Channel = {
    id: crypto.randomUUID(),
    name: params.name.trim() || '새 채널',
    color: params.color || '#3182F6',
    default_lang: defaultLang,
    is_default: false,
    created_at: now,
    updated_at: now,
  };
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('channels')
      .insert(channel)
      .select()
      .single();
    if (error) throw error;
    return mapChannel(data as Channel);
  }
  const store = await readLocalStore();
  store.channels.push(channel);
  await writeLocalStore(store);
  return mapChannel(channel);
}

export async function updateChannel(
  id: string,
  patch: { name?: string; color?: string; default_lang?: LangKey }
): Promise<Channel | null> {
  const updatedAt = new Date().toISOString();
  const updates: Record<string, unknown> = { updated_at: updatedAt };
  if (typeof patch.name === 'string') updates.name = patch.name.trim() || '채널';
  if (typeof patch.color === 'string') updates.color = patch.color;
  if (patch.default_lang && ['ko', 'zh', 'en'].includes(patch.default_lang)) {
    updates.default_lang = patch.default_lang;
  }

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('channels')
      .update(updates)
      .eq('id', id)
      .select()
      .maybeSingle();
    if (error) throw error;
    return data ? mapChannel(data as Channel) : null;
  }
  const store = await readLocalStore();
  const idx = store.channels.findIndex((c) => c.id === id);
  if (idx === -1) return null;
  store.channels[idx] = {
    ...store.channels[idx],
    ...(typeof patch.name === 'string' ? { name: patch.name.trim() || '채널' } : {}),
    ...(typeof patch.color === 'string' ? { color: patch.color } : {}),
    ...(patch.default_lang && ['ko', 'zh', 'en'].includes(patch.default_lang)
      ? { default_lang: patch.default_lang }
      : {}),
    updated_at: updatedAt,
  };
  await writeLocalStore(store);
  return mapChannel(store.channels[idx]);
}

export async function deleteChannel(id: string): Promise<void> {
  const channels = await listChannels();
  const target = channels.find((c) => c.id === id);
  if (!target) throw new Error('채널을 찾을 수 없어요.');
  if (target.is_default) throw new Error('기본 채널은 삭제할 수 없어요.');
  if (channels.length <= 1) throw new Error('마지막 채널은 삭제할 수 없어요.');

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('channels').delete().eq('id', id);
    if (error) throw error;
    return;
  }
  const store = await readLocalStore();
  store.channels = store.channels.filter((c) => c.id !== id);
  for (const key of Object.keys(store.accounts)) {
    if (store.accounts[key]?.channel_id === id) delete store.accounts[key];
  }
  store.targets = store.targets.filter((t) => t.channel_id !== id);
  await writeLocalStore(store);
}

// ==================== Social Accounts (Channel-scoped) ====================

export async function saveSocialAccount(params: {
  channelId?: string;
  platform: Platform;
  platformUserId?: string | null;
  accountName?: string | null;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: string | null;
}): Promise<void> {
  const resolvedChannelId = params.channelId || (await getDefaultChannel()).id;
  const now = new Date().toISOString();

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data: existing } = await supabase
      .from('social_accounts')
      .select('platform_user_id, account_name, refresh_token_enc')
      .eq('channel_id', resolvedChannelId)
      .eq('platform', params.platform)
      .maybeSingle();

    const sameUser =
      !params.platformUserId ||
      !existing?.platform_user_id ||
      existing.platform_user_id === params.platformUserId;

    const refreshTokenEnc = params.refreshToken
      ? encryptToken(params.refreshToken)
      : sameUser && existing?.refresh_token_enc
      ? existing.refresh_token_enc
      : null;

    const record = {
      channel_id: resolvedChannelId,
      platform: params.platform,
      platform_user_id:
        params.platformUserId !== undefined
          ? params.platformUserId
          : (existing?.platform_user_id ?? null),
      account_name:
        params.accountName !== undefined
          ? params.accountName
          : (existing?.account_name ?? null),
      access_token_enc: encryptToken(params.accessToken),
      refresh_token_enc: refreshTokenEnc,
      token_expires_at: params.expiresAt ?? null,
      status: 'active' as const,
      updated_at: now,
    };

    const { error } = await supabase
      .from('social_accounts')
      .upsert(record, { onConflict: 'channel_id,platform' });
    if (error) throw error;
    return;
  }

  const store = await readLocalStore();
  const key = `${resolvedChannelId}:${params.platform}`;
  const existing = store.accounts[key];
  const sameUser =
    !params.platformUserId ||
    !existing?.platform_user_id ||
    existing.platform_user_id === params.platformUserId;
  const refreshTokenEnc = params.refreshToken
    ? encryptToken(params.refreshToken)
    : sameUser && existing?.refresh_token_enc
    ? existing.refresh_token_enc
    : null;

  store.accounts[key] = {
    channel_id: resolvedChannelId,
    platform: params.platform,
    platform_user_id:
      params.platformUserId !== undefined
        ? params.platformUserId
        : (existing?.platform_user_id ?? null),
    account_name:
      params.accountName !== undefined
        ? params.accountName
        : (existing?.account_name ?? null),
    access_token_enc: encryptToken(params.accessToken),
    refresh_token_enc: refreshTokenEnc,
    token_expires_at: params.expiresAt ?? null,
    status: 'active',
    updated_at: now,
  };
  await writeLocalStore(store);
}

export async function getSocialAccount(
  platform: Platform,
  channelId?: string
): Promise<{
  platformUserId: string | null;
  accountName: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  status: 'active' | 'needs_reauth';
} | null> {
  const resolvedChannelId = channelId || (await getDefaultChannel()).id;

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('social_accounts')
      .select('*')
      .eq('channel_id', resolvedChannelId)
      .eq('platform', platform)
      .maybeSingle();
    if (error || !data) return null;
    return {
      platformUserId: data.platform_user_id,
      accountName: data.account_name ?? null,
      accessToken: decryptToken(data.access_token_enc),
      refreshToken: data.refresh_token_enc ? decryptToken(data.refresh_token_enc) : null,
      expiresAt: data.token_expires_at,
      status: data.status,
    };
  }
  const store = await readLocalStore();
  const acc = store.accounts[`${resolvedChannelId}:${platform}`];
  if (!acc) return null;
  return {
    platformUserId: acc.platform_user_id ?? null,
    accountName: acc.account_name ?? null,
    accessToken: decryptToken(acc.access_token_enc),
    refreshToken: acc.refresh_token_enc ? decryptToken(acc.refresh_token_enc) : null,
    expiresAt: acc.token_expires_at ?? null,
    status: acc.status,
  };
}

export async function disconnectSocialAccount(
  channelId: string,
  platform: Platform
): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from('social_accounts')
      .delete()
      .eq('channel_id', channelId)
      .eq('platform', platform);
    if (error) throw error;
    return;
  }
  const store = await readLocalStore();
  delete store.accounts[`${channelId}:${platform}`];
  await writeLocalStore(store);
}

export async function getAccountStatuses(channelId?: string): Promise<SocialAccountStatus> {
  const resolvedChannelId = channelId || (await getDefaultChannel()).id;
  const [yt, tt, ig] = await Promise.all([
    getSocialAccount('youtube', resolvedChannelId),
    getSocialAccount('tiktok', resolvedChannelId),
    getSocialAccount('instagram', resolvedChannelId),
  ]);
  return {
    youtube: Boolean(yt && yt.status === 'active'),
    tiktok: Boolean(tt && tt.status === 'active'),
    instagram: Boolean(ig && ig.status === 'active'),
  };
}

export async function listChannelsWithAccounts(): Promise<Channel[]> {
  const channels = await listChannels();
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('social_accounts')
      .select('channel_id, platform, account_name, status');
    if (error) throw error;
    const rows = (data || []) as Array<{
      channel_id: string;
      platform: Platform;
      account_name: string | null;
      status: string;
    }>;
    return channels.map((ch) => {
      const mine = rows.filter((r) => r.channel_id === ch.id);
      const accounts: SocialAccountStatus = { youtube: false, tiktok: false, instagram: false };
      const account_names: Partial<Record<Platform, string | null>> = {};
      for (const r of mine) {
        if (r.status === 'active') {
          accounts[r.platform] = true;
        }
        account_names[r.platform] = r.account_name ?? null;
      }
      return { ...ch, default_lang: ch.default_lang || 'ko', accounts, account_names };
    });
  }
  const store = await readLocalStore();
  const allAccounts = Object.values(store.accounts);
  return channels.map((ch) => {
    const mine = allAccounts.filter((r) => r.channel_id === ch.id);
    const accounts: SocialAccountStatus = { youtube: false, tiktok: false, instagram: false };
    const account_names: Partial<Record<Platform, string | null>> = {};
    for (const r of mine) {
      if (r.status === 'active') {
        accounts[r.platform] = true;
      }
      account_names[r.platform] = r.account_name ?? null;
    }
    return { ...ch, default_lang: ch.default_lang || 'ko', accounts, account_names };
  });
}

// ==================== Jobs & Publish Targets ====================

export async function listJobs(limit = 50): Promise<PublishJob[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(limit);
    if (error) throw error;
    const jobs = (data || []) as PublishJob[];
    if (jobs.length === 0) return [];
    const jobIds = jobs.map((j) => j.id);
    const { data: targetRows, error: targetErr } = await supabase
      .from('publish_targets')
      .select('*')
      .in('job_id', jobIds)
      .order('created_at', { ascending: true });
    if (targetErr) throw targetErr;
    const byJob = new Map<string, PublishTarget[]>();
    for (const t of (targetRows || []) as PublishTarget[]) {
      const arr = byJob.get(t.job_id) || [];
      arr.push(mapTarget(t));
      byJob.set(t.job_id, arr);
    }
    return jobs.map((j) => {
      const targets = byJob.get(j.id) || [];
      return mapJob({
        ...j,
        targets,
        overall_status: computeOverallStatus(j, targets),
      });
    });
  }
  const store = await readLocalStore();
  return [...store.jobs]
    .sort((a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime())
    .slice(0, limit)
    .map((j) => {
      const targets = store.targets.filter((t) => t.job_id === j.id).map(mapTarget);
      return mapJob({
        ...j,
        targets,
        overall_status: computeOverallStatus(j, targets),
      });
    });
}

export async function getJob(id: string): Promise<PublishJob | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .select('*')
      .eq('id', id)
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    const { data: targetRows, error: targetErr } = await supabase
      .from('publish_targets')
      .select('*')
      .eq('job_id', id)
      .order('created_at', { ascending: true });
    if (targetErr) throw targetErr;
    const job = data as PublishJob;
    const targets = ((targetRows || []) as PublishTarget[]).map(mapTarget);
    return mapJob({
      ...job,
      targets,
      overall_status: computeOverallStatus(job, targets),
    });
  }
  const store = await readLocalStore();
  const job = store.jobs.find((j) => j.id === id);
  if (!job) return null;
  const targets = store.targets.filter((t) => t.job_id === id).map(mapTarget);
  return mapJob({
    ...job,
    targets,
    overall_status: computeOverallStatus(job, targets),
  });
}

export async function createJob(job: PublishJob): Promise<PublishJob> {
  const { targets: _targets, platform_scope, yt_stats, ...rest } = job;
  const captionsWithMeta: Record<string, unknown> = { ...(rest.captions as unknown as Record<string, unknown>) };
  if (platform_scope && platform_scope !== 'all') {
    captionsWithMeta._platform = platform_scope;
  }
  if (yt_stats) {
    captionsWithMeta._yt_stats = yt_stats;
  }
  const dbJob = { ...rest, captions: captionsWithMeta as unknown as PublishJob['captions'] };
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .insert(dbJob)
      .select()
      .single();
    if (error) throw error;
    return mapJob({ ...(data as PublishJob), targets: [] });
  }
  const store = await readLocalStore();
  store.jobs.unshift(dbJob);
  await writeLocalStore(store);
  return mapJob({ ...dbJob, targets: [] });
}

export async function updateJob(
  id: string,
  patch: Partial<PublishJob>
): Promise<PublishJob | null> {
  const updatedAt = new Date().toISOString();
  const { targets: _targets, platform_scope, yt_stats, ...rest } = patch;
  const dbPatch: Record<string, unknown> = { ...rest };
  if (platform_scope !== undefined || yt_stats !== undefined) {
    let baseCaptions = rest.captions as unknown as Record<string, unknown> | undefined;
    if (!baseCaptions) {
      if (isSupabaseConfigured()) {
        const supabase = getSupabaseAdmin();
        const { data: capRow } = await supabase
          .from('publish_jobs')
          .select('captions')
          .eq('id', id)
          .maybeSingle();
        baseCaptions = (capRow?.captions as Record<string, unknown> | undefined) || {
          ko: { title: '', body: '' },
          zh: { title: '', body: '' },
          en: { title: '', body: '' },
        };
      } else {
        const store = await readLocalStore();
        const found = store.jobs.find((j) => j.id === id);
        baseCaptions = (found?.captions as unknown as Record<string, unknown> | undefined) || {
          ko: { title: '', body: '' },
          zh: { title: '', body: '' },
          en: { title: '', body: '' },
        };
      }
    }
    const nextCaptions: Record<string, unknown> = { ...baseCaptions };
    if (platform_scope !== undefined) nextCaptions._platform = platform_scope;
    if (yt_stats !== undefined) nextCaptions._yt_stats = yt_stats;
    dbPatch.captions = nextCaptions;
  }
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .update({ ...dbPatch, updated_at: updatedAt })
      .eq('id', id)
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) return null;
    return mapJob(data as PublishJob);
  }
  const store = await readLocalStore();
  const idx = store.jobs.findIndex((j) => j.id === id);
  if (idx === -1) return null;
  store.jobs[idx] = { ...store.jobs[idx], ...dbPatch, updated_at: updatedAt } as PublishJob;
  await writeLocalStore(store);
  return mapJob(store.jobs[idx]);
}

export async function deleteJob(id: string): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase.from('publish_jobs').delete().eq('id', id);
    if (error) throw error;
    return;
  }
  const store = await readLocalStore();
  store.jobs = store.jobs.filter((j) => j.id !== id);
  store.targets = store.targets.filter((t) => t.job_id !== id);
  await writeLocalStore(store);
}

export async function countJobsByR2Key(r2ObjectKey: string, excludeJobId?: string): Promise<number> {
  if (!r2ObjectKey) return 0;
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    let query = supabase
      .from('publish_jobs')
      .select('id', { count: 'exact', head: true })
      .eq('r2_object_key', r2ObjectKey);
    if (excludeJobId) {
      query = query.neq('id', excludeJobId);
    }
    const { count, error } = await query;
    if (error) throw error;
    return count || 0;
  }
  const store = await readLocalStore();
  return store.jobs.filter(
    (j) => j.r2_object_key === r2ObjectKey && (!excludeJobId || j.id !== excludeJobId)
  ).length;
}

export async function upsertPublishTarget(target: PublishTarget): Promise<PublishTarget> {
  const row = mapTarget(target);
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_targets')
      .upsert(row, { onConflict: 'job_id,channel_id' })
      .select()
      .single();
    if (error) throw error;
    return mapTarget(data as PublishTarget);
  }
  const store = await readLocalStore();
  const idx = store.targets.findIndex(
    (t) => t.id === row.id || (t.job_id === row.job_id && t.channel_id === row.channel_id)
  );
  if (idx === -1) {
    store.targets.push(row);
  } else {
    store.targets[idx] = row;
  }
  await writeLocalStore(store);
  return row;
}

export async function updatePublishTarget(
  targetId: string,
  patch: Partial<PublishTarget>
): Promise<PublishTarget | null> {
  const updatedAt = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_targets')
      .update({ ...patch, updated_at: updatedAt })
      .eq('id', targetId)
      .select()
      .maybeSingle();
    if (error) throw error;
    return data ? mapTarget(data as PublishTarget) : null;
  }
  const store = await readLocalStore();
  const idx = store.targets.findIndex((t) => t.id === targetId);
  if (idx === -1) return null;
  store.targets[idx] = mapTarget({ ...store.targets[idx], ...patch, updated_at: updatedAt });
  await writeLocalStore(store);
  return store.targets[idx];
}

export async function deleteDraftTargets(jobId: string): Promise<void> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from('publish_targets')
      .delete()
      .eq('job_id', jobId)
      .eq('yt_enabled', false)
      .eq('tt_enabled', false)
      .eq('ig_enabled', false);
    if (error) throw error;
    return;
  }
  const store = await readLocalStore();
  store.targets = store.targets.filter(
    (t) =>
      !(
        t.job_id === jobId &&
        !t.yt_enabled &&
        !t.tt_enabled &&
        !t.ig_enabled
      )
  );
  await writeLocalStore(store);
}

export async function cancelScheduledInstagramTarget(
  targetId: string
): Promise<{ ok: boolean; target?: PublishTarget; reason?: string }> {
  const now = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_targets')
      .update({ ig_status: 'cancelled', updated_at: now })
      .eq('id', targetId)
      .eq('ig_status', 'scheduled')
      .select()
      .maybeSingle();
    if (error) throw error;
    if (!data) {
      return { ok: false, reason: '이미 발행이 시작되었거나 취소할 수 없는 상태예요.' };
    }
    const target = mapTarget(data as PublishTarget);
    const { data: remaining } = await supabase
      .from('publish_targets')
      .select('id')
      .eq('job_id', target.job_id)
      .eq('ig_status', 'scheduled')
      .limit(1);
    const defCh = await getDefaultChannel();
    if (target.channel_id === defCh.id || !remaining || remaining.length === 0) {
      await supabase
        .from('publish_jobs')
        .update({ ig_status: 'cancelled', updated_at: now })
        .eq('id', target.job_id)
        .eq('ig_status', 'scheduled');
    }
    return { ok: true, target };
  }
  const store = await readLocalStore();
  const idx = store.targets.findIndex((t) => t.id === targetId);
  if (idx === -1) return { ok: false, reason: '대상 작업을 찾을 수 없어요.' };
  if (store.targets[idx].ig_status !== 'scheduled') {
    return { ok: false, reason: '이미 발행이 시작되었거나 취소할 수 없는 상태예요.' };
  }
  store.targets[idx] = mapTarget({
    ...store.targets[idx],
    ig_status: 'cancelled',
    updated_at: now,
  });
  const target = store.targets[idx];
  const hasOtherScheduled = store.targets.some(
    (t) => t.job_id === target.job_id && t.ig_status === 'scheduled'
  );
  const defCh = store.channels.find((c) => c.is_default) || store.channels[0];
  if (target.channel_id === defCh?.id || !hasOtherScheduled) {
    const jIdx = store.jobs.findIndex((j) => j.id === target.job_id);
    if (jIdx !== -1 && store.jobs[jIdx].ig_status === 'scheduled') {
      store.jobs[jIdx] = { ...store.jobs[jIdx], ig_status: 'cancelled', updated_at: now };
    }
  }
  await writeLocalStore(store);
  return { ok: true, target };
}

export async function cancelScheduledInstagramJob(
  id: string
): Promise<{ ok: boolean; job?: PublishJob; reason?: string }> {
  const now = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .update({ ig_status: 'cancelled', updated_at: now })
      .eq('id', id)
      .eq('ig_status', 'scheduled')
      .select()
      .maybeSingle();
    if (error) throw error;
    await supabase
      .from('publish_targets')
      .update({ ig_status: 'cancelled', updated_at: now })
      .eq('job_id', id)
      .eq('ig_status', 'scheduled');
    if (!data) {
      return { ok: false, reason: '이미 발행이 시작되었거나 취소할 수 없는 상태예요.' };
    }
    return { ok: true, job: data as PublishJob };
  }
  const store = await readLocalStore();
  const idx = store.jobs.findIndex((j) => j.id === id);
  if (idx === -1) return { ok: false, reason: '작업을 찾을 수 없어요.' };
  if (store.jobs[idx].ig_status !== 'scheduled') {
    return { ok: false, reason: '이미 발행이 시작되었거나 취소할 수 없는 상태예요.' };
  }
  store.jobs[idx] = {
    ...store.jobs[idx],
    ig_status: 'cancelled',
    updated_at: now,
  };
  store.targets = store.targets.map((t) =>
    t.job_id === id && t.ig_status === 'scheduled'
      ? { ...t, ig_status: 'cancelled', updated_at: now }
      : t
  );
  await writeLocalStore(store);
  return { ok: true, job: store.jobs[idx] };
}

export async function listDueInstagramTargets(): Promise<Array<{ target: PublishTarget; job: PublishJob }>> {
  const nowIso = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data: targetRows, error } = await supabase
      .from('publish_targets')
      .select('*')
      .eq('ig_status', 'scheduled')
      .lte('ig_schedule_at', nowIso)
      .limit(10);
    if (error) throw error;
    const targets = ((targetRows || []) as PublishTarget[]).map(mapTarget);
    if (targets.length === 0) return [];
    const jobIds = Array.from(new Set(targets.map((t) => t.job_id)));
    const { data: jobRows, error: jobErr } = await supabase
      .from('publish_jobs')
      .select('*')
      .in('id', jobIds);
    if (jobErr) throw jobErr;
    const jobMap = new Map<string, PublishJob>();
    for (const j of (jobRows || []) as PublishJob[]) {
      jobMap.set(j.id, j);
    }
    const pairs: Array<{ target: PublishTarget; job: PublishJob }> = [];
    for (const target of targets) {
      const job = jobMap.get(target.job_id);
      if (job) pairs.push({ target, job });
    }
    return pairs;
  }
  const store = await readLocalStore();
  const dueTargets = store.targets
    .filter(
      (t) =>
        t.ig_status === 'scheduled' &&
        t.ig_schedule_at &&
        new Date(t.ig_schedule_at).getTime() <= Date.now()
    )
    .slice(0, 10)
    .map(mapTarget);
  const pairs: Array<{ target: PublishTarget; job: PublishJob }> = [];
  for (const target of dueTargets) {
    const job = store.jobs.find((j) => j.id === target.job_id);
    if (job) pairs.push({ target, job });
  }
  return pairs;
}

export async function listDueInstagramJobs(): Promise<PublishJob[]> {
  const nowIso = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .select('*')
      .eq('ig_status', 'scheduled')
      .lte('ig_schedule_at', nowIso)
      .limit(10);
    if (error) throw error;
    return (data || []) as PublishJob[];
  }
  const store = await readLocalStore();
  return store.jobs.filter(
    (j) =>
      j.ig_status === 'scheduled' &&
      j.ig_schedule_at &&
      new Date(j.ig_schedule_at).getTime() <= Date.now()
  );
}
