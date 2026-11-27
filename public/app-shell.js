/*
 * app-shell.js
 * ------------------------------------------------------------
 * 모든 업무 페이지의 공통 틀(사이드바 + 상단 헤더)을 만듭니다.
 *
 * - 현재 병원 / 현재 페이지(부서) / 병원 전환 / 로그인 계정 / 홈 / 로그아웃
 * - 메뉴는 permissions.js 의 페이지 권한으로 표시 여부를 정합니다.
 * - 병원 전환 버튼은 서버 권한 문서(userAccess)에서 두 병원 이상 허용된
 *   계정에만 표시됩니다. (화면 표시와 별개로 실제 데이터는 firestore.rules 가 검사)
 * - role-check.js 가 이 모듈을 가장 먼저 불러옵니다.
 */

import { session, switchHospital, logout } from "./session.js";
import { HOSPITALS, HOSPITAL_IDS, pageAccess } from "./permissions.js";
import { escapeHtml } from "./utils.js";

/* =========================
   아이콘 (선 아이콘, 24x24)
========================= */
const ICON_PATHS = {
    home: '<path d="M3 10.5 12 3l9 7.5"/><path d="M5 9.5V21h14V9.5"/><path d="M10 21v-6h4v6"/>',
    calendar: '<rect x="3" y="4.5" width="18" height="16.5" rx="2"/><path d="M3 9.5h18M8 2.5v4M16 2.5v4"/><path d="m9 15 2 2 4-4"/>',
    chart: '<path d="M4 20V4"/><path d="M4 20h16"/><path d="M8 16v-5M12 16V8M16 16v-3"/>',
    clipboard: '<rect x="5" y="4" width="14" height="17" rx="2"/><path d="M9 4V3h6v1"/><path d="M9 10h6M9 14h6M9 18h3"/>',
    scan: '<path d="M4 8V5a1 1 0 0 1 1-1h3M16 4h3a1 1 0 0 1 1 1v3M20 16v3a1 1 0 0 1-1 1h-3M8 20H5a1 1 0 0 1-1-1v-3"/><circle cx="12" cy="12" r="3.5"/>',
    syringe: '<path d="m18 2 4 4M17 7l3-3M19 9 9 19l-4 1 1-4L16 6z"/><path d="m11 11 2 2M8 14l2 2"/>',
    receipt: '<path d="M5 3h14v18l-3-2-2 2-2-2-2 2-2-2-3 2z"/><path d="M9 8h6M9 12h6M9 16h4"/>',
    activity: '<path d="M3 12h4l3-8 4 16 3-8h4"/>',
    cart: '<circle cx="9" cy="20" r="1.4"/><circle cx="18" cy="20" r="1.4"/><path d="M2.5 3h2.6l2.3 12.2h11.4L21 7H6.2"/>',
    logout: '<path d="M15 4h3a2 2 0 0 1 2 2v12a2 2 0 0 1-2 2h-3"/><path d="M10 16l-4-4 4-4M6 12h10"/>',
    menu: '<path d="M4 7h16M4 12h16M4 17h16"/>',
    info: '<circle cx="12" cy="12" r="9"/><path d="M12 11v5M12 8h.01"/>',
    check: '<path d="m5 12 5 5 9-10"/>',
    alert: '<circle cx="12" cy="12" r="9"/><path d="M12 7.5v5.5M12 16.5h.01"/>',
    "chevron-left": '<path d="m15 6-6 6 6 6"/>',
    "chevron-right": '<path d="m9 6 6 6-6 6"/>'
};

export function icon(name, className = "") {
    const paths = ICON_PATHS[name] || "";
    return `<svg class="ui-icon ${className}" viewBox="0 0 24 24" aria-hidden="true" focusable="false">${paths}</svg>`;
}

