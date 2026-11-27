# 병원 업무관리 시스템 정비 — 작업 진행 기록 (TASKS.md)

> 세션이 끊겨도 이 파일을 보고 이어서 작업한다. 운영 절차는 [README.md](README.md).
> 승인 없이 하지 않는 것: Firebase 운영 데이터 변경 / 보안 규칙 배포 / GitHub Push / Cloudflare 운영 배포.
> 실제 환자 정보는 열람·전송하지 않는다 (마이그레이션 Dry Run도 문서 ID·개수·필드명만 출력).

## 현재 상태 (2026-11-28)

- 코드 작업 P0~P11 완료, 로컬 git 커밋만 함 (Push 안 함)
- 운영 반영(마이그레이션 실행, 권한 발급, 규칙 배포, 사이트 배포)은 **사용자 승인 대기**
- 원본 상태: git 태그 `baseline-original`

## 0. 사전 조사 결과

### 폴더 비교
| 폴더 | 판정 |
|---|---|
| `gy samsung 11월/` (작업 폴더) | **최신** — 다른 두 폴더와 다른 파일은 모두 이쪽이 신버전 |
| `gy samsung/` | 중간 버전. nurse.*, therapy.*, role-check.js 구버전. `.vscode/`만 추가 |
| `gysamsung-main/gysamsung-main/gy samsung/` (GitHub ZIP) | 가장 오래됨 |

- 구버전에만 있는 유효 기능: 없음 (구버전 purchase.js `qty*price` 합계 → 신버전은 `price`=총액으로 의도적 변경, 신버전 유지)
- `bd samsung/`, `bh samsung/`: 같은 Firebase 프로젝트를 쓰는 옛 복제본, 무접두 컬렉션 사용

### 수정 전 Firestore (병원 구분 X)
closings, nurseClosing, deskCleaning, xraySchedules, statsRows, purchaseRequests
(병원 구분 O: schedules, scheduleMakers, mainData, manualContents, lunchSchedules, lunchNames)
→ 예전 코드에서는 방학점도 위 무접두 컬렉션에 저장 → **같은 날짜 문서에 두 병원 데이터가 섞였을 수 있음**

## 작업 단계

- [x] P0 백업: 로컬 git init + 기준 커밋, 태그 `baseline-original`
- [x] P1 단일 프로젝트 구조: 사이트 → `public/`, 도구는 루트
- [x] P2 분당 제거
- [x] P3 세션/권한 공통 모듈 (session.js, permissions.js), localStorage 위조 차단
- [x] P4 모든 컬렉션 병원 접두사 적용
- [x] P5 localStorage 업무데이터 → Firestore + 브라우저 데이터 이전 기능
- [x] P6 오류 수정 + XSS
- [x] P7 공통 유틸 (utils.js), 중복 escapeHtml 제거, 전역 오류 알림
- [x] P8 Firestore Security Rules + 에뮬레이터 테스트
- [x] P9 마이그레이션 / 권한 발급 스크립트 + 테스트
- [x] P10 캐시/배포 (빌드 해시, _headers, CDN 버전 고정)
- [x] P11 검증 (정적 검사, 규칙/마이그레이션/권한/브라우저 E2E)
- [x] P12 보고 (README.md + 최종 보고)
- [x] P13 병원 전환 버튼 복구(원인 확인 + 권한 연동) / 공통 디자인 시스템 / 4개 부서 페이지 통일 (2026-11-28)
- [x] P14 스케줄·점심시간·로그인 리디자인, 병원 전환 원인 진단 표시 (2026-11-28)
- [ ] **운영 반영 (승인 필요)** — README.md 5장 순서대로 (+ admin@gy.med 통합 관리자 지정)
- [ ] (후속, 선택) 대형 파일(desk.js 3,900줄 등) 기능별 분리 — 이번에는 위험도 때문에 공통 로직만 분리

## 진행 기록

### P0 — a2d8f14
- git init, 기준 커밋, 태그 `baseline-original`

