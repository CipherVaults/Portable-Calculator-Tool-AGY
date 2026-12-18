#!/usr/bin/env node
// Static & security audit for web/, target/web/, and target/web-single/:
// 1. Zero DOM sinks (innerHTML, outerHTML, insertAdjacentHTML, document.write, eval, new Function)
// 2. Zero runtime .style writes or setAttribute("style", ...)
// 3. Zero @keyframes / CSS animations / element.animate()
// 4. Role-token CSS lint: zero hex/rgb/rgba/hsl color literals outside web/styles/tokens.css
// 5. Logical CSS lint: zero physical directional properties in web/styles/*.css
// 6. WCAG AA (>= 4.5:1) contrast audit on ALL 3 THEMES (Terminal, Daylight, Retro) in tokens.css,
//    plus WCAG AAA (>= 7:1) on every text/control pair of each theme's data-contrast="more" block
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
for (const htmlPath of webFiles.filter(file => extname(file) === ".html")) {
  const html = readFileSync(htmlPath, "utf8");
  const rel = relative(ROOT, htmlPath);
  if (/\son[a-z]+\s*=/i.test(html)) {
    errors.push(rel + ": inline event handler attribute detected");
  }
  if (/\sstyle\s*=/i.test(html)) {
    errors.push(rel + ": inline style attribute detected");
  }
  if (htmlPath === join(WEB_SRC, "manual", "index.html")) {
    const policy = html.match(/http-equiv="Content-Security-Policy" content="([^"]+)"/)?.[1] || "";
    for (const tag of ["script", "style"]) {
      const blocks = [...html.matchAll(new RegExp("<" + tag + ">([\\s\\S]*?)</" + tag + ">", "g"))];
      if (blocks.length !== 1 || !policy.includes(tag + "-src 'sha256-" + sha256Base64(blocks[0]?.[1] || "") + "'")) {
        errors.push(rel + ": standalone " + tag + " hash mismatch");
      }
    }
    const mark = readFileSync(join(ROOT, "assets", "icon-obsidian.svg")).toString("base64");
    const icon = html.slice(0, html.indexOf("<script>")).match(/<link rel="icon" [^>]*href="([^"]+)"/);
    if (icon?.[1] !== "data:image/svg+xml;base64," + mark || !policy.split("; ").includes("img-src data:")) {
      errors.push(rel + ": expected the packaged manual icon before startup and data-only images");
    }
    if (!policy.includes("connect-src 'none'") || policy.includes("'unsafe-inline'")) {
      errors.push(rel + ": manual CSP permits unexpected resources");
    }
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
let aaaChecked = 0;
const themeSummaries = [];
const aaaSummaries = [];
// Resolve the finite selectors used by the registered instrument. A cap or printed
// legend can sit on a gradient; compare its ink to every opaque stop of that role.
function checkInstrumentContrast(css) {
  const blocks=new Map();
  for(const [,selectors,body] of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)){
    const declared=Array.from(body.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g),m=>[m[1],m[2].trim()]);
    for(const selector of selectors.split(",").map(s=>s.trim())){
      blocks.set(selector,new Map([...(blocks.get(selector)||[]),...declared]));
    }
  }
  function tokens(selectors){return new Map(selectors.flatMap(s=>Array.from(blocks.get(s)||[])));}
  const textPairs=[
    ["face-silk","face-base"],["face-teal-ink","face-base"],["face-amber-ink","face-base"],
    ["face-brand","face-glass"],["face-imprint","face-glass"],["face-ink","face-cap"],
    ["face-light-ink","face-ok"],["face-ink","face-exe"],
    ["face-light-ink","face-graphite"],["face-ink","face-alpha"],["face-ink","face-shift"],["face-ink","face-off"],
    ["face-strip-ink","face-strip"],["face-screen-ink","face-screen"],["lcd-active-ink","lcd-active-bg"],
    ["face-screen-ink","lcd-active-bg"],["lcd-error-ink","face-screen"],["hw-lcd-accent","face-screen"],
  ];
  const tally={AA:{n:0,min:Infinity},AAA:{n:0,min:Infinity},graphics:{n:0,min:Infinity}};
  function pair(palette,fg,bg,kind,state) {
    const ink=palette.get("--"+fg), fill=palette.get("--"+bg);
    const stops=fill?.match(/#[\da-f]{6}\b/gi)||[];
    if(!ink || !/^#[\da-f]{6}$/i.test(ink)||!stops.length){
      errors.push("Missing instrument color role "+state+" "+fg+" / "+bg);return;
    }
    const target=kind==="AA"?4.5:kind==="AAA"?7:3;
    for(const stop of stops){
      const ratio=contrastRatio(ink,stop);
      tally[kind].min=Math.min(tally[kind].min,ratio);tally[kind].n++;
      if(ratio<target)errors.push("Instrument "+state+" "+fg+" on "+bg+" "+stop+" = "+ratio.toFixed(3)+":1 (< "+target+":1)");
    }
  }
  for(const theme of ["terminal","daylight","retro"])for(const high of [false,true]){
    const mode=high?"AAA":"AA", themeSel=':root[data-theme="'+theme+'"]', hc='[data-contrast="more"]';
    const base=[":root",themeSel,...(high?[":root"+hc,themeSel+hc]:[])];
    const graph=tokens(base);
    const graphName=high?"graph-":"graph-paper-",bg=high?"bg-well":"graph-paper-bg";
    pair(graph,high?"text-muted":"graph-paper-text",bg,mode,theme);
    for(let i=1;i<=6;i++)pair(graph,graphName+"curve-"+i,bg,i<=3?mode:"graphics",theme);
    for(const name of ["obsidian","daylight","retro"]){
      const scope=" .sci-hw-scope", finish=':root[data-sci-finish="'+name+'"]';
      // The enclosure is independent of the workspace in all nine pairings.
      const palette=tokens([...base,scope.trim(),
        ...(high?[":root"+hc+scope]:[]),
        finish+scope, ...(high?[finish+hc+scope]:[])]);
      const state=theme+" "+name+" "+mode;
      for(const [fg,back] of textPairs)pair(palette,fg,back,mode,state);
      for(const fg of ["face-silk","face-teal-ink","face-amber-ink"])pair(palette,fg,"face-coat",mode,state);
      pair(palette,"face-focus","face-coat","graphics",state);
      for(const n of [1,2,4,6,7])pair(palette,"hw-home-tile-fg","hw-home-tile-"+n,"graphics",state);
      pair(palette,"face-screen-lip","face-screen","graphics",state);
      pair(palette,"face-glyph-cutout","face-ink","graphics",state);
    }
  }
  return Object.entries(tally).map(([group,v])=>group+" "+v.n+" stop pairs, min "+v.min.toFixed(2)+":1").join("; ");
}
let instrumentContrast="";
{
  const tokensCss = stripCssComments(readFileSync(join(WEB_SRC, "styles", "tokens.css"), "utf8"));
  instrumentContrast=checkInstrumentContrast(tokensCss);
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
    "--accent-secondary",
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
    const settingsPairs = [
      ...["--settings-page", "--settings-rail"].flatMap(bg =>
        ["--text-primary", "--text-body", "--text-secondary"].map(fg => [fg, bg])),
      ["--settings-selection-ink", "--settings-selection"],
      ["--settings-on-action", "--settings-action"],
    ];
    for (const [fg, bg] of settingsPairs) {
      const ratio = contrastRatio(tokens.get(fg) || "", tokens.get(bg) || "");
      contrastChecked++;
      if (ratio < 4.5) errors.push(`Settings [${theme.name}] ${fg} on ${bg}: ${ratio.toFixed(2)}:1`);
    }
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

    // WCAG AAA (>= 7:1): the high-contrast block overrides the base theme tokens.
    const hcRe = new RegExp(':root\\[data-theme="' + theme.name + '"\\]\\[data-contrast="more"\\]\\s*\\{([^}]*)\\}');
    const hcMatch = tokensCss.match(hcRe);
    if (!hcMatch) {
      errors.push(`tokens.css: missing high-contrast block :root[data-theme="${theme.name}"][data-contrast="more"]`);
      continue;
    }
    const hc = new Map([...tokens, ...extractHexTokens(hcMatch[1])]);
    for (const required of [...fgTokens, ...bgTokens, "--text-on-accent", "--border-strong"]) {
      if (!extractHexTokens(hcMatch[1]).has(required)) {
        errors.push(`tokens.css [${theme.name} high contrast]: must override ${required}`);
      }
    }
    let minAaa = Infinity;
    const aaaPairs = [
      ...settingsPairs,
      ...fgTokens.flatMap((fg) => bgTokens.map((bg) => [fg, bg])),
      ["--text-on-accent", "--accent-gold"],
      ["--text-on-accent", "--accent-secondary"],
    ];
    for (const [fg, bg] of aaaPairs) {
      const ratio = contrastRatio(hc.get(fg) || "", hc.get(bg) || "");
      aaaChecked += 1;
      if (ratio < minAaa) minAaa = ratio;
      if (ratio < 7) {
        errors.push(
          `tokens.css [${theme.name} high contrast] WCAG AAA FAIL: ${fg} (${hc.get(fg)}) on ${bg} (${hc.get(bg)}) = ${ratio.toFixed(2)}:1 (< 7:1)`
        );
      }
    }
    // Non-text control boundaries (WCAG 1.4.11) stay >= 3:1 in high contrast.
    for (const bg of bgTokens) {
      const ratio = contrastRatio(hc.get("--border-strong") || "", hc.get(bg) || "");
      aaaChecked += 1;
      if (ratio < 3) {
        errors.push(`tokens.css [${theme.name} high contrast]: --border-strong on ${bg} = ${ratio.toFixed(2)}:1 (< 3:1)`);
      }
    }
    aaaSummaries.push(`${theme.name}(min=${minAaa.toFixed(2)}:1)`);
  }

  // Text scaling steps must exist for every Settings choice.
  for (const scale of ["115", "130", "150"]) {
    if (!new RegExp(':root\\[data-scale="' + scale + '"\\]\\s*\\{\\s*font-size:\\s*' + scale + '%').test(tokensCss)) {
      errors.push(`tokens.css: missing :root[data-scale="${scale}"] { font-size: ${scale}% }`);
    }
  }
}

