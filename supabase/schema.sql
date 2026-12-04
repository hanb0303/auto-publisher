-- Supabase Schema for AutoPublisher
-- Run this in Supabase SQL Editor

create table if not exists social_accounts (
  id uuid primary key default gen_random_uuid(),
  platform text not null check (platform in ('youtube', 'tiktok', 'instagram')),
  platform_user_id text,
  account_name text,
  access_token_enc text not null,
  refresh_token_enc text,
  token_expires_at timestamptz,
  status text not null default 'active' check (status in ('active', 'needs_reauth')),
  updated_at timestamptz not null default now(),
  unique(platform)
);

create table if not exists publish_jobs (
  id uuid primary key default gen_random_uuid(),
  video_filename text not null,
  r2_object_key text,
  file_size bigint default 0,
  captions jsonb not null, -- { ko: {title, body}, zh: {title, body}, en: {title, body} }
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

create index if not exists idx_publish_jobs_ig_due
  on publish_jobs (ig_status, ig_schedule_at)
  where ig_status = 'scheduled';
