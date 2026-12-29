# 메이플 코어 (`maple-core`)

메이플스토리 패치노트·직업 변경·진행 이벤트·썬데이 메이플을 한눈에 정리하는 정적 브리핑 사이트입니다.
[https://maplecore.yunyun.page](https://maplecore.yunyun.page)에서 확인할 수 있습니다.

## 주요 페이지

| 경로 | 설명 |
| --- | --- |
| `/` | 홈 브리핑: 최신 패치 핵심 · 지금 챙길 이벤트 · 직업 위키 · 초기화/썬데이 현황 |
| `/patches` | 패치 목록 및 상세 피드: 카테고리/대상 필터 · 검색 · 원문 읽기 · 원문 링크 팝업 |
| `/jobs` | 48직업 위키: 패치별 수치/기능/오류 수정 변경 및 공통 변경 사항 |
| `/events` | 진행·마감 임박 이벤트 및 교환 기한 추적 |
| `/sunday` | 썬데이 메이플 현황 및 아카이브 |

## 기술 스택

Astro SSG · React 19 · Tailwind CSS v4 · Cloudflare Workers · Gemini API · Nexon Open API

## 로컬 개발

```bash
npm install
npm run dev
npm run preview
npm run check
npm test
npm run build
```

## 수집 CLI

```bash
npm run ingest -- --latest
npm run ingest -- --latest --server test
npm run ingest -- --notice-id <ID>
npm run ingest -- --url <URL>
```

## 배포 & CI

- CI/CD는 GitHub Actions로 일원화되어 있습니다 (`pr.yml`, `security-audit.yml`, `deploy.yml`).
- `main` push 시 Cloudflare Workers에 자동 배포됩니다 (`.github/workflows/deploy.yml`).
- **하이브리드 스케줄 아키텍처**: Cloudflare Worker 단일 Cron(`"5,20,35,50 * * * *"`)이 모든 스케줄 트리거를 담당합니다.
  - 정시 푸시 알림(매일 21:05 KST, 일요일 19:05 KST): Worker `scheduled()`에서 D1 조회 + Web Push 직접 실행
  - 무거운 수집·분석 배치(`sync-live.yml`, `sync-test.yml`, `sync-events.yml`, `sync-job-stats.yml`): Worker `scheduled()`가 시간 분기 후 GitHub Actions `workflow_dispatch` API로 즉시 트리거
- 라이브 반영 여부는 `https://maplecore.yunyun.page/version.json`에서 확인할 수 있습니다.

### Secrets

- **GitHub Secrets 전용**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GEMINI_API_KEY`, `NEXON_OPEN_API_KEY` (배치용)
- **Cloudflare Worker Secrets 전용** (`wrangler secret put`): `GITHUB_DISPATCH_TOKEN` (Fine-grained PAT, `actions: write`), `VAPID_PRIVATE_KEY`, `VAPID_PUBLIC_KEY`, `NEXON_OPEN_API_KEY` (런타임 `/api/character`용)
- **로컬 개발**: Worker 런타임 시크릿은 `.dev.vars`, 배치/CLI 시크릿은 `.env.local`에 둡니다 (`.gitignore` 등록).
- 기준 저장소: `yunyun-page/maple-core`

## 디렉토리 구조

```text
src/
├─ algorithms/
├─ pipeline/
├─ lib/
├─ components/
├─ pages/
├─ layouts/
├─ scripts/
├─ worker.ts
scripts/
data/
tests/
```
