import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '자동 발행 — 국문 · 중문 · 영문',
  description: '유튜브·틱톡 비공개 업로드, 인스타그램 릴스 예약, 국·중·영 복붙 도구',
};

export default function RootLayout({
  children,
}: Readonly<{
  children: React.ReactNode;
}>) {
  return (
    <html lang="ko" className="h-full antialiased">
      <head>
        <link
          rel="stylesheet"
          as="style"
          crossOrigin="anonymous"
          href="https://cdn.jsdelivr.net/gh/orioncactus/pretendard@v1.3.9/dist/web/variable/pretendardvariable.min.css"
        />
      </head>
      <body className="min-h-full pb-32">{children}</body>
    </html>
  );
}
