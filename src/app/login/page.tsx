'use client';

import React, { useState } from 'react';
import { useRouter } from 'next/navigation';

export default function LoginPage() {
  const router = useRouter();
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const res = await fetch('/api/auth/login', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ password }),
      });
      const json = await res.json();
      if (!res.ok) {
        setError(json.error || '로그인에 실패했어요.');
        return;
      }
      router.replace('/');
      router.refresh();
    } catch {
      setError('네트워크 오류가 발생했어요.');
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="min-h-screen flex items-center justify-center px-4">
      <form
        onSubmit={handleSubmit}
        className="w-full max-w-sm rounded-[24px] bg-[var(--surface)] border border-[var(--border)] p-6 space-y-4 shadow-sm"
      >
        <div>
          <h1 className="text-xl font-bold">자동 발행</h1>
          <p className="text-xs text-[var(--muted)] mt-1">
            관리자 비밀번호를 입력해 주세요.
          </p>
        </div>
        <input
          type="password"
          value={password}
          onChange={(e) => setPassword(e.target.value)}
          placeholder="비밀번호"
          autoFocus
          className="w-full rounded-xl bg-[var(--bg)] border border-[var(--border)] px-3.5 py-2.5 text-sm focus:outline-none focus:border-[#3182F6]"
        />
        {error && <div className="text-xs font-semibold text-[#F04452]">{error}</div>}
        <button
          type="submit"
          disabled={loading}
          className="w-full h-11 rounded-xl bg-[#3182F6] text-white text-sm font-semibold hover:bg-[#1B64DA] transition disabled:opacity-50"
        >
          {loading ? '확인 중...' : '들어가기'}
        </button>
      </form>
    </div>
  );
}
