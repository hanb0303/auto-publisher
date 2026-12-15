'use client';

import React, { useEffect, useMemo, useRef, useState } from 'react';
import type {
  CaptionsMap,
  Channel,
  LangKey,
  Platform,
  PlatformScope,
  ProjectOverallStatus,
  PublishJob,
  PublishTarget,
} from '@/lib/types';

type ProjectLang = 'ko' | 'en';

const LANG_LABEL: Record<ProjectLang, string> = { ko: 'KO', en: 'EN' };
const DEST_LANG_LABEL: Record<ProjectLang, string> = { ko: 'KR', en: 'EN' };
const PLATFORM_SCOPE_LABEL: Record<PlatformScope, string> = {
  all: '통합',
  youtube: 'YouTube',
  tiktok: 'TikTok',
  instagram: 'Instagram',
};

interface DestinationItem {
  key: string;
  channelId: string;
  channel: Channel;
  lang: ProjectLang;
  platform: Platform;
  label: string;
  dotColor: string;
  badgeCls: string;
  borderCls: string;
}

function destinationLabel(lang: ProjectLang, platform: Platform): string {
  const pName = platform === 'youtube' ? '유튜브' : platform === 'tiktok' ? '틱톡' : '인스타';
  return `${DEST_LANG_LABEL[lang]} ${pName}`;
}

function destinationStyle(lang: ProjectLang, platform: Platform) {
  if (platform === 'youtube' && lang === 'ko') {
    return {
      dotColor: '#EF4444',
      badgeCls: 'bg-[#EF4444]/12 text-[#DC2626] dark:text-[#FCA5A5]',
      borderCls: 'border-l-4 border-l-[#EF4444]',
    };
  }
  if (platform === 'youtube') {
    return {
      dotColor: '#3182F6',
      badgeCls: 'bg-[#3182F6]/12 text-[#2563EB] dark:text-[#93C5FD]',
      borderCls: 'border-l-4 border-l-[#3182F6]',
    };
  }
  if (platform === 'tiktok') {
    return {
      dotColor: '#00B493',
      badgeCls: 'bg-[#111827]/10 dark:bg-white/15 text-[var(--fg)]',
      borderCls: 'border-l-4 border-l-[#00B493]',
    };
  }
  return {
    dotColor: '#EC4899',
    badgeCls: 'bg-[#EC4899]/12 text-[#DB2777] dark:text-[#F9A8D4]',
    borderCls: 'border-l-4 border-l-[#EC4899]',
  };
}

function buildConnectedDestinations(channels: Channel[]): DestinationItem[] {
  const out: DestinationItem[] = [];
  const platforms: Platform[] = ['youtube', 'tiktok', 'instagram'];
  for (const p of platforms) {
    for (const ch of channels) {
      if (!ch.accounts?.[p]) continue;
      const lang = channelLang(ch);
      const st = destinationStyle(lang, p);
      out.push({
        key: `${ch.id}:${p}`,
        channelId: ch.id,
        channel: ch,
        lang,
        platform: p,
        label: destinationLabel(lang, p),
        ...st,
      });
    }
  }
  return out;
}

function jobMatchesDestination(job: PublishJob, channelId: string, platform: Platform): boolean {
  const scope = jobPlatformScope(job);
  const targets = job.targets || [];
  if (targets.length > 0) {
    return targets.some((t) => {
      if (t.channel_id !== channelId) return false;
      const isDraftTarget = !t.yt_enabled && !t.tt_enabled && !t.ig_enabled;
      if (isDraftTarget) {
        return scope === 'all' ? platform === 'youtube' : scope === platform;
      }
      if (platform === 'youtube') return t.yt_enabled;
      if (platform === 'tiktok') return t.tt_enabled;
      return t.ig_enabled;
    });
  }
  return scope === platform;
}

function getJobDestinations(job: PublishJob, channelMap: Map<string, Channel>) {
  const lang = jobLang(job);
  const scope = jobPlatformScope(job);
  const targets = job.targets || [];
  const out: Array<{
    key: string;
    label: string;
    dotColor: string;
    badgeCls: string;
    borderCls: string;
  }> = [];
  const seen = new Set<string>();

  const pushDest = (l: ProjectLang, p: Platform) => {
    const key = `${l}:${p}`;
    if (seen.has(key)) return;
    seen.add(key);
    out.push({
      key,
      label: destinationLabel(l, p),
      ...destinationStyle(l, p),
    });
  };

  for (const t of targets) {
    const ch = channelMap.get(t.channel_id);
    const resolvedLang: ProjectLang = ch ? channelLang(ch) : t.lang === 'en' ? 'en' : lang;
    if (!t.yt_enabled && !t.tt_enabled && !t.ig_enabled) {
      pushDest(resolvedLang, scope === 'all' ? 'youtube' : scope);
    } else {
      if (t.yt_enabled) pushDest(resolvedLang, 'youtube');
      if (t.tt_enabled) pushDest(resolvedLang, 'tiktok');
      if (t.ig_enabled) pushDest(resolvedLang, 'instagram');
    }
  }

  if (out.length === 0) {
    pushDest(lang, scope === 'all' ? 'youtube' : scope);
  }
  return out;
}

function jobPlatformScope(job: PublishJob): PlatformScope {
  if (job.platform_scope && job.platform_scope !== 'all') return job.platform_scope;
  return 'all';
}

function channelLang(ch?: Channel | null): ProjectLang {
  return ch?.default_lang === 'en' ? 'en' : 'ko';
}

/** Project language = language of its first target, else whichever caption slot has text. */
function jobLang(job: PublishJob): ProjectLang {
  const t = (job.targets || [])[0];
  if (t?.lang === 'en' || t?.lang === 'ko') return t.lang;
  const hasKo = Boolean(job.captions?.ko?.title || job.captions?.ko?.body);
  const hasEn = Boolean(job.captions?.en?.title || job.captions?.en?.body);
  return !hasKo && hasEn ? 'en' : 'ko';
}

interface ChannelConfig {
  enabled: boolean;
  ytEnabled: boolean;
  ttEnabled: boolean;
  igEnabled: boolean;
  igScheduleAt: string;
}

interface LocalDraftV2 {
  projectName: string;
  projectLang?: ProjectLang;
  captionTitle: string;
  captionBody: string;
  captions?: CaptionsMap;
  channelConfigs: Record<string, ChannelConfig>;
}

const DRAFT_STORAGE_KEY = 'auto_publisher_draft_v2';
const CHANNEL_COLORS = ['#3182F6', '#00B493', '#FF6B00', '#8B5CF6', '#EC4899', '#EF4444'];

function defaultConfigForChannel(ch: Channel, index: number): ChannelConfig {
  const isPrimary = ch.is_default || index === 0;
  return {
    enabled: isPrimary,
    ytEnabled: true,
    ttEnabled: false,
    igEnabled: false,
    igScheduleAt: '',
  };
}

/** Fresh configs for a new project: only channels whose language matches are switched on. */
function configsForLang(channels: Channel[], lang: ProjectLang): Record<string, ChannelConfig> {
  const out: Record<string, ChannelConfig> = {};
  channels.forEach((ch, idx) => {
    out[ch.id] = { ...defaultConfigForChannel(ch, idx), enabled: channelLang(ch) === lang };
  });
  return out;
}

