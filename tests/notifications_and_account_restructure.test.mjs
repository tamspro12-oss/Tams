import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

import { resolveBrowserPushStatus } from "../src/lib/pushNotifications.ts";
import {
  extractCurrentSessionId,
  formatSessionExpiry,
  formatSessionTimestamp,
  parseUserAgentDevice,
} from "../src/lib/sessionUtils.ts";
import {
  buildSubscriptionAccessSummary,
  formatSubscriptionPlanLabel,
} from "../src/lib/accountSubscriptionDisplay.ts";

const ROOT = process.cwd();

function readFile(relPath) {
  return fs.readFileSync(path.join(ROOT, relPath), "utf8");
}

// ============================================================================
// CHANGE 1: First-time notification permission prompt & shared push helper
// ============================================================================

test("Change 1: resolveBrowserPushStatus handles all platforms and states", () => {
  const notEnabled = resolveBrowserPushStatus({
    isCapacitor: false,
    hasNativePushPlugin: false,
    isIOS: false,
    isStandaloneMode: false,
    hasNotificationApi: true,
    browserPermission: "default",
  });
  assert.equal(notEnabled.state, "not_enabled");
  assert.equal(notEnabled.canRequest, true);
  assert.equal(notEnabled.statusLabel, "Not enabled");

  const enabled = resolveBrowserPushStatus({
    isCapacitor: false,
    hasNativePushPlugin: false,
    isIOS: false,
    isStandaloneMode: false,
    hasNotificationApi: true,
    browserPermission: "granted",
  });
  assert.equal(enabled.state, "enabled");
  assert.equal(enabled.canRequest, false);
  assert.equal(enabled.statusLabel, "Enabled");

  const blocked = resolveBrowserPushStatus({
    isCapacitor: false,
    hasNativePushPlugin: false,
    isIOS: false,
    isStandaloneMode: false,
    hasNotificationApi: true,
    browserPermission: "denied",
  });
  assert.equal(blocked.state, "blocked");
  assert.equal(blocked.canRequest, false);
  assert.equal(blocked.statusLabel, "Blocked in browser");
  assert.match(blocked.helperMessage || "", /Allow/);

  const iosWeb = resolveBrowserPushStatus({
    isCapacitor: false,
    hasNativePushPlugin: false,
    isIOS: true,
    isStandaloneMode: false,
    hasNotificationApi: false,
  });
  assert.equal(iosWeb.state, "ios_install_required");
  assert.equal(iosWeb.canRequest, false);
  assert.match(iosWeb.helperMessage || "", /Home Screen/);

  const unsupported = resolveBrowserPushStatus({
    isCapacitor: false,
    hasNativePushPlugin: false,
    isIOS: false,
    isStandaloneMode: false,
    hasNotificationApi: false,
  });
  assert.equal(unsupported.state, "unsupported");
  assert.equal(unsupported.canRequest, false);

  const capacitorPrompt = resolveBrowserPushStatus({
    isCapacitor: true,
    hasNativePushPlugin: true,
    isIOS: true,
    isStandaloneMode: true,
    hasNotificationApi: false,
    nativePermission: "prompt",
  });
  assert.equal(capacitorPrompt.state, "not_enabled");
  assert.equal(capacitorPrompt.platform, "capacitor");
  assert.equal(capacitorPrompt.canRequest, true);
});

test("Change 1: Soft-ask modal copy, buttons, and first-time-only trigger", () => {
  const modalSrc = readFile("src/components/NotificationPermissionModal.tsx");
  assert.match(modalSrc, /Stay on top of your agency/);
  assert.match(modalSrc, /payment dues/);
  assert.match(modalSrc, /upcoming departures/);
  assert.match(modalSrc, /quotation follow-ups/);
  assert.match(modalSrc, /vendor dues/);
  assert.match(modalSrc, /Enable Notifications/);
  assert.match(modalSrc, /Maybe Later/);
  assert.match(modalSrc, /requestPushNotificationAccess/);
  assert.doesNotMatch(modalSrc, /Notification\.requestPermission/);

  const indexSrc = readFile("src/pages/Index.tsx");
  assert.match(indexSrc, /const isFirstTimePolicyAccept = !acknowledgment/);
  assert.match(indexSrc, /if \(success && isFirstTimePolicyAccept && user\?\.id\)/);
  assert.match(indexSrc, /hasSeenNotificationPrompt/);
  assert.match(indexSrc, /NotificationPermissionModal/);

  const hubSrc = readFile("src/pages/NotificationsHub.tsx");
  assert.match(hubSrc, /requestPushNotificationAccess/);
  assert.doesNotMatch(hubSrc, /Notification\.requestPermission/);
});

test("Change 1: Additive migration adds nullable column without touching existing rows", () => {
  const sql = readFile("supabase/migrations/20261203140000_add_notification_prompt_shown_at.sql");
  assert.match(sql, /ALTER TABLE public\.profiles/i);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS notification_prompt_shown_at TIMESTAMPTZ NULL/i);
  assert.doesNotMatch(sql, /\bDROP\b/i);
  assert.doesNotMatch(sql, /\bDELETE\b/i);
  assert.doesNotMatch(sql, /\bUPDATE\b/i);
});

// ============================================================================
// CHANGE 2: Settings -> Account restructure & session fixes
// ============================================================================