### P1/P2 — 01419ed
- 사이트 파일 → `public/` (상대 경로 그대로 유지, 검사 통과)
- 삭제: `logout-on-close.js` (어디서도 참조 안 함. 포함됐다면 페이지 이동마다 로그아웃되는 코드)
- index.html 분당 버튼 제거, style.css 분당 색상 규칙 → 병원 전환 메뉴 표시 규칙으로 교체

### P3/P4 — e10a3c9
- 신규 permissions.js (기존 role-check 권한표 그대로 이전 + 병원/도메인), session.js, hospital.js 재작성
- role-check.js / auth-check.js / logout.js / login.js 를 session 기반으로 변경
- closing, closing-report, desk, nurse, purchase, radiology, stats, therapy 의 무접두 컬렉션 → hospitalCollection()
- therapy.js 예약 입력이 원무과 deskExtraData 전체를 오래된 값으로 덮어쓰던 문제 → 변경된 칸만 병합 저장

### P5/P6 — 9f7f879, 4fd8e5c
- nurse-store.js: 수액/근무/직원목록 Firestore 저장, 기존 브라우저 데이터는 확인 후 "없는 날짜만" 복사, 원본 유지
- schedule-maker.js 공평 보정값 → `{h}_scheduleSettings/balance_v5` (확인 후 이전)
- desk.js 청소표 로컬 백업 키를 병원별로 분리
- radiology.html 의 존재하지 않는 radiology-tabs.js 참조 제거 (탭 기능은 radiology.js 에 이미 구현)
- purchase.js `<<td>` 수정, 저장/조회 오류 처리
- XSS: 사용자 입력·엑셀·DB 값을 innerHTML 에 넣는 곳 escapeHtml 적용 (purchase, script, closing, closing-report, desk, lunch, schedule, schedule-maker, stats, nurse), therapy.js onclick 문자열 인자 주입 수정, URL 링크 javascript: 차단
- nurse.js 날짜 기본값이 UTC 라 오전 9시 전 "어제"로 표시되던 문제 → 로컬 날짜
- index 기본 매뉴얼 저장 실패 시 화면이 비던 문제 수정

### P8/P9 — ea86322
- firestore.rules: 기본 거부, userAccess/{uid} 기반, 병원 접두사 검증(gayang|banghak), 부서별 필드 권한, 권한 문서 쓰기 금지
- scripts/provision-access.mjs, scripts/migrate-legacy.mjs (+ --refresh)

### P10/P11 — eb50246, 808434b
- scripts/build.mjs: 내용 해시 버전 자동 부여(HTML/JS import/CSS url), dist/_headers 생성
- public/_headers (빌드 없이 배포 시)
- CDN 버전 고정: chart.js@4.6.2, xlsx@0.18.5 (기존 latest 와 동일 버전)
- firebase.js: localhost + ?emulator=1 일 때만 에뮬레이터 연결 (테스트용)
- 버그(이번 작업 중 발견·수정): 로그인 직후 sessionStorage.clear() 가 Firebase 로그인 정보를 지우던 문제
- 권한 없는 페이지는 session.js 에서 페이지 코드 실행 전에 차단 (데이터 요청 자체가 나가지 않음)

### P13 — 병원 전환 / 디자인 시스템 (2026-11-28)
**병원 전환 버튼이 안 보이던 원인**
- 버튼(메뉴)은 서버 권한 문서 `userAccess/{uid}` 의 `hospitals` 에 두 병원이 있는 계정에만 표시하도록 P3 에서 바꿨음
- 운영 Firebase 에는 아직 권한 문서를 하나도 발급하지 않았음(승인 대기) → admin@gy.med 는 이메일 규칙으로 "가양 1곳"만 허용 → 버튼 숨김
- 해결: admin@gy.med 를 통합 관리자로 지정(권한 문서 생성 — 운영 데이터 변경이므로 사용자가 직접 또는 승인 후 실행, README 3장).
  보안 규칙 완화/우회 없음. 코드 쪽은 버튼을 모든 페이지 상단 헤더로 옮기고, 권한 문서가 없는 관리자에게는 이유를 ⓘ 로 표시