function toDatetimeLocal(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

function computeQuickSchedule(addDays: number, hour: number): string {
  const d = new Date();
  d.setDate(d.getDate() + addDays);
  d.setHours(hour, 0, 0, 0);
  if (d.getTime() < Date.now() + 120_000) {
    d.setDate(d.getDate() + 1);
  }
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export default function HomePage() {
  const [activeJobId, setActiveJobId] = useState<string | null>(null);
  const [projectName, setProjectName] = useState('');
  const [captionTitle, setCaptionTitle] = useState('');
  const [captionBody, setCaptionBody] = useState('');

  const [selectedFile, setSelectedFile] = useState<{ name: string; size: number } | null>(null);
  const [r2ObjectKey, setR2ObjectKey] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadState, setUploadState] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle');
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [channels, setChannels] = useState<Channel[]>([]);
  const [channelConfigs, setChannelConfigs] = useState<Record<string, ChannelConfig>>({});
  const [envStatus, setEnvStatus] = useState({
    r2Configured: false,
    supabaseConfigured: false,
    geminiConfigured: false,
  });

  const [jobs, setJobs] = useState<PublishJob[]>([]);
  const [latestJob, setLatestJob] = useState<PublishJob | null>(null);

  const [view, setView] = useState<'composer' | 'result' | 'history'>('history');
  const [filterDestKey, setFilterDestKey] = useState<string>('all');
  const [filterStatus, setFilterStatus] = useState<'all' | 'draft' | 'active' | 'completed' | 'failed'>('all');
  const [projectLang, setProjectLang] = useState<ProjectLang>('ko');
  const [projectPlatform, setProjectPlatform] = useState<PlatformScope>('all');
  const [showAdvancedScope, setShowAdvancedScope] = useState(false);
  const [retryingJobId, setRetryingJobId] = useState<string | null>(null);
  const [isSyncingStats, setIsSyncingStats] = useState(false);
  const [selectedJobIds, setSelectedJobIds] = useState<string[]>([]);
  const [isBatchPublishing, setIsBatchPublishing] = useState(false);

  const [showChannelsModal, setShowChannelsModal] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelColor, setNewChannelColor] = useState(CHANNEL_COLORS[0]);
  const [newChannelLang, setNewChannelLang] = useState<ProjectLang>('ko');
  const [isCreatingChannel, setIsCreatingChannel] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isSavingDraft, setIsSavingDraft] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const draftLoadedRef = useRef(false);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2400);
  };

  const autoGrow = () => {
    const el = bodyTextareaRef.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${el.scrollHeight}px`;
  };

  useEffect(() => {
    try {
      const saved = localStorage.getItem(DRAFT_STORAGE_KEY);
      if (saved) {
        const parsed = JSON.parse(saved) as Partial<LocalDraftV2>;
        if (typeof parsed.projectName === 'string') setProjectName(parsed.projectName);
        if (parsed.projectLang === 'en' || parsed.projectLang === 'ko') setProjectLang(parsed.projectLang);
        if (typeof parsed.captionTitle === 'string') {
            setCaptionTitle(parsed.captionTitle);
          } else if (parsed.captions) {
            setCaptionTitle(
              parsed.captions.ko?.title || parsed.captions.en?.title || parsed.captions.zh?.title || ''
            );
          }
          if (typeof parsed.captionBody === 'string') {
            setCaptionBody(parsed.captionBody);
          } else if (parsed.captions) {
            setCaptionBody(
              parsed.captions.ko?.body || parsed.captions.en?.body || parsed.captions.zh?.body || ''
            );
          }
          if (parsed.channelConfigs && typeof parsed.channelConfigs === 'object') {
            const normalized: Record<string, ChannelConfig> = {};
            for (const [cid, cfg] of Object.entries(parsed.channelConfigs)) {
              if (cfg && typeof cfg === 'object') {
                normalized[cid] = {
                  enabled: Boolean(cfg.enabled),
                  ytEnabled: Boolean(cfg.ytEnabled),
                  ttEnabled: Boolean(cfg.ttEnabled),
                  igEnabled: Boolean(cfg.igEnabled),
                  igScheduleAt: typeof cfg.igScheduleAt === 'string' ? cfg.igScheduleAt : '',
                };
              }
            }
            setChannelConfigs(normalized);
        }
      }
    } catch {
      // ignore invalid draft
    }
    draftLoadedRef.current = true;

    const params = new URLSearchParams(window.location.search);
    const connected = params.get('connected');
    const authError = params.get('error');
    if (connected) {
      const label = connected === 'youtube' ? '유튜브' : connected === 'tiktok' ? '틱톡' : '인스타그램';
      showToast(`${label} 계정이 연결되었어요`);
      window.history.replaceState({}, '', window.location.pathname);
    } else if (authError) {
      showToast(`연결 오류: ${authError}`);
      window.history.replaceState({}, '', window.location.pathname);
    }

    refreshStatus();
    refreshJobs();
  }, []);

  useEffect(() => {
    if (!draftLoadedRef.current || activeJobId !== null) return;
    if (!projectName && !captionTitle && !captionBody) return;
    const timer = setTimeout(() => {
      try {
        const payload: LocalDraftV2 = { projectName, projectLang, captionTitle, captionBody, channelConfigs };
        localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
      } catch {
        // ignore storage quota errors
      }
    }, 400);
    return () => clearTimeout(timer);
  }, [activeJobId, projectName, projectLang, captionTitle, captionBody, channelConfigs]);

  useEffect(() => {
    autoGrow();
  }, [captionBody]);

  // Poll job statuses while on result view if any target or job is pending/uploading
  const latestJobId = latestJob?.id ?? null;
  const isResultPolling =
    view === 'result' &&
    Boolean(
      latestJob &&
        ((latestJob.targets || []).some(
          (t) =>
            t.yt_status === 'pending' ||
            t.yt_status === 'uploading' ||
            t.tt_status === 'pending' ||
            t.tt_status === 'uploading'
        ) ||
          latestJob.yt_status === 'pending' ||
          latestJob.yt_status === 'uploading' ||
          latestJob.tt_status === 'pending' ||
          latestJob.tt_status === 'uploading')
    );

  useEffect(() => {
    if (!isResultPolling || !latestJobId) return;
    const controller = new AbortController();
    const interval = setInterval(async () => {
      try {
        const res = await fetch('/api/jobs', { signal: controller.signal });
        if (!res.ok) return;
        const data = await res.json();
        const list = (data.jobs || []) as PublishJob[];
        setJobs(list);
        const found = list.find((j) => j.id === latestJobId);
        if (found) setLatestJob(found);
      } catch {
        // ignore transient network or abort errors
      }
    }, 2500);

    return () => {
      controller.abort();
      clearInterval(interval);
    };
  }, [isResultPolling, latestJobId]);

  async function refreshStatus() {
    try {
      const res = await fetch('/api/status');
      if (!res.ok) return;
      const data = await res.json();
      const fetchedChannels = (data.channels || []) as Channel[];
      setChannels(fetchedChannels);
      setEnvStatus({
        r2Configured: Boolean(data.r2Configured),
        supabaseConfigured: Boolean(data.supabaseConfigured),
        geminiConfigured: Boolean(data.geminiConfigured),
      });
      setChannelConfigs((prev) => {
        const next: Record<string, ChannelConfig> = { ...prev };
        fetchedChannels.forEach((ch, idx) => {
          if (!next[ch.id]) {
            next[ch.id] = { ...defaultConfigForChannel(ch, idx), enabled: channelLang(ch) === projectLang };
          }
        });
        return next;
      });
    } catch {
      // ignore
    }
  }

  async function refreshJobs(): Promise<PublishJob[]> {
    try {
      const res = await fetch('/api/jobs');
      if (res.ok) {
        const data = await res.json();
        const list = (data.jobs || []) as PublishJob[];
        setJobs(list);
        return list;
      }
    } catch {
      // ignore
    }
    return [];
  }

  function updateChannelConfig(channelId: string, patch: Partial<ChannelConfig>) {
    setChannelConfigs((prev) => {
      const idx = channels.findIndex((c) => c.id === channelId);
      const ch = channels[idx];
      const base =
        prev[channelId] ||
        (ch
          ? defaultConfigForChannel(ch, idx)
          : { enabled: false, ytEnabled: true, ttEnabled: true, igEnabled: false, igScheduleAt: '' });
      const updated = { ...base, ...patch };
      if (patch.igEnabled && !updated.igScheduleAt) {
        updated.igScheduleAt = computeQuickSchedule(0, 19);
      }
      return { ...prev, [channelId]: updated };
    });
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile({ name: file.name, size: file.size });
    if (!projectName.trim()) {
      const stripped = file.name.replace(/\.[^/.]+$/, '');
      setProjectName(stripped);
    }
    setUploadState('uploading');
    setUploadProgress(0);

    try {
      const presignRes = await fetch('/api/upload/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type || 'video/mp4',
          // Videos may wait in the queue for days → keep them in drafts/ (no auto-delete)
          isDraft: true,
        }),
      });
      const presignJson = await presignRes.json();
      if (!presignRes.ok) throw new Error(presignJson.error || '업로드 URL 발급 실패');

      setR2ObjectKey(presignJson.objectKey);

      if (presignJson.mode === 'demo' || !presignJson.uploadUrl) {
        setUploadProgress(100);
        setUploadState('done');
        showToast('로컬 테스트 모드로 영상이 준비되었어요');
        return;
      }

      await new Promise<void>((resolve, reject) => {
        const xhr = new XMLHttpRequest();
        xhrRef.current = xhr;
        xhr.open('PUT', presignJson.uploadUrl);
        xhr.setRequestHeader('Content-Type', file.type || 'video/mp4');
        xhr.upload.onprogress = (ev) => {
          if (ev.lengthComputable) {
            setUploadProgress(Math.round((ev.loaded / ev.total) * 100));
          }
        };
        xhr.onload = () => {
          if (xhr.status >= 200 && xhr.status < 300) resolve();
          else reject(new Error(`업로드 실패 (${xhr.status})`));
        };
        xhr.onerror = () => reject(new Error('네트워크 오류로 업로드에 실패했어요'));
        xhr.onabort = () => reject(new Error('업로드가 취소되었어요'));
        xhr.send(file);
      });

      setUploadState('done');
      setUploadProgress(100);
      showToast('영상이 준비되었어요');
    } catch (err) {
      setUploadState('error');
      showToast(err instanceof Error ? err.message : '업로드에 실패했어요');
    }
  }

  async function clearVideo(deleteRemote = true) {
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
    const keyToDelete = r2ObjectKey;
    setSelectedFile(null);
    setR2ObjectKey(null);
    setUploadProgress(0);
    setUploadState('idle');
    if (fileInputRef.current) fileInputRef.current.value = '';
    if (deleteRemote && keyToDelete && activeJobId === null) {
      fetch('/api/upload/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objectKey: keyToDelete }),
      }).catch(() => {});
    }
  }

  function buildPackedCaptions(): CaptionsMap {
    const packed: CaptionsMap = {
      ko: { title: '', body: '' },
      zh: { title: '', body: '' },
      en: { title: '', body: '' },
    };
    packed[projectLang] = { title: captionTitle, body: captionBody };
    return packed;
  }

  /** Switch KO/EN. For projects not yet published, auto-select only channels of that language. */
  function handleChangeProjectLang(lang: ProjectLang) {
    if (lang === projectLang) return;
    setProjectLang(lang);
    const alreadyPublished = Boolean(
      activeJobObj?.targets?.some((t) => t.yt_enabled || t.tt_enabled || t.ig_enabled)
    );
    if (alreadyPublished) return;
    setChannelConfigs((prev) => {
      const next: Record<string, ChannelConfig> = { ...prev };
      channels.forEach((ch, idx) => {
        const base = prev[ch.id] || defaultConfigForChannel(ch, idx);
        next[ch.id] = { ...base, enabled: channelLang(ch) === lang };
      });
      return next;
    });
  }

  async function handleTranslateToEnglish() {
    if (!captionTitle.trim() && !captionBody.trim()) {
      showToast('변환할 제목이나 본문을 먼저 입력해 주세요');
      return;
    }
    setIsTranslating(true);
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: captionTitle,
          body: captionBody,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '번역에 실패했어요');
      if (json.en) {
        if (typeof json.en.title === 'string') setCaptionTitle(json.en.title);
        if (typeof json.en.body === 'string') setCaptionBody(json.en.body);
      }
      showToast('영문으로 변환했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '번역에 실패했어요');
    } finally {
      setIsTranslating(false);
    }
  }

  async function copyText(text: string, msg: string) {
    try {
      await navigator.clipboard.writeText(text);
      showToast(msg);
    } catch {
      showToast('클립보드 복사에 실패했어요');
    }
  }

  function handleSelectDestinationPreset(dest: DestinationItem) {
    setProjectLang(dest.lang);
    setProjectPlatform(dest.platform);
    setChannelConfigs((prev) => {
      const next: Record<string, ChannelConfig> = {};
      channels.forEach((ch, idx) => {
        const base = prev[ch.id] || defaultConfigForChannel(ch, idx);
        next[ch.id] = {
          ...base,
          enabled: ch.id === dest.channelId,
          ytEnabled: dest.platform === 'youtube',
          ttEnabled: dest.platform === 'tiktok',
          igEnabled: dest.platform === 'instagram',
        };
      });
      return next;
    });
  }

  function handleChangePlatformScope(scope: PlatformScope) {
    if (scope === projectPlatform) return;
    setProjectPlatform(scope);
    const alreadyPublished = Boolean(
      activeJobObj?.targets?.some((t) => t.yt_enabled || t.tt_enabled || t.ig_enabled)
    );
    if (alreadyPublished) return;
    setChannelConfigs((prev) => {
      const next: Record<string, ChannelConfig> = { ...prev };
      channels.forEach((ch, idx) => {
        const base = prev[ch.id] || defaultConfigForChannel(ch, idx);
        next[ch.id] = {
          ...base,
          ytEnabled: scope === 'youtube' || scope === 'all',
          ttEnabled: scope === 'tiktok',
          igEnabled: scope === 'instagram',
        };
      });
      return next;
    });
  }

  function openProject(job: PublishJob) {
    if (xhrRef.current) {
      xhrRef.current.abort();
      xhrRef.current = null;
    }
    setActiveJobId(job.id);
    setLatestJob(job);
    setProjectName(job.project_name || '');
    const scope = jobPlatformScope(job);
    setProjectPlatform(scope);
    let lang = jobLang(job);
    const other: ProjectLang = lang === 'ko' ? 'en' : 'ko';
    const slotEmpty = !job.captions?.[lang]?.title && !job.captions?.[lang]?.body;
    const otherHasText = Boolean(job.captions?.[other]?.title || job.captions?.[other]?.body);
    if (slotEmpty && otherHasText) lang = other;
    setProjectLang(lang);
    setCaptionTitle(job.captions?.[lang]?.title || job.captions?.zh?.title || '');
    setCaptionBody(job.captions?.[lang]?.body || job.captions?.zh?.body || '');
    if (job.r2_object_key) {
      setSelectedFile({ name: job.video_filename || 'video.mp4', size: job.file_size || 0 });
      setR2ObjectKey(job.r2_object_key);
      setUploadState('done');
      setUploadProgress(100);
    } else {
      setSelectedFile(null);
      setR2ObjectKey(null);
      setUploadState('idle');
      setUploadProgress(0);
    }

    const defaultYt = scope === 'youtube' || scope === 'all';
    const defaultTt = scope === 'tiktok';
    const defaultIg = scope === 'instagram';

    const nextConfigs: Record<string, ChannelConfig> = {};
    channels.forEach((ch) => {
      const target = (job.targets || []).find((t) => t.channel_id === ch.id);
      const isDraftTarget =
        target && !target.yt_enabled && !target.tt_enabled && !target.ig_enabled;
      if (target && isDraftTarget) {
        // Draft pinned to this channel (e.g. registered from Google Drive)
        nextConfigs[ch.id] = {
          enabled: true,
          ytEnabled: defaultYt,
          ttEnabled: defaultTt,
          igEnabled: defaultIg,
          igScheduleAt: '',
        };
      } else if (target) {
        nextConfigs[ch.id] = {
          enabled: true,
          ytEnabled: target.yt_enabled,
          ttEnabled: target.tt_enabled,
          igEnabled: target.ig_enabled,
          igScheduleAt: target.ig_schedule_at ? toDatetimeLocal(target.ig_schedule_at) : '',
        };
      } else if (
        (!job.targets || job.targets.length === 0) &&
        ch.is_default &&
        (job.yt_enabled || job.tt_enabled || job.ig_enabled)
      ) {
        nextConfigs[ch.id] = {
          enabled: true,
          ytEnabled: job.yt_enabled,
          ttEnabled: job.tt_enabled,
          igEnabled: job.ig_enabled,
          igScheduleAt: job.ig_schedule_at ? toDatetimeLocal(job.ig_schedule_at) : '',
        };
      } else {
        nextConfigs[ch.id] = {
          // Unpinned draft: pre-select channels whose language matches
          enabled: (!job.targets || job.targets.length === 0) && channelLang(ch) === lang,
          ytEnabled: defaultYt,
          ttEnabled: defaultTt,
          igEnabled: defaultIg,
          igScheduleAt: '',
        };
      }
    });
    setChannelConfigs(nextConfigs);
    setView('composer');
    showToast('프로젝트를 불러왔어요');
  }

  function resetComposer() {
    clearVideo(false);
    setActiveJobId(null);
    setProjectName('');
    setProjectLang('ko');
    setProjectPlatform('all');
    setCaptionTitle('');
    setCaptionBody('');
    setLatestJob(null);
    setChannelConfigs(configsForLang(channels, 'ko'));
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    setView('composer');
    showToast('새 프로젝트 작성을 시작해요');
  }

  async function handleSaveDraft() {
    if (uploadState === 'uploading') {
      showToast('영상이 아직 올라가고 있어요');
      return;
    }
    setIsSavingDraft(true);
    try {
      const pinnedChannel = channels.find(
        (ch, idx) =>
          (channelConfigs[ch.id] || defaultConfigForChannel(ch, idx)).enabled &&
          channelLang(ch) === projectLang
      );
      const payload = {
        project_name: projectName.trim() || null,
        platform_scope: projectPlatform,
        video_filename: selectedFile?.name || '문구_전용_초안.mp4',
        r2_object_key: r2ObjectKey,
        file_size: selectedFile?.size || 0,
        captions: buildPackedCaptions(),
        // Syncs draft language & channel on both POST and PATCH (ignored if already published)
        lang: projectLang,
        channel_id: pinnedChannel?.id || '',
      };
      const res = await fetch(activeJobId ? `/api/jobs/${activeJobId}` : '/api/jobs', {
        method: activeJobId ? 'PATCH' : 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '초안 저장에 실패했어요');
      setActiveJobId(json.job.id);
      setLatestJob(json.job);
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      await refreshJobs();
      showToast('프로젝트 초안을 저장했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '초안 저장에 실패했어요');
    } finally {
      setIsSavingDraft(false);
    }
  }

  const enabledChannelEntries = channels
    .map((ch, idx) => ({
      channel: ch,
      config: channelConfigs[ch.id] || defaultConfigForChannel(ch, idx),
    }))
    .filter((item) => item.config.enabled);

  const selectedPlatformsCount = enabledChannelEntries.reduce(
    (sum, { config }) =>
      sum +
      ((projectPlatform === 'all' || projectPlatform === 'youtube') && config.ytEnabled ? 1 : 0) +
      ((projectPlatform === 'all' || projectPlatform === 'tiktok') && config.ttEnabled ? 1 : 0) +
      ((projectPlatform === 'all' || projectPlatform === 'instagram') && config.igEnabled ? 1 : 0),
    0
  );
  const igScheduledCount = enabledChannelEntries.filter(
    ({ config }) => (projectPlatform === 'all' || projectPlatform === 'instagram') && config.igEnabled
  ).length;

  function getCtaLabel(): string {
    if (view === 'result') return '새 영상 올리기';
    if (uploadState === 'uploading') return `영상 업로드 중 (${uploadProgress}%)`;
    return `선택한 ${enabledChannelEntries.length}개 채널로 발행하기`;
  }

  async function handleMainCta() {
    if (view === 'result') {
      resetComposer();
      return;
    }
    if (uploadState === 'uploading') {
      showToast('영상이 아직 올라가고 있어요');
      return;
    }
    if (enabledChannelEntries.length === 0) {
      showToast('발행할 채널을 하나 이상 켜주세요');
      return;
    }

    const activeJobRecord = activeJobId ? jobs.find((j) => j.id === activeJobId) || latestJob : null;
    for (const { channel, config } of enabledChannelEntries) {
      const igOn = (projectPlatform === 'all' || projectPlatform === 'instagram') && config.igEnabled;
      const existingTarget = activeJobRecord?.targets?.find((t) => t.channel_id === channel.id);
      if (igOn && existingTarget?.ig_status !== 'published' && !config.igScheduleAt) {
        showToast(`${channel.name} 채널의 인스타그램 예약 시간을 선택해 주세요`);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const targetsPayload = enabledChannelEntries.map(({ channel, config }) => {
        const ytOn = (projectPlatform === 'all' || projectPlatform === 'youtube') && config.ytEnabled;
        const ttOn = (projectPlatform === 'all' || projectPlatform === 'tiktok') && config.ttEnabled;
        const igOn = (projectPlatform === 'all' || projectPlatform === 'instagram') && config.igEnabled;
        return {
          channelId: channel.id,
          ytEnabled: ytOn,
          ttEnabled: ttOn,
          igEnabled: igOn,
          lang: projectLang,
          igScheduleAt:
            igOn && config.igScheduleAt ? new Date(config.igScheduleAt).toISOString() : null,
        };
      });

      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: activeJobId,
          projectName: projectName.trim() || null,
          platformScope: projectPlatform,
          videoFilename: selectedFile?.name || '문구_전용_저장.mp4',
          r2ObjectKey,
          fileSize: selectedFile?.size || 0,
          captions: buildPackedCaptions(),
          targets: targetsPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '요청에 실패했어요');

      setActiveJobId(json.job.id);
      setLatestJob(json.job);
      localStorage.removeItem(DRAFT_STORAGE_KEY);
      await refreshJobs();
      setView('result');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '발행 요청에 실패했어요');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleRetryJob(job: PublishJob) {
    const targets = job.targets || [];
    if (targets.length === 0) {
      openProject(job);
      return;
    }
    setRetryingJobId(job.id);
    try {
      const targetsPayload = targets.map((t) => ({
        channelId: t.channel_id,
        ytEnabled: t.yt_enabled,
        ttEnabled: t.tt_enabled,
        igEnabled: t.ig_enabled,
        lang: t.lang || jobLang(job),
        igScheduleAt: t.ig_schedule_at || null,
      }));
      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: job.id,
          platformScope: jobPlatformScope(job),
          targets: targetsPayload,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '재시도 요청에 실패했어요');
      await refreshJobs();
      showToast('실패한 플랫폼 재시도를 시작했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '재시도에 실패했어요');
    } finally {
      setRetryingJobId(null);
    }
  }

  async function handleSyncStats() {
    setIsSyncingStats(true);
    try {
      const res = await fetch('/api/analytics/sync', { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '통계 조회에 실패했어요');
      await refreshJobs();
      if (json.errors?.length) {
        showToast(`일부 채널 조회 오류: ${json.errors[0]}`);
      } else {
        showToast(`유튜브 영상 ${json.syncedVideos}건의 통계를 새로고침했어요`);
      }
    } catch (err) {
      showToast(err instanceof Error ? err.message : '통계 조회에 실패했어요');
    } finally {
      setIsSyncingStats(false);
    }
  }

  function toggleSelectJob(jobId: string) {
    setSelectedJobIds((prev) =>
      prev.includes(jobId) ? prev.filter((id) => id !== jobId) : [...prev, jobId]
    );
  }

  async function handleBatchPublish() {
    if (selectedJobIds.length === 0) return;
    setIsBatchPublishing(true);
    let okCount = 0;
    let failCount = 0;
    try {
      const selectedJobs = selectedJobIds
        .map((id) => jobs.find((j) => j.id === id))
        .filter((j): j is PublishJob => Boolean(j));

      const publishOne = async (job: PublishJob) => {
        const scope = jobPlatformScope(job);
        const lang = jobLang(job);
        const existingTargets = job.targets || [];
        const targetsPayload = (
          existingTargets.length > 0
            ? existingTargets.map((t) => {
                const isDraft = !t.yt_enabled && !t.tt_enabled && !t.ig_enabled;
                const igScheduleAt = t.ig_schedule_at || null;
                const igEnabled = isDraft ? scope === 'instagram' : t.ig_enabled;
                return {
                  channelId: t.channel_id,
                  ytEnabled: isDraft ? scope === 'youtube' || scope === 'all' : t.yt_enabled,
                  ttEnabled: isDraft ? scope === 'tiktok' : t.tt_enabled,
                  igEnabled: igEnabled && Boolean(igScheduleAt),
                  lang: t.lang || lang,
                  igScheduleAt,
                };
              })
            : channels
                .filter((c) => channelLang(c) === lang)
                .map((c) => ({
                  channelId: c.id,
                  ytEnabled: scope === 'youtube' || scope === 'all',
                  ttEnabled: scope === 'tiktok',
                  igEnabled: false,
                  lang,
                  igScheduleAt: null,
                }))
        ).filter((t) => t.ytEnabled || t.ttEnabled || t.igEnabled);

        if (targetsPayload.length === 0) {
          throw new Error('발행 가능한 대상이 없어요');
        }

        const res = await fetch('/api/publish', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            jobId: job.id,
            platformScope: scope,
            targets: targetsPayload,
          }),
        });
        if (!res.ok) throw new Error('publish failed');
      };

      const CONCURRENCY = 3;
      for (let i = 0; i < selectedJobs.length; i += CONCURRENCY) {
        const batch = selectedJobs.slice(i, i + CONCURRENCY);
        const results = await Promise.allSettled(batch.map((job) => publishOne(job)));
        for (const r of results) {
          if (r.status === 'fulfilled') okCount++;
          else failCount++;
        }
      }

      setSelectedJobIds([]);
      await refreshJobs();
      showToast(
        failCount === 0
          ? `${okCount}개 프로젝트 일괄 발행을 시작했어요`
          : `${okCount}개 시작, ${failCount}개 실패했어요`
      );
    } finally {
      setIsBatchPublishing(false);
    }
  }

  async function handleCancelIg(jobId: string, targetId?: string) {
    try {
      const res = await fetch(`/api/jobs/${jobId}/cancel`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(targetId ? { targetId } : {}),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '예약 취소에 실패했어요');
      if (json.job && latestJob?.id === jobId) setLatestJob(json.job);
      await refreshJobs();
      showToast('인스타그램 예약을 취소했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '예약 취소에 실패했어요');
    }
  }

  async function handleDeleteJob(jobId: string) {
    try {
      const res = await fetch(`/api/jobs/${jobId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '삭제에 실패했어요');
      if (activeJobId === jobId) setActiveJobId(null);
      if (latestJob?.id === jobId) setLatestJob(null);
      await refreshJobs();
      showToast('프로젝트를 삭제했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '프로젝트 삭제에 실패했어요');
    }
  }

  async function handleDownloadVideo(jobId: string) {
    try {
      const res = await fetch(`/api/jobs/${jobId}/download`);
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '다운로드 링크를 만들지 못했어요');
      window.open(json.url, '_blank');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '영상 저장에 실패했어요');
    }
  }

  async function handleCreateChannel(e: React.FormEvent) {
    e.preventDefault();
    if (!newChannelName.trim()) {
      showToast('채널 이름을 입력해 주세요');
      return;
    }
    setIsCreatingChannel(true);
    try {
      const res = await fetch('/api/channels', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          name: newChannelName.trim(),
          color: newChannelColor,
          default_lang: newChannelLang,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '채널 추가에 실패했어요');
      setNewChannelName('');
      await refreshStatus();
      showToast('새 채널을 추가했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '채널 추가에 실패했어요');
    } finally {
      setIsCreatingChannel(false);
    }
  }

  async function handleUpdateChannel(
    channelId: string,
    patch: { name?: string; default_lang?: LangKey }
  ) {
    try {
      const res = await fetch(`/api/channels/${channelId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(patch),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '채널 수정에 실패했어요');
      await refreshStatus();
      showToast(patch.default_lang ? '채널 언어를 바꿨어요' : '채널 이름을 바꿨어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '채널 수정에 실패했어요');
    }
  }

  function handleRenameChannel(ch: Channel) {
    const name = window.prompt('새 채널 이름 (예: 국문 채널, English Channel)', ch.name);
    if (name === null || !name.trim() || name.trim() === ch.name) return;
    handleUpdateChannel(ch.id, { name: name.trim() });
  }

  async function handleDeleteChannel(channelId: string) {
    try {
      const res = await fetch(`/api/channels/${channelId}`, { method: 'DELETE' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '채널 삭제에 실패했어요');
      await refreshStatus();
      showToast('채널을 삭제했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '채널 삭제에 실패했어요');
    }
  }

  async function handleDisconnectPlatform(channelId: string, platform: Platform) {
    try {
      const res = await fetch(`/api/channels/${channelId}/disconnect`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ platform }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '연결 해제에 실패했어요');
      await refreshStatus();
      showToast('계정 연결을 해제했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '연결 해제에 실패했어요');
    }
  }

  const activeJobObj = activeJobId ? jobs.find((j) => j.id === activeJobId) || latestJob : null;
  const channelMap = useMemo(() => new Map(channels.map((c) => [c.id, c])), [channels]);
  const connectedDestinations = useMemo(() => buildConnectedDestinations(channels), [channels]);
  const filteredJobs = useMemo(
    () =>
      jobs
        .filter((j) => {
          if (filterDestKey === 'all') return true;
          const [cid, plat] = filterDestKey.split(':');
          return jobMatchesDestination(j, cid, plat as Platform);
        })
        .filter((j) => {
          if (filterStatus === 'all') return true;
          if (filterStatus === 'failed') {
            return j.overall_status === 'failed' || j.overall_status === 'partial';
          }
          return (j.overall_status || 'draft') === filterStatus;
        }),
    [jobs, filterDestKey, filterStatus]
  );
  const statusCounts = useMemo(() => {
    let draft = 0;
    let active = 0;
    let completed = 0;
    let failed = 0;
    for (const j of jobs) {
      const st = j.overall_status || 'draft';
      if (st === 'draft') draft++;
      else if (st === 'active') active++;
      else if (st === 'completed') completed++;
      else if (st === 'failed' || st === 'partial') failed++;
    }
    return { draft, active, completed, failed };
  }, [jobs]);
  const destCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const dest of connectedDestinations) {
      counts.set(
        dest.key,
        jobs.filter((j) => jobMatchesDestination(j, dest.channelId, dest.platform)).length
      );
    }
    return counts;
  }, [jobs, connectedDestinations]);
  const ytTotals = useMemo(
    () =>
      jobs.reduce(
        (acc, j) => {
          if (!j.yt_stats) return acc;
          for (const st of Object.values(j.yt_stats)) {
            acc.views += st.views || 0;
            acc.likes += st.likes || 0;
            acc.syncedCount += 1;
          }
          return acc;
        },
        { views: 0, likes: 0, syncedCount: 0 }
      ),
    [jobs]
  );

  return (
    <div className="min-h-screen">
      {/* Top HIG Glass Header */}
      <header className="sticky top-0 z-30 glass-bar bg-[var(--bg)]/95 border-b border-[var(--border)]">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 h-14 lg:h-16 flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <button
              type="button"
              onClick={() => {
                refreshJobs();
                setView('history');
              }}
              className="text-base font-bold shrink-0"
            >
              자동 발행
            </button>
            <button
              type="button"
              onClick={() => setShowChannelsModal(true)}
              className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-full bg-[var(--secondary)] text-xs font-medium text-[var(--muted)] hover:text-[var(--fg)] transition shrink-0"
            >
              <span className="w-1.5 h-1.5 rounded-full bg-[#00B493]" />
              채널 관리 ({channels.length})
            </button>
          </div>
          <div className="flex items-center gap-2 shrink-0">
            <button
              type="button"
              onClick={resetComposer}
              className={`text-xs font-semibold px-3 py-1.5 rounded-full transition ${
                view === 'composer' && activeJobId === null
                  ? 'bg-[#3182F6] text-white'
                  : 'bg-[#3182F6]/10 text-[#3182F6] hover:bg-[#3182F6]/15'
              }`}
            >
              + 새 영상
            </button>
            <button
              type="button"
              onClick={() => {
                refreshJobs();
                setView('history');
              }}
              className={`text-xs font-semibold px-3 py-1.5 rounded-full transition ${
                view === 'history'
                  ? 'bg-[#3182F6] text-white'
                  : 'bg-[var(--secondary)] text-[var(--fg)] hover:bg-black/[0.08] dark:hover:bg-white/[0.12]'
              }`}
            >
              프로젝트 ({jobs.length})
            </button>
          </div>
        </div>
      </header>

      <main className="w-full max-w-7xl mx-auto px-4 sm:px-6 lg:px-8 pt-6 lg:pt-8 pb-32 lg:pb-12 space-y-6">
        {/* ==================== COMPOSER VIEW ==================== */}
        {view === 'composer' && (
          <section className="space-y-5">
            <div>
              <button
                type="button"
                onClick={() => {
                  refreshJobs();
                  setView('history');
                }}
                className="inline-flex items-center gap-1 text-xs font-semibold text-[var(--muted)] hover:text-[var(--fg)] mb-2 transition"
              >
                ← 프로젝트 보드
              </button>
              <h1 className="text-[26px] font-bold leading-snug tracking-tight">
                영상 언어를 고르고, 그 언어 채널로 발행
              </h1>
              <p className="text-sm text-[var(--muted)] mt-1">
                국문 영상은 국문 채널, 영문 영상은 영문 채널로 올라가요.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
              {/* Left Column: Project Title, Video Upload, Captions */}
              <div className="lg:col-span-7 xl:col-span-8 space-y-5">
                {/* Project Title & Draft Save Bar */}
                <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-4 space-y-3">
                  {connectedDestinations.length > 0 && (
                    <div className="flex flex-wrap items-center justify-between gap-2 pb-2 border-b border-[var(--border)]">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="text-[11px] font-semibold text-[var(--muted)] mr-1">빠른 선택</span>
                        {connectedDestinations.map((dest) => {
                          const active =
                            projectLang === dest.lang &&
                            projectPlatform === dest.platform &&
                            Boolean(channelConfigs[dest.channelId]?.enabled);
                          return (
                            <button
                              key={dest.key}
                              type="button"
                              onClick={() => handleSelectDestinationPreset(dest)}
                              className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-bold transition ${
                                active
                                  ? 'bg-[#3182F6] text-white shadow-sm'
                                  : 'bg-[var(--bg)] border border-[var(--border)] text-[var(--fg)] hover:border-black/20 dark:hover:border-white/20'
                              }`}
                            >
                              <span
                                className="w-2 h-2 rounded-full shrink-0"
                                style={{ backgroundColor: active ? '#FFFFFF' : dest.dotColor }}
                              />
                              {dest.label}
                            </button>
                          );
                        })}
                      </div>
                      <div className="flex items-center gap-1.5 shrink-0">
                        {projectPlatform !== 'all' && (
                          <button
                            type="button"
                            onClick={() => setShowAdvancedScope((v) => !v)}
                            className="px-2.5 py-1.5 rounded-xl text-[11px] font-semibold text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--bg)] transition"
                          >
                            {showAdvancedScope ? '세부 설정 접기' : '세부 설정'}
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={handleSaveDraft}
                          disabled={isSavingDraft}
                          className="px-3.5 py-1.5 rounded-xl bg-[var(--secondary)] text-xs font-semibold hover:opacity-85 transition shrink-0 disabled:opacity-50"
                        >
                          {isSavingDraft ? '저장 중...' : activeJobId ? '초안 업데이트' : '초안 저장'}
                        </button>
                      </div>
                    </div>
                  )}
                  {(connectedDestinations.length === 0 || projectPlatform === 'all' || showAdvancedScope) && (
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex flex-wrap items-center gap-2">
                        {/* Project language (KO / EN) */}
                        <div
                          role="radiogroup"
                          aria-label="영상 언어"
                          className="inline-flex shrink-0 rounded-xl bg-[var(--bg)] border border-[var(--border)] p-0.5"
                        >
                          {(['ko', 'en'] as ProjectLang[]).map((l) => (
                            <button
                              key={l}
                              type="button"
                              role="radio"
                              aria-checked={projectLang === l}
                              onClick={() => handleChangeProjectLang(l)}
                              className={`px-3 py-1.5 rounded-[10px] text-xs font-bold transition ${
                                projectLang === l
                                  ? 'bg-[#3182F6] text-white'
                                  : 'text-[var(--muted)] hover:text-[var(--fg)]'
                              }`}
                            >
                              {LANG_LABEL[l]}
                            </button>
                          ))}
                        </div>
                        {/* Project platform scope (All / YouTube / TikTok / Instagram) */}
                        <div
                          role="radiogroup"
                          aria-label="프로젝트 플랫폼"
                          className="inline-flex shrink-0 rounded-xl bg-[var(--bg)] border border-[var(--border)] p-0.5"
                        >
                          {(['all', 'youtube', 'tiktok', 'instagram'] as PlatformScope[]).map((sc) => (
                            <button
                              key={sc}
                              type="button"
                              role="radio"
                              aria-checked={projectPlatform === sc}
                              onClick={() => handleChangePlatformScope(sc)}
                              className={`px-2.5 py-1.5 rounded-[10px] text-xs font-semibold transition ${
                                projectPlatform === sc
                                  ? 'bg-[var(--fg)] text-[var(--bg)]'
                                  : 'text-[var(--muted)] hover:text-[var(--fg)]'
                              }`}
                            >
                              {PLATFORM_SCOPE_LABEL[sc]}
                            </button>
                          ))}
                        </div>
                      </div>
                      {connectedDestinations.length === 0 && (
                        <button
                          type="button"
                          onClick={handleSaveDraft}
                          disabled={isSavingDraft}
                          className="px-4 py-2 rounded-xl bg-[var(--secondary)] text-xs font-semibold hover:opacity-85 transition shrink-0 disabled:opacity-50"
                        >
                          {isSavingDraft ? '저장 중...' : activeJobId ? '초안 업데이트' : '초안 저장'}
                        </button>
                      )}
                    </div>
                  )}
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder={
                      projectPlatform === 'tiktok'
                        ? '프로젝트 이름 (예: [TT] 99육회본가)'
                        : projectPlatform === 'instagram'
                          ? '프로젝트 이름 (예: [IG] 99육회본가)'
                          : '프로젝트 이름 (예: [YT] 99육회본가)'
                    }
                    className="w-full rounded-xl bg-[var(--bg)] border border-[var(--border)] px-3.5 py-2.5 text-sm font-medium focus:outline-none focus:border-[#3182F6]"
                  />
                </div>

                {/* 1. Video Upload Card */}
                <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-5 lg:p-6">
                  <div className="flex items-center justify-between mb-3">
                    <span className="text-xs font-semibold text-[var(--muted)]">영상 파일</span>
                    <div className="flex items-center gap-2">
                      {!envStatus.r2Configured && (
                        <span className="text-[11px] text-[var(--muted)]">R2 미설정 (테스트 모드)</span>
                      )}
                      {selectedFile && (
                        <button
                          type="button"
                          onClick={() => clearVideo(true)}
                          className="text-xs font-semibold text-[var(--muted)] hover:text-[#F04452]"
                        >
                          제거
                        </button>
                      )}
                    </div>
                  </div>

                  {!selectedFile ? (
                    <label className="block cursor-pointer rounded-2xl border border-dashed border-[var(--border)] bg-[var(--bg)] p-6 text-center hover:border-[#3182F6] transition">
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept="video/*"
                        className="hidden"
                        onChange={handleFileSelect}
                      />
                      <div className="text-sm font-semibold">영상을 선택하세요 (선택 사항)</div>
                      <div className="text-xs text-[var(--muted)] mt-1">
                        MP4 · MOV · R2 직접 업로드 (문구만 저장해도 됩니다)
                      </div>
                    </label>
                  ) : (
                    <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 rounded-2xl bg-[var(--bg)] border border-[var(--border)] px-4 py-3">
                      <div className="min-w-0 flex items-center gap-3">
                        <div className="min-w-0">
                          <div className="text-sm font-semibold truncate">{selectedFile.name}</div>
                          <div className="text-xs text-[var(--muted)]">
                            {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                          </div>
                        </div>
                      </div>
                      <div className="sm:w-56 shrink-0 space-y-1.5">
                        <div className="flex items-center justify-between gap-2">
                          <span
                            className={`text-xs font-semibold ${
                              uploadState === 'done'
                                ? 'text-[#00B493]'
                                : uploadState === 'error'
                                  ? 'text-[#F04452]'
                                  : 'text-[#3182F6]'
                            }`}
                          >
                            {uploadState === 'done'
                              ? '업로드 완료'
                              : uploadState === 'error'
                                ? '업로드 실패'
                                : `업로드 중 ${uploadProgress}%`}
                          </span>
                          <span className="text-[11px] tabular-nums text-[var(--muted)]">
                            {uploadProgress}%
                          </span>
                        </div>
                        <div className="w-full h-1.5 bg-[var(--border)] rounded-full overflow-hidden">
                          <div
                            className={`h-full transition-all duration-150 ${
                              uploadState === 'done'
                                ? 'bg-[#00B493]'
                                : uploadState === 'error'
                                  ? 'bg-[#F04452]'
                                  : 'bg-[#3182F6]'
                            }`}
                            style={{ width: `${uploadProgress}%` }}
                          />
                        </div>
                      </div>
                    </div>
                  )}
                </div>

                {/* 2. Single Caption Card */}
              <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-5">
                <div className="flex flex-wrap items-center justify-between gap-2.5">
                  <h2 className="text-[17px] font-bold tracking-tight">
                    제목 및 본문{' '}
                    <span className="ml-1 align-middle text-[11px] font-bold px-1.5 py-0.5 rounded-md bg-[#3182F6]/10 text-[#3182F6]">
                      {LANG_LABEL[projectLang]}
                    </span>
                  </h2>
                  <div className="flex items-center gap-2">
                    {projectLang === 'en' && (
                      <button
                        type="button"
                        onClick={handleTranslateToEnglish}
                        disabled={isTranslating}
                        title="한글로 적은 문구를 영어로 바꿔요 (보조 기능)"
                        className="px-2 py-1.5 text-[11px] font-medium text-[var(--muted)] hover:text-[#3182F6] transition disabled:opacity-50"
                      >
                        {isTranslating ? '번역 중...' : '한글 → 영문 번역'}
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() =>
                        copyText(
                          `${captionTitle}\n\n${captionBody}`.trim(),
                          '제목과 본문을 복사했어요'
                        )
                      }
                      className="px-3 py-1.5 rounded-full bg-[var(--secondary)] text-xs font-semibold text-[var(--fg)] hover:opacity-80 transition"
                    >
                      전체 복사
                    </button>
                  </div>
                </div>

                  
                    <div className="space-y-4">
                  <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--muted)]">제목</label>
                      <button
                        type="button"
                        onClick={() => copyText(captionTitle, '제목을 복사했어요')}
                        className="text-xs font-semibold text-[#3182F6] py-1 px-2 -mr-2"
                      >
                        제목 복사
                      </button>
                    </div>
                    <input
                      type="text"
                      value={captionTitle}
                      onChange={(e) => setCaptionTitle(e.target.value)}
                      placeholder="제목 입력"
                      className="w-full rounded-xl bg-[var(--bg)] border border-[var(--border)] px-3.5 py-2.5 text-sm font-medium focus:outline-none focus:border-[#3182F6]"
                    />
                  </div>

                      <div className="space-y-1.5">
                    <div className="flex items-center justify-between">
                      <label className="text-xs font-semibold text-[var(--muted)]">본문</label>
                      <button
                        type="button"
                        onClick={() => copyText(captionBody, '본문을 복사했어요')}
                        className="text-xs font-semibold text-[#3182F6] py-1 px-2 -mr-2"
                      >
                        본문 복사
                      </button>
                    </div>
                    <textarea
                      ref={bodyTextareaRef}
                      rows={4}
                      value={captionBody}
                      onChange={(e) => setCaptionBody(e.target.value)}
                      placeholder="본문 및 해시태그 입력"
                      className="w-full rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3.5 text-sm leading-relaxed resize-none overflow-hidden focus:outline-none focus:border-[#3182F6]"
                    />
                  </div>
                </div>
                </div>
              </div>

              {/* Right Sticky Column: Channel Targets ON/OFF + Desktop Publish CTA */} 
              <div className="lg:col-span-5 xl:col-span-4 lg:sticky lg:top-20 space-y-4">
                {/* 3. Channel Targets ON/OFF */}
                <div className="rounded-[24px] bg-[var(--surface)] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_2px_12px_rgba(0,0,0,0.03)] p-5 space-y-4">
                  <div className="flex items-center justify-between gap-2">
                    <div>
                      <div className="text-[17px] font-bold tracking-tight">발행 채널</div>
                      <div className="text-[13px] text-[var(--muted)] mt-0.5">
                        채널마다 올릴 플랫폼을 선택하세요
                      </div>
                    </div>
                    <button
                      type="button"
                      onClick={() => setShowChannelsModal(true)}
                      className="text-[13px] font-semibold text-[#3182F6] hover:opacity-80 shrink-0"
                    >
                      + 채널 관리
                    </button>
                  </div>

                  {channels.length === 0 ? (
                    <div className="rounded-[18px] bg-[#F9FAFB] dark:bg-white/[0.04] p-4 text-[13px] text-[var(--muted)] text-center">
                      채널 정보를 불러오는 중이에요...
                    </div>
                  ) : (
                    <div className="space-y-3 lg:max-h-[calc(100vh-17rem)] lg:overflow-y-auto lg:pr-1">
                      {channels.map((ch, idx) => {
                        const cfg = channelConfigs[ch.id] || defaultConfigForChannel(ch, idx);
                        const existingTarget: PublishTarget | undefined = activeJobObj?.targets?.find(
                          (t) => t.channel_id === ch.id
                        );
                        const ytConn = Boolean(ch.accounts?.youtube);
                        const ttConn = Boolean(ch.accounts?.tiktok);
                        const igConn = Boolean(ch.accounts?.instagram);

                        const allPlatformRows = [
                          {
                            key: 'youtube' as Platform,
                            label: 'YouTube',
                            subLabel: '비공개',
                            checked: cfg.ytEnabled,
                            connected: ytConn,
                            onToggle: () => updateChannelConfig(ch.id, { ytEnabled: !cfg.ytEnabled }),
                          },
                          {
                            key: 'tiktok' as Platform,
                            label: 'TikTok',
                            subLabel: '비공개',
                            checked: cfg.ttEnabled,
                            connected: ttConn,
                            onToggle: () => updateChannelConfig(ch.id, { ttEnabled: !cfg.ttEnabled }),
                          },
                          {
                            key: 'instagram' as Platform,
                            label: 'Instagram',
                            subLabel: '예약',
                            checked: cfg.igEnabled,
                            connected: igConn,
                            onToggle: () => updateChannelConfig(ch.id, { igEnabled: !cfg.igEnabled }),
                          },
                        ];
                        const platformRows =
                          projectPlatform === 'all'
                            ? allPlatformRows
                            : allPlatformRows.filter((r) => r.key === projectPlatform);

                        return (
                          <div
                            key={ch.id}
                            className={`rounded-[18px] bg-[#F9FAFB] dark:bg-white/[0.04] p-4 space-y-3 transition-colors ${
                              cfg.enabled
                                ? 'ring-1 ring-black/[0.06] dark:ring-white/[0.1]'
                                : 'opacity-75'
                            }`}
                          >
                            {/* Channel Header + iOS/Toss Switch Toggle */}
                            <div className="flex items-center justify-between gap-3">
                              <div className="min-w-0 flex items-center gap-2.5">
                                <span
                                  className="w-2.5 h-2.5 rounded-full shrink-0"
                                  style={{ backgroundColor: ch.color || '#3182F6' }}
                                />
                                <span className="text-[15px] font-semibold tracking-tight truncate">
                                  {ch.name}
                                </span>
                                {ch.is_default && (
                                  <span className="text-[11px] font-medium text-[var(--muted)] bg-black/[0.05] dark:bg-white/[0.08] px-1.5 py-0.5 rounded-md shrink-0">
                                    기본
                                  </span>
                                )}
                                <span
                                  className={`text-[11px] font-bold px-1.5 py-0.5 rounded-md shrink-0 ${
                                    channelLang(ch) === projectLang
                                      ? 'bg-[#3182F6]/10 text-[#3182F6]'
                                      : 'bg-black/[0.05] dark:bg-white/[0.08] text-[var(--muted)]'
                                  }`}
                                >
                                  {LANG_LABEL[channelLang(ch)]}
                                </span>
                              </div>

                              <button
                                type="button"
                                role="switch"
                                aria-checked={cfg.enabled}
                                aria-label={`${ch.name} 활성화`}
                                onClick={() => updateChannelConfig(ch.id, { enabled: !cfg.enabled })}
                                className={`relative inline-flex h-[26px] w-[46px] shrink-0 cursor-pointer items-center rounded-full p-[2px] transition-colors duration-200 ${
                                  cfg.enabled
                                    ? 'bg-[#3182F6]'
                                    : 'bg-[#D1D6DB] dark:bg-white/20'
                                }`}
                              >
                                <span
                                  className={`pointer-events-none inline-block h-[22px] w-[22px] rounded-full bg-white shadow-[0_1px_3px_rgba(0,0,0,0.2)] transition-transform duration-200 ${
                                    cfg.enabled ? 'translate-x-[20px]' : 'translate-x-0'
                                  }`}
                                />
                              </button>
                            </div>

                            {cfg.enabled && channelLang(ch) !== projectLang && (
                              <div className="rounded-xl bg-[#FF6B00]/10 text-[#C2410C] dark:text-[#FDBA74] text-[12px] font-medium px-3 py-2">
                                이 영상은 {LANG_LABEL[projectLang]}인데 {LANG_LABEL[channelLang(ch)]} 채널이에요. 맞는지 확인해 주세요.
                              </div>
                            )}

                            {/* Existing target status badges when editing a saved project */}
                            {existingTarget && (
                              <div className="flex flex-wrap items-center gap-2 pt-2 border-t border-black/[0.06] dark:border-white/[0.08] text-xs">
                                {existingTarget.yt_enabled && (
                                  <span className="px-2 py-1 rounded-lg bg-[var(--surface)] border border-black/[0.06] dark:border-white/[0.08]">
                                    YT: <StatusText status={existingTarget.yt_status} />
                                    {existingTarget.yt_error ? ` (${existingTarget.yt_error})` : ''}
                                  </span>
                                )}
                                {existingTarget.tt_enabled && (
                                  <span className="px-2 py-1 rounded-lg bg-[var(--surface)] border border-black/[0.06] dark:border-white/[0.08]">
                                    TT: <StatusText status={existingTarget.tt_status} />
                                    {existingTarget.tt_error ? ` (${existingTarget.tt_error})` : ''}
                                  </span>
                                )}
                                {existingTarget.ig_enabled && (
                                  <span className="px-2 py-1 rounded-lg bg-[var(--surface)] border border-black/[0.06] dark:border-white/[0.08] inline-flex items-center gap-1.5">
                                    IG: <StatusText status={existingTarget.ig_status} />
                                    {existingTarget.ig_status === 'scheduled' && existingTarget.ig_schedule_at
                                      ? ` (${new Date(existingTarget.ig_schedule_at).toLocaleString('ko-KR')})`
                                      : ''}
                                    {existingTarget.ig_error ? ` (${existingTarget.ig_error})` : ''}
                                    {existingTarget.ig_status === 'scheduled' && activeJobObj && (
                                      <button
                                        type="button"
                                        onClick={() => handleCancelIg(activeJobObj.id, existingTarget.id)}
                                        className="text-[#F04452] font-semibold ml-1"
                                      >
                                        예약 취소
                                      </button>
                                    )}
                                  </span>
                                )}
                              </div>
                            )}

                            {/* Per-channel platform rows when enabled */}
                            {cfg.enabled && (
                              <div className="space-y-1 pt-2 border-t border-black/[0.06] dark:border-white/[0.08]">
                      {platformRows.map((row) => (
                                  <div key={row.key}>
                                    <div
                                      onClick={row.onToggle}
                                      className="w-full flex items-center justify-between gap-2 rounded-xl px-2.5 py-2 hover:bg-black/[0.03] dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                                    >
                                      <button
                                        type="button"
                                        role="checkbox"
                                        aria-checked={row.checked}
                                        onClick={(e) => {
                                          e.stopPropagation();
                                          row.onToggle();
                                        }}
                                        className="flex items-center gap-2.5 min-w-0 text-left cursor-pointer"
                                      >
                                        <span
                                          className={`w-5 h-5 rounded-full flex items-center justify-center shrink-0 transition-colors ${
                                            row.checked
                                              ? 'bg-[#3182F6] text-white'
                                              : 'border-[1.5px] border-[#D1D6DB] dark:border-white/25'
                                          }`}
                                        >
                                          {row.checked && (
                                            <svg
                                              viewBox="0 0 12 12"
                                              fill="none"
                                              className="w-3 h-3"
                                              aria-hidden="true"
                                            >
                                              <path
                                                d="M2.5 6.2L4.9 8.6L9.5 3.6"
                                                stroke="currentColor"
                                                strokeWidth="1.8"
                                                strokeLinecap="round"
                                                strokeLinejoin="round"
                                              />
                                            </svg>
                                          )}
                                        </span>
                                        <span className="flex items-baseline gap-1.5 min-w-0">
                                          <span className="text-[14px] font-medium">{row.label}</span>
                                          <span className="text-[12px] text-[var(--muted)]">
                                            {row.subLabel}
                                          </span>
                                        </span>
                                      </button>
                                      {!row.connected && (
                                        <button
                                          type="button"
                                          onClick={(e) => {
                                            e.stopPropagation();
                                            setShowChannelsModal(true);
                                          }}
                                          className="text-[12px] font-semibold text-[#3182F6] bg-[#3182F6]/10 hover:bg-[#3182F6]/15 px-2.5 py-1 rounded-full shrink-0 transition-colors"
                                        >
                                          연결
                                        </button>
                                      )}
                                    </div>

                                    {row.key === 'instagram' && cfg.igEnabled && (
                                      <div className="rounded-xl bg-[var(--surface)] border border-black/[0.06] dark:border-white/[0.08] p-3 mt-1 space-y-2.5">
                                        <div className="text-[11px] font-medium text-[var(--muted)]">
                                          예약 시간
                                        </div>
                                        <div className="flex flex-wrap gap-1.5">
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateChannelConfig(ch.id, {
                                                igScheduleAt: computeQuickSchedule(0, 19),
                                              })
                                            }
                                            className="px-2.5 py-1 rounded-lg bg-[#F2F4F6] dark:bg-white/[0.06] text-[11px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors"
                                          >
                                            오늘 19:00
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateChannelConfig(ch.id, {
                                                igScheduleAt: computeQuickSchedule(1, 12),
                                              })
                                            }
                                            className="px-2.5 py-1 rounded-lg bg-[#F2F4F6] dark:bg-white/[0.06] text-[11px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors"
                                          >
                                            내일 12:00
                                          </button>
                                          <button
                                            type="button"
                                            onClick={() =>
                                              updateChannelConfig(ch.id, {
                                                igScheduleAt: computeQuickSchedule(1, 19),
                                              })
                                            }
                                            className="px-2.5 py-1 rounded-lg bg-[#F2F4F6] dark:bg-white/[0.06] text-[11px] font-medium hover:bg-black/[0.06] dark:hover:bg-white/[0.1] transition-colors"
                                          >
                                            내일 19:00
                                          </button>
                                        </div>

                                        <input
                                          type="datetime-local"
                                          value={cfg.igScheduleAt}
                                          onChange={(e) =>
                                            updateChannelConfig(ch.id, { igScheduleAt: e.target.value })
                                          }
                                          className="w-full rounded-lg bg-[#F9FAFB] dark:bg-white/[0.04] border border-black/[0.06] dark:border-white/[0.08] px-3 py-2 text-xs font-medium focus:outline-none focus:border-[#3182F6]"
                                        />
                                      </div>
                                    )}
                                  </div>
                                ))}
                              </div>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>

                {/* Desktop Inline Publish Summary & CTA Card */}
                <div className="hidden lg:block rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-5 space-y-4">
                  <div className="space-y-1.5 text-xs">
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--muted)]">선택한 채널</span>
                      <span className="font-bold">{enabledChannelEntries.length}개</span>
                    </div>
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--muted)]">발행 플랫폼</span>
                      <span className="font-bold">{selectedPlatformsCount}개</span>
                    </div>
                    {(projectPlatform === 'instagram' ||
                      igScheduledCount > 0 ||
                      enabledChannelEntries.some((entry) => entry.config.igEnabled)) && (
                      <div className="flex items-center justify-between">
                        <span className="text-[var(--muted)]">인스타그램 예약</span>
                        <span className="font-bold">{igScheduledCount}건</span>
                      </div>
                    )}
                  </div>
                  <button
                    type="button"
                    onClick={handleMainCta}
                    disabled={isSubmitting}
                    className="w-full h-[52px] rounded-[16px] bg-[#3182F6] text-white font-semibold text-[15px] hover:opacity-95 active:scale-[0.985] transition disabled:opacity-60"
                  >
                    {isSubmitting ? '처리 중...' : getCtaLabel()}
                  </button>
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== RESULT VIEW ==================== */}
        {view === 'result' && latestJob && (
          <section className="space-y-6">
            <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-3">
              <div className="space-y-1.5">
                <div className="flex items-center gap-2">
                  <span className="text-xs font-semibold text-[#00B493]">접수 완료</span>
                  <OverallStatusBadge status={latestJob.overall_status} />
                </div>
                <h1 className="text-[24px] font-bold leading-snug">
                  {latestJob.project_name || latestJob.video_filename}
                </h1>
                <p className="text-sm text-[var(--muted)]">
                  채널별 업로드 상태가 2.5초마다 자동 갱신돼요.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => openProject(latestJob)}
                  className="px-3.5 py-2 rounded-xl bg-[var(--secondary)] text-xs font-semibold shrink-0"
                >
                  이 프로젝트 이어서 편집/재시도
                </button>
                <button
                  type="button"
                  onClick={resetComposer}
                  className="hidden lg:inline-flex px-4 py-2 rounded-xl bg-[#3182F6] text-white text-xs font-semibold shrink-0"
                >
                  새 영상 올리기
                </button>
              </div>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
              <div className="lg:col-span-7 space-y-3">
                {(latestJob.targets || []).length > 0 ? (
                  (latestJob.targets || []).map((target) => {
                    const ch = channelMap.get(target.channel_id);
                    return (
                      <div
                        key={target.id}
                        className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-5 space-y-3"
                      >
                        <div className="flex items-center gap-2">
                          <span
                            className="w-2.5 h-2.5 rounded-full"
                            style={{ backgroundColor: ch?.color || '#3182F6' }}
                          />
                          <span className="text-sm font-bold">{ch?.name || '채널'}</span>
                        </div>
                        <div className="divide-y divide-[var(--border)]">
                          {target.yt_enabled && (
                            <div className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 gap-3">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold">유튜브 쇼츠</div>
                                <div className="text-xs text-[var(--muted)] truncate">
                                  {target.yt_error || (target.yt_video_id ? `Video ID: ${target.yt_video_id}` : '비공개 업로드')}
                                </div>
                              </div>
                              <StatusText status={target.yt_status} />
                            </div>
                          )}
                          {target.tt_enabled && (
                            <div className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 gap-3">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold">틱톡</div>
                                <div className="text-xs text-[var(--muted)] truncate">
                                  {target.tt_error || '나만 보기(비공개) 업로드'}
                                </div>
                              </div>
                              <StatusText status={target.tt_status} />
                            </div>
                          )}
                          {target.ig_enabled && (
                            <div className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0 gap-3">
                              <div className="min-w-0">
                                <div className="text-sm font-semibold">인스타그램 릴스</div>
                                <div className="text-xs text-[var(--muted)]">
                                  {target.ig_status === 'cancelled'
                                    ? '예약 취소됨'
                                    : target.ig_error
                                      ? target.ig_error
                                      : target.ig_schedule_at
                                        ? `${new Date(target.ig_schedule_at).toLocaleString('ko-KR')} (${target.ig_lang.toUpperCase()})`
                                        : '예약됨'}
                                </div>
                              </div>
                              {target.ig_status === 'scheduled' ? (
                                <button
                                  type="button"
                                  onClick={() => handleCancelIg(latestJob.id, target.id)}
                                  className="text-xs font-semibold text-[#F04452] py-1 px-2 -mr-2 shrink-0"
                                >
                                  예약 취소
                                </button>
                              ) : (
                                <StatusText status={target.ig_status} />
                              )}
                            </div>
                          )}
                        </div>
                      </div>
                    );
                  })
                ) : (
                  <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 text-sm text-[var(--muted)]">
                    초안 상태로 저장되었어요.
                  </div>
                )}
              </div>

              <div className="lg:col-span-5 lg:sticky lg:top-20 rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-4">
                {(() => {
                  const savedTitle =
                    latestJob.captions?.ko?.title ||
                    latestJob.captions?.en?.title ||
                    latestJob.captions?.zh?.title ||
                    '';
                  const savedBody =
                    latestJob.captions?.ko?.body ||
                    latestJob.captions?.en?.body ||
                    latestJob.captions?.zh?.body ||
                    '';
                  return (
                    <>
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-bold">저장된 제목 및 본문</span>
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              `${savedTitle}\n\n${savedBody}`.trim(),
                              '제목과 본문을 복사했어요'
                            )
                          }
                          className="px-3 py-1.5 rounded-full bg-[var(--secondary)] text-xs font-semibold hover:opacity-80 transition"
                        >
                          전체 복사
                        </button>
                      </div>
                      <div className="rounded-2xl bg-[var(--bg)] p-4 space-y-2.5 text-xs">
                        <div className="font-semibold text-sm">{savedTitle || '(제목 없음)'}</div>
                        <div className="text-[var(--muted)] whitespace-pre-line leading-relaxed">
                          {savedBody || '(본문 없음)'}
                        </div>
                      </div>
                    </>
                  );
                })()}
              </div>
            </div>
          </section>
        )}

        {/* ==================== PROJECTS BOARD (HISTORY) ==================== */}
        {view === 'history' && (
          <section className="space-y-5">
            <div className="flex flex-wrap items-start sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2.5">
                  <h1 className="text-[24px] font-bold">프로젝트 보드</h1>
                  {ytTotals.syncedCount > 0 && (
                    <span className="text-xs font-semibold px-2.5 py-1 rounded-full bg-[var(--surface)] border border-[var(--border)] text-[var(--muted)] tabular-nums">
                      유튜브 조회 {ytTotals.views.toLocaleString()} · 좋아요 {ytTotals.likes.toLocaleString()}
                    </span>
                  )}
                </div>
                <p className="text-sm text-[var(--muted)] mt-1">
                  영상별 초안·발행 상태와 채널별 결과를 관리하세요.
                </p>
              </div>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={handleSyncStats}
                  disabled={isSyncingStats}
                  className="inline-flex items-center gap-1 px-3.5 py-2.5 rounded-full bg-[var(--surface)] border border-[var(--border)] text-xs font-semibold hover:border-black/20 dark:hover:border-white/20 transition disabled:opacity-50"
                >
                  {isSyncingStats ? '조회 중...' : '↻ 통계 새로고침'}
                </button>
                <button
                  type="button"
                  onClick={resetComposer}
                  className="inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#3182F6] text-white text-sm font-semibold shadow-sm hover:bg-[#1B64DA] transition active:scale-[0.98]"
                >
                  + 새 영상 만들기
                </button>
              </div>
            </div>

            {selectedJobIds.length > 0 && (
              <div className="rounded-2xl bg-[#3182F6]/10 border border-[#3182F6]/30 px-4 py-2.5 flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold text-[#3182F6]">
                  {selectedJobIds.length}개 프로젝트 선택됨
                </span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setSelectedJobIds([])}
                    className="px-3 py-1.5 rounded-xl text-xs font-semibold text-[var(--muted)] hover:text-[var(--fg)]"
                  >
                    선택 해제
                  </button>
                  <button
                    type="button"
                    onClick={handleBatchPublish}
                    disabled={isBatchPublishing}
                    className="px-4 py-1.5 rounded-xl bg-[#3182F6] text-white text-xs font-semibold hover:bg-[#1B64DA] transition disabled:opacity-50"
                  >
                    {isBatchPublishing ? '발행 중...' : `${selectedJobIds.length}개 일괄 발행하기`}
                  </button>
                </div>
              </div>
            )}

            {/* Compact Status + Unified Filter Toolbar */}
            <div className="space-y-2.5">
              {/* Row 1: Compact Status Chips */}
              <div className="flex flex-wrap items-center gap-1.5">
                {([
                  { key: 'draft' as const, label: '발행 대기', count: statusCounts.draft, dot: 'bg-[#8B95A1]' },
                  { key: 'active' as const, label: '진행·예약', count: statusCounts.active, dot: 'bg-[#3182F6]' },
                  { key: 'completed' as const, label: '완료', count: statusCounts.completed, dot: 'bg-[#00B493]' },
                  { key: 'failed' as const, label: '실패', count: statusCounts.failed, dot: 'bg-[#F04452]' },
                ]).map((s) => (
                  <button
                    key={s.key}
                    type="button"
                    onClick={() => setFilterStatus(filterStatus === s.key ? 'all' : s.key)}
                    className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                      filterStatus === s.key
                        ? 'bg-[var(--fg)] text-[var(--bg)]'
                        : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--fg)] hover:border-black/20 dark:hover:border-white/20'
                    }`}
                  >
                    <span className={`w-1.5 h-1.5 rounded-full ${s.dot}`} />
                    <span>{s.label}</span>
                    <span className="tabular-nums opacity-75">{s.count}</span>
                  </button>
                ))}
                {(filterStatus !== 'all' || filterDestKey !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setFilterStatus('all');
                      setFilterDestKey('all');
                    }}
                    className="ml-auto px-2.5 py-1 text-xs font-semibold text-[#3182F6] hover:underline"
                  >
                    필터 초기화
                  </button>
                )}
              </div>

              {/* Row 2: 1-Click Destination Tabs (KR 유튜브 | EN 유튜브 | EN 틱톡) */}
              <div className="rounded-2xl bg-[var(--surface)] border border-[var(--border)] p-1.5 flex flex-wrap items-center gap-1">
                <button
                  type="button"
                  onClick={() => setFilterDestKey('all')}
                  className={`px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                    filterDestKey === 'all'
                      ? 'bg-[#3182F6] text-white'
                      : 'text-[var(--muted)] hover:text-[var(--fg)] hover:bg-[var(--bg)]'
                  }`}
                >
                  전체 <span className="tabular-nums opacity-75">{jobs.length}</span>
                </button>
                {connectedDestinations.map((dest) => {
                  const count = destCounts.get(dest.key) || 0;
                  const active = filterDestKey === dest.key;
                  return (
                    <button
                      key={dest.key}
                      type="button"
                      onClick={() => setFilterDestKey(dest.key)}
                      className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-xl text-xs font-semibold transition ${
                        active
                          ? 'bg-[var(--fg)] text-[var(--bg)]'
                          : 'text-[var(--fg)] hover:bg-[var(--bg)]'
                      }`}
                    >
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: dest.dotColor }}
                      />
                      <span>{dest.label}</span>
                      <span className="tabular-nums opacity-75">{count}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {filteredJobs.length === 0 ? (
              <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-8 text-center text-sm text-[var(--muted)]">
                조건에 맞는 프로젝트가 없어요.
              </div>
            ) : (
              <>
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredJobs.slice(0, 6).map((job) => {
                  const destBadges = getJobDestinations(job, channelMap);
                  const primaryDest = destBadges[0];
                  const isCompleted = job.overall_status === 'completed';
                  const canRetry =
                    job.overall_status === 'failed' || job.overall_status === 'partial';
                  const targets = job.targets || [];
                  const hasTargetError = targets.some(
                    (t) => Boolean(t.yt_error || t.tt_error || t.ig_error)
                  );
                  const showTargetChips = targets.length > 1 || hasTargetError;
                  return (
                  <div
                    key={job.id}
                    className={`rounded-[22px] border p-5 flex flex-col justify-between h-full gap-4 transition ${
                      isCompleted
                        ? 'bg-[#E5E8EB]/75 dark:bg-white/[0.03] border-black/[0.05] dark:border-white/[0.06] opacity-70 grayscale-[50%] hover:opacity-90'
                        : `bg-[var(--surface)] border-black/[0.06] dark:border-white/[0.08] shadow-[0_2px_12px_rgba(0,0,0,0.03)] ${primaryDest.borderCls}`
                    }`}>
                      <div className="space-y-3">
                        {/* Top Row */}
                        <div className="flex items-center justify-between gap-2">
                          <div className="flex flex-wrap items-center gap-1.5">
                            {!isCompleted && (
                              <input
                                type="checkbox"
                                aria-label="일괄 발행 선택"
                                checked={selectedJobIds.includes(job.id)}
                                onChange={() => toggleSelectJob(job.id)}
                                className="w-4 h-4 rounded accent-[#3182F6] cursor-pointer"
                              />
                            )}
                            <OverallStatusBadge status={job.overall_status} />
                            {destBadges.map((b) => (
                              <span
                                key={b.key}
                                className={`inline-flex items-center gap-1 text-[11px] font-bold px-2 py-0.5 rounded-md ${b.badgeCls}`}
                              >
                                <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: b.dotColor }} />
                                {b.label}
                              </span>
                            ))}
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span className="text-[12px] text-[var(--muted)] tabular-nums">
                              {new Date(job.created_at).toLocaleString('ko-KR', {
                                month: 'numeric',
                                day: 'numeric',
                                hour: '2-digit',
                                minute: '2-digit',
                              })}
                            </span>
                            <button
                              type="button"
                              onClick={() => handleDeleteJob(job.id)}
                              title="삭제"
                              aria-label="삭제"
                              className="p-1.5 -mr-1.5 rounded-lg text-[var(--muted)] hover:text-[#F04452] hover:bg-[#F04452]/10 transition"
                            >
                              <svg
                                className="w-4 h-4"
                                viewBox="0 0 24 24"
                                fill="none"
                                stroke="currentColor"
                                strokeWidth="1.8"
                                strokeLinecap="round"
                                strokeLinejoin="round"
                              >
                                <path d="M3 6h18" />
                                <path d="M8 6V4a1 1 0 0 1 1-1h6a1 1 0 0 1 1 1v2" />
                                <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
                                <path d="M10 11v6" />
                                <path d="M14 11v6" />
                              </svg>
                            </button>
                          </div>
                        </div>

                        {/* Middle Body */}
                        <div>
                          <div className="text-[16px] font-bold leading-snug line-clamp-2">
                            {job.project_name || job.captions?.ko?.title || job.captions?.en?.title || job.captions?.zh?.title || job.video_filename}
                          </div>
                          <div className="text-[13px] text-[var(--muted)] truncate mt-1">
                            {job.video_filename}
                          </div>
                        </div>

                        {/* Per-channel target summary badges (only when multiple targets or errors) */}
                      {showTargetChips && (
                        <div className="flex flex-wrap gap-1.5 mt-3">
                            {targets.map((t) => {
                              const ch = channelMap.get(t.channel_id);
                              return (
                                <div
                                  key={t.id}
                                  className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-black/[0.03] dark:bg-white/[0.05] text-[11px]"
                                >
                                  <span
                                    className="w-2 h-2 rounded-full shrink-0"
                                    style={{ backgroundColor: ch?.color || '#3182F6' }}
                                  />
                                  <span className="font-semibold text-[var(--fg)]">{ch?.name || '채널'}</span>
                                  {!t.yt_enabled && !t.tt_enabled && !t.ig_enabled && (
                                    <span className="text-[var(--muted)]">발행 대기</span>
                                  )}
                                  {t.yt_enabled && (
                                    <span className="text-[var(--muted)]">
                                      YT <StatusText status={t.yt_status} />
                                    </span>
                                  )}
                                  {t.tt_enabled && (
                                    <span className="text-[var(--muted)]">
                                      TT <StatusText status={t.tt_status} />
                                    </span>
                                  )}
                                  {t.ig_enabled && (
                                    <span className="text-[var(--muted)]">
                                      IG <StatusText status={t.ig_status} />
                                    </span>
                                  )}
                              </div>
                            );
                          })}
                        </div>
                      )}

                      {/* YouTube stats & Hindi caption status */}
                      {(() => {
                        const statsEntries = (job.targets || [])
                          .filter((t) => t.yt_video_id && job.yt_stats?.[t.yt_video_id])
                          .map((t) => ({
                            videoId: t.yt_video_id!,
                            st: job.yt_stats![t.yt_video_id!],
                          }));
                        if (statsEntries.length === 0) return null;
                        const first = statsEntries[0];
                        return (
                          <div className="flex flex-wrap items-center justify-between gap-2 pt-2 text-[11px] text-[var(--muted)]">
                            <div className="flex flex-wrap items-center gap-2.5 tabular-nums">
                              <span>👁 {first.st.views.toLocaleString()}</span>
                              <span>♥ {first.st.likes.toLocaleString()}</span>
                              <span>💬 {first.st.comments.toLocaleString()}</span>
                              {first.st.hasHindiCaption === true && (
                                <span className="px-1.5 py-0.5 rounded bg-[#00B493]/15 text-[#00B493] font-semibold">
                                  힌디어 자막 ✓
                                </span>
                              )}
                              {first.st.hasHindiCaption === false && (
                                <span className="px-1.5 py-0.5 rounded bg-[#FF6B00]/15 text-[#FF6B00] font-semibold">
                                  {first.st.hasHindiLoc ? '힌디어 제목만 · 자막 없음' : '힌디어 자막 없음'}
                                </span>
                              )}
                            </div>
                            <a
                              href={`https://studio.youtube.com/video/${first.videoId}/translations`}
                              target="_blank"
                              rel="noreferrer"
                              className="text-[#3182F6] font-semibold hover:underline"
                            >
                              Studio ↗
                            </a>
                          </div>
                        );
                      })()}
                    </div>

                    <div className="pt-3.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openProject(job)}
                          className={`flex-1 h-9 rounded-xl text-[13px] font-semibold transition ${
                            isCompleted
                              ? 'bg-black/[0.06] dark:bg-white/[0.08] text-[var(--muted)] hover:bg-black/[0.1] dark:hover:bg-white/[0.12]'
                              : 'bg-[#3182F6]/10 text-[#3182F6] hover:bg-[#3182F6]/15'
                          }`}
                        >
                          {isCompleted ? '완료됨 · 다시 열기' : '열기 / 이어서 발행'}
                        </button>
                      {canRetry && (
                        <button
                          type="button"
                          onClick={() => handleRetryJob(job)}
                          disabled={retryingJobId === job.id}
                          className="h-9 px-3 rounded-xl bg-[#F04452]/10 text-[#F04452] text-[13px] font-semibold hover:bg-[#F04452]/15 transition shrink-0 disabled:opacity-50"
                        >
                          {retryingJobId === job.id ? '재시도 중...' : '재시도'}
                        </button>
                      )}
                      {job.r2_object_key && (
                          <button
                            type="button"
                            onClick={() => handleDownloadVideo(job.id)}
                            className="h-9 px-3.5 rounded-xl bg-black/[0.04] dark:bg-white/[0.06] text-[13px] font-medium hover:bg-black/[0.08] transition shrink-0"
                          >
                            영상 저장
                          </button>
                        )}
                    </div>
                  </div>
                  );
                })}
              </div>
              {filteredJobs.length > 6 && (
                <div className="space-y-2.5 pt-2">
                  <div className="flex items-center justify-between px-1">
                    <h2 className="text-xs font-bold text-[var(--muted)]">
                      이전 프로젝트 ({filteredJobs.length - 6}건)
                    </h2>
                  </div>
                  {(() => {
                    const tableJobs = filteredJobs.slice(6);
                    const hasPendingTableRows = tableJobs.some((j) => j.overall_status !== 'completed');
                    return (
                  <div className="rounded-[20px] bg-[var(--surface)] border border-[var(--border)] overflow-hidden">
                    <div className="overflow-x-auto">
                      <table className="w-full text-left border-collapse text-xs">
                        <thead>
                          <tr className="border-b border-[var(--border)] text-[11px] font-semibold text-[var(--muted)] bg-black/[0.02] dark:bg-white/[0.02]">
                            {hasPendingTableRows && <th className="py-2.5 pl-3 pr-1 w-7"></th>}
                            <th className={`py-2.5 ${hasPendingTableRows ? 'px-1.5' : 'pl-3 sm:pl-4 pr-1.5'} whitespace-nowrap`}>상태</th>
                            <th className="py-2.5 px-1.5 sm:px-2">프로젝트</th>
                            <th className="py-2.5 px-2 whitespace-nowrap hidden lg:table-cell">통계 · 자막</th>
                            <th className="py-2.5 px-2 whitespace-nowrap hidden sm:table-cell">일시</th>
                            <th className="py-2.5 pl-1.5 pr-3 sm:pr-4 text-right whitespace-nowrap">작업</th>
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[var(--border)]">
                          {tableJobs.map((job) => {
                            const destBadges = getJobDestinations(job, channelMap);
                            const isCompleted = job.overall_status === 'completed';
                            const canRetry =
                              job.overall_status === 'failed' || job.overall_status === 'partial';
                            const ytTarget = (job.targets || []).find((t) => t.yt_video_id);
                            const ytVideoId = ytTarget?.yt_video_id || job.yt_video_id;
                            const firstStat = ytVideoId ? job.yt_stats?.[ytVideoId] : undefined;
                            return (
                              <tr
                                key={job.id}
                                className={`transition hover:bg-black/[0.02] dark:hover:bg-white/[0.03] ${
                                  isCompleted ? 'opacity-65 bg-black/[0.015] dark:bg-white/[0.015]' : ''
                                }`}
                              >
                                {hasPendingTableRows && (
                                  <td className="py-2.5 pl-3 pr-1">
                                    {!isCompleted && (
                                      <input
                                        type="checkbox"
                                        aria-label="일괄 발행 선택"
                                        checked={selectedJobIds.includes(job.id)}
                                        onChange={() => toggleSelectJob(job.id)}
                                        className="w-3.5 h-3.5 rounded accent-[#3182F6] cursor-pointer align-middle"
                                      />
                                    )}
                                  </td>
                                )}
                                <td className={`py-2.5 ${hasPendingTableRows ? 'px-1.5' : 'pl-3 sm:pl-4 pr-1.5'} whitespace-nowrap`}>
                                  <div className="inline-flex flex-wrap items-center gap-1">
                                    <OverallStatusBadge status={job.overall_status} />
                                    {destBadges.map((b) => (
                                      <span
                                        key={b.key}
                                        className={`inline-flex items-center gap-1 text-[10px] font-bold px-1.5 py-0.5 rounded ${b.badgeCls}`}
                                      >
                                        <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: b.dotColor }} />
                                        {b.label}
                                      </span>
                                    ))}
                                  </div>
                                </td>
                                <td className="py-2.5 px-1.5 sm:px-2 max-w-[130px] sm:max-w-[260px]">
                                  <button
                                    type="button"
                                    onClick={() => openProject(job)}
                                    className="font-semibold text-[13px] text-left truncate block w-full hover:text-[#3182F6] transition"
                                  >
                                    {job.project_name ||
                                      job.captions?.ko?.title ||
                                      job.captions?.en?.title ||
                                      job.captions?.zh?.title ||
                                      job.video_filename}
                                  </button>
                                </td>
                                <td className="py-2.5 px-2 whitespace-nowrap hidden lg:table-cell text-[11px] text-[var(--muted)] tabular-nums">
                                  <div className="inline-flex items-center gap-2">
                                    {firstStat ? (
                                      <>
                                        <span>👁 {firstStat.views.toLocaleString()}</span>
                                        <span>♥ {firstStat.likes.toLocaleString()}</span>
                                        {firstStat.hasHindiCaption === true ? (
                                          <span className="text-[#00B493] font-semibold">힌디어 자막 ✓</span>
                                        ) : firstStat.hasHindiCaption === false ? (
                                          <span className="text-[var(--muted)]">힌디어 자막 없음</span>
                                        ) : null}
                                      </>
                                    ) : (
                                      <span>—</span>
                                    )}
                                    {ytVideoId && (
                                      <a
                                        href={`https://studio.youtube.com/video/${ytVideoId}/translations`}
                                        target="_blank"
                                        rel="noreferrer"
                                        className="text-[#3182F6] font-semibold hover:underline"
                                      >
                                        Studio ↗
                                      </a>
                                    )}
                                  </div>
                                </td>
                                <td className="py-2.5 px-2 whitespace-nowrap hidden sm:table-cell text-[11px] text-[var(--muted)] tabular-nums">
                                  {new Date(job.created_at).toLocaleString('ko-KR', {
                                    month: 'numeric',
                                    day: 'numeric',
                                    hour: '2-digit',
                                    minute: '2-digit',
                                  })}
                                </td>
                                <td className="py-2.5 pl-1.5 pr-3 sm:pr-4 whitespace-nowrap text-right">
                                  <div className="inline-flex items-center gap-1 sm:gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openProject(job)}
                                      className={`px-2 sm:px-2.5 py-1 rounded-lg text-[11px] font-semibold transition ${
                                        isCompleted
                                          ? 'bg-black/[0.06] dark:bg-white/[0.08] text-[var(--muted)] hover:bg-black/[0.1]'
                                          : 'bg-[#3182F6]/10 text-[#3182F6] hover:bg-[#3182F6]/15'
                                      }`}
                                    >
                                      {isCompleted ? '열기' : '발행'}
                                    </button>
                                    {canRetry && (
                                      <button
                                        type="button"
                                        onClick={() => handleRetryJob(job)}
                                        disabled={retryingJobId === job.id}
                                        className="px-2 py-1 rounded-lg bg-[#F04452]/10 text-[#F04452] text-[11px] font-semibold"
                                      >
                                        재시도
                                      </button>
                                    )}
                                    {job.r2_object_key && (
                                      <button
                                        type="button"
                                        onClick={() => handleDownloadVideo(job.id)}
                                        className="hidden sm:inline-flex px-2 py-1 rounded-lg bg-black/[0.04] dark:bg-white/[0.06] text-[11px] font-medium hover:bg-black/[0.08]"
                                      >
                                        저장
                                      </button>
                                    )}
                                    <button
                                      type="button"
                                      onClick={() => handleDeleteJob(job.id)}
                                      className="px-1.5 sm:px-2 py-1 rounded-lg text-[11px] text-[var(--muted)] hover:text-[#F04452] hover:bg-[#F04452]/10"
                                    >
                                      삭제
                                    </button>
                                  </div>
                                </td>
                              </tr>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                    );
                  })()}
                </div>
              )}
              </>
            )}
          </section>
        )}
      </main>

      {/* Mobile Bottom Floating Glass CTA */}
      {view !== 'history' && (
        <div className="lg:hidden fixed bottom-0 inset-x-0 z-30 glass-bar bg-[var(--bg)]/85 border-t border-[var(--border)] p-4">
          <div className="max-w-7xl mx-auto">
            <button
              type="button"
              onClick={handleMainCta}
              disabled={isSubmitting}
              className="w-full h-[54px] rounded-[16px] bg-[#3182F6] text-white font-semibold text-[15px] active:scale-[0.985] transition disabled:opacity-60"
            >
              {isSubmitting ? '처리 중...' : getCtaLabel()}
            </button>
          </div>
        </div>
      )}

      {/* Channels & Accounts Modal */}
      {showChannelsModal && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4">
          <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] max-w-2xl w-full max-h-[85vh] overflow-y-auto p-6 space-y-5 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">채널 및 계정 관리</h3>
              <button
                type="button"
                onClick={() => setShowChannelsModal(false)}
                className="text-xs font-semibold text-[var(--muted)]"
              >
                닫기
              </button>
            </div>

            {/* Add New Channel Form */}
            <form
              onSubmit={handleCreateChannel}
              className="rounded-2xl bg-[var(--bg)] border border-[var(--border)] p-4 space-y-3"
            >
              <div className="text-xs font-semibold text-[var(--muted)]">새 채널 추가</div>
              <div className="flex flex-wrap gap-2">
                <input
                  type="text"
                  value={newChannelName}
                  onChange={(e) => setNewChannelName(e.target.value)}
                  placeholder="예: 국문 채널 / English Channel"
                  className="flex-1 min-w-[160px] rounded-xl bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-xs font-medium focus:outline-none focus:border-[#3182F6]"
                />
                <button
                  type="submit"
                  disabled={isCreatingChannel}
                  className="px-4 py-2 rounded-xl bg-[#3182F6] text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                >
                  {isCreatingChannel ? '추가 중...' : '추가'}
                </button>
              </div>
              <div className="flex flex-wrap items-center gap-2">
                <span className="text-[11px] text-[var(--muted)]">색상</span>
                {CHANNEL_COLORS.map((color, cIdx) => (
                  <button
                    key={color}
                    type="button"
                    aria-label={`채널 색상 ${cIdx + 1}`}
                    onClick={() => setNewChannelColor(color)}
                    className={`w-5 h-5 rounded-full transition ${
                      newChannelColor === color ? 'ring-2 ring-offset-2 ring-[#3182F6]' : ''
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[var(--muted)]">언어</span>
                {(['ko', 'en'] as ProjectLang[]).map((l) => (
                  <button
                    key={l}
                    type="button"
                    onClick={() => setNewChannelLang(l)}
                    className={`px-2.5 py-1 rounded-lg text-[11px] font-bold transition ${
                      newChannelLang === l
                        ? 'bg-[#3182F6] text-white'
                        : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--muted)]'
                    }`}
                  >
                    {LANG_LABEL[l]}
                  </button>
                ))}
              </div>
            </form>

            {/* Channel List with Per-Platform Connections */}
            <div className="space-y-3">
              {channels.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-2xl bg-[var(--bg)] border border-[var(--border)] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between gap-2">
                    <div className="flex items-center gap-2 min-w-0">
                      <span
                        className="w-3 h-3 rounded-full shrink-0"
                        style={{ backgroundColor: ch.color || '#3182F6' }}
                      />
                      <span className="text-sm font-bold truncate">{ch.name}</span>
                      {ch.is_default && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--secondary)] text-[var(--muted)] font-semibold shrink-0">
                          기본
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() => handleRenameChannel(ch)}
                        className="text-[11px] font-semibold text-[var(--muted)] hover:text-[#3182F6] shrink-0"
                      >
                        이름 변경
                      </button>
                    </div>
                    <div className="flex items-center gap-2 shrink-0">
                      {/* Channel language */}
                      <div className="inline-flex rounded-lg border border-[var(--border)] p-0.5">
                        {(['ko', 'en'] as ProjectLang[]).map((l) => (
                          <button
                            key={l}
                            type="button"
                            onClick={() =>
                              channelLang(ch) !== l && handleUpdateChannel(ch.id, { default_lang: l })
                            }
                            className={`px-2 py-0.5 rounded-md text-[11px] font-bold transition ${
                              channelLang(ch) === l
                                ? 'bg-[#3182F6] text-white'
                                : 'text-[var(--muted)] hover:text-[var(--fg)]'
                            }`}
                          >
                            {LANG_LABEL[l]}
                          </button>
                        ))}
                      </div>
                      {!ch.is_default && (
                        <button
                          type="button"
                          onClick={() => handleDeleteChannel(ch.id)}
                          className="text-xs font-semibold text-[#F04452]"
                        >
                          채널 삭제
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="divide-y divide-[var(--border)] text-xs">
                    {([
                      { key: 'youtube' as Platform, name: '유튜브', connected: Boolean(ch.accounts?.youtube) },
                      { key: 'tiktok' as Platform, name: '틱톡', connected: Boolean(ch.accounts?.tiktok) },
                      { key: 'instagram' as Platform, name: '인스타그램', connected: Boolean(ch.accounts?.instagram) },
                    ]).map((p) => {
                      const accName = ch.account_names?.[p.key];
                      return (
                        <div key={p.key} className="flex items-center justify-between py-2.5 gap-2">
                          <div className="min-w-0">
                            <div className="font-semibold">{p.name}</div>
                            <div className="text-[11px] text-[var(--muted)] truncate">
                              {p.connected
                                ? accName
                                  ? `연결됨 (${accName})`
                                  : '연결됨'
                                : '연결 필요'}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <a
                              href={`/api/auth/${p.key}?channelId=${ch.id}`}
                              className="px-2.5 py-1.5 rounded-xl bg-[#3182F6]/10 text-[#3182F6] font-semibold"
                            >
                              {p.connected ? '다시 연결' : '연결하기'}
                            </a>
                            {p.connected && (
                              <button
                                type="button"
                                onClick={() => handleDisconnectPlatform(ch.id, p.key)}
                                className="px-2.5 py-1.5 rounded-xl bg-[#F04452]/10 text-[#F04452] font-semibold"
                              >
                                연결 해제
                              </button>
                            )}
                          </div>
                        </div>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}

      

      {/* Toast */}
      {toast && (
        <div className="fixed bottom-24 lg:bottom-8 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-[#191F28] text-white text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}
    </div>
  );
}

function OverallStatusBadge({ status }: { status?: ProjectOverallStatus }) {
  const map: Record<ProjectOverallStatus, { label: string; cls: string }> = {
    draft: { label: '초안', cls: 'bg-[var(--secondary)] text-[var(--muted)]' },
    active: { label: '진행중', cls: 'bg-[#3182F6]/15 text-[#3182F6]' },
    completed: { label: '완료', cls: 'bg-[#00B493]/15 text-[#00B493]' },
    partial: { label: '일부완료', cls: 'bg-[#FF6B00]/15 text-[#FF6B00]' },
    failed: { label: '실패', cls: 'bg-[#F04452]/15 text-[#F04452]' },
  };
  const item = map[status || 'draft'];
  return (
    <span className={`text-[10px] px-2 py-0.5 rounded-full font-bold ${item.cls}`}>
      {item.label}
    </span>
  );
}

function StatusText({ status }: { status: string }) {
  if (status === 'completed' || status === 'published') {
    return <span className="text-xs font-semibold text-[#00B493]">완료</span>;
  }
  if (status === 'failed') {
    return <span className="text-xs font-semibold text-[#F04452]">실패</span>;
  }
  if (status === 'cancelled') {
    return <span className="text-xs font-semibold text-[var(--muted)]">취소됨</span>;
  }
  if (status === 'scheduled') {
    return <span className="text-xs font-semibold text-[#3182F6]">예약됨</span>;
  }
  if (status === 'skipped') {
    return <span className="text-xs font-semibold text-[var(--muted)]">건너뜀</span>;
  }
  return <span className="text-xs font-semibold text-[#3182F6]">진행 중</span>;
                }