/* =========================
   메뉴 정의
========================= */
const NAV_GROUPS = [
    {
        label: null,
        items: [
            { page: "main", href: "index.html", label: "홈", icon: "home" }
        ]
    },
    {
        label: "업무",
        items: [
            { page: "schedule", href: "schedule.html", label: "스케줄", icon: "calendar" },
            { page: "lunch", href: "lunch.html", label: "점심시간", sub: true },
            { page: "schedule", href: "schedule-maker.html", label: "스케줄 생성", sub: true },
            { page: "closing", href: "closing.html", label: "마감일지", icon: "clipboard" },
            { page: "closingReport", href: "closing-report.html", label: "마감 리포트", sub: true },
            { page: "stats", href: "stats.html", label: "통계", icon: "chart" }
        ]
    },
    {
        label: "부서",
        items: [
            { page: "radiology", href: "radiology.html", label: "방사선과", icon: "scan" },
            { page: "nurse", href: "nurse.html", label: "간호과", icon: "syringe" },
            { page: "desk", href: "desk.html", label: "원무과", icon: "receipt" },
            { page: "therapy", href: "therapy.html", label: "물리치료과", icon: "activity" }
        ]
    },
    {
        label: "지원",
        items: [
            { page: "purchase", href: "purchase.html", label: "물품 구매 신청", icon: "cart" }
        ]
    }
];

/* 상단 헤더에 표시할 페이지 이름 (파일 기준) */
const PAGE_TITLES = {
    "index.html": "홈",
    "schedule.html": "스케줄",
    "schedule-maker.html": "스케줄 생성",
    "lunch.html": "점심시간",
    "closing.html": "마감일지",
    "closing-report.html": "마감 리포트",
    "stats.html": "통계",
    "radiology.html": "방사선과",
    "nurse.html": "간호과",
    "desk.html": "원무과",
    "therapy.html": "물리치료과",
    "purchase.html": "물품 구매 신청"
};

const DEPT_LABELS = {
    admin: "관리",
    desk: "원무과",
    radiology: "방사선과",
    nurse: "간호과",
    therapy: "물리치료과",
    doctor: "진료과"
};

function currentFile() {
    let file = location.pathname.split("/").pop() || "index.html";
    if (!file.includes(".")) file += ".html";
    return file;
}

function roleLabel(access) {
    if (access.superAdmin) return "통합 관리자";
    if (access.role === "hospitalAdmin") return "병원 관리자";
    return `${DEPT_LABELS[access.dept] || "직원"} 직원`;
}

/* =========================
   마크업
========================= */
function renderSidebar(activeFile) {
    const hospital = session.hospital;

    const groups = NAV_GROUPS.map(group => {
        const items = group.items
            .filter(item => pageAccess(session.access, item.page) !== "none")
            .map(item => {
                const active = item.href === activeFile;
                const cls = `app-nav-item${item.sub ? " sub" : ""}${active ? " active" : ""}`;
                return `
                    <a class="${cls}" href="${item.href}"${active ? ' aria-current="page"' : ""}>
                        ${item.sub ? '<span class="app-nav-tree" aria-hidden="true"></span>' : icon(item.icon)}
                        <span>${item.label}</span>
                    </a>`;
            })
            .join("");

        if (!items) return "";

        return `
            <div class="app-nav-group">
                ${group.label ? `<div class="app-nav-label">${group.label}</div>` : ""}
                ${items}
            </div>`;
    }).join("");

    return `
        <a class="app-brand logo" href="index.html" title="홈으로">
            <img src="${escapeHtml(hospital.logo)}" alt="${escapeHtml(hospital.name)}">
            <span class="app-brand-text">
                <span class="app-brand-name">${escapeHtml(hospital.name)}</span>
                <span class="app-brand-sub">업무관리 시스템</span>
            </span>
        </a>
        <nav class="app-nav" aria-label="주 메뉴">${groups}</nav>
        <div class="app-sidebar-foot">
            <div class="app-clock">
                <span id="appClockDate"></span>
                <span class="app-clock-time" id="appClockTime"></span>
            </div>
        </div>`;
}

function shortName(name) {
    /* "가양삼성정형외과" → "가양" */
    return String(name).replace(/삼성정형외과$/, "");
}

