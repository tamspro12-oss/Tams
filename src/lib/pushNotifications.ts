import type { QueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { isCapacitorNative, isIOSDevice, isStandalone } from "@/lib/pwaInstall";
import {
  ALERT_PREFERENCES_STORAGE_KEY,
  buildReminderSettingsUpsertPayload,
  normalizeAlertPreferences,
  type AlertPreferences,
  type ReminderSettingsPreferencesRow,
} from "@/lib/alertPreferences";

export type PushPermissionState =
  | "not_enabled"
  | "enabled"
  | "blocked"
  | "ios_install_required"
  | "unsupported";

export interface PushPermissionInfo {
  state: PushPermissionState;
  platform: "capacitor" | "ios_web" | "web" | "unsupported";
  canRequest: boolean;
  statusLabel: string;
  helperMessage?: string;
}

export interface PushRequestResult {
  state: PushPermissionState;
  granted: boolean;
  dismissed?: boolean;
  message: string;
}

interface CapacitorPushNotificationsPlugin {
  checkPermissions?: () => Promise<{ receive?: string }>;
  requestPermissions?: () => Promise<{ receive?: string }>;
  register?: () => Promise<void>;
}

const PROMPT_SHOWN_STORAGE_PREFIX = "tams_notification_prompt_shown_v1_";

function getPromptShownStorageKey(userId: string): string {
  return `${PROMPT_SHOWN_STORAGE_PREFIX}${userId}`;
}

export function getCapacitorPushPlugin(): CapacitorPushNotificationsPlugin | null {
  if (typeof window === "undefined") return null;
  const cap = (window as unknown as { Capacitor?: { Plugins?: { PushNotifications?: CapacitorPushNotificationsPlugin } } })
    .Capacitor;
  const plugin = cap?.Plugins?.PushNotifications;
  if (!plugin || typeof plugin.requestPermissions !== "function") {
    return null;
  }
  return plugin;
}

export interface ResolveBrowserPushStatusInput {
  isCapacitor: boolean;
  hasNativePushPlugin: boolean;
  isIOS: boolean;
  isStandaloneMode: boolean;
  hasNotificationApi: boolean;
  browserPermission?: "default" | "denied" | "granted";
  nativePermission?: string | null;
}

export function resolveBrowserPushStatus(
  input: ResolveBrowserPushStatusInput
): PushPermissionInfo {
  if (input.isCapacitor && input.hasNativePushPlugin) {
    const perm = (input.nativePermission || "").toLowerCase();
    if (perm === "granted") {
      return {
        state: "enabled",
        platform: "capacitor",
        canRequest: false,
        statusLabel: "Enabled",
      };
    }
    if (perm === "denied") {
      return {
        state: "blocked",
        platform: "capacitor",
        canRequest: false,
        statusLabel: "Blocked in device settings",
        helperMessage:
          "Notifications are disabled in your device settings. Open system settings for TAMS Pro and allow notifications.",
      };
    }
    return {
      state: "not_enabled",
      platform: "capacitor",
      canRequest: true,
      statusLabel: "Not enabled",
    };
  }

  if (input.isIOS && !input.isStandaloneMode && !input.isCapacitor) {
    return {
      state: "ios_install_required",
      platform: "ios_web",
      canRequest: false,
      statusLabel: "Add to Home Screen",
      helperMessage:
        "On iPhone and iPad, browser notification permission is available after adding TAMS Pro to your Home Screen (tap Share → Add to Home Screen, then open the app). Alerts currently appear in-app while TAMS Pro is open.",
    };
  }

  if (!input.hasNotificationApi) {
    return {
      state: "unsupported",
      platform: "unsupported",
      canRequest: false,
      statusLabel: "Not supported",
      helperMessage:
        "Browser notifications are not supported in this browser. Alerts will still appear in-app while TAMS Pro is open.",
    };
  }

  if (input.browserPermission === "granted") {
    return {
      state: "enabled",
      platform: "web",
      canRequest: false,
      statusLabel: "Enabled",
    };
  }

  if (input.browserPermission === "denied") {
    return {
      state: "blocked",
      platform: "web",
      canRequest: false,
      statusLabel: "Blocked in browser",
      helperMessage:
        "Notifications are blocked in your browser. Click the lock or site-settings icon in your address bar, set Notifications to Allow, and reload the page.",
    };
  }

  return {
    state: "not_enabled",
    platform: "web",
    canRequest: true,
    statusLabel: "Not enabled",
  };
}

export function getCurrentPushStatus(): PushPermissionInfo {
  const isCapacitor = isCapacitorNative();
  const hasNativePushPlugin = Boolean(getCapacitorPushPlugin());
  const isIOS = isIOSDevice();
  const isStandaloneMode = isStandalone();
  const hasNotificationApi = typeof window !== "undefined" && "Notification" in window;
  const browserPermission = hasNotificationApi ? Notification.permission : undefined;

  return resolveBrowserPushStatus({
    isCapacitor,
    hasNativePushPlugin,
    isIOS,
    isStandaloneMode,
    hasNotificationApi,
    browserPermission,
    nativePermission: null,
  });
}

export async function getAsyncPushStatus(): Promise<PushPermissionInfo> {
  const isCapacitor = isCapacitorNative();
  const plugin = getCapacitorPushPlugin();
  let nativePermission: string | null = null;

  if (isCapacitor && plugin && typeof plugin.checkPermissions === "function") {
    try {
      const res = await plugin.checkPermissions();
      nativePermission = res?.receive ?? null;
    } catch {
      nativePermission = null;
    }
  }

  const isIOS = isIOSDevice();
  const isStandaloneMode = isStandalone();
  const hasNotificationApi = typeof window !== "undefined" && "Notification" in window;
  const browserPermission = hasNotificationApi ? Notification.permission : undefined;

  return resolveBrowserPushStatus({
    isCapacitor,
    hasNativePushPlugin: Boolean(plugin),
    isIOS,
    isStandaloneMode,
    hasNotificationApi,
    browserPermission,
    nativePermission,
  });
}

/**
 * Shared push subscription/permission request used by BOTH:
 * - First-time soft-ask modal (NotificationPermissionModal)
 * - Notifications -> Preferences -> Browser Push Notifications
 * Never called on page load; only on explicit user action.
 */
export async function requestPushNotificationAccess(
  onGranted?: () => void | Promise<void>
): Promise<PushRequestResult> {
  const isCapacitor = isCapacitorNative();
  const plugin = getCapacitorPushPlugin();

  if (isCapacitor && plugin && typeof plugin.requestPermissions === "function") {
    try {
      const res = await plugin.requestPermissions();
      if (res?.receive === "granted") {
        try {
          await plugin.register?.();
        } catch {
          // Native push registration failure should not block preference sync
        }
        await onGranted?.();
        return {
          state: "enabled",
          granted: true,
          message: "Alerts appear in-app while TAMS Pro is open, and device permission is saved for future updates.",
        };
      }
      return {
        state: "blocked",
        granted: false,
        message:
          "Notifications are disabled in device settings. You can enable them anytime in app settings.",
      };
    } catch {
      return {
        state: "unsupported",
        granted: false,
        message: "Unable to request notification permission on this device.",
      };
    }
  }

  const status = getCurrentPushStatus();

  if (status.state === "ios_install_required" || status.state === "unsupported") {
    return {
      state: status.state,
      granted: false,
      message:
        status.helperMessage ||
        "Push notifications are not available in this browser environment.",
    };
  }

  if (status.state === "blocked") {
    return {
      state: "blocked",
      granted: false,
      message:
        status.helperMessage ||
        "Notifications are blocked in your browser. Update your browser site settings to allow them.",
    };
  }

  if (status.state === "enabled") {
    await onGranted?.();
    return {
      state: "enabled",
      granted: true,
      message: "Browser permission saved for future updates. Alerts appear in-app while TAMS Pro is open.",
    };
  }

  try {
    const perm = await Notification.requestPermission();
    if (perm === "granted") {
      await onGranted?.();
      return {
        state: "enabled",
        granted: true,
        message: "Browser permission saved for future updates. Alerts appear in-app while TAMS Pro is open.",
      };
    }
    if (perm === "denied") {
      return {
        state: "blocked",
        granted: false,
        message:
          "Notifications are blocked in your browser. Click the lock or site-settings icon in your address bar, set Notifications to Allow, and reload.",
      };
    }
    return {
      state: "not_enabled",
      granted: false,
      dismissed: true,
      message: "You can enable notifications anytime from Notifications → Preferences.",
    };
  } catch {
    return {
      state: "unsupported",
      granted: false,
      message: "Unable to request browser notification permission.",
    };
  }
}

export async function syncPushEnabledToPreferences(
  agencyId: string | null | undefined,
  queryClient?: QueryClient
): Promise<void> {
  if (!agencyId) return;

  const storageKey = `${ALERT_PREFERENCES_STORAGE_KEY}_${agencyId}`;
  let localFallback: Partial<AlertPreferences> | null = null;

  try {
    const raw = localStorage.getItem(storageKey);
    if (raw) {
      localFallback = JSON.parse(raw) as Partial<AlertPreferences>;
    }
  } catch {
    localFallback = null;
  }

  const cachedRow = queryClient?.getQueryData<ReminderSettingsPreferencesRow | null>([
    "reminder_settings",
    agencyId,
  ]);
  const rowPrefs =
    cachedRow?.alert_preferences &&
      typeof cachedRow.alert_preferences === "object" &&
      !Array.isArray(cachedRow.alert_preferences)
      ? (cachedRow.alert_preferences as Partial<AlertPreferences>)
      : {};

  const updated = normalizeAlertPreferences({
    ...(localFallback || {}),
    ...rowPrefs,
    pushEnabled: true,
  });

  try {
    localStorage.setItem(storageKey, JSON.stringify(updated));
  } catch {
    // Ignore storage errors
  }

  const payload = buildReminderSettingsUpsertPayload(agencyId, updated);

  if (queryClient) {
    queryClient.setQueryData(
      ["reminder_settings", agencyId],
      (prev: Record<string, unknown> | null | undefined) => ({
        ...(prev || {}),
        ...payload,
      })
    );
  }

  try {
    const { error } = await supabase
      .from("reminder_settings" as any)
      .upsert(payload, { onConflict: "agency_id" });
    if (error) {
      console.warn("Could not sync pushEnabled to reminder_settings:", error);
    }
  } catch (err) {
    console.warn("Could not sync pushEnabled to reminder_settings:", err);
  }
}

function isMissingColumnError(error: unknown): boolean {
  if (!error || typeof error !== "object") return false;
  const err = error as { code?: string; message?: string };
  if (err.code === "42703" || err.code === "PGRST204") return true;
  const msg = (err.message || "").toLowerCase();
  return msg.includes("notification_prompt_shown_at");
}

export async function hasSeenNotificationPrompt(userId: string): Promise<boolean> {
  if (!userId) return true;

  try {
    if (localStorage.getItem(getPromptShownStorageKey(userId)) === "1") {
      return true;
    }
  } catch {
    // Ignore storage errors
  }

  try {
    const { data, error } = await supabase
      .from("profiles")
      .select("notification_prompt_shown_at")
      .eq("id", userId)
      .maybeSingle();

    if (error) {
      if (!isMissingColumnError(error)) {
        console.warn("Could not check notification_prompt_shown_at:", error);
      }
      return false;
    }

    const row = data as { notification_prompt_shown_at?: string | null } | null;
    if (row?.notification_prompt_shown_at) {
      try {
        localStorage.setItem(getPromptShownStorageKey(userId), "1");
      } catch {
        // Ignore storage errors
      }
      return true;
    }
    return false;
  } catch {
    return false;
  }
}

export async function markNotificationPromptShown(userId: string): Promise<void> {
  if (!userId) return;

  try {
    localStorage.setItem(getPromptShownStorageKey(userId), "1");
  } catch {
    // Ignore storage errors
  }

  try {
    const { error } = await supabase
      .from("profiles")
      .update({ notification_prompt_shown_at: new Date().toISOString() } as any)
      .eq("id", userId);

    if (error && !isMissingColumnError(error)) {
      console.warn("Could not save notification_prompt_shown_at:", error);
    }
  } catch {
    // Non-blocking fallback
  }
}
