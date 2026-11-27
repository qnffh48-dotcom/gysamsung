#!/usr/bin/env node
/*
 * 정적 검사:  npm run check
 *  1) public/ 의 모든 JS 문법 (ES module, top-level await 허용)
 *  2) HTML 인라인 <script> 문법
 *  3) import 한 이름이 대상 모듈에서 실제로 export 되는지
 *  4) HTML/CSS/JS 가 참조하는 로컬 파일이 존재하는지
 *  5) HTML 정적 중복 id
 *  6) 병원 접두사 없이 Firestore 컬렉션에 접근하는 코드 (hospitalCollection 미사용)
 *  7) "<<td" 처럼 깨진 태그
 */
import { readFileSync, readdirSync, existsSync } from "node:fs";
import { join, dirname, resolve, extname } from "node:path";
import { fileURLToPath } from "node:url";
import * as acorn from "acorn";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const PUBLIC = join(ROOT, "public");

/* 병원 공통(병원 구분 없음)으로 허용되는 컬렉션 */
const GLOBAL_COLLECTIONS = new Set(["userAccess"]);

const errors = [];
const warnings = [];
const err = (file, msg) => errors.push(`${file}: ${msg}`);
const warn = (file, msg) => warnings.push(`${file}: ${msg}`);

const files = readdirSync(PUBLIC);
const jsFiles = files.filter(f => f.endsWith(".js"));
const htmlFiles = files.filter(f => f.endsWith(".html"));
const cssFiles = files.filter(f => f.endsWith(".css"));

