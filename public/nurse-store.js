/*
 * nurse-store.js
 * ------------------------------------------------------------
 * 간호과 수액 기록 / 근무 기록 / 직원 목록 저장소.
 *
 * 예전에는 브라우저 localStorage 에만 저장되어 컴퓨터마다 데이터가 달랐습니다.
 * 이제 병원별 Firestore 컬렉션에 저장합니다.
 *
 *   {병원}_nurseFluidLogs/{YYYY-MM-DD}      { workers: { 직원명: [ {chartNo, patientName, room, type} ] } }
 *   {병원}_nurseWorkSchedules/{YYYY-MM-DD}  { workers: { 직원명: {start, lunch, end, off, ot, early, total} } }
 *   {병원}_nurseSettings/fluidWorkers       { items: [직원명...] }
 *   {병원}_nurseSettings/scheduleEmployees  { items: [직원명...] }
 *
 * 페이지 코드는 동기적으로 값을 읽기 때문에, 시작 시 병원 데이터를 메모리에 불러온 뒤
 * 읽기는 캐시에서, 쓰기는 캐시 + Firestore 에 반영합니다.
 *
 * 브라우저에 남아 있던 예전 데이터는 삭제하지 않습니다. offerLocalMigration() 이
 * 사용자 확인 후 서버에 "없는 날짜만" 복사합니다.
 */

import {
    db,
    doc,
    collection,
    getDocs,
    setDoc,
    writeBatch,
    serverTimestamp
} from "./firebase.js";

import { hospitalCollection, getHospitalInfo, getHospitalId } from "./hospital.js";

const FLUID = "nurseFluidLogs";
const WORK = "nurseWorkSchedules";
const SETTINGS = "nurseSettings";

const LOCAL_FLUID_PREFIX = "fluidLog_";
const LOCAL_WORK_PREFIX = "workSchedule_";

const cache = {
    fluid: new Map(),
    work: new Map(),
    settings: new Map()
};

let loaded = false;

function clone(value) {
    return JSON.parse(JSON.stringify(value ?? null));
}

async function loadCollection(name, target, field) {
    const snap = await getDocs(collection(db, hospitalCollection(name)));
    target.clear();
    snap.forEach(d => {
        const data = d.data() || {};
        target.set(d.id, field ? (data[field] ?? {}) : data);
    });
}

/** 페이지 시작 시 한 번 호출 */
export async function initNurseStore() {
    await Promise.all([
        loadCollection(FLUID, cache.fluid, "workers"),
        loadCollection(WORK, cache.work, "workers"),
        loadCollection(SETTINGS, cache.settings, null)
    ]);
    loaded = true;
}

function ensureLoaded() {
    if (!loaded) throw new Error("nurse-store 가 아직 초기화되지 않았습니다.");
}

/* =========================
   설정 (직원 목록)
========================= */

export function getSettingList(key, defaults) {
    ensureLoaded();
    const items = cache.settings.get(key)?.items;
    return Array.isArray(items) && items.length ? [...items] : [...defaults];
}

export async function saveSettingList(key, items) {
    const value = { items: [...items], updatedAt: serverTimestamp() };
    cache.settings.set(key, { items: [...items] });
    await setDoc(doc(db, hospitalCollection(SETTINGS), key), value);
}

/* =========================
   수액 기록
========================= */

export function getFluidLog(date) {
    ensureLoaded();
    return clone(cache.fluid.get(date) || {});
}

export function fluidLogDates() {
    ensureLoaded();
    return [...cache.fluid.keys()];
}

export function forEachFluidLog(callback) {
    ensureLoaded();
    cache.fluid.forEach((data, date) => callback(date, data));
}

export async function saveFluidLog(date, data) {
    if (!date) return;
    cache.fluid.set(date, clone(data));
    await setDoc(doc(db, hospitalCollection(FLUID), date), {
        workers: data,
        updatedAt: serverTimestamp()
    });
}

/** 직원 이름 변경 시 모든 날짜의 수액 기록 키를 함께 변경 */
export async function renameFluidWorkerInLogs(oldName, newName) {
    const changed = [];

    cache.fluid.forEach((data, date) => {
        if (!Object.hasOwn(data, oldName)) return;
        const next = { ...data };
        next[newName] = Array.isArray(next[oldName]) ? next[oldName] : [];
        delete next[oldName];
        changed.push([date, next]);
    });

    for (let i = 0; i < changed.length; i += 400) {
        const batch = writeBatch(db);
        changed.slice(i, i + 400).forEach(([date, next]) => {
            batch.set(doc(db, hospitalCollection(FLUID), date), {
                workers: next,
                updatedAt: serverTimestamp()
            });
        });
        await batch.commit();
    }

    changed.forEach(([date, next]) => cache.fluid.set(date, next));
}

/* =========================
   근무 기록
========================= */

