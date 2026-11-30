#!/usr/bin/env node
// Builds:
// 1. Served PWA + Tauri frontendDist in target/web/ (with engine.wasm, icons, atomic SHA-256 sw.js)
// 2. Self-contained offline single-file HTML in target/web-single/portable-calculator-tool.html
//    with exact SHA-256 CSP hashes for inlined <style> and <script> (zero 'unsafe-inline').
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WEB_SRC = join(ROOT, "web");
const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");
const OUT_WEB = join(ROOT, "target", "web");
const OUT_SINGLE_DIR = join(ROOT, "target", "web-single");
const OUT_SINGLE_HTML = join(OUT_SINGLE_DIR, "portable-calculator-tool.html");

const CSS_ORDER = [
  "styles/tokens.css",
  "styles/base.css",
  "styles/shell.css",
  "styles/components.css",
  "styles/tools.css",
];

// Topological ES module order for zero-dependency single-file bundle
const JS_BUNDLE_ORDER = [
  "src/dom.js",
  "src/i18n-en.js",
  "src/i18n.js",
  "src/storage-core.js",
  "src/storage.js",
  "src/engine.js",
  "src/marks.js",
  "src/shortcuts.js",
  "src/notes-ui.js",
  "src/calendar-ui.js",
  "src/tools/standard.js",
  "src/tools/scientific.js",
  "src/tools/programmer.js",
  "src/tools/units.js",
  "src/tools/graphing.js",
  "src/tools/date.js",
  "src/tools/percent.js",
  "src/modals.js",
  "src/main.js",
];

function syncStaticI18nModule() {
  const raw = readFileSync(join(WEB_SRC, "i18n", "en.json"), "utf8");
  const parsed = JSON.parse(raw);
  const content =
    "/* AUTO-GENERATED from web/i18n/en.json by scripts/build-web.mjs — DO NOT EDIT DIRECTLY */\n" +
    "export const EN_CATALOG = Object.freeze(" +
    JSON.stringify(parsed, null, 2) +
    ");\n";
  const dst = join(WEB_SRC, "src", "i18n-en.js");
  const prev = existsSync(dst) ? readFileSync(dst, "utf8") : null;
  if (prev !== content) {
    writeFileSync(dst, content, "utf8");
  }
}

function sha256Hex(buf) {
  return createHash("sha256").update(buf).digest("hex");
}

function sha256Base64(text) {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

function walkFiles(dir, out = []) {
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walkFiles(full, out);
    else out.push(full);
  }
  return out;
}

function copyDirClean(srcDir, dstDir) {
  for (const file of walkFiles(srcDir)) {
    const rel = relative(srcDir, file).replace(/\\/g, "/");
    if (rel === "sw.template.js") continue;
    const dst = join(dstDir, rel);
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(file, dst);
  }
}

function stripModuleSyntax(code) {
  // Remove static import statements (single or multi-line)
  let out = code.replace(/^import\s+[\s\S]*?\s+from\s+["'][^"']+["'];?\r?\n?/gm, "");
  // Remove leading `export ` keyword from declarations
  out = out.replace(/^export\s+(async\s+function|function|const|let|class)\b/gm, "$1");
  return out.trim();
}

function escapeScriptData(text) {
  return text.replace(/<\/script/gi, "<\\/script");
}

function buildServedPwa() {
  rmSync(OUT_WEB, { recursive: true, force: true });
  mkdirSync(OUT_WEB, { recursive: true });

  copyDirClean(WEB_SRC, OUT_WEB);

  // Copy engine.wasm
  copyFileSync(ENGINE_WASM, join(OUT_WEB, "engine.wasm"));

  // Copy PWA icons from src-tauri/icons
  const iconsDir = join(OUT_WEB, "icons");
  mkdirSync(iconsDir, { recursive: true });
  for (const iconName of ["128x128.png", "192x192.png", "512x512.png", "icon.png"]) {
    copyFileSync(join(ROOT, "src-tauri", "icons", iconName), join(iconsDir, iconName));
  }

  // Compute deterministic SHA-256 asset list for Service Worker
  const files = walkFiles(OUT_WEB)
    .map((f) => relative(OUT_WEB, f).replace(/\\/g, "/"))
    .sort();

  const manifestEntries = {};
  const combined = createHash("sha256");
  const swAssets = ["./"];
  for (const rel of files) {
    const buf = readFileSync(join(OUT_WEB, rel));
    const digest = sha256Hex(buf);
    manifestEntries[rel] = { sha256: digest, bytes: buf.length };
    combined.update(rel + ":" + digest + "\n");
    swAssets.push("./" + rel);
  }
  const cacheVersion = combined.digest("hex").slice(0, 12);
  const cacheName = `pcalc-${cacheVersion}`;

  const swTemplate = readFileSync(join(WEB_SRC, "sw.template.js"), "utf8");
  const swOut = swTemplate
    .replace('"__PCALC_CACHE_NAME__"', JSON.stringify(cacheName))
    .replace("__PCALC_ASSETS__", JSON.stringify(swAssets, null, 2));
  writeFileSync(join(OUT_WEB, "sw.js"), swOut, "utf8");

  const swDigest = sha256Hex(Buffer.from(swOut, "utf8"));
  manifestEntries["sw.js"] = { sha256: swDigest, bytes: Buffer.byteLength(swOut, "utf8") };

  const buildManifest = {
    cacheName,
    assetCount: Object.keys(manifestEntries).length,
    assets: manifestEntries,
  };
  writeFileSync(
    join(OUT_WEB, "build-manifest.json"),
    JSON.stringify(buildManifest, null, 2) + "\n",
    "utf8"
  );

  return { cacheName, assetCount: swAssets.length };
}

