/*
 * 마이그레이션 스크립트 테스트 (에뮬레이터 + 가짜 데이터만 사용)
 *   npm run test:migration
 */
import { test, before } from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";
import { initializeApp } from "firebase-admin/app";
import { getFirestore, Timestamp } from "firebase-admin/firestore";

assert.ok(process.env.FIRESTORE_EMULATOR_HOST, "에뮬레이터에서만 실행해야 합니다 (npm run test:migration)");

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const SCRIPT = join(ROOT, "scripts", "migrate-legacy.mjs");
const PROJECT_ID = "demo-gysamsung";

const app = initializeApp({ projectId: PROJECT_ID }, "migration-test");
const db = getFirestore(app);

function run(...args) {
    return execFileSync(process.execPath, [...process.execArgv, SCRIPT, ...args], {
        env: { ...process.env, GCLOUD_PROJECT: PROJECT_ID },
        encoding: "utf8"
    });
}

function runExpectFail(...args) {
    try {
        run(...args);
        return null;
    } catch (error) {
        return error;
    }
}

async function count(name) {
    return (await db.collection(name).get()).size;
}

before(async () => {
    const cols = await db.listCollections();
    for (const c of cols) await db.recursiveDelete(c);

    const ts = Timestamp.fromDate(new Date("2026-07-01T09:00:00Z"));
    await db.collection("closings").doc("2026-7-1").set({ deskData: { room1: { 급여: 1000, 비급여: 500 } }, nurseData: { room1: { fluidNew: 2 } }, savedAt: ts });
    await db.collection("closings").doc("2026-7-2").set({ deskData: { room1: { 급여: 2000 } } });
    await db.collection("closings").doc("2026-7-3").set({ radiologyData: { carm_os1: "3" } });
    /* 대상에 이미 같은 ID·다른 내용 → 복사 안 함 */
    await db.collection("gayang_closings").doc("2026-7-3").set({ radiologyData: { carm_os1: "9" } });
    /* 방학 데이터는 그대로 유지되어야 함 */
    await db.collection("banghak_closings").doc("2026-7-1").set({ deskData: { room1: { 급여: 7 } } });

    await db.collection("scheduleMakers").doc("2026-7_desk").set({ hospitalId: "gayang", year: 2026 });
    await db.collection("scheduleMakers").doc("2026-7_nurse").set({ hospitalId: "banghak", year: 2026 });

    await db.collection("bundang_closings").doc("2026-7-1").set({ a: 1 });
});

test("조사(Dry Run)는 아무것도 쓰지 않는다", async () => {
    const before = await count("gayang_closings");
    const out = run();
    assert.match(out, /\[closings\] 문서 3개/);
    assert.match(out, /bundang_closings\(1\)/);
    assert.doesNotMatch(out, /1000|500/, "필드 값이 출력되면 안 됨");
    assert.equal(await count("gayang_closings"), before);
});

test("--owner 없이 복사할 수 없고, 잘못된 병원 ID 는 거부", async () => {
    assert.ok(runExpectFail("--owner", "bundang", "--collections", "closings"));
    assert.ok(runExpectFail("--owner", "gayang", "--collections", "unknownCollection"));
});

test("미리보기(--apply 없음)는 쓰지 않는다", async () => {
    const out = run("--owner", "gayang", "--collections", "closings");
    assert.match(out, /복사 예정 2개/);
    assert.match(out, /같은 ID·다른 내용/);
    assert.equal(await count("gayang_closings"), 1);
});

test("적용: 없는 문서만 복사, 기존/충돌 문서는 그대로, 원본 유지", async () => {
    /* 충돌 문서가 있으므로 복사는 하되 검증 단계에서 종료코드 3 (사람 확인 필요) */
    const error = runExpectFail("--owner", "gayang", "--collections", "closings,scheduleMakers", "--apply");
    assert.equal(error?.status, 3);
    const out = error.stdout;
    assert.match(out, /2개 복사 완료/);
    assert.match(out, /1개 복사 완료/);

    const copied = (await db.collection("gayang_closings").doc("2026-7-1").get()).data();
    const original = (await db.collection("closings").doc("2026-7-1").get()).data();
    assert.deepEqual(copied, original, "문서 내용(Timestamp 포함)이 그대로여야 함");
    assert.ok(copied.savedAt instanceof Timestamp);

    assert.equal((await db.collection("gayang_closings").doc("2026-7-3").get()).data().radiologyData.carm_os1, "9", "충돌 문서는 덮어쓰지 않음");
    assert.equal(await count("closings"), 3, "원본은 삭제되지 않음");
    assert.equal(await count("banghak_closings"), 1, "방학 데이터는 그대로");
    assert.equal((await db.collection("banghak_closings").doc("2026-7-1").get()).data().deskData.room1.급여, 7);

    assert.ok((await db.collection("gayang_scheduleMakers").doc("2026-7_desk").get()).exists);
    assert.ok(!(await db.collection("gayang_scheduleMakers").doc("2026-7_nurse").get()).exists, "hospitalId=banghak 문서는 가양으로 복사 안 함");
});

test("재실행해도 중복/덮어쓰기 없음", async () => {
    const error = runExpectFail("--owner", "gayang", "--collections", "closings", "--apply");
    assert.equal(error?.status, 3);
    assert.match(error.stdout, /복사 예정 0개, 이미 동일 2개/);
    run("--owner", "gayang", "--collections", "scheduleMakers", "--apply");
    assert.equal(await count("gayang_closings"), 3);
    assert.equal(await count("gayang_scheduleMakers"), 1);
});

test("검증: 충돌 문서가 있으면 불일치로 보고 (종료코드 3)", async () => {
    const error = runExpectFail("--owner", "gayang", "--collections", "closings", "--verify");
    assert.ok(error, "불일치가 있으면 실패해야 함");
    assert.equal(error.status, 3);
    assert.match(error.stdout, /내용 불일치 1개/);
});

test("검증: 충돌이 없으면 통과", async () => {
    const out = run("--owner", "gayang", "--collections", "scheduleMakers", "--verify");
    assert.match(out, /누락 0개, 내용 불일치 0개/);
});

test("--refresh: 명시한 경우에만 내용이 다른 문서를 원본으로 다시 맞춤", async () => {
    const out = run("--owner", "gayang", "--collections", "closings", "--apply", "--refresh");
    assert.match(out, /원본 내용으로 다시 맞춤/);
    assert.equal((await db.collection("gayang_closings").doc("2026-7-3").get()).data().radiologyData.carm_os1, "3");
    assert.match(out, /누락 0개, 내용 불일치 0개/);
});
