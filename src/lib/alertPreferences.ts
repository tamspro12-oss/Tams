export const DEFAULT_DAYS_BEFORE_DEPARTURE = 2;
export const DEFAULT_DAYS_BEFORE_DUE_DATE = 1;

export const MIN_DAYS_BEFORE_DEPARTURE = 1;
export const MAX_DAYS_BEFORE_DEPARTURE = 30;

export const MIN_DAYS_BEFORE_DUE_DATE = 1;
export const MAX_DAYS_BEFORE_DUE_DATE = 14;

export const ALERT_PREFERENCES_STORAGE_KEY = "tams_alert_preferences_v3";
export const LEGACY_ALERT_PREFERENCES_STORAGE_KEY = "tams_alert_preferences_v2";

export interface AlertPreferences {
  pendingClientPayment: boolean;
  invoiceOverdue: boolean;
  paymentDueSoon: boolean;
  vendorPayableDue: boolean;
  upcomingDeparture: boolean;
  returnDateApproaching: boolean;
  pendingRefund: boolean;
  recurringExpenseDue: boolean;
  queryQuoteFollowUp: boolean;
  endOfDayReminder: boolean;
  lowBalanceAlert: boolean;
  daysBeforeDeparture: number;
  daysBeforeDueDate: number;
  endOfDayTime: string;
  quietHoursStart: string;
  quietHoursEnd: string;
  lowBalanceThreshold: number;
  soundEnabled: boolean;
  pushEnabled: boolean;
}

export const DEFAULT_PREFERENCES: AlertPreferences = {
  pendingClientPayment: true,
  invoiceOverdue: true,
  paymentDueSoon: true,
  vendorPayableDue: true,
  upcomingDeparture: true,
  returnDateApproaching: true,
  pendingRefund: true,
  recurringExpenseDue: true,
  queryQuoteFollowUp: true,
  endOfDayReminder: true,
  lowBalanceAlert: true,
  daysBeforeDeparture: DEFAULT_DAYS_BEFORE_DEPARTURE,
  daysBeforeDueDate: DEFAULT_DAYS_BEFORE_DUE_DATE,
  endOfDayTime: "19:00",
  quietHoursStart: "22:00",
  quietHoursEnd: "08:00",
  lowBalanceThreshold: 0,
  soundEnabled: true,
  pushEnabled: false,
};

function clampDays(value: unknown, fallback: number, min: number, max: number): number {
  if (value === null || value === undefined || value === "") {
    return fallback;
  }
  const num = Number(value);
  if (!Number.isFinite(num) || num <= 0) {
    return fallback;
  }
  const intVal = Math.trunc(num);
  if (intVal < min) return min;
  if (intVal > max) return max;
  return intVal;
}

export function clampDaysBeforeDeparture(value: unknown): number {
  return clampDays(
    value,
    DEFAULT_DAYS_BEFORE_DEPARTURE,
    MIN_DAYS_BEFORE_DEPARTURE,
    MAX_DAYS_BEFORE_DEPARTURE
  );
}

export function clampDaysBeforeDueDate(value: unknown): number {
  return clampDays(
    value,
    DEFAULT_DAYS_BEFORE_DUE_DATE,
    MIN_DAYS_BEFORE_DUE_DATE,
    MAX_DAYS_BEFORE_DUE_DATE
  );
}

export function normalizeAlertPreferences(raw?: Partial<AlertPreferences> | null): AlertPreferences {
  const merged = {
    ...DEFAULT_PREFERENCES,
    ...(raw && typeof raw === "object" ? raw : {}),
  };

  const rawThreshold = Number(merged.lowBalanceThreshold);

  return {
    ...merged,
    daysBeforeDeparture: clampDaysBeforeDeparture(merged.daysBeforeDeparture),
    daysBeforeDueDate: clampDaysBeforeDueDate(merged.daysBeforeDueDate),
    lowBalanceThreshold: Number.isFinite(rawThreshold) ? rawThreshold : 0,
  };
}

export function migrateLegacyLocalPreferences(
  legacyRaw?: Partial<AlertPreferences> | null
): Partial<AlertPreferences> | null {
  if (!legacyRaw || typeof legacyRaw !== "object" || Array.isArray(legacyRaw)) {
    return null;
  }
  const migrated: Partial<AlertPreferences> = { ...legacyRaw };
  if (Number(migrated.daysBeforeDeparture) === 7) {
    delete migrated.daysBeforeDeparture;
  }
  if (Number(migrated.daysBeforeDueDate) === 3) {
    delete migrated.daysBeforeDueDate;
  }
  return migrated;
}

export interface ReminderSettingsPreferencesRow {
  days_before_departure?: number | null;
  days_before_due_date?: number | null;
  alert_preferences?: Record<string, unknown> | null;
}

export function mergeReminderSettingsToPreferences(
  row?: ReminderSettingsPreferencesRow | null,
  localFallback?: Partial<AlertPreferences> | null
): AlertPreferences {
  const rowAlertPrefs =
    row?.alert_preferences && typeof row.alert_preferences === "object" && !Array.isArray(row.alert_preferences)
      ? (row.alert_preferences as Partial<AlertPreferences>)
      : {};

  const merged: Partial<AlertPreferences> = {
    ...DEFAULT_PREFERENCES,
    ...(localFallback && typeof localFallback === "object" ? localFallback : {}),
    ...rowAlertPrefs,
  };

  if (row && typeof row.days_before_departure === "number" && Number.isFinite(row.days_before_departure)) {
    merged.daysBeforeDeparture = row.days_before_departure;
  }
  if (row && typeof row.days_before_due_date === "number" && Number.isFinite(row.days_before_due_date)) {
    merged.daysBeforeDueDate = row.days_before_due_date;
  }

  return normalizeAlertPreferences(merged);
}

export function buildReminderSettingsUpsertPayload(agencyId: string, prefs: AlertPreferences) {
  const normalized = normalizeAlertPreferences(prefs);
  return {
    agency_id: agencyId,
    days_before_departure: normalized.daysBeforeDeparture,
    days_before_due_date: normalized.daysBeforeDueDate,
    alert_preferences: normalized,
    updated_at: new Date().toISOString(),
  };
}

