import { initializeApp }
from "https://www.gstatic.com/firebasejs/10.12.0/firebase-app.js";

import {
    getFirestore,
    connectFirestoreEmulator,
    doc,
    setDoc,
    getDoc,
    getDocFromServer,
    collection,
    getDocs,
    deleteDoc,
    writeBatch,
    serverTimestamp
}
from "https://www.gstatic.com/firebasejs/10.12.0/firebase-firestore.js";

import {
    getAuth,
    connectAuthEmulator,
    signInWithEmailAndPassword,
    onAuthStateChanged,
    signOut,
    setPersistence,
    browserLocalPersistence
}
from "https://www.gstatic.com/firebasejs/10.12.0/firebase-auth.js";

/*
 * Firebase 웹 설정값은 공개용 식별자입니다 (비밀키 아님).
 * 실제 데이터 보호는 firestore.rules + Firebase Authentication 이 담당합니다.
 */
const firebaseConfig = {
    apiKey: "AIzaSyCXFjab185jXoEUeQya3EEMiKJiDtQ9mTw",
    authDomain: "gysamsung-22507.firebaseapp.com",
    projectId: "gysamsung-22507",
    storageBucket: "gysamsung-22507.firebasestorage.app",
    messagingSenderId: "64748299825",
    appId: "1:64748299825:web:3611bc400e5e4120bed710"
};

/*
 * 로컬 테스트용 에뮬레이터 모드
 * - 주소가 localhost / 127.0.0.1 이고, ?emulator=1 로 한 번 켠 경우에만 동작
 *   (운영 주소에서는 절대 켜지지 않음 → 운영 데이터에 영향 없음)
 * - 끄기: ?emulator=0
 */
const isLocalHost = ["localhost", "127.0.0.1"].includes(location.hostname);

if (isLocalHost) {
    const flag = new URLSearchParams(location.search).get("emulator");
    try {
        if (flag === "1") localStorage.setItem("useFirebaseEmulator", "1");
        if (flag === "0") localStorage.removeItem("useFirebaseEmulator");
    } catch (_) { /* 무시 */ }
}

let useEmulator = false;
try {
    useEmulator = isLocalHost && localStorage.getItem("useFirebaseEmulator") === "1";
} catch (_) { /* 무시 */ }

const app = initializeApp(useEmulator
    ? { ...firebaseConfig, projectId: "demo-gysamsung", apiKey: "demo-key", authDomain: "localhost" }
    : firebaseConfig);
const db = getFirestore(app);
const auth = getAuth(app);

if (useEmulator) {
    connectFirestoreEmulator(db, "127.0.0.1", 8080);
    connectAuthEmulator(auth, "http://127.0.0.1:9099", { disableWarnings: true });
    console.warn("[firebase] 에뮬레이터 모드 (테스트용 데이터)");
}

await setPersistence(auth, browserLocalPersistence);

export {
    db,
    auth,

    doc,
    setDoc,
    getDoc,
    getDocFromServer,
    collection,
    getDocs,
    deleteDoc,
    writeBatch,
    serverTimestamp,

    signInWithEmailAndPassword,
    onAuthStateChanged,
    signOut
};