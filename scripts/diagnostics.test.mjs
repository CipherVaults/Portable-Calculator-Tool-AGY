import test from "node:test";
import assert from "node:assert/strict";
import { createDiagnosticSession } from "../web/src/diagnostics.js";

const privateText = "secret_note_78329";
const base = {
  version: "3.0.0", build: "ff21ff21ff21ff21", host: "browser_pwa", workspace: "scientific",
  window: "main", engine: "worker", layout: "phone", language: "en", observing: true, os: "linux",
};

function fixture(options = {}) {
  let raw = null, time = 1000;
  const env = {
    now: () => time, read: () => raw, write: text => { raw = text; },
    environment: () => base, ...options,
  };
  return { session: createDiagnosticSession(env), env, read: env.read, step: n => { time += n; } };
}

test("release and numbered beta builds keep their version without admitting arbitrary text", () => {
  const report = version => fixture({ environment: () => ({ ...base, version }) }).session.snapshot().version;
  for (const v of ["3.0.0", "3.0.0-beta.1", "3.0.0-beta.12"]) assert.equal(report(v), v);
  for (const v of ["3.0.0-beta.0", "3.0.0-beta.9999", "3.0.0-" + privateText, "3.0.0-beta.1+" + privateText]) {
    assert.equal(report(v), "unknown");
  }
});

test("healthy sessions make no diagnostic writes and use a bounded timing window", () => {
  const { session, step, read } = fixture();
  session.promote();
  step(370);
  session.ready(true);
  for (let i = 1; i <= 128; i++) session.measure(i);
  session.measure(99999, "cancelled");
  session.measure(NaN);
  session.stall(30);
  session.stall(101.6);
  session.stall(Infinity);
  const s = session.snapshot();
  assert.equal(s.startupMs, 370);
  assert.deepEqual(s.engineRoundTrip, { samples: 64, medianMs: 96, p95Ms: 125, maxMs: 128 });
  assert.deepEqual(s.longTasks, { samples: 1, medianMs: 102, p95Ms: 102, maxMs: 102 });
  assert.deepEqual(s.incidents, []);
  assert.equal(read(), null);
});

test("only the latest 12 redacted incidents persist", () => {
  const { session, step, read, env } = fixture();
  session.ready(true);
  session.measure(1, "divide_by_zero");
  session.fail(privateText);
  assert.equal(read(), null);
  const error = { name: privateText, stack: privateText, message: privateText, family: privateText, type: privateText };
  for (let i = 1; i <= 32; i++) {
    session.fail("ui_error", { ...error, area: "main", line: i, column: 4, detail: privateText });
    session.fail("ui_error", error);
    step(210);
  }
  session.measure(5000, "timeout", "graph");
  const snapshot = createDiagnosticSession(env).snapshot();
  assert.equal(snapshot.incidents.length, 12);
  assert.equal(snapshot.incidents[0].line, 22);
  assert.equal(snapshot.incidents.at(-1).family, "graph");
  assert.equal(snapshot.incidents.at(-1).kind, "timeout");
  assert.equal(snapshot.incidents.at(-1).workspace, "scientific");
  assert(read().length <= 8192);
  assert(!read().includes(privateText));
  assert(!read().includes("engineRoundTrip"));
});

test("whitelist report fields on both read and export, even when a prior file was tampered with", async () => {
  const fake = Object.fromEntries(Object.keys(base).map(k => [k, privateText]));
  const injected = {
    kind: "ui_error", workspace: privateText, area: privateText, phase: privateText, line: privateText,
    type: privateText, window: privateText, __proto__: { test: privateText },
    afterMs: privateText, build: privateText, formula: privateText, ipAddress: privateText,
  };
  const { session } = fixture({
    native: async () => ({ enabled: true, previous: {
      phase: "starting", version: [privateText, 1, null], panic: { module: privateText, line: privateText },
      dump: privateText,
    } }),
    read: () => JSON.stringify({ enabled: true, schemaVersion: 1, incidents: [null, injected, { kind: privateText }] }),
    environment: () => fake,
  });
  await session.update("inspect");
  const snapshot = session.snapshot();
  assert.equal(snapshot.incidents.length, 1);
  assert.deepEqual(snapshot.lastDesktopInterruption, {
    phase: "starting", version: [0, 1, 0], panic: { module: "unknown", line: 0 },
  });
  assert(!JSON.stringify(snapshot).includes(privateText));
  snapshot.incidents.push(injected);
  assert(!JSON.stringify(session.snapshot()).includes(privateText));
});

