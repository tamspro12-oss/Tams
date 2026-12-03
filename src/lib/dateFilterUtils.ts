import {
  format,
  startOfDay,
  endOfDay,
  startOfMonth,
  endOfMonth,
  startOfYear,
  endOfYear,
  isWithinInterval,
  parseISO,
  isValid,
} from "date-fns";
import { getKarachiTodayNoon } from "@/lib/karachiTime";

export type DateRangePreset =
  | "today"
  | "this_month"
  | "this_year"
  | "all"
  | "custom";

export type DatePresetKey = DateRangePreset;

export interface DateRangeFilterValue {
  preset: DateRangePreset;
  customFrom?: string;
  customTo?: string;
}

export type DatePresetFilterValue = DateRangeFilterValue;

export const DATE_RANGE_PRESETS: { key: DateRangePreset; label: string }[] = [
  { key: "today", label: "Today" },
  { key: "this_month", label: "This Month" },
  { key: "this_year", label: "This Year" },
  { key: "all", label: "All Time" },
  { key: "custom", label: "Custom Range" },
];

export const DATE_PRESETS = DATE_RANGE_PRESETS;

export function parseDateSafe(rawDate: string | Date | null | undefined): Date | null {
  if (!rawDate) return null;
  if (rawDate instanceof Date) return isValid(rawDate) ? rawDate : null;

  if (typeof rawDate === "string") {
    const trimmed = rawDate.trim();
    // Plain YYYY-MM-DD dates stay on their calendar day (no UTC shift)
    const plainMatch = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})$/);
    if (plainMatch) {
      const year = parseInt(plainMatch[1], 10);
      const month = parseInt(plainMatch[2], 10) - 1;
      const day = parseInt(plainMatch[3], 10);
      const localNoon = new Date(year, month, day, 12, 0, 0);
      if (isValid(localNoon)) return localNoon;
    }

    // Full ISO timestamps (like Supabase created_at) convert to Asia/Karachi calendar day
    if (trimmed.includes("T") || trimmed.includes(" ")) {
      const parsedDt = new Date(trimmed);
      if (isValid(parsedDt)) {
        const ymd = new Intl.DateTimeFormat("en-CA", {
          timeZone: "Asia/Karachi",
          year: "numeric",
          month: "2-digit",
          day: "2-digit",
        }).format(parsedDt);
        if (/^\d{4}-\d{2}-\d{2}$/.test(ymd)) {
          const [y, m, d] = ymd.split("-").map((n) => parseInt(n, 10));
          const karachiNoon = new Date(y, m - 1, d, 12, 0, 0);
          if (isValid(karachiNoon)) return karachiNoon;
        }
      }
    }

    const match = trimmed.match(/^(\d{4})-(\d{2})-(\d{2})/);
    if (match) {
      const year = parseInt(match[1], 10);
      const month = parseInt(match[2], 10) - 1;
      const day = parseInt(match[3], 10);
      const localNoon = new Date(year, month, day, 12, 0, 0);
      if (isValid(localNoon)) return localNoon;
    }

    const parsed = parseISO(trimmed);
    if (isValid(parsed)) return parsed;

    const fallback = new Date(trimmed);
    if (isValid(fallback)) return fallback;
  }

  return null;
}

export function getDateRangeForPreset(
  preset: DateRangePreset,
  customFrom?: string,
  customTo?: string,
  baseDate: Date = getKarachiTodayNoon()
): { start: Date; end: Date } | null {
  if (preset === "all") return null;

  const anchor = getKarachiTodayNoon(baseDate);

  switch (preset) {
    case "today":
      return { start: startOfDay(anchor), end: endOfDay(anchor) };
    case "this_month":
      return { start: startOfMonth(anchor), end: endOfMonth(anchor) };
    case "this_year":
      return { start: startOfYear(anchor), end: endOfYear(anchor) };
    case "custom": {
      if (!customFrom) return null;
      const parsedStart = parseDateSafe(customFrom) || parseISO(customFrom);
      const parsedEnd = customTo
        ? parseDateSafe(customTo) || parseISO(customTo)
        : parsedStart;
      if (!isValid(parsedStart) || !isValid(parsedEnd)) return null;
      const s = startOfDay(parsedStart);
      const e = endOfDay(parsedEnd);
      if (s > e) return null;
      return { start: s, end: e };
    }
    default:
      return null;
  }
}

export function getDateRangeYmd(
  preset: DateRangePreset,
  customFrom?: string,
  customTo?: string,
  baseDate: Date = getKarachiTodayNoon()
): { fromDate: string | null; toDate: string | null } {
  const range = getDateRangeForPreset(preset, customFrom, customTo, baseDate);
  if (!range) return { fromDate: null, toDate: null };
  return {
    fromDate: format(range.start, "yyyy-MM-dd"),
    toDate: format(range.end, "yyyy-MM-dd"),
  };
}

export function formatDateRangeLabel(value: DateRangeFilterValue): string {
  if (value.preset === "custom" && value.customFrom) {
    const startDt = parseDateSafe(value.customFrom);
    const endDt = value.customTo ? parseDateSafe(value.customTo) : startDt;
    if (startDt && endDt) {
      return `${format(startDt, "dd MMM")} - ${format(endDt, "dd MMM")}`;
    }
    return "Custom Range";
  }
  const found = DATE_RANGE_PRESETS.find((p) => p.key === value.preset);
  return found ? found.label : "This Month";
}

export function isDateWithinPreset(
  rawDate: string | Date | null | undefined,
  preset: DateRangePreset,
  customFrom?: string,
  customTo?: string
): boolean {
  if (preset === "all") return true;
  if (!rawDate) return false;

  const date = parseDateSafe(rawDate);
  if (!date) return false;

  const range = getDateRangeForPreset(preset, customFrom, customTo);
  if (!range) return true;

  return isWithinInterval(date, range);
}
