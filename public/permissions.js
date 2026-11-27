/*
 * permissions.js
 * ------------------------------------------------------------
 * 병원 / 계정 / 페이지 권한의 "단일 기준표".
 *
 * - 이 파일은 화면(UI) 제어용입니다. 실제 데이터 보호는 firestore.rules가 담당합니다.
 * - firestore.rules 와 scripts/provision-access.mjs 도 같은 기준을 사용합니다.
 *   (권한을 바꿀 때는 세 곳을 함께 수정하고 `npm run test:rules`로 확인)
 * - Firebase 모듈을 import 하지 않는 순수 모듈이라 Node(스크립트/테스트)에서도 사용합니다.
 */

/* =========================
   병원
========================= */

export const HOSPITALS = Object.freeze({
    gayang: Object.freeze({
        id: "gayang",
        name: "가양삼성정형외과",
        logo: "logo.png",
        emailDomain: "gy.med"
    }),
    banghak: Object.freeze({
        id: "banghak",
        name: "방학삼성정형외과",
        logo: "logo-banghak.png.png",
        emailDomain: "bh.med"
    })
});

export const HOSPITAL_IDS = Object.freeze(Object.keys(HOSPITALS));

export function isValidHospitalId(id) {
    return typeof id === "string" && HOSPITAL_IDS.includes(id);
}

/** 로그인 이메일 도메인 → 기본 소속 병원 (모르는 도메인이면 null) */
export function hospitalFromEmail(email) {
    const domain = String(email || "").toLowerCase().split("@")[1] || "";
    const found = HOSPITAL_IDS.find(id => HOSPITALS[id].emailDomain === domain);
    return found || null;
}

/* =========================
   페이지
========================= */

export const PAGE_MAP = Object.freeze({
    "index.html": "main",
    "": "main",
    "schedule.html": "schedule",
    "schedule-maker.html": "schedule",
    "lunch.html": "lunch",
    "desk.html": "desk",
    "nurse.html": "nurse",
    "radiology.html": "radiology",
    "therapy.html": "therapy",
    "closing.html": "closing",
    "closing-report.html": "closingReport",
    "stats.html": "stats",
    "purchase.html": "purchase"
});

export const ALL_PT_TABS = Object.freeze([
    "therapy-temp1",
    "therapy-temp2",
    "therapy-temp3",
    "therapy-temp4",
    "therapy-temp5",
    "therapy-temp6",
    "therapy-temp7",
    "therapy-temp8"
]);

/* =========================
   계정 프로필 (기존 role-check.js 규칙을 그대로 옮김)
   key = 이메일 @ 앞부분
========================= */

function ptProfile(tabId) {
    return {
        role: "staff",
        dept: "therapy",
        editPages: ["schedule", "therapy"],
        viewPages: ["main", "closing", "desk", "radiology", "nurse"],
        blockedPages: ["stats", "closingReport"],
        allowedPtTabs: [tabId],
        therapyAdmin: false
    };
}

const ADMIN_PROFILE = {
    role: "hospitalAdmin",
    dept: "admin",
    editPages: ["*"],
    viewPages: [],
    blockedPages: [],
    allowedPtTabs: [...ALL_PT_TABS],
    therapyAdmin: true
};

export const PROFILES = Object.freeze({
    /* 병원 관리자 (기존 fullAccessUsers: admin@, os1@) */
    admin: ADMIN_PROFILE,
    os1: ADMIN_PROFILE,

    desk: {
        role: "staff",
        dept: "desk",
        editPages: ["schedule", "desk"],
        viewPages: ["main", "closing", "radiology", "nurse", "therapy"],
        blockedPages: ["stats", "closingReport"],
        allowedPtTabs: [],
        therapyAdmin: false
    },

    rad: {
        role: "staff",
        dept: "radiology",
        editPages: ["schedule", "radiology"],
        viewPages: ["main", "closing", "desk", "nurse", "therapy"],
        blockedPages: ["stats", "closingReport"],
        allowedPtTabs: [],
        therapyAdmin: false
    },

    nurse: {
        role: "staff",
        dept: "nurse",
        editPages: ["schedule", "nurse"],
        viewPages: ["main", "closing", "desk", "radiology", "therapy"],
        blockedPages: ["stats", "closingReport"],
        allowedPtTabs: [],
        therapyAdmin: false
    },

    doc: {
        role: "staff",
        dept: "doctor",
        editPages: ["schedule"],
        viewPages: ["main", "desk", "radiology", "nurse", "therapy"],
        blockedPages: ["stats", "closing", "closingReport"],
        allowedPtTabs: [],
        therapyAdmin: false
    },

    /* PT1: 물리치료 관리자 - 마감일지 + PT1~PT8 전체 */
    pt1: {
        ...ptProfile("therapy-temp1"),
        allowedPtTabs: [...ALL_PT_TABS],
        therapyAdmin: true
    },
    pt2: ptProfile("therapy-temp2"),
    pt3: ptProfile("therapy-temp3"),
    pt4: ptProfile("therapy-temp4"),
    pt5: ptProfile("therapy-temp5"),
    pt6: ptProfile("therapy-temp6"),
    pt7: ptProfile("therapy-temp7"),
    pt8: ptProfile("therapy-temp8")
});

