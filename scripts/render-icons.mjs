// Render the project SVG using the same cargo-tauri 2.12.4 as the desktop build.
// Then run scripts/generate-icons.py to package the three 1024px masters.
import { execFileSync } from "node:child_process";
import { copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const root = dirname(dirname(fileURLToPath(import.meta.url)));
const out = join(root, "target", "icon-render");
const source = join(root, "assets", "icon-master.svg");
const svg = readFileSync(source, "utf8");
mkdirSync(out, { recursive: true });

// Let the OS supply the outline. The mark and its lower shadow fit in
// the central 80% circle even under an aggressive circular launcher mask.
const maskable = svg
  .replace(/<g id="housing">[\s\S]*?<\/g>/, '<rect width="128" height="128" fill="url(#graphite)"/>')
  .replace('<g id="mark"', '<g id="mark" transform="translate(64 64) scale(.84) translate(-64 -64)"');
if (maskable.includes('id="housing"') || !maskable.includes("scale(.84)") || !maskable.includes('width="128" height="128"')) {
  throw new Error("Review the launcher mask and artwork bounds after changing the SVG structure.");
}
const fullBleed = join(out, "icon-maskable.svg");
writeFileSync(fullBleed, maskable);
const obsidian = join(root, "assets", "icon-obsidian.svg");
for (const [file, name] of [[source, "icon-master"], [fullBleed, "icon-maskable"], [obsidian, "icon-obsidian"]]) {
  const dir = join(out, name);
  execFileSync("cargo-tauri", ["icon", file, "--png", "1024", "--output", dir], { stdio: "inherit" });
  copyFileSync(join(dir, "1024x1024.png"), join(root, "assets", name + ".png"));
}
