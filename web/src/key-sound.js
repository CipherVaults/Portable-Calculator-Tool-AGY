// A press and its mechanical return are separate samples. Audio is optional
// and never on the calculator's input, rendering or persistence critical path.
import { decodeBase64 } from "./base64.js";
import { platformCapabilities } from "./platform-capabilities.js";

export const keySoundDefaults = Object.freeze({
  enabled: true, touch: "auto", surface: "stone", volume: 24, release: 50,
});

export function normalizeKeySound(raw) {
  const percent = (n, fallback) => Number.isInteger(n) && n >= 0 && n <= 100 ? n : fallback;
  return {
    // Missing preferences include upgrades from versions without key sounds.
    // Explicit mute, zero volume and malformed opt-ins must stay quiet.
    enabled: raw === undefined ? keySoundDefaults.enabled : raw?.enabled === true,
    touch: ["pad", "tap", "roll"].includes(raw?.touch) ? raw.touch : "auto",
    surface: ["stone", "hand", "wood", "oak", "board", "cloth"].includes(raw?.surface) ? raw.surface : "stone",
    volume: percent(raw?.volume, keySoundDefaults.volume),
    release: percent(raw?.release, keySoundDefaults.release),
  };
}

export function keySoundTouch(touch, host) {
  return touch === "auto" ? (host === "native_desktop" ? "tap" : "pad") : touch;
}

// The second transient approaches full strength gradually. A fast sequence
// should still sound like soft membrane keys, even when strokes overlap.
const returnEnvelope = [[0, .138], [.032, .32], [.086, .49], [.129, .57], [.21, .702], [.4, .824], [.803, .977], [1.3, 1]];
export function keyReturnLevel(seconds) {
  for (let i = 1; i < returnEnvelope.length; i++) {
    const [x, y] = returnEnvelope[i], [a, b] = returnEnvelope[i - 1];
    if (seconds < x) return b + (y - b) * (Math.max(seconds, a) - a) / (x - a);
  }
  return 1;
}

// Logical stations, independent of DPI, text scaling, locale and finish.
// Families 0..3 are the number, small function, rocker and execute molds.
// The reference 5 keeps its unmodified waveform. Other locations couple
// slightly differently to the case. Both ends share the same Page rocker.
export function keySoundProfile(layout, id, station, column) {
  if (id === "5") return { family: 0, rate: 1, gain: 1, resonance: 0, frequency: 1000 };
  const sci = layout === "scientific";
  const rocker = sci && ["up", "down", "left", "right", "page-up", "page-down"].includes(id);
  const wide = id === "exe" || id === "equals";
  const small = sci ? station < 5 : layout === "memory" || layout === "logic" || station < (layout === "standard" ? 8 : 5);
  const family = wide ? 3 : rocker ? 2 : small ? 1 : 0;
  const columns = sci ? (station < 5 ? 6 : 5) : layout === "standard" ? 4 : layout === "logic" ? 7 : 5;
  const row = sci ? station : Math.floor(station / columns);
  const x = Math.min(1, 2 * (sci ? column : station % columns) / (columns - 1) - 1);
  const y = sci ? row / 4 - 1 : layout === "memory" ? -1 : layout === "logic" ? -.84 + row * .2 :
    Math.min(1, 2 * row / 5 - 1);
  const edge = Math.abs(x) * .6 + Math.abs(y) * .4;
  const size = wide ? -1 : small ? .7 : sci ? .2 : -.3;
  return {
    family,
    rate: 1 + size * .009 + x * .003 - y * .006 + edge * .002,
    gain: 10 ** ((edge * .27 - size * .11 + y * .06) / 20),
    resonance: .74 * y - .22 * x,
    frequency: 950 + 180 * x + 135 * size,
  };
}

function keyStation(button) {
  const data = button.dataset;
  if (data.keyId) return keySoundProfile("scientific", data.keyId, Number(data.row), Number(data.column));
  const layout = button.classList.contains("calc-mem-btn") ? "memory" :
    data.stdKey ? "standard" : button.classList.contains("calc-key-fn") ? "logic" : "programmer";
  const index = Array.prototype.indexOf.call(button.parentElement.children, button);
  return keySoundProfile(layout, data.stdKey || data.progKey || "5", index);
}

const keyFrames = 4512;
const keyRate = 48000;
const keyTakes = 6;
const keyBanks = () => import("./key-samples.js").then(module => module.PCT_KEY_BANKS);

