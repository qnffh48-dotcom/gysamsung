# 병원 업무관리 시스템 (가양 / 방학 삼성정형외과)

정적 사이트(HTML/CSS/JS) + Firebase(Authentication, Firestore) + Cloudflare Pages.

> 진행 기록과 다음 할 일은 [TASKS.md](TASKS.md) 참고.

---

## 1. 폴더 구조

```text
/                         ← GitHub 저장소 루트 (= Cloudflare Pages 루트)
├─ public/                ← 사이트 원본 (여기 있는 파일만 배포됨)
│   ├─ *.html / *.css / *.js / 이미지
│   ├─ firebase.js        Firebase 초기화 (+ localhost 전용 에뮬레이터 모드)
│   ├─ permissions.js     병원·계정·페이지 권한 기준표 (단일 기준)
│   ├─ session.js         로그인/소속병원/역할 확정, 권한 없는 페이지 차단
│   ├─ hospital.js        hospitalCollection() — 병원별 컬렉션 이름의 유일한 진입점
│   ├─ role-check.js      보기 전용 처리, 물리치료 탭 제어, 오류 알림 (app-shell.js 를 불러옴)
│   ├─ app-shell.js       공통 사이드바 + 상단 헤더 (현재 병원/부서, 병원 전환, 계정, 홈, 로그아웃)
│   ├─ ui.css             공통 디자인 시스템 (디자인 토큰 + 레이아웃 + 공통 컴포넌트)
│   ├─ dept.css           4개 부서 페이지 공통 패턴 (문서 제목, 입력 행, 근무표 OT)
│   ├─ style.css          메인(홈) 화면 전용
│   ├─ desk/nurse/radiology/therapy.css  각 부서에만 필요한 스타일
│   ├─ utils.js           escapeHtml, 날짜, 금액, 오류 처리 공통 함수
│   ├─ nurse-store.js     간호과 수액/근무 기록 저장소 (Firestore)
│   └─ _headers           빌드 없이 배포할 때의 보수적 캐시 정책
├─ scripts/
│   ├─ build.mjs          배포 빌드 → dist/ (파일 해시 버전 자동 부여 + _headers 생성)
│   ├─ check.mjs          정적 검사 (문법, import, 누락 파일, 중복 id, 병원 접두사 누락 …)
│   ├─ provision-access.mjs  사용자 권한 문서(userAccess) 발급 — 관리자 SDK
│   ├─ migrate-legacy.mjs    예전(병원 구분 없는) 컬렉션 → 병원별 컬렉션 복사
│   └─ lib/admin.mjs
├─ tests/                 에뮬레이터 테스트 (보안 규칙 / 마이그레이션 / 권한 발급 / 브라우저 E2E)
├─ firestore.rules        Firestore 보안 규칙
├─ firebase.json, .firebaserc
├─ package.json, package-lock.json
├─ README.md, TASKS.md
└─ dist/                  빌드 결과 (git 에 올리지 않음)
```

## 2. 병원별 Firestore 컬렉션

모든 병원 업무 데이터는 `{병원ID}_{컬렉션}` 입니다. 병원ID: `gayang`(가양), `banghak`(방학).

