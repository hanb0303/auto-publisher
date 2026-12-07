import type { MetadataRoute } from 'next';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: '자동 발행 — AutoPublisher',
    short_name: '자동 발행',
    description: '국문 · 영문 숏폼 자동 발행 대기함 (유튜브 쇼츠 · 인스타그램 릴스)',
    start_url: '/',
    display: 'standalone',
    background_color: '#F2F4F6',
    theme_color: '#3182F6',
    icons: [
      {
        src: '/icon-192.png',
        sizes: '192x192',
        type: 'image/png',
      },
      {
        src: '/icon-512.png',
        sizes: '512x512',
        type: 'image/png',
      },
    ],
  };
}