async function loadKeyBank(id) {
  const packed = (await keyBanks())[id];
  const bytes = decodeBase64(packed);
  const pcm = new Blob([bytes]).stream().pipeThrough(new DecompressionStream("gzip"));
  const data = await new Response(pcm).arrayBuffer();
  if (data.byteLength !== 4 * keyTakes * 2 * keyFrames * 2) throw new Error("Invalid key audio");
  return new DataView(data);
}

export function createKeySoundPlayer(host, unavailable) {
  let prefs = keySoundDefaults, bankId = "", bank, loading, context, idle;
  let generation = 0, selection = 0;
  const held = new Map(), voices = new Set(), buffers = new Map();
  const takes = [0, 0, 0, 0];
  function silence(close) {
    generation++;
    held.clear();
    clearTimeout(idle);
    for (const voice of voices) voice.stop();
    voices.clear();
    if (!context) return;
    if (close) {
      context.close().catch(() => {});
      context = null;
      buffers.clear();
    } else context.suspend().catch(() => {});
  }
  function park() {
    clearTimeout(idle);
    if (held.size || !context) return;
    idle = setTimeout(() => {
      if (!held.size && context) context.suspend().catch(() => {});
    }, 3000);
  }
  function prepare() {
    if (bank || loading || !bankId || document.hidden) return;
    const id = bankId, request = selection;
    loading = loadKeyBank(id).then(data => {
      if (request !== selection) return;
      bank = data;
      loading = null;
      unavailable(false);
    }).catch(() => {
      if (request !== selection) return;
      loading = null;
      silence(true);
      unavailable(true);
    });
  }
  function configure(value) {
    const next = normalizeKeySound(value);
    const id = next.enabled && next.volume ? keySoundTouch(next.touch, host) + "-" + next.surface : "";
    if (id !== bankId) {
      silence(!id);
      selection++;
      bank = loading = null;
      bankId = id;
      buffers.clear();
      takes.fill(0);
      unavailable(false);
    }
    prefs = next;
    if (document.hasFocus()) prepare();
  }
  function buffer(index) {
    if (buffers.has(index)) return buffers.get(index);
    const clip = context.createBuffer(1, keyFrames, keyRate);
    const samples = clip.getChannelData(0);
    for (let i = 0; i < keyFrames; i++)
      samples[i] = bank.getInt16(2 * (keyFrames * index + i), true) / 32768;
    buffers.set(index, clip);
    return clip;
  }
  function play(stroke, up, elapsed = 0, delay = 0) {
    const { profile, index } = stroke;
    const level = (up ? prefs.release / 100 * keyReturnLevel(elapsed) : 1) * prefs.volume / 100;
    if (!level || !context || !bank || stroke.generation !== generation || document.hidden) return;
    try {
      // Fixed headroom even when several fingers land on the same frame.
      if (voices.size >= 10) {
        const oldest = voices.values().next().value;
        oldest.stop();
        voices.delete(oldest);
      }
      const source = context.createBufferSource(), gain = context.createGain();
      source.buffer = buffer(index + Number(up));
      source.playbackRate.value = profile.rate;
      gain.gain.value = profile.gain * level;
      let filter;
      if (profile.resonance) {
        filter = context.createBiquadFilter();
        filter.type = "peaking";
        filter.Q.value = 1.05;
        filter.frequency.value = profile.frequency * (up ? 2 : 1);
        filter.gain.value = profile.resonance;
        source.connect(filter);
        filter.connect(gain);
      } else source.connect(gain);
      gain.connect(context.destination);
      source.onended = () => {
        voices.delete(source);
        source.disconnect();
        filter?.disconnect();
        gain.disconnect();
      };
      source.start(context.currentTime + delay);
      voices.add(source);
      stroke.played = true;
    } catch {
      silence(true);
      unavailable(true);
    }
  }
  function press(token, button) {
    if (!bankId || document.hidden || !button || button.disabled || held.has(token)) return;
    try {
      // Creating and resuming a context must stay in the trusted gesture.
      clearTimeout(idle);
      if (!context) context = new AudioContext({ latencyHint: "interactive" });
      const profile = keyStation(button);
      const take = takes[profile.family];
      takes[profile.family] = (take + 1) % keyTakes;
      const stroke = { button, profile, index: (profile.family * keyTakes + take) * 2,
        generation, start: performance.now(), played: false };
      held.set(token, stroke);
      if (context.state !== "running") {
        context.resume().catch(() => {
          if (stroke.generation === generation) { silence(true); unavailable(true); }
        });
      }
      unavailable(false);
      if (bank) play(stroke, false);
      else {
        prepare();
        loading?.then(() => {
          if (stroke.generation !== generation || !bank || stroke.cancelled || performance.now() - stroke.start > 130) return;
          play(stroke, false);
          if (stroke.elapsed != null && stroke.played) play(stroke, true, stroke.elapsed, stroke.elapsed);
        });
      }
    } catch {
      silence(true);
      unavailable(true);
    }
  }
  function release(token, commit = true) {
    const stroke = held.get(token);
    if (!stroke) return;
    held.delete(token);
    stroke.cancelled = !commit;
    stroke.elapsed = Math.max(0, performance.now() - stroke.start) / 1000;
    if (commit && stroke.played) play(stroke, true, stroke.elapsed);
    park();
  }
  return {
    configure, press, release, prepare,
    button: token => held.get(token)?.button,
    cancel: () => silence(false),
    close: () => silence(true),
  };
}

