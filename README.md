# AutoPublisher — 국문 · 영문 숏폼 발행 대기함

국문 영상은 국문 채널, 영문 영상은 영문 채널로 올리는 숏폼 발행 도구입니다.
유튜브 쇼츠(비공개 업로드)와 인스타그램 릴스(예약 게시)를 지원하며, 틱톡은 추후 연결 예정입니다.

## 운영 방식

1. 영상(국문/영문 각각)과 캡션을 Google Drive `영상발행/01_발행대기/[날짜_장소]/KO`, `/EN` 폴더에 올립니다.
2. AI 어시스턴트가 Drive를 확인해 영상을 R2(`uploads/drafts/`)에 올리고, **채널이 지정된 초안**으로 대기함에 등록합니다.
3. 사이트 프로젝트 보드에서 확인 → 인스타 예약 시간 지정 → **[발행하기]** 를 직접 누릅니다.

```text
영상발행/
 ├── 01_발행대기/
 │    └── 20261206_99육회본가/
 │         ├── KO/  video.mp4 + caption.md   (첫 줄 = 제목, 나머지 = 본문·해시태그)
 │         └── EN/  video.mp4 + caption.md
 └── 02_대기함등록완료/
```

## 채널 구성

| 사이트 채널 | 언어 | 연결 계정 |
|---|---|---|
| 국문 채널 | `ko` | 국문 유튜브 · 국문 인스타 |
| 영문 채널 | `en` | 영문 유튜브 · 영문 인스타 |

채널 언어는 [채널 관리]에서 KO/EN으로 지정합니다. 프로젝트 언어(KO/EN)와 같은 채널이 자동 선택되고, 다른 언어 채널을 켜면 경고가 표시됩니다.

## 초안 등록 API (대기함 등록)

```bash
# 1) 업로드 URL 발급 (drafts/ 는 자동 삭제되지 않음)
curl -X POST $APP_URL/api/upload/presign -H 'Content-Type: application/json' \
  -d '{"filename":"video.mp4","contentType":"video/mp4","isDraft":true}'
# → { objectKey, uploadUrl }  … uploadUrl 로 PUT 업로드

# 2) 채널 지정 초안 생성 (발행되지 않음)
curl -X POST $APP_URL/api/jobs -H 'Content-Type: application/json' -d '{
  "project_name": "[EN] 99육회본가",
  "channel_id": "<영문 채널 id>",
  "lang": "en",
  "title": "...", "body": "...",
  "video_filename": "video.mp4", "r2_object_key": "<objectKey>", "file_size": 12345678
}'
```

채널 id는 `GET /api/channels` 로 확인합니다.

## 로컬 실행 방법

```bash
cp .env.example .env.local
npm install
npm run dev
```

* `.env.local`에 키를 넣지 않아도 **로컬 테스트 모드(`.data/store.json` + 데모 업로드)**로 UI와 대기함 흐름을 바로 확인할 수 있습니다.

## 실제 배포 및 연동 순서

1. **Supabase**: `supabase/schema.sql`을 Supabase SQL Editor에서 실행한 뒤 URL과 Service Role Key를 입력합니다. (다시 실행해도 안전하며, 예전 DB도 최신 구조로 맞춰집니다.)
2. **Cloudflare R2**: 버킷 생성 후 CORS(PUT 허용)를 설정합니다. Lifecycle은 `uploads/temp/` 2일, `uploads/scheduled/` 35일 자동 삭제를 권장하며, **`uploads/drafts/`에는 자동 삭제를 걸지 않습니다** (프로젝트 삭제 시 함께 지워짐). `R2_PUBLIC_BASE_URL` 커스텀 도메인 연결 필수.
3. **API 키 연결**: `.env.example`에 따라 Gemini, Google(YouTube Data API v3), Meta(Instagram Graph API) 키를 설정합니다. (TikTok은 추후)
4. **인스타 예약 게시**: Vercel Hobby 플랜은 1분 크론을 지원하지 않으므로 `.github/workflows/instagram-cron.yml`(10분 간격)이 `/api/cron/instagram`을 호출합니다. Vercel에 `CRON_SECRET`을 설정했다면 GitHub 저장소 Secrets에도 같은 값을 `CRON_SECRET`으로 넣어주세요.

## 보안 (TODO)

현재 사이트·API에 로그인 보호가 없습니다. **인스타 계정을 연결하기 전에** 비밀번호 보호를 추가할 예정입니다. 사이트 주소를 외부에 공유하지 마세요.
