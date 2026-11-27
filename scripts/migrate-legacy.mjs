#!/usr/bin/env node
/*
 * 병원 구분 없는 예전 컬렉션 → 병원별 컬렉션 복사 (마이그레이션)
 * ------------------------------------------------------------
 * 안전 원칙
 *   - 기본은 Dry Run(조사 보고서만 출력, 쓰기 없음)
 *   - 소속 병원은 절대 추측하지 않음: --owner 로 사람이 명시해야만 복사
 *   - 원본(예전 컬렉션)은 삭제/수정하지 않음
 *   - 대상에 같은 문서 ID 가 이미 있으면 건너뜀 (덮어쓰기 없음 → 재실행해도 중복 없음)
 *   - 문서에 hospitalId 필드가 있고 --owner 와 다르면 복사하지 않음
 *   - 문서 ID / 필드 / 값(Timestamp 포함)을 그대로 복사, 필드를 추가하지 않음
 *   - 출력에는 필드 "이름"과 문서 개수, 문서 ID(날짜 등)만 표시하고 값은 표시하지 않음
 *     (환자 정보 비노출)
 *
 * 사용법
 *   node scripts/migrate-legacy.mjs                                    # 전체 조사 (Dry Run)
 *   node scripts/migrate-legacy.mjs --owner gayang --collections closings,statsRows           # 복사 계획 미리보기
 *   node scripts/migrate-legacy.mjs --owner gayang --collections closings,statsRows --apply   # 실제 복사
 *   node scripts/migrate-legacy.mjs --owner gayang --collections closings --verify            # 복사 결과 검증만
 *   --collections all  : 아래 LEGACY 목록 전체
 *   --refresh          : (주의) 대상에 같은 ID·다른 내용 문서가 있으면 원본 내용으로 덮어씀.
 *                        새 사이트 배포 "전"에, 예전 사이트가 그 사이 수정한 문서를 다시 맞출 때만 사용.
 *                        새 사이트 배포 후에는 사용 금지 (새로 입력된 데이터를 덮어쓰게 됨)
 */
