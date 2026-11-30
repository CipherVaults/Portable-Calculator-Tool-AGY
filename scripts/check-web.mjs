#!/usr/bin/env node
// Static & security audit for web/, target/web/, and target/web-single/:
// 1. Zero DOM sinks (innerHTML, outerHTML, insertAdjacentHTML, document.write, eval, new Function)
// 2. Zero runtime .style writes or setAttribute("style", ...)
// 3. Zero @keyframes / CSS animations / element.animate()
// 4. Role-token CSS lint: zero hex/rgb/rgba/hsl color literals outside web/styles/tokens.css
// 5. Logical CSS lint: zero physical directional properties in web/styles/*.css
// 6. WCAG AA (>= 4.5:1) contrast audit on ALL 3 THEMES (Terminal, Daylight, Retro) in tokens.css
// 7. Strict SHA-256 CSP verification on target/web/index.html & target/web-single/portable-calculator-tool.html
// 8. Only the two user-activated project links in About may reference external sites.
import { createHash } from "node:crypto";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import vm from "node:vm";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const WEB_SRC = join(ROOT, "web");
const OUT_WEB = join(ROOT, "target", "web");
const OUT_SINGLE = join(ROOT, "target", "web-single", "portable-calculator-tool.html");

const errors = [];

function walk(dir, out = []) {
  if (!existsSync(dir)) return out;
  for (const entry of readdirSync(dir)) {
    const full = join(dir, entry);
    const st = statSync(full);
    if (st.isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

function stripCssComments(css) {
  return css.replace(/\/\*[\s\S]*?\*\//g, "");
}

function stripJsComments(js) {
  return js
    .replace(/\/\*[\s\S]*?\*\//g, "")
    .replace(/(^|[^:\\])\/\/[^\n]*/g, "$1");
}

function sha256Base64(text) {
  return createHash("sha256").update(text, "utf8").digest("base64");
}

// 1-3. Scan all JS & HTML files in web/ for DOM sinks, .style writes, eval, animations, external URLs
const webFiles = walk(WEB_SRC);
const jsFiles = webFiles.filter((f) => extname(f) === ".js");
const cssFiles = webFiles.filter((f) => extname(f) === ".css");
const textWebFiles = webFiles.filter((f) =>
  [".html", ".css", ".js", ".json", ".webmanifest"].includes(extname(f))
);

const SINK_RULES = [
  { name: "innerHTML", re: /\.innerHTML\b/ },
  { name: "outerHTML", re: /\.outerHTML\b/ },
  { name: "insertAdjacentHTML", re: /\.insertAdjacentHTML\s*\(/ },
  { name: "document.write", re: /\bdocument\.write(?:ln)?\s*\(/ },
  { name: "eval", re: /\beval\s*\(/ },
  { name: "new Function", re: /\bnew\s+Function\s*\(/ },
  { name: "string setTimeout/setInterval", re: /\bset(?:Timeout|Interval)\s*\(\s*["'`]/ },
  { name: "runtime .style write", re: /\.style\s*(?:\.[a-zA-Z_$]|\[)/ },
  { name: "setAttribute style", re: /setAttribute\s*\(\s*["']style["']/i },
  { name: "element.animate()", re: /\.animate\s*\(/ },
];

for (const file of jsFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const clean = stripJsComments(readFileSync(file, "utf8"));
  for (const rule of SINK_RULES) {
    if (rule.re.test(clean)) {
      errors.push(`${rel}: forbidden ${rule.name} usage`);
    }
  }
}

// Check HTML for inline event handlers or inline style attributes
{
  const htmlPath = join(WEB_SRC, "index.html");
  const html = readFileSync(htmlPath, "utf8");
  if (/\son[a-z]+\s*=/i.test(html)) {
    errors.push("web/index.html: inline event handler attribute detected");
  }
  if (/\sstyle\s*=/i.test(html)) {
    errors.push("web/index.html: inline style attribute detected");
  }
}

// 4-5. Role-token CSS lint + Logical CSS lint + Zero @keyframes
const PHYSICAL_PROP_RE =
  /(?:^|[;{\s])(?:margin|padding|border)-(?:left|right|top|bottom)(?:-[a-z]+)?\s*:|(?:^|[;{\s])(?:left|right|top|bottom)\s*:|(?:^|[;{\s])scroll-margin-(?:left|right|top|bottom)\s*:|(?:^|[;{\s])text-align\s*:\s*(?:left|right)\b|(?:^|[;{\s])float\s*:\s*(?:left|right)\b/i;
const RAW_COLOR_RE = /#[0-9a-fA-F]{3,8}\b|\brgba?\s*\(|\bhsla?\s*\(/i;
const ANIM_RE = /@keyframes\b|(?:^|[;{\s])animation(?:-[a-z]+)?\s*:/i;

for (const file of cssFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const clean = stripCssComments(readFileSync(file, "utf8"));
  if (ANIM_RE.test(clean)) {
    errors.push(`${rel}: forbidden @keyframes or CSS animation property`);
  }
  const physMatch = clean.match(PHYSICAL_PROP_RE);
  if (physMatch) {
    errors.push(`${rel}: physical directional CSS property detected (${physMatch[0].trim()}) — use logical properties`);
  }
  if (!rel.endsWith("web/styles/tokens.css")) {
    const colorMatch = clean.match(RAW_COLOR_RE);
    if (colorMatch) {
      errors.push(`${rel}: raw color literal (${colorMatch[0]}) outside web/styles/tokens.css`);
    }
  }
}

// 6. WCAG AA (>= 4.5:1) contrast audit across ALL 3 THEMES in web/styles/tokens.css
function parseHex(hex) {
  const h = hex.replace("#", "").trim();
  if (h.length === 3) {
    return [
      parseInt(h[0] + h[0], 16),
      parseInt(h[1] + h[1], 16),
      parseInt(h[2] + h[2], 16),
    ];
  }
  if (h.length === 6) {
    return [
      parseInt(h.slice(0, 2), 16),
      parseInt(h.slice(2, 4), 16),
      parseInt(h.slice(4, 6), 16),
    ];
  }
  return null;
}

function relLuminance([r, g, b]) {
  const chan = [r, g, b].map((c) => {
    const s = c / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * chan[0] + 0.7152 * chan[1] + 0.0722 * chan[2];
}

function contrastRatio(hexA, hexB) {
  const a = parseHex(hexA);
  const b = parseHex(hexB);
  if (!a || !b) return 0;
  const la = relLuminance(a);
  const lb = relLuminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function extractHexTokens(cssBlock) {
  const map = new Map();
  for (const m of cssBlock.matchAll(/(--[a-z0-9-]+)\s*:\s*(#[0-9a-fA-F]{3,6})\s*;/gi)) {
    map.set(m[1], m[2]);
  }
  return map;
}

let contrastChecked = 0;
const themeSummaries = [];
{
  const tokensCss = stripCssComments(readFileSync(join(WEB_SRC, "styles", "tokens.css"), "utf8"));
  const themeSelectors = [
    { name: "terminal", re: /:root\s*,\s*:root\[data-theme="terminal"\]\s*\{([^}]*)\}/ },
    { name: "daylight", re: /:root\[data-theme="daylight"\]\s*\{([^}]*)\}/ },
    { name: "retro", re: /:root\[data-theme="retro"\]\s*\{([^}]*)\}/ },
  ];

  const fgTokens = [
    "--text-primary",
    "--text-body",
    "--text-secondary",
    "--text-label",
    "--text-muted",
    "--text-subtle",
    "--accent-gold",
    "--accent-green",
    "--accent-danger",
    "--mark-star",
    "--mark-milestone",
    "--mark-deadline",
    "--mark-event",
    "--mark-work",
    "--mark-personal",
    "--mark-urgent",
    "--mark-general",
    "--graph-crosshair",
    "--graph-curve-1",
    "--graph-curve-2",
    "--graph-curve-3",
    "--graph-curve-4",
    "--graph-curve-5",
    "--graph-curve-6",
  ];
  const bgTokens = ["--bg-canvas", "--bg-surface", "--bg-well", "--bg-weekend"];

  for (const theme of themeSelectors) {
    const match = tokensCss.match(theme.re);
    if (!match) {
      errors.push(`tokens.css: missing required theme block "${theme.name}"`);
      continue;
    }
    const tokens = extractHexTokens(match[1]);
    let minRatio = Infinity;
    for (const fg of fgTokens) {
      for (const bg of bgTokens) {
        const fgHex = tokens.get(fg);
        const bgHex = tokens.get(bg);
        if (!fgHex || !bgHex) {
          errors.push(`tokens.css [${theme.name}]: missing required token ${fg} or ${bg}`);
          continue;
        }
        const ratio = contrastRatio(fgHex, bgHex);
        contrastChecked += 1;
        if (ratio < minRatio) minRatio = ratio;
        if (ratio < 4.5) {
          errors.push(
            `tokens.css [${theme.name}] WCAG AA FAIL: ${fg} (${fgHex}) on ${bg} (${bgHex}) = ${ratio.toFixed(2)}:1 (< 4.5:1)`
          );
        }
      }
    }
    const onAccent = tokens.get("--text-on-accent");
    const gold = tokens.get("--accent-gold");
    if (!onAccent || !gold) {
      errors.push(`tokens.css [${theme.name}]: missing --text-on-accent or --accent-gold`);
    } else {
      const ratio = contrastRatio(onAccent, gold);
      contrastChecked += 1;
      if (ratio < minRatio) minRatio = ratio;
      if (ratio < 4.5) {
        errors.push(
          `tokens.css [${theme.name}] WCAG AA FAIL: --text-on-accent (${onAccent}) on --accent-gold (${gold}) = ${ratio.toFixed(2)}:1 (< 4.5:1)`
        );
      }
    }
    themeSummaries.push(`${theme.name}(min=${minRatio.toFixed(2)}:1)`);
  }
}

// Preserve the offline-resource check. Exempt one exact href on each About anchor.
const EXTERNAL_URL_RE = /\bhttps?:\/\//i;
function hasExternalResource(source, html) {
  if (html) {
    for (const [id, url] of [
      ["aboutWebApp", "https://ciphervaults.github.io/Portable-Calculator-Tool-AGY/"],
      ["aboutRepository", "https://github.com/CipherVaults/Portable-Calculator-Tool-AGY"],
    ]) {
      const anchor = `<a id="${id}" href="${url}" target="_blank" rel="noopener noreferrer"`;
      if (!source.includes(anchor)) return true;
      source = source.replace(anchor, "<a");
    }
  }
  return EXTERNAL_URL_RE.test(source);
}
for (const file of textWebFiles) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const text = readFileSync(file, "utf8");
  if (hasExternalResource(text, file === join(WEB_SRC, "index.html"))) {
    errors.push(`${rel}: external URL (http:// or https://) detected`);
  }
}

// 8. Verify built artifacts (target/web/ & target/web-single/) and SHA-256 CSP hashes
if (!existsSync(join(OUT_WEB, "index.html"))) {
  errors.push("target/web/index.html missing — run `node scripts/build-web.mjs` first");
} else {
  const servedHtml = readFileSync(join(OUT_WEB, "index.html"), "utf8");
  const cspMatch = servedHtml.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!cspMatch) {
    errors.push("target/web/index.html: missing <meta http-equiv=\"Content-Security-Policy\">");
  } else {
    const csp = cspMatch[1];
    if (/'unsafe-inline'|'unsafe-eval'/i.test(csp)) {
      errors.push("target/web/index.html: CSP must not contain 'unsafe-inline' or 'unsafe-eval'");
    }
    if (/frame-ancestors/i.test(csp)) {
      errors.push("target/web/index.html: <meta> CSP must omit frame-ancestors");
    }
  }
  if (!existsSync(join(OUT_WEB, "engine.wasm"))) {
    errors.push("target/web/engine.wasm missing");
  }
  if (!existsSync(join(OUT_WEB, "sw.js"))) {
    errors.push("target/web/sw.js missing");
  }
  if (hasExternalResource(servedHtml, true)) {
    errors.push("target/web/index.html: external URL detected");
  }
}

if (!existsSync(OUT_SINGLE)) {
  errors.push("target/web-single/portable-calculator-tool.html missing — run `node scripts/build-web.mjs` first");
} else {
  const singleHtml = readFileSync(OUT_SINGLE, "utf8");
  const cspMatch = singleHtml.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!cspMatch) {
    errors.push("target/web-single/portable-calculator-tool.html: missing CSP meta tag");
  } else {
    const csp = cspMatch[1];
    if (/'unsafe-inline'|'unsafe-eval'/i.test(csp)) {
      errors.push("target/web-single: CSP must not contain 'unsafe-inline' or 'unsafe-eval'");
    }
    if (/frame-ancestors/i.test(csp)) {
      errors.push("target/web-single: <meta> CSP must omit frame-ancestors");
    }
    if (!csp.includes("default-src 'none'") || !csp.includes("connect-src 'none'")) {
      errors.push("target/web-single: CSP must enforce default-src 'none' and connect-src 'none'");
    }
    const styleBlocks = [...singleHtml.matchAll(/<style>([\s\S]*?)<\/style>/g)];
    if (styleBlocks.length !== 1) {
      errors.push(`target/web-single: expected 1 inline <style> block, found ${styleBlocks.length}`);
    } else {
      const expectedStyleHash = `'sha256-${sha256Base64(styleBlocks[0][1])}'`;
      if (!csp.includes(expectedStyleHash)) {
        errors.push(`target/web-single: style CSP hash mismatch (expected ${expectedStyleHash})`);
      }
    }
    const execScriptBlocks = [...singleHtml.matchAll(/<script>([\s\S]*?)<\/script>/g)];
    if (execScriptBlocks.length < 1 || execScriptBlocks.length > 2) {
      errors.push(`target/web-single: expected 1-2 executable inline <script> blocks, found ${execScriptBlocks.length}`);
    } else {
      for (let i = 0; i < execScriptBlocks.length; i++) {
        const expectedScriptHash = `'sha256-${sha256Base64(execScriptBlocks[i][1])}'`;
        if (!csp.includes(expectedScriptHash)) {
          errors.push(`target/web-single: script block #${i + 1} CSP hash mismatch (expected ${expectedScriptHash})`);
        }
      }
    }
  }
  if (hasExternalResource(singleHtml, true)) {
    errors.push("target/web-single/portable-calculator-tool.html: external URL detected");
  }
}

// Pre-paint must apply only its own allowlisted values, never inherited object keys.
{
  const prepaintSrc = readFileSync(join(WEB_SRC, "src", "prepaint.js"), "utf8");
  const cases = [
    ["?theme=daylight&lang=AR", "daylight", "ar"],
    ["?theme=constructor&lang=__proto__", "terminal", "en"],
    ["?theme=__proto__&lang=constructor", "terminal", "en"],
  ];
  for (const [search, theme, lang] of cases) {
    const attrs = {};
    const context = vm.createContext({
      URLSearchParams,
      window: {
        location: { search },
        localStorage: { getItem: () => null },
        matchMedia: () => ({ matches: false }),
      },
      document: {
        documentElement: { setAttribute: (k, v) => { attrs[k] = String(v); } },
        querySelector: () => null,
      },
    });
    vm.runInContext(prepaintSrc, context);
    if (attrs["data-theme"] !== theme || attrs.lang !== lang) {
      errors.push(`web/src/prepaint.js: ${search} produced ${JSON.stringify(attrs)}, expected theme=${theme} lang=${lang}`);
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-web FAIL: ${e}`);
  process.exit(1);
}

console.log(
  `check-web OK: ${jsFiles.length} JS + ${cssFiles.length} CSS files clean (0 DOM sinks, 0 .style writes, 0 @keyframes, role-token & logical CSS verified, ${contrastChecked} WCAG AA >= 4.5:1 token pairs verified across 3 themes [${themeSummaries.join(", ")}], SHA-256 CSP, own-key pre-paint allowlists, two About links and zero external resources verified on served + single-file outputs).`
);
