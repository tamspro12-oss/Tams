export const AGENCY_TEMPLATE_KEYS = [
  "invoice_template",
  "booking_template",
  "reminder_templates",
] as const;

export type AgencyTemplateKey = (typeof AGENCY_TEMPLATE_KEYS)[number];

export const LEGACY_TEMPLATE_STORAGE_KEYS = [
  ...AGENCY_TEMPLATE_KEYS,
  "agency_logo",
] as const;

export const TEMPLATE_SYNC_PREFIX = "tams_template_synced:";
export const TEMPLATE_PENDING_PREFIX = "tams_template_pending:";

export interface SimpleStorageLike {
  length: number;
  key(index: number): string | null;
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

export function isTemplateStorageKey(key: string): boolean {
  return (LEGACY_TEMPLATE_STORAGE_KEYS as readonly string[]).includes(key);
}

export function scopedTemplateStorageKey(
  agencyId: string,
  key: AgencyTemplateKey | string
): string {
  return `tams_agency_template:${agencyId}:${key}`;
}

export function templateSyncedMarkerKey(agencyId: string, key: string): string {
  return `${TEMPLATE_SYNC_PREFIX}${agencyId}:${key}`;
}

export function templatePendingMarkerKey(key: string, agencyId?: string | null): string {
  return agencyId
    ? `${TEMPLATE_PENDING_PREFIX}${agencyId}:${key}`
    : `${TEMPLATE_PENDING_PREFIX}${key}`;
}

export function hasAnySyncedMarkerForKey(storage: SimpleStorageLike, key: string): boolean {
  const suffix = `:${key}`;
  for (let i = 0; i < storage.length; i++) {
    const k = storage.key(i);
    if (k && k.startsWith(TEMPLATE_SYNC_PREFIX) && k.endsWith(suffix)) {
      if (storage.getItem(k) === "1") {
        return true;
      }
    }
  }
  return false;
}

export function markTemplatePending(
  storage: SimpleStorageLike,
  key: string,
  agencyId?: string | null
): void {
  if (!agencyId) return;
  try {
    storage.setItem(templatePendingMarkerKey(key, agencyId), "1");
    storage.removeItem(templateSyncedMarkerKey(agencyId, key));
  } catch {
    // Ignore storage quota / privacy errors
  }
}

export function markTemplateSynced(
  storage: SimpleStorageLike,
  agencyId: string,
  key: string
): void {
  try {
    storage.removeItem(templatePendingMarkerKey(key, agencyId));
    storage.removeItem(templatePendingMarkerKey(key));
    storage.setItem(templateSyncedMarkerKey(agencyId, key), "1");
  } catch {
    // Ignore storage quota / privacy errors
  }
}

/**
 * Logout/cache cleanup must NEVER erase agency-scoped pending templates,
 * while always removing unscoped legacy keys so they cannot bleed across agencies.
 */
export function shouldPreserveStorageKeyOnClear(
  key: string,
  storage: SimpleStorageLike,
  preservedUiPrefKeys: ReadonlySet<string>
): boolean {
  if (!key) return false;
  if (preservedUiPrefKeys.has(key) || key.startsWith("sb-")) {
    return true;
  }

  // Never preserve unscoped legacy template/logo keys.
  if (isTemplateStorageKey(key)) {
    return false;
  }

  if (key.startsWith(TEMPLATE_PENDING_PREFIX)) {
    const rest = key.slice(TEMPLATE_PENDING_PREFIX.length);
    const colonIdx = rest.indexOf(":");
    // Unscoped `tams_template_pending:<key>` must be removed on logout.
    if (colonIdx <= 0) return false;
    const agencyId = rest.slice(0, colonIdx);
    const templateKey = rest.slice(colonIdx + 1);
    return (
      storage.getItem(key) === "1" &&
      storage.getItem(scopedTemplateStorageKey(agencyId, templateKey)) !== null
    );
  }

  if (key.startsWith("tams_agency_template:")) {
    const rest = key.slice("tams_agency_template:".length);
    const colonIdx = rest.indexOf(":");
    if (colonIdx <= 0) return false;
    const agencyId = rest.slice(0, colonIdx);
    const templateKey = rest.slice(colonIdx + 1);
    return storage.getItem(templatePendingMarkerKey(templateKey, agencyId)) === "1";
  }

  if (key.startsWith(TEMPLATE_SYNC_PREFIX)) {
    return true;
  }

  return false;
}