// Every interactive control has a visible keyboard focus ring.
{
  const baseCss = stripCssComments(readFileSync(join(WEB_SRC, "styles", "base.css"), "utf8"));
  for (const sel of ["button:focus-visible", "input:focus-visible", "select:focus-visible", "a:focus-visible", "textarea:focus-visible",
    ":root :is(input, select, textarea):focus-visible", ".skip-link:focus"]) {
    if (!baseCss.includes(sel)) errors.push(`web/styles/base.css: missing focus style "${sel}"`);
  }
  const html = readFileSync(join(WEB_SRC, "index.html"), "utf8");
  if (!/<body>\s*<a class="skip-link" id="skipToMainLink" href="#mainWorkspace"/.test(html)) {
    errors.push("web/index.html: skip link must be the first focusable element in <body>");
  }
  if (!html.includes('<main id="mainWorkspace" tabindex="-1">')) {
    errors.push("web/index.html: #mainWorkspace must accept programmatic focus (tabindex=-1)");
  }
  if (!/id="paletteInput"[^>]*role="combobox"[^>]*aria-controls="paletteList"/.test(html) || !html.includes('id="paletteList" role="listbox"')) {
    errors.push("web/index.html: Find palette must expose combobox + listbox roles");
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
// Match the three in-app SVGs byte for byte in both builds. The three
// installable icon sets are verified in the launcher and offline tests.
function checkAppMarks(html, standalone, output) {
  const marks = html.match(/<img [^>]*class="app-icon[^"]*"[^>]*>/g) || [];
  const sources = {};
  for (const [theme, name] of [["terminal", "obsidian"], ["daylight", "daylight"], ["retro", "retro"]]) {
    const file = "icon-" + name + ".svg";
    const svg = readFileSync(join(ROOT, "assets", file));
    const target = join(OUT_WEB, "icons", file);
    if (!standalone && (!existsSync(target) || !readFileSync(target).equals(svg)))
      errors.push(output + ": missing or altered " + file);
    sources[theme] = standalone ? "data:image/svg+xml;base64," + svg.toString("base64") : "./icons/" + file;
  }
  for (const id of ["appThemeIcon", "miniThemeIcon", "aboutThemeIcon"]) {
    const mark = marks.find(tag => tag.includes('id="' + id + '"'));
    if (!mark?.includes('src="' + sources.terminal + '"') || !mark.includes('alt=""') ||
        !mark.includes('draggable="false"') ||
        Object.entries(sources).some(([theme, src]) => !mark.includes('data-' + theme + '="' + src + '"')))
      errors.push(output + ": invalid theme artwork for #" + id);
  }
}
if (!existsSync(join(OUT_WEB, "index.html"))) {
  errors.push("target/web/index.html missing — run `node scripts/build-web.mjs` first");
} else {
  const servedHtml = readFileSync(join(OUT_WEB, "index.html"), "utf8");
  checkAppMarks(servedHtml, false, "target/web");
  const cspMatch = servedHtml.match(/<meta\s+http-equiv="Content-Security-Policy"\s+content="([^"]+)"/i);
  if (!cspMatch || !/(?:^|;)\s*connect-src 'none'\s*(?:;|$)/.test(cspMatch[1]))
    errors.push("target/web/index.html: require connect-src 'none'");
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
  } else {
    const hash = createHash("sha256").update(readFileSync(join(OUT_WEB, "engine.wasm"))).digest("base64");
    const tags = servedHtml.match(/<meta name="pct-engine"[^>]*>/g) || [];
    if (tags.length !== 1 || tags[0] !== '<meta name="pct-engine" content="sha256-' + hash + '">')
      errors.push("target/web/index.html: expected exactly one matching WebAssembly digest");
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
  checkAppMarks(singleHtml, true, "target/web-single");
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
    if (execScriptBlocks.length !== 2) {
      errors.push(`target/web-single: expected 2 executable inline <script> blocks, found ${execScriptBlocks.length}`);
    } else {
      for (let i = 0; i < execScriptBlocks.length; i++) {
        try {
          new vm.Script(execScriptBlocks[i][1], { filename: "standalone-" + (i + 1) + ".js", displayErrors: false });
        } catch (error) {
          errors.push(`target/web-single: invalid script block #${i + 1} (${error.message})`);
        }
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

// A word boundary distinguishes the retired short mark from the full OS title.
// Include the bundled scripts, all locale catalogs and the standalone manual.
const retiredMarks = JSON.parse(readFileSync(join(ROOT, "scripts/fixtures/retired-marks.json"), "utf8"));
// Match marks at word starts (including identifiers), without flagging ordinary
// prose such as "occasionally". The compatibility key and test vectors are data.
const markPattern = new RegExp("(?:^|[^a-z])(?:" + retiredMarks.join("|") + ")", "i");
const internalMark = new RegExp("[a-z](?:" + retiredMarks.join("|") + ")");
function hasRetiredMark(text) {
  return markPattern.test(text) || internalMark.test(text);
}
const code = [...walk(join(ROOT, "crates")), ...walk(join(ROOT, "src-tauri", "src")),
  ...readdirSync(join(ROOT, "scripts")).map(name => join(ROOT, "scripts", name))];
for (const file of [...code.filter(path => /\.(rs|mjs|py|ps1)$/i.test(path)), join(ROOT, "README.md")]) {
  if (hasRetiredMark(relative(ROOT, file) + "\n" + readFileSync(file, "utf8"))) {
    errors.push(`${relative(ROOT, file)}: retired product mark in code or copy`);
  }
}
for (const file of [...walk(OUT_WEB), OUT_SINGLE]) {
  if (!existsSync(file) || !/\.(?:html|js|css|json|webmanifest)$/i.test(file)) continue;
  const content = readFileSync(file, "utf8").replace(
    /<script id="pcalc-wasm-b64" type="application\/octet-stream">[^<]*<\/script>/g, "",
  );
  if (/portable calc\b/i.test(content) || hasRetiredMark(relative(ROOT, file) + "\n" + content)) {
    errors.push(`${relative(ROOT, file)}: obsolete product mark in packaged frontend`);
  }
}

// Pre-paint must apply only its own allowlisted values, never inherited object keys.
{
  const prepaintSrc = readFileSync(join(WEB_SRC, "src", "prepaint.js"), "utf8");
  const cases = [
    ["?theme=daylight&lang=AR", "daylight", "ar", "100", "more"],
    ["?theme=constructor&lang=__proto__", "terminal", "en", "100", "more"],
    ["?theme=__proto__&lang=constructor", "terminal", "en", "100", "more"],
    ["?storedContrast=normal", "terminal", "en", "100", "normal"],
    ["?storedContrast=normal&contrast=aaa","terminal","en","100","more"],
    ["?contrast=standard", "terminal", "en", "100", "normal"],
    ["?contrast=system", "terminal", "en", "100", "normal"],
    ["?contrast=aaa", "terminal", "en", "100", "more"],
    ["?scale=150&contrast=more", "terminal", "en", "150", "more"],
    ["?scale=constructor&contrast=__proto__", "terminal", "en", "100", "more"],
    ["?scale=toString&contrast=hasOwnProperty", "terminal", "en", "100", "more"],
    ["?scale=999&contrast=MORE", "terminal", "en", "100", "more"],
  ];
  const choices = ["auto", "obsidian", "daylight", "pin-obsidian", "pin-daylight", "pin-retro"];
  for (const theme of ["terminal", "daylight", "retro"]) {
    for (const saved of [null, ...choices, "constructor", "__proto__", "pin-constructor", "retro"]) {
      const pref = saved === "pin-retro" ? "pin-retro" : saved === "pin-daylight" || saved === "daylight" ? "pin-daylight" : "pin-obsidian";
      cases.push(["?theme=" + theme, theme, "en", "100", "more", saved, pref]);
    }
  }
  for (const [search, theme, lang, scale, contrast, saved = null, pref = "pin-obsidian"] of cases) {
    const attrs = {};
    const pending = new Set();
    const context = vm.createContext({
      URLSearchParams,
      setTimeout(fn) { pending.add(fn); return fn; },
      clearTimeout(fn) { pending.delete(fn); },
      window: {
        location: { search },
        localStorage: { getItem: key => key === "pcalc:v1:sciFinish" ? saved : null },
        matchMedia: () => ({ matches: false }),
      },
      document: {
        documentElement: {
          setAttribute: (k, v) => { attrs[k] = String(v); },
          hasAttribute: k => Object.hasOwn(attrs, k),
          removeAttribute: k => { delete attrs[k]; },
        },
        querySelectorAll: () => [],
        querySelector: () => null,
      },
    });
    vm.runInContext(prepaintSrc, context);
    if (pending.size !== 1) errors.push("Expected one deferred startup screen");
    context.window.pcalcOpening.finish();
    if (pending.size || Object.hasOwn(attrs, "data-settings-pending") || Object.hasOwn(attrs, "data-boot-wait")) {
      errors.push("A prompt start must cancel the screen and clear startup flags");
    }
    const expected = pref.slice(4);
    if (attrs["data-sci-finish-pref"] !== pref || attrs["data-sci-finish"] !== expected) {
      errors.push("Wrong pre-paint Scientific finish for " + theme + " with " + saved);
    }
    if (attrs["data-theme"] !== theme || attrs.lang !== lang || attrs["data-scale"] !== scale || attrs["data-contrast"] !== contrast) {
      errors.push(`web/src/prepaint.js: ${search} produced ${JSON.stringify(attrs)}, expected theme=${theme} lang=${lang} scale=${scale} contrast=${contrast}`);
    }
  }
}

if (errors.length > 0) {
  for (const e of errors) console.error(`check-web FAIL: ${e}`);
  process.exit(1);
}

console.log(`Stage B instrument contrast: ${instrumentContrast}`);
console.log(
  `check-web OK: ${jsFiles.length} JS + ${cssFiles.length} CSS files clean (0 DOM sinks, 0 .style writes, 0 @keyframes, role-token & logical CSS verified, ${contrastChecked} WCAG AA >= 4.5:1 token pairs verified across 3 themes [${themeSummaries.join(", ")}], ${aaaChecked} WCAG AAA >= 7:1 high-contrast pairs [${aaaSummaries.join(", ")}], focus rings + skip link + palette ARIA, SHA-256 CSP, own-key pre-paint allowlists, two About links and zero external resources verified on served + single-file outputs).`
);
