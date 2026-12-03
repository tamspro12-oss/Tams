import { format } from "date-fns";

export function extractCurrentSessionId(accessToken?: string | null): string | null {
  if (!accessToken || typeof accessToken !== "string") return null;
  const parts = accessToken.split(".");
  if (parts.length < 2) return null;

  try {
    const base64 = parts[1].replace(/-/g, "+").replace(/_/g, "/");
    const padded = base64.padEnd(base64.length + ((4 - (base64.length % 4)) % 4), "=");
    const json = atob(padded);
    const payload = JSON.parse(json) as { session_id?: unknown };
    return typeof payload.session_id === "string" && payload.session_id.trim().length > 0
      ? payload.session_id
      : null;
  } catch {
    return null;
  }
}

export function parseValidDate(value?: string | number | null): Date | null {
  if (value === null || value === undefined || value === "" || value === 0 || value === "0") {
    return null;
  }
  const date = new Date(value);
  const ms = date.getTime();
  if (Number.isNaN(ms) || ms <= 0 || date.getUTCFullYear() <= 1970) {
    return null;
  }
  return date;
}

export function formatSessionTimestamp(value?: string | number | null): string | null {
  const parsed = parseValidDate(value);
  if (!parsed) return null;
  return format(parsed, "MMM dd, yyyy HH:mm");
}

export function formatSessionExpiry(notAfter?: string | number | null): string | null {
  return formatSessionTimestamp(notAfter);
}

export function parseUserAgentDevice(userAgent?: string | null): {
  browser: string;
  os: string;
  isMobile: boolean;
} {
  const ua = userAgent || "";
  const lower = ua.toLowerCase();

  const isMobile =
    lower.includes("mobile") ||
    lower.includes("android") ||
    lower.includes("iphone") ||
    lower.includes("ipad") ||
    lower.includes("ipod");

  let browser = "Unknown Browser";
  if (/Edg\//i.test(ua)) browser = "Edge";
  else if (/OPR\/|Opera/i.test(ua)) browser = "Opera";
  else if (/CriOS\/|Chrome\//i.test(ua)) browser = "Chrome";
  else if (/FxiOS\/|Firefox\//i.test(ua)) browser = "Firefox";
  else if (/Safari\//i.test(ua)) browser = "Safari";

  let os = "Unknown OS";
  if (/iPhone|iPad|iPod/i.test(ua)) os = "iOS";
  else if (/Android/i.test(ua)) os = "Android";
  else if (/Windows/i.test(ua)) os = "Windows";
  else if (/Mac OS X|Macintosh/i.test(ua)) os = "macOS";
  else if (/Linux/i.test(ua)) os = "Linux";

  return { browser, os, isMobile };
}

