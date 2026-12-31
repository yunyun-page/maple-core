# 메이플 코어 (`maple-core`)

메이플스토리 공식 패치노트·48직업 밸런스·진행 이벤트·썬데이 메이플을 한곳에서 브리핑하는 **무로그인 정적 정보 서비스**입니다.
장문 공지를 수집·구조화해 “지금 나에게 중요한 변경”을 10초 안에 스캔할 수 있게 정리하고, Web Push로 마감·리마인더를 전달합니다.

- 운영 주소: <https://maplecore.yunyun.page>
- 기획 의도·제품 연혁·의사결정 기록: [docs/기획의도.md](docs/기획의도.md)
- 기준 저장소: `yunyun-page/maple-core` (2026-12-02 `maple-patch-core`로 시작, 2026-12-27 리브랜딩)

## 주요 화면

| 경로 | 역할 |
| --- | --- |
| `/` | 종합 홈 브리핑: 주간/일일 초기화·썬데이 시계, 최신 패치 TL;DR·주요 변경, 마감 임박 이벤트, 직업 밸런스 하이라이트 |
| `/patches` | 패치 피드 전용 화면: 카테고리·대상·영향 필터, 초성/오타 허용 검색, 카드 그리드·데스크톱 분할 뷰 |
| `/patches/[id]` | 패치 상세: 전체 카드 피드, 마이너 패치 타임라인, 정제된 원문 읽기, 원문 링크 |
| `/jobs` | 48직업 밸런스 허브: 패치별 수치·기능·오류 수정과 공통 변경, 직업/계열/역할 필터 |
| `/jobs/[slug]` | 직업 상세: 패치별 스킬 변경 누적 이력, 최신 셋업 채택률 통계, 공식 가이드 |
| `/events` | 이벤트 허브: 인게임/캐시샵 분리, 진행·교환 마감·종료 상태, 할 일·보상·비용·교환 기한(원문 증거 포함) |
| `/sunday` | 썬데이 메이플 허브: 이번 주 혜택 요약·포스터, 지난 썬데이 아카이브 검색 |
| `/sunday/[id]` | 썬데이 공지 상세(포스터 라이트박스·공유·원문) |
| `/privacy`, `/terms` | 개인정보처리방침·이용약관 |

패치 상세 데이터와 원문 리더는 빌드 산출 JSON으로 지연 로드됩니다: `/patch-data/[buildId]/[id].json`, `.../[id].reader.json`.

## 핵심 기능

- **검증된 패치 브리핑**: Gemini 2-Pass(추출→규칙 보정) + Zod 결정론 검증·정규화. 카드는 제목·수치·요약·페르소나 영향·주의 조건·BM 비용을 구조화해 표시.
- **페르소나 랭킹**: 8종 대상(전체·단일월드·보돌·저/중/고스펙·코디·직업별)과 영향 극성(상향/하향/복합/없음)을 가산 점수로 반영. 브라우저 프로필(`localStorage`)의 주 직업·스펙·플레이스타일에 따라 재정렬.
- **한국어 검색**: 초성 부분수열, 자모 오타·띄어쓰기 허용(Damerau-Levenshtein), 직업·동의어 사전, 로마 숫자→아라비아 숫자 정규화.
- **마이너 패치·원문 리더**: 마이너 버전 공지를 결정론적 파서로 타임라인화하고, 허용 목록 기반 HTML 새니타이저로 안전한 원문 읽기 제공(LLM 미사용).
- **이벤트·썬데이**: 넥슨 Open API 공지에서 기간·교환/수령 마감일과 근거 문장을 추출. 썬데이 메이플은 이미지 중심 공지의 AI 요약과 포스터 뷰어 제공.
- **직업 통계**: 넥슨 Open API 기반 셋업 채택률 집계와 닉네임 조회(`/api/character`, 15분 엣지 캐시, D1 미저장).
- **Web Push**: 이메일·계정 없는 익명 구독(D1 저장). 마이너 패치 즉시 알림, 이벤트/교환 마감 D-1, 주간 리셋(수 21시), 썬데이 마감(일 19시), 야간 방해 금지(00:00~08:00) 설정.
- **PWA·업데이트 감지**: 매니페스트·서비스 워커·홈 화면 추가 지원, `/version.json` 폴링으로 새 배포 감지 시 상태 복원 후 갱신.
- **접근성·모션**: 모달 포커스 트랩·스와이프·키보드 탐색, WCAG AA 대비 토큰, `prefers-reduced-motion` 대응, D-day 게이지와 차오름·스크럽 인터랙션.

## 기술 스택

