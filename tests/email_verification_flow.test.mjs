import "./ts-alias-register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";

const { resolveAuthOrigin, getAuthCallbackUrl, getAuthRedirectUrl } = await import(
  "../src/lib/authRedirect.ts"
);
const {
  classifyAuthCallbackFailure,
  detectVerificationPlatform,
  RESEND_COOLDOWN_SECONDS,
  getResendCooldownRemaining,
} = await import("../src/lib/authFlowState.ts");
const { matchesPendingVerification, VERIFICATION_SIGNAL_TTL_MS } = await import(
  "../src/lib/emailVerificationSync.ts"
);
const { toFriendlyMessage } = await import("../src/lib/friendlyError.ts");

test("authRedirect always emits canonical https://tamspro.online", () => {
  const inputs = [
    undefined,
    "https://tamspro.online",
    "https://www.tamspro.online",
    "https://tamspro.vercel.app",
    "https://preview-123.lovable.app",
    "http://localhost:5173",
    "http://127.0.0.1:4173",
    "https://retired-domain.example",
  ];

  for (const origin of inputs) {
    assert.equal(resolveAuthOrigin(origin), "https://tamspro.online");
    assert.equal(
      getAuthCallbackUrl(undefined, origin),
      "https://tamspro.online/auth/callback"
    );
    assert.equal(
      getAuthRedirectUrl("/reset-password", origin),
      "https://tamspro.online/reset-password"
    );
  }
});

test("detectVerificationPlatform distinguishes mobile_browser, pwa_standalone, and desktop_browser", () => {
  assert.equal(
    detectVerificationPlatform({
      isStandalone: true,
      userAgent: "Mozilla/5.0 (Linux; Android 14) Chrome/126.0 Mobile Safari/537.36",
    }),
    "pwa_standalone"
  );

  assert.equal(
    detectVerificationPlatform({
      isStandalone: false,
      userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Chrome/126.0 Mobile Safari/537.36",
    }),
    "mobile_browser"
  );

  assert.equal(
    detectVerificationPlatform({
      isStandalone: false,
      userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1",
    }),
    "mobile_browser"
  );

  assert.equal(
    detectVerificationPlatform({
      isStandalone: false,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15",
      maxTouchPoints: 5,
    }),
    "mobile_browser"
  );

  assert.equal(
    detectVerificationPlatform({
      isStandalone: false,
      userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/126.0.0.0 Safari/537.36",
      maxTouchPoints: 0,
    }),
    "desktop_browser"
  );
});

test("classifyAuthCallbackFailure produces friendly outcomes for every case", () => {
  const pkce = classifyAuthCallbackFailure({
    errorMessage: "both auth code and code verifier should be non-empty",
  });
  assert.equal(pkce.kind, "cross_device_confirmed");
  assert.match(pkce.title, /Email Verified/i);

  const already = classifyAuthCallbackFailure({
    errorCode: "email_already_confirmed",
    errorDescription: "Email address already confirmed",
  });
  assert.equal(already.kind, "already_verified");
  assert.match(already.title, /Already Verified/i);

  const expired = classifyAuthCallbackFailure({
    errorCode: "otp_expired",
    errorDescription: "Email link is invalid or has expired",
  });
  assert.equal(expired.kind, "expired_or_used");
  assert.match(expired.title, /Expired/i);

  const missing = classifyAuthCallbackFailure({
    errorMessage: "No verification code or token found in URL.",
  });
  assert.equal(missing.kind, "missing_link");
  assert.match(missing.title, /No Verification Link/i);

  const unknown = classifyAuthCallbackFailure({
    errorMessage: "AuthApiError: unexpected_failure status code 500",
  });
  assert.equal(unknown.kind, "error");
  assert.doesNotMatch(unknown.message, /AuthApiError|unexpected_failure|500/i);

  assert.equal(RESEND_COOLDOWN_SECONDS, 60);
  assert.equal(getResendCooldownRemaining(1000, 31_000), 30);
});

test("matchesPendingVerification validates email, window, and TTL safely", () => {
  const startedAt = 1_000_000;
  const now = startedAt + 15_000;

  // Exact match (case-insensitive)
  assert.equal(
    matchesPendingVerification(
      {
        type: "EMAIL_VERIFIED",
        email: "Agency@Example.com",
        verifiedAt: startedAt + 5_000,
        eventId: "evt-1",
      },
      "agency@example.com",
      startedAt,
      now
    ),
    true
  );

  // Email-less cross-device signal within active window
  assert.equal(
    matchesPendingVerification(
      {
        type: "EMAIL_VERIFIED",
        email: null,
        verifiedAt: startedAt + 5_000,
        eventId: "evt-2",
      },
      "agency@example.com",
      startedAt,
      now
    ),
    true
  );

  // Different email rejected
  assert.equal(
    matchesPendingVerification(
      {
        type: "EMAIL_VERIFIED",
        email: "other@example.com",
        verifiedAt: startedAt + 5_000,
        eventId: "evt-3",
      },
      "agency@example.com",
      startedAt,
      now
    ),
    false
  );

  // Stale pre-signup signal rejected
  assert.equal(
    matchesPendingVerification(
      {
        type: "EMAIL_VERIFIED",
        email: "agency@example.com",
        verifiedAt: startedAt - 20_000,
        eventId: "evt-4",
      },
      "agency@example.com",
      startedAt,
      now
    ),
    false
  );

  // Expired TTL signal rejected
  assert.equal(
    matchesPendingVerification(
      {
        type: "EMAIL_VERIFIED",
        email: "agency@example.com",
        verifiedAt: startedAt + 1_000,
        eventId: "evt-5",
      },
      "agency@example.com",
      startedAt,
      startedAt + VERIFICATION_SIGNAL_TTL_MS + 10_000
    ),
    false
  );
});

test("toFriendlyMessage hides raw Supabase Auth errors from end users", () => {
  assert.equal(
    toFriendlyMessage({
      message: "For security purposes, you can only request this after 45 seconds.",
    }),
    "Please wait a minute before requesting another email."
  );

  assert.equal(
    toFriendlyMessage({
      code: "over_email_send_rate_limit",
      message: "Email rate limit exceeded",
    }),
    "Too many attempts. Please wait a minute and try again."
  );

  assert.equal(
    toFriendlyMessage({
      message: "invalid request: both auth code and code verifier should be non-empty",
    }),
    "This verification link could not be completed automatically. Please try logging in or request a fresh link."
  );

  const fallback = "Could not verify email right now. Please try again.";
  assert.equal(
    toFriendlyMessage(
      {
        message: "AuthApiError: otp_disabled unexpected_failure status code 500",
      },
      fallback
    ),
    "This verification link could not be completed automatically. Please try logging in or request a fresh link."
  );

  assert.equal(
    toFriendlyMessage(
      {
        message: "GoTrueClient token_hash redirect_to unexpected_failure 502",
      },
      fallback
    ),
    fallback
  );
});

test("public/site.webmanifest is valid JSON with PWA link-handling fields", () => {
  const manifestPath = path.resolve(process.cwd(), "public/site.webmanifest");
  const raw = fs.readFileSync(manifestPath, "utf8");
  const parsed = JSON.parse(raw);

  assert.equal(parsed.id, "/");
  assert.equal(parsed.handle_links, "preferred");
  assert.deepEqual(parsed.launch_handler?.client_mode, ["navigate-existing", "auto"]);
  assert.ok(Array.isArray(parsed.display_override));
});
