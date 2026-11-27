/*
 * 브라우저 통합 테스트 (에뮬레이터 + 가짜 데이터, 운영 데이터 사용 안 함)
 *   npm run build
 *   firebase emulators:exec --only firestore,auth --project demo-gysamsung "node tests/e2e.mjs"
 *
 * 필요: playwright-core (설치된 Microsoft Edge 사용)  →  npm i -D playwright-core
 */
import { createServer } from "node:http";
import { readFileSync, existsSync, statSync } from "node:fs";
import { join, dirname, extname } from "node:path";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { chromium } from "playwright-core";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST, "에뮬레이터에서만 실행");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const DIST = join(ROOT, "dist");
const PORT = 5510;
const BASE = `http://127.0.0.1:${PORT}`;
const PASSWORD = "test-password-123";

const app = initializeApp({ projectId: "demo-gysamsung" }, "e2e");
const db = getFirestore(app);
const auth = getAuth(app);

/* ---------- 결과 기록 ---------- */
const results = [];
async function step(name, fn) {
    try {
        await fn();
        results.push({ name, ok: true });
        console.log(`✔ ${name}`);
    } catch (error) {
        results.push({ name, ok: false, error: error.message });
        console.log(`✖ ${name}\n    ${error.message.split("\n").join("\n    ")}`);
    }
}

/* ---------- 정적 서버 (Cloudflare Pages 처럼 /desk → desk.html) ---------- */
const TYPES = { ".html": "text/html; charset=utf-8", ".js": "text/javascript; charset=utf-8", ".css": "text/css; charset=utf-8", ".png": "image/png", ".jpg": "image/jpeg", ".svg": "image/svg+xml" };
const missing = new Set();
const server = createServer((req, res) => {
    let p = decodeURIComponent(new URL(req.url, BASE).pathname).replace(/^\/+/, "");
    if (!p) p = "index.html";
    let file = join(DIST, p);
    if (!existsSync(file) && existsSync(file + ".html")) file += ".html";
    if (!existsSync(file) || !statSync(file).isFile()) {
        missing.add(p);
        res.writeHead(404); res.end("not found"); return;
    }
    res.writeHead(200, { "Content-Type": TYPES[extname(file)] || "application/octet-stream" });
    res.end(readFileSync(file));
});
await new Promise(r => server.listen(PORT, "127.0.0.1", r));

/* ---------- 가짜 데이터 ---------- */
const ACCOUNTS = {
    "admin@gy.med": { profile: "admin", hospitals: ["gayang"] },
    "desk@gy.med": { profile: "desk", hospitals: ["gayang"] },
    "nurse@gy.med": { profile: "nurse", hospitals: ["gayang"] },
    "pt2@gy.med": { profile: "pt2", hospitals: ["gayang"] },
    "doc@gy.med": { profile: "doc", hospitals: ["gayang"] },
    "admin@bh.med": { profile: "admin", hospitals: ["banghak"] },
    "desk@bh.med": { profile: "desk", hospitals: ["banghak"] },
    "boss@gy.med": { profile: "admin", hospitals: ["gayang", "banghak"], superAdmin: true }
};
const uid = {};

const now = new Date();
const closingKey = `${now.getFullYear()}-${now.getMonth() + 1}-${now.getDate()}`;
const lunchMonthKey = `${now.getFullYear()}-${now.getMonth() + 1}`;