Astro 7(SSG) · React 19(islands) · TypeScript 5.8 · Tailwind CSS v4 · Vitest 5 · Cloudflare Workers(Static Assets + D1) · GitHub Actions · Gemini API(+ OpenRouter 롤백 경로) · Nexon Open API · Zod 4.

## 아키텍처

```text
넥슨 공지/Open API
  → 수집 CLI(scripts/ingest.ts, sync-events.ts, sync-job-stats.ts)
  → Fetcher(Open API + HTML 크롤 폴백)
  → LLM Pass1 추출 / Pass2 보정(Gemini 체인, 실패 시 OpenRouter)
  → Zod 검증·결정론 보정(validator)
  → data/** JSON 커밋(봇 PR/자동 머지)
  → Astro 정적 빌드(dist) + CSP 해시 동기화
  → Cloudflare Workers(ASSETS + /api/* + D1 + Cron)
```

- **정적 우선**: 피드·카드·검색·필터는 전부 빌드된 JSON과 클라이언트 순수 함수로 동작합니다. 런타임 동적 경로는 푸시(`/api/push/*`), 캐릭터 조회(`/api/character`), `/version.json`뿐입니다.
- **Worker 역할**: 정적 자산·보안 헤더(CSP/HSTS 등)·캐시 정책, 푸시 API·D1 영속화, Cron 스케줄러.
- **D1 스키마**(`migrations/0001_push_notifications.sql`): `push_subscriptions`(구독·설정), `push_deliveries`(이벤트별 발송 멱등 원장).

### 하이브리드 스케줄러

`wrangler.jsonc`의 Cron은 매분(`* * * * *`) 1개이며, `src/lib/pushScheduler.ts`의 `resolveScheduledTasks()`가 시간 분기를, `src/lib/workerPrecheck.ts`가 변경 사전 감지를 담당합니다.

| 시각(KST) | 동작 |
| --- | --- |
| 매분 | `sync-events`·`sync-live` 사전 감지: Open API 목록을 `data/patches/index.json`·`events.json`과 비교해 **변경이 있을 때만** GitHub Actions `workflow_dispatch` 호출 |
| 매 15분 | `sync-test` 사전 감지: 테스트월드 HTML 변경 확인(403/오류 시 정시 폴백) |
| 매일 21:00 | 푸시 평가·발송: 이벤트 D-3/D-1, 교환 마감 D-1, 주간 리셋(수요일) 알림 |
| 일요일 19:00 | 썬데이 메이플 마감 리마인더 |
| 화요일 03:00 | `sync-job-stats` 워크플로 디스패치(주간 셋업 통계) |

중복 실행은 GitHub 실행 상태(`queued`/`in_progress`) 확인과 D1 발송 원장으로 막습니다.

## 로컬 개발

Node.js 24를 권장합니다(CI 고정 버전).

```bash
npm install
npm run dev        # Astro 개발 서버 (http://localhost:4321)
npm run check      # astro check (타입/진단)
npm test           # Vitest 전체 (56파일 690케이스, 2026-12-31 기준)
npm run build      # astro build + CSP 해시 동기화
npm run preview    # wrangler dev (Worker·ASSETS·D1 로컬 프리뷰, 빌드 필요)
```

- 배치/CLI 시크릿은 `.env.local`(또는 `.env`), Worker 런타임 시크릿은 `.dev.vars`에 둡니다. 둘 다 `.gitignore`에 등록되어 있습니다.
- Worker API까지 포함한 전체 동작은 `npm run build` 후 `npm run preview`로 확인합니다.

### 수집·운영 CLI

```bash
npm run ingest -- --latest                    # 본섭 최신 공지
npm run ingest -- --latest --server test      # 테스트월드 최신 공지
npm run ingest -- --notice-id <ID>
npm run ingest -- --url <NEXON_NOTICE_URL>
npm run sync:events                           # 이벤트 공지 동기화
npm run sync:job-stats                        # 직업 셋업 통계 집계
npm run rescore                               # 기존 패치 LLM 재채점
npm run rebuild-index                         # 패치 인덱스 재구축
npm run verify:live -- --sha <SHA>            # 운영 배포 반영 검증
npm run fetch:job-assets                      # 직업 아이콘 등 에셋 수집
```

## 환경 변수·시크릿

`.env.example`에 전체 목록과 주석이 있습니다.

