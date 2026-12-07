-- Supabase Schema for AutoPublisher
-- Run this in Supabase SQL Editor.
-- Safe to re-run: every statement uses IF NOT EXISTS, so it also upgrades an older database.

create extension if not exists pgcrypto;

-- ==================== Channels ====================
-- One row per brand/language channel (e.g. 국문 채널 = ko, English Channel = en).
create table if not exists channels (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  color text not null default '#3182F6',
  default_lang text not null default 'ko' check (default_lang in ('ko', 'zh', 'en')),
  is_default boolean not null default false,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table channels add column if not exists default_lang text not null default 'ko';

-- ==================== Social accounts (per channel) ====================
create table if not exists social_accounts (
  id uuid primary key default gen_random_uuid(),
  channel_id uuid references channels(id) on delete cascade,
  platform text not null check (platform in ('youtube', 'tiktok', 'instagram')),
  platform_user_id text,
  account_name text,
  access_token_enc text not null,
  refresh_token_enc text,
  token_expires_at timestamptz,
  status text not null default 'active' check (status in ('active', 'needs_reauth')),
  updated_at timestamptz not null default now()
);
alter table social_accounts add column if not exists channel_id uuid references channels(id) on delete cascade;
-- Legacy schema had unique(platform); accounts are now unique per channel.
alter table social_accounts drop constraint if exists social_accounts_platform_key;
create unique index if not exists social_accounts_channel_platform_key
  on social_accounts (channel_id, platform);

-- ==================== Projects (one video = one project) ====================
create table if not exists publish_jobs (
  id uuid primary key default gen_random_uuid(),
  project_name text,
  overall_status text default 'draft' check (overall_status in ('draft', 'active', 'completed', 'partial', 'failed')),
  video_filename text not null,
  r2_object_key text,
  file_size bigint default 0,
  captions jsonb not null, -- { ko: {title, body}, zh: {title, body}, en: {title, body} }
  -- Legacy single-channel status columns (mirrored from the first target)
  yt_enabled boolean not null default false,
  yt_status text not null default 'skipped' check (yt_status in ('skipped', 'pending', 'uploading', 'completed', 'failed')),
  yt_video_id text,
  yt_error text,
  tt_enabled boolean not null default false,
  tt_status text not null default 'skipped' check (tt_status in ('skipped', 'pending', 'uploading', 'completed', 'failed')),
  tt_publish_id text,
  tt_error text,
  ig_enabled boolean not null default false,
  ig_lang text default 'ko' check (ig_lang in ('ko', 'zh', 'en')),
  ig_schedule_at timestamptz,
  ig_status text not null default 'skipped' check (ig_status in ('skipped', 'scheduled', 'processing', 'published', 'cancelled', 'failed')),
  ig_media_id text,
  ig_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);
alter table publish_jobs add column if not exists project_name text;
alter table publish_jobs add column if not exists overall_status text default 'draft';

-- ==================== Publish targets (project × channel) ====================
-- A draft registered for a channel = a row with every *_enabled = false.
create table if not exists publish_targets (
  id uuid primary key default gen_random_uuid(),
  job_id uuid not null references publish_jobs(id) on delete cascade,
  channel_id uuid not null references channels(id) on delete cascade,
  lang text default 'ko' check (lang in ('ko', 'zh', 'en')),
  yt_enabled boolean not null default false,
  yt_status text not null default 'skipped' check (yt_status in ('skipped', 'pending', 'uploading', 'completed', 'failed')),
  yt_video_id text,
  yt_error text,
  tt_enabled boolean not null default false,
  tt_status text not null default 'skipped' check (tt_status in ('skipped', 'pending', 'uploading', 'completed', 'failed')),
  tt_publish_id text,
  tt_error text,
  ig_enabled boolean not null default false,
  ig_lang text default 'ko' check (ig_lang in ('ko', 'zh', 'en')),
  ig_schedule_at timestamptz,
  ig_status text not null default 'skipped' check (ig_status in ('skipped', 'scheduled', 'processing', 'published', 'cancelled', 'failed')),
  ig_media_id text,
  ig_error text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (job_id, channel_id)
);
alter table publish_targets add column if not exists lang text default 'ko';

create index if not exists idx_publish_jobs_ig_due
  on publish_jobs (ig_status, ig_schedule_at)
  where ig_status = 'scheduled';

create index if not exists idx_publish_targets_ig_due
  on publish_targets (ig_status, ig_schedule_at)
  where ig_status = 'scheduled';
