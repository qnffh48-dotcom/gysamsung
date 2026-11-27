/*
 * 관리자 스크립트 공통: Firebase Admin SDK 초기화
 *
 * - 운영 프로젝트: 서비스 계정 키 경로를 환경변수 GOOGLE_APPLICATION_CREDENTIALS 로 지정
 *     (키 파일은 저장소 밖에 보관. 절대 커밋/공유 금지)
 * - 에뮬레이터: FIRESTORE_EMULATOR_HOST=127.0.0.1:8080 이 설정되어 있으면 에뮬레이터로 연결
 */
import { initializeApp, applicationDefault } from "firebase-admin/app";
import { getFirestore } from "firebase-admin/firestore";
import { getAuth } from "firebase-admin/auth";

export const DEFAULT_PROJECT_ID = "gysamsung-22507";

export function initAdmin({ projectId } = {}) {
    const usingEmulator = Boolean(process.env.FIRESTORE_EMULATOR_HOST);
    const pid = projectId || process.env.GCLOUD_PROJECT || (usingEmulator ? "demo-gysamsung" : DEFAULT_PROJECT_ID);

    if (!usingEmulator && !process.env.GOOGLE_APPLICATION_CREDENTIALS) {
        console.error(
            "운영 프로젝트에 연결하려면 서비스 계정 키 경로가 필요합니다.\n" +
            "  PowerShell:  $env:GOOGLE_APPLICATION_CREDENTIALS=\"C:\\안전한경로\\key.json\"\n" +
            "  (키 파일은 저장소 폴더 밖에 두세요)"
        );
        process.exit(2);
    }

    const app = initializeApp(usingEmulator ? { projectId: pid } : { credential: applicationDefault(), projectId: pid });

    return {
        app,
        db: getFirestore(app),
        auth: getAuth(app),
        projectId: pid,
        usingEmulator
    };
}

export function parseArgs(argv = process.argv.slice(2)) {
    const args = { _: [] };
    for (let i = 0; i < argv.length; i++) {
        const a = argv[i];
        if (a.startsWith("--")) {
            const [k, v] = a.slice(2).split("=");
            if (v !== undefined) args[k] = v;
            else if (argv[i + 1] && !argv[i + 1].startsWith("--")) args[k] = argv[++i];
            else args[k] = true;
        } else {
            args._.push(a);
        }
    }
    return args;
}
