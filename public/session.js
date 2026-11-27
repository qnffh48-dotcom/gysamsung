/*
 * session.js
 * ------------------------------------------------------------
 * 로그인 사용자 / 소속 병원 / 역할을 "한 번" 확정하는 모듈.
 *
 * - top-level await 로 인증 상태가 확정될 때까지 이 모듈을 import 하는
 *   모든 페이지 스크립트의 실행을 멈춥니다. → 병원이 확정되기 전에는
 *   어떤 Firestore 요청도 나가지 않습니다.
 * - 병원 ID 는 서버 권한 문서(userAccess/{uid})에서 허용된 목록 안에서만
 *   선택됩니다. localStorage 값을 바꿔도 허용되지 않은 병원으로는 전환되지 않고,
 *   설령 우회하더라도 firestore.rules 가 서버에서 차단합니다.
 * - 다른 탭에서 로그아웃/다른 계정 로그인이 일어나면 페이지를 다시 불러와
 *   이전 계정·병원의 데이터가 화면에 남지 않도록 합니다.
 */

import {
    auth,
    db,
    doc,
    getDoc,
    onAuthStateChanged,
    signOut
} from "./firebase.js";

import {
    HOSPITALS,
    PROFILES,
    resolveAccess,
    isValidHospitalId,
    pageAccess,
    pageFromPath
} from "./permissions.js";

const LEGACY_HOSPITAL_KEY = "hospitalId";
const NEVER = new Promise(() => {});

function selectedHospitalKey(uid) {
    return `hospitalId:${uid}`;
}

function safeGet(key) {
    try { return localStorage.getItem(key); } catch (_) { return null; }
}

function safeSet(key, value) {
    try { localStorage.setItem(key, value); } catch (_) { /* 무시 */ }
}

function safeRemove(key) {
    try { localStorage.removeItem(key); } catch (_) { /* 무시 */ }
}

function firstAuthState() {
    return new Promise(resolve => {
        const unsubscribe = onAuthStateChanged(auth, user => {
            unsubscribe();
            resolve(user);
        });
    });
}

/**
 * 권한 문서 읽기
 * status: "found"(있음) / "missing"(문서 없음) / "denied"(보안 규칙이 읽기 거부) / "error"(네트워크 등)
 * 병원 전환 버튼이 보이지 않을 때 원인을 화면에 표시하는 데 사용합니다.
 */
async function loadAccessDoc(uid) {
    try {
        const snap = await getDoc(doc(db, "userAccess", uid));
        return snap.exists()
            ? { data: snap.data(), status: "found" }
            : { data: null, status: "missing" };
    } catch (error) {
        /*
         * 보안 규칙 배포 전(또는 권한 문서 미발급)에는 읽기가 실패할 수 있습니다.
         * 이 경우 이메일 규칙으로 계산하며, 실제 데이터 접근은 서버 규칙이 다시 검사합니다.
         */
        console.warn("[session] 권한 문서를 읽지 못해 이메일 규칙을 사용합니다.", error?.code || error);
        return {
            data: null,
            status: error?.code === "permission-denied" ? "denied" : "error"
        };
    }
}

/** 권한 문서 필드 형식 점검 (Firebase 콘솔에서 직접 만들 때 흔한 실수 안내용) */
function accessDocProblemsOf(data) {
    const problems = [];

    if (!Object.hasOwn(PROFILES, data.profile)) {
        problems.push(`profile 값 "${String(data.profile ?? "")}" 이(가) 올바르지 않습니다 (예: admin)`);
    }

    if (!Array.isArray(data.hospitals)) {
        problems.push("hospitals 는 array(배열) 유형이어야 합니다");
    } else if (!data.hospitals.some(isValidHospitalId)) {
        problems.push("hospitals 에 gayang 또는 banghak 이 없습니다");
    } else if (data.hospitals.some(h => !isValidHospitalId(h))) {
        problems.push("hospitals 에 알 수 없는 값이 있습니다 (gayang, banghak 만 사용)");
    }

    if ("superAdmin" in data && typeof data.superAdmin !== "boolean") {
        problems.push("superAdmin 은 boolean 유형(true/false)이어야 합니다 (문자열 \"true\" 아님)");
    }

    if ("active" in data && typeof data.active !== "boolean") {
        problems.push("active 는 boolean 유형(true/false)이어야 합니다");
    }

    if ("homeHospital" in data && !isValidHospitalId(data.homeHospital)) {
        problems.push("homeHospital 은 gayang 또는 banghak 이어야 합니다");
    }

    return problems;
}