| 컬렉션 | 문서 ID | 내용 | 쓰기 권한 |
|---|---|---|---|
| `{h}_mainData` | notices / urls / manualCards | 공지, URL, 매뉴얼 카드 | 관리자 |
| `{h}_manualContents` | manual_… | 매뉴얼 본문 | 관리자 |
| `{h}_schedules` | YYYY-M-D | TODAY OFF / 일일 스케줄 | 전 직원 |
| `{h}_scheduleMakers` | YYYY-M_부서 | 스케줄 자동 생성 결과/설정 | 전 직원 |
| `{h}_scheduleSettings` | balance_v5 | 스케줄 공평 보정값 (예전: 브라우저) | 전 직원 |
| `{h}_lunchSchedules` | YYYY-M | 점심시간표 | 전 직원 |
| `{h}_lunchNames` | default | 점심 명단 | 관리자 |
| `{h}_closings` | YYYY-M-D | 마감일지 (deskData, deskExtraData, nurseData, radiologyData, therapyData, ptData) | 부서별 필드 |
| `{h}_nurseClosing` | YYYY-M-D | 예전 간호 마감 (리포트 읽기용) | 관리자 |
| `{h}_deskCleaning` | YYYY-MM | 원무과 청소표 | 원무과 |
| `{h}_xraySchedules` | YYYY-M | X-ray 스케줄 | 영상의학과 |
| `{h}_statsRows` | YYYY-M | 통계 엑셀 업로드 결과 | 관리자 (읽기도 관리자) |
| `{h}_purchaseRequests` | YYYY-M-회차 | 물품/간식 구매 신청 | 전 직원 |
| `{h}_nurseFluidLogs` | YYYY-MM-DD | 수액 기록 (예전: 브라우저) | 간호과 |
| `{h}_nurseWorkSchedules` | YYYY-MM-DD | 간호 근무/OT 기록 (예전: 브라우저) | 간호과 |
| `{h}_nurseSettings` | fluidWorkers / scheduleEmployees | 간호과 직원 목록 (예전: 브라우저) | 간호과 |
| `userAccess` | Firebase uid | 사용자 권한 (병원·프로필·통합관리자) | **클라이언트 쓰기 불가** |

마감일지(`closings`) 필드별 수정 권한: 원무과 `deskData`,`deskExtraData` / 간호과 `nurseData` / 영상의학과 `radiologyData` / 물리치료 `therapyData`,`ptData`, `deskExtraData.reservation` / 의사: 보기만 / 관리자: 전체.
문서 삭제는 병원 관리자만 가능합니다.

## 3. 사용자 권한 구조

| 구분 | 계정 | 병원 | 권한 |
|---|---|---|---|
| 일반 직원 | `desk@`, `rad@`, `nurse@`, `doc@`, `pt1@`~`pt8@` | 이메일 도메인: `@gy.med`=가양, `@bh.med`=방학 | 기존 부서별 페이지 권한 그대로 (permissions.js) |
| 병원 관리자 | `admin@`, `os1@` | 소속 병원만 | 소속 병원 전체 데이터 관리 |
| 통합 관리자 | **명시적으로 지정한 계정만** | 가양·방학 | 병원 전환 가능 (전환 시 페이지 새로 고침) |

- 실제 판단 기준은 서버의 `userAccess/{uid}` 문서입니다. 이 문서는 `scripts/provision-access.mjs`(관리자 SDK)로만 만들고 바꿀 수 있습니다.
- `localStorage` 의 `hospitalId` 를 바꿔도 허용 병원 밖으로는 전환되지 않고, 직접 Firestore 를 호출해도 보안 규칙이 거부합니다.
- 다른 병원 추가 권한: `node scripts/provision-access.mjs --apply --grant banghak --email admin@gy.med`
- **병원 전환 버튼**은 권한 문서의 `hospitals` 에 두 병원이 모두 있는 계정(통합 관리자 포함)에게만 상단 헤더에 표시됩니다.
  권한 문서가 아직 없는 관리자 계정은 이메일 규칙으로 소속 병원 1곳만 허용되므로 버튼이 보이지 않습니다
  (헤더의 병원 표시 옆 ⓘ 아이콘에 이유가 표시됨). 선택한 병원은 계정별로 기억되어 새로고침·페이지 이동 후에도 유지됩니다.

### admin@gy.med 를 통합 관리자로 지정 (Firebase 콘솔에서 직접 만들 때)
1. Authentication → 사용자 → `admin@gy.med` 의 **사용자 UID** 복사
2. Firestore → 컬렉션 `userAccess` → 문서 ID = **그 UID** (이메일 아님)
3. 필드 (유형 정확히):