async function seed() {
    for (const c of await db.listCollections()) await db.recursiveDelete(c);
    try {
        const list = await auth.listUsers(1000);
        for (const u of list.users) await auth.deleteUser(u.uid);
    } catch (_) { /* 무시 */ }

    for (const [email, a] of Object.entries(ACCOUNTS)) {
        const u = await auth.createUser({ email, password: PASSWORD });
        uid[email] = u.uid;
        await db.collection("userAccess").doc(u.uid).set({
            email, profile: a.profile, hospitals: a.hospitals, homeHospital: a.hospitals[0],
            superAdmin: a.superAdmin === true, active: true
        });
    }
    await auth.createUser({ email: "stranger@gy.med", password: PASSWORD });

    /* 권한 문서가 없는 관리자 (이메일 규칙으로만 동작) */
    uid["os1@gy.med"] = (await auth.createUser({ email: "os1@gy.med", password: PASSWORD })).uid;
    /* 콘솔 입력 실수: hospitals 를 문자열로, superAdmin 을 문자열 "true" 로 입력 */
    uid["os1@bh.med"] = (await auth.createUser({ email: "os1@bh.med", password: PASSWORD })).uid;
    await db.collection("userAccess").doc(uid["os1@bh.med"]).set({
        email: "os1@bh.med", profile: "admin", hospitals: "gayang,banghak", homeHospital: "banghak", superAdmin: "true", active: true
    });

    await db.collection("gayang_schedules").doc(closingKey).set({ doctor: "가양의사" });
    await db.collection("banghak_schedules").doc(closingKey).set({ doctor: "방학의사" });
    await db.collection("gayang_lunchSchedules").doc(lunchMonthKey).set({ "lunch-0-0-1": "12" });
    await db.collection("banghak_lunchSchedules").doc(lunchMonthKey).set({ "lunch-0-0-1": "14" });

    await db.collection("gayang_mainData").doc("notices").set({ items: ["가양공지-테스트"] });
    await db.collection("banghak_mainData").doc("notices").set({ items: ["방학공지-테스트"] });
    await db.collection("gayang_closings").doc(closingKey).set({ deskData: { room1: { 급여: 1111 } }, nurseData: { room1: { fluidNew: 3 } } });
    await db.collection("banghak_closings").doc(closingKey).set({ deskData: { room1: { 급여: 2222 } } });
    await db.collection("closings").doc(closingKey).set({ legacy: true });
}

/* ---------- 브라우저 ---------- */
const browser = await chromium.launch({ channel: "msedge", headless: true });

async function newSession() {
    const context = await browser.newContext({ viewport: { width: 1600, height: 1000 } });
    const page = await context.newPage();
    const log = { errors: [], dialogs: [] };
    page.on("pageerror", e => log.errors.push(`pageerror: ${e.message}`));
    page.on("console", m => {
        if (m.type() === "error") log.errors.push(`console: ${m.text()}`);
    });
    page.on("dialog", async d => {
        log.dialogs.push(d.message());
        if (d.message().includes("권한이 없어") || d.message().includes("서버에 연결할 수 없습니다")) {
            log.errors.push(`dialog(${page.url()}): ${d.message()}`);
        }
        await d.accept().catch(() => {});
    });
    /* 에뮬레이터 모드 켜기 */
    await page.goto(`${BASE}/login.html?emulator=1`);
    return { context, page, log };
}

async function login(page, email) {
    await page.goto(`${BASE}/login.html`);
    await page.fill("#loginEmail", email);
    await page.fill("#loginPassword", PASSWORD);
    await page.click(".login-btn");
    await page.waitForURL(/index\.html$/, { timeout: 15000 });
    await page.waitForLoadState("load");
    await page.waitForTimeout(700);
}

/** 상단 헤더의 병원 전환 버튼 (표시 여부 / 버튼 목록 / 현재 선택) */
async function hospitalSwitch(page) {
    await page.waitForSelector(".app-header", { timeout: 10000 });
    return page.evaluate(() => {
        const el = document.querySelector(".app-header .hospital-switch");
        const visible = !!el && getComputedStyle(el).display !== "none" && el.offsetWidth > 0;
        const buttons = el ? [...el.querySelectorAll("[data-hospital]")].map(b => b.dataset.hospital) : [];
        const pressed = el?.querySelector('[aria-pressed="true"]')?.dataset.hospital || null;
        const crumb = document.querySelector(".app-crumb-hospital")?.textContent.trim() || "";
        return { visible, buttons, pressed, crumb };
    });
}

/* 화면 캡처 (SCREENSHOT_DIR 지정 시) */
const SHOT_DIR = process.env.SCREENSHOT_DIR || "";
async function shot(page, name) {
    if (!SHOT_DIR) return;
    await page.screenshot({ path: join(SHOT_DIR, `${name}.png`), fullPage: true });
}

async function noticeTexts(page) {
    await page.waitForSelector("#noticeList .notice-text", { timeout: 10000 });
    return page.$$eval("#noticeList .notice-text", els => els.map(e => e.value));
}

/** 페이지 열고 런타임 오류 수집 */
async function visit(page, log, path) {
    const before = log.errors.length;
    await page.goto(`${BASE}/${path}`);
    await page.waitForLoadState("load");
    /* 권한 없는 페이지는 알림 후 index 로 이동하므로, 이동이 끝날 때까지 기다림 */
    for (let i = 0; i < 6; i++) {
        await page.waitForTimeout(400);
        await page.waitForLoadState("load");
    }
    return log.errors.slice(before);
}