**변경**
- 신규 `public/ui.css`: 디자인 토큰(색/글꼴/크기/여백/모서리/그림자/컨트롤 높이) + 앱 레이아웃 + 공통 컴포넌트 + 반응형
- 신규 `public/app-shell.js`: 공통 사이드바(권한 있는 메뉴만, SVG 아이콘) + 상단 헤더(현재 병원/페이지, 병원 전환 세그먼트, 계정·역할, 홈, 로그아웃, 시계), 모바일 접이식 메뉴, `showToast`
- 신규 `public/dept.css`: 4개 부서 공통(문서 제목, 마감 입력 표, 입력 행, 근무표 OT — 간호과/원무과 공용)
- 재작성: `desk.css`, `nurse.css`(nurse.html 안의 중복 `<style>` 2개 흡수), `radiology.css`, `therapy.css`(therapy.html 의 `<style>` 흡수), `style.css`(홈 전용)
- 4개 부서 HTML: 페이지 제목 → 탭 → 날짜 툴바 → 카드 순서로 통일. JS 가 쓰는 ID/클래스/요소 순서 유지(`.desk-section:nth-of-type`, `.nurse-tab` 순서 등)
- 12개 페이지 공통: 예전 사이드바 마크업 제거, `body.app`, `main.app-main`, Pretendard(CDN, 실패 시 맑은 고딕), viewport
- 나머지 페이지 CSS(마감일지/리포트/통계/스케줄/생성/점심/구매): 대리석 배경·예전 사이드바 규칙 제거, 색상·굵기·모서리·그림자를 토큰으로 일괄 치환, 고정 margin-left/너비 수정
- `desk.js` 가 주입하는 탭 스타일 4곳(수납/예약/OT/청소): 베이지·갈색 팔레트를 토큰으로 치환 (결제수단 색 등 의미 있는 색은 유지)
- 이모지 → SVG: 홈 제목들, 스케줄 인쇄, 물리치료 기간조회 잠금 아이콘, 원무과 엑셀 화살표
- 삭제: `public/logout.js` (로그아웃은 공통 헤더가 처리)
- `[hidden]` 전역 처리, 숫자 입력 우측 정렬, 표 헤더/행 높이/hover 통일, 필수 입력 표시(비급여 입력 모달)
- 작업 중 발견·수정: 원무과 진료실 입력 5개가 모두 펼쳐지던 문제(CSS 재작성 중 `.room-page` 숨김 규칙 누락) → 복구 후 캡처로 확인

**유지(변경 안 함)**: Firebase 데이터 구조, 권한 체계, 계산/인센티브/엑셀/저장 로직, JS 동작. 원무과 청소표 "송희 🐶" 표기는 저장 데이터 값이라 유지

### P14 — 스케줄 / 점심시간 / 로그인 / 병원 전환 진단 (2026-11-28)
**병원 전환 버튼이 안 보이는 원인 (코드 재점검 결과)**
- 표시 조건: `session.canSwitchHospital = access.hospitals.length > 1` (session.js) — 서버 권한 문서 `userAccess/{uid}` 의 hospitals(또는 superAdmin=true) 기준
- permissions.js `resolveAccess`: 권한 문서가 없으면 이메일 규칙 → admin@gy.med = 가양 1곳 → 버튼 없음 (의도된 보안 동작)
- hospital.js / login.js / auth-check.js / localStorage: 병원 선택 저장값(`hospitalId:{uid}`)은 허용 병원 안에서만 사용, 버튼 표시와 무관. 예전 전역 `hospitalId` 는 무시
- 운영 Firebase 에 권한 문서를 아직 만들지 않았음(승인 대기) → **코드만으로 해결 불가, 권한 문서 생성 필요**
- 추가 가능 원인 2가지를 새로 확인: ① 현재 운영 보안 규칙이 userAccess 읽기를 막는 경우(문서를 만들어도 안 보임) ② 콘솔 입력 형식 오류
- 조치: session.js 가 권한 문서 상태(found/missing/denied/error/invalid)를 기록하고, 관리자 계정이면 헤더 병원 이름 옆 ⓘ 에 원인과 UID·해결 방법을 표시. 권한은 넓히지 않음(형식 오류 문서는 이메일 규칙=소속 병원 1곳)
- 병원 전환 시 선택한 병원의 메인 화면(index.html)으로 이동하도록 변경