| 필드 | 유형 | 값 |
|---|---|---|
| `profile` | string | `admin` |
| `hospitals` | array | string `gayang`, string `banghak` |
| `homeHospital` | string | `gayang` |
| `superAdmin` | boolean | `true` |
| `active` | boolean | `true` |
| `email` | string | `admin@gy.med` (참고용) |

스크립트로 할 때: `npm run access -- --apply --super admin@gy.med` (먼저 `--apply` 없이 미리보기).

설정 후 확인 순서:
1. 새 버전 사이트에서 admin@gy.med 로 **로그아웃 후 다시 로그인**
2. 상단 헤더 오른쪽에 `[● 가양 | ● 방학]` 전환 버튼이 보이면 성공 → 방학 클릭 시 방학 메인 화면으로 이동
3. 버튼 대신 병원 이름 옆에 ⓘ 아이콘이 보이면 클릭 → 원인이 표시됨
   - **권한 문서 없음**: 문서 ID 가 UID 와 다르거나 컬렉션 이름 오타 (`userAccess`, 대소문자 구분)
   - **보안 규칙이 읽기 거부**: 현재 운영 중인 규칙이 `userAccess` 읽기를 허용하지 않음 → 새 `firestore.rules` 배포 필요 (5장 순서)
   - **형식 오류**: `hospitals` 를 array 가 아닌 문자열로, `superAdmin` 을 boolean 이 아닌 문자열로 입력한 경우 등 (잘못된 필드가 표시됨)
4. 예전 사이트(현재 운영 중인 Cloudflare 배포본)는 이 권한 문서를 사용하지 않습니다. 새 버전을 배포해야 이 동작이 적용됩니다.

## 디자인 시스템 (UI)

- 색상·글꼴·글자 크기·여백·모서리·그림자·컨트롤 높이는 모두 `ui.css` 맨 위의 CSS 변수(토큰)로 관리합니다.
  예: 포인트 색 `--primary`(네이비), 표 행 높이 `--row-h`, 입력창 높이 `--control-h`.
- 공통 컴포넌트 클래스: `page-head/page-title`(페이지 제목), `ui-tabs/ui-tab`(탭), `ui-subtabs`(하위 탭),
  `ui-toolbar`·`ui-date-nav`·`ui-step-btn`(날짜/필터), `ui-card`, `ui-table`, `ui-btn`(`primary`/`danger`/`sm`),
  `ui-input`, `ui-stat`(통계 카드), `ui-badge`, `ui-empty`(빈 화면), `ui-notice`, 토스트(`window.showToast`).
- 새 페이지를 만들 때: `<body class="app">`, `<main class="... app-main">`, CSS 는 `ui.css` → `style.css` → (부서면 `dept.css`) → 페이지 CSS 순서,
  스크립트에 `role-check.js` 포함 (사이드바/헤더가 자동으로 생김). 사이드바 메뉴는 `app-shell.js` 의 `NAV_GROUPS` 에서 관리합니다.
- JS 가 참조하는 기존 클래스/ID(`desk-top-tab`, `nurse-tab`, `tab-btn`, `therapy-top-tab`, `.desk-section` 순서 등)는 그대로 두고
  `ui-*` 클래스를 덧붙이는 방식입니다. 클래스 이름을 바꿀 때는 해당 JS 를 먼저 확인하세요.

## 4. 개발 / 테스트

```powershell
npm install                 # 처음 한 번 (node_modules 는 OneDrive 동기화 제외 권장)
npm run check               # 정적 검사
npm run build               # dist/ 생성
npm run test:rules          # 보안 규칙 테스트 (에뮬레이터, Java 필요)
npm run test:migration      # 마이그레이션 테스트 (에뮬레이터, 가짜 데이터)
npm run test:access         # 권한 발급 테스트
npm run test:e2e            # 브라우저 통합 테스트 (설치된 Edge 사용)
```

로컬에서 에뮬레이터로 사이트 보기: `npx firebase emulators:start --only firestore,auth --project demo-gysamsung` 실행 후
`npm run build` → `npx http-server dist -p 5500` → `http://127.0.0.1:5500/login.html?emulator=1`
(에뮬레이터 모드는 localhost 에서 `?emulator=1` 로 켰을 때만 동작, `?emulator=0` 으로 끔. 운영 주소에서는 절대 켜지지 않음)