export function getWorkDay(date) {
    ensureLoaded();
    return clone(cache.work.get(date) || {});
}

export async function saveWorkDay(date, data) {
    if (!date) return;
    cache.work.set(date, clone(data));
    await setDoc(doc(db, hospitalCollection(WORK), date), {
        workers: data,
        updatedAt: serverTimestamp()
    });
}

/* =========================
   브라우저(localStorage) → 서버 이전
========================= */

function readLocalJson(key) {
    try {
        return JSON.parse(localStorage.getItem(key));
    } catch (_) {
        return null;
    }
}

function migrationDoneKey() {
    return `nurseLocalMigrated:${getHospitalId()}`;
}

/** 이 브라우저에만 있고 서버에는 없는 항목 목록 */
export function findLocalOnlyData() {
    const result = { fluid: [], work: [], settings: [] };

    let keys = [];
    try {
        for (let i = 0; i < localStorage.length; i++) keys.push(localStorage.key(i));
    } catch (_) {
        return result;
    }

    keys.forEach(key => {
        if (!key) return;

        if (key.startsWith(LOCAL_FLUID_PREFIX)) {
            const date = key.slice(LOCAL_FLUID_PREFIX.length);
            const data = readLocalJson(key);
            if (/^\d{4}-\d{2}-\d{2}$/.test(date) && data && typeof data === "object" && !cache.fluid.has(date)) {
                result.fluid.push([date, data]);
            }
        } else if (key.startsWith(LOCAL_WORK_PREFIX)) {
            const date = key.slice(LOCAL_WORK_PREFIX.length);
            const data = readLocalJson(key);
            if (/^\d{4}-\d{2}-\d{2}$/.test(date) && data && typeof data === "object" && !cache.work.has(date)) {
                result.work.push([date, data]);
            }
        }
    });

    [["fluidWorkers", "fluidWorkers"], ["scheduleEmployees", "scheduleEmployees"]].forEach(([localKey, settingKey]) => {
        const items = readLocalJson(localKey);
        if (Array.isArray(items) && items.length && !cache.settings.has(settingKey)) {
            result.settings.push([settingKey, items.map(String)]);
        }
    });

    return result;
}

/**
 * 예전 브라우저 데이터 이전 안내.
 * - 서버에 이미 있는 날짜는 건드리지 않습니다 (중복/덮어쓰기 방지 → 여러 번 실행해도 안전).
 * - 브라우저의 원본 데이터는 삭제하지 않습니다.
 * @returns {Promise<boolean>} 이전을 실행했으면 true
 */
export async function offerLocalMigration({ canEdit }) {
    if (!canEdit) return false;

    try {
        if (sessionStorage.getItem(migrationDoneKey())) return false;
    } catch (_) { /* 무시 */ }

    const found = findLocalOnlyData();
    const total = found.fluid.length + found.work.length + found.settings.length;

    if (total === 0) return false;

    const hospitalName = getHospitalInfo().name;
    const ok = confirm(
        `이 컴퓨터에만 저장된 간호과 기록이 있습니다.\n\n` +
        `- 수액 기록: ${found.fluid.length}일\n` +
        `- 근무 기록: ${found.work.length}일\n` +
        `- 직원 목록: ${found.settings.length}개\n\n` +
        `[${hospitalName}] 서버로 옮길까요?\n` +
        `(서버에 이미 있는 날짜는 건드리지 않으며, 이 컴퓨터의 원본도 지우지 않습니다.)`
    );

    try { sessionStorage.setItem(migrationDoneKey(), "asked"); } catch (_) { /* 무시 */ }

    if (!ok) return false;

    const ops = [
        ...found.fluid.map(([date, data]) => [FLUID, date, { workers: data, migratedFromBrowser: true, updatedAt: serverTimestamp() }]),
        ...found.work.map(([date, data]) => [WORK, date, { workers: data, migratedFromBrowser: true, updatedAt: serverTimestamp() }]),
        ...found.settings.map(([key, items]) => [SETTINGS, key, { items, migratedFromBrowser: true, updatedAt: serverTimestamp() }])
    ];

    for (let i = 0; i < ops.length; i += 400) {
        const batch = writeBatch(db);
        ops.slice(i, i + 400).forEach(([name, id, value]) => {
            batch.set(doc(db, hospitalCollection(name), id), value);
        });
        await batch.commit();
    }

    found.fluid.forEach(([date, data]) => cache.fluid.set(date, data));
    found.work.forEach(([date, data]) => cache.work.set(date, data));
    found.settings.forEach(([key, items]) => cache.settings.set(key, { items }));

    try { localStorage.setItem(migrationDoneKey(), new Date().toISOString()); } catch (_) { /* 무시 */ }

    alert(`서버로 ${ops.length}건을 옮겼습니다.`);
    return true;
}
