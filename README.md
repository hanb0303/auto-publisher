# AutoPublisher — 국문 · 중문 · 영문 숏폼 자동 발행 도구

유튜브 쇼츠(비공개), 틱톡(나만 보기), 인스타그램 릴스(서버 예약), 샤오홍슈(국·중·영 복붙 카드)를 하나의 웹앱에서 처리하는 Next.js 애플리케이션입니다.

## 로컬 실행 방법

```bash
cp .env.example .env.local
npm install
npm run dev
```

* `.env.local`에 키를 넣지 않아도 **로컬 테스트 모드(`.data/store.json` + 데모 업로드)**로 UI와 대기함 흐름을 바로 확인할 수 있습니다.

## 실제 배포 및 연동 순서

1. **Supabase**: `supabase/schema.sql`을 Supabase SQL Editor에서 실행한 뒤 URL과 Service Role Key를 입력합니다.
2. **Cloudflare R2**: 버킷 생성 후 CORS(PUT 허용)를 설정하고, `uploads/temp/`는 2일 후 자동 삭제, `uploads/scheduled/`는 35일 후 자동 삭제 Lifecycle을 걸어둡니다. (`R2_PUBLIC_BASE_URL` 커스텀 도메인 연결 필수)
3. **API 키 연결**: `.env.example`에 따라 Gemini, Google(YouTube Data API v3), TikTok Content Posting API, Meta(Instagram Graph API) 키를 설정합니다.
4. **Vercel 배포**: `vercel.json`에 포함된 `/api/cron/instagram` 크론이 1분마다 예약된 인스타 릴스를 자동 게시합니다.