const read = f => readFileSync(join(PUBLIC, f), "utf8");
const stripQuery = p => p.split("?")[0].split("#")[0];
const isLocal = p => p && !/^(https?:|data:|mailto:|tel:|javascript:|#|\/\/)/i.test(p) && !p.includes("${");

function localExists(ref) {
    const clean = decodeURI(stripQuery(ref)).replace(/^\.\//, "");
    if (!clean) return true;
    return existsSync(join(PUBLIC, clean));
}

/* ---------- 1) JS 파싱 + export 수집 ---------- */
const asts = new Map();
const exportsOf = new Map();

for (const f of jsFiles) {
    try {
        const ast = acorn.parse(read(f), {
            ecmaVersion: "latest",
            sourceType: "module",
            allowAwaitOutsideFunction: true,
            locations: true
        });
        asts.set(f, ast);

        const names = new Set();
        for (const node of ast.body) {
            if (node.type === "ExportNamedDeclaration") {
                if (node.declaration) {
                    const d = node.declaration;
                    if (d.id) names.add(d.id.name);
                    if (d.declarations) d.declarations.forEach(x => x.id?.name && names.add(x.id.name));
                }
                node.specifiers?.forEach(s => names.add(s.exported.name ?? s.exported.value));
            } else if (node.type === "ExportDefaultDeclaration") {
                names.add("default");
            }
        }
        exportsOf.set(f, names);
    } catch (e) {
        err(f, `JS 문법 오류: ${e.message}`);
    }
}

/* ---------- 3) import 검사 + 6) Firestore 접두사 검사 ---------- */
function walk(node, cb) {
    if (!node || typeof node.type !== "string") return;
    cb(node);
    for (const key of Object.keys(node)) {
        const v = node[key];
        if (Array.isArray(v)) v.forEach(c => walk(c, cb));
        else if (v && typeof v.type === "string") walk(v, cb);
    }
}

for (const [f, ast] of asts) {
    for (const node of ast.body) {
        if (node.type !== "ImportDeclaration") continue;
        const src = node.source.value;
        if (!src.startsWith(".")) continue;
        const target = stripQuery(src).replace(/^\.\//, "");
        if (!existsSync(join(PUBLIC, target))) {
            err(f, `import 대상 파일 없음: ${src}`);
            continue;
        }
        const exp = exportsOf.get(target);
        if (!exp) continue;
        for (const s of node.specifiers) {
            if (s.type === "ImportSpecifier") {
                const name = s.imported.name ?? s.imported.value;
                if (!exp.has(name)) err(f, `${target} 에 export 되지 않은 이름 import: ${name}`);
            }
        }
    }

    walk(ast, node => {
        if (node.type !== "CallExpression") return;
        const callee = node.callee;
        const name = callee.type === "Identifier" ? callee.name : null;
        if (name !== "doc" && name !== "collection") return;
        const [first, second] = node.arguments;
        if (!first || first.type !== "Identifier" || first.name !== "db") return;
        if (!second) return;
        if (second.type === "Literal" && typeof second.value === "string") {
            const coll = second.value.split("/")[0];
            if (!GLOBAL_COLLECTIONS.has(coll)) {
                err(f, `${node.loc.start.line}행: 병원 구분 없는 컬렉션 "${coll}" (hospitalCollection 사용 필요)`);
            }
        } else if (!(second.type === "CallExpression" && second.callee.name === "hospitalCollection")) {
            warn(f, `${node.loc.start.line}행: 컬렉션 이름을 정적으로 확인할 수 없음`);
        }
    });
}

/* ---------- 2) HTML 인라인 스크립트 / 4) 참조 / 5) 중복 id ---------- */
for (const f of htmlFiles) {
    const html = read(f);

    const scriptRe = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
    let m;
    while ((m = scriptRe.exec(html))) {
        const attrs = m[1];
        const body = m[2];
        const srcM = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
        if (srcM) {
            if (isLocal(srcM[1]) && !localExists(srcM[1])) err(f, `존재하지 않는 스크립트: ${srcM[1]}`);
            continue;
        }
        if (!body.trim()) continue;
        const isModule = /type\s*=\s*["']module["']/i.test(attrs);
        try {
            acorn.parse(body, { ecmaVersion: "latest", sourceType: isModule ? "module" : "script", allowAwaitOutsideFunction: isModule });
        } catch (e) {
            err(f, `인라인 스크립트 문법 오류: ${e.message}`);
        }
    }

    const refRe = /\b(?:src|href)\s*=\s*["']([^"']+)["']/gi;
    while ((m = refRe.exec(html))) {
        const ref = m[1];
        if (isLocal(ref) && !localExists(ref)) err(f, `존재하지 않는 파일 참조: ${ref}`);
    }

    /* location.href='xxx.html' 형태 페이지 이동 */
    const navRe = /location\.href\s*=\s*['"]([^'"]+\.html)['"]/g;
    while ((m = navRe.exec(html))) {
        if (!localExists(m[1])) err(f, `존재하지 않는 페이지로 이동: ${m[1]}`);
    }

    const idCount = new Map();
    const idRe = /\bid\s*=\s*["']([^"'${}]+)["']/g;
    const htmlNoScripts = html.replace(/<script\b[\s\S]*?<\/script>/gi, "");
    while ((m = idRe.exec(htmlNoScripts))) idCount.set(m[1], (idCount.get(m[1]) || 0) + 1);
    for (const [id, n] of idCount) if (n > 1) err(f, `중복 id "${id}" (${n}회)`);

    if (/<<\s*[a-z]/i.test(html)) err(f, `깨진 태그 "<<"`);
}

for (const f of jsFiles) {
    const src = read(f);
    if (/<<\s*(td|tr|th|div|span|table)\b/i.test(src)) err(f, `깨진 태그 "<<"`);

    const navRe = /location\.(?:href|replace)\s*[=(]\s*['"`]([^'"`$]+\.html)/g;
    let m;
    while ((m = navRe.exec(src))) {
        if (!localExists(m[1])) err(f, `존재하지 않는 페이지로 이동: ${m[1]}`);
    }

    const imgRe = /<img[^>]+src\s*=\s*["']([^"'$]+)["']/gi;
    while ((m = imgRe.exec(src))) {
        if (isLocal(m[1]) && !localExists(m[1])) err(f, `존재하지 않는 이미지: ${m[1]}`);
    }
}

for (const f of cssFiles) {
    const css = read(f);
    const urlRe = /url\(\s*["']?([^"')]+)["']?\s*\)/g;
    let m;
    while ((m = urlRe.exec(css))) {
        if (isLocal(m[1]) && !localExists(m[1])) err(f, `존재하지 않는 CSS 리소스: ${m[1]}`);
    }
}

/* ---------- 결과 ---------- */
for (const w of warnings) console.log(`경고  ${w}`);
for (const e of errors) console.log(`오류  ${e}`);
console.log(`\n검사 파일: JS ${jsFiles.length}, HTML ${htmlFiles.length}, CSS ${cssFiles.length}`);
console.log(`오류 ${errors.length}건, 경고 ${warnings.length}건`);
process.exit(errors.length ? 1 : 0);
