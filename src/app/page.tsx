'use client';

import React, { useEffect, useRef, useState } from 'react';
import type {
  CaptionsMap,
  Channel,
  LangKey,
  Platform,
  ProjectOverallStatus,
  PublishJob,
  PublishTarget,
} from '@/lib/types';

interface ChannelConfig {
  enabled: boolean;
  lang: LangKey;
  ytEnabled: boolean;
  ttEnabled: boolean;
  igEnabled: boolean;
  igLang: LangKey;
  igScheduleAt: string;
}

interface LocalDraftV2 {
  projectName: string;
  captions: CaptionsMap;
  channelConfigs: Record<string, ChannelConfig>;
}

const INITIAL_CAPTIONS: CaptionsMap = {
  ko: { title: '', body: '' },
  zh: { title: '', body: '' },
  en: { title: '', body: '' },
};

const DRAFT_STORAGE_KEY = 'auto_publisher_draft_v2';
const CHANNEL_COLORS = ['#3182F6', '#00B493', '#FF6B00', '#8B5CF6', '#EC4899', '#EF4444'];

const LANG_LABELS: Record<LangKey, string> = {
  ko: '한국어',
  zh: '中文',
  en: 'EN',
};

function defaultConfigForChannel(ch: Channel, index: number): ChannelConfig {
  const isPrimary = ch.is_default || index === 0;
  const defaultLang: LangKey = ch.default_lang || 'ko';
  return {
    enabled: isPrimary,
    lang: defaultLang,
    ytEnabled: true,
    ttEnabled: true,
    igEnabled: false,
    igLang: defaultLang,
    igScheduleAt: '',
  };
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
  const [activeLang, setActiveLang] = useState<LangKey>('ko');
  const [captionLayoutMode, setCaptionLayoutMode] = useState<'tabs' | 'compare'>('tabs');
  const [captions, setCaptions] = useState<CaptionsMap>(INITIAL_CAPTIONS);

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
  const [filterChannelId, setFilterChannelId] = useState<string>('all');

  const [showChannelsModal, setShowChannelsModal] = useState(false);
  const [newChannelName, setNewChannelName] = useState('');
  const [newChannelColor, setNewChannelColor] = useState(CHANNEL_COLORS[0]);
  const [newChannelDefaultLang, setNewChannelDefaultLang] = useState<LangKey>('ko');
  const [isCreatingChannel, setIsCreatingChannel] = useState(false);

  const [showTranslateModal, setShowTranslateModal] = useState(false);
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
        if (parsed.captions?.ko && parsed.captions?.zh && parsed.captions?.en) {
          setCaptions(parsed.captions);
        }
        if (parsed.channelConfigs && typeof parsed.channelConfigs === 'object') {
          const normalized: Record<string, ChannelConfig> = {};
          for (const [cid, cfg] of Object.entries(parsed.channelConfigs)) {
            if (cfg && typeof cfg === 'object') {
              normalized[cid] = {
                ...cfg,
                lang: cfg.lang || cfg.igLang || 'ko',
                igLang: cfg.igLang || cfg.lang || 'ko',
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
    try {
      const payload: LocalDraftV2 = { projectName, captions, channelConfigs };
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // ignore storage quota errors
    }
  }, [activeJobId, projectName, captions, channelConfigs]);

  useEffect(() => {
    autoGrow();
  }, [activeLang, captions, captionLayoutMode]);

  // Poll job statuses while on result view if any target or job is pending/uploading
  useEffect(() => {
    if (view !== 'result' || !latestJob) return;
    const targetBusy = (latestJob.targets || []).some(
      (t) =>
        t.yt_status === 'pending' ||
        t.yt_status === 'uploading' ||
        t.tt_status === 'pending' ||
        t.tt_status === 'uploading'
    );
    const legacyBusy =
      latestJob.yt_status === 'pending' ||
      latestJob.yt_status === 'uploading' ||
      latestJob.tt_status === 'pending' ||
      latestJob.tt_status === 'uploading';
    if (!targetBusy && !legacyBusy) return;

    const interval = setInterval(async () => {
      const res = await fetch('/api/jobs');
      if (!res.ok) return;
      const data = await res.json();
      const list = (data.jobs || []) as PublishJob[];
      setJobs(list);
      const found = list.find((j) => j.id === latestJob.id);
      if (found) setLatestJob(found);
    }, 2500);

    return () => clearInterval(interval);
  }, [view, latestJob]);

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
            next[ch.id] = defaultConfigForChannel(ch, idx);
          } else if (!next[ch.id].lang) {
            next[ch.id] = {
              ...next[ch.id],
              lang: ch.default_lang || next[ch.id].igLang || 'ko',
            };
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
          : { enabled: false, lang: 'ko' as LangKey, ytEnabled: true, ttEnabled: true, igEnabled: false, igLang: 'ko' as LangKey, igScheduleAt: '' });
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

    const anyIgEnabled = Object.values(channelConfigs).some((c) => c.enabled && c.igEnabled);

    try {
      const presignRes = await fetch('/api/upload/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type || 'video/mp4',
          isScheduled: anyIgEnabled,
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

  function updateCaptionForLang(lang: LangKey, field: 'title' | 'body', value: string) {
    setCaptions((prev) => ({
      ...prev,
      [lang]: { ...prev[lang], [field]: value },
    }));
  }

  function updateCaption(field: 'title' | 'body', value: string) {
    updateCaptionForLang(activeLang, field, value);
  }

  async function runAutoTranslate() {
    setShowTranslateModal(false);
    setIsTranslating(true);
    try {
      const res = await fetch('/api/translate', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: captions.ko.title,
          body: captions.ko.body,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '번역에 실패했어요');
      setCaptions((prev) => ({
        ...prev,
        zh: json.zh || prev.zh,
        en: json.en || prev.en,
      }));
      showToast('국문 내용을 기준으로 중문·영문을 채웠어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '번역에 실패했어요');
    } finally {
      setIsTranslating(false);
    }
  }

  function handleTranslateClick() {
    if (captions.zh.title.trim() || captions.zh.body.trim() || captions.en.title.trim() || captions.en.body.trim()) {
      setShowTranslateModal(true);
    } else {
      runAutoTranslate();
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

  function openProject(job: PublishJob) {
    setActiveJobId(job.id);
    setLatestJob(job);
    setProjectName(job.project_name || '');
    setCaptions(job.captions || INITIAL_CAPTIONS);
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

    const nextConfigs: Record<string, ChannelConfig> = {};
    channels.forEach((ch) => {
      const target = (job.targets || []).find((t) => t.channel_id === ch.id);
      if (target) {
        nextConfigs[ch.id] = {
          enabled: true,
          ytEnabled: target.yt_enabled,
          ttEnabled: target.tt_enabled,
          igEnabled: target.ig_enabled,
          lang: target.lang || target.ig_lang || ch.default_lang || 'ko',
          igLang: target.ig_lang || target.lang || ch.default_lang || 'ko',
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
          lang: job.ig_lang || ch.default_lang || 'ko',
          igLang: job.ig_lang || ch.default_lang || 'ko',
          igScheduleAt: job.ig_schedule_at ? toDatetimeLocal(job.ig_schedule_at) : '',
        };
      } else {
        nextConfigs[ch.id] = {
          enabled: false,
          ytEnabled: true,
          ttEnabled: true,
          igEnabled: false,
          lang: ch.default_lang || 'ko',
          igLang: ch.default_lang || 'ko',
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
    setCaptions(INITIAL_CAPTIONS);
    setLatestJob(null);
    const fresh: Record<string, ChannelConfig> = {};
    channels.forEach((ch, idx) => {
      fresh[ch.id] = defaultConfigForChannel(ch, idx);
    });
    setChannelConfigs(fresh);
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
      const payload = {
        project_name: projectName.trim() || null,
        video_filename: selectedFile?.name || '문구_전용_초안.mp4',
        r2_object_key: r2ObjectKey,
        file_size: selectedFile?.size || 0,
        captions,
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
      sum + (config.ytEnabled ? 1 : 0) + (config.ttEnabled ? 1 : 0) + (config.igEnabled ? 1 : 0),
    0
  );
  const igScheduledCount = enabledChannelEntries.filter(({ config }) => config.igEnabled).length;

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
      const existingTarget = activeJobRecord?.targets?.find((t) => t.channel_id === channel.id);
      if (config.igEnabled && existingTarget?.ig_status !== 'published' && !config.igScheduleAt) {
        showToast(`${channel.name} 채널의 인스타그램 예약 시간을 선택해 주세요`);
        return;
      }
    }

    setIsSubmitting(true);
    try {
      const targetsPayload = enabledChannelEntries.map(({ channel, config }) => ({
        channelId: channel.id,
        ytEnabled: config.ytEnabled,
        ttEnabled: config.ttEnabled,
        igEnabled: config.igEnabled,
        lang: config.lang,
        igLang: config.lang,
        igScheduleAt:
          config.igEnabled && config.igScheduleAt
            ? new Date(config.igScheduleAt).toISOString()
            : null,
      }));

      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jobId: activeJobId,
          projectName: projectName.trim() || null,
          videoFilename: selectedFile?.name || '문구_전용_저장.mp4',
          r2ObjectKey,
          fileSize: selectedFile?.size || 0,
          captions,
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
        body: JSON.stringify({ name: newChannelName.trim(), color: newChannelColor, default_lang: newChannelDefaultLang }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '채널 추가에 실패했어요');
      setNewChannelName('');
      setNewChannelDefaultLang('ko');
      await refreshStatus();
      showToast('새 채널을 추가했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '채널 추가에 실패했어요');
    } finally {
      setIsCreatingChannel(false);
    }
  }

  async function handleUpdateChannelDefaultLang(channelId: string, default_lang: LangKey) {
    try {
      const res = await fetch(`/api/channels/${channelId}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ default_lang }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '기본 언어 변경에 실패했어요');
      setChannelConfigs((prev) => {
        const existing = prev[channelId];
        if (!existing) return prev;
        return {
          ...prev,
          [channelId]: {
            ...existing,
            lang: default_lang,
            igLang: default_lang,
          },
        };
      });
      await refreshStatus();
      showToast(`기본 언어를 ${LANG_LABELS[default_lang]}(으)로 변경했어요`);
    } catch (err) {
      showToast(err instanceof Error ? err.message : '기본 언어 변경에 실패했어요');
    }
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

  const zhTitleLen = captions.zh.title.length;
  const activeJobObj = activeJobId ? jobs.find((j) => j.id === activeJobId) || latestJob : null;
  const channelMap = new Map(channels.map((c) => [c.id, c]));
  const filteredJobs =
    filterChannelId === 'all'
      ? jobs
      : jobs.filter((j) => (j.targets || []).some((t) => t.channel_id === filterChannelId));

  return (
    <div className="min-h-screen">
      {/* Top HIG Glass Header */}
      <header className="sticky top-0 z-30 glass-bar bg-[var(--bg)]/80 border-b border-[var(--border)]">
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
                view === 'composer'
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
                영상 하나, 채널별 ON/OFF로 한 번에
              </h1>
              <p className="text-sm text-[var(--muted)] mt-1">
                국·중·영 문구를 준비하고 발행할 채널과 플랫폼만 켜세요.
              </p>
            </div>

            <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 lg:gap-8 items-start">
              {/* Left Column: Project Title, Video Upload, Captions */}
              <div className="lg:col-span-7 xl:col-span-8 space-y-5">
                {/* Project Title & Draft Save Bar */}
                <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-4 flex items-center gap-3">
                  <input
                    type="text"
                    value={projectName}
                    onChange={(e) => setProjectName(e.target.value)}
                    placeholder="프로젝트 이름 (예: 12월 신상 릴스)"
                    className="flex-1 min-w-0 rounded-xl bg-[var(--bg)] border border-[var(--border)] px-3.5 py-2.5 text-sm font-medium focus:outline-none focus:border-[#3182F6]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveDraft}
                    disabled={isSavingDraft}
                    className="px-4 py-2.5 rounded-xl bg-[var(--secondary)] text-xs font-semibold hover:opacity-85 transition shrink-0 disabled:opacity-50"
                  >
                    {isSavingDraft ? '저장 중...' : activeJobId ? '초안 업데이트' : '초안 저장'}
                  </button>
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

                {/* 2. Language Tabs & Captions */}
                <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-5">
                  <div className="flex flex-wrap items-center justify-between gap-2.5">
                    <div className="flex items-center gap-2">
                      {captionLayoutMode === 'tabs' ? (
                        <div className="inline-flex p-1 rounded-full bg-[var(--secondary)]">
                          {(['ko', 'zh', 'en'] as LangKey[]).map((lang) => (
                            <button
                              key={lang}
                              type="button"
                              onClick={() => setActiveLang(lang)}
                              className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
                                activeLang === lang ? 'bg-[#3182F6] text-white' : 'text-[var(--fg)]'
                              }`}
                            >
                              {lang === 'ko' ? '국문' : lang === 'zh' ? '중문' : '영문'}
                            </button>
                          ))}
                        </div>
                      ) : (
                        <span className="text-xs font-semibold text-[var(--muted)]">
                          국문 · 중문 · 영문 한눈에 보기
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setCaptionLayoutMode((prev) => (prev === 'tabs' ? 'compare' : 'tabs'))
                        }
                        className="hidden lg:inline-flex items-center px-3 py-1.5 rounded-full bg-[var(--secondary)] text-xs font-semibold text-[var(--fg)] hover:opacity-85 transition"
                      >
                        {captionLayoutMode === 'compare' ? '탭 보기' : '3단 비교'}
                      </button>
                    </div>
                    <button
                      type="button"
                      onClick={handleTranslateClick}
                      disabled={isTranslating}
                      className="text-xs font-semibold text-[#3182F6] py-1.5 px-2 -mr-2 disabled:opacity-50"
                    >
                      {isTranslating ? '번역 중...' : '국문 기준으로 자동 번역'}
                    </button>
                  </div>

                  {captionLayoutMode === 'compare' ? (
                    <div className="grid grid-cols-1 lg:grid-cols-3 gap-3.5">
                      {(['ko', 'zh', 'en'] as LangKey[]).map((lang) => {
                        const langLabel = lang === 'ko' ? '국문' : lang === 'zh' ? '중문' : '영문';
                        const titleLen = captions[lang].title.length;
                        return (
                          <div
                            key={lang}
                            className="rounded-2xl bg-[var(--bg)] border border-[var(--border)] p-4 space-y-3 flex flex-col"
                          >
                            <div className="flex items-center justify-between gap-2">
                              <div className="flex items-center gap-1.5 min-w-0">
                                <span className="text-xs font-bold">{langLabel}</span>
                                {lang === 'zh' && (
                                  <span
                                    className={`text-[11px] tabular-nums font-medium ${
                                      titleLen > 20 ? 'text-[#F04452] font-bold' : 'text-[#00B493]'
                                    }`}
                                  >
                                    {titleLen}/20
                                  </span>
                                )}
                              </div>
                              <button
                                type="button"
                                onClick={() =>
                                  copyText(
                                    `${captions[lang].title}\n\n${captions[lang].body}`.trim(),
                                    `${langLabel} 제목과 문구를 복사했어요`
                                  )
                                }
                                className="text-[11px] font-semibold text-[#3182F6] shrink-0"
                              >
                                전체 복사
                              </button>
                            </div>

                            <div className="space-y-1">
                              <div className="flex items-center justify-between">
                                <label className="text-[11px] font-semibold text-[var(--muted)]">제목</label>
                                <button
                                  type="button"
                                  onClick={() => copyText(captions[lang].title, '제목을 복사했어요')}
                                  className="text-[11px] font-semibold text-[#3182F6]"
                                >
                                  복사
                                </button>
                              </div>
                              <input
                                type="text"
                                value={captions[lang].title}
                                onChange={(e) => updateCaptionForLang(lang, 'title', e.target.value)}
                                placeholder={`${langLabel} 제목`}
                                className="w-full rounded-xl bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-xs font-medium focus:outline-none focus:border-[#3182F6]"
                              />
                            </div>

                            <div className="space-y-1 flex-1 flex flex-col">
                              <div className="flex items-center justify-between">
                                <label className="text-[11px] font-semibold text-[var(--muted)]">문구</label>
                                <button
                                  type="button"
                                  onClick={() => copyText(captions[lang].body, '문구를 복사했어요')}
                                  className="text-[11px] font-semibold text-[#3182F6]"
                                >
                                  복사
                                </button>
                              </div>
                              <textarea
                                rows={7}
                                value={captions[lang].body}
                                onChange={(e) => updateCaptionForLang(lang, 'body', e.target.value)}
                                placeholder={`${langLabel} 본문과 해시태그`}
                                className="w-full flex-1 rounded-xl bg-[var(--surface)] border border-[var(--border)] p-3 text-xs leading-relaxed resize-y focus:outline-none focus:border-[#3182F6]"
                              />
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  ) : (
                    <div className="space-y-4">
                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <div className="flex items-center gap-2">
                            <label className="text-xs font-semibold text-[var(--muted)]">제목</label>
                            {activeLang === 'zh' && (
                              <span
                                className={`text-xs tabular-nums font-medium ${
                                  zhTitleLen > 20 ? 'text-[#F04452] font-bold' : 'text-[#00B493]'
                                }`}
                              >
                                {zhTitleLen} / 20 (샤오홍슈)
                              </span>
                            )}
                          </div>
                          <button
                            type="button"
                            onClick={() => copyText(captions[activeLang].title, '제목을 복사했어요')}
                            className="text-xs font-semibold text-[#3182F6] py-1 px-2 -mr-2"
                          >
                            제목 복사
                          </button>
                        </div>
                        <input
                          type="text"
                          value={captions[activeLang].title}
                          onChange={(e) => updateCaption('title', e.target.value)}
                          placeholder="제목을 입력하거나 붙여넣으세요"
                          className="w-full rounded-xl bg-[var(--bg)] border border-[var(--border)] px-3.5 py-2.5 text-sm font-medium focus:outline-none focus:border-[#3182F6]"
                        />
                      </div>

                      <div className="space-y-1.5">
                        <div className="flex items-center justify-between">
                          <label className="text-xs font-semibold text-[var(--muted)]">문구</label>
                          <button
                            type="button"
                            onClick={() => copyText(captions[activeLang].body, '문구를 복사했어요')}
                            className="text-xs font-semibold text-[#3182F6] py-1 px-2 -mr-2"
                          >
                            문구 복사
                          </button>
                        </div>
                        <textarea
                          ref={bodyTextareaRef}
                          rows={3}
                          value={captions[activeLang].body}
                          onChange={(e) => {
                            updateCaption('body', e.target.value);
                            autoGrow();
                          }}
                          placeholder="본문과 해시태그를 입력하거나 붙여넣으세요"
                          className="w-full rounded-xl bg-[var(--bg)] border border-[var(--border)] p-3.5 text-sm leading-relaxed resize-none overflow-hidden focus:outline-none focus:border-[#3182F6]"
                        />
                      </div>

                      <div className="pt-1 flex justify-end">
                        <button
                          type="button"
                          onClick={() =>
                            copyText(
                              `${captions[activeLang].title}\n\n${captions[activeLang].body}`.trim(),
                              '제목과 문구를 복사했어요'
                            )
                          }
                          className="px-3.5 py-2 rounded-xl bg-[var(--secondary)] text-xs font-semibold hover:opacity-80 transition"
                        >
                          현재 언어 제목+문구 복사
                        </button>
                      </div>
                    </div>
                  )}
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

                        const platformRows = [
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
                                <div className="flex items-center justify-between gap-2 px-2.5 py-1.5">
                        <span className="text-[13px] font-medium text-[var(--muted)]">
                          발행 언어
                        </span>
                        <div className="inline-flex rounded-lg bg-black/[0.05] dark:bg-white/[0.08] p-0.5">
                          {(['ko', 'zh', 'en'] as LangKey[]).map((l) => (
                            <button
                              key={l}
                              type="button"
                              onClick={() => updateChannelConfig(ch.id, { lang: l, igLang: l })}
                              className={`px-2.5 py-1 rounded-md text-[12px] font-semibold transition-all ${
                                cfg.lang === l
                                  ? 'bg-[var(--surface)] text-[var(--fg)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                                  : 'text-[var(--muted)] hover:text-[var(--fg)]'
                              }`}
                            >
                              {LANG_LABELS[l]}
                            </button>
                          ))}
                        </div>
                      </div>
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
                                          예약 시간 ({LANG_LABELS[cfg.lang]} 캡션)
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
                    <div className="flex items-center justify-between">
                      <span className="text-[var(--muted)]">인스타그램 예약</span>
                      <span className="font-bold">{igScheduledCount}건</span>
                    </div>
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
                      <span className="text-[11px] font-semibold px-2 py-0.5 rounded-md bg-black/[0.05] dark:bg-white/[0.08] text-[var(--muted)]">
                        {LANG_LABELS[target.lang || target.ig_lang || 'ko']}
                      </span>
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
                <div className="text-xs font-semibold text-[var(--muted)]">직접 복붙용 문구</div>
                <div className="space-y-3">
                  {(['ko', 'zh', 'en'] as LangKey[]).map((k) => (
                    <div key={k} className="rounded-2xl bg-[var(--bg)] p-4 space-y-2.5 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="font-bold text-sm">
                          {k === 'ko' ? '국문' : k === 'zh' ? '중문' : '영문'}
                        </span>
                        <div className="flex gap-3">
                          <button
                            type="button"
                            onClick={() => copyText(latestJob.captions[k].title, '제목을 복사했어요')}
                            className="text-[#3182F6] font-semibold"
                          >
                            제목 복사
                          </button>
                          <button
                            type="button"
                            onClick={() => copyText(latestJob.captions[k].body, '문구를 복사했어요')}
                            className="text-[#3182F6] font-semibold"
                          >
                            문구 복사
                          </button>
                          <button
                            type="button"
                            onClick={() =>
                              copyText(
                                `${latestJob.captions[k].title}\n\n${latestJob.captions[k].body}`.trim(),
                                '제목과 문구를 복사했어요'
                              )
                            }
                            className="font-semibold"
                          >
                            전체 복사
                          </button>
                        </div>
                      </div>
                      <div className="font-semibold">{latestJob.captions[k].title || '(제목 없음)'}</div>
                      <div className="text-[var(--muted)] whitespace-pre-line leading-relaxed">
                        {latestJob.captions[k].body || '(문구 없음)'}
                      </div>
                    </div>
                  ))}
                </div>
              </div>
            </div>
          </section>
        )}

        {/* ==================== PROJECTS BOARD (HISTORY) ==================== */}
        {view === 'history' && (
          <section className="space-y-5">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-[24px] font-bold">프로젝트 보드</h1>
                <p className="text-sm text-[var(--muted)] mt-1">
                  영상별 초안·발행 상태와 채널별 결과를 관리하세요.
                </p>
              </div>
              <button
                type="button"
                onClick={resetComposer}
                className="shrink-0 inline-flex items-center gap-1.5 px-4 py-2.5 rounded-full bg-[#3182F6] text-white text-sm font-semibold shadow-sm hover:bg-[#1B64DA] transition active:scale-[0.98]"
              >
                + 새 영상 만들기
              </button>
            </div>

            {/* Channel filter pills */}
            <div className="flex flex-wrap gap-2">
              <button
                type="button"
                onClick={() => setFilterChannelId('all')}
                className={`px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                  filterChannelId === 'all'
                    ? 'bg-[#3182F6] text-white'
                    : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--fg)]'
                }`}
              >
                전체 ({jobs.length})
              </button>
              {channels.map((ch) => (
                <button
                  key={ch.id}
                  type="button"
                  onClick={() => setFilterChannelId(ch.id)}
                  className={`inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs font-semibold transition ${
                    filterChannelId === ch.id
                      ? 'bg-[#3182F6] text-white'
                      : 'bg-[var(--surface)] border border-[var(--border)] text-[var(--fg)]'
                  }`}
                >
                  <span
                    className="w-2 h-2 rounded-full"
                    style={{ backgroundColor: ch.color || '#3182F6' }}
                  />
                  {ch.name}
                </button>
              ))}
            </div>

            {filteredJobs.length === 0 ? (
              <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-8 text-center text-sm text-[var(--muted)]">
                조건에 맞는 프로젝트가 없어요.
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
                {filteredJobs.map((job) => (
                  <div
                    key={job.id}
                    className="rounded-[22px] bg-[var(--surface)] border border-black/[0.06] dark:border-white/[0.08] shadow-[0_2px_12px_rgba(0,0,0,0.03)] p-5 flex flex-col justify-between h-full gap-4">
                      <div className="space-y-3">
                        {/* Top Row */}
                        <div className="flex items-center justify-between gap-2">
                          <OverallStatusBadge status={job.overall_status} />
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
                            {job.project_name || job.captions.ko.title || job.video_filename}
                          </div>
                          <div className="text-[13px] text-[var(--muted)] truncate mt-1">
                            {job.video_filename}
                          </div>
                        </div>

                        {/* Per-channel target summary badges */}
                      {(job.targets || []).length > 0 && (
                        <div className="flex flex-wrap gap-1.5 mt-3">
                            {(job.targets || []).map((t) => {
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
                                  <span className="text-[10px] font-medium text-[var(--muted)]">
                                    {LANG_LABELS[t.lang || t.ig_lang || 'ko']}
                                  </span>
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
                    </div>

                    <div className="pt-3.5 border-t border-black/[0.06] dark:border-white/[0.08] flex items-center justify-between gap-2">
                        <button
                          type="button"
                          onClick={() => openProject(job)}
                          className="flex-1 h-9 rounded-xl bg-[#3182F6]/10 text-[#3182F6] text-[13px] font-semibold hover:bg-[#3182F6]/15 transition"
                        >
                          열기 / 이어서 발행
                        </button>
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
                ))}
              </div>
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
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newChannelName}
                  onChange={(e) => setNewChannelName(e.target.value)}
                  placeholder="예: 브랜드 B 공식 채널"
                  className="flex-1 rounded-xl bg-[var(--surface)] border border-[var(--border)] px-3 py-2 text-xs font-medium focus:outline-none focus:border-[#3182F6]"
                />
                <button
                  type="submit"
                  disabled={isCreatingChannel}
                  className="px-4 py-2 rounded-xl bg-[#3182F6] text-white text-xs font-semibold disabled:opacity-50 shrink-0"
                >
                  {isCreatingChannel ? '추가 중...' : '추가'}
                </button>
              </div>
              <div className="flex items-center gap-2">
                <span className="text-[11px] text-[var(--muted)]">색상</span>
                {CHANNEL_COLORS.map((color) => (
                  <button
                    key={color}
                    type="button"
                    onClick={() => setNewChannelColor(color)}
                    className={`w-5 h-5 rounded-full transition ${
                      newChannelColor === color ? 'ring-2 ring-offset-2 ring-[#3182F6]' : ''
                    }`}
                    style={{ backgroundColor: color }}
                  />
                ))}
              </div>
            <div className="flex items-center justify-between gap-2 pt-1">
                <span className="text-[11px] text-[var(--muted)]">기본 발행 언어</span>
                <div className="inline-flex rounded-lg bg-black/[0.05] dark:bg-white/[0.08] p-0.5">
                  {(['ko', 'zh', 'en'] as LangKey[]).map((l) => (
                    <button
                      key={l}
                      type="button"
                      onClick={() => setNewChannelDefaultLang(l)}
                      className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                        newChannelDefaultLang === l
                          ? 'bg-[var(--surface)] text-[var(--fg)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                          : 'text-[var(--muted)] hover:text-[var(--fg)]'
                      }`}
                    >
                      {LANG_LABELS[l]}
                    </button>
                  ))}
                </div>
              </div>
            </form>

            {/* Channel List with Per-Platform Connections */}
            <div className="space-y-3">
              {channels.map((ch) => (
                <div
                  key={ch.id}
                  className="rounded-2xl bg-[var(--bg)] border border-[var(--border)] p-4 space-y-3"
                >
                  <div className="flex items-center justify-between">
                    <div className="flex items-center gap-2">
                      <span
                        className="w-3 h-3 rounded-full"
                        style={{ backgroundColor: ch.color || '#3182F6' }}
                      />
                      <span className="text-sm font-bold">{ch.name}</span>
                      {ch.is_default && (
                        <span className="text-[10px] px-1.5 py-0.5 rounded bg-[var(--secondary)] text-[var(--muted)] font-semibold">
                          기본
                        </span>
                      )}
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

                  <div className="flex items-center justify-between gap-2">
                    <span className="text-[11px] font-medium text-[var(--muted)]">기본 언어</span>
                    <div className="inline-flex rounded-lg bg-black/[0.05] dark:bg-white/[0.08] p-0.5">
                      {(['ko', 'zh', 'en'] as LangKey[]).map((l) => {
                        const currentDefault = ch.default_lang || 'ko';
                        return (
                          <button
                            key={l}
                            type="button"
                            onClick={() => handleUpdateChannelDefaultLang(ch.id, l)}
                            className={`px-2.5 py-1 rounded-md text-[11px] font-semibold transition-all ${
                              currentDefault === l
                                ? 'bg-[var(--surface)] text-[var(--fg)] shadow-[0_1px_2px_rgba(0,0,0,0.08)]'
                                : 'text-[var(--muted)] hover:text-[var(--fg)]'
                            }`}
                          >
                            {LANG_LABELS[l]}
                          </button>
                        );
                      })}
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

      {/* Translate Overwrite Confirm Modal */}
      {showTranslateModal && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4">
          <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] max-w-sm w-full p-6 space-y-4 shadow-2xl">
            <div className="space-y-1.5">
              <h3 className="text-lg font-bold">중문과 영문을 덮어쓸까요</h3>
              <p className="text-sm text-[var(--muted)] leading-relaxed">
                이미 입력된 중문·영문 내용이 있어요. 국문 기준으로 새로 번역해 채울까요?
              </p>
            </div>
            <div className="flex gap-2.5 pt-1">
              <button
                type="button"
                onClick={() => setShowTranslateModal(false)}
                className="flex-1 h-12 rounded-[16px] bg-[var(--secondary)] font-semibold text-sm"
              >
                취소
              </button>
              <button
                type="button"
                onClick={runAutoTranslate}
                className="flex-1 h-12 rounded-[16px] bg-[#3182F6] text-white font-semibold text-sm"
              >
                새로 채우기
              </button>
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

function PlatformBadge({
  label,
  connected,
  accountName,
}: {
  label: string;
  connected: boolean;
  accountName?: string | null;
}) {
  return (
    <span
      title={accountName || undefined}
      className={`text-[10px] px-1.5 py-0.5 rounded font-semibold ${
        connected
          ? 'bg-[#00B493]/15 text-[#00B493]'
          : 'bg-[var(--secondary)] text-[var(--muted)]'
      }`}
    >
      {label}
      {connected && accountName ? ` · ${accountName}` : connected ? ' ✓' : ''}
    </span>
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