- **GitHub Actions Secrets**: `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID`, `GEMINI_API_KEY`, `NEXON_OPEN_API_KEY`, `NEXON_OPEN_API_KEY_STATS`(직업 통계), `SYNC_APP_ID`·`SYNC_APP_PRIVATE_KEY`(동기화 봇 GitHub App), 선택 `OPENROUTER_API_KEY`, `INGEST_CRAWL_PROXY_URL`, `INGEST_ALERT_WEBHOOK_URL`.
- **GitHub Variables**: `GEMINI_MODEL`, `GEMINI_FALLBACK_MODELS`, `GEMINI_OVERLOAD_*`, `INGEST_CF_MAX_DEFERRAL_HOURS`, `INGEST_MAINTENANCE_MAX_DEFERRAL_HOURS` 등.
- **Worker Secrets** (`wrangler secret put`, 실제 등록 4종): `GITHUB_DISPATCH_TOKEN`(Actions 디스패치용 PAT), `VAPID_PUBLIC_KEY`·`VAPID_PRIVATE_KEY`(Web Push), `NEXON_OPEN_API_KEY`(`/api/character`·사전 감지). `VAPID_SUBJECT`는 선택 변수로 미설정 시 기본값을 사용합니다.
- 로컬 `.dev.vars`에는 위 Worker 값을, `.env.local`에는 배치용 키를 넣습니다.

## CI/CD

| 워크플로 | 역할 |
| --- | --- |
| `pr.yml` | PR 대상 `astro check`·`vitest`·`build` |
| `security-audit.yml` | `npm audit` 고수준 게이트(PR·의존성 변경·주 1회) |
| `auto-merge.yml` | 필수 체크 통과·충돌 없음 확인 후 스쿼시 자동 머지, 배포 연동 |
| `deploy.yml` | `main` push/호출 시 테스트→체크→빌드→`wrangler deploy`→`verify:live`. 오래된 ref 배포 방지 가드 포함 |
| `_sync-patch.yml` | 패치 수집·커밋·PR·검증 재사용 워크플로 |
| `sync-live.yml`·`sync-test.yml`·`sync-events.yml`·`sync-job-stats.yml` | `workflow_dispatch` 전용 래퍼(Worker Cron이 호출) |
| `rescore-latest.yml` | 수동 재채점 |

`main`에 직접 커밋하지 않고 `docs/`·`feat/`·`fix/` 브랜치 → PR → 자동 검증·머지 흐름을 사용합니다.

## 디렉터리 구조

```text
src/
├─ pages/          # Astro 라우트(홈·패치·직업·이벤트·썬데이·법적 페이지·JSON 엔드포인트)
├─ components/     # React islands(허브·피드·모달·필터·게이지·알림 벨)
├─ layouts/        # BaseLayout(헤더·푸터·메타·CSP)
├─ algorithms/     # 채점·검색·랭킹·필터·리비전 순수 함수
├─ lib/            # 도메인 로직·Zod 스키마·저장소·푸시·스케줄러·Worker API
├─ pipeline/       # 수집·LLM 분석·검증·파서·이벤트/통계 동기화(빌드/CLI 전용)
├─ hooks/          # 미디어쿼리·모달 스와이프
├─ scripts/        # 바닐라 클라이언트 스크립트(테마·토스트·폴링·헤더)
├─ styles/         # global.css 디자인 토큰(Swiss Editorial)
└─ worker.ts       # Worker 진입(fetch + scheduled)
scripts/           # 수집·동기화·검증·CSP CLI
data/              # 패치·원문·이벤트·직업 통계 JSON(저장소에 커밋)
migrations/        # D1 마이그레이션
tests/             # Vitest 단위·컴포넌트·워커·워크플로 가드(56파일)
public/            # 정적 에셋·PWA 매니페스트·sw.js·_headers·직업 아이콘
.github/workflows/ # CI·배포·동기화·자동 머지
```

## 데이터

- `data/patches/`: 구조화된 패치 요약 JSON과 `index.json`
- `data/patch-aux/`: 마이너 패치 타임라인(`*.timeline.json`)과 정제 원문(`*.reader.json`)
- `data/raw/`: 수집 원문 TXT와 메타
- `data/events/events.json`: 누적 이벤트 스토어(최신 20건 목록의 누락분 보존)
- `data/jobs/stats.json`, `skill-icons.json`: 직업 셋업 통계와 아이콘

## 문서

- [docs/기획의도.md](docs/기획의도.md): 제품 기획 의도·연혁·의사결정·로드맵
- 벤치마크 리포트 8건(경쟁 서비스·UX 원칙·실패 사례·To-Be 청사진)은 `origin/docs/agents-readme` 브랜치의 `docs/benchmark-report/`에 보존되어 있습니다.

## 법적 고지

메이플 코어는 넥슨(NEXON)과 무관한 비공식 팬 정보 서비스이며, 데이터는 NEXON Open API와 공식 공지를 기반으로 합니다.
