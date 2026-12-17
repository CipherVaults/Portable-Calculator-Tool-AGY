// Each group owns its contexts and must finish before the shared browser
// closes. Start long sweeps first and keep concurrency bounded on small hosts.
export async function runBrowserGroups(label, checks) {
  const queue = checks.slice();
  const failures = [];
  const started = performance.now();
  async function runNext() {
    while (queue.length) {
      const check = queue.shift();
      try {
        await check();
      } catch (error) {
        failures.push(error);
        console.error(error);
      }
    }
  }
  await Promise.all(Array.from({ length: Math.min(3, checks.length) }, runNext));
  if (failures.length) throw new AggregateError(failures, label + " failed " + failures.length + " browser context checks");
  console.log(label + " passed " + checks.length + " browser context checks in " + Math.ceil((performance.now() - started) / 1000) + "s.");
}