function buildSingleFileHtml() {
  rmSync(OUT_SINGLE_DIR, { recursive: true, force: true });
  mkdirSync(OUT_SINGLE_DIR, { recursive: true });

  const rawHtml = readFileSync(join(WEB_SRC, "index.html"), "utf8");
  const cssCombined = CSS_ORDER.map((rel) => readFileSync(join(WEB_SRC, rel), "utf8")).join("\n");
  const jsModules = JS_BUNDLE_ORDER.map((rel) => {
    const src = readFileSync(join(WEB_SRC, rel), "utf8");
    return `/* --- ${rel} --- */\n${stripModuleSyntax(src)}`;
  }).join("\n\n");
  const jsBundle = `"use strict";\n(() => {\n${jsModules}\n})();\n`;

  const i18nEn = readFileSync(join(WEB_SRC, "i18n", "en.json"), "utf8").trim();
  const workerSrc = readFileSync(join(WEB_SRC, "src", "worker", "engine-worker.js"), "utf8").trim();
  const wasmB64 = readFileSync(ENGINE_WASM).toString("base64");
  const icon128B64 = readFileSync(join(ROOT, "src-tauri", "icons", "128x128.png")).toString("base64");

  const styleHash = sha256Base64(cssCombined);
  const scriptHash = sha256Base64(jsBundle);

  const singleCsp = [
    "default-src 'none'",
    `script-src 'sha256-${scriptHash}' 'wasm-unsafe-eval' blob:`,
    "worker-src blob:",
    `style-src 'sha256-${styleHash}'`,
    "img-src data:",
    "font-src 'none'",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  // Strip external stylesheet, manifest, icon, module script, and served CSP meta
  let outHtml = rawHtml
    .replace(/^\s*<meta\s+http-equiv="Content-Security-Policy"[^>]*>\r?\n/gm, "")
    .replace(/^\s*<link\s+rel="(?:manifest|icon|stylesheet)"[^>]*>\r?\n/gm, "")
    .replace(/^\s*<script\s+type="module"[^>]*><\/script>\r?\n/gm, "")
    .replace(/src="\.\/icons\/128x128\.png"/g, `src="data:image/png;base64,${icon128B64}"`);

  const headInject =
    `  <meta http-equiv="Content-Security-Policy" content="${singleCsp}">\n` +
    `  <style>${cssCombined}</style>\n`;

  outHtml = outHtml.replace("</head>", `${headInject}</head>`);

  const bodyInject =
    `<script id="pcalc-i18n-en" type="application/json">${escapeScriptData(i18nEn)}</script>\n` +
    `<script id="pcalc-worker-src" type="text/plain">${escapeScriptData(workerSrc)}</script>\n` +
    `<script id="pcalc-wasm-b64" type="application/octet-stream">${wasmB64}</script>\n` +
    `<script>${jsBundle}</script>\n`;

  outHtml = outHtml.replace("</body>", `${bodyInject}</body>`);
  writeFileSync(OUT_SINGLE_HTML, outHtml, "utf8");

  return {
    bytes: Buffer.byteLength(outHtml, "utf8"),
    styleHash,
    scriptHash,
  };
}

function main() {
  if (!existsSync(ENGINE_WASM)) {
    console.error("build-web FAIL: missing target/engine/engine.wasm — run `node scripts/build-wasm.mjs` first.");
    process.exit(1);
  }
  syncStaticI18nModule();
  const pwa = buildServedPwa();
  const single = buildSingleFileHtml();
  console.log(
    `build-web OK: emitted target/web/ (${pwa.assetCount} assets, cache=${pwa.cacheName}) and target/web-single/portable-calculator-tool.html (${single.bytes} B, style=sha256-${single.styleHash.slice(0, 12)}..., script=sha256-${single.scriptHash.slice(0, 12)}...).`
  );
}

main();