function renderHospitalControl() {
    const current = session.hospitalId;

    if (session.canSwitchHospital) {
        const buttons = HOSPITAL_IDS
            .filter(id => session.access.hospitals.includes(id))
            .map(id => {
                const h = HOSPITALS[id];
                const pressed = id === current;
                return `
                    <button type="button" data-hospital="${id}" aria-pressed="${pressed}" title="${escapeHtml(h.name)}로 전환">
                        <span class="hospital-dot ${id}"></span>
                        <span>${escapeHtml(shortName(h.name))}<span class="hospital-name-long">삼성</span></span>
                    </button>`;
            })
            .join("");

        return `<div class="hospital-switch" role="group" aria-label="병원 전환">${buttons}</div>`;
    }

    /*
     * 병원이 하나뿐인 계정. 관리자인데 서버 권한 문서를 쓰지 못해 이메일 규칙으로
     * 동작 중이면, 병원 전환 버튼이 없는 이유를 알려줍니다 (클릭하면 상세 안내).
     */
    const reason = accessReason();
    const hint = reason
        ? `<button type="button" class="hospital-hint" id="hospitalHintBtn" title="${escapeHtml(reason.short)}" aria-label="병원 전환 버튼이 없는 이유">${icon("info")}</button>`
        : "";

    return `
        <span class="hospital-badge" title="현재 병원: ${escapeHtml(session.hospital.name)}">
            <span class="hospital-dot ${current}"></span>
            <span>${escapeHtml(shortName(session.hospital.name))}<span class="hospital-name-long">삼성정형외과</span></span>
            ${hint}
        </span>`;
}

const NL = String.fromCharCode(10);

/** 관리자 계정이 이메일 규칙으로 동작 중인 이유 (없으면 null) */
function accessReason() {
    if (!session.access.isAdmin) return null;

    const docPath = `userAccess/${session.uid}`;
    const lines = (...parts) => parts.join(NL);

    if (session.accessDocStatus === "invalid") {
        return {
            short: "권한 문서 형식이 올바르지 않습니다.",
            detail: lines(
                `권한 문서(${docPath})의 형식에 문제가 있습니다.`,
                "",
                ...session.accessDocProblems.map(p => `- ${p}`),
                "",
                "Firebase 콘솔에서 필드 유형을 확인한 뒤 다시 로그인하세요. (README 3장 참고)"
            )
        };
    }

    if (session.access.source !== "email") return null;

    switch (session.accessDocStatus) {
        case "missing":
            return {
                short: "권한 문서(userAccess)가 없어 소속 병원만 표시됩니다.",
                detail: lines(
                    `Firestore 에 이 계정의 권한 문서(${docPath})가 없습니다.`,
                    "권한 문서가 없으면 이메일 주소로 소속 병원 1곳만 허용되어 병원 전환 버튼이 표시되지 않습니다.",
                    "",
                    `해결: Firebase 콘솔 → Firestore → userAccess 컬렉션에 문서 ID ${session.uid} 로 권한 문서를 만드세요.`,
                    "(필드: profile, hospitals, homeHospital, superAdmin, active — README 3장 참고)"
                )
            };
        case "denied":
            return {
                short: "현재 보안 규칙이 권한 문서 읽기를 막고 있습니다.",
                detail: lines(
                    `권한 문서(${docPath})를 읽으려 했지만 현재 운영 중인 Firestore 보안 규칙이 거부했습니다.`,
                    "문서를 만들어도 이 상태에서는 병원 전환 버튼이 표시되지 않습니다.",
                    "",
                    "해결: 저장소의 firestore.rules(새 보안 규칙)를 배포하면 본인 권한 문서를 읽을 수 있습니다. (README 5장 순서 참고)"
                )
            };
        case "error":
            return {
                short: "권한 문서를 읽지 못했습니다(네트워크).",
                detail: `권한 문서(${docPath})를 읽는 중 오류가 발생했습니다. 인터넷 연결을 확인한 뒤 새로고침하세요.`
            };
        default:
            return null;
    }
}

function renderHeader(pageTitle) {
    const email = session.email || "";
    const initial = email.slice(0, 1) || "?";

    return `
        <button type="button" class="app-icon-btn app-menu-btn" id="appMenuBtn" aria-label="메뉴 열기">${icon("menu")}</button>
        <div class="app-crumbs">
            <span class="app-crumb-hospital">${escapeHtml(session.hospital.name)}</span>
            <span class="app-crumb-sep">/</span>
            <span class="app-crumb-page">${escapeHtml(pageTitle)}</span>
        </div>
        <div class="app-header-right">
            ${renderHospitalControl()}
            <div class="app-user" title="${escapeHtml(email)}">
                <span class="app-avatar">${escapeHtml(initial)}</span>
                <span class="app-user-text">
                    <span class="app-user-email">${escapeHtml(email)}</span>
                    <span class="app-user-role">${escapeHtml(roleLabel(session.access))}</span>
                </span>
            </div>
            <a class="app-icon-btn" href="index.html" title="메인 화면" aria-label="메인 화면">${icon("home")}</a>
            <button type="button" class="app-icon-btn danger" id="logoutBtn" title="로그아웃" aria-label="로그아웃">${icon("logout")}</button>
        </div>`;
}

