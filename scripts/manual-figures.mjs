// Real screenshots use the stable examples in manual-plates.mjs. All text
// equivalents, formulae and controls are separate from the image data.
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";

const directory = new URL("../Documentation/manual-source/screens/", import.meta.url);
const sources = new Map();
function image(path) {
  if (sources.has(path)) return sources.get(path);
  const bytes = readFileSync(new URL(path + ".webp", directory));
  const tag = (offset, length) => bytes.toString("ascii", offset, offset + length);
  assert(tag(0, 4) === "RIFF" && tag(8, 4) === "WEBP" && bytes.readUInt32LE(4) === bytes.length - 8, path);
  let width, height;
  if (tag(12, 4) === "VP8L" && bytes[20] === 0x2f) {
    const dimensions = bytes.readUInt32LE(21);
    width = 1 + (dimensions & 0x3fff);
    height = 1 + ((dimensions >>> 14) & 0x3fff);
  } else {
    assert.equal(tag(12, 4), "VP8 ", path);
    width = bytes.readUInt16LE(26) & 0x3fff;
    height = bytes.readUInt16LE(28) & 0x3fff;
  }
  assert(width > 0 && height > 0 && width <= 4096 && height <= 4096, path);
  const attr = 'width="' + width + '" height="' + height + '" src="data:image/webp;base64,' + bytes.toString("base64") + '"';
  sources.set(path, attr);
  return attr;
}

const finishes = ["obsidian", "daylight", "retro"];
export function sharedDecks() {
  return finishes.map(finish => '<template data-reader-deck="' + finish + '"><img ' +
    image("deck-" + finish) + ' alt="" loading="lazy" decoding="async"></template>').join("");
}

export function pictures({ lang, app, u, esc }) {
  const used = new Set();
  const shoot = (id, caption, label = u.onScreen, type = "lcd") => {
    assert(!used.has(id), "Duplicate screen in " + lang + " · " + id);
    used.add(id);
    return '<figure class="reader-plate reader-' + type + '" data-plate="' + id + '"><button type="button" ' +
      'data-magnify aria-haspopup="dialog" aria-label="' + esc(u.outputFigures + " · " + caption) + '">' +
      '<img ' + image(lang + "/" + id) + ' decoding="async" loading="lazy" alt="' + esc(caption) + '">' +
      '</button><figcaption><b>' + esc(label) + '</b> ' + '<bdi dir="auto">' + esc(caption) + '</bdi></figcaption></figure>';
  };
  const pair = (id, a, b, result = id + "-result") => '<div class="reader-pair">' +
    shoot(id, a, u.input) + shoot(result, b, u.output) + '</div>';
  const deck = () => '<figure class="reader-keypad"><button type="button" data-magnify data-deck ' +
    'aria-haspopup="dialog" aria-label="' + esc(u.keyMap) + '"></button><figcaption>' +
    '<label>' + esc(app("modal.settings.sciFinish")) + '<select data-finish>' +
    finishes.map(id => '<option value="' + id + '">' +
      esc(app("modal.settings.sciFinish" + id[0].toUpperCase() + id.slice(1))) + '</option>').join("") +
    '</select></label></figcaption></figure>';
  return { shoot, pair, deck, used };
}

