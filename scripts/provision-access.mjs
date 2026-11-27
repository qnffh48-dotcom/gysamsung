#!/usr/bin/env node
/*
 * 사용자 권한 문서(userAccess/{uid}) 발급 스크립트
 * ------------------------------------------------------------
 * 보안 규칙은 userAccess/{uid} 문서로만 병원/역할을 판단합니다.
 * 이 문서는 클라이언트가 쓸 수 없고, 이 스크립트(관리자 SDK)로만 만듭니다.
 *
 * 기본 동작은 Dry Run(미리보기)이며 아무것도 쓰지 않습니다.
 *
 * 사용법
 *   node scripts/provision-access.mjs                      # 미리보기
 *   node scripts/provision-access.mjs --apply              # 없는 문서만 생성
 *   node scripts/provision-access.mjs --apply --update     # 기존 문서도 이메일 규칙으로 갱신 (superAdmin 값은 유지)
 *   node scripts/provision-access.mjs --apply --super boss@gy.med        # 통합 관리자 지정 (명시한 계정만)
 *   node scripts/provision-access.mjs --apply --revoke-super boss@gy.med # 통합 관리자 해제
 *   node scripts/provision-access.mjs --apply --grant banghak --email admin@gy.med  # 병원 추가 권한
 *   node scripts/provision-access.mjs --apply --disable old@gy.med       # 계정 비활성
 *
 * 규칙: 이메일 도메인(gy.med=가양, bh.med=방학) + @ 앞부분(desk, rad, nurse, doc, pt1~pt8, admin, os1)
 *       → public/permissions.js 의 PROFILES 와 동일
 * 통합 관리자는 --super 로 명시한 계정만 지정됩니다. (기존 관리자를 자동 지정하지 않음)
 */
import { initAdmin, parseArgs } from "./lib/admin.mjs";
import {
    hospitalFromEmail,
    profileKeyFromEmail,
    isValidHospitalId,
    HOSPITAL_IDS
} from "../public/permissions.js";

const args = parseArgs();
const APPLY = args.apply === true;
const { db, auth, projectId, usingEmulator } = initAdmin({ projectId: args.project });

const lower = v => String(v || "").trim().toLowerCase();

async function listAllUsers() {
    const users = [];
    let pageToken;
    do {
        const res = await auth.listUsers(1000, pageToken);
        users.push(...res.users);
        pageToken = res.pageToken;
    } while (pageToken);
    return users;
}

function planFor(user, existing) {
    const email = lower(user.email);
    const home = hospitalFromEmail(email);
    const profile = profileKeyFromEmail(email);

    if (!home || !profile) {
        return { status: "unknown", reason: !home ? "알 수 없는 이메일 도메인" : "등록되지 않은 계정 이름" };
    }

    const base = {
        email,
        profile,
        hospitals: [home],
        homeHospital: home,
        superAdmin: false,
        active: !user.disabled
    };

    if (!existing) return { status: "create", data: base };

    if (args.update === true) {
        return {
            status: "update",
            data: {
                ...base,
                /* 수동으로 부여된 값은 유지 */
                superAdmin: existing.superAdmin === true,
                hospitals: Array.from(new Set([...(existing.hospitals || []), home])).filter(isValidHospitalId),
                active: existing.active !== false && !user.disabled
            }
        };
    }

    return { status: "keep" };
}

