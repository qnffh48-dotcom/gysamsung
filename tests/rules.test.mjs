/*
 * Firestore 보안 규칙 테스트 (에뮬레이터 전용 - 운영 데이터에 접근하지 않음)
 *   npm run test:rules
 * 프로젝트 ID 가 demo- 로 시작하므로 실제 Firebase 프로젝트와 연결되지 않습니다.
 */
import { test, before, after, beforeEach } from "node:test";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import {
    initializeTestEnvironment,
    assertFails,
    assertSucceeds
} from "@firebase/rules-unit-testing";
import { doc, getDoc, setDoc, deleteDoc, collection, getDocs } from "firebase/firestore";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const PROJECT_ID = "demo-gysamsung";

let env;

/* userAccess 문서 (provision-access.mjs 가 만드는 형식과 동일) */
const USERS = {
    gyAdmin:   { email: "admin@gy.med", profile: "admin", hospitals: ["gayang"] },
    gyDesk:    { email: "desk@gy.med",  profile: "desk",  hospitals: ["gayang"] },
    gyNurse:   { email: "nurse@gy.med", profile: "nurse", hospitals: ["gayang"] },
    gyRad:     { email: "rad@gy.med",   profile: "rad",   hospitals: ["gayang"] },
    gyDoc:     { email: "doc@gy.med",   profile: "doc",   hospitals: ["gayang"] },
    gyPt2:     { email: "pt2@gy.med",   profile: "pt2",   hospitals: ["gayang"] },
    bhAdmin:   { email: "admin@bh.med", profile: "admin", hospitals: ["banghak"] },
    bhDesk:    { email: "desk@bh.med",  profile: "desk",  hospitals: ["banghak"] },
    superUser: { email: "boss@gy.med",  profile: "admin", hospitals: ["gayang", "banghak"], superAdmin: true },
    disabled:  { email: "old@gy.med",   profile: "desk",  hospitals: ["gayang"], active: false }
};

function as(key) {
    const u = USERS[key];
    return env.authenticatedContext(key, { email: u.email }).firestore();
}

/* 권한 문서가 없는 로그인 사용자 (전환기 / 미등록 계정) */
function noAccessUser() {
    return env.authenticatedContext("noaccess", { email: "desk@gy.med" }).firestore();
}

before(async () => {
    env = await initializeTestEnvironment({
        projectId: PROJECT_ID,
        firestore: {
            rules: readFileSync(join(ROOT, "firestore.rules"), "utf8"),
            host: "127.0.0.1",
            port: 8080
        }
    });
});

after(async () => {
    await env?.cleanup();
});

beforeEach(async () => {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
        const db = ctx.firestore();
        for (const [uid, u] of Object.entries(USERS)) {
            await setDoc(doc(db, "userAccess", uid), {
                email: u.email,
                profile: u.profile,
                hospitals: u.hospitals,
                homeHospital: u.hospitals[0],
                superAdmin: u.superAdmin === true,
                active: u.active !== false
            });
        }
        await setDoc(doc(db, "gayang_closings", "2026-7-1"), {
            deskData: { room1: { 급여: 1000 } },
            deskExtraData: { summary: { new: 3 }, reservation: { r1: { a: 1 } } },
            nurseData: { room1: { fluidNew: 1 } }
        });
        await setDoc(doc(db, "banghak_closings", "2026-7-1"), { deskData: { room1: { 급여: 5 } } });
        await setDoc(doc(db, "gayang_statsRows", "2026-7"), { rows: [] });
        await setDoc(doc(db, "closings", "2026-7-1"), { legacy: true });
        await setDoc(doc(db, "bundang_closings", "2026-7-1"), { legacy: true });
    });
});

/* ---------- 인증 / 기본 거부 ---------- */

test("로그인하지 않은 사용자는 모든 데이터 접근 불가", async () => {
    const db = env.unauthenticatedContext().firestore();
    await assertFails(getDoc(doc(db, "gayang_closings", "2026-7-1")));
    await assertFails(setDoc(doc(db, "gayang_schedules", "2026-7-1"), { doctor: "x" }));
    await assertFails(getDoc(doc(db, "userAccess", "gyDesk")));
});

test("권한 문서가 없는 로그인 사용자는 접근 불가", async () => {
    const db = noAccessUser();
    await assertFails(getDoc(doc(db, "gayang_closings", "2026-7-1")));
    await assertFails(setDoc(doc(db, "gayang_schedules", "2026-7-1"), { doctor: "x" }));
});

