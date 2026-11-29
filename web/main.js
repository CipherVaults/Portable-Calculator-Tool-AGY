(async function boot() {
  const statusEl = document.getElementById("status");
  const invoke = window.__TAURI__?.core?.invoke;
  if (!invoke) {
    if (statusEl) statusEl.textContent = "M1 web placeholder ready.";
    return;
  }
  try {
    const sentinel = await invoke("is_smoke_test");
    const versionsRaw = await invoke("engine_call", { op: "meta.versions", req: "{}" });
    const versions = JSON.parse(versionsRaw);
    if (statusEl) {
      statusEl.textContent =
        versions.ok === "true"
          ? `Engine ready (app ${versions.result.app})`
          : "Engine check failed.";
    }
    if (sentinel) {
      const ok =
        sentinel === "portable-calc-smoke-test" &&
        versions.ok === "true" &&
        versions.result?.api === 1;
      await invoke("report_smoke_result", {
        ok,
        detail: ok ? `app=${versions.result.app}` : versionsRaw,
      });
    }
  } catch (err) {
    if (statusEl) statusEl.textContent = "Startup error.";
    try {
      await invoke("report_smoke_result", {
        ok: false,
        detail: String(err),
      });
    } catch (_) {
      // ignore
    }
  }
})();
