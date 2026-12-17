// Render the project SVG using the same cargo-tauri 2.12.4 as the desktop build.
// Then run scripts/generate-icons.py to package the 1024px masters.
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
// Keep the square launchers opaque. Only the P and its two bars are scaled.
// The lettering, including its contact shadow, stays inside the safe circle.
const jobs = [[source, "icon-master"], [fullBleed, "icon-maskable"]];
for (const finish of ["obsidian", "daylight", "retro"]) {
  const name = "icon-" + finish;
  const file = join(root, "assets", name + ".svg");
  const art = readFileSync(file, "utf8");
  const retro = finish === "retro";
  const first = art.indexOf(retro ? '<use xlink:href="#letter"' : '<g stroke-linejoin="round">', art.indexOf("</defs>"));
  if (first < 0 || !art.includes('xlink:href="#keys"')) throw new Error("Check the launcher mark in " + name);
  const plate = join(out, name + "-maskable.svg");
  const paper = retro ? "#d4d0c8" : "url(#shell)";
  writeFileSync(plate, art.slice(0, art.indexOf("</defs>") + 7) +
    '\n  <rect width="128" height="128" fill="' + paper + '"/>\n' +
    '  <g transform="translate(64 64) scale(.79) translate(-64 -64)">\n    ' +
    art.slice(first, art.indexOf("</svg>")) + "  </g>\n</svg>\n");
  jobs.push([file, name], [plate, name + "-maskable"]);
}
for (const [file, name] of jobs) {
  const dir = join(out, name);
  execFileSync("cargo-tauri", ["icon", file, "--png", "1024", "--output", dir], { stdio: "inherit" });
  copyFileSync(join(dir, "1024x1024.png"), join(root, "assets", name + ".png"));
}
