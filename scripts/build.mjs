#!/usr/bin/env node
/*
 * 배포용 빌드:  node scripts/build.mjs   →  dist/
 * ------------------------------------------------------------
 * 목적: 업데이트 후 컴퓨터마다 다른 버전이 보이거나, 구버전/신버전 JS 가 섞여 실행되는 문제 방지
 *
 * - public/ 을 dist/ 로 복사
 * - 모든 로컬 JS/CSS/이미지 참조에 "파일 내용 해시" 버전을 자동으로 붙임  (?v=abc123def0)
 *     · HTML 의 <script src> / <link href> / <img src>
 *     · JS 의 import "./x.js"  (ES module 사이의 import 도 포함 → 모듈이 섞이지 않음)
 *     · CSS 의 url(...)
 *   의존 모듈이 바뀌면 그것을 import 하는 파일의 해시도 함께 바뀝니다.
 *   손으로 적어둔 ?v=999 같은 값은 제거하고 자동 값으로 바꿉니다.
 * - dist/_headers 생성 (Cloudflare Pages 캐시 정책)
 *     · HTML: 항상 서버 확인 (no-cache)
 *     · 해시가 붙은 JS/CSS: 1년 캐시 + immutable (내용이 바뀌면 주소가 바뀜)
 *     · 이미지: 1일 캐시
 *
 * 외부 패키지 없이 Node 만으로 동작합니다 (Cloudflare Pages 빌드 환경용).
 */
import { readFileSync, writeFileSync, mkdirSync, readdirSync, rmSync, copyFileSync, statSync } from "node:fs";
import { join, dirname, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const SRC = join(ROOT, "public");
const OUT = join(ROOT, "dist");

const TEXT_EXT = new Set([".html", ".js", ".css"]);
const isLocal = ref => ref && !/^(https?:|data:|mailto:|tel:|javascript:|#|\/\/|blob:)/i.test(ref) && !ref.includes("${");

const hashOf = buf => createHash("sha256").update(buf).digest("hex").slice(0, 10);

const files = readdirSync(SRC).filter(f => statSync(join(SRC, f)).isFile());
const fileSet = new Set(files);

function normalizeRef(ref) {
    const clean = ref.split("#")[0].split("?")[0].replace(/^(\.\/)+/, "");
    try { return decodeURI(clean); } catch (_) { return clean; }
}

/* ---------- 해시 계산 (JS 는 import 를 먼저 치환한 결과로 계산) ---------- */
const finalContent = new Map();
const finalHash = new Map();
const visiting = new Set();

const IMPORT_RE = /(\bimport\s*(?:[\w*{}\s,]+\s*from\s*)?|\bfrom\s*|\bimport\s*\()\s*(["'])(\.\/[^"']+?)\2/g;
const CSS_URL_RE = /url\(\s*(["']?)([^"')]+)\1\s*\)/g;

function processFile(name) {
    if (finalHash.has(name)) return finalHash.get(name);
    if (visiting.has(name)) throw new Error(`순환 import 감지: ${name}`);
    visiting.add(name);

    const ext = extname(name).toLowerCase();
    let content;

    if (ext === ".js") {
        content = readFileSync(join(SRC, name), "utf8").replace(IMPORT_RE, (all, prefix, q, ref) => {
            const target = normalizeRef(ref);
            if (!fileSet.has(target)) throw new Error(`${name}: import 대상 없음 ${ref}`);
            return `${prefix}${q}./${encodeURI(target)}?v=${processFile(target)}${q}`;
        });
    } else if (ext === ".css") {
        content = readFileSync(join(SRC, name), "utf8").replace(CSS_URL_RE, (all, q, ref) => {
            if (!isLocal(ref)) return all;
            const target = normalizeRef(ref);
            if (!fileSet.has(target)) throw new Error(`${name}: url() 대상 없음 ${ref}`);
            return `url(${q}./${encodeURI(target)}?v=${processFile(target)}${q})`;
        });
    } else {
        content = readFileSync(join(SRC, name));
    }

    const h = hashOf(typeof content === "string" ? Buffer.from(content, "utf8") : content);
    finalContent.set(name, content);
    finalHash.set(name, h);
    visiting.delete(name);
    return h;
}

files.filter(f => extname(f) !== ".html" && f !== "_headers").forEach(processFile);

/* ---------- HTML 참조 치환 ---------- */
const HTML_REF_RE = /(\b(?:src|href)\s*=\s*)(["'])([^"']+)\2/gi;

function processHtml(name) {
    const html = readFileSync(join(SRC, name), "utf8");
    return html.replace(HTML_REF_RE, (all, attr, q, ref) => {
        if (!isLocal(ref)) return all;
        const target = normalizeRef(ref);
        if (extname(target).toLowerCase() === ".html") return all; /* 페이지 이동 링크는 그대로 */
        if (!fileSet.has(target)) throw new Error(`${name}: 존재하지 않는 파일 참조 ${ref}`);
        return `${attr}${q}${encodeURI(target)}?v=${finalHash.get(target)}${q}`;
    });
}

/* ---------- _headers ---------- */
const HEADERS = `# 자동 생성 파일 (scripts/build.mjs). 직접 수정하지 말고 build.mjs 를 수정하세요.
# Cloudflare Pages: 같은 헤더가 여러 규칙에 걸리면 값이 합쳐지므로 "! 헤더명" 으로 앞 규칙 값을 제거합니다.

/*
  X-Content-Type-Options: nosniff
  Referrer-Policy: strict-origin-when-cross-origin
  X-Frame-Options: SAMEORIGIN
  Permissions-Policy: camera=(), microphone=(), geolocation=()
  Cache-Control: no-cache

/*.js
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable

/*.css
  ! Cache-Control
  Cache-Control: public, max-age=31536000, immutable

/*.png
  ! Cache-Control
  Cache-Control: public, max-age=86400

/*.jpg
  ! Cache-Control
  Cache-Control: public, max-age=86400
`;

/* ---------- 출력 ---------- */
rmSync(OUT, { recursive: true, force: true });
mkdirSync(OUT, { recursive: true });

let count = 0;
for (const name of files) {
    if (name === "_headers") continue;
    const ext = extname(name).toLowerCase();
    if (ext === ".html") {
        writeFileSync(join(OUT, name), processHtml(name), "utf8");
    } else if (TEXT_EXT.has(ext)) {
        writeFileSync(join(OUT, name), finalContent.get(name), "utf8");
    } else {
        copyFileSync(join(SRC, name), join(OUT, name));
    }
    count++;
}

writeFileSync(join(OUT, "_headers"), HEADERS, "utf8");

/* 빌드 결과 자체 검사: 버전 없는 로컬 import 가 남아 있으면 실패 */
for (const name of files.filter(f => extname(f) === ".js")) {
    const out = readFileSync(join(OUT, name), "utf8");
    const bad = [...out.matchAll(/(?:from|import)\s*\(?\s*["'](\.\/[^"']+)["']/g)].map(m => m[1]).filter(r => !r.includes("?v="));
    if (bad.length) throw new Error(`${name}: 버전 없는 import 남음 ${bad.join(", ")}`);
}

const buildId = hashOf(Buffer.from([...finalHash.entries()].sort().map(([k, v]) => k + v).join("|")));
writeFileSync(join(OUT, "build-info.txt"), `build ${buildId}\n${new Date().toISOString()}\n`, "utf8");

console.log(`빌드 완료: ${count}개 파일 → dist/  (build ${buildId})`);
