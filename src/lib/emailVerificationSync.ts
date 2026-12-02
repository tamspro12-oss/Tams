/**
 * Cross-tab email verification synchronization helper.
 * Allows a verification tab (/auth/callback) on the same browser to notify
 * an open signup tab (/signup "Check your email") so it can move to Login automatically.
 */

export const VERIFICATION_CHANNEL_NAME = "tams_email_verification_v1";
export const VERIFICATION_STORAGE_KEY = "tams_email_verified_signal_v1";
export const VERIFICATION_SIGNAL_TTL_MS = 10 * 60 * 1000;

export interface EmailVerifiedSignal {
  type: "EMAIL_VERIFIED";
  email: string | null;
  verifiedAt: number;
  eventId: string;
}

interface EmailVerifiedAck {
  type: "EMAIL_VERIFIED_ACK";
  eventId: string;
}

function normalizeEmail(email: string | null | undefined): string {
  return (email || "").trim().toLowerCase();
}

function parseSignal(raw: unknown): EmailVerifiedSignal | null {
  if (!raw) return null;
  let parsed: unknown = raw;
  if (typeof raw === "string") {
    try {
      parsed = JSON.parse(raw);
    } catch {
      return null;
    }
  }
  if (!parsed || typeof parsed !== "object") return null;
  const obj = parsed as Partial<EmailVerifiedSignal>;
  if (
    obj.type !== "EMAIL_VERIFIED" ||
    typeof obj.verifiedAt !== "number" ||
    !Number.isFinite(obj.verifiedAt) ||
    typeof obj.eventId !== "string" ||
    !obj.eventId
  ) {
    return null;
  }
  return {
    type: "EMAIL_VERIFIED",
    email: typeof obj.email === "string" && obj.email.trim() ? normalizeEmail(obj.email) : null,
    verifiedAt: obj.verifiedAt,
    eventId: obj.eventId,
  };
}

/**
 * Pure matcher that checks whether an incoming verification signal belongs to
 * the currently open pending signup session.
 */
export function matchesPendingVerification(
  signal: EmailVerifiedSignal | null | undefined,
  pendingEmail: string,
  startedAtMs: number,
  nowMs: number = Date.now()
): boolean {
  if (!signal || signal.type !== "EMAIL_VERIFIED") return false;
  if (!Number.isFinite(signal.verifiedAt) || !Number.isFinite(startedAtMs)) return false;

  // Reject stale signals created before this signup attempt or older than TTL
  if (signal.verifiedAt < startedAtMs - 5000) return false;
  if (nowMs - signal.verifiedAt > VERIFICATION_SIGNAL_TTL_MS) return false;

  const normalizedSignalEmail = normalizeEmail(signal.email);
  const normalizedPendingEmail = normalizeEmail(pendingEmail);

  // If both emails are known, they must match; if signal email is unknown (e.g. PKCE cross-device), accept
  if (normalizedSignalEmail && normalizedPendingEmail) {
    return normalizedSignalEmail === normalizedPendingEmail;
  }
  return true;
}

/**
 * Broadcasts an EMAIL_VERIFIED signal to other open tabs via localStorage and BroadcastChannel.
 * Invokes `onAck` (at most once) if an open signup tab acknowledges receiving it.
 */