async function buildSession() {
    const user = await firstAuthState();

    if (!user) {
        location.replace("login.html");
        await NEVER;
    }

    const loaded = await loadAccessDoc(user.uid);
    let accessDocStatus = loaded.status;
    const accessDocProblems = loaded.data ? accessDocProblemsOf(loaded.data) : [];

    let access = resolveAccess(user.email, loaded.data);

    /*
     * 권한 문서는 있지만 형식이 잘못된 경우(콘솔 입력 실수 등):
     * 화면은 이메일 규칙(소속 병원 1곳)으로 열고, 무엇이 잘못됐는지 헤더에 표시합니다.
     * 서버 보안 규칙은 문서 내용 그대로 다시 검사하므로 권한이 넓어지지 않습니다.
     */
    if (accessDocProblems.length) {
        accessDocStatus = "invalid";
        if (!access && loaded.data.active !== false) {
            access = resolveAccess(user.email, null);
        }
    }

    if (!access) {
        alert("등록되지 않은 계정입니다.");
        await clearClientState();
        try { await signOut(auth); } catch (_) { /* 무시 */ }
        location.replace("login.html");
        await NEVER;
    }

    /*
     * 접근 권한이 없는 페이지: 페이지 스크립트가 데이터를 요청하기 전에 차단
     * (모든 페이지 스크립트는 이 모듈을 기다리므로 여기서 멈추면 아무 요청도 나가지 않음)
     */
    if (pageAccess(access, pageFromPath(location.pathname)) === "none") {
        alert("접근 권한이 없습니다.");
        location.replace("index.html");
        await NEVER;
    }

    /* 예전 버전이 남긴 전역 hospitalId 는 더 이상 사용하지 않음 */
    safeRemove(LEGACY_HOSPITAL_KEY);

    let hospitalId = access.homeHospital;

    if (access.hospitals.length > 1) {
        const saved = safeGet(selectedHospitalKey(user.uid));
        if (isValidHospitalId(saved) && access.hospitals.includes(saved)) {
            hospitalId = saved;
        }
    }

    return Object.freeze({
        user,
        uid: user.uid,
        email: access.email,
        access,
        hospitalId,
        hospital: HOSPITALS[hospitalId],
        canSwitchHospital: access.hospitals.length > 1,
        accessDocStatus,
        accessDocProblems
    });
}

export const session = await buildSession();

/* 다른 탭에서 로그아웃 / 계정 전환 → 즉시 화면 정리 */
onAuthStateChanged(auth, user => {
    if (!user) {
        location.replace("login.html");
        return;
    }

    if (user.uid !== session.uid) {
        location.reload();
    }
});

/**
 * 통합 관리자 병원 전환. 허용된 병원만 가능하며, 전환 후 해당 병원의 메인 화면을
 * 새로 불러와 이전 병원의 데이터·이벤트·화면 상태를 모두 버립니다.
 */
export function switchHospital(id) {
    if (!session.access.hospitals.includes(id)) {
        alert("해당 병원에 대한 접근 권한이 없습니다.");
        return false;
    }

    if (id === session.hospitalId) return true;

    /* 선택한 병원의 메인 화면으로 이동 (모든 페이지가 새 병원 기준으로 다시 읽힘) */
    safeSet(selectedHospitalKey(session.uid), id);
    location.href = "index.html";
    return true;
}

/**
 * 로그아웃/계정 전환 시 브라우저에 남는 병원·계정 상태를 정리합니다.
 * (아이디 저장 같은 개인 설정과, 아직 서버로 옮기지 않은 업무 데이터는 지우지 않습니다.)
 */
export async function clearClientState() {
    safeRemove(LEGACY_HOSPITAL_KEY);

    /*
     * 앱이 sessionStorage 에 남긴 값만 지웁니다.
     * (sessionStorage.clear() 는 Firebase 로그인 정보까지 지우므로 사용하지 않음)
     */
    try {
        Object.keys(sessionStorage)
            .filter(key => key.startsWith("nurseLocalMigrated:"))
            .forEach(key => sessionStorage.removeItem(key));
    } catch (_) { /* 무시 */ }
}

export async function logout() {
    await clearClientState();
    await signOut(auth);
    location.replace("login.html");
}
