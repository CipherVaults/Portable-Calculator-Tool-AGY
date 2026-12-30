// Test only. Delay the next real worker reply for a chosen operation until the test releases it.
// Other jobs, including those from a different worker with the same message ID, continue normally.
export function controlDateDelivery() {
  const post = Worker.prototype.postMessage;
  const listen = Worker.prototype.addEventListener;
  let held;
  window.dateDelivery = {
    hold(op) {
      if (held) throw Error("A date reply is already delayed");
      held = { op };
    },
    get waiting() { return Boolean(held?.send); },
    release() {
      const reply = held;
      held = null;
      reply.send();
    },
  };
  Worker.prototype.postMessage = function (message, ...rest) {
    if (held && !held.worker && message?.type === "call" && message.op === held.op) {
      held.worker = this;
      held.id = message.id;
    }
    return post.call(this, message, ...rest);
  };
  Worker.prototype.addEventListener = function (type, listener, ...rest) {
    if (type !== "message" || typeof listener !== "function") return listen.call(this, type, listener, ...rest);
    return listen.call(this, type, function (event) {
      if (held?.worker !== this || held.id !== event.data?.id) return listener.call(this, event);
      held.send = () => listener.call(this, event);
    }, ...rest);
  };
}

export async function withDatePage(browser, server, run) {
  const page = await browser.newPage({ viewport: { width: 1366, height: 844 } });
  const errors = [];
  page.on("pageerror", error => errors.push(error.message));
  await page.addInitScript(controlDateDelivery);
  try {
    await page.goto(server.url + "/?view=date&lang=en");
    await page.locator("html[data-engine-ready=true]").waitFor({ state: "attached" });
    const delivery = {
      hold: op => page.evaluate(name => window.dateDelivery.hold(name), op.includes(".") ? op : "date." + op),
      waiting: () => page.waitForFunction(() => window.dateDelivery.waiting),
      release: () => page.evaluate(() => window.dateDelivery.release()),
    };
    await run(page, delivery);
    if (errors.length) throw Error(errors.join("\n"));
  } finally { await page.close(); }
}