export function broadcastEmailVerified(
  email?: string | null,
  onAck?: () => void
): () => void {
  const normalized = normalizeEmail(email);
  const signal: EmailVerifiedSignal = {
    type: "EMAIL_VERIFIED",
    email: normalized || null,
    verifiedAt: Date.now(),
    eventId: `${Date.now()}_${Math.random().toString(36).slice(2, 10)}`,
  };

  if (typeof window !== "undefined") {
    try {
      window.localStorage.setItem(VERIFICATION_STORAGE_KEY, JSON.stringify(signal));
    } catch {
      // Ignore storage quota / private mode errors
    }
  }

  let channel: BroadcastChannel | null = null;
  let closeTimer: number | null = null;
  let acked = false;
  let closed = false;

  const cleanup = () => {
    if (closed) return;
    closed = true;
    if (closeTimer !== null && typeof window !== "undefined") {
      window.clearTimeout(closeTimer);
      closeTimer = null;
    }
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
      channel = null;
    }
  };

  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(VERIFICATION_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<EmailVerifiedAck>) => {
        const msg = event.data;
        if (
          !acked &&
          msg &&
          msg.type === "EMAIL_VERIFIED_ACK" &&
          msg.eventId === signal.eventId
        ) {
          acked = true;
          onAck?.();
        }
      };
      channel.postMessage(signal);
      if (typeof window !== "undefined") {
        closeTimer = window.setTimeout(cleanup, 3000);
      }
    } catch {
      cleanup();
    }
  }

  return cleanup;
}

/**
 * Subscribes to EMAIL_VERIFIED signals for a pending signup email.
 * Fires `onVerified` at most once when a matching signal is detected.
 */
export function subscribeToEmailVerification(options: {
  pendingEmail: string;
  startedAtMs: number;
  onVerified: (signal: EmailVerifiedSignal) => void;
}): () => void {
  const { pendingEmail, startedAtMs, onVerified } = options;
  let handled = false;
  let channel: BroadcastChannel | null = null;

  const tryConsume = (raw: unknown): boolean => {
    if (handled) return false;
    const signal = parseSignal(raw);
    if (!matchesPendingVerification(signal, pendingEmail, startedAtMs)) {
      return false;
    }
    handled = true;
    if (typeof window !== "undefined") {
      try {
        window.localStorage.removeItem(VERIFICATION_STORAGE_KEY);
      } catch {
        // Ignore storage errors
      }
    }
    onVerified(signal!);
    return true;
  };

  const checkStorageSignal = () => {
    if (handled || typeof window === "undefined") return;
    try {
      const raw = window.localStorage.getItem(VERIFICATION_STORAGE_KEY);
      if (raw) {
        tryConsume(raw);
      }
    } catch {
      // Ignore storage errors
    }
  };

  // Check immediately in case verification finished just before subscription mounted
  checkStorageSignal();

  if (typeof BroadcastChannel !== "undefined") {
    try {
      channel = new BroadcastChannel(VERIFICATION_CHANNEL_NAME);
      channel.onmessage = (event: MessageEvent<EmailVerifiedSignal>) => {
        const msg = parseSignal(event.data);
        if (!msg) return;
        if (matchesPendingVerification(msg, pendingEmail, startedAtMs)) {
          try {
            const ack: EmailVerifiedAck = {
              type: "EMAIL_VERIFIED_ACK",
              eventId: msg.eventId,
            };
            channel?.postMessage(ack);
          } catch {
            // Ignore postMessage errors
          }
          tryConsume(msg);
        }
      };
    } catch {
      channel = null;
    }
  }

  const handleStorageEvent = (e: StorageEvent) => {
    if (e.key === VERIFICATION_STORAGE_KEY && e.newValue) {
      tryConsume(e.newValue);
    }
  };

  const handleVisibilityOrFocus = () => {
    if (typeof document !== "undefined" && document.visibilityState === "hidden") {
      return;
    }
    checkStorageSignal();
  };

  if (typeof window !== "undefined") {
    window.addEventListener("storage", handleStorageEvent);
    window.addEventListener("focus", handleVisibilityOrFocus);
  }
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", handleVisibilityOrFocus);
  }

  return () => {
    handled = true;
    if (typeof window !== "undefined") {
      window.removeEventListener("storage", handleStorageEvent);
      window.removeEventListener("focus", handleVisibilityOrFocus);
    }
    if (typeof document !== "undefined") {
      document.removeEventListener("visibilitychange", handleVisibilityOrFocus);
    }
    if (channel) {
      try {
        channel.close();
      } catch {
        // Ignore close errors
      }
      channel = null;
    }
  };
}
