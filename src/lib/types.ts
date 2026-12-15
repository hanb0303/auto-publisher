export type LangKey = 'ko' | 'zh' | 'en';
export type Platform = 'youtube' | 'tiktok' | 'instagram';
export type PlatformScope = 'all' | Platform;

export interface LangCaption {
  title: string;
  body: string;
}

export type CaptionsMap = Record<LangKey, LangCaption>;

export interface SocialAccountStatus {
  youtube: boolean;
  tiktok: boolean;
  instagram: boolean;
}

export interface Channel {
  id: string;
  name: string;
  color: string;
  default_lang?: LangKey;
  is_default: boolean;
  created_at: string;
  updated_at: string;
  accounts?: SocialAccountStatus;
  account_names?: Partial<Record<Platform, string | null>>;
}

export type PlatformUploadStatus = 'skipped' | 'pending' | 'uploading' | 'completed' | 'failed';
export type InstagramStatus = 'skipped' | 'scheduled' | 'processing' | 'published' | 'cancelled' | 'failed';
export type ProjectOverallStatus = 'draft' | 'active' | 'completed' | 'partial' | 'failed';

export interface PublishTarget {
  id: string;
  job_id: string;
  channel_id: string;
  lang?: LangKey;
  yt_enabled: boolean;
  yt_status: PlatformUploadStatus;
  yt_video_id?: string | null;
  yt_error?: string | null;
  tt_enabled: boolean;
  tt_status: PlatformUploadStatus;
  tt_publish_id?: string | null;
  tt_error?: string | null;
  ig_enabled: boolean;
  ig_lang: LangKey;
  ig_schedule_at: string | null;
  ig_status: InstagramStatus;
  ig_media_id?: string | null;
  ig_error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface YouTubeVideoStats {
  views: number;
  likes: number;
  comments: number;
  hasHindiLoc?: boolean;
  hasHindiCaption?: boolean;
  updatedAt: string;
}

export interface PublishJob {
  id: string;
  project_name?: string | null;
  platform_scope?: PlatformScope;
  overall_status?: ProjectOverallStatus;
  video_filename: string;
  r2_object_key: string | null;
  file_size: number;
  captions: CaptionsMap;
  yt_enabled: boolean;
  yt_status: PlatformUploadStatus;
  yt_video_id?: string | null;
  yt_error?: string | null;
  yt_stats?: Record<string, YouTubeVideoStats>;
  tt_enabled: boolean;
  tt_status: PlatformUploadStatus;
  tt_publish_id?: string | null;
  tt_error?: string | null;
  ig_enabled: boolean;
  ig_lang: LangKey;
  ig_schedule_at: string | null;
  ig_status: InstagramStatus;
  ig_media_id?: string | null;
  ig_error?: string | null;
  targets?: PublishTarget[];
  created_at: string;
  updated_at: string;
}
