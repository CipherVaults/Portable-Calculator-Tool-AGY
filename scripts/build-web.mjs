#!/usr/bin/env node
// Builds:
// 1. Static zero-fetch ES bundle web/src/i18n-catalogs.js from all 12 web/i18n/*.json catalogs
// 2. Served PWA + Tauri frontendDist in target/web/ (with engine.wasm, icons, atomic SHA-256 sw.js)
// 3. Self-contained offline single-file HTML in target/web-single/portable-calculator-tool.html
//    with exact SHA-256 CSP hashes for inlined <style>, prepaint <script>, and app <script> (zero 'unsafe-inline').
import { createHash } from "node:crypto";
import {
  copyFileSync,
  existsSync,
  mkdirSync,
  readdirSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { Script } from "node:vm";
import { spawnSync } from "node:child_process";
import { languageMenu } from "../Documentation/manual-source/examples.mjs";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WEB_SRC = join(ROOT, "web");
const ENGINE_WASM = join(ROOT, "target", "engine", "engine.wasm");
const OUT_WEB = join(ROOT, "target", "web");
const OUT_SINGLE_DIR = join(ROOT, "target", "web-single");
const OUT_SINGLE_HTML = join(OUT_SINGLE_DIR, "portable-calculator-tool.html");

export const BUILTIN_LOCALES = languageMenu.map(([locale]) => locale);

const CSS_ORDER = [
  "styles/tokens.css",
  "styles/launch.css",
  "styles/base.css",
  "styles/shell.css",
  "styles/components.css",
  "styles/tools.css",
  "styles/scientific.css",
  "styles/instruments.css",
  "styles/retro-win95.css",
  "styles/instrument-graph.css",
  "styles/lcd.css",
  "styles/platform.css",
];

// Shared evaluation order for the served app, desktop and single-file HTML.
const JS_BUNDLE_ORDER = [
  "src/i18n-catalogs.js",
  "src/i18n.js",
  "src/locale-number.js",
  "src/launcher-icon.js",
  "src/theme.js",
  "src/a11y-prefs.js",
  "src/icons.js",
  "src/focus-profiles.js",
  "src/dom.js",
  "src/desktop-session.js",
  "src/history-dock.js",
  "src/tools/history-request.js",
  "src/tools/distribution-data.js",
  "src/tools/distribution-catalog.js",
  "src/tools/catalog-units.js",
  "src/tools/catalog-history.js",
  "src/tools/catalog-operators.js",
  "src/tools/instrument-directory.js",
  "src/storage-core.js",
  "src/import-reasons.js",
  "src/storage-tx.js",
  "src/platform-capabilities.js",
  "src/base64.js",
  "src/key-samples.js",
  "src/key-sound.js",
  "src/storage.js",
  "src/diagnostics.js",
  "src/diagnostics-ui.js",
  "src/engine.js",
  "src/marks.js",
  "src/shortcuts.js",
  "src/notes-ui.js",
  "src/tools/date-presentation.js",
  "src/calendar-ui.js",
  "src/specimen.js",
  "src/tools/standard.js",
  "src/tools/textbook.js",
  "src/tools/vector-exact.js",
  "src/tools/graph-answers.js",
  "src/tools/scientific-errors.js",
  "src/tools/display-rounding.js",
  "src/tools/scientific-catalog.js",
  "src/tools/distribution-functions.js",
  "src/tools/exact-answers.js",
  "src/tools/complex-answer.js",
  "src/tools/instrument-glyphs.js",
  "src/tools/instrument-hardware.js",
  "src/tools/math-document.js",
  "src/tools/worksheet-graphs.js",
  "src/tools/base-entry.js",
  "src/tools/lcd-apps.js",
  "src/tools/quartile-method.js",
  "src/tools/instrument-settings.js",
  "src/tools/plot-preferences.js",
  "src/tools/function-recall.js",
  "src/tools/instrument-session.js",
  "src/tools/graph-sketch.js",
  "src/tools/graph-zoom.js",
  "src/tools/trace-labels.js",
  "src/tools/graph-coefficients.js",
  "src/tools/graph-notation.js",
  "src/tools/graph-correction.js",
  "src/tools/dynamic-graph.js",
  "src/tools/instrument-graph.js",
  "src/tools/matrix-entry.js",
  "src/tools/scientific-coefficients.js",
  "src/tools/matrix-shape.js",
  "src/tools/matrix-kept.js",
  "src/tools/scientific-panels.js",
  "src/tools/worksheet-arrays.js",
  "src/tools/worksheet.js",
  "src/tools/worksheet-view.js",
  "src/tools/lcd-worksheet.js",
  "src/tools/database.js",
  "src/tools/financial.js",
  "src/tools/prob-data.js",
  "src/tools/prob-sim.js",
  "src/tools/graph3d-render.js",
  "src/tools/graph3d.js",
  "src/tools/geometry-canvas.js",
  "src/tools/geometry.js",
  "src/tools/stat-lists.js",
  "src/tools/stat-plot.js",
  "src/tools/stat-lab.js",
  "src/tools/scientific.js",
  "src/tools/programmer.js",
  "src/tools/units.js",
  "src/tools/graphing.js",
  "src/tools/date.js",
  "src/tools/percent.js",
  "src/palette.js",
  "src/modals.js",
  "src/mini-windows.js",
  "src/mini-migration.js",
  "src/main.js",
];

function syncStaticI18nCatalogsModule() {
  const catalogs = {};
  for (const loc of BUILTIN_LOCALES) {
    const srcPath = join(WEB_SRC, "i18n", `${loc}.json`);
    if (!existsSync(srcPath)) {
      throw new Error(`Missing locale catalog: web/i18n/${loc}.json`);
    }
    catalogs[loc] = JSON.parse(readFileSync(srcPath, "utf8"));
  }
  const content =
    "/* AUTO-GENERATED from web/i18n/*.json (12 locales) by scripts/build-web.mjs — DO NOT EDIT DIRECTLY */\n" +
    "export const SUPPORTED_LOCALES = Object.freeze(" +
    JSON.stringify(BUILTIN_LOCALES) +
    ");\n" +
    "export const I18N_CATALOGS = Object.freeze({\n" +
    BUILTIN_LOCALES.map((loc) => `  ${JSON.stringify(loc)}: Object.freeze(${JSON.stringify(catalogs[loc])})`).join(",\n") +
    "\n});\n";

  const dst = join(WEB_SRC, "src", "i18n-catalogs.js");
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
    if (rel === "sw.template.js" || CSS_ORDER.includes(rel)) continue;
    if (JS_BUNDLE_ORDER.includes(rel) && rel !== "src/key-samples.js") continue;
    const dst = join(dstDir, rel
      .replace(/^src\/install-icons\/([^/]+)$/, "icons/obsidian/$1")
      .replace(/^src\/install-icons\//, "icons/"));
    mkdirSync(dirname(dst), { recursive: true });
    copyFileSync(file, dst);
  }
}

function stripModuleSyntax(code) {
  // This concatenator keeps the original declarations. A renamed, default
  // or namespace import would leave an unbound name in the single-file app.
  let out = code.replace(/^import\s+([\s\S]*?)\s+from\s+["'][^"']+["'];?\r?\n?/gm, (_, names) => {
    if (!/^\{[\w$,\s]*\}$/.test(names) || /\bas\b/.test(names)) {
      throw new Error("Standalone build requires named imports without aliases: " + names.trim());
    }
    return "";
  });
  out = out.replace(/^export\s+(async\s+function|function|const|let|class)\b/gm, "$1");
  return out.trim();
}

// The storage worker runs the same transactions as the page.
function packageStorageWorker() {
  const parts = ["src/tools/distribution-data.js", "src/tools/distribution-catalog.js", "src/tools/catalog-units.js", "src/tools/catalog-history.js", "src/storage-core.js",
    "src/storage-tx.js", "src/worker/storage-worker.js"];
  const code = '"use strict";\n' + parts.map((rel) =>
    `/* --- ${rel} --- */\n${stripModuleSyntax(readFileSync(join(WEB_SRC, rel), "utf8"))}`).join("\n\n") + "\n";
  // The concatenator removes imports. Check startup as well as syntax so
  // a missing dependency cannot silently send every import to the page.
  const worker = new Script(code, { filename: "storage-worker.js", displayErrors: false });
  const self = {};
  worker.runInNewContext({ self, TextEncoder }, { timeout: 5000 });
  if (typeof self.onmessage !== "function") throw Error("Storage worker did not start.");
  return code;
}

function escapeScriptData(text) {
  return text.replace(/<\/script/gi, "<\\/script");
}

// A support reference for the packaged sources. No machine paths, wall
// clock or local Git metadata. The release checksums still identify binaries.
function diagnosticBuild(html) {
  const digest = createHash("sha256").update(html);
  const sources = ["scripts/build-web.mjs", "Cargo.lock", "src-tauri/tauri.conf.json", "src-tauri/Cargo.toml", "web/sw.template.js"];
  for (const dir of ["src-tauri/src", "crates/pcalc-store/src"]) {
    for (const file of walkFiles(join(ROOT, dir))) {
      if (file.endsWith(".rs") || file.endsWith(".js")) sources.push(relative(ROOT, file).replace(/\\/g, "/"));
    }
  }
  for (const name of sources.sort()) digest.update(name + ":" + sha256Hex(readFileSync(join(ROOT, name))) + "\n");
  return digest.digest("hex").slice(0, 16);
}
function stampBuild(html, stamp, engineIntegrity = "") {
  const tag = '<meta name="pct-build" content="development">';
  if (html.split(tag).length !== 2) throw new Error("Missing diagnostic build label");
  const engine = engineIntegrity ? '\n  <meta name="pct-engine" content="' + engineIntegrity + '">' : "";
  return html.replace(tag, '<meta name="pct-build" content="' + stamp + '">' + engine);
}

function buildServedPwa(stamp, served, manualHtml) {
  rmSync(OUT_WEB, { recursive: true, force: true });
  mkdirSync(OUT_WEB, { recursive: true });

  copyDirClean(WEB_SRC, OUT_WEB);
  writeFileSync(join(OUT_WEB, "manual", "index.html"), manualHtml);
  const index = join(OUT_WEB, "index.html");
  const integrity = "sha256-" + sha256Base64(readFileSync(ENGINE_WASM));
  writeFileSync(index, stampBuild(served.html, stamp, integrity));
  writeFileSync(join(OUT_WEB, "src", "main.js"), served.js);
  writeFileSync(join(OUT_WEB, "src", "worker", "storage-worker.js"), packageStorageWorker());
  mkdirSync(join(OUT_WEB, "styles"), { recursive: true });
  writeFileSync(join(OUT_WEB, "styles", "launch.css"), served.launchCss);
  writeFileSync(join(OUT_WEB, "styles", "app.css"), served.css);

  // Copy engine.wasm
  copyFileSync(ENGINE_WASM, join(OUT_WEB, "engine.wasm"));

  // The calculator finish is independent of the app and launcher marks.
  const iconsDir = join(OUT_WEB, "icons");
  mkdirSync(iconsDir, { recursive: true });
  for (const name of ["obsidian", "daylight", "retro"]) {
    const file = "icon-" + name + ".svg";
    copyFileSync(join(ROOT, "assets", file), join(iconsDir, file));
  }
  // A change of artwork is still the same app. Keep the existing relative
  // identity and scope so subdirectory deployments retain the user's data.
  const manifest = JSON.parse(readFileSync(join(OUT_WEB, "manifest.webmanifest"), "utf8"));
  // A fixed light icon in a dark workspace must still launch on a dark surface.
  const surfaces = { obsidian: "#0E0F12", daylight: "#F4F1EA", retro: "#C0C0C0" };
  for (const finish of Object.keys(surfaces)) for (const [surface, color] of Object.entries(surfaces)) {
    const id = finish === surface ? finish : finish + "-on-" + surface;
    const file = id === "obsidian" ? "manifest.webmanifest" : "manifest-" + id + ".webmanifest";
    const icon = (src, size, purpose) => ({
      src: "./icons/" + finish + "/" + src, sizes: size + "x" + size, type: "image/png", purpose,
    });
    const variant = {
      // Without an explicit id the browser uses the resolved start URL.
      // A relative id like "./" instead identifies the entire hosting origin.
      ...manifest, background_color: color, theme_color: color,
      icons: [icon("192x192.png", 192, "any"), icon("512x512.png", 512, "any"),
        icon("maskable-192.png", 192, "maskable"), icon("maskable-512.png", 512, "maskable")],
    };
    writeFileSync(join(OUT_WEB, file), JSON.stringify(variant, null, 2) + "\n");
  }

  // Compute deterministic SHA-256 asset list for Service Worker
  const files = walkFiles(OUT_WEB)
    .map((f) => relative(OUT_WEB, f).replace(/\\/g, "/"))
    .sort();

  const manifestEntries = {};
  const combined = createHash("sha256");
  const swTemplate = readFileSync(join(WEB_SRC, "sw.template.js"), "utf8");
  combined.update("sw.template.js:" + sha256Hex(Buffer.from(swTemplate, "utf8")) + "\n");
  const swAssets = [];
  for (const rel of files) {
    const buf = readFileSync(join(OUT_WEB, rel));
    const digest = sha256Hex(buf);
    manifestEntries[rel] = { sha256: digest, bytes: buf.length };
    combined.update(rel + ":" + digest + "\n");
    swAssets.push(["./" + rel, Buffer.from(digest, "hex").toString("base64")]);
  }
  const cacheVersion = combined.digest("hex").slice(0, 12);
  const cacheName = `pcalc-${cacheVersion}`;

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

  return { cacheName, assetCount: buildManifest.assetCount };
}

// Each served module has its own scope. The standalone app shares one,
// so two individually valid modules can make the complete file invalid.
// Parse the final scripts without executing any browser code.
function checkInlineScript(source, name) {
  if (/<\/script[\s/>]/i.test(source)) throw new Error(name + " closes its script element early");
  new Script(source, { filename: name, displayErrors: false });
}

// Resolve only the fixed, local instrument maps. A portable file must never
// depend on its original directory or the presence of a network.
function inlineInstrumentMaps(css) {
  const used = new Set();
  const result = css.replace(/url\("\.\.\/materials\/(agy-(?:obsidian|daylight|retro)-(?:shell|caps)\.webp)"\)/g,
    (_, name) => {
      const bytes = readFileSync(join(WEB_SRC, "materials", name));
      if (bytes.toString("ascii", 0, 4) !== "RIFF" || bytes.toString("ascii", 8, 12) !== "WEBP")
        throw new Error("Invalid instrument map " + name);
      used.add(name);
      return 'url("data:image/webp;base64,' + bytes.toString("base64") + '")';
    });
  if (used.size !== 6 || result.includes("../materials/")) throw new Error("Incomplete instrument finish");
  return result;
}

function packageModules(standalone) {
  const order = JS_BUNDLE_ORDER.filter(rel => standalone || rel !== "src/key-samples.js");
  return order.map((rel) => {
    let src = readFileSync(join(WEB_SRC, rel), "utf8");
    if (standalone && rel === "src/key-sound.js") {
      // The served calculator imports this bank only when sound is enabled.
      // The standalone page already includes it and must work with no server.
      const loader = 'import("./key-samples.js").then(module => module.PCT_KEY_BANKS)';
      if (!src.includes(loader)) throw new Error("Missing key sample import in standalone build");
      src = src.replace(loader, "Promise.resolve(PCT_KEY_BANKS)");
    }
    return `/* --- ${rel} --- */\n${stripModuleSyntax(src)}`;
  }).join("\n\n");
}

function appMark(file) {
  return "data:image/svg+xml;base64," + readFileSync(join(ROOT, "assets", file)).toString("base64");
}

function launchMarks() {
  return ["obsidian", "daylight", "retro"]
    .map(k => ' data-' + k + '="' + appMark("icon-" + k + ".svg") + '"').join("");
}

// Even the first script and stylesheet can be held up on a slow link.
// This self-contained image can paint while the HTML parser waits for
// either one. Its short delay is local to the image, so a quick
// launch stays quiet. No inline script, event handler or CSS is needed.
function initialProgress(tokens) {
  const ink = name => {
    const value = tokens.split("--" + name + ":")[1]?.trim().split(";")[0];
    if (!/^#[0-9a-f]{6}$/i.test(value)) throw new Error("Missing initial color " + name);
    return value;
  };
  const logo = readFileSync(join(ROOT, "assets", "icon-obsidian.svg"), "utf8");
  const icon = logo.replace('width="1024" height="1024"', 'x="126" y="24" width="68" height="68"');
  if (icon === logo) throw new Error("Unexpected launch mark dimensions");
  const diagram = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 320 190">
  <g visibility="hidden">
    <set attributeName="visibility" to="visible" begin="0.12s" fill="freeze"/>
    <rect x="1" y="1" width="318" height="188" rx="20" fill="${ink("bg-surface")}" stroke="${ink("bg-surface-hover")}"/>
    ${icon}
    <text x="160" y="123" text-anchor="middle" font-family="system-ui" font-size="18" font-weight="bold"
      fill="${ink("text-primary")}">Portable Calculator Tool</text>
    <rect x="29" y="148" width="262" height="8" rx="3" stroke="${ink("text-subtle")}" fill="${ink("bg-well")}"/>
    <rect x="30" y="149" width="22" height="6" rx="2" fill="${ink("accent-gold")}"/>
  </g>
</svg>`;
  const image = Buffer.from(diagram).toString("base64");
  return `<svg id="pctFirstWait" width="100%" height="91vh" role="group" aria-label="Portable Calculator Tool">
  <image role="progressbar" aria-label="PCT" x="50%" y="50%" width="300" height="178" transform="translate(-150 -89)" href="data:image/svg+xml;base64,${image}"/>
  <foreignObject x="50%" y="50%" width="294" height="116" transform="translate(-147 101)" font-family="system-ui" font-size="14">
    <div align="center"></div>
  </foreignObject>
  <g data-script-retry visibility="hidden">
    <set attributeName="visibility" to="visible" begin="12s" fill="freeze"/>
    <a href="" aria-label="Reload Portable Calculator Tool">
      <rect x="50%" y="50%" transform="translate(-96 100)" width="192" height="44" rx="7" fill="${ink("bg-surface")}" stroke="${ink("text-subtle")}"/>
      <text x="50%" y="50%" transform="translate(0 128)" font-family="system-ui" font-size="16" font-weight="bold" text-anchor="middle" fill="${ink("text-primary")}">Reload PCT</text>
    </a>
  </g>
</svg>`;
}

// A cancelled dependency anywhere in an ES module graph can prevent the entry
// point from running, before storage or diagnostics have even started. Load
// the startup palette first, then let the program and workspace styles
// load in parallel. The optional sound bank and Worker stay lazy.
function prepareServedApp() {
  const src = readFileSync(join(WEB_SRC, "index.html"), "utf8");
  const links = CSS_ORDER.map(file => '  <link rel="stylesheet" href="./' + file + '">').join("\n");
  if (src.split(links).length !== 2) throw new Error("Served styles and portable style order differ");
  const boot = '  <script src="./src/prepaint.js"></script>';
  const module = '  <script type="module" src="./src/main.js"></script>';
  const head = [boot, links, module, "</head>", "<body>"].join("\n");
  if (src.split(head).length !== 2) throw new Error("Served bootstrap tags changed");
  const tokens = readFileSync(join(WEB_SRC, "styles/tokens.css"), "utf8");
  const html = src.replace('<html lang="en">', '<html lang="en" data-settings-pending>').replace(head, [
    '  <link rel="preload" as="script" href="./src/prepaint.js">',
    '  <link rel="preload" as="style" href="./styles/launch.css">',
    "</head>", "<body>", initialProgress(tokens),
    '  <script data-split-styles src="./src/prepaint.js"' + launchMarks() + '></script>',
    '  <link rel="stylesheet" href="./styles/launch.css">',
    '  <link rel="stylesheet" data-workspace-style media="print" href="./styles/app.css">',
    module,
    // Keep every control out of view and the tab order even if both the
    // bootstrap and its stylesheet are unavailable.
    '<div id="pctPendingShell" hidden inert>',
  ].join("\n")).replace("</body>", "</div>\n</body>");
  const readCss = file => readFileSync(join(WEB_SRC, file), "utf8");
  const launchCss = CSS_ORDER.slice(0, 3).map(readCss).join("\n");
  const css = CSS_ORDER.slice(3).map(readCss).join("\n");
  const modules = packageModules(false);
  // Retain the existing read/engine API for consumers of the running app.
  // Importing a second copy of storage or the engine would test different state.
  const js = modules + "\nexport { engineCall, restartEngineWorker, t, localizeDigits, getLocaleMeta, " +
    "getDigitsMode, loadHistoryEntries };\n";
  // The served app is one ES module. A classic script parser accepts
  // duplicate top-level function names that prevent browsers from booting.
  // Include the generated exports. Parse from stdin without executing code.
  const checked = spawnSync(process.execPath, ["--input-type=module", "--check"], {
    input: js, encoding: "utf8", maxBuffer: 4 * 1024 * 1024,
  });
  if (checked.error) throw checked.error;
  if (checked.status !== 0) throw Error("Invalid served module. " + checked.stderr.slice(0, 1200));
  return { html, js, css, launchCss };
}

// All packaged formats contain the entire illustrated manual. Keep shared
// element shapes as inert HTML templates. Each language can only clone one of those
// elements, step back to its parent, or append plain text. No markup parser
// runs on strings in the application.
function packManual(body) {
  const shapes = new Map(), langs = [];
  let index;
  const contents = body.replace(/<template data-reader-source="([\w-]+)">([\s\S]*?)<\/template>/g,
    (_, lang, pane) => {
      const steps = [], stack = [], slugs = [];
      langs.push(lang);
      if (/<(?!\/?[a-z])|<[^>]*</.test(pane)) throw new Error("Malformed reader markup");
      for (const [part] of pane.matchAll(/<[^>]*>|[^<]+/g)) {
        if (!part.startsWith("<")) {
          // Templates decode entities as the browser reads them. Quotes
          // inside a string must stay escaped until the selected language is read.
          if (/&(?!amp;|lt;|gt;|#39;|quot;)/.test(part)) throw new Error("Unrecognized reader entity");
          steps.push(part);
          continue;
        }
        if (part.startsWith("</")) {
          if (part !== "</" + stack.pop() + ">") throw new Error("Unbalanced reader tag " + part);
          steps.push(-1);
          continue;
        }
        const tag = /^<([a-z0-9]+)(?:\s|\/?>)/.exec(part)?.[1];
        if (!tag || /^(script|style|template|textarea|iframe|object)$/.test(tag)) {
          throw new Error("Unexpected reader element " + tag);
        }
        if (tag === "article") slugs.push(/\bdata-id="([a-z0-9-]+)"/.exec(part)?.[1]);
        const leaf = part.endsWith("/>") || ["img", "br", "input"].includes(tag);
        let shape = part + (leaf ? "" : "</" + tag + ">");
        if (stack.includes("svg")) shape = "<svg>" + shape + "</svg>";
        if (!shapes.has(shape)) shapes.set(shape, shapes.size);
        steps.push(shapes.get(shape));
        if (leaf) steps.push(-1);
        else stack.push(tag);
      }
      if (stack.length || !slugs.length || slugs.some(k => !k)) throw new Error("Incomplete reader for " + lang);
      const list = slugs.join(" ");
      index ??= list;
      if (index !== list) throw new Error("Inconsistent reader index for " + lang);
      const text = JSON.stringify(steps).replaceAll("&quot;", "\\u0022");
      return '<template data-reader-source="' + lang + '">' + text + '</template>';
    });
  if (langs.join() !== BUILTIN_LOCALES.join() || !body.includes('<div class="reader-live"></div>')) throw new Error("Missing embedded language");
  const prototypes = Array.from(shapes.keys(), html => "<template>" + html + "</template>").join("");
  return contents.replace('<div class="reader-live"></div>', match =>
    match + '<template data-reader-forms="' + index + '" data-form-count="' + shapes.size + '">' +
      prototypes + '</template>');
}

function prepareSingleFileHtml(manualBody) {
  const rawHtml = readFileSync(join(WEB_SRC, "index.html"), "utf8");
  const cssCombined = inlineInstrumentMaps([...CSS_ORDER, "manual/manual.css"]
    .map((rel) => readFileSync(join(WEB_SRC, rel), "utf8")).join("\n"));
  const prepaintSrc = readFileSync(join(WEB_SRC, "src", "prepaint.js"), "utf8").trim();
  const jsModules = packageModules(true);
  const manualJs = readFileSync(join(WEB_SRC, "manual/manual.js"), "utf8");
  const jsBundle = `"use strict";\n${manualJs}\n(() => {\n${jsModules}\n})();\n`;

  const workerSrc = readFileSync(join(WEB_SRC, "src", "worker", "engine-worker.js"), "utf8").trim();
  checkInlineScript(prepaintSrc, "standalone-prepaint.js");
  checkInlineScript(jsBundle, "standalone-app.js");
  new Script(workerSrc, { filename: "standalone-worker.js", displayErrors: false });
  const wasmB64 = readFileSync(ENGINE_WASM).toString("base64");

  const styleHash = sha256Base64(cssCombined);
  const prepaintHash = sha256Base64(prepaintSrc);
  const scriptHash = sha256Base64(jsBundle);

  const singleCsp = [
    "default-src 'none'",
    `script-src 'sha256-${prepaintHash}' 'sha256-${scriptHash}' 'wasm-unsafe-eval' blob:`,
    "worker-src blob:",
    `style-src 'sha256-${styleHash}'`,
    "img-src data:",
    "font-src 'none'",
    "connect-src 'none'",
    "object-src 'none'",
    "base-uri 'none'",
    "form-action 'none'",
  ].join("; ");

  // Strip external stylesheet, manifest, icon, prepaint script, module script, and served CSP meta
  let outHtml = rawHtml
    .replace(/^\s*<meta\s+http-equiv="Content-Security-Policy"[^>]*>\r?\n/gm, "")
    .replace(/^\s*<link\s+rel="(?:manifest|icon|apple-touch-icon|stylesheet)"[^>]*>\r?\n/gm, "")
    .replace(/^\s*<script\s+src="\.\/src\/prepaint\.js"><\/script>\r?\n/gm, "")
    .replace(/^\s*<script\s+type="module"[^>]*><\/script>\r?\n/gm, "")
    .replace(/\.\/icons\/(icon-(?:obsidian|daylight|retro)\.svg)/g, (_, file) => appMark(file));

  const headInject =
    `  <meta http-equiv="Content-Security-Policy" content="${singleCsp}">\n` +
    '  <link rel="icon" type="image/svg+xml" data-launcher href="' + appMark("icon-obsidian.svg") + '"' +
    launchMarks() + '>\n' +
    `  <script>${prepaintSrc}</script>\n` +
    `  <style>${cssCombined}</style>\n`;

  outHtml = outHtml.replace("</head>", () => `${headInject}</head>`);

  const bodyInject =
    `<template id="pcalc-manual-template">${manualBody}</template>\n` +
    `<script id="pcalc-worker-src" type="text/plain">${escapeScriptData(workerSrc)}</script>\n` +
    `<script id="pcalc-storage-worker-src" type="text/plain">${escapeScriptData(packageStorageWorker())}</script>\n` +
    `<script id="pcalc-wasm-b64" type="application/octet-stream">${wasmB64}</script>\n` +
    `<script>${jsBundle}</script>\n`;

  outHtml = outHtml.replace("</body>", () => `${bodyInject}</body>`);
  return {
    html: outHtml,
    bytes: Buffer.byteLength(outHtml, "utf8"),
    styleHash,
    prepaintHash,
    scriptHash,
  };
}

function main() {
  if (!existsSync(ENGINE_WASM)) {
    console.error("build-web FAIL: missing target/engine/engine.wasm — run `node scripts/build-wasm.mjs` first.");
    process.exit(1);
  }
  syncStaticI18nCatalogsModule();
  // The manual has its own publisher. Embed its checked-in reader without
  // rewriting that source as a side effect of packaging the calculator.
  const manualHtml = readFileSync(join(WEB_SRC, "manual", "index.html"), "utf8");
  const body = /<body class="manual-page">\s*([\s\S]+?)\s*<\/body>/.exec(manualHtml)?.[1];
  if (!body) throw new Error("Missing published manual reader");
  // Keep the original as an independent reference. Package the same
  // template catalog in the separate reader and the all-in-one HTML.
  const packed = packManual(body);
  const standalone = manualHtml.replace(body, () => packed);
  // A syntax error must leave both previously built outputs available.
  const served = prepareServedApp();
  const single = prepareSingleFileHtml(packed);
  const stamp = diagnosticBuild(single.html);
  single.html = stampBuild(single.html, stamp);
  single.bytes = Buffer.byteLength(single.html);
  const pwa = buildServedPwa(stamp, served, standalone);
  rmSync(OUT_SINGLE_DIR, { recursive: true, force: true });
  mkdirSync(OUT_SINGLE_DIR, { recursive: true });
  writeFileSync(OUT_SINGLE_HTML, single.html, "utf8");
  console.log(
    `build-web OK: synced 12-locale static i18n-catalogs.js, emitted target/web/ (${pwa.assetCount} assets, cache=${pwa.cacheName}) and target/web-single/portable-calculator-tool.html (${single.bytes} B, style=sha256-${single.styleHash.slice(0, 12)}..., prepaint=sha256-${single.prepaintHash.slice(0, 12)}..., script=sha256-${single.scriptHash.slice(0, 12)}...).`
  );
}

const isMain = process.argv[1] && realpathSync(resolve(process.argv[1])) === realpathSync(fileURLToPath(import.meta.url));
if (isMain) {
  main();
}
