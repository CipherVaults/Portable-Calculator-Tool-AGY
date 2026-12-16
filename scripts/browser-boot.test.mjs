import assert from "node:assert/strict";
import { EventEmitter } from "node:events";
import { PassThrough } from "node:stream";
import test from "node:test";
import { waitForTestBrowser } from "./browser-boot.mjs";

function fakeBrowser() {
  const child = new EventEmitter();
  child.stderr = new PassThrough();
  return child;
}

function released(child) {
  assert.equal(child.listenerCount("exit"), 0);
  assert.equal(child.listenerCount("error"), 0);
  assert.equal(child.stderr.listenerCount("data"), 0);
}

test("a cold test browser can start after the old deadline", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const child = fakeBrowser();
  const ready = waitForTestBrowser(child);
  t.mock.timers.tick(16_000);
  child.stderr.write("starting\nDevTools listening on ws://127.0.0.1:47");
  child.stderr.write("589/devtools/browser/ex");
  child.stderr.write("ample\r\n");
  assert.equal(await ready, "ws://127.0.0.1:47589/devtools/browser/example");
  released(child);
});

test("a launch error fails immediately with the original reason", async () => {
  const child = fakeBrowser();
  const ready = waitForTestBrowser(child);
  const failure = new Error("missing executable");
  child.emit("error", failure);
  await assert.rejects(ready, error => error === failure);
  released(child);
});

test("an early exit includes the browser log", async () => {
  const child = fakeBrowser();
  const ready = waitForTestBrowser(child);
  child.stderr.write("test profile unavailable");
  child.emit("exit", 7, null);
  await assert.rejects(ready, /exited before startup \(7\)\.\ntest profile unavailable/);
  released(child);
});

test("the browser deadline still fails with a bounded log", async t => {
  t.mock.timers.enable({ apis: ["setTimeout"] });
  const child = fakeBrowser();
  const ready = waitForTestBrowser(child);
  child.stderr.write("old".repeat(6000) + "\nlast message");
  t.mock.timers.tick(60_000);
  await assert.rejects(ready, error => error.message.length < 8400 &&
    error.message.includes("60000 ms") && error.message.endsWith("last message"));
  released(child);
});