import { mkdirSync, writeFileSync } from "node:fs";
import { join, dirname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { Timestamp, GeoPoint, DocumentReference } from "firebase-admin/firestore";
import { initAdmin, parseArgs } from "./lib/admin.mjs";
import { HOSPITAL_IDS, isValidHospitalId } from "../public/permissions.js";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");

/* 코드가 예전에 병원 구분 없이 사용하던 컬렉션 */
export const LEGACY = [
    "closings", "nurseClosing", "deskCleaning", "xraySchedules", "statsRows", "purchaseRequests",
    "schedules", "scheduleMakers", "mainData", "manualContents", "lunchSchedules", "lunchNames"
];

const args = parseArgs();
const APPLY = args.apply === true;
const VERIFY_ONLY = args.verify === true;
const REFRESH = args.refresh === true;

/* ---------- 값 비교/집계 (값 자체는 출력하지 않음) ---------- */

export function canonical(value) {
    if (value === null || value === undefined) return null;
    if (value instanceof Timestamp) return { $ts: [value.seconds, value.nanoseconds] };
    if (value instanceof GeoPoint) return { $geo: [value.latitude, value.longitude] };
    if (value instanceof DocumentReference) return { $ref: value.path };
    if (Buffer.isBuffer(value) || value instanceof Uint8Array) return { $bytes: Buffer.from(value).toString("base64") };
    if (Array.isArray(value)) return value.map(canonical);
    if (typeof value === "object") {
        const out = {};
        for (const k of Object.keys(value).sort()) out[k] = canonical(value[k]);
        return out;
    }
    return value;
}

export function fingerprint(data) {
    return createHash("sha256").update(JSON.stringify(canonical(data))).digest("hex");
}

/** 숫자 값 합계 / 값 개수 (전후 집계 비교용) */
export function aggregate(value, acc = { numericSum: 0, leafCount: 0 }) {
    if (value === null || value === undefined) return acc;
    if (typeof value === "number") {
        if (Number.isFinite(value)) acc.numericSum += value;
        acc.leafCount++;
    } else if (typeof value === "string" || typeof value === "boolean" || value instanceof Timestamp) {
        acc.leafCount++;
    } else if (Array.isArray(value)) {
        value.forEach(v => aggregate(v, acc));
    } else if (typeof value === "object") {
        Object.values(value).forEach(v => aggregate(v, acc));
    }
    return acc;
}

const round = n => Math.round(n * 1e6) / 1e6;

/* ---------- 조사 ---------- */

async function readCollection(db, name) {
    const snap = await db.collection(name).get();
    return snap.docs;
}

function classify(name) {
    const m = name.match(/^([a-z]+)_(.+)$/);
    if (m && isValidHospitalId(m[1])) return { kind: "hospital", hospital: m[1], base: m[2] };
    if (m && m[1] === "bundang") return { kind: "bundang", hospital: "bundang", base: m[2] };
    if (LEGACY.includes(name)) return { kind: "legacy", base: name };
    if (name === "userAccess") return { kind: "system" };
    return { kind: "other" };
}

async function inventory(db) {
    const cols = await db.listCollections();
    const result = [];

    for (const col of cols) {
        const info = classify(col.id);
        const docs = await readCollection(db, col.id);
        const entry = { name: col.id, ...info, count: docs.length };

        if (info.kind === "legacy") {
            const fields = new Set();
            const hospitalHints = {};
            let withSub = 0;

            for (const d of docs) {
                const data = d.data();
                Object.keys(data).forEach(k => fields.add(k));
                if (data.hospitalId !== undefined) {
                    const h = String(data.hospitalId);
                    hospitalHints[h] = (hospitalHints[h] || 0) + 1;
                }
                const subs = await d.ref.listCollections();
                if (subs.length) withSub++;
            }

            const ids = docs.map(d => d.id).sort();
            entry.fields = [...fields].sort();
            entry.sampleIds = ids.length <= 6 ? ids : [...ids.slice(0, 3), "…", ...ids.slice(-3)];
            entry.hospitalIdField = hospitalHints;
            entry.docsWithSubcollections = withSub;

            entry.targets = {};
            for (const h of HOSPITAL_IDS) {
                const tDocs = await readCollection(db, `${h}_${col.id}`);
                const tMap = new Map(tDocs.map(d => [d.id, fingerprint(d.data())]));
                let same = 0;
                let different = 0;
                for (const d of docs) {
                    if (!tMap.has(d.id)) continue;
                    if (tMap.get(d.id) === fingerprint(d.data())) same++;
                    else different++;
                }
                entry.targets[h] = { count: tDocs.length, overlapSame: same, overlapDifferent: different };
            }
        }

        result.push(entry);
    }

    return result;
}

function printInventory(inv) {
    const group = kind => inv.filter(e => e.kind === kind);

    console.log("\n=== 1. 병원 구분 없는 예전 컬렉션 (마이그레이션 대상 후보) ===");
    const legacy = group("legacy");
    if (!legacy.length) console.log("  없음");
    for (const e of legacy) {
        console.log(`\n  [${e.name}] 문서 ${e.count}개`);
        console.log(`    문서 ID 예시: ${e.sampleIds.join(", ") || "-"}`);
        console.log(`    최상위 필드: ${e.fields.join(", ") || "-"}`);
        if (Object.keys(e.hospitalIdField).length) {
            console.log(`    hospitalId 필드 분포: ${JSON.stringify(e.hospitalIdField)}`);
        } else {
            console.log("    hospitalId 필드: 없음 → 소속 병원을 데이터만으로 판단할 수 없음 (사람이 확인 필요)");
        }
        if (e.docsWithSubcollections) console.log(`    ⚠ 하위 컬렉션이 있는 문서: ${e.docsWithSubcollections}개 (이 스크립트는 하위 컬렉션을 복사하지 않음)`);
        for (const [h, t] of Object.entries(e.targets)) {
            console.log(`    → ${h}_${e.name}: 현재 ${t.count}개 / 같은 ID·같은 내용 ${t.overlapSame}개 / 같은 ID·다른 내용 ${t.overlapDifferent}개`);
        }
    }

    console.log("\n=== 2. 병원별 컬렉션 (현재 상태) ===");
    for (const h of HOSPITAL_IDS) {
        const list = inv.filter(e => e.hospital === h);
        console.log(`  ${h}: ${list.length ? list.map(e => `${e.base}(${e.count})`).join(", ") : "없음"}`);
    }

    const bundang = group("bundang");
    console.log("\n=== 3. 분당(bundang_) 컬렉션 — 삭제하지 않고 보고만 함 ===");
    console.log(`  ${bundang.length ? bundang.map(e => `${e.name}(${e.count})`).join(", ") : "없음"}`);

    const other = group("other");
    console.log("\n=== 4. 기타 컬렉션 (코드에서 사용하지 않음 — 확인 필요) ===");
    console.log(`  ${other.length ? other.map(e => `${e.name}(${e.count})`).join(", ") : "없음"}`);
}

/* ---------- 복사 / 검증 ---------- */

async function plan(db, name, owner) {
    const source = await readCollection(db, name);
    const target = await readCollection(db, `${owner}_${name}`);
    const targetMap = new Map(target.map(d => [d.id, d]));

    const toCopy = [];
    const skippedExistingSame = [];
    const skippedExistingDifferent = [];
    const skippedOtherHospital = [];

    for (const d of source) {
        const data = d.data();
        if (data.hospitalId !== undefined && data.hospitalId !== owner) {
            skippedOtherHospital.push(d.id);
            continue;
        }
        const t = targetMap.get(d.id);
        if (t) {
            if (fingerprint(t.data()) === fingerprint(data)) skippedExistingSame.push(d.id);
            else skippedExistingDifferent.push(d.id);
            continue;
        }
        toCopy.push(d);
    }

    return { source, target, toCopy, skippedExistingSame, skippedExistingDifferent, skippedOtherHospital };
}

async function copy(db, owner, name, docs) {
    for (let i = 0; i < docs.length; i += 400) {
        const batch = db.batch();
        for (const d of docs.slice(i, i + 400)) {
            /* create(): 대상에 문서가 생겨 있으면 실패 → 덮어쓰기 방지 */
            batch.create(db.collection(`${owner}_${name}`).doc(d.id), d.data());
        }
        await batch.commit();
    }
}

async function verify(db, name, owner) {
    const source = await readCollection(db, name);
    const target = await readCollection(db, `${owner}_${name}`);
    const targetMap = new Map(target.map(d => [d.id, d]));

    const eligible = source.filter(d => {
        const h = d.data().hospitalId;
        return h === undefined || h === owner;
    });

    let missing = 0;
    let mismatch = 0;
    const src = { numericSum: 0, leafCount: 0 };
    const dst = { numericSum: 0, leafCount: 0 };

    for (const d of eligible) {
        aggregate(d.data(), src);
        const t = targetMap.get(d.id);
        if (!t) { missing++; continue; }
        aggregate(t.data(), dst);
        if (fingerprint(t.data()) !== fingerprint(d.data())) mismatch++;
    }

    return {
        collection: name,
        target: `${owner}_${name}`,
        sourceCount: source.length,
        eligibleCount: eligible.length,
        targetCount: target.length,
        missingInTarget: missing,
        contentMismatch: mismatch,
        sourceNumericSum: round(src.numericSum),
        targetNumericSum: round(dst.numericSum),
        sourceLeafCount: src.leafCount,
        targetLeafCount: dst.leafCount,
        ok: missing === 0 && mismatch === 0
    };
}

function saveReport(report) {
    const dir = join(ROOT, "migration-reports");
    mkdirSync(dir, { recursive: true });
    const file = join(dir, `migration-${new Date().toISOString().replace(/[:.]/g, "-")}.json`);
    writeFileSync(file, JSON.stringify(report, null, 2), "utf8");
    return file;
}

/* ---------- 실행 ---------- */

async function main() {
    const { db, projectId, usingEmulator } = initAdmin({ projectId: args.project });
    console.log(`프로젝트: ${projectId}${usingEmulator ? " (에뮬레이터)" : ""}`);

    const owner = args.owner;
    const collections = args.collections === "all"
        ? LEGACY
        : String(args.collections || "").split(",").map(s => s.trim()).filter(Boolean);

    if (!owner) {
        console.log("모드: 조사 (Dry Run) - 아무것도 쓰지 않습니다.");
        const inv = await inventory(db);
        printInventory(inv);
        const file = saveReport({ mode: "inventory", projectId, at: new Date().toISOString(), inventory: inv });
        console.log(`\n보고서 저장: ${file}`);
        console.log("\n다음 단계: 소속 병원을 확인한 컬렉션만 --owner 와 --collections 로 지정해 미리보기 → --apply");
        return;
    }

    if (!isValidHospitalId(owner)) {
        console.error(`--owner 는 ${HOSPITAL_IDS.join(" / ")} 중 하나여야 합니다.`);
        process.exit(1);
    }

    const bad = collections.filter(c => !LEGACY.includes(c));
    if (!collections.length || bad.length) {
        console.error(`--collections 에 예전 컬렉션 이름을 지정하세요. 가능: ${LEGACY.join(", ")} (또는 all)`);
        if (bad.length) console.error(`알 수 없는 이름: ${bad.join(", ")}`);
        process.exit(1);
    }

    const report = { mode: VERIFY_ONLY ? "verify" : APPLY ? "apply" : "plan", projectId, owner, at: new Date().toISOString(), collections: [] };

    for (const name of collections) {
        if (!VERIFY_ONLY) {
            const p = await plan(db, name, owner);
            const summary = {
                collection: name,
                target: `${owner}_${name}`,
                sourceCount: p.source.length,
                targetCountBefore: p.target.length,
                toCopy: p.toCopy.length,
                skippedExistingSame: p.skippedExistingSame.length,
                skippedExistingDifferent: p.skippedExistingDifferent,
                skippedOtherHospital: p.skippedOtherHospital
            };

            console.log(`\n[${name} → ${owner}_${name}]`);
            console.log(`  원본 ${summary.sourceCount}개 / 대상(현재) ${summary.targetCountBefore}개`);
            console.log(`  복사 예정 ${summary.toCopy}개, 이미 동일 ${summary.skippedExistingSame}개`);
            if (p.skippedExistingDifferent.length) {
                console.log(`  ⚠ 같은 ID·다른 내용 (복사 안 함, 직접 확인 필요): ${p.skippedExistingDifferent.length}개 → ${p.skippedExistingDifferent.slice(0, 10).join(", ")}${p.skippedExistingDifferent.length > 10 ? " …" : ""}`);
            }
            if (p.skippedOtherHospital.length) {
                console.log(`  ⚠ hospitalId 가 다른 병원인 문서 (복사 안 함): ${p.skippedOtherHospital.length}개`);
            }

            if (APPLY && p.toCopy.length) {
                await copy(db, owner, name, p.toCopy);
                console.log(`  ✔ ${p.toCopy.length}개 복사 완료`);
            }

            if (APPLY && REFRESH && p.skippedExistingDifferent.length) {
                const byId = new Map(p.source.map(d => [d.id, d]));
                const docs = p.skippedExistingDifferent.map(id => byId.get(id));
                for (let i = 0; i < docs.length; i += 400) {
                    const batch = db.batch();
                    docs.slice(i, i + 400).forEach(d => batch.set(db.collection(`${owner}_${name}`).doc(d.id), d.data()));
                    await batch.commit();
                }
                console.log(`  ↻ --refresh: 내용이 다른 ${docs.length}개를 원본 내용으로 다시 맞춤`);
                summary.refreshed = docs.length;
            }

            summary.copied = APPLY ? p.toCopy.length : 0;
            report.collections.push(summary);
        }

        if (APPLY || VERIFY_ONLY) {
            const v = await verify(db, name, owner);
            console.log(`  검증: 대상 누락 ${v.missingInTarget}개, 내용 불일치 ${v.contentMismatch}개, 숫자합계 ${v.sourceNumericSum} → ${v.targetNumericSum}, 값개수 ${v.sourceLeafCount} → ${v.targetLeafCount} ${v.ok ? "✔" : "✖"}`);
            const entry = report.collections.find(c => c.collection === name);
            if (entry) entry.verify = v; else report.collections.push({ collection: name, verify: v });
        }
    }

    if (!APPLY && !VERIFY_ONLY) console.log("\n미리보기만 했습니다. 실제 복사는 --apply 를 붙여 실행하세요. (원본은 삭제되지 않습니다)");

    const file = saveReport(report);
    console.log(`\n보고서 저장: ${file}`);

    const failed = report.collections.some(c => c.verify && !c.verify.ok);
    if (failed) process.exit(3);
}

const isMain = process.argv[1] && fileURLToPath(import.meta.url).toLowerCase() === (await import("node:path")).resolve(process.argv[1]).toLowerCase();
if (isMain) {
    main().catch(error => {
        console.error(error);
        process.exit(1);
    });
}
