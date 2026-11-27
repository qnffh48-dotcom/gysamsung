/*
 * utils.js — 공통 유틸 (날짜 / 금액 / HTML 이스케이프 / 오류 처리)
 * Firebase 를 import 하지 않는 순수 모듈입니다.
 */

/* =========================
   HTML 이스케이프 (XSS 방지)
   innerHTML 템플릿에 사용자 입력값을 넣을 때 반드시 사용합니다.
========================= */

const HTML_ESCAPES = {
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;",
    "`": "&#96;"
};

export function escapeHtml(value) {
    if (value === null || value === undefined) return "";
    return String(value).replace(/[&<>"'`]/g, ch => HTML_ESCAPES[ch]);
}

/** href 에 넣을 URL 은 http/https 만 허용 (javascript: 등 차단) */
export function safeUrl(value) {
    const url = String(value || "").trim();
    return /^https?:\/\//i.test(url) ? url : "";
}

/* =========================
   날짜
   - toISOString() 은 UTC 기준이라 한국 시간 오전 9시 이전에 "어제" 날짜가 됩니다.
     로컬 날짜가 필요하면 localDateInput() 을 사용합니다.
========================= */

const pad2 = n => String(n).padStart(2, "0");

/** YYYY-MM-DD (로컬 날짜, <input type="date"> 값 형식) */
export function localDateInput(date = new Date()) {
    return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

/** YYYY-M-D (마감일지 문서 ID 형식, 0 채움 없음) */
export function closingDateKey(date = new Date()) {
    return `${date.getFullYear()}-${date.getMonth() + 1}-${date.getDate()}`;
}

/** "2026-07-05" 또는 "2026-7-5" → "2026-7-5" */
export function toClosingKey(value) {
    const [y, m, d] = String(value || "").split("-").map(Number);
    if (!y || !m || !d) return String(value || "");
    return `${y}-${m}-${d}`;
}

/* =========================
   숫자 / 금액
========================= */

export function toNumber(value) {
    const n = Number(String(value ?? "").replace(/,/g, ""));
    return Number.isFinite(n) ? n : 0;
}

export function money(value) {
    return toNumber(value).toLocaleString("ko-KR");
}

/* =========================
   오류 처리
========================= */

/**
 * 저장/조회 실패를 사용자에게 알리고 콘솔에 기록합니다.
 * 권한 오류는 이해하기 쉬운 문구로 바꿔 보여줍니다.
 */
export function reportError(context, error, { silent = false } = {}) {
    console.error(`[${context}]`, error);

    if (silent) return;

    const code = error?.code || "";
    let message = `${context} 중 오류가 발생했습니다.`;

    if (code === "permission-denied") {
        message = `${context}: 권한이 없습니다. (소속 병원/부서 권한을 확인하세요)`;
    } else if (code === "unavailable" || code === "deadline-exceeded") {
        message = `${context}: 서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요.`;
    }

    try { alert(message); } catch (_) { /* 무시 */ }
}

/** 지정 시간 동안 같은 호출을 묶어서 한 번만 실행 */
export function debounce(fn, wait = 400) {
    let timer = null;
    return (...args) => {
        clearTimeout(timer);
        timer = setTimeout(() => fn(...args), wait);
    };
}
