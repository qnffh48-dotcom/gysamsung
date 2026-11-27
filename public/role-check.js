/*
 * role-check.js
 * ------------------------------------------------------------
 * 페이지 접근 / 보기 전용 / 물리치료 탭 표시를 제어합니다. (화면 제어)
 * 권한 기준표는 permissions.js, 실제 DB 보호는 firestore.rules 가 담당합니다.
 */

import { session } from "./session.js";
import "./app-shell.js";
import { applyHospitalUI } from "./hospital.js";
import { pageAccess, pageFromPath } from "./permissions.js";

applyHospitalUI({ title: false });

/*
 * 처리되지 않은 저장/조회 오류 알림 (페이지당 1회)
 * 각 페이지 코드에 try/catch 가 빠진 곳이 있어도 권한/네트워크 오류를 사용자가 알 수 있도록 합니다.
 */
let errorNotified = false;
window.addEventListener("unhandledrejection", event => {
    const code = event.reason?.code || "";
    if (errorNotified) return;

    if (code === "permission-denied") {
        errorNotified = true;
        alert("권한이 없어 저장 또는 조회하지 못했습니다. (소속 병원/부서 권한을 확인하세요)");
    } else if (code === "unavailable" || code === "deadline-exceeded") {
        errorNotified = true;
        alert("서버에 연결할 수 없습니다. 인터넷 연결을 확인한 뒤 새로고침하세요.");
    }
});

const access = session.access;
const page = pageFromPath(location.pathname);
const level = pageAccess(access, page);

/* 접근 권한이 없는 페이지는 session.js 에서 이미 차단됨 (여기까지 오지 않음) */
if (level !== "none") {
    /* 물리치료 탭 제어 */
    /* (관리자는 기존과 같이 모든 탭을 그대로 표시) */
    if (page === "therapy" && !access.isAdmin) {
        controlPtTabs({
            allowedPtTabs: access.rule.allowedPtTabs || [],
            isTherapyAdmin: access.rule.therapyAdmin === true
        });
    }

    /*
     * 보기 전용 페이지 처리
     * PT 계정은 therapy가 editPages에 있으므로
     * 물리치료 마감일지와 자기 탭 모두 수정 가능
     */
    if (level === "view") {
        makeReadOnly(page);
    }
}

/* =========================
   읽기 전용 처리
========================= */

function makeReadOnly(page) {
    function lock() {
        document
            .querySelectorAll("input, textarea")
            .forEach(el => {
                el.disabled = true;
                el.style.cursor = "not-allowed";
            });

        document
            .querySelectorAll("button")
            .forEach(btn => {
                if (btn.closest(".sidebar, .app-sidebar, .app-header")) return;

                const text = btn.textContent.trim();

                /* 날짜 이동 / 탭 이동은 허용 */
                if (
                    text === "◀" ||
                    text === "▶" ||
                    btn.classList.contains("therapy-tab") ||
                    btn.classList.contains("therapy-top-tab") ||
                    btn.classList.contains("closing-tab") ||
                    btn.classList.contains("desk-top-tab")
                ) {
                    return;
                }

                /* 저장성 버튼 숨김 */
                if (
                    text.includes("추가") ||
                    text.includes("삭제") ||
                    text.includes("저장") ||
                    text.includes("업로드") ||
                    text.includes("등록") ||
                    text.includes("불러오기") ||
                    text.includes("마감 리포트")
                ) {
                    btn.disabled = true;
                    btn.style.display = "none";
                }
            });

        document
            .querySelectorAll('input[type="file"]')
            .forEach(input => {
                input.disabled = true;
            });
    }

    lock();

    new MutationObserver(lock).observe(document.body, {
        childList: true,
        subtree: true
    });
}

/* =========================
   물리치료 PT 탭 제어
========================= */

function controlPtTabs({
    allowedPtTabs = [],
    isTherapyAdmin = false
}) {
    const mainTabId = "therapy-main-page";
    const nonpayTabId = "therapy-nonpay-page";

    const allPtTabs = [
        "therapy-temp1",
        "therapy-temp2",
        "therapy-temp3",
        "therapy-temp4",
        "therapy-temp5",
        "therapy-temp6",
        "therapy-temp7",
        "therapy-temp8"
    ];

    let applying = false;

    function applyTabPermissions() {
        if (applying) return;
        applying = true;

        try {
            /*
             * PT1 관리자:
             * 마감일지 + PT1~PT8 전체 표시
             *
             * PT2~PT8:
             * 마감일지 + 자기 PT 탭만 표시
             */
            const visibleTabs = isTherapyAdmin
                ? [mainTabId, nonpayTabId, ...allPtTabs]
                : [mainTabId, ...allowedPtTabs];

            document
                .querySelectorAll(".therapy-top-tab")
                .forEach(tab => {
                    const target = tab.dataset.tab;

                    if (visibleTabs.includes(target)) {
                        tab.style.display = "";
                    } else {
                        tab.style.display = "none";
                        tab.classList.remove("active");
                    }
                });

            document
                .querySelectorAll(".therapy-top-page")
                .forEach(page => {
                    if (visibleTabs.includes(page.id)) {
                        page.style.display = "";
                    } else {
                        page.style.display = "none";
                        page.classList.remove("active");
                    }
                });

            /*
             * 현재 활성 탭이 숨겨졌다면 마감일지로 이동
             */
            const activeTab = document.querySelector(
                ".therapy-top-tab.active"
            );

            const activeTarget = activeTab?.dataset.tab;

            if (
                !activeTarget ||
                !visibleTabs.includes(activeTarget)
            ) {
                document
                    .querySelectorAll(".therapy-top-tab")
                    .forEach(tab => {
                        tab.classList.toggle(
                            "active",
                            tab.dataset.tab === mainTabId
                        );
                    });

                document
                    .querySelectorAll(".therapy-top-page")
                    .forEach(page => {
                        page.classList.toggle(
                            "active",
                            page.id === mainTabId
                        );
                    });
            }
        } finally {
            applying = false;
        }
    }

    applyTabPermissions();

    new MutationObserver(applyTabPermissions).observe(
        document.body,
        {
            childList: true,
            subtree: true
        }
    );
}