let activePlayer;
const keyClicks = new WeakMap();
const keyToken = event => "key:" + (event.code || event.key);

// Tool shortcuts call this only after they have accepted a keyboard event.
export function keySoundShortcut(button, event) {
  if (!activePlayer || !button || !event?.isTrusted || event.isComposing) return;
  keyClicks.set(button, event.timeStamp);
  if (!event.repeat) activePlayer.press(keyToken(event), button);
}

export function keySoundDown(button, event) {
  if (event.isTrusted) activePlayer?.press(event.pointerId, button);
}

export function keySoundUp(id, valid) {
  activePlayer?.release(id, valid);
}

export function bindKeySound(unavailable) {
  const host = platformCapabilities().hostClass;
  const player = createKeySoundPlayer(host, unavailable);
  const normalKey = ".calc-key[data-std-key], .calc-key[data-prog-key], .calc-mem-btn[data-std-key], #testKeySound";
  let listeners;
  function bind() {
    // The AGY deck handles its own pinch, repeat and drag cancellation.
    listeners = new AbortController();
    const capture = { capture: true, signal: listeners.signal };
    document.addEventListener("pointerdown", event => {
      if (!event.isPrimary || event.button !== 0) return;
      const button = event.target.closest(normalKey);
      if (button) keySoundDown(button, event);
    }, capture);
    function pointer(event) {
      const id = event.pointerId;
      const button = player.button(id);
      if (!button || button.dataset.keyId) return;
      if (event.type === "pointercancel" || event.type === "lostpointercapture" ||
          (event.type === "pointerout" && !button.contains(event.relatedTarget))) {
        player.release(id, false);
        return;
      }
      if (event.type === "pointerout") return;
      const box = button.getBoundingClientRect();
      const inside = button.isConnected && !button.disabled && event.clientX >= box.left &&
        event.clientX <= box.right && event.clientY >= box.top && event.clientY <= box.bottom;
      if (!inside || event.type === "pointerup") player.release(id, inside);
    }
    for (const type of ["pointerup", "pointermove", "pointerout", "pointercancel", "lostpointercapture"])
      document.addEventListener(type, pointer, capture);
    document.addEventListener("keydown", event => {
      if (event.key !== " " && event.key !== "Enter") return;
      const button = event.target.closest(normalKey);
      if (button && (event.key === " " || button.id === "testKeySound" || button.classList.contains("calc-mem-btn")))
        keySoundShortcut(button, event);
    }, capture);
    document.addEventListener("keyup", event => {
      const token = keyToken(event);
      const button = player.button(token);
      if (!button) return;
      keyClicks.set(button, event.timeStamp);
      player.release(token, event.key !== " " || event.target === button);
    }, capture);
    // A screen reader may issue a click with neither down nor up. Do not
    // replay the compatibility click after a real key or a scripted action.
    document.addEventListener("click", event => {
      if (!event.isTrusted || event.detail || event.pointerType) return;
      const button = event.target.closest(normalKey + ", .instrument-key");
      if (!button || event.timeStamp - (keyClicks.get(button) ?? -Infinity) < 70) return;
      player.press("assist", button);
      player.release("assist");
    }, capture);
    window.addEventListener("blur", player.cancel, { signal: listeners.signal });
    window.addEventListener("focus", player.prepare, { signal: listeners.signal });
    window.addEventListener("pagehide", player.close, { signal: listeners.signal });
    document.addEventListener("visibilitychange", () => {
      if (document.hidden) player.close();
      else if (document.hasFocus()) player.prepare();
    }, capture);
  }
  function configure(value) {
    const prefs = normalizeKeySound(value);
    if (prefs.enabled && prefs.volume) {
      activePlayer = player;
      if (!listeners) bind();
    } else {
      activePlayer = null;
      listeners?.abort();
      listeners = null;
    }
    player.configure(prefs);
  }
  return { configure, automatic: keySoundTouch("auto", host) };
}
