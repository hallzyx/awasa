// OAuth redirect URIs are stored and compared exactly; never fetch these URLs.
export function validRedirectUri(value) {
  if (typeof value !== 'string' || value.length > 512 || !value ||
      /[\s\u0000-\u001f\u007f\\#*]/u.test(value)) return false;
  try {
    const url = new URL(value);
    if (!url.hostname || url.username || url.password) return false;
    // Avoid parsed destinations differing from the approved literal. A bare origin is OK.
    if (url.href !== value && url.href !== value + '/') return false;
    if (url.protocol === 'https:') return value.startsWith('https://');
    // Explicit loopback-only HTTP for native clients; no arbitrary hosts,
    // dynamic port wildcards, private network IPs or custom URI schemes.
    const local = /^http:\/\/(localhost|127\.0\.0\.1|\[::1\]):([0-9]+)(?:\/|\?|$)/.exec(value);
    return Boolean(local && Number(local[2]) >= 1024 && Number(local[2]) <= 65535);
  } catch { return false; }
}

export function isLoopbackRedirect(value) {
  return validRedirectUri(value) && value.startsWith('http://');
}

// Gemini custom apps can register a user-bound redirect on any of Google's
// three documented hosts, each with /r/ (redirect) or /a/. Never allow a
// wildcard at authorization/token time; the registered URI must match exactly.
const geminiCallback = /^https:\/\/oauth-redirect(?:-sandbox|-test)?\.googleusercontent\.com\/[ra]\/(user_bound_custom-mcp-[A-Za-z0-9_-]+)$/;
export function geminiRedirectId(value) {
  if (!validRedirectUri(value)) return null;
  return geminiCallback.exec(value)?.[1] || null;
}

export function validGeminiRegistration(uris) {
  if (!Array.isArray(uris) || !uris.length || uris.length > 6 || new Set(uris).size !== uris.length) return false;
  const id = geminiRedirectId(uris[0]);
  return Boolean(id && uris.every(uri => geminiRedirectId(uri) === id));
}
