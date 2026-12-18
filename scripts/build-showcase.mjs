#!/usr/bin/env node
// Assemble Pages without adding marketing assets to the offline cache, the
// desktop webview, the standalone HTML, or the downloadable PWA archive.
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { existsSync, lstatSync, mkdirSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const site = join(root, "target", "pages");
const app = join(root, "target", "web");
const gallery = join(root, "docs", "beta-1");
const output = new Map();
const digest = bytes => createHash("sha256").update(bytes).digest("hex");

function include(folder, file, expected) {
  assert.match(file, /^(?:[a-zA-Z0-9_-]+\/)*[a-zA-Z0-9_-]+\.[a-zA-Z0-9]+$/);
  const name = folder === gallery ? "showcase/" + file : file;
  assert.equal(output.has(name), false, "Repeated file " + name);
  const source = join(folder, file);
  assert(lstatSync(source).isFile(), name);
  const data = readFileSync(source);
  if (expected) {
    assert.equal(digest(data), expected.sha256, name);
    if (folder === app) assert.equal(data.length, expected.bytes, name);
  }
  output.set(name, data);
  return data;
}

const manifest = JSON.parse(include(app, "build-manifest.json"));
assert.equal(manifest.assetCount, Object.keys(manifest.assets).length);
for (const [file, record] of Object.entries(manifest.assets)) {
  assert(!file.startsWith("showcase/"), "Keep the gallery outside the offline manifest");
  include(app, file, record);
}
for (const file of ["index.html", "sw.js", "engine.wasm", "manual/index.html"]) assert(output.has(file), file);

const shots = JSON.parse(include(gallery, "captures.json"));
assert.equal(shots.version, "3.0.0-beta.1");
assert.equal(shots.images.length, 24);
for (const shot of shots.images) {
  assert.match(shot.file, /^[a-z0-9-]+\.png$/);
  const image = include(gallery, shot.file, shot);
  assert.equal(image.toString("hex", 0, 8), "89504e470d0a1a0a", shot.file);
  assert.equal(image.readUInt32BE(16), shot.width, shot.file);
  assert.equal(image.readUInt32BE(20), shot.height, shot.file);
}
for (const file of ["index.html", "showcase.css", "showcase.js"]) include(gallery, file);

// Keep the published app bytes and its installation scope identical to the
// tagged PWA. Versioned Pages links also reach people whose previous worker
// returns its cached fronts for /, index.html and manual/index.html.
const launchSource = name => readFileSync(join(gallery, name), "utf8").replaceAll("\r\n", "\n");
const source = launchSource("open.js");
assert(!/<\/script/i.test(source));
const template = launchSource("open.html");
const style = template.match(/<style>([\s\S]+?)<\/style>/)[1];
const hash = text => createHash("sha256").update(text, "utf8").digest("base64");
const launcher = template.replace("__STYLE_HASH__", hash(style))
  .replace("__SCRIPT_HASH__", hash(source)).replace("__LAUNCH_SCRIPT__", () => source);
assert(!/__\w+__/.test(launcher));
for (const name of ["open-beta-1.html", "manual-beta-1.html", "showcase/beta-1.html"]) {
  assert(!output.has(name));
  output.set(name, name.startsWith("showcase/") ? output.get("showcase/index.html") : Buffer.from(launcher));
}

// Fail on surplus files instead of publishing a stale asset or removing an
// unrecognized output. A fresh checkout starts with an empty target/pages.
function validateDestination(dir, prefix = "") {
  if (!existsSync(dir)) return;
  assert(lstatSync(dir).isDirectory(), dir);
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const name = prefix + entry.name;
    if (entry.isDirectory()) validateDestination(join(dir, entry.name), name + "/");
    else assert(entry.isFile() && output.has(name), "Unexpected Pages file " + name);
  }
}
validateDestination(site);
for (const [file, data] of output) {
  const path = join(site, file);
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, data);
  assert(readFileSync(path).equals(data), file);
}
console.log("Pages verified — %d app assets, %d original captures, %d total files",
  manifest.assetCount, shots.images.length, output.size);
