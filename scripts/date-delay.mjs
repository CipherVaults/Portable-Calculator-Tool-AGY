/* Test only. Holds the delivery of real engine answers for one date operation. Install it with
 * page.addInitScript(delayDateReplies). Requests, answers, storage and the clock stay real.
 *   dateDelay.op      operation whose answers wait, or "" for none
 *   dateDelay.ms      how long each waits. A list gives one time per request, then 0
 *   dateDelay.log     every date request: op, input, start, sent (delivery time) */
export function delayDateReplies() {
  const post = Worker.prototype.postMessage;
  const listen = Worker.prototype.addEventListener;
  const workers = new WeakMap();
  const state = { op: "", ms: 0, log: [] };
  window.dateDelay = state;
  Worker.prototype.postMessage = function (message, ...rest) {
    if (message?.type === "call" && message.op?.startsWith("date.")) {
      if (!workers.has(this)) workers.set(this, new Map());
      const wait = state.op !== message.op ? 0 : Array.isArray(state.ms) ? state.ms.shift() || 0 : state.ms;
      const job = { op: message.op, input: JSON.parse(message.req), wait, start: Date.now(), sent: 0 };
      state.log.push(job);
      workers.get(this).set(message.id, job);
    }
    return post.call(this, message, ...rest);
  };
  Worker.prototype.addEventListener = function (type, listener, ...rest) {
    if (type !== "message" || typeof listener !== "function") return listen.call(this, type, listener, ...rest);
    return listen.call(this, type, function (event) {
      const job = workers.get(this)?.get(event.data?.id);
      const deliver = () => {
        if (job) job.sent = Date.now();
        return listener.call(this, event);
      };
      if (!job?.wait) return deliver();
      setTimeout(deliver, job.wait);
    }, ...rest);
  };
}