/** 페이지 안에서 Firestore 직접 호출 (개발자 도구 공격 시뮬레이션) */
function firebaseModuleUrl() {
    const src = readFileSync(join(DIST, "session.js"), "utf8");
    const m = src.match(/from\s+"\.\/(firebase\.js\?v=[0-9a-f]+)"/);
    return `${BASE}/${m[1]}`;
}

function sessionModulePath() {
    const src = readFileSync(join(DIST, "role-check.js"), "utf8");
    return src.match(/from\s+"\.\/(session\.js\?v=[0-9a-f]+)"/)[1];
}

async function directRead(page, collection, id) {
    return page.evaluate(async ([url, c, i]) => {
        const m = await import(url);
        try {
            await m.getDoc(m.doc(m.db, c, i));
            return "allowed";
        } catch (e) {
            return e.code || String(e);
        }
    }, [firebaseModuleUrl(), collection, id]);
}

async function directWrite(page, collection, id, data) {
    return page.evaluate(async ([url, c, i, d]) => {
        const m = await import(url);
        try {
            await m.setDoc(m.doc(m.db, c, i), d, { merge: true });
            return "allowed";
        } catch (e) {
            return e.code || String(e);
        }
    }, [firebaseModuleUrl(), collection, id, data]);
}

const PAGES = ["index.html", "schedule.html", "schedule-maker.html", "lunch.html", "desk.html", "nurse.html", "radiology.html", "therapy.html", "closing.html", "closing-report.html", "stats.html", "purchase.html"];

/* 외부 CDN 이 막힌 환경 등 테스트와 무관한 오류는 제외 */
const ignorable = e => /favicon|ERR_NAME_NOT_RESOLVED|net::ERR_|Failed to load resource: the server responded with a status of 404/.test(e);