## 5. 운영 반영 순서 (반드시 이 순서로)

> 모든 단계는 업무 시간 외에 진행하세요. 각 단계 전에 결과를 확인하고 다음 단계로 넘어갑니다.

### 0) 준비
1. **현재 보안 규칙 백업**: Firebase Console → Firestore → 규칙 → 현재 내용을 복사해 안전한 곳에 저장
2. **데이터 백업 (권장)**: Blaze 요금제라면 `gcloud firestore export gs://<버킷>/backup-YYYYMMDD`
   (Spark 요금제라면 최소한 아래 마이그레이션 조사 보고서를 보관)
3. **서비스 계정 키 발급**: Firebase Console → 프로젝트 설정 → 서비스 계정 → 새 비공개 키 생성
   → **저장소 폴더 밖**(예: `C:\keys\gysamsung.json`)에 저장. 절대 커밋/공유 금지. 작업 후 키 삭제 권장
   ```powershell
   $env:GOOGLE_APPLICATION_CREDENTIALS="C:\keys\gysamsung.json"
   ```

### 1) 기존 데이터 조사 (Dry Run — 쓰기 없음)
```powershell
npm run migrate
```
출력: 예전 컬렉션별 문서 수, 문서 ID 예시, 필드 이름, `hospitalId` 필드 분포, 병원별 컬렉션 현황, 분당/기타 컬렉션.
**값은 출력하지 않습니다** (환자 정보 비노출). 보고서는 `migration-reports/`(git 제외)에 저장됩니다.

### 2) 소속 병원 확인 → 복사
- 예전 코드는 병원과 관계없이 `closings`, `purchaseRequests`, `statsRows`, `xraySchedules`, `deskCleaning`, `nurseClosing` 에 저장했습니다.
  **방학점이 이 페이지들을 사용한 적이 있다면 두 병원 데이터가 같은 날짜 문서에 섞여 있을 수 있습니다.** → 방학점 사용 여부를 먼저 확인하세요.
- 가양점 데이터로 확인된 컬렉션만 지정합니다:
```powershell
npm run migrate -- --owner gayang --collections closings,purchaseRequests,statsRows,xraySchedules,deskCleaning,nurseClosing          # 미리보기
npm run migrate -- --owner gayang --collections closings,purchaseRequests,statsRows,xraySchedules,deskCleaning,nurseClosing --apply  # 복사 + 자동 검증
```
- 대상에 같은 ID 문서가 있으면 **덮어쓰지 않고** 보고합니다. 여러 번 실행해도 중복되지 않습니다.
- 검증: 문서 수, 누락, 내용(해시) 일치, 숫자 합계, 값 개수를 원본과 비교합니다. `--verify` 로 언제든 재검증.
- 새 사이트 배포 **전에** 예전 사이트가 그 사이 수정한 문서가 있으면 `--apply --refresh` 로 다시 맞출 수 있습니다 (배포 후 사용 금지).
- `schedules`, `mainData` 등 이미 병원 접두사를 쓰던 컬렉션의 예전(무접두) 사본이 남아 있다면 보고서의 "같은 ID·다른 내용" 을 보고 필요한 것만 판단합니다.
- 원본 컬렉션은 삭제하지 않습니다. 검증이 끝나고 충분한 기간 운영한 뒤 별도로 결정하세요.

### 3) 사용자 권한 문서 발급
```powershell
npm run access                                   # 미리보기: 계정별 병원/프로필, 미등록(unknown) 계정 목록
npm run access -- --apply                        # 발급
npm run access -- --apply --super <통합관리자 이메일>   # 필요할 때만, 명시한 계정만
```
`unknown` 으로 나온 계정은 보안 규칙 적용 후 접속할 수 없습니다. 필요한 계정이면 알려 주시면 권한표에 추가합니다.

