// The embedded engine and the selected sound bank share this path.
// Older WebViews can decode in a single pass without mapping every byte
// through a callback or building a temporary array of boxed numbers.
export function decodeBase64(b64) {
  const clean = b64.replace(/\s+/g, "");
  if (typeof Uint8Array.fromBase64 === "function") return Uint8Array.fromBase64(clean);
  const bin = atob(clean);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
