import {
    auth,
    signInWithEmailAndPassword
}
from "./firebase.js";

import {
    setPersistence,
    browserSessionPersistence
}
from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

const form = document.getElementById("loginForm");
const emailInput = document.getElementById("loginEmail");
const passwordInput = document.getElementById("loginPassword");
const message = document.getElementById("loginMessage");
const rememberId = document.getElementById("rememberId");
const submitBtn = form.querySelector(".login-btn");
const submitText = form.querySelector(".login-btn-text");
const passwordToggle = document.getElementById("passwordToggle");

/* 저장된 아이디 불러오기 */
let savedId = null;
try {
    savedId = localStorage.getItem("savedLoginId");
} catch (_) { /* 무시 */ }

if (savedId) {
    emailInput.value = savedId;
    rememberId.checked = true;
    passwordInput.focus();
} else {
    emailInput.focus();
}

/* =========================
   화면 상태
========================= */
function showMessage(text, type) {
    message.textContent = text;
    message.className = `login-message ${type || ""}`.trim();
    form.classList.toggle("has-error", type === "error");
}

function clearMessage() {
    showMessage("", "");
}

function setLoading(loading) {
    submitBtn.disabled = loading;
    submitBtn.classList.toggle("is-loading", loading);
    submitText.textContent = loading ? "로그인 중…" : "로그인";
}

function errorText(code) {
    switch (code) {
        case "auth/invalid-credential":
        case "auth/wrong-password":
        case "auth/user-not-found":
        case "auth/invalid-email":
            return "아이디 또는 비밀번호가 올바르지 않습니다.";
        case "auth/user-disabled":
            return "사용이 중지된 계정입니다. 관리자에게 문의하세요.";
        case "auth/too-many-requests":
            return "로그인 시도가 너무 많습니다. 잠시 후 다시 시도하세요.";
        case "auth/network-request-failed":
            return "서버에 연결할 수 없습니다. 인터넷 연결을 확인하세요.";
        default:
            return "로그인에 실패했습니다. 잠시 후 다시 시도하세요.";
    }
}

/* 비밀번호 표시 / 숨기기 */
passwordToggle.addEventListener("click", () => {
    const show = passwordInput.type === "password";
    passwordInput.type = show ? "text" : "password";
    passwordToggle.setAttribute("aria-pressed", String(show));
    passwordToggle.setAttribute("aria-label", show ? "비밀번호 숨기기" : "비밀번호 표시");
    passwordInput.focus();
});

/* 다시 입력하면 오류 표시 해제 */
[emailInput, passwordInput].forEach(input => {
    input.addEventListener("input", () => {
        if (form.classList.contains("has-error")) clearMessage();
    });
});

/* =========================
   로그인
========================= */
form.addEventListener("submit", async (e) => {
    e.preventDefault();

    const email = emailInput.value.trim();
    const password = passwordInput.value.trim();

    clearMessage();

    if (!email || !password) {
        showMessage("아이디와 비밀번호를 입력하세요.", "error");
        (email ? passwordInput : emailInput).focus();
        return;
    }

    setLoading(true);

    try {
        await setPersistence(
            auth,
            browserSessionPersistence
        );

        await signInWithEmailAndPassword(
            auth,
            email,
            password
        );

        /*
         * 병원은 로그인 후 session.js 가 서버 권한 정보(userAccess)로 확정합니다.
         * 이전 계정이 남긴 병원/화면 상태는 여기서 정리합니다.
         */
        try {
            localStorage.removeItem("hospitalId");

            if (rememberId.checked) {
                localStorage.setItem("savedLoginId", email);
            } else {
                localStorage.removeItem("savedLoginId");
            }
        } catch (_) { /* 무시 */ }

        showMessage("로그인되었습니다. 이동 중…", "success");

        setTimeout(() => {
            location.href = "index.html";
        }, 500);

    } catch (error) {
        console.error(error);
        setLoading(false);
        showMessage(errorText(error?.code), "error");
        passwordInput.select();
    }
});