### 4) 사이트 배포 (Cloudflare Pages)
설정(Settings → Builds & deployments):
- Root directory: `/` (저장소 루트)
- Build command: `node scripts/build.mjs`
- Build output directory: `dist`
- 환경 변수(선택): `SKIP_DEPENDENCY_INSTALL=1` (빌드에 npm 패키지가 필요 없으므로 설치 생략. 지원되지 않으면 설치 후 빌드되며 시간만 조금 더 걸림)

GitHub 에 push 하면 자동 배포됩니다. 배포 후 각 계정으로 로그인해 데이터가 보이는지 확인합니다.

### 5) 보안 규칙 배포
```powershell
npm run test:rules                                    # 먼저 에뮬레이터 테스트 통과 확인
npx firebase login
npx firebase deploy --only firestore:rules --project gysamsung-22507
```
배포 후 각 부서 계정으로 저장/조회가 되는지 확인합니다.

### 6) Firebase 콘솔 권장 설정
- Authentication → 설정 → 사용자 작업: **"가입(create) 사용" 해제** (외부인이 공개 API 키로 계정을 만드는 것 방지)
- Authentication → 설정: **이메일 열거 보호** 사용
- Google Cloud Console → API 및 서비스 → 사용자 인증 정보 → 브라우저 API 키에 **HTTP 리퍼러 제한** (운영 도메인만)

## 6. 캐시 / 업데이트 정책

| 대상 | Cache-Control | 이유 |
|---|---|---|
| HTML (`/`, `/desk`, `*.html`) | `no-cache` | 항상 최신 HTML → 최신 JS/CSS 주소를 받음 |
| JS / CSS (빌드 시 `?v=내용해시`) | `max-age=31536000, immutable` | 내용이 바뀌면 주소가 바뀌므로 오래 캐시해도 안전 |
| 이미지 | `max-age=86400` | 하루 캐시 |

- ES module 사이의 `import` 에도 해시가 붙어 구버전/신버전 모듈이 섞이지 않습니다.
- 빌드 없이 `public/` 을 그대로 배포하면 `public/_headers` 의 보수적 정책(JS/CSS 도 매번 확인)이 적용됩니다.
- Service Worker 는 사용하지 않습니다.
- Cloudflare 대시보드에 별도 **Cache Rules / Page Rules** 가 있다면 `_headers` 와 충돌할 수 있으니 확인하세요 (HTML 을 캐시하는 규칙이 있으면 삭제 권장).
- 외부 라이브러리 버전 고정: chart.js@4.6.2, xlsx@0.18.5 (기존에 받던 최신 버전과 동일), bootstrap-icons@1.11.3, Firebase 10.12.0

## 7. 문제가 생겼을 때 복구

| 상황 | 복구 방법 |
|---|---|
| 새 사이트에 문제 | Cloudflare Pages → Deployments → 이전 배포 → **Rollback to this deployment** |
| 보안 규칙 때문에 업무 불가 | Firebase Console → Firestore → 규칙 → 0) 단계에서 백업한 규칙을 붙여넣고 게시 (또는 규칙 기록에서 이전 버전 선택) |
| 소스 코드 | `git log` 로 확인 후 `git revert <커밋>` / 원본 상태: 태그 `baseline-original` |
| 데이터 | 예전 컬렉션은 그대로 남아 있음 → 예전 사이트로 롤백하면 그대로 동작. 단, 새 사이트에서 새로 입력한 내용은 `gayang_*`/`banghak_*` 에만 있으므로 롤백 전에 확인 |
| 권한 문서 오류 | `npm run access -- --apply --update` 로 이메일 규칙에 맞게 재발급 |

비상시 규칙을 완전히 열어야 한다면 (임시, 로그인 사용자만):
```
rules_version = '2';
service cloud.firestore { match /databases/{database}/documents { match /{document=**} { allow read, write: if request.auth != null; } } }
```
(병원 분리 보호가 없어지므로 원인 해결 후 즉시 되돌릴 것)
