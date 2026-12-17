// These tests use the actual sample banks, without an output device.
import test from "node:test";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { gunzipSync } from "node:zlib";
import {
  normalizeKeySound, keySoundDefaults, keySoundTouch, keyReturnLevel,
  keySoundProfile, createKeySoundPlayer,
} from "../web/src/key-sound.js";
import { decodeBase64 } from "../web/src/base64.js";
import { PCT_KEY_BANKS } from "../web/src/key-samples.js";

test("embedded binary data tolerates wrapping and preserves all byte values", () => {
  const bytes = Uint8Array.from({ length: 256 }, (_, i) => i);
  for (const length of [0, 1, 2, 3, 255, 256]) {
    const input = bytes.slice(0, length);
    const text = Buffer.from(input).toString("base64").replace(/.{7}/g, "$&\n \t");
    assert.deepEqual(decodeBase64(text), input);
  }
  assert.throws(() => decodeBase64("$$invalid!"));
});

const stored = { enabled: true, touch: "roll", surface: "hand", volume: 17, release: 0 };

test("new calculators use quiet keys while explicitly muted or malformed settings stay silent", () => {
  assert.deepEqual(keySoundDefaults, { enabled: true, touch: "auto", surface: "stone", volume: 24, release: 50 });
  assert.deepEqual(normalizeKeySound(undefined), keySoundDefaults);
  const muted = { ...keySoundDefaults, enabled: false };
  assert.deepEqual(normalizeKeySound({ ...stored, enabled: false }), { ...stored, enabled: false });
  for (const raw of [null, {}, "true", [], 1, { enabled: 1, touch: 0, surface: "metal", volume: 120, release: -1 },
    { enabled: "true", touch: "__proto__", surface: "constructor", volume: "20", release: .5 }]) {
    assert.deepEqual(normalizeKeySound(raw), muted);
  }
  const value = normalizeKeySound({ ...stored, data: "unused", volume: 0, release: 100 });
  assert.deepEqual(value, { ...stored, volume: 0, release: 100 });
  assert.notEqual(normalizeKeySound(keySoundDefaults), keySoundDefaults);
});

test("automatic depends only on the host and manual choices survive everywhere", () => {
  for (const host of ["native_desktop", "browser_pwa", "single_file"]) {
    assert.equal(keySoundTouch("auto", host), host === "native_desktop" ? "tap" : "pad");
    for (const choice of ["tap", "pad", "roll"]) assert.equal(keySoundTouch(choice, host), choice);
  }
});

test("the release is soft on fast taps and approaches its full level on long holds", () => {
  let lower = keyReturnLevel(-1);
  assert.equal(lower, .138);
  for (let ms = 0; ms < 1600; ms++) {
    const next = keyReturnLevel(ms / 1000);
    assert.ok(next >= lower && next - lower < .006 && next <= 1);
    lower = next;
  }
  assert.equal(keyReturnLevel(.086), .49);
  assert.equal(keyReturnLevel(.4), .824);
  assert.equal(keyReturnLevel(60), 1);
});

test("the reference key is neutral and shape and position change the other caps", () => {
  const number = keySoundProfile("scientific", "5", 6, 1);
  assert.deepEqual(number, { family: 0, rate: 1, gain: 1, resonance: 0, frequency: 1000 });
  assert.deepEqual(keySoundProfile("programmer", "5", 12), number);
  assert.deepEqual(keySoundProfile("standard", "5", 13), number);
  for (const [layout, id, station, col, family] of [
    ["scientific", "exe", 8, 4, 3], ["standard", "equals", 23, 0, 3], ["programmer", "equals", 25, 0, 3],
    ["logic", "xor", 2, 0, 1], ["memory", "ms", 4, 0, 1], ["scientific", "up", 0, 3, 2],
    ["scientific", "page-up", 0, 5, 2], ["scientific", "page-down", 1, 5, 2],
    ["scientific", "sin", 4, 1, 1], ["standard", "7", 8, 0, 0], ["programmer", "3", 18, 0, 0],
  ]) assert.equal(keySoundProfile(layout, id, station, col).family, family, id);
  for (let row = 0; row < 9; row++) {
    const rates = new Set();
    for (let col = 0; col < (row < 5 ? 6 : 5); col++) {
      const p = keySoundProfile("scientific", "key", row, col);
      assert.ok(Math.abs(1 - p.rate) < .025 && Math.abs(1 - p.gain) < .05 && Math.abs(p.resonance) < 1);
      assert.ok(p.frequency > 500 && p.frequency < 1500);
      rates.add(p.rate);
    }
    assert.ok(rates.size >= 4);
  }
});

