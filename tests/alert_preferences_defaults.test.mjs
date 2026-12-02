import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import {
  DEFAULT_DAYS_BEFORE_DEPARTURE,
  DEFAULT_DAYS_BEFORE_DUE_DATE,
  DEFAULT_PREFERENCES,
  clampDaysBeforeDeparture,
  clampDaysBeforeDueDate,
  normalizeAlertPreferences,
  migrateLegacyLocalPreferences,
  mergeReminderSettingsToPreferences,
  buildReminderSettingsUpsertPayload,
} from "../src/lib/alertPreferences.ts";

const rootDir = process.cwd();

test("DEFAULT_PREFERENCES presets 2 days before departure and 1 day before due date", () => {
  assert.equal(DEFAULT_DAYS_BEFORE_DEPARTURE, 2);
  assert.equal(DEFAULT_DAYS_BEFORE_DUE_DATE, 1);
  assert.equal(DEFAULT_PREFERENCES.daysBeforeDeparture, 2);
  assert.equal(DEFAULT_PREFERENCES.daysBeforeDueDate, 1);
});

test("clampDaysBeforeDeparture and clampDaysBeforeDueDate handle edge values safely", () => {
  assert.equal(clampDaysBeforeDeparture(undefined), 2);
  assert.equal(clampDaysBeforeDeparture(""), 2);
  assert.equal(clampDaysBeforeDeparture(0), 2);
  assert.equal(clampDaysBeforeDeparture(-5), 2);
  assert.equal(clampDaysBeforeDeparture(Number.NaN), 2);
  assert.equal(clampDaysBeforeDeparture(2), 2);
  assert.equal(clampDaysBeforeDeparture(15), 15);
  assert.equal(clampDaysBeforeDeparture(99), 30);

  assert.equal(clampDaysBeforeDueDate(undefined), 1);
  assert.equal(clampDaysBeforeDueDate(""), 1);
  assert.equal(clampDaysBeforeDueDate(0), 1);
  assert.equal(clampDaysBeforeDueDate(-2), 1);
  assert.equal(clampDaysBeforeDueDate(Number.NaN), 1);
  assert.equal(clampDaysBeforeDueDate(1), 1);
  assert.equal(clampDaysBeforeDueDate(5), 5);
  assert.equal(clampDaysBeforeDueDate(45), 14);
});

test("migrateLegacyLocalPreferences drops old 7/3 defaults while keeping user toggles and custom values", () => {
  const migratedDefaults = migrateLegacyLocalPreferences({
    daysBeforeDeparture: 7,
    daysBeforeDueDate: 3,
    soundEnabled: false,
    endOfDayTime: "21:30",
  });
  assert.equal("daysBeforeDeparture" in migratedDefaults, false);
  assert.equal("daysBeforeDueDate" in migratedDefaults, false);
  assert.equal(migratedDefaults.soundEnabled, false);
  assert.equal(migratedDefaults.endOfDayTime, "21:30");

  const normalizedFromMigrated = normalizeAlertPreferences(migratedDefaults);
  assert.equal(normalizedFromMigrated.daysBeforeDeparture, 2);
  assert.equal(normalizedFromMigrated.daysBeforeDueDate, 1);
  assert.equal(normalizedFromMigrated.soundEnabled, false);

  const migratedCustom = migrateLegacyLocalPreferences({
    daysBeforeDeparture: 5,
    daysBeforeDueDate: 4,
  });
  assert.equal(migratedCustom.daysBeforeDeparture, 5);
  assert.equal(migratedCustom.daysBeforeDueDate, 4);
});

test("mergeReminderSettingsToPreferences prefers DB columns and falls back to 2/1", () => {
  const emptyMerged = mergeReminderSettingsToPreferences(null, null);
  assert.equal(emptyMerged.daysBeforeDeparture, 2);
  assert.equal(emptyMerged.daysBeforeDueDate, 1);

  const dbMerged = mergeReminderSettingsToPreferences(
    {
      days_before_departure: 2,
      days_before_due_date: 1,
      alert_preferences: {
        soundEnabled: false,
        daysBeforeDeparture: 9,
        daysBeforeDueDate: 6,
      },
    },
    { daysBeforeDeparture: 5, daysBeforeDueDate: 4 }
  );
  assert.equal(dbMerged.daysBeforeDeparture, 2);
  assert.equal(dbMerged.daysBeforeDueDate, 1);
  assert.equal(dbMerged.soundEnabled, false);
});

test("buildReminderSettingsUpsertPayload emits clamped Supabase payload", () => {
  const payload = buildReminderSettingsUpsertPayload("agency-123", {
    ...DEFAULT_PREFERENCES,
    daysBeforeDeparture: 0,
    daysBeforeDueDate: 99,
  });
  assert.equal(payload.agency_id, "agency-123");
  assert.equal(payload.days_before_departure, 2);
  assert.equal(payload.days_before_due_date, 14);
  assert.equal(payload.alert_preferences.daysBeforeDeparture, 2);
  assert.equal(payload.alert_preferences.daysBeforeDueDate, 14);
  assert.ok(typeof payload.updated_at === "string" && payload.updated_at.length > 10);
});

test("Static guardrails: zero leftover 7/3 fallbacks in UI/hook and migration defines 2/1 defaults", () => {
  const alertsHook = fs.readFileSync(path.join(rootDir, "src/hooks/useUnifiedAlerts.ts"), "utf8");
  const hubPage = fs.readFileSync(path.join(rootDir, "src/pages/NotificationsHub.tsx"), "utf8");
  const migrationSql = fs.readFileSync(
    path.join(rootDir, "supabase/migrations/20261202140000_alert_timing_threshold_defaults.sql"),
    "utf8"
  );

  assert.equal(/daysBeforeDeparture\s*\|\|\s*7/.test(alertsHook), false);
  assert.equal(/daysBeforeDueDate\s*\|\|\s*3/.test(alertsHook), false);
  assert.equal(/\|\|\s*7/.test(hubPage), false);
  assert.equal(/\|\|\s*3/.test(hubPage), false);

  assert.ok(migrationSql.includes("days_before_departure INTEGER NOT NULL DEFAULT 2"));
  assert.ok(migrationSql.includes("days_before_due_date INTEGER NOT NULL DEFAULT 1"));
  assert.ok(migrationSql.includes("reminder_settings_days_before_departure_check"));
  assert.ok(migrationSql.includes("reminder_settings_days_before_due_date_check"));
  assert.ok(migrationSql.includes("NOTIFY pgrst, 'reload schema';"));
});