// A single set of coordinates keeps labels attached to meaningful values at
// every zoom level. Distinct markers and direct labels also work in print.
export function figure(id, title, esc) {
  const line = (path, type = "axes") => '<path class="' + type + '" d="' + path + '"/>';
  const dot = (x, y, type = "mark", r = 4) => '<circle class="' + type + '" cx="' + x + '" cy="' + y + '" r="' + r + '"/>';
  const at = (x, y, text, type = "") => '<text class="' + type + '" x="' + x + '" y="' + y + '">' + esc(text) + '</text>';
  const series = (count, fn) => Array.from({ length: count }, (_, i) => fn(i)).join("");
  const plates = {
    probability: () => [
      "P(X = 2) = 6/16 · P(X ≤ 2) = 11/16",
      line("M20 128H340") + [1, 4, 6, 4, 1].map((n, i) => {
        const x = 52 + i * 64, y = 128 - 16 * n;
        return '<rect class="' + (i === 2 ? "gold" : i < 2 ? "tint" : "muted") +
          '" x="' + (x-20) + '" y="' + y + '" width="40" height="' + (16*n) + '" rx="2"/>' +
          at(x, y-8, n + "/16") + at(x, 147, i);
      }).join("") + line("M30 155v6h172v-6", "curve"),
    ],
    triangle: () => [
      "A(0,3) · B(0,0) · C(4,0) · ∠ABC = 90°",
      line("M112 25V136H260Z", "fill") + line("M112 25V136H260Z", "curve") +
        line("M112 119H129V136", "axes") +
        [[112,25],[112,136],[260,136]].map(([x,y]) => dot(x,y)).join("") +
        at(92, 29, "A") + at(92, 141, "B") + at(280, 141, "C") +
        at(95, 86, "3") + at(186, 155, "4") + at(199, 68, "5") + at(151, 127, "90°"),
    ],
    ellipse: () => [
      "a = 5 · b = 3 · c = 4",
      line("M18 85H342M180 7V163") +
        '<ellipse class="curve" cx="180" cy="85" rx="120" ry="72"/>' +
        [60, 84, 276, 300].map((x,i) => dot(x,85,i===0 || i===3 ? "open" : "mark")).join("") +
        at(53, 75, "−5") + at(88, 105, "−4") + at(274, 105, "4") + at(307, 75, "5") +
        at(196, 30, "3") + at(196, 144, "−3"),
    ],
    interval: () => [
      "2 < x < 3 · 2 ≤ x ≤ 3",
      [53,126].map((y, i) => line("M36 " + y + "H324") + line("M108 " + y + "H252", "curve") +
        [108,252].map((x,k) => dot(x,y,i ? "mark" : "open",6) + at(x,y+23,k+2)).join("") +
        at(180,y-13,i ? "2 ≤ x ≤ 3" : "2 < x < 3")).join(""),
    ],
    regression: () => [
      "ŷ = 2x + 1 · ŷ(5) = 11",
      line("M42 7V140H334") + line("M42 130L250 50", "curve") + line("M250 50L302 30", "dashed") +
        series(5,i => {
          const x = 94 + i*52, y = 110 - i*20;
          return dot(x,y,i===4?"open":"mark") + at(x,157,i+1) + at(26,y+4,3+i*2);
        }) + at(300,17,"(5, 11)") + at(117, 42, "ŷ = 2x + 1"),
    ],
    calculus: () => [
      "∫₀¹ x² dx = 1/3",
      line("M81 14V139H305") + line("M81 139 Q166 139 251 29 V139 Z","fill") +
        line("M81 139 Q166 139 251 29","curve") + line("M251 139V29H81","dashed") +
        at(69,155,"0") + at(251,155,"1") + at(66,33,"1") + at(189,43,"x²") + at(219,116,"1/3") + dot(251,29),
    ],
    precision: () => [
      "10¹⁶ + 1 → 10¹⁶ · 10¹⁶ + 2 → 10¹⁶ + 2",
      line("M24 87H336M58 74V100M302 74V100") + line("M180 45V111","dashed") +
        dot(58,87) + dot(302,87) + dot(180,87,"open") + at(58,125,"10¹⁶") +
        at(302,125,"10¹⁶ + 2") + at(180,34,"10¹⁶ + 1") + at(180,155,"binary64"),
    ],
  };
  const [formula, draw] = plates[id]();
  return '<figure class="reader-diagram"><svg viewBox="0 0 360 170" dir="ltr" role="img" aria-label="' +
    esc(title + " · " + formula) + '">' + draw + '</svg><figcaption><bdi dir="ltr">' +
    esc(formula) + '</bdi></figcaption></figure>';
}
