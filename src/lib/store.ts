import { createClient, SupabaseClient } from '@supabase/supabase-js';
import fs from 'fs/promises';
import path from 'path';
import { PublishJob, SocialAccountStatus } from './types';
import { encryptToken, decryptToken } from './crypto';

export function isSupabaseConfigured(): boolean {
  return Boolean(
    process.env.NEXT_PUBLIC_SUPABASE_URL && process.env.SUPABASE_SERVICE_ROLE_KEY
  );
}

function getSupabaseAdmin(): SupabaseClient {
  return createClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.SUPABASE_SERVICE_ROLE_KEY!,
    { auth: { persistSession: false } }
  );
}

interface LocalStore {
  accounts: Record<
    string,
    {
      platform: 'youtube' | 'tiktok' | 'instagram';
      platform_user_id?: string | null;
      account_name?: string | null;
      access_token_enc: string;
      refresh_token_enc?: string | null;
      token_expires_at?: string | null;
      status: 'active' | 'needs_reauth';
      updated_at: string;
    }
  >;
  jobs: PublishJob[];
}

const LOCAL_STORE_PATH = path.join(process.cwd(), '.data', 'store.json');

async function readLocalStore(): Promise<LocalStore> {
  try {
    const raw = await fs.readFile(LOCAL_STORE_PATH, 'utf8');
    return JSON.parse(raw) as LocalStore;
  } catch {
    return { accounts: {}, jobs: [] };
  }
}

async function writeLocalStore(data: LocalStore): Promise<void> {
  await fs.mkdir(path.dirname(LOCAL_STORE_PATH), { recursive: true });
  await fs.writeFile(LOCAL_STORE_PATH, JSON.stringify(data, null, 2), 'utf8');
}

export async function listJobs(): Promise<PublishJob[]> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .select('*')
      .order('created_at', { ascending: false })
      .limit(50);
    if (error) throw error;
    return (data || []) as PublishJob[];
  }
  const store = await readLocalStore();
  return [...store.jobs].sort(
    (a, b) => new Date(b.created_at).getTime() - new Date(a.created_at).getTime()
  );
}

export async function createJob(job: PublishJob): Promise<PublishJob> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .insert(job)
      .select()
      .single();
    if (error) throw error;
    return data as PublishJob;
  }
  const store = await readLocalStore();
  store.jobs.unshift(job);
  await writeLocalStore(store);
  return job;
}

export async function updateJob(
  id: string,
  patch: Partial<PublishJob>
): Promise<PublishJob | null> {
  const updatedAt = new Date().toISOString();
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .update({ ...patch, updated_at: updatedAt })
      .eq('id', id)
      .select()
      .single();
    if (error) throw error;
    return data as PublishJob;
  }
  const store = await readLocalStore();
  const idx = store.jobs.findIndex((j) => j.id === id);
  if (idx === -1) return null;
  store.jobs[idx] = { ...store.jobs[idx], ...patch, updated_at: updatedAt };
  await writeLocalStore(store);
  return store.jobs[idx];
}

export async function cancelScheduledInstagramJob(
  id: string
): Promise<{ ok: boolean; job?: PublishJob; reason?: string }> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('publish_jobs')
      .update({ ig_status: 'cancelled', updated_at: new Date().toISOString() })
      .eq('id', id)
      .eq('ig_status', 'scheduled')
      .select()
      .maybeSingle();
    if (error) throw error;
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
    updated_at: new Date().toISOString(),
  };
  await writeLocalStore(store);
  return { ok: true, job: store.jobs[idx] };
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

export async function saveSocialAccount(params: {
  platform: 'youtube' | 'tiktok' | 'instagram';
  platformUserId?: string | null;
  accountName?: string | null;
  accessToken: string;
  refreshToken?: string | null;
  expiresAt?: string | null;
}): Promise<void> {
  const record = {
    platform: params.platform,
    platform_user_id: params.platformUserId ?? null,
    account_name: params.accountName ?? null,
    access_token_enc: encryptToken(params.accessToken),
    refresh_token_enc: params.refreshToken ? encryptToken(params.refreshToken) : null,
    token_expires_at: params.expiresAt ?? null,
    status: 'active' as const,
    updated_at: new Date().toISOString(),
  };

  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { error } = await supabase
      .from('social_accounts')
      .upsert(record, { onConflict: 'platform' });
    if (error) throw error;
    return;
  }

  const store = await readLocalStore();
  store.accounts[params.platform] = record;
  await writeLocalStore(store);
}

export async function getSocialAccount(platform: 'youtube' | 'tiktok' | 'instagram'): Promise<{
  platformUserId: string | null;
  accessToken: string;
  refreshToken: string | null;
  expiresAt: string | null;
  status: 'active' | 'needs_reauth';
} | null> {
  if (isSupabaseConfigured()) {
    const supabase = getSupabaseAdmin();
    const { data, error } = await supabase
      .from('social_accounts')
      .select('*')
      .eq('platform', platform)
      .maybeSingle();
    if (error || !data) return null;
    return {
      platformUserId: data.platform_user_id,
      accessToken: decryptToken(data.access_token_enc),
      refreshToken: data.refresh_token_enc ? decryptToken(data.refresh_token_enc) : null,
      expiresAt: data.token_expires_at,
      status: data.status,
    };
  }
  const store = await readLocalStore();
  const acc = store.accounts[platform];
  if (!acc) return null;
  return {
    platformUserId: acc.platform_user_id ?? null,
    accessToken: decryptToken(acc.access_token_enc),
    refreshToken: acc.refresh_token_enc ? decryptToken(acc.refresh_token_enc) : null,
    expiresAt: acc.token_expires_at ?? null,
    status: acc.status,
  };
}

export async function getAccountStatuses(): Promise<SocialAccountStatus> {
  const [yt, tt, ig] = await Promise.all([
    getSocialAccount('youtube'),
    getSocialAccount('tiktok'),
    getSocialAccount('instagram'),
  ]);
  return {
    youtube: Boolean(yt && yt.status === 'active'),
    tiktok: Boolean(tt && tt.status === 'active'),
    instagram: Boolean(ig && ig.status === 'active'),
  };
}
