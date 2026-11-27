/*
 * 권한 문서 발급 스크립트 테스트 (Auth + Firestore 에뮬레이터, 가짜 계정만 사용)
 *   npm run test:access
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { initializeApp } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";
import { resolveAccess, pageAccess } from "../public/permissions.js";

assert.ok(process.env.FIRESTORE_EMULATOR_HOST && process.env.FIREBASE_AUTH_EMULATOR_HOST, "에뮬레이터에서만 실행");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "provision-access.mjs");
const PROJECT_ID = "demo-gysamsung";

const app = initializeApp({ projectId: PROJECT_ID }, "access-test");
const db = getFirestore(app);
const auth = getAuth(app);

const run = (...args) => execFileSync(process.execPath, [...process.execArgv, SCRIPT, ...args], {
    env: { ...process.env, GCLOUD_PROJECT: PROJECT_ID },
    encoding: "utf8"
});

const uidOf = {};

before(async () => {
    for (const email of ["admin@gy.med", "desk@gy.med", "pt3@gy.med", "admin@bh.med", "nurse@bh.med", "stranger@gy.med", "x@other.com"]) {
        const u = await auth.createUser({ email, password: "test-password-123" });
        uidOf[email] = u.uid;
    }
});

test("미리보기는 쓰지 않음, 미등록 계정은 unknown", async () => {
    const out = run();
    assert.match(out, /미리보기/);
    assert.match(out, /unknown/);
    assert.equal((await db.collection("userAccess").get()).size, 0);
});

test("--apply: 이메일 규칙으로 발급, 통합 관리자는 자동 지정하지 않음", async () => {
    run("--apply");
    const get = async email => (await db.collection("userAccess").doc(uidOf[email]).get()).data();

    assert.deepEqual((await get("admin@gy.med")).hospitals, ["gayang"]);
    assert.equal((await get("admin@gy.med")).superAdmin, false);
    assert.equal((await get("admin@bh.med")).homeHospital, "banghak");
    assert.equal((await get("pt3@gy.med")).profile, "pt3");
    assert.equal((await get("nurse@bh.med")).hospitals[0], "banghak");
    assert.equal(await get("stranger@gy.med"), undefined);
    assert.equal(await get("x@other.com"), undefined);
});

test("--super 로 명시한 계정만 통합 관리자", async () => {
    run("--apply", "--super", "admin@gy.med");
    const a = (await db.collection("userAccess").doc(uidOf["admin@gy.med"]).get()).data();
    assert.equal(a.superAdmin, true);
    assert.deepEqual(a.hospitals.sort(), ["banghak", "gayang"]);
    const b = (await db.collection("userAccess").doc(uidOf["admin@bh.med"]).get()).data();
    assert.equal(b.superAdmin, false);

    run("--apply", "--revoke-super", "admin@gy.med");
    const c = (await db.collection("userAccess").doc(uidOf["admin@gy.med"]).get()).data();
    assert.equal(c.superAdmin, false);
    assert.deepEqual(c.hospitals, ["gayang"]);
});

test("permissions.js: 화면 권한 판정이 기존 role-check 규칙과 동일", () => {
    const desk = resolveAccess("desk@gy.med");
    assert.equal(pageAccess(desk, "desk"), "edit");
    assert.equal(pageAccess(desk, "nurse"), "view");
    assert.equal(pageAccess(desk, "stats"), "none");
    assert.equal(pageAccess(desk, "purchase"), "edit");
    assert.equal(pageAccess(desk, "lunch"), "none");

    const doc = resolveAccess("doc@gy.med");
    assert.equal(pageAccess(doc, "closing"), "none");
    assert.equal(pageAccess(doc, "schedule"), "edit");

    const admin = resolveAccess("admin@bh.med");
    assert.equal(admin.homeHospital, "banghak");
    assert.equal(pageAccess(admin, "stats"), "edit");
    assert.deepEqual([...admin.hospitals], ["banghak"]);

    assert.equal(resolveAccess("someone@gy.med"), null);
    assert.equal(resolveAccess("desk@unknown.com"), null);

    /* 서버 문서가 있으면 그것이 기준 (localStorage 와 무관) */
    const sup = resolveAccess("admin@gy.med", { profile: "admin", hospitals: ["gayang"], superAdmin: true });
    assert.deepEqual([...sup.hospitals].sort(), ["banghak", "gayang"]);
    assert.equal(resolveAccess("desk@gy.med", { profile: "desk", hospitals: ["bundang"] }), null);
    assert.equal(resolveAccess("desk@gy.med", { profile: "desk", hospitals: ["gayang"], active: false }), null);
});
