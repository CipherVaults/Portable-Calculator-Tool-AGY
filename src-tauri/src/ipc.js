// This application exchanges JSON commands through WebView IPC. Tauri's default
// transport first attempts a fetch, which a connect-src 'none' page must reject.
// Select its authenticated postMessage transport directly for both windows.
(() => {
  const invokeKey = __INVOKE_KEY__;
  Object.defineProperty(window.__TAURI_INTERNALS__, "postMessage", {
    value({ cmd, callback, error, payload, options }) {
      window.ipc.postMessage(JSON.stringify({
        cmd,
        callback,
        error,
        payload,
        options: { ...options, customProtocolIpcBlocked: true },
        __TAURI_INVOKE_KEY__: invokeKey,
      }));
    },
  });
})();
