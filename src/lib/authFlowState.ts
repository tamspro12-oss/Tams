/**
 * Pure helpers for email confirmation, callback outcomes, and resend cooldowns.
 * Kept free of UI/Supabase client imports for straightforward unit testing.
 */

export const RESEND_COOLDOWN_SECONDS = 60;

export type AuthCallbackOutcome =
  | {
      kind: "cross_device_confirmed";
      title: string;
      message: string;
    }
  | {
      kind: "already_verified";
      title: string;
      message: string;
    }
  | {
      kind: "expired_or_used";
      title: string;
      message: string;
    }
  | {
      kind: "missing_link";
      title: string;
      message: string;
    }
  | {
      kind: "error";
      title: string;
      message: string;
    };

export type VerificationPlatform =
  | "mobile_browser"
  | "pwa_standalone"
  | "desktop_browser";

/**
 * Detects whether the verification landing page is running inside an installed PWA,
 * a mobile browser, or a desktop browser.
 */
export function detectVerificationPlatform(input?: {
  userAgent?: string;
  isStandalone?: boolean;
  maxTouchPoints?: number;
}): VerificationPlatform {
  const isStandalone =
    input?.isStandalone ??
    (typeof window !== "undefined" &&
      Boolean(
        window.matchMedia?.("(display-mode: standalone)")?.matches ||
          (window.navigator as { standalone?: boolean } | undefined)?.standalone
      ));

  if (isStandalone) {
    return "pwa_standalone";
  }

  const ua = (
    input?.userAgent ??
    (typeof navigator !== "undefined" ? navigator.userAgent : "")
  ).toLowerCase();

  const touchPoints =
    input?.maxTouchPoints ??
    (typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0);

  const isMobileUa =
    /android|iphone|ipad|ipod|mobile|iemobile|opera mini/i.test(ua) ||
    (ua.includes("macintosh") && touchPoints > 1);

  if (isMobileUa) {
    return "mobile_browser";
  }

  return "desktop_browser";
}

/**
 * Returns remaining whole cooldown seconds before another verification email can be sent.
 */
export function getResendCooldownRemaining(
  lastSentAtMs: number | null,
  nowMs: number = Date.now(),
  cooldownSeconds: number = RESEND_COOLDOWN_SECONDS
): number {
  if (!lastSentAtMs || lastSentAtMs <= 0) return 0;
  const elapsedSeconds = (nowMs - lastSentAtMs) / 1000;
  const remaining = Math.ceil(cooldownSeconds - elapsedSeconds);
  return remaining > 0 ? remaining : 0;
}

/**
 * Classifies an Auth callback error into clear user-facing guidance:
 * - Cross-device / different browser confirmation where PKCE code_verifier is missing
 * - Already verified email
 * - Expired or already-used confirmation link
 * - Missing verification link parameters
 * - Other transient or unexpected failures
 */
export function classifyAuthCallbackFailure(input: {
  errorCode?: string | null;
  errorDescription?: string | null;
  errorMessage?: string | null;
}): AuthCallbackOutcome {
  const combined = `${input.errorCode || ""} ${input.errorDescription || ""} ${
    input.errorMessage || ""
  }`.toLowerCase();

  // Supabase PKCE flow opened in a different browser/device after confirming on server
  if (
    combined.includes("code verifier") ||
    combined.includes("code_verifier") ||
    combined.includes("both auth code and code verifier") ||
    combined.includes("pkce")
  ) {
    return {
      kind: "cross_device_confirmed",
      title: "Email Verified!",
      message:
        "Your email verification has been processed. You can now log in with your email and password.",
    };
  }

  // Already verified / confirmed
  if (
    combined.includes("already confirmed") ||
    combined.includes("already verified") ||
    combined.includes("email_already_confirmed") ||
    combined.includes("already been confirmed") ||
    combined.includes("user already confirmed")
  ) {
    return {
      kind: "already_verified",
      title: "Email Already Verified",
      message:
        "Your email address is already verified. You can go straight to Login and sign in with your email and password.",
    };
  }

  // Expired or already-consumed OTP / link
  if (
    combined.includes("otp_expired") ||
    combined.includes("expired") ||
    combined.includes("invalid") ||
    combined.includes("access_denied") ||
    combined.includes("already been used") ||
    combined.includes("token has expired") ||
    combined.includes("email link is invalid")
  ) {
    return {
      kind: "expired_or_used",
      title: "Verification Link Expired",
      message:
        "This verification link has expired or was already used. If you already verified your email, try logging in. Otherwise, enter your email below to get a fresh verification link.",
    };
  }

  // Missing verification link parameters
  if (combined.includes("no verification code or token")) {
    return {
      kind: "missing_link",
      title: "No Verification Link Found",
      message:
        "This page is used to finish verifying your email from the link we sent you. If your email is already verified, you can go to Login below.",
    };
  }

  return {
    kind: "error",
    title: "Could Not Verify Email",
    message:
      "We could not complete email verification automatically. Please request a fresh verification email below or try logging in.",
  };
}
