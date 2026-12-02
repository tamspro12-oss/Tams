/**
 * Canonical Supabase Auth redirect helpers for TAMS Pro.
 * Always resolves to the canonical public HTTPS origin (https://tamspro.online).
 * Never emits localhost, www, vercel.app, or legacy retired domains.
 */

export const PRODUCTION_APP_ORIGIN = "https://tamspro.online";

/**
 * Resolves the canonical origin to pass to Supabase Auth emailRedirectTo / redirectTo.
 * Always returns https://tamspro.online so email links never point to localhost,
 * preview hosts, 308-redirected www hosts, or retired domains.
 */
export function resolveAuthOrigin(_currentOrigin?: string): string {
  void _currentOrigin;
  return PRODUCTION_APP_ORIGIN;
}

/**
 * Builds the confirmation callback URL for Supabase emailRedirectTo.
 */
export function getAuthCallbackUrl(
  query?: Record<string, string>,
  currentOrigin?: string
): string {
  const base = `${resolveAuthOrigin(currentOrigin)}/auth/callback`;
  if (!query || Object.keys(query).length === 0) {
    return base;
  }
  const params = new URLSearchParams(query);
  return `${base}?${params.toString()}`;
}

/**
 * Builds a redirect URL for password recovery or auth flows on the active allowed origin.
 */
export function getAuthRedirectUrl(path: string, currentOrigin?: string): string {
  const normalizedPath = path.startsWith("/") ? path : `/${path}`;
  return `${resolveAuthOrigin(currentOrigin)}${normalizedPath}`;
}
