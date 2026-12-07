import type { Metadata } from 'next';
import './globals.css';

export const metadata: Metadata = {
  title: '자동 발행',
  description: '국문 · 영문 숏폼 자동 발행 대기함 (유튜브 쇼츠 · 인스타그램 릴스)',
  appleWebApp: {
    capable: true,
    title: '자동 발행',
    statusBarStyle: 'default',
  },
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