**디자인**
- schedule.html/css: 페이지 제목·바로가기(점심시간/스케줄 생성/인쇄), 공통 툴바(이전/다음 달, 연·월), 범례, 달력 재구성(요일 헤더, 일·공휴일·토 구분, 공휴일 이름, 오늘 표시, 부서별 휴무 입력칸 — 입력된 칸은 부서색). textarea 클래스·data-date 유지(schedule.js 저장/불러오기/생성기 반영 그대로). 인쇄 A4 가로 유지
- schedule-maker: 공통 페이지 제목/세그먼트 탭/버튼/카드 적용, CSS 토큰 기반 재작성(전역 label/input 규칙을 페이지 범위로 한정)
- lunch: 한쪽으로 치우친 원인 = `.lunch-layout`/`.lunch-card` 고정 1180px + min-width + 부모 flex 가운데 정렬(좁은 화면에서 왼쪽이 잘림) + 예전 사이드바용 여백 규칙. → 고정 폭·flex 제거, 공통 본문(.app-main) 기준선 사용, 표만 내부 가로 스크롤(부서·직원 열 고정). CSS 전면 재작성
- login: 공통 토큰 기반 카드, 두 병원 로고, 비밀번호 표시/숨기기, 로딩 표시, 오류 코드별 메시지(기존 "틀렸어용!" → 정식 문구), 모바일 대응. 인증 방식·세션 저장 방식·이동 로직 동일
- 4개 부서 페이지 디자인은 변경 없음

**테스트**: E2E 20/20 × 3회 연속 (신규: 로그인 실패 메시지·비밀번호 표시, 권한 문서 없음/형식 오류 진단, 전환 시 메인 이동·스케줄/점심 데이터 병원별, 스케줄·점심 저장 컬렉션, 1600/1280/1024px 중앙 정렬·제목 기준선, 모바일 스케줄/점심/로그인)
실행 못 함: 실제 운영 계정/권한 문서, 인쇄 결과물 실물, 실제 모바일 기기, 스케줄 생성기 자동 생성 결과 비교

## 테스트 결과 (2026-11-28, P13 이후)

| 테스트 | 결과 |
|---|---|
| 정적 검사 (JS 22, HTML 13, CSS 15) | 오류 0 |
| 보안 규칙 | 17/17 |
| 마이그레이션 | 8/8 |
| 권한 발급 | 4/4 |
| 브라우저 E2E (Edge) | 16/16 × 3회 연속 (신규: 화면 버튼으로 병원 전환·이동/새로고침 후 유지·마감 집계 병원별 확인, 모바일 390px 레이아웃) |

E2E 화면 캡처(데스크톱 12페이지 + 모바일 5페이지)를 직접 보고 레이아웃 확인. 실행 못 한 것: 실제 계정/운영 데이터, 엑셀 업로드·다운로드, 인쇄 결과물, 실제 모바일 기기, 수납관리·예약관리·청소 탭의 세부 입력 조작(화면은 열리고 오류 없음까지만 확인)

## 테스트 결과 (2026-11-27, 로컬 에뮬레이터 + 가짜 데이터)

| 테스트 | 결과 |
|---|---|
| `npm run check` 정적 검사 (JS 22, HTML 13, CSS 13) | 오류 0 |
| `test:rules` 보안 규칙 | 17/17 통과 |
| `test:migration` 마이그레이션 | 8/8 통과 |
| `test:access` 권한 발급 + permissions.js | 4/4 통과 |
| `test:e2e` 브라우저(Edge headless) | 15/15 통과 (3회 연속) |

실행 못 한 것(운영 환경 필요): 실제 계정 로그인, 실제 데이터 마이그레이션, 엑셀 업로드/다운로드, 스케줄 자동 생성 결과 비교, 모바일 실기기, Cloudflare 실제 캐시 헤더 — README/최종 보고 참고

## 테스트 도구 실행 메모 (이 PC)
- node_modules 를 OneDrive 에 두지 않기 위해 임시 폴더(scratchpad/tooling)에 설치 후 저장소를 junction 으로 연결해 실행했음
- 일반적으로는 저장소에서 `npm install` 후 `npm test` (Java 17 필요 - 설치되어 있음)