test("비활성화된 계정은 접근 불가", async () => {
    await assertFails(getDoc(doc(as("disabled"), "gayang_closings", "2026-7-1")));
});

test("병원 구분 없는 예전 컬렉션 / 분당 / 알 수 없는 컬렉션은 클라이언트 접근 불가", async () => {
    const db = as("superUser");
    await assertFails(getDoc(doc(db, "closings", "2026-7-1")));
    await assertFails(getDoc(doc(db, "bundang_closings", "2026-7-1")));
    await assertFails(setDoc(doc(db, "bundang_closings", "x"), { a: 1 }));
    await assertFails(getDoc(doc(db, "gayang_unknownThing", "x")));
    await assertFails(setDoc(doc(db, "gayang_unknownThing", "x"), { a: 1 }));
});

/* ---------- 권한 문서 보호 ---------- */

test("권한 문서는 본인 것만 읽을 수 있고 아무도 수정할 수 없음", async () => {
    await assertSucceeds(getDoc(doc(as("gyDesk"), "userAccess", "gyDesk")));
    await assertFails(getDoc(doc(as("gyDesk"), "userAccess", "gyAdmin")));
    await assertFails(setDoc(doc(as("gyDesk"), "userAccess", "gyDesk"), { profile: "admin", superAdmin: true, hospitals: ["gayang", "banghak"] }));
    await assertFails(setDoc(doc(as("gyAdmin"), "userAccess", "gyDesk"), { profile: "admin" }));
    await assertFails(setDoc(doc(as("superUser"), "userAccess", "newUser"), { profile: "admin" }));
    await assertFails(setDoc(doc(noAccessUser(), "userAccess", "noaccess"), { profile: "admin", hospitals: ["gayang"] }));
    await assertSucceeds(getDoc(doc(as("superUser"), "userAccess", "gyDesk")));
});

/* ---------- 병원 분리 ---------- */

test("가양 직원은 방학 데이터를 읽거나 쓸 수 없음", async () => {
    const db = as("gyDesk");
    await assertSucceeds(getDoc(doc(db, "gayang_closings", "2026-7-1")));
    await assertFails(getDoc(doc(db, "banghak_closings", "2026-7-1")));
    await assertFails(setDoc(doc(db, "banghak_closings", "2026-7-2"), { deskData: {} }));
    await assertFails(getDocs(collection(db, "banghak_purchaseRequests")));
});

test("방학 직원은 가양 데이터를 읽거나 쓸 수 없음", async () => {
    const db = as("bhDesk");
    await assertSucceeds(getDoc(doc(db, "banghak_closings", "2026-7-1")));
    await assertFails(getDoc(doc(db, "gayang_closings", "2026-7-1")));
    await assertFails(setDoc(doc(db, "gayang_schedules", "2026-7-1"), { doctor: "x" }));
});

test("병원 관리자도 다른 병원에는 접근 불가", async () => {
    await assertFails(getDoc(doc(as("gyAdmin"), "banghak_closings", "2026-7-1")));
    await assertFails(getDoc(doc(as("bhAdmin"), "gayang_closings", "2026-7-1")));
});

test("통합 관리자는 두 병원 모두 접근 가능", async () => {
    const db = as("superUser");
    await assertSucceeds(getDoc(doc(db, "gayang_closings", "2026-7-1")));
    await assertSucceeds(getDoc(doc(db, "banghak_closings", "2026-7-1")));
    await assertSucceeds(setDoc(doc(db, "banghak_mainData", "notices"), { items: ["공지"] }));
    await assertSucceeds(getDoc(doc(db, "banghak_statsRows", "2026-7")));
});

/* ---------- 부서 권한 ---------- */

test("마감일지: 원무과는 deskData/deskExtraData 만 수정", async () => {
    const db = as("gyDesk");
    await assertSucceeds(setDoc(doc(db, "gayang_closings", "2026-7-1"), { deskData: { room1: { 급여: 2000 } } }, { merge: true }));
    await assertSucceeds(setDoc(doc(db, "gayang_closings", "2026-7-2"), { deskData: {}, deskExtraData: {} }));
    await assertFails(setDoc(doc(db, "gayang_closings", "2026-7-1"), { nurseData: { room1: { fluidNew: 9 } } }, { merge: true }));
    await assertFails(setDoc(doc(db, "gayang_closings", "2026-7-1"), { ptData: {} }, { merge: true }));
});