test("clear, disable and re-enable never reintroduce old incidents or samples", async () => {
  const { session, env, read } = fixture();
  const sibling = createDiagnosticSession(env);
  session.ready(true);
  session.fail("worker_error");
  session.stall(90);
  assert.equal(sibling.snapshot().incidents.length, 1);
  await session.update("clear");
  assert.equal(session.snapshot().longTasks.samples, 0);
  assert.deepEqual(sibling.snapshot().incidents, []);
  await session.update("disable");
  sibling.fail("ui_error");
  session.measure(123, "worker_error");
  assert.deepEqual(JSON.parse(read()), { schemaVersion: 1, enabled: false, incidents: [] });
  assert.equal(session.snapshot().engineRoundTrip.samples, 0);
  assert.equal(createDiagnosticSession(env).active(), false);
  await session.update("clear");
  assert.equal(session.active(), false);
  await session.update("enable");
  sibling.changed();
  assert.equal(sibling.active(), true);
  assert.deepEqual(sibling.snapshot().incidents, []);
});

test("future, invalid and overlong data stays byte-identical on inspect, clear and opt-out", async () => {
  for (const raw of ["{}", "[]", "{", JSON.stringify({ schemaVersion: 2, enabled: true, incidents: [] }), "a".repeat(8193)]) {
    let writes = 0;
    const { session } = fixture({ read: () => raw, write: () => { writes++; } });
    assert.equal(session.snapshot().storage, "incompatible");
    session.fail("engine_start");
    await session.update("inspect");
    await session.update("clear");
    await session.update("disable");
    assert.equal(writes, 0);
  }
});

test("blocked storage, native failures and absent optional timing APIs are survivable", async () => {
  const blocked = () => { throw new Error(privateText); };
  const { session } = fixture({ read: blocked, write: blocked, native: blocked, environment: () => ({}) });
  session.ready(false);
  session.fail("engine_start");
  await session.update("inspect");
  const data = session.snapshot();
  assert.equal(data.phase, "rescue");
  assert.equal(data.storage, "memory");
  assert.equal(data.nativeStatus, "unavailable");
  assert.equal(data.longTasks, null);
  assert.equal(data.incidents[0].kind, "engine_start");
  assert(!JSON.stringify(data).includes(privateText));
  await session.update("disable");
  assert.equal(session.active(), false);
});

test("desktop opt-out and out-of-order status replies cannot repopulate a cleared preview", async () => {
  let complete;
  const { session } = fixture({
    native: action => action === "inspect" ? new Promise(resolve => { complete = resolve; }) : { enabled: false },
  });
  const old = session.update("inspect");
  await session.update("disable");
  complete({ enabled: true, previous: { phase: "running", version: [3, 0, 0] } });
  await old;
  assert.equal(session.snapshot().enabled, false);
  assert.equal(session.snapshot().nativeStatus, "off");
  assert.equal(session.snapshot().lastDesktopInterruption, null);
});

test("a clear or a failed read in another window cannot restore an old session", async () => {
  const { session, env } = fixture();
  const other = createDiagnosticSession(env);
  session.ready(true);
  session.measure(809);
  session.fail("ui_error");
  await other.update("clear");
  session.changed();
  assert.equal(session.snapshot().engineRoundTrip.samples, 0);
  assert.equal(session.snapshot().incidents.length, 0);
  assert.equal(session.snapshot().startupMs, null);
  session.fail("timeout");
  await other.update("disable");
  session.changed();
  session.measure(780, "timeout");
  assert.equal(session.snapshot().enabled, false);
  assert.equal(session.snapshot().incidents.length, 0);
  await other.update("enable");
  session.changed();
  assert.equal(session.snapshot().enabled, true);
  assert.equal(session.snapshot().incidents.length, 0);
});

test("an unreachable desktop bridge leaves a usable local report", async () => {
  const { session } = fixture({ native: () => new Promise(() => {}) });
  session.fail("engine_start");
  await session.update("inspect");
  const result = session.snapshot();
  assert.equal(result.nativeStatus, "unavailable");
  assert.equal(result.incidents[0].kind, "engine_start");
});
