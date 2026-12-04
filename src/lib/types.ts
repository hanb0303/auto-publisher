export type LangKey = 'ko' | 'zh' | 'en';

export interface LangCaption {
  title: string;
  body: string;
}

export type CaptionsMap = Record<LangKey, LangCaption>;

export interface PublishJob {
  id: string;
  video_filename: string;
  r2_object_key: string | null;
  file_size: number;
  captions: CaptionsMap;
  yt_enabled: boolean;
  yt_status: 'skipped' | 'pending' | 'uploading' | 'completed' | 'failed';
  yt_video_id?: string | null;
  yt_error?: string | null;
  tt_enabled: boolean;
  tt_status: 'skipped' | 'pending' | 'uploading' | 'completed' | 'failed';
  tt_publish_id?: string | null;
  tt_error?: string | null;
  ig_enabled: boolean;
  ig_lang: LangKey;
  ig_schedule_at: string | null;
  ig_status: 'skipped' | 'scheduled' | 'processing' | 'published' | 'cancelled' | 'failed';
  ig_media_id?: string | null;
  ig_error?: string | null;
  created_at: string;
  updated_at: string;
}

export interface SocialAccountStatus {
  youtube: boolean;
  tiktok: boolean;
  instagram: boolean;
}