// A digest covers all 48 waveforms of one touch/surface pair in playback order.
const digests = {
  "pad-stone": "d68c59e0c24c34e0ee9eb71c27a752505f797d908cba915a6d0cf7ce5e8e4264",
  "pad-hand": "03ba39fef93ec792ddc51e2373fddee14f28cfc87cd84cca7a727361e99f48a7",
  "pad-wood": "5144e8cedc87504984ef90d604987d771c8d3320afa127dcaf1a807213d7c2b0",
  "pad-oak": "4c1ca998f7e3795ec2e4b574a40f43868b84b6fa00f5ce6d3e1fe953a462b5e5",
  "pad-board": "62958e8008a15dbda2d9f6caabf0a3413974304adc0103a11b03ee7c37eebc1a",
  "pad-cloth": "1e76f74a467e22344f5f6f48cf03627a915aa53534382504069178e357b48573",
  "tap-stone": "ebe72627d47434e45e68d7264246e9aca8c24081757d8b0ee431c7539ed7f04d",
  "tap-hand": "7bdad33fc8ce6984d87f3cf3f89a8b42b69b4af80f1a1b5f82d68bd5b7c62343",
  "tap-wood": "760c20691d6d29fe15aa5d5097af7c85406f0bb4acf32d39d05a927a3c1b4f21",
  "tap-oak": "68ff903f9bfe6c8ad9060a1291cd06ec9281f4b0dec00ac225276a08ea9e4641",
  "tap-board": "e857367d9d70dac0482be015f3c84518190cd06fba6c6a64187e6da83a7c6b30",
  "tap-cloth": "a9855c10243dd9c9269cec4b55815758009c9a2b134b7fad498e6a3e52781429",
  "roll-stone": "bf04334fa482964b57e7d5014d43a1635063bb89fb9d25cdfd0f66e623b83f95",
  "roll-hand": "6324314d844d73b1976552ce020cb0db522219f276a9905e2546b7e5c5facfdb",
  "roll-wood": "4d92bb32c80995c4df53e12fec06ce9fb8d337efe3e879696826baaac8a46fca",
  "roll-oak": "57d177d3d0723bac93dee22bc125588b1f354301811b9bf3c99fe0aca2d3244d",
  "roll-board": "8196b31a4611696ddf72b822efd1eeadf4e5112fbaf5ad4ad432573da0dc66a3",
  "roll-cloth": "953df11f68af1384882bf325859df4c1325b6c68c7e4e037e78621243903cc20"
};

for (const [id, digest] of Object.entries(digests)) {
  test(id + " has six distinct, paired takes per key shape with ample headroom", () => {
    const bytes = decodeBase64(PCT_KEY_BANKS[id]);
    assert.deepEqual(Buffer.from(bytes), Buffer.from(PCT_KEY_BANKS[id], "base64"));
    const data = gunzipSync(bytes);
    assert.equal(data.length, 48 * 4512 * 2);
    assert.equal(createHash("sha256").update(data).digest("hex"), digest);
    const hashes = new Set();
    for (let i = 0; i < 48; i++) {
      const slice = data.subarray(9024 * i, 9024 * (i + 1));
      hashes.add(createHash("sha256").update(slice).digest("hex"));
      let peak = 0;
      for (let j = 0; j < slice.length; j += 2) peak = Math.max(peak, Math.abs(slice.readInt16LE(j)));
      assert.ok(peak > 0 && peak * 10 * 1.2 < 32768);
    }
    assert.equal(hashes.size, 48);
  });
}

test("there is a bank for every choice and no unused material", () => {
  const all = [];
  for (const touch of ["pad", "tap", "roll"]) {
    for (const surface of ["stone", "hand", "wood", "oak", "board", "cloth"]) {
      const prefs = normalizeKeySound({ touch, surface });
      all.push(prefs.touch + "-" + prefs.surface);
    }
  }
  assert.deepEqual(Object.keys(PCT_KEY_BANKS).sort(), all.sort());
  assert.deepEqual(Object.keys(digests).sort(), all);
});

test("turning keys off, setting zero volume and hidden documents need no Web Audio at all", t => {
  const failed = [];
  t.after(() => { delete globalThis.document; });
  globalThis.document = { hidden: false, hasFocus: () => false };
  const player = createKeySoundPlayer("single_file", error => failed.push(error));
  for (const [prefs, hidden] of [[{ ...keySoundDefaults, enabled: false }, false], [{ ...stored, volume: 0 }, false], [stored, true]]) {
    globalThis.document.hidden = hidden;
    player.configure(prefs);
    player.press(2, { dataset: { keyId: "5" } });
    assert.equal(player.button(2), undefined);
    player.release(2);
  }
  player.close();
  assert.ok(failed.every(value => !value));
});
