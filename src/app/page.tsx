'use client';

import React, { useEffect, useRef, useState } from 'react';
import type { CaptionsMap, LangKey, PublishJob, SocialAccountStatus } from '@/lib/types';

const INITIAL_CAPTIONS: CaptionsMap = {
  ko: { title: '', body: '' },
  zh: { title: '', body: '' },
  en: { title: '', body: '' },
};

const DRAFT_STORAGE_KEY = 'auto_publisher_draft_v1';

export default function HomePage() {
  const [activeLang, setActiveLang] = useState<LangKey>('ko');
  const [captions, setCaptions] = useState<CaptionsMap>(INITIAL_CAPTIONS);

  const [selectedFile, setSelectedFile] = useState<{ name: string; size: number } | null>(null);
  const [r2ObjectKey, setR2ObjectKey] = useState<string | null>(null);
  const [uploadProgress, setUploadProgress] = useState<number>(0);
  const [uploadState, setUploadState] = useState<'idle' | 'uploading' | 'done' | 'error'>('idle');
  const xhrRef = useRef<XMLHttpRequest | null>(null);
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const bodyTextareaRef = useRef<HTMLTextAreaElement | null>(null);

  const [ytEnabled, setYtEnabled] = useState(true);
  const [ttEnabled, setTtEnabled] = useState(true);
  const [igEnabled, setIgEnabled] = useState(false);
  const [igLang, setIgLang] = useState<LangKey>('ko');
  const [igScheduleTime, setIgScheduleTime] = useState('');

  const [accounts, setAccounts] = useState<SocialAccountStatus>({
    youtube: false,
    tiktok: false,
    instagram: false,
  });
  const [jobs, setJobs] = useState<PublishJob[]>([]);
  const [latestJob, setLatestJob] = useState<PublishJob | null>(null);

  const [view, setView] = useState<'composer' | 'result' | 'history'>('composer');
  const [showAccountsModal, setShowAccountsModal] = useState(false);
  const [showTranslateModal, setShowTranslateModal] = useState(false);
  const [isTranslating, setIsTranslating] = useState(false);
  const [isSubmitting, setIsSubmitting] = useState(false);

  const [toast, setToast] = useState<string | null>(null);
  const toastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const showToast = (msg: string) => {
    setToast(msg);
    if (toastTimerRef.current) clearTimeout(toastTimerRef.current);
    toastTimerRef.current = setTimeout(() => setToast(null), 2200);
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
        const parsed = JSON.parse(saved) as CaptionsMap;
        if (parsed.ko && parsed.zh && parsed.en) setCaptions(parsed);
      }
    } catch {
      // ignore invalid draft
    }
    refreshStatus();
    refreshJobs();
  }, []);

  useEffect(() => {
    try {
      localStorage.setItem(DRAFT_STORAGE_KEY, JSON.stringify(captions));
    } catch {
      // ignore storage quota errors
    }
  }, [captions]);

  useEffect(() => {
    autoGrow();
  }, [activeLang, captions]);

  // Poll job statuses while on result view if any upload is pending/uploading
  useEffect(() => {
    if (view !== 'result' || !latestJob) return;
    const needsPoll =
      latestJob.yt_status === 'pending' ||
      latestJob.yt_status === 'uploading' ||
      latestJob.tt_status === 'pending' ||
      latestJob.tt_status === 'uploading';
    if (!needsPoll) return;

    const interval = setInterval(async () => {
      const res = await fetch('/api/jobs');
      if (!res.ok) return;
      const data = await res.json();
      setJobs(data.jobs || []);
      const found = (data.jobs as PublishJob[])?.find((j) => j.id === latestJob.id);
      if (found) setLatestJob(found);
    }, 2500);

    return () => clearInterval(interval);
  }, [view, latestJob]);

  async function refreshStatus() {
    try {
      const res = await fetch('/api/status');
      if (res.ok) {
        const data = await res.json();
        setAccounts(data.accounts);
      }
    } catch {
      // ignore
    }
  }

  async function refreshJobs() {
    try {
      const res = await fetch('/api/jobs');
      if (res.ok) {
        const data = await res.json();
        setJobs(data.jobs || []);
      }
    } catch {
      // ignore
    }
  }

  function setQuickTime(addDays: number, hour: number) {
    const d = new Date();
    d.setDate(d.getDate() + addDays);
    d.setHours(hour, 0, 0, 0);
    if (d.getTime() < Date.now() + 120_000) {
      d.setDate(d.getDate() + 1);
    }
    const pad = (n: number) => String(n).padStart(2, '0');
    setIgScheduleTime(
      `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}T${pad(d.getHours())}:${pad(d.getMinutes())}`
    );
  }

  async function handleFileSelect(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;

    setSelectedFile({ name: file.name, size: file.size });
    setUploadState('uploading');
    setUploadProgress(0);

    try {
      const presignRes = await fetch('/api/upload/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename: file.name,
          contentType: file.type || 'video/mp4',
          isScheduled: igEnabled,
        }),
      });
      const presignJson = await presignRes.json();
      if (!presignRes.ok) throw new Error(presignJson.error || '업로드 URL 발급 실패');

      setR2ObjectKey(presignJson.objectKey);

      if (presignJson.mode === 'demo' || !presignJson.uploadUrl) {
        // Demo progress when R2 env vars aren't configured yet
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

      setUploadProgress(100);
      setUploadState('done');
    } catch (err) {
      setUploadState('error');
      showToast(err instanceof Error ? err.message : '업로드에 실패했어요');
    }
  }

  async function clearVideo() {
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
    if (keyToDelete) {
      fetch('/api/upload/delete', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ objectKey: keyToDelete }),
      }).catch(() => {});
    }
  }

  function updateCaption(field: 'title' | 'body', value: string) {
    setCaptions((prev) => ({
      ...prev,
      [activeLang]: { ...prev[activeLang], [field]: value },
    }));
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

  function getCtaLabel(): string {
    if (view === 'result') return '새 영상 올리기';
    if (uploadState === 'uploading') return `영상 업로드 중 (${uploadProgress}%)`;
    if ((ytEnabled || ttEnabled) && igEnabled) return '비공개 업로드 및 릴스 예약';
    if (ytEnabled || ttEnabled) return '비공개로 올리기';
    if (igEnabled) return '인스타 릴스 예약하기';
    return '대기함에 저장하고 복사하기';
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
    if (igEnabled && !igScheduleTime) {
      showToast('인스타그램 예약 날짜와 시간을 선택해 주세요');
      return;
    }

    setIsSubmitting(true);
    try {
      const res = await fetch('/api/publish', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          videoFilename: selectedFile?.name || '문구_전용_저장.mp4',
          r2ObjectKey,
          fileSize: selectedFile?.size || 0,
          captions,
          ytEnabled: Boolean(selectedFile) && ytEnabled,
          ttEnabled: Boolean(selectedFile) && ttEnabled,
          igEnabled: Boolean(selectedFile) && igEnabled,
          igLang,
          igScheduleAt: igEnabled && igScheduleTime ? new Date(igScheduleTime).toISOString() : null,
        }),
      });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '요청에 실패했어요');

      setLatestJob(json.job);
      await refreshJobs();
      setView('result');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '발행 요청에 실패했어요');
    } finally {
      setIsSubmitting(false);
    }
  }

  async function handleCancelIg(jobId: string) {
    try {
      const res = await fetch(`/api/jobs/${jobId}/cancel`, { method: 'POST' });
      const json = await res.json();
      if (!res.ok) throw new Error(json.error || '예약 취소에 실패했어요');
      if (latestJob?.id === jobId) setLatestJob(json.job);
      await refreshJobs();
      showToast('인스타그램 예약을 취소했어요');
    } catch (err) {
      showToast(err instanceof Error ? err.message : '예약 취소에 실패했어요');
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

  function resetComposer() {
    clearVideo();
    setCaptions(INITIAL_CAPTIONS);
    localStorage.removeItem(DRAFT_STORAGE_KEY);
    setLatestJob(null);
    setView('composer');
    showToast('입력 내용을 초기화했어요');
  }

  const zhTitleLen = captions.zh.title.length;
  const connectedCount = [accounts.youtube, accounts.tiktok, accounts.instagram].filter(Boolean).length;

  return (
    <div className="min-h-screen">
      {/* Top HIG Glass Header */}
      <header className="sticky top-0 z-30 glass-bar bg-[var(--bg)]/80 border-b border-[var(--border)]">
        <div className="max-w-2xl mx-auto px-5 h-14 flex items-center justify-between">
          <div className="flex items-center gap-3">
            <button onClick={() => setView('composer')} className="text-base font-bold">
              자동 발행
            </button>
            <button
              onClick={() => setShowAccountsModal(true)}
              className="text-xs text-[var(--muted)] hover:text-[var(--fg)] py-1 px-2 rounded-full bg-[var(--secondary)]/60"
            >
              계정 연결 {connectedCount}/3
            </button>
          </div>
          <div className="flex items-center gap-3">
            <button
              onClick={resetComposer}
              className="text-xs text-[var(--muted)] hover:text-[var(--fg)] py-1.5 px-2"
            >
              초기화
            </button>
            <button
              onClick={() => setView(view === 'history' ? (latestJob ? 'result' : 'composer') : 'history')}
              className="px-3.5 py-1.5 rounded-full text-xs font-semibold bg-[var(--secondary)] hover:opacity-80 transition"
            >
              대기함 <span className="text-[#3182F6] ml-0.5 tabular-nums">{jobs.length}</span>
            </button>
          </div>
        </div>
      </header>

      <main className="max-w-2xl mx-auto px-5 pt-8">
        {/* ==================== COMPOSER ==================== */}
        {view === 'composer' && (
          <section className="space-y-6">
            <div className="space-y-1.5">
              <h1 className="text-[26px] font-bold leading-snug">영상 올리고 문구 정리하기</h1>
              <p className="text-sm text-[var(--muted)]">
                유튜브와 틱톡은 비공개로 올라가고, 국문·중문·영문 문구는 바로 복사할 수 있어요.
              </p>
            </div>

            {/* 1. Video Upload */}
            <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-4">
              <div className="flex items-center justify-between">
                <span className="text-sm font-semibold">영상 파일</span>
                <span className="text-xs text-[var(--muted)]">MP4 · MOV · 9:16 권장</span>
              </div>

              <input
                ref={fileInputRef}
                type="file"
                accept="video/mp4,video/quicktime"
                onChange={handleFileSelect}
                className="hidden"
              />

              {!selectedFile ? (
                <div
                  onClick={() => fileInputRef.current?.click()}
                  className="rounded-2xl bg-[var(--bg)] p-7 text-center space-y-1.5 cursor-pointer hover:opacity-85 transition"
                >
                  <div className="text-sm font-semibold">눌러서 영상 선택하기</div>
                  <div className="text-xs text-[var(--muted)]">선택 즉시 백그라운드로 올라가요</div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div className="flex items-center justify-between">
                    <div>
                      <div className="text-sm font-semibold">{selectedFile.name}</div>
                      <div className="text-xs text-[var(--muted)] mt-0.5">
                        {(selectedFile.size / (1024 * 1024)).toFixed(1)} MB
                      </div>
                    </div>
                    <button
                      onClick={clearVideo}
                      className="text-xs text-[var(--muted)] hover:text-[#F04452] py-1.5 px-2 -mr-2"
                    >
                      제거
                    </button>
                  </div>
                  <div className="space-y-1.5">
                    <div className="flex justify-between text-xs">
                      <span
                        className={`font-medium ${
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
                          : '업로드 중'}
                      </span>
                      <span className="font-medium tabular-nums">{uploadProgress}%</span>
                    </div>
                    <div className="w-full h-1 bg-[var(--border)] rounded-full overflow-hidden">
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

            {/* 2. Language Tabs */}
            <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-5">
              <div className="flex flex-wrap items-center justify-between gap-2.5">
                <div className="inline-flex p-1 rounded-full bg-[var(--secondary)]">
                  {(['ko', 'zh', 'en'] as LangKey[]).map((lang) => (
                    <button
                      key={lang}
                      onClick={() => setActiveLang(lang)}
                      className={`px-4 py-1.5 rounded-full text-xs font-semibold transition ${
                        activeLang === lang ? 'bg-[#3182F6] text-white' : 'text-[var(--fg)]'
                      }`}
                    >
                      {lang === 'ko' ? '국문' : lang === 'zh' ? '중문' : '영문'}
                    </button>
                  ))}
                </div>
                <button
                  onClick={handleTranslateClick}
                  disabled={isTranslating}
                  className="text-xs font-semibold text-[#3182F6] py-1.5 px-2 -mr-2 disabled:opacity-50"
                >
                  {isTranslating ? '번역 중...' : '국문 기준으로 번역 채우기'}
                </button>
              </div>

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
                          {zhTitleLen} / 20
                        </span>
                      )}
                    </div>
                    <button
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
            </div>

            {/* 3. Upload Targets */}
            <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-4">
              <div className="text-xs font-semibold text-[var(--muted)]">업로드 설정</div>

              <label className="flex items-center justify-between py-1 cursor-pointer">
                <div>
                  <div className="text-sm font-semibold">유튜브 쇼츠</div>
                  <div className="text-xs text-[var(--muted)]">
                    국문 기본 · 중문/영문 다국어 함께 비공개 업로드
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={ytEnabled}
                  onChange={(e) => setYtEnabled(e.target.checked)}
                  className="w-5 h-5 accent-[#3182F6]"
                />
              </label>

              <label className="flex items-center justify-between py-1 cursor-pointer border-t border-[var(--border)] pt-3">
                <div>
                  <div className="text-sm font-semibold">틱톡</div>
                  <div className="text-xs text-[var(--muted)]">
                    나만 보기(비공개)로 국문 문구와 함께 업로드
                  </div>
                </div>
                <input
                  type="checkbox"
                  checked={ttEnabled}
                  onChange={(e) => setTtEnabled(e.target.checked)}
                  className="w-5 h-5 accent-[#3182F6]"
                />
              </label>

              <div className="border-t border-[var(--border)] pt-3 space-y-3">
                <label className="flex items-center justify-between py-1 cursor-pointer">
                  <div>
                    <div className="text-sm font-semibold">인스타그램 릴스 예약</div>
                    <div className="text-xs text-[var(--muted)]">
                      지정 시간에 서버가 자동 게시 (그 전까지 대기함에서 취소 가능)
                    </div>
                  </div>
                  <input
                    type="checkbox"
                    checked={igEnabled}
                    onChange={(e) => {
                      const next = e.target.checked;
                      setIgEnabled(next);
                      if (next && !igScheduleTime) setQuickTime(0, 19);
                    }}
                    className="w-5 h-5 accent-[#3182F6]"
                  />
                </label>

                {igEnabled && (
                  <div className="space-y-3 rounded-2xl bg-[var(--bg)] p-4">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-semibold text-[var(--muted)]">업로드 언어</span>
                      <div className="inline-flex gap-1.5">
                        {(['ko', 'en', 'zh'] as LangKey[]).map((l) => (
                          <button
                            key={l}
                            type="button"
                            onClick={() => setIgLang(l)}
                            className={`px-2.5 py-1 rounded-lg text-xs font-semibold ${
                              igLang === l ? 'bg-[#3182F6] text-white' : 'bg-[var(--secondary)]'
                            }`}
                          >
                            {l === 'ko' ? '국문' : l === 'en' ? '영문' : '중문'}
                          </button>
                        ))}
                      </div>
                    </div>

                    <div className="space-y-2">
                      <div className="flex flex-wrap gap-1.5">
                        <button
                          type="button"
                          onClick={() => setQuickTime(0, 19)}
                          className="px-2.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-medium hover:border-[#3182F6]"
                        >
                          오늘 19:00
                        </button>
                        <button
                          type="button"
                          onClick={() => setQuickTime(1, 12)}
                          className="px-2.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-medium hover:border-[#3182F6]"
                        >
                          내일 12:00
                        </button>
                        <button
                          type="button"
                          onClick={() => setQuickTime(1, 19)}
                          className="px-2.5 py-1 rounded-lg bg-[var(--surface)] border border-[var(--border)] text-xs font-medium hover:border-[#3182F6]"
                        >
                          내일 19:00
                        </button>
                      </div>
                      <input
                        type="datetime-local"
                        value={igScheduleTime}
                        onChange={(e) => setIgScheduleTime(e.target.value)}
                        className="w-full rounded-xl bg-[var(--surface)] border border-[var(--border)] px-3.5 py-2 text-xs font-medium focus:outline-none focus:border-[#3182F6]"
                      />
                    </div>
                  </div>
                )}
              </div>
            </div>
          </section>
        )}

        {/* ==================== RESULT VIEW ==================== */}
        {view === 'result' && latestJob && (
          <section className="space-y-6">
            <div className="space-y-1.5">
              <div className="text-xs font-semibold text-[#00B493]">접수 완료</div>
              <h1 className="text-[26px] font-bold leading-snug">업로드 및 대기함 저장이 끝났어요</h1>
              <p className="text-sm text-[var(--muted)]">
                대기함에 자동 저장되어 폰에서도 바로 이어서 복사할 수 있어요.
              </p>
            </div>

            {(latestJob.yt_enabled || latestJob.tt_enabled || latestJob.ig_enabled) && (
              <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-3">
                <div className="text-xs font-semibold text-[var(--muted)]">업로드 및 예약 상태</div>
                <div className="divide-y divide-[var(--border)]">
                  {latestJob.yt_enabled && (
                    <div className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                      <div>
                        <div className="text-sm font-semibold">유튜브 쇼츠</div>
                        <div className="text-xs text-[var(--muted)]">
                          {latestJob.yt_error || '국문·중문·영문 비공개 업로드'}
                        </div>
                      </div>
                      <StatusText status={latestJob.yt_status} />
                    </div>
                  )}
                  {latestJob.tt_enabled && (
                    <div className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                      <div>
                        <div className="text-sm font-semibold">틱톡</div>
                        <div className="text-xs text-[var(--muted)]">
                          {latestJob.tt_error || '나만 보기(비공개) 업로드'}
                        </div>
                      </div>
                      <StatusText status={latestJob.tt_status} />
                    </div>
                  )}
                  {latestJob.ig_enabled && (
                    <div className="flex items-center justify-between py-2.5 first:pt-0 last:pb-0">
                      <div>
                        <div className="text-sm font-semibold">인스타그램 릴스</div>
                        <div className="text-xs text-[var(--muted)]">
                          {latestJob.ig_status === 'cancelled'
                            ? '예약 취소됨'
                            : latestJob.ig_schedule_at
                            ? `${new Date(latestJob.ig_schedule_at).toLocaleString('ko-KR')} 예약 대기`
                            : '예약됨'}
                        </div>
                      </div>
                      {latestJob.ig_status === 'scheduled' ? (
                        <button
                          onClick={() => handleCancelIg(latestJob.id)}
                          className="text-xs font-semibold text-[#F04452] py-1 px-2 -mr-2"
                        >
                          예약 취소
                        </button>
                      ) : (
                        <StatusText status={latestJob.ig_status} />
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}

            <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-4">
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
                          onClick={() => copyText(latestJob.captions[k].title, '제목을 복사했어요')}
                          className="text-[#3182F6] font-semibold"
                        >
                          제목 복사
                        </button>
                        <button
                          onClick={() => copyText(latestJob.captions[k].body, '문구를 복사했어요')}
                          className="text-[#3182F6] font-semibold"
                        >
                          문구 복사
                        </button>
                        <button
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
          </section>
        )}

        {/* ==================== HISTORY VIEW ==================== */}
        {view === 'history' && (
          <section className="space-y-6">
            <div className="flex items-center justify-between">
              <div>
                <h1 className="text-[24px] font-bold">발행 대기함</h1>
                <p className="text-sm text-[var(--muted)] mt-1">
                  다른 기기에서 올린 영상과 국·중·영 문구를 바로 복사하세요.
                </p>
              </div>
              <button
                onClick={() => setView(latestJob ? 'result' : 'composer')}
                className="text-xs font-semibold text-[var(--muted)] py-1.5 px-2"
              >
                닫기
              </button>
            </div>

            {jobs.length === 0 ? (
              <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-8 text-center text-sm text-[var(--muted)]">
                아직 저장된 발행 내역이 없어요.
              </div>
            ) : (
              <div className="space-y-3">
                {jobs.map((job) => (
                  <div
                    key={job.id}
                    className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] p-5 space-y-3"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div>
                        <div className="text-sm font-semibold">
                          {job.captions.ko.title || job.video_filename}
                        </div>
                        <div className="text-xs text-[var(--muted)] mt-1">
                          {new Date(job.created_at).toLocaleString('ko-KR')}
                          {job.yt_enabled ? ` · 유튜브(${job.yt_status})` : ''}
                          {job.tt_enabled ? ` · 틱톡(${job.tt_status})` : ''}
                        </div>
                        {job.ig_enabled && (
                          <div
                            className={`text-xs mt-1 ${
                              job.ig_status === 'scheduled'
                                ? 'text-[#3182F6] font-medium'
                                : 'text-[var(--muted)]'
                            }`}
                          >
                            {job.ig_status === 'cancelled'
                              ? '인스타 예약 취소됨'
                              : job.ig_status === 'published'
                              ? '인스타 릴스 게시 완료'
                              : `${
                                  job.ig_schedule_at
                                    ? new Date(job.ig_schedule_at).toLocaleString('ko-KR')
                                    : ''
                                } 인스타 예약 대기`}
                          </div>
                        )}
                      </div>
                      {job.ig_status === 'scheduled' && (
                        <button
                          onClick={() => handleCancelIg(job.id)}
                          className="text-xs font-semibold text-[#F04452] shrink-0"
                        >
                          예약 취소
                        </button>
                      )}
                    </div>

                    <div className="flex flex-wrap gap-2 pt-2 border-t border-[var(--border)]">
                      {(['ko', 'zh', 'en'] as LangKey[]).map((k) => (
                        <button
                          key={k}
                          onClick={() =>
                            copyText(
                              `${job.captions[k].title}\n\n${job.captions[k].body}`.trim(),
                              `${k === 'ko' ? '국문' : k === 'zh' ? '중문' : '영문'}을 복사했어요`
                            )
                          }
                          className="px-3 py-1.5 rounded-xl bg-[var(--bg)] text-xs font-semibold text-[#3182F6]"
                        >
                          {k === 'ko' ? '국문 복사' : k === 'zh' ? '중문 복사' : '영문 복사'}
                        </button>
                      ))}
                      {job.r2_object_key && (
                        <button
                          onClick={() => handleDownloadVideo(job.id)}
                          className="px-3 py-1.5 rounded-xl bg-[var(--secondary)] text-xs font-semibold ml-auto"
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

      {/* Bottom Floating Glass CTA */}
      {view !== 'history' && (
        <div className="fixed bottom-0 inset-x-0 z-30 glass-bar bg-[var(--bg)]/85 border-t border-[var(--border)] p-4">
          <div className="max-w-2xl mx-auto">
            <button
              onClick={handleMainCta}
              disabled={isSubmitting}
              className="w-full h-[54px] rounded-[16px] bg-[#3182F6] text-white font-semibold text-[15px] active:scale-[0.985] transition disabled:opacity-60"
            >
              {isSubmitting ? '처리 중...' : getCtaLabel()}
            </button>
          </div>
        </div>
      )}

      {/* Account Connections Modal */}
      {showAccountsModal && (
        <div className="fixed inset-0 z-50 bg-black/45 flex items-end sm:items-center justify-center p-4">
          <div className="rounded-[22px] bg-[var(--surface)] border border-[var(--border)] max-w-sm w-full p-6 space-y-4 shadow-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-lg font-bold">플랫폼 계정 연결</h3>
              <button
                onClick={() => setShowAccountsModal(false)}
                className="text-xs font-semibold text-[var(--muted)]"
              >
                닫기
              </button>
            </div>
            <div className="divide-y divide-[var(--border)] text-sm">
              {[
                { key: 'youtube' as const, name: '유튜브', connected: accounts.youtube },
                { key: 'tiktok' as const, name: '틱톡', connected: accounts.tiktok },
                { key: 'instagram' as const, name: '인스타그램', connected: accounts.instagram },
              ].map((item) => (
                <div key={item.key} className="flex items-center justify-between py-3">
                  <div>
                    <div className="font-semibold">{item.name}</div>
                    <div className="text-xs text-[var(--muted)]">
                      {item.connected ? '연결됨' : '연결 필요'}
                    </div>
                  </div>
                  <a
                    href={`/api/auth/${item.key}`}
                    className="px-3 py-1.5 rounded-xl bg-[#3182F6]/10 text-[#3182F6] text-xs font-semibold"
                  >
                    {item.connected ? '다시 연결' : '연결하기'}
                  </a>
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
                onClick={() => setShowTranslateModal(false)}
                className="flex-1 h-12 rounded-[16px] bg-[var(--secondary)] font-semibold text-sm"
              >
                취소
              </button>
              <button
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
        <div className="fixed bottom-24 left-1/2 -translate-x-1/2 z-50 px-4 py-2.5 rounded-full bg-[#191F28] text-white text-xs font-semibold shadow-lg">
          {toast}
        </div>
      )}
    </div>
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
  return <span className="text-xs font-semibold text-[#3182F6]">진행 중</span>;
}