/* =========================
   동작
========================= */
function startClock() {
    const dateEl = document.getElementById("appClockDate");
    const timeEl = document.getElementById("appClockTime");
    const days = ["일", "월", "화", "수", "목", "금", "토"];
    const pad = n => String(n).padStart(2, "0");

    function tick() {
        const now = new Date();
        if (dateEl) {
            dateEl.textContent = `${now.getFullYear()}.${pad(now.getMonth() + 1)}.${pad(now.getDate())} (${days[now.getDay()]})`;
        }
        if (timeEl) {
            timeEl.textContent = `${pad(now.getHours())}:${pad(now.getMinutes())}:${pad(now.getSeconds())}`;
        }
    }

    tick();
    setInterval(tick, 1000);
}

function bindEvents(header) {
    header.querySelectorAll(".hospital-switch [data-hospital]").forEach(btn => {
        btn.addEventListener("click", () => {
            const id = btn.dataset.hospital;
            if (id === session.hospitalId) return;
            switchHospital(id);
        });
    });

    header.querySelector("#logoutBtn")?.addEventListener("click", async () => {
        if (!confirm("로그아웃 하시겠습니까?")) return;
        try {
            await logout();
        } catch (error) {
            console.error(error);
            alert("로그아웃에 실패했습니다. 다시 시도해 주세요.");
        }
    });

    header.querySelector("#hospitalHintBtn")?.addEventListener("click", () => {
        const reason = accessReason();
        if (reason) alert(`병원 전환 버튼이 표시되지 않는 이유

${reason.detail}`);
    });

    header.querySelector("#appMenuBtn")?.addEventListener("click", () => {
        document.body.classList.toggle("nav-open");
    });
}

/* =========================
   알림 (토스트)
========================= */
export function showToast(message, type = "success", duration = 2200) {
    let region = document.querySelector(".ui-toast-region");
    if (!region) {
        region = document.createElement("div");
        region.className = "ui-toast-region";
        region.setAttribute("role", "status");
        region.setAttribute("aria-live", "polite");
        document.body.appendChild(region);
    }

    const toast = document.createElement("div");
    toast.className = `ui-toast ${type}`;
    toast.innerHTML = `${icon(type === "error" ? "alert" : "check")}<span>${escapeHtml(message)}</span>`;
    region.appendChild(toast);

    setTimeout(() => toast.remove(), duration);
}

/* =========================
   시작
========================= */
function mountShell() {
    if (document.querySelector(".app-sidebar")) return;

    const file = currentFile();
    const pageTitle = PAGE_TITLES[file] || document.title;

    document.body.classList.add("app");

    /* 예전 사이드바 마크업 제거 (내부 버튼이 다른 코드와 겹치지 않도록) */
    document.querySelectorAll("body > .sidebar").forEach(el => el.remove());

    const sidebar = document.createElement("aside");
    sidebar.className = "app-sidebar";
    sidebar.setAttribute("aria-label", "사이드바");
    sidebar.innerHTML = renderSidebar(file);

    const header = document.createElement("header");
    header.className = "app-header";
    header.innerHTML = renderHeader(pageTitle);

    const scrim = document.createElement("div");
    scrim.className = "app-scrim";
    scrim.addEventListener("click", () => document.body.classList.remove("nav-open"));

    document.body.prepend(sidebar, header, scrim);

    bindEvents(header);
    startClock();

    document.title = `${pageTitle} · ${session.hospital.name}`;
    document.body.classList.add("app-ready");
}

/* 예전 코드 호환: index.html 의 selectHospital('banghak') */
window.selectHospital = id => switchHospital(id);
window.showToast = showToast;

mountShell();