async function main() {
    console.log(`프로젝트: ${projectId}${usingEmulator ? " (에뮬레이터)" : ""}`);
    console.log(APPLY ? "모드: 적용 (--apply)\n" : "모드: 미리보기 (Dry Run) - 아무것도 쓰지 않습니다.\n");

    const users = await listAllUsers();
    const byEmail = new Map(users.map(u => [lower(u.email), u]));

    const accessSnap = await db.collection("userAccess").get();
    const existing = new Map(accessSnap.docs.map(d => [d.id, d.data()]));

    const rows = [];
    const writes = [];

    for (const user of users) {
        const plan = planFor(user, existing.get(user.uid));
        rows.push({
            email: lower(user.email) || "(이메일 없음)",
            uid: user.uid,
            status: plan.status,
            profile: plan.data?.profile ?? existing.get(user.uid)?.profile ?? "-",
            hospitals: (plan.data?.hospitals ?? existing.get(user.uid)?.hospitals ?? []).join(",") || "-",
            note: plan.reason || ""
        });
        if (plan.status === "create" || plan.status === "update") {
            writes.push([user.uid, plan.data]);
        }
    }

    /* 명시적 수동 변경 */
    const manual = [];
    const needUser = email => {
        const u = byEmail.get(lower(email));
        if (!u) {
            console.error(`계정을 찾을 수 없습니다: ${email}`);
            process.exit(1);
        }
        return u;
    };

    const currentOf = uid => writes.find(([id]) => id === uid)?.[1] || existing.get(uid);

    if (args.super) {
        const u = needUser(args.super);
        const cur = currentOf(u.uid);
        if (!cur) { console.error("먼저 권한 문서가 있어야 합니다 (--apply 로 생성 후 다시 실행)"); process.exit(1); }
        manual.push([u.uid, { ...cur, superAdmin: true, hospitals: [...HOSPITAL_IDS] }, `통합 관리자 지정: ${lower(u.email)}`]);
    }

    if (args["revoke-super"]) {
        const u = needUser(args["revoke-super"]);
        const cur = currentOf(u.uid);
        if (cur) {
            manual.push([u.uid, { ...cur, superAdmin: false, hospitals: [cur.homeHospital].filter(isValidHospitalId) }, `통합 관리자 해제: ${lower(u.email)}`]);
        }
    }

    if (args.grant) {
        if (!isValidHospitalId(args.grant) || !args.email) {
            console.error("--grant <gayang|banghak> --email <계정> 형식으로 입력하세요.");
            process.exit(1);
        }
        const u = needUser(args.email);
        const cur = currentOf(u.uid);
        if (!cur) { console.error("먼저 권한 문서가 있어야 합니다."); process.exit(1); }
        manual.push([u.uid, { ...cur, hospitals: Array.from(new Set([...(cur.hospitals || []), args.grant])) }, `병원 권한 추가: ${lower(u.email)} → ${args.grant}`]);
    }

    if (args.disable) {
        const u = needUser(args.disable);
        const cur = currentOf(u.uid);
        if (cur) manual.push([u.uid, { ...cur, active: false }, `계정 비활성: ${lower(u.email)}`]);
    }

    console.table(rows);

    const counts = rows.reduce((acc, r) => ((acc[r.status] = (acc[r.status] || 0) + 1), acc), {});
    console.log("요약:", counts);
    console.log("  create = 새로 발급 / update = 갱신 / keep = 기존 유지 / unknown = 권한 없음(접속 불가)\n");

    manual.forEach(([, , msg]) => console.log("수동 변경:", msg));

    const supers = [...existing.entries()].filter(([, v]) => v.superAdmin === true).map(([uid, v]) => v.email || uid);
    console.log(`현재 통합 관리자: ${supers.length ? supers.join(", ") : "없음"}`);

    if (!APPLY) {
        console.log("\n미리보기만 했습니다. 적용하려면 --apply 를 붙여 다시 실행하세요.");
        return;
    }

    const all = [...writes.map(([uid, data]) => [uid, data]), ...manual.map(([uid, data]) => [uid, data])];
    for (let i = 0; i < all.length; i += 400) {
        const batch = db.batch();
        all.slice(i, i + 400).forEach(([uid, data]) => {
            batch.set(db.collection("userAccess").doc(uid), { ...data, updatedAt: new Date() });
        });
        await batch.commit();
    }

    console.log(`\n적용 완료: ${all.length}건`);
}

main().catch(error => {
    console.error(error);
    process.exit(1);
});
