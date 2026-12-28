# 메이플 코어 (`maple-core`)

메이플스토리 패치노트·직업 변경·진행 이벤트·썬데이 메이플을 한눈에 정리하는 정적 브리핑 사이트입니다.
[https://maplepatch.yunyun.page](https://maplepatch.yunyun.page)에서 확인할 수 있습니다.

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

- `main` push 시 Cloudflare Workers에 자동 배포됩니다 (`.github/workflows/deploy.yml`).
- Cron Trigger와 GitHub Actions로 본섭/테섭 패치를 자동 수집합니다 (`.github/workflows/_sync-patch.yml`).
- 라이브 반영 여부는 `https://maplepatch.yunyun.page/version.json`에서 확인할 수 있습니다.

### Secrets

- GitHub: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GEMINI_API_KEY`, `NEXON_OPEN_API_KEY`
- Cloudflare Worker: `GITHUB_DISPATCH_TOKEN`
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