/** 이메일로 기본 프로필 키 찾기 (admin@gy.med → "admin") */
export function profileKeyFromEmail(email) {
    const local = String(email || "").toLowerCase().split("@")[0] || "";
    return Object.hasOwn(PROFILES, local) ? local : null;
}

/**
 * 서버에 저장된 권한 문서(userAccess/{uid})로부터 최종 접근 정보를 계산합니다.
 *
 * accessDoc 이 있으면 그것이 기준입니다 (관리자 스크립트로만 작성 가능 → 위조 불가).
 * accessDoc 이 없으면(전환기) 이메일 규칙으로 계산합니다.
 *   이 경우에도 실제 DB 접근은 firestore.rules 가 다시 검사합니다.
 *
 * @returns {null | {
 *   email, profileKey, role, dept, superAdmin,
 *   hospitals: string[], homeHospital, rule, source
 * }}
 */
export function resolveAccess(email, accessDoc = null) {
    const lowerEmail = String(email || "").toLowerCase();

    if (accessDoc) {
        if (accessDoc.active === false) return null;

        const profileKey = Object.hasOwn(PROFILES, accessDoc.profile)
            ? accessDoc.profile
            : null;

        if (!profileKey) return null;

        const superAdmin = accessDoc.superAdmin === true;

        const hospitals = superAdmin
            ? [...HOSPITAL_IDS]
            : (Array.isArray(accessDoc.hospitals) ? accessDoc.hospitals : [])
                .filter(isValidHospitalId);

        if (hospitals.length === 0) return null;

        const homeHospital = isValidHospitalId(accessDoc.homeHospital) &&
            hospitals.includes(accessDoc.homeHospital)
            ? accessDoc.homeHospital
            : hospitals[0];

        return buildAccess(lowerEmail, profileKey, hospitals, homeHospital, superAdmin, "server");
    }

    /* 전환기: 서버 권한 문서가 아직 없음 → 이메일 규칙 */
    const homeHospital = hospitalFromEmail(lowerEmail);
    const profileKey = profileKeyFromEmail(lowerEmail);

    if (!homeHospital || !profileKey) return null;

    return buildAccess(lowerEmail, profileKey, [homeHospital], homeHospital, false, "email");
}

function buildAccess(email, profileKey, hospitals, homeHospital, superAdmin, source) {
    const profile = PROFILES[profileKey];

    return Object.freeze({
        email,
        profileKey,
        role: superAdmin ? "superAdmin" : profile.role,
        dept: profile.dept,
        superAdmin,
        isAdmin: superAdmin || profile.role === "hospitalAdmin",
        hospitals: Object.freeze([...hospitals]),
        homeHospital,
        rule: profile,
        source
    });
}

/* =========================
   페이지 권한 판정
========================= */

/** @returns {"edit" | "view" | "none"} */
export function pageAccess(access, page) {
    if (!access) return "none";

    /* 물품 구매 신청: 기존처럼 모든 로그인 사용자 */
    if (page === "purchase") return "edit";

    if (access.isAdmin) return "edit";

    const rule = access.rule;

    if (!page) return "none";
    if (rule.blockedPages.includes(page)) return "none";
    if (rule.editPages.includes("*") || rule.editPages.includes(page)) return "edit";
    if (rule.viewPages.includes(page)) return "view";

    return "none";
}

export function pageFromPath(pathname) {
    let path = String(pathname || "").split("/").pop() || "";

    if (!path) {
        path = "index.html";
    } else if (!path.includes(".")) {
        /* Cloudflare Pages의 확장자 없는 주소 (/desk → desk.html) */
        path += ".html";
    }

    return PAGE_MAP[path];
}
