/*
 * hospital.js
 * ------------------------------------------------------------
 * 병원별 데이터 분리의 유일한 진입점.
 *
 * 모든 병원 업무 데이터는 반드시 hospitalCollection("컬렉션명") 으로 접근합니다.
 *   가양: gayang_컬렉션명   /   방학: banghak_컬렉션명
 *
 * 병원 ID 는 session.js 가 서버 권한 정보로 확정한 값만 사용합니다.
 * (localStorage 를 직접 바꿔도 반영되지 않습니다.)
 */

import { session, switchHospital } from "./session.js";
import { HOSPITALS } from "./permissions.js";

export function getHospitalId() {
    return session.hospitalId;
}

/** 통합 관리자 전용 병원 전환 (허용되지 않은 병원은 거부) */
export function setHospitalId(id) {
    return switchHospital(id);
}

export function getHospitalInfo() {
    return HOSPITALS[session.hospitalId];
}

export function hospitalCollection(name) {
    if (!/^[A-Za-z][A-Za-z0-9]*$/.test(String(name))) {
        throw new Error(`잘못된 컬렉션 이름: ${name}`);
    }

    return `${session.hospitalId}_${name}`;
}

/**
 * 로고 / 병원 클래스 / (선택) 문서 제목 적용
 * @param {{ title?: boolean }} options  title=false 이면 페이지 제목은 그대로 둡니다.
 */
export function applyHospitalUI({ title = true } = {}) {
    const info = getHospitalInfo();

    document.querySelectorAll(".logo img").forEach(logoImg => {
        logoImg.src = info.logo;
        logoImg.alt = info.name;
    });

    if (title) {
        document.title = info.name;
    }

    document.body.classList.remove(
        "hospital-gayang",
        "hospital-banghak"
    );

    document.body.classList.add(`hospital-${session.hospitalId}`);
    document.body.classList.toggle("can-switch-hospital", session.canSwitchHospital);
}