test("마감일지: 간호과는 nurseData 만, 영상의학과는 radiologyData 만 수정", async () => {
    await assertSucceeds(setDoc(doc(as("gyNurse"), "gayang_closings", "2026-7-1"), { nurseData: { room1: { fluidNew: 2 } } }, { merge: true }));
    await assertFails(setDoc(doc(as("gyNurse"), "gayang_closings", "2026-7-1"), { deskData: {} }, { merge: true }));
    await assertSucceeds(setDoc(doc(as("gyRad"), "gayang_closings", "2026-7-1"), { radiologyData: { carm_os1: "3" } }, { merge: true }));
    await assertFails(setDoc(doc(as("gyRad"), "gayang_closings", "2026-7-1"), { nurseData: {} }, { merge: true }));
});

test("마감일지: 물리치료는 therapyData/ptData 와 원무 예약(reservation)만 수정", async () => {
    const db = as("gyPt2");
    await assertSucceeds(setDoc(doc(db, "gayang_closings", "2026-7-1"), { therapyData: { room1: {} }, ptData: { pt2: {} } }, { merge: true }));
    await assertSucceeds(setDoc(doc(db, "gayang_closings", "2026-7-1"), { deskExtraData: { reservation: { r1: { a: 2 } } } }, { merge: true }));
    await assertFails(setDoc(doc(db, "gayang_closings", "2026-7-1"), { deskExtraData: { summary: { new: 99 } } }, { merge: true }));
    await assertFails(setDoc(doc(db, "gayang_closings", "2026-7-1"), { deskData: {} }, { merge: true }));
});

test("마감일지: 의사 계정은 보기만 가능", async () => {
    const db = as("gyDoc");
    await assertSucceeds(getDoc(doc(db, "gayang_closings", "2026-7-1")));
    await assertFails(setDoc(doc(db, "gayang_closings", "2026-7-1"), { deskData: {} }, { merge: true }));
});

test("스케줄 / 구매신청은 전 직원 입력 가능 (기존 권한 유지)", async () => {
    for (const key of ["gyDesk", "gyNurse", "gyRad", "gyDoc", "gyPt2"]) {
        await assertSucceeds(setDoc(doc(as(key), "gayang_schedules", "2026-7-1"), { doctor: key }, { merge: true }));
        await assertSucceeds(setDoc(doc(as(key), "gayang_purchaseRequests", "2026-7-1"), { items: [] }, { merge: true }));
    }
});

test("공지/매뉴얼/통계는 관리자 전용", async () => {
    await assertFails(setDoc(doc(as("gyDesk"), "gayang_mainData", "notices"), { items: ["x"] }));
    await assertSucceeds(getDoc(doc(as("gyDesk"), "gayang_mainData", "notices")));
    await assertSucceeds(setDoc(doc(as("gyAdmin"), "gayang_mainData", "notices"), { items: ["x"] }));
    await assertFails(getDoc(doc(as("gyDesk"), "gayang_statsRows", "2026-7")));
    await assertSucceeds(getDoc(doc(as("gyAdmin"), "gayang_statsRows", "2026-7")));
    await assertFails(setDoc(doc(as("gyNurse"), "gayang_statsRows", "2026-7"), { rows: [] }));
});

test("부서 전용 컬렉션: 청소표=원무, X-ray=영상, 수액/근무=간호", async () => {
    await assertSucceeds(setDoc(doc(as("gyDesk"), "gayang_deskCleaning", "2026-07"), { tempCleaning: {} }));
    await assertFails(setDoc(doc(as("gyNurse"), "gayang_deskCleaning", "2026-07"), { tempCleaning: {} }));
    await assertSucceeds(setDoc(doc(as("gyRad"), "gayang_xraySchedules", "2026-7"), { a: "OFF" }));
    await assertFails(setDoc(doc(as("gyDesk"), "gayang_xraySchedules", "2026-7"), { a: "OFF" }));
    await assertSucceeds(setDoc(doc(as("gyNurse"), "gayang_nurseFluidLogs", "2026-07-01"), { workers: {} }));
    await assertFails(setDoc(doc(as("gyDesk"), "gayang_nurseFluidLogs", "2026-07-01"), { workers: {} }));
    await assertSucceeds(getDoc(doc(as("gyDesk"), "gayang_nurseFluidLogs", "2026-07-01")));
});

test("문서 삭제는 병원 관리자만", async () => {
    await assertFails(deleteDoc(doc(as("gyDesk"), "gayang_closings", "2026-7-1")));
    await assertFails(deleteDoc(doc(as("bhAdmin"), "gayang_closings", "2026-7-1")));
    await assertSucceeds(deleteDoc(doc(as("gyAdmin"), "gayang_closings", "2026-7-1")));
});
