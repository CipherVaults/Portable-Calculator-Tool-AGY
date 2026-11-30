#!/usr/bin/env node
// FI-11: Scans repository source files for raw invisible, BOM, zero-width, and
// bidi control characters, and enforces LF line endings on LF-critical paths.
// All checked code points are constructed dynamically from String.fromCodePoint
// so this script itself never contains raw special characters.
import { spawnSync } from "node:child_process";
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import { dirname, extname, join, relative, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

const FORBIDDEN = new Map([
  [0xfeff, "U+FEFF BOM / ZWNBSP"],
  [0x200b, "U+200B ZERO WIDTH SPACE"],
  [0x200c, "U+200C ZERO WIDTH NON-JOINER"],
  [0x200d, "U+200D ZERO WIDTH JOINER"],
  [0x200e, "U+200E LEFT-TO-RIGHT MARK"],
  [0x200f, "U+200F RIGHT-TO-LEFT MARK"],
  [0x202a, "U+202A LEFT-TO-RIGHT EMBEDDING"],
  [0x202b, "U+202B RIGHT-TO-LEFT EMBEDDING"],
  [0x202c, "U+202C POP DIRECTIONAL FORMATTING"],
  [0x202d, "U+202D LEFT-TO-RIGHT OVERRIDE"],
  [0x202e, "U+202E RIGHT-TO-LEFT OVERRIDE"],
  [0x2066, "U+2066 LEFT-TO-RIGHT ISOLATE"],
  [0x2067, "U+2067 RIGHT-TO-LEFT ISOLATE"],
  [0x2068, "U+2068 FIRST STRONG ISOLATE"],
  [0x2069, "U+2069 POP DIRECTIONAL ISOLATE"],
]);

const FORBIDDEN_CHARS = new Set(
  [...FORBIDDEN.keys()].map((cp) => String.fromCodePoint(cp))
);

const TEXT_EXTENSIONS = new Set([
  ".rs",
  ".toml",
  ".md",
  ".json",
  ".yml",
  ".yaml",
  ".mjs",
  ".ps1",
  ".js",
  ".css",
  ".html",
  ".webmanifest",
  ".svg",
  ".txt",
]);

const SKIP_DIRS = new Set([".git", "target", "dist", "node_modules"]);

function listFiles() {
  // Scan both git-tracked files and untracked non-ignored files so pre-commit checks catch new files too.
  const git = spawnSync("git", ["ls-files", "-co", "--exclude-standard"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  if (git.status === 0 && git.stdout) {
    return git.stdout
      .split(/\r?\n/)
      .filter(Boolean)
      .map((rel) => join(ROOT, rel))
      .filter((p) => existsSync(p) && statSync(p).isFile());
  }
  const out = [];
  const walk = (dir) => {
    for (const entry of readdirSync(dir)) {
      if (SKIP_DIRS.has(entry)) continue;
      const full = join(dir, entry);
      const st = statSync(full);
      if (st.isDirectory()) walk(full);
      else out.push(full);
    }
  };
  walk(ROOT);
  return out;
}

const files = listFiles();
const errors = [];
let scanned = 0;

for (const file of files) {
  const rel = relative(ROOT, file).replace(/\\/g, "/");
  const base = rel.split("/").pop();
  const isText =
    TEXT_EXTENSIONS.has(extname(file).toLowerCase()) ||
    base === "LICENSE" ||
    base === ".gitignore" ||
    base === ".gitattributes";
  if (!isText) continue;

  const rawBytes = readFileSync(file);
  scanned += 1;

  // Enforce LF on web/**, scripts/**, crates/**/fixtures/**, .github/**
  if (
    rel.startsWith("web/") ||
    rel.startsWith("scripts/") ||
    rel.startsWith(".github/") ||
    /^crates\/[^/]+\/tests\/fixtures\//.test(rel)
  ) {
    if (rawBytes.includes(13)) {
      errors.push(`${rel}: CR (0x0D) byte detected (must be LF only)`);
    }
  }

  // Check UTF-8 BOM at start of file explicitly on every text file (including fixtures).
  if (
    rawBytes.length >= 3 &&
    rawBytes[0] === 0xef &&
    rawBytes[1] === 0xbb &&
    rawBytes[2] === 0xbf
  ) {
    errors.push(`${rel}: UTF-8 BOM (EF BB BF) at start of file`);
  }

  // Inherited golden/vector JSON fixtures intentionally contain adversarial BOM/bidi test data
  // (e.g. testing that date-core handles U+202E / U+FEFF inputs); skip inner-content bidi scan for those data fixtures.
  if (/^crates\/[^/]+\/tests\/fixtures\/.+\.json$/.test(rel)) {
    continue;
  }

  const text = rawBytes.toString("utf8");
  let line = 1;
  let col = 1;
  for (const ch of text) {
    if (FORBIDDEN_CHARS.has(ch)) {
      const cp = ch.codePointAt(0);
      errors.push(`${rel}:${line}:${col}: forbidden raw character ${FORBIDDEN.get(cp)}`);
    }
    if (ch === "\n") {
      line += 1;
      col = 1;
    } else {
      col += 1;
    }
  }
}

if (errors.length > 0) {
  for (const e of errors.slice(0, 50)) console.error(`check-unicode FAIL: ${e}`);
  if (errors.length > 50) {
    console.error(`... and ${errors.length - 50} more findings`);
  }
  process.exit(1);
}

console.log(`check-unicode OK: scanned ${scanned} text files — 0 BOM/invisible/bidi characters, 0 CR bytes in LF-enforced paths.`);