test("Change 2: formatSessionExpiry never returns 1970 or invalid dates", () => {
  assert.equal(formatSessionExpiry(null), null);
  assert.equal(formatSessionExpiry(undefined), null);
  assert.equal(formatSessionExpiry(""), null);
  assert.equal(formatSessionExpiry(0), null);
  assert.equal(formatSessionExpiry("0"), null);
  assert.equal(formatSessionExpiry("1970-01-01T00:00:00.000Z"), null);
  assert.equal(formatSessionExpiry("invalid-date"), null);

  const valid = formatSessionExpiry("2027-06-15T10:30:00.000Z");
  assert.ok(valid && valid.includes("2027"));
  assert.equal(formatSessionTimestamp("1970-01-01T00:00:00Z"), null);
});

test("Change 2: extractCurrentSessionId decodes session_id from JWT safely", () => {
  const header = Buffer.from(JSON.stringify({ alg: "HS256", typ: "JWT" })).toString("base64url");
  const payload = Buffer.from(JSON.stringify({ sub: "user-1", session_id: "sess-abc-123" })).toString("base64url");
  const token = `${header}.${payload}.sig`;

  assert.equal(extractCurrentSessionId(token), "sess-abc-123");
  assert.equal(extractCurrentSessionId(null), null);
  assert.equal(extractCurrentSessionId("bad.token"), null);
});

test("Change 2: parseUserAgentDevice detects browser, OS, and mobile", () => {
  const macChrome = parseUserAgentDevice(
    "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36"
  );
  assert.equal(macChrome.browser, "Chrome");
  assert.equal(macChrome.os, "macOS");
  assert.equal(macChrome.isMobile, false);

  const iosSafari = parseUserAgentDevice(
    "Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1"
  );
  assert.equal(iosSafari.browser, "Safari");
  assert.equal(iosSafari.os, "iOS");
  assert.equal(iosSafari.isMobile, true);
});

test("Change 2: buildSubscriptionAccessSummary formats plans and Lifetime Access accurately", () => {
  const now = new Date("2026-12-03T12:00:00.000Z");

  assert.equal(formatSubscriptionPlanLabel("free"), "Trial");
  assert.equal(formatSubscriptionPlanLabel("monthly"), "Monthly");
  assert.equal(formatSubscriptionPlanLabel("yearly"), "Yearly");
  assert.equal(formatSubscriptionPlanLabel("lifetime"), "Lifetime");

  const trial = buildSubscriptionAccessSummary({
    plan: "free",
    licenseStatus: "active",
    licenseExpiry: "2026-12-13T12:00:00.000Z",
    createdAt: "2026-12-01T12:00:00.000Z",
    isLifetime: false,
    now,
  });
  assert.equal(trial.planLabel, "Trial");
  assert.equal(trial.isLifetime, false);
  assert.equal(trial.daysLeftLabel, "10 days left");
  assert.ok(trial.startDateLabel);
  assert.ok(trial.expiryDateLabel);

  const lifetime = buildSubscriptionAccessSummary({
    plan: "lifetime",
    licenseStatus: "active",
    licenseExpiry: null,
    createdAt: "2025-01-01T00:00:00.000Z",
    isLifetime: true,
    now,
  });
  assert.equal(lifetime.planLabel, "Lifetime");
  assert.equal(lifetime.isLifetime, true);
  assert.equal(lifetime.daysLeftLabel, null);
});

test("Change 2: AccountSettings has exact 3 sub-tabs and hides Admin & Sub-Users from sub-users", () => {
  const src = readFile("src/components/AccountSettings.tsx");
  assert.match(src, /Admin &amp; Sub-Users/);
  assert.match(src, /Security &amp; Password/);
  assert.match(src, /Legal &amp; Support/);
  assert.doesNotMatch(src, /Admin & Subscription/);
  assert.match(src, /canViewAdminTab = !roleLoading && \(isAdmin \|\| !isSubUser\)/);
});

test("Change 2: AdminAccountInfo has 4 stacked cards, This device badge, global Logout All, and no 1970 fallback", () => {
  const src = readFile("src/components/AdminAccountInfo.tsx");
  assert.match(src, /Agency Profile/);
  assert.match(src, /Subscription &amp; Access/);
  assert.match(src, /<SubUserManagement \/>/);
  assert.match(src, /Active Login Sessions/);
  assert.match(src, /This device/);
  assert.match(src, /This will log you out of all devices, including this one\./);
  assert.match(src, /signOut\(\{ scope: "global" \}\)/);
  assert.match(src, /formatSessionExpiry/);
});

test("Release 3.8.3: version metadata synced across package.json, versionManager, PublicHomepage, and app-version", () => {
  const pkg = JSON.parse(readFile("package.json"));
  assert.equal(pkg.version, "3.8.3");

  const vmSrc = readFile("src/lib/versionManager.ts");
  assert.match(vmSrc, /"3\.8\.3":/);

  const homeSrc = readFile("src/pages/PublicHomepage.tsx");
  assert.match(homeSrc, /softwareVersion: "3\.8\.3"/);

  const edgeSrc = readFile("supabase/functions/app-version/index.ts");
  assert.match(edgeSrc, /CURRENT_VERSION = '3\.8\.3'/);
  assert.match(edgeSrc, /'3\.8\.3':/);
});

