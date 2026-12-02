const PRODUCTION_HOST = "tamspro.online";
const PRODUCTION_ORIGIN = `https://${PRODUCTION_HOST}`;
const INDEXNOW_KEY = "tamspro2026indexnow8f4c2a9b1e7d3f6a";
const INDEXNOW_KEY_LOCATION = `${PRODUCTION_ORIGIN}/${INDEXNOW_KEY}.txt`;
const PRIVATE_PATH_PREFIXES = [
  "/app",
  "/admin",
  "/login",
  "/signup",
  "/auth",
  "/reset-password",
  "/verify-email",
  "/confirm-email",
  "/subscription-expired",
  "/api",
];

function isPrivatePathname(pathname) {
  const lower = String(pathname || "").toLowerCase();
  return PRIVATE_PATH_PREFIXES.some(
    (prefix) => lower === prefix || lower.startsWith(`${prefix}/`)
  );
}

export function filterValidIndexNowUrls(urls) {
  if (!Array.isArray(urls)) return [];
  const valid = [];
  const seen = new Set();
  for (const raw of urls) {
    if (typeof raw !== "string") continue;
    const trimmed = raw.trim();
    if (!trimmed) continue;
    try {
      const parsed = new URL(trimmed.startsWith("/") ? `${PRODUCTION_ORIGIN}${trimmed}` : trimmed);
      if (parsed.hostname !== PRODUCTION_HOST) continue;
      if (isPrivatePathname(parsed.pathname)) continue;
      const normalized = parsed.toString();
      if (!seen.has(normalized)) {
        seen.add(normalized);
        valid.push(normalized);
      }
    } catch {
      // Ignore malformed URLs
    }
  }
  return valid.slice(0, 100);
}

export async function submitUrlsToIndexNow(urls) {
  const urlList = filterValidIndexNowUrls(urls);
  if (urlList.length === 0) {
    return { ok: false, status: 400, submitted: 0, message: "No valid tamspro.online URLs supplied." };
  }

  const response = await fetch("https://api.indexnow.org/indexnow", {
    method: "POST",
    headers: { "Content-Type": "application/json; charset=utf-8" },
    body: JSON.stringify({
      host: PRODUCTION_HOST,
      key: INDEXNOW_KEY,
      keyLocation: INDEXNOW_KEY_LOCATION,
      urlList,
    }),
  });

  return {
    ok: response.ok,
    status: response.status,
    submitted: urlList.length,
    urls: urlList,
  };
}

export async function POST(request) {
  try {
    const body = await request.json().catch(() => ({}));
    const result = await submitUrlsToIndexNow(body?.urls || []);
    return new Response(JSON.stringify(result), {
      status: result.ok ? 200 : result.status || 400,
      headers: { "Content-Type": "application/json; charset=utf-8" },
    });
  } catch (err) {
    return new Response(
      JSON.stringify({ ok: false, error: err instanceof Error ? err.message : "IndexNow request failed" }),
      {
        status: 500,
        headers: { "Content-Type": "application/json; charset=utf-8" },
      }
    );
  }
}