try {
    await seed();

    await step("미로그인 상태에서 메인 접근 → 로그인 페이지로 이동", async () => {
        const { context, page } = await newSession();
        await shot(page, "login-desktop");
        await page.setViewportSize({ width: 390, height: 844 });
        await shot(page, "login-mobile");
        const overflow = await page.evaluate(() => document.documentElement.scrollWidth - window.innerWidth);
        assert.ok(overflow <= 1, `로그인 화면 가로 넘침 ${overflow}px`);
        await page.setViewportSize({ width: 1600, height: 1000 });
        await page.goto(`${BASE}/index.html`);
        await page.waitForURL(/login\.html/, { timeout: 10000 });
        await context.close();
    });

    await step("로그인 실패 시 안내 메시지 표시, 로딩 해제", async () => {
        const { context, page } = await newSession();
        await page.fill("#loginEmail", "desk@gy.med");
        await page.fill("#loginPassword", "wrong-password");
        await page.click(".login-btn");
        await page.waitForSelector(".login-message.error", { timeout: 10000 });
        const msg = await page.textContent("#loginMessage");
        assert.equal(msg.trim(), "아이디 또는 비밀번호가 올바르지 않습니다.");
        assert.equal(await page.$eval(".login-btn", b => b.disabled), false, "실패 후 버튼 다시 사용 가능");
        assert.match(page.url(), /login\.html/);
        /* 비밀번호 표시 버튼 */
        await page.click("#passwordToggle");
        assert.equal(await page.getAttribute("#loginPassword", "type"), "text");
        await page.click("#passwordToggle");
        assert.equal(await page.getAttribute("#loginPassword", "type"), "password");
        await context.close();
    });

    await step("등록되지 않은 계정은 차단", async () => {
        const { context, page, log } = await newSession();
        await page.fill("#loginEmail", "stranger@gy.med");
        await page.fill("#loginPassword", PASSWORD);
        await page.click(".login-btn");
        await page.waitForURL(/login\.html/, { timeout: 15000 });
        await page.waitForTimeout(1500);
        assert.ok(log.dialogs.some(d => d.includes("등록되지 않은 계정")), `알림: ${log.dialogs.join(" | ")}`);
        await context.close();
    });

    /* ----- 가양 원무과 ----- */
    {
        const { context, page, log } = await newSession();

        await step("가양 원무과 로그인 → 가양 공지만 표시", async () => {
            await login(page, "desk@gy.med");
            const texts = await noticeTexts(page);
            assert.deepEqual(texts, ["가양공지-테스트"]);
            assert.equal(await page.getAttribute(".logo img", "src"), "logo.png");
            const sw = await hospitalSwitch(page);
            assert.equal(sw.visible, false, "일반 직원에게 병원 전환 메뉴가 보이면 안 됨");
            assert.equal(sw.crumb, "가양삼성정형외과", "헤더에 현재 병원 표시");
        });

        await step("localStorage hospitalId 위조해도 방학 데이터로 전환되지 않음", async () => {
            await page.evaluate(id => {
                localStorage.setItem("hospitalId", "banghak");
                localStorage.setItem(`hospitalId:${id}`, "banghak");
            }, uid["desk@gy.med"]);
            await page.reload();
            await page.waitForLoadState("load");
    await page.waitForTimeout(700);
            assert.deepEqual(await noticeTexts(page), ["가양공지-테스트"]);
        });

        await step("개발자 도구로 방학 데이터 직접 조회/수정 → 서버에서 거부", async () => {
            assert.equal(await directRead(page, "banghak_mainData", "notices"), "permission-denied");
            assert.equal(await directRead(page, "banghak_closings", closingKey), "permission-denied");
            assert.equal(await directWrite(page, "banghak_closings", closingKey, { deskData: { x: 1 } }), "permission-denied");
            assert.equal(await directRead(page, "closings", closingKey), "permission-denied", "예전 무접두 컬렉션 접근 차단");
            assert.equal(await directWrite(page, "userAccess", uid["desk@gy.med"], { superAdmin: true }), "permission-denied", "권한 상승 차단");
            assert.equal(await directWrite(page, "gayang_mainData", "notices", { items: ["해킹"] }), "permission-denied", "공지는 관리자 전용");
            assert.equal(await directWrite(page, "gayang_closings", closingKey, { nurseData: { room1: { fluidNew: 99 } } }), "permission-denied", "원무과가 간호 데이터 수정 불가");
            assert.equal(await directRead(page, "gayang_closings", closingKey), "allowed");
        });

        await step("원무과: 모든 허용 페이지가 런타임 오류 없이 열림", async () => {
            const problems = [];
            const blocked = ["stats.html", "closing-report.html", "lunch.html"];
            for (const p of PAGES) {
                if (blocked.includes(p)) {
                    /* 권한 없는 페이지 → 별도 탭에서 열어 알림 후 index.html 로 이동하는지 확인 */
                    const tab = await context.newPage();
                    const tabDialogs = [];
                    tab.on("dialog", d => { tabDialogs.push(d.message()); d.accept().catch(() => {}); });
                    await tab.goto(`${BASE}/${p}`, { waitUntil: "commit" });
                    try {
                        await tab.waitForURL(/index\.html$/, { timeout: 15000 });
                        if (!tabDialogs.some(m => m.includes("접근 권한이 없습니다"))) problems.push(`${p}: 권한 없음 알림 없음`);
                    } catch (_) {
                        problems.push(`${p}: 차단 페이지인데 이동하지 않음 (${tab.url()})`);
                    }
                    await tab.close();
                    continue;
                }
                const errs = (await visit(page, log, p)).filter(e => !ignorable(e));
                if (errs.length) problems.push(`${p}: ${errs.join(" / ")}`);
                if (!page.url().endsWith(p)) problems.push(`${p}: 허용 페이지인데 다른 곳으로 이동 (${page.url()})`);
            }
            assert.equal(problems.length, 0, problems.join("\n"));
        });

        await step("원무과: 간호과 페이지는 보기 전용 (입력 비활성)", async () => {
            await page.goto(`${BASE}/nurse.html`);
            await page.waitForSelector("#nurseClosingTable input");
            await page.waitForTimeout(500);
            const enabled = await page.$$eval("#nurseClosingTable input", els => els.filter(e => !e.disabled).length);
            assert.equal(enabled, 0);
            const v = await page.$eval('#nurseClosingTable input[data-field="fluidNew"][data-room="room1"]', e => e.value);
            assert.equal(v, "3", "가양 마감 데이터(fluidNew=3) 표시");
        });

        await step("원무과: 물품 구매 신청 저장 → 가양 컬렉션에만 저장", async () => {
            await page.goto(`${BASE}/purchase.html`);
            await page.waitForLoadState("load");
    await page.waitForTimeout(700);
            await page.fill("#itemName", "테스트물품<script>");
            await page.fill("#itemPrice", "1234");
            await page.click("#addItemBtn");
            const cellHtml = await page.$eval("#supplyList tr td:nth-child(2)", e => e.innerHTML);
            assert.ok(cellHtml.includes("&lt;script&gt;"), "입력값이 HTML 로 실행되지 않고 이스케이프되어야 함");
            await page.click("#saveBtn");
            await page.waitForTimeout(1000);
            const g = await db.collection("gayang_purchaseRequests").get();
            const b = await db.collection("banghak_purchaseRequests").get();
            const legacy = await db.collection("purchaseRequests").get();
            assert.equal(g.size, 1);
            assert.equal(b.size, 0);
            assert.equal(legacy.size, 0);
        });

        await step("로그아웃 → 로그인 화면, 이후 방학 계정으로 로그인하면 방학 데이터만", async () => {
            await page.goto(`${BASE}/index.html`);
            await page.waitForLoadState("load");
    await page.waitForTimeout(700);
            await page.click("#logoutBtn");
            await page.waitForURL(/login\.html/, { timeout: 10000 });
            await login(page, "desk@bh.med");
            assert.deepEqual(await noticeTexts(page), ["방학공지-테스트"]);
            assert.equal(await page.getAttribute(".logo img", "src"), "logo-banghak.png.png");
            assert.equal(await directRead(page, "gayang_closings", closingKey), "permission-denied");
        });

        await context.close();
    }

    /* ----- 가양 간호과: 브라우저 기존 데이터 이전 ----- */
    {
        const { context, page, log } = await newSession();
        await step("간호과: 이 컴퓨터에만 있던 수액 기록을 확인 후 서버로 이전 (원본 유지)", async () => {
            await page.evaluate(() => {
                localStorage.setItem("fluidLog_2026-07-01", JSON.stringify({ "민숙희": [{ chartNo: "1", patientName: "가짜환자", room: "room1", type: "F" }] }));
                localStorage.setItem("workSchedule_2026-07-01", JSON.stringify({ "민숙희": { start: "09:00", ot: 0 } }));
            });
            await login(page, "nurse@gy.med");
            const errs = (await visit(page, log, "nurse.html")).filter(e => !ignorable(e));
            await page.waitForTimeout(1500);
            assert.equal(errs.length, 0, errs.join(" / "));
            assert.ok(log.dialogs.some(d => d.includes("이 컴퓨터에만 저장된 간호과 기록")), `알림: ${log.dialogs.join(" | ")}`);
            const fluid = await db.collection("gayang_nurseFluidLogs").doc("2026-07-01").get();
            assert.ok(fluid.exists, "수액 기록이 가양 서버에 저장");
            assert.equal(fluid.data().workers["민숙희"][0].patientName, "가짜환자");
            assert.ok((await db.collection("gayang_nurseWorkSchedules").doc("2026-07-01").get()).exists);
            assert.equal((await db.collection("banghak_nurseFluidLogs").get()).size, 0);
            const stillLocal = await page.evaluate(() => localStorage.getItem("fluidLog_2026-07-01"));
            assert.ok(stillLocal, "브라우저 원본은 삭제되지 않음");
        });

        await step("간호과: 마감 입력 저장 → 가양 closings.nurseData 에 반영", async () => {
            await page.goto(`${BASE}/nurse.html`);
            await page.waitForSelector('#nurseClosingTable input[data-field="ultrasound"][data-room="room2"]');
            await page.fill('#nurseClosingTable input[data-field="ultrasound"][data-room="room2"]', "5");
            await page.waitForTimeout(1500);
            const d = (await db.collection("gayang_closings").doc(closingKey).get()).data();
            assert.equal(d.nurseData.room2.ultrasound, 5);
            assert.equal(d.deskData.room1.급여, 1111, "원무과 데이터 유지");
        });
        await context.close();
    }

    /* ----- 관리자 / 통합 관리자 ----- */
    {
        const { context, page, log } = await newSession();
        await step("가양 관리자: 전체 페이지 오류 없이 열림 (통계/리포트 포함)", async () => {
            await login(page, "admin@gy.med");
            const problems = [];
            for (const p of PAGES) {
                const errs = (await visit(page, log, p)).filter(e => !ignorable(e));
                if (errs.length) problems.push(`${p}: ${errs.join(" / ")}`);
                if (!page.url().endsWith(p)) problems.push(`${p}: 다른 페이지로 이동됨 (${page.url()})`);
                await shot(page, `desktop-${p.replace(".html", "")}`);
            }
            assert.equal((await hospitalSwitch(page)).visible, false, "병원 관리자(단일 병원)는 전환 메뉴 없음");
            assert.equal(problems.length, 0, problems.join("\n"));
            assert.equal(await directRead(page, "banghak_mainData", "notices"), "permission-denied", "병원 관리자는 다른 병원 접근 불가");
        });
        await context.close();
    }

    {
        const { context, page, log } = await newSession();
        await step("통합 관리자: 병원 전환 메뉴 표시, 방학 전환 시 방학 데이터만", async () => {
            await login(page, "boss@gy.med");
            assert.deepEqual(await noticeTexts(page), ["가양공지-테스트"]);
            let sw = await hospitalSwitch(page);
            assert.equal(sw.visible, true, "통합 관리자에게는 병원 전환 메뉴 표시");
            assert.deepEqual(sw.buttons, ["gayang", "banghak"]);
            assert.equal(sw.pressed, "gayang");
            await shot(page, "superadmin-gayang-home");

            /* 화면의 전환 버튼을 직접 클릭 */
            await page.click('.hospital-switch [data-hospital="banghak"]');
            await page.waitForLoadState("load");
            await page.waitForTimeout(1200);
            assert.deepEqual(await noticeTexts(page), ["방학공지-테스트"]);
            assert.equal(await page.getAttribute(".logo img", "src"), "logo-banghak.png.png");
            sw = await hospitalSwitch(page);
            assert.equal(sw.pressed, "banghak");
            assert.equal(sw.crumb, "방학삼성정형외과");
            await shot(page, "superadmin-banghak-home");

            /* 다른 페이지 이동 / 새로고침 후에도 방학 유지, 마감일지 집계도 방학 기준 */
            const errs = (await visit(page, log, "closing.html")).filter(e => !ignorable(e));
            assert.equal(errs.length, 0, errs.join(" / "));
            assert.equal((await hospitalSwitch(page)).pressed, "banghak", "페이지 이동 후에도 선택 병원 유지");
            await page.waitForSelector("#deskClosingContent td", { timeout: 10000 });
            let text = await page.$eval("#deskClosingContent", e => e.innerText);
            assert.ok(text.includes("2,222") && !text.includes("1,111"), "방학 마감 데이터만 집계");
            await page.reload();
            await page.waitForLoadState("load");
            await page.waitForTimeout(1200);
            assert.equal((await hospitalSwitch(page)).pressed, "banghak", "새로고침 후에도 선택 병원 유지");
            await shot(page, "superadmin-banghak-closing");

            /* 방학 스케줄 / 점심시간 */
            await visit(page, log, "schedule.html");
            await page.waitForFunction(k => document.querySelector(`textarea.doctor[data-date="${k}"]`)?.value === "방학의사", closingKey, { timeout: 10000 });
            await visit(page, log, "lunch.html");
            await page.waitForSelector('.lunch-cell[data-key="lunch-0-0-1"] .lunch-badge', { timeout: 10000 });
            assert.equal((await page.textContent('.lunch-cell[data-key="lunch-0-0-1"]')).trim(), "14", "방학 점심시간");

            /* 다시 가양으로 (다른 페이지에서 전환해도 메인 화면으로 이동) */
            await page.click('.hospital-switch [data-hospital="gayang"]');
            await page.waitForURL(/index\.html$/, { timeout: 10000 });
            await page.waitForLoadState("load");
            await page.waitForTimeout(1000);
            assert.deepEqual(await noticeTexts(page), ["가양공지-테스트"], "가양 메인으로 전환");
            assert.equal((await hospitalSwitch(page)).pressed, "gayang");
            await visit(page, log, "closing.html");
            await page.waitForSelector("#deskClosingContent td", { timeout: 10000 });
            text = await page.$eval("#deskClosingContent", e => e.innerText);
            assert.ok(text.includes("1,111") && !text.includes("2,222"), "가양으로 돌아오면 가양 데이터만 집계");
            await visit(page, log, "schedule.html");
            await page.waitForFunction(k => document.querySelector(`textarea.doctor[data-date="${k}"]`)?.value === "가양의사", closingKey, { timeout: 10000 });
            await visit(page, log, "lunch.html");
            await page.waitForSelector('.lunch-cell[data-key="lunch-0-0-1"] .lunch-badge', { timeout: 10000 });
            assert.equal((await page.textContent('.lunch-cell[data-key="lunch-0-0-1"]')).trim(), "12", "가양 점심시간");
        });
        await context.close();
    }

    {
        const { context, page } = await newSession();
        await step("권한 문서 없는 관리자: 전환 버튼 없음 + 원인(문서 없음) 표시", async () => {
            await login(page, "os1@gy.med");
            const sw = await hospitalSwitch(page);
            assert.equal(sw.visible, false);
            const hint = await page.getAttribute("#hospitalHintBtn", "title");
            assert.ok(hint && hint.includes("권한 문서(userAccess)가 없어"), `hint: ${hint}`);
            const status = await page.evaluate(async url => (await import(url)).session.accessDocStatus,
                firebaseModuleUrl().replace(/firebase\.js\?v=[0-9a-f]+/, sessionModulePath()));
            assert.equal(status, "missing");
            await shot(page, "diagnostic-missing-doc");
        });
        await context.close();
    }

    {
        const { context, page } = await newSession();
        await step("권한 문서 형식 오류(배열/불리언을 문자열로 입력): 원인 표시, 권한은 넓어지지 않음", async () => {
            await login(page, "os1@bh.med");
            const sw = await hospitalSwitch(page);
            assert.equal(sw.visible, false, "형식 오류 문서로는 병원 전환 불가");
            assert.equal(sw.crumb, "방학삼성정형외과", "이메일 규칙(소속 병원)으로만 표시");
            const hint = await page.getAttribute("#hospitalHintBtn", "title");
            assert.ok(hint && hint.includes("형식"), `hint: ${hint}`);
            assert.equal(await directRead(page, "gayang_mainData", "notices"), "permission-denied", "서버는 다른 병원 거부");
        });
        await context.close();
    }

    {
        const { context, page, log } = await newSession();
        await step("스케줄/점심시간: 입력·저장이 소속 병원 컬렉션에만 반영, 레이아웃 중앙 정렬", async () => {
            await login(page, "admin@gy.med");
            const problems = [];

            await visit(page, log, "schedule.html");
            const sel = `textarea.nurse[data-date="${closingKey}"]`;
            await page.waitForSelector(sel);
            await page.fill(sel, "E2E간호휴무");
            await page.waitForTimeout(1500);
            const sd = (await db.collection("gayang_schedules").doc(closingKey).get()).data();
            if (sd?.nurse !== "E2E간호휴무") problems.push("스케줄 저장 안 됨");
            if ((await db.collection("banghak_schedules").doc(closingKey).get()).data()?.nurse) problems.push("방학 스케줄에 저장됨");
            await shot(page, "desktop-schedule-v2");

            for (const width of [1600, 1280, 1024]) {
                await page.setViewportSize({ width, height: 900 });
                for (const p of ["lunch.html", "schedule.html"]) {
                    await visit(page, log, p);
                    const m = await page.evaluate(() => {
                        const main = document.querySelector(".app-main").getBoundingClientRect();
                        const head = document.querySelector(".page-head").getBoundingClientRect();
                        const card = document.querySelector(".lunch-table-wrap, .schedule-wrap").getBoundingClientRect();
                        const mainStyle = getComputedStyle(document.querySelector(".app-main"));
                        const contentLeft = main.left + parseFloat(mainStyle.paddingLeft);
                        const contentRight = main.right - parseFloat(mainStyle.paddingRight);
                        return {
                            pageOverflow: document.documentElement.scrollWidth - window.innerWidth,
                            leftGap: card.left - contentLeft,
                            rightGap: contentRight - card.right,
                            headLeft: head.left - contentLeft
                        };
                    });
                    if (m.pageOverflow > 1) problems.push(`${p}@${width}: 페이지 가로 넘침 ${m.pageOverflow}px`);
                    if (Math.abs(m.leftGap) > 1 || Math.abs(m.rightGap) > 1) problems.push(`${p}@${width}: 본문 정렬 어긋남 (좌 ${m.leftGap}, 우 ${m.rightGap})`);
                    if (Math.abs(m.headLeft) > 1) problems.push(`${p}@${width}: 제목 기준선 어긋남 ${m.headLeft}`);
                    if (width === 1280) await shot(page, `desktop-${p.replace(".html", "")}-1280`);
                }
            }
            await page.setViewportSize({ width: 1600, height: 1000 });

            await visit(page, log, "lunch.html");
            const cell = '.lunch-cell[data-key="lunch-0-1-2"]';
            await page.waitForSelector(cell);
            await page.click(cell);
            await page.waitForTimeout(1500);
            const ld = (await db.collection("gayang_lunchSchedules").doc(lunchMonthKey).get()).data();
            if (ld?.["lunch-0-1-2"] !== "12") problems.push(`점심 저장 안 됨 (${ld?.["lunch-0-1-2"]})`);
            if ((await db.collection("banghak_lunchSchedules").doc(lunchMonthKey).get()).data()?.["lunch-0-1-2"]) problems.push("방학 점심에 저장됨");
            await shot(page, "desktop-lunch-v2");

            const errs = log.errors.filter(e => !ignorable(e));
            if (errs.length) problems.push(...errs);
            assert.equal(problems.length, 0, problems.join("\n"));
        });
        await context.close();
    }

    {
        const { context, page, log } = await newSession();
        await step("모바일 화면(390px): 사이드바 접힘, 메뉴 버튼으로 열림, 가로 넘침 없음", async () => {
            await page.setViewportSize({ width: 390, height: 844 });
            await login(page, "admin@gy.med");
            const problems = [];
            for (const p of ["index.html", "desk.html", "nurse.html", "radiology.html", "therapy.html", "schedule.html", "lunch.html"]) {
                const errs = (await visit(page, log, p)).filter(e => !ignorable(e));
                if (errs.length) problems.push(`${p}: ${errs.join(" / ")}`);
                const m = await page.evaluate(() => ({
                    overflow: document.documentElement.scrollWidth - window.innerWidth,
                    sidebarLeft: document.querySelector(".app-sidebar").getBoundingClientRect().right,
                    menu: getComputedStyle(document.querySelector("#appMenuBtn")).display
                }));
                if (m.overflow > 1) problems.push(`${p}: 페이지 가로 넘침 ${m.overflow}px`);
                if (m.sidebarLeft > 1) problems.push(`${p}: 사이드바가 접혀 있지 않음`);
                if (m.menu === "none") problems.push(`${p}: 메뉴 버튼 없음`);
                await shot(page, `mobile-${p.replace(".html", "")}`);
            }
            await page.click("#appMenuBtn");
            await page.waitForTimeout(300);
            const opened = await page.evaluate(() => document.querySelector(".app-sidebar").getBoundingClientRect().left);
            if (opened < -1) problems.push("메뉴 버튼으로 사이드바가 열리지 않음");
            await shot(page, "mobile-menu-open");
            assert.equal(problems.length, 0, problems.join("\n"));
        });
        await context.close();
    }

    {
        const { context, page, log } = await newSession();
        await step("물리치료 PT2: 자기 탭만 표시, 물리치료 페이지 오류 없음", async () => {
            await login(page, "pt2@gy.med");
            const errs = (await visit(page, log, "therapy.html")).filter(e => !ignorable(e));
            assert.equal(errs.length, 0, errs.join(" / "));
            const visible = await page.$$eval(".therapy-top-tab", els => els.filter(e => e.style.display !== "none").map(e => e.dataset.tab));
            assert.deepEqual(visible, ["therapy-main-page", "therapy-temp2"]);
        });
        await context.close();
    }

    {
        const { context, page, log } = await newSession();
        await step("의사 계정: 마감일지 차단, 스케줄 접근 가능", async () => {
            await login(page, "doc@gy.med");
            await visit(page, log, "closing.html");
            assert.match(page.url(), /index\.html$/);
            await visit(page, log, "schedule.html");
            assert.match(page.url(), /schedule\.html$/);
        });
        await context.close();
    }
} finally {
    await browser.close();
    server.close();
}

/* favicon 외에 없는 파일을 요청했다면 실패 */
const realMissing = [...missing].filter(p => p !== "favicon.ico");
if (realMissing.length) results.push({ name: "존재하지 않는 파일 요청 없음", ok: false, error: realMissing.join(", ") });
console.log(`404 요청: ${missing.size ? [...missing].join(", ") : "없음"}`);

const failed = results.filter(r => !r.ok);
console.log(`\n결과: ${results.length - failed.length}/${results.length} 통과`);
process.exit(failed.length ? 1 : 0);
