import { useEffect, useRef, useState } from "react";
import { useNavigate, useSearchParams, Link } from "react-router-dom";
import { supabase } from "@/integrations/supabase/client";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { useToast } from "@/hooks/use-toast";
import {
  CheckCircle2,
  AlertCircle,
  Loader2,
  Mail,
  ArrowRight,
  Smartphone,
} from "lucide-react";
import { sessionManager } from "@/lib/sessionManager";
import { getAuthCallbackUrl } from "@/lib/authRedirect";
import {
  AuthCallbackOutcome,
  classifyAuthCallbackFailure,
  detectVerificationPlatform,
  getResendCooldownRemaining,
  RESEND_COOLDOWN_SECONDS,
  VerificationPlatform,
} from "@/lib/authFlowState";
import { broadcastEmailVerified } from "@/lib/emailVerificationSync";
import { logAndFriendlyMessage } from "@/lib/friendlyError";
import { SeoHead } from "@/components/SeoHead";

type CallbackViewState =
  | "loading"
  | "verified"
  | "already_verified"
  | "expired"
  | "error";

interface CallbackResolution {
  view: CallbackViewState;
  email?: string | null;
  outcome?: AuthCallbackOutcome;
  isRecovery?: boolean;
  recoveryUserId?: string | null;
  shouldClearLocalSession?: boolean;
}

// Deduplicate token_hash / PKCE code verification calls across React StrictMode double-mounts
const inFlightResolutions = new Map<string, Promise<CallbackResolution>>();

function runDeduplicated(
  key: string,
  task: () => Promise<CallbackResolution>
): Promise<CallbackResolution> {
  const existing = inFlightResolutions.get(key);
  if (existing) {
    return existing;
  }
  const promise = task();
  inFlightResolutions.set(key, promise);
  return promise;
}

export default function AuthCallbackPage() {
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();
  const { toast } = useToast();

  const [viewState, setViewState] = useState<CallbackViewState>("loading");
  const [platform] = useState<VerificationPlatform>(() =>
    detectVerificationPlatform()
  );
  const [verifiedEmail, setVerifiedEmail] = useState<string | null>(
    searchParams.get("email") || null
  );
  const [originalTabUpdated, setOriginalTabUpdated] = useState(false);
  const [outcome, setOutcome] = useState<AuthCallbackOutcome>({
    kind: "error",
    title: "Could Not Verify Email",
    message:
      "We could not complete email verification automatically. Please request a fresh verification email below or try logging in.",
  });

  const [emailInput, setEmailInput] = useState<string>(
    searchParams.get("email") || ""
  );
  const [resending, setResending] = useState<boolean>(false);
  const [lastResendAt, setLastResendAt] = useState<number | null>(null);
  const [cooldownLeft, setCooldownLeft] = useState(0);

  const broadcastCleanupRef = useRef<(() => void) | null>(null);

  useEffect(() => {
    return () => {
      broadcastCleanupRef.current?.();
      broadcastCleanupRef.current = null;
    };
  }, []);

  useEffect(() => {
    if (!lastResendAt) {
      setCooldownLeft(0);
      return;
    }
    const tick = () => setCooldownLeft(getResendCooldownRemaining(lastResendAt));
    tick();
    const timer = window.setInterval(tick, 1000);
    return () => window.clearInterval(timer);
  }, [lastResendAt]);

  useEffect(() => {
    let isMounted = true;

    const completeEmailVerification = async (
      emailFromAuth?: string | null,
      shouldClearLocalSession: boolean = false
    ) => {
      if (shouldClearLocalSession) {
        try {
          await supabase.auth.signOut({ scope: "local" });
        } catch {
          // Ignore local signOut errors
        }
      }

      if (typeof window !== "undefined") {
        try {
          window.history.replaceState({}, "", "/auth/callback?status=verified");
        } catch {
          // Ignore history replaceState errors
        }
      }

      const resolvedEmail =
        emailFromAuth || searchParams.get("email") || null;

      broadcastCleanupRef.current?.();
      broadcastCleanupRef.current = broadcastEmailVerified(resolvedEmail, () => {
        if (isMounted) {
          setOriginalTabUpdated(true);
        }
      });

      if (!isMounted) return;
      if (resolvedEmail) {
        setVerifiedEmail(resolvedEmail);
      }
      setViewState("verified");
    };

    const applyFailureOutcome = (nextOutcome: AuthCallbackOutcome) => {
      if (!isMounted) return;
      setOutcome(nextOutcome);
      if (nextOutcome.kind === "already_verified") {
        setViewState("already_verified");
      } else if (nextOutcome.kind === "expired_or_used") {
        setViewState("expired");
      } else {
        setViewState("error");
      }
    };

    const resolveCallback = async (): Promise<CallbackResolution> => {
      const hashRaw =
        typeof window !== "undefined"
          ? window.location.hash.replace(/^#/, "")
          : "";
      const hashParams = new URLSearchParams(hashRaw);

      const urlError = searchParams.get("error") || hashParams.get("error");
      const urlErrorCode =
        searchParams.get("error_code") || hashParams.get("error_code");
      const urlErrorDesc =
        searchParams.get("error_description") ||
        hashParams.get("error_description");

      const isRecovery =
        searchParams.get("type") === "recovery" ||
        hashParams.get("type") === "recovery" ||
        searchParams.get("next") === "/reset-password";

      const code = searchParams.get("code");
      const tokenHash = searchParams.get("token_hash");
      const type = searchParams.get("type");
      const hasHashTokens =
        hashParams.has("access_token") || hashParams.has("refresh_token");

      // 0. Refresh-safe verified state
      if (
        searchParams.get("status") === "verified" &&
        !code &&
        !tokenHash &&
        !urlError &&
        !urlErrorCode &&
        !urlErrorDesc &&
        !hasHashTokens
      ) {
        return { view: "verified", email: searchParams.get("email") };
      }

      // 1. Explicit error parameters in URL
      if (urlError || urlErrorCode || urlErrorDesc) {
        const classified = classifyAuthCallbackFailure({
          errorCode: urlErrorCode || urlError,
          errorDescription: urlErrorDesc,
        });
        return { view: "error", outcome: classified };
      }

      // 2. Token Hash verification (?token_hash=...&type=signup|email|recovery)
      if (tokenHash) {
        return runDeduplicated(`token:${tokenHash}:${type || "signup"}`, async () => {
          const { data, error: verifyError } = await supabase.auth.verifyOtp({
            token_hash: tokenHash,
            type:
              (type as "signup" | "email" | "recovery" | "magiclink") ||
              "signup",
          });

          if (verifyError) {
            const { data: postVerifySession } = await supabase.auth.getSession();
            if (postVerifySession?.session?.user) {
              return {
                view: "verified",
                email: postVerifySession.session.user.email,
                isRecovery,
                recoveryUserId: postVerifySession.session.user.id,
                shouldClearLocalSession: !isRecovery,
              };
            }

            console.warn("Auth callback verifyOtp error:", verifyError);
            const classified = classifyAuthCallbackFailure({
              errorCode: (verifyError as { code?: string }).code,
              errorMessage: verifyError.message,
            });
            return { view: "error", outcome: classified };
          }

          if (data?.user) {
            return {
              view: "verified",
              email: data.user.email,
              isRecovery,
              recoveryUserId: data.user.id,
              shouldClearLocalSession: !isRecovery && Boolean(data.session),
            };
          }

          return {
            view: "error",
            outcome: classifyAuthCallbackFailure({
              errorMessage: "Could not verify email link.",
            }),
          };
        });
      }

      // 3. PKCE Code Exchange (?code=...)
      if (code) {
        return runDeduplicated(`code:${code}`, async () => {
          const { data: preSession } = await supabase.auth.getSession();
          if (preSession?.session?.user) {
            return {
              view: "verified",
              email: preSession.session.user.email,
              isRecovery,
              recoveryUserId: preSession.session.user.id,
              shouldClearLocalSession: !isRecovery,
            };
          }

          const { data, error: exchangeError } =
            await supabase.auth.exchangeCodeForSession(code);

          if (exchangeError) {
            await new Promise((r) => setTimeout(r, 300));
            const { data: postSession } = await supabase.auth.getSession();
            if (postSession?.session?.user) {
              return {
                view: "verified",
                email: postSession.session.user.email,
                isRecovery,
                recoveryUserId: postSession.session.user.id,
                shouldClearLocalSession: !isRecovery,
              };
            }

            console.warn("Auth callback PKCE exchange note:", exchangeError);
            const classified = classifyAuthCallbackFailure({
              errorCode: (exchangeError as { code?: string }).code,
              errorMessage: exchangeError.message,
            });

            // Cross-device PKCE: Supabase already confirmed the email on the server
            if (classified.kind === "cross_device_confirmed" && !isRecovery) {
              return {
                view: "verified",
                email: searchParams.get("email"),
                shouldClearLocalSession: false,
              };
            }

            return { view: "error", outcome: classified };
          }

          if (data?.user) {
            return {
              view: "verified",
              email: data.user.email,
              isRecovery,
              recoveryUserId: data.user.id,
              shouldClearLocalSession: !isRecovery,
            };
          }

          return {
            view: "error",
            outcome: classifyAuthCallbackFailure({
              errorMessage: "Could not complete verification.",
            }),
          };
        });
      }

      // 4. Implicit Hash Fragment (#access_token=...&refresh_token=...)
      if (hasHashTokens) {
        const { data: sessionData, error: sessionError } =
          await supabase.auth.getSession();

        if (sessionData?.session?.user) {
          return {
            view: "verified",
            email: sessionData.session.user.email,
            isRecovery,
            recoveryUserId: sessionData.session.user.id,
            shouldClearLocalSession: !isRecovery,
          };
        }

        if (!sessionError) {
          // Wait briefly for Supabase JS to finish consuming the hash fragment
          const delayedSession = await new Promise<{
            email?: string | null;
            userId?: string | null;
          } | null>((resolve) => {
            let settled = false;
            const timer = window.setTimeout(() => {
              if (!settled) {
                settled = true;
                sub.subscription.unsubscribe();
                resolve(null);
              }
            }, 1500);

            const { data: sub } = supabase.auth.onAuthStateChange(
              (_event, nextSession) => {
                if (!settled && nextSession?.user) {
                  settled = true;
                  window.clearTimeout(timer);
                  sub.subscription.unsubscribe();
                  resolve({
                    email: nextSession.user.email,
                    userId: nextSession.user.id,
                  });
                }
              }
            );
          });

          if (delayedSession?.userId) {
            return {
              view: "verified",
              email: delayedSession.email,
              isRecovery,
              recoveryUserId: delayedSession.userId,
              shouldClearLocalSession: !isRecovery,
            };
          }
        }

        return {
          view: "error",
          outcome: classifyAuthCallbackFailure({
            errorCode: "otp_expired",
            errorMessage: "Email link is invalid or has expired",
          }),
        };
      }

      // 5. No verification parameters in URL at all
      return {
        view: "error",
        outcome: classifyAuthCallbackFailure({
          errorMessage: "No verification code or token found in URL.",
        }),
      };
    };

    const run = async () => {
      try {
        const resolution = await resolveCallback();
        if (!isMounted) return;

        if (resolution.view === "verified") {
          if (resolution.isRecovery) {
            if (resolution.recoveryUserId) {
              sessionManager.startSession(resolution.recoveryUserId);
            }
            navigate("/reset-password", { replace: true });
            return;
          }

          await completeEmailVerification(
            resolution.email,
            Boolean(resolution.shouldClearLocalSession)
          );
          return;
        }

        if (resolution.outcome) {
          applyFailureOutcome(resolution.outcome);
        } else {
          applyFailureOutcome(
            classifyAuthCallbackFailure({
              errorMessage: "Could not verify email.",
            })
          );
        }
      } catch (err: unknown) {
        console.warn("Auth verification callback error:", err);
        if (!isMounted) return;
        const msg = err instanceof Error ? err.message : "";
        applyFailureOutcome(classifyAuthCallbackFailure({ errorMessage: msg }));
      }
    };

    void run();

    return () => {
      isMounted = false;
    };
  }, [searchParams, navigate]);

  const goToLogin = (verified: boolean) => {
    navigate(verified ? "/login?verified=true" : "/login", {
      replace: true,
      state: verified
        ? {
            message: "Email verified! Please sign in to your account.",
            verifiedEmail: verifiedEmail || undefined,
          }
        : undefined,
    });
  };

  // Resend Verification Email
  const handleResendVerification = async (e?: React.FormEvent) => {
    if (e) e.preventDefault();
    if (!emailInput.trim()) {
      toast({
        title: "Email Required",
        description: "Please enter your registered agency email address.",
        variant: "destructive",
      });
      return;
    }
    if (resending || cooldownLeft > 0) return;

    setResending(true);
    try {
      const redirectUrl = getAuthCallbackUrl();
      const { error } = await supabase.auth.resend({
        type: "signup",
        email: emailInput.trim(),
        options: {
          emailRedirectTo: redirectUrl,
        },
      });

      if (error) throw error;

      setLastResendAt(Date.now());
      setCooldownLeft(RESEND_COOLDOWN_SECONDS);
      toast({
        title: "Verification Email Sent",
        description: `We've sent a fresh verification link to ${emailInput.trim()}. Please check your inbox and spam folder.`,
      });
    } catch (err: unknown) {
      const friendly = logAndFriendlyMessage(
        "AuthCallbackPage.handleResendVerification",
        err,
        "Could not resend the verification email right now. Please try again shortly."
      );
      toast({
        title: "Could not resend email",
        description: friendly,
        variant: "destructive",
      });
    } finally {
      setResending(false);
    }
  };

  return (
    <div className="min-h-screen flex items-center justify-center bg-gradient-to-br from-slate-900 via-slate-800 to-slate-950 p-4 pt-[calc(1rem+env(safe-area-inset-top,0px))] pb-[calc(1rem+env(safe-area-inset-bottom,0px))] md:py-4">
      <SeoHead
        title="Account Verification - TAMS Pro"
        description="Verify your TAMS Pro account."
        path="/auth/callback"
      />
      <Card className="w-full max-w-md shadow-2xl border-slate-700 bg-card/95 backdrop-blur-md rounded-2xl overflow-hidden">
        <CardContent className="pt-10 pb-8 px-6 text-center">
          {/* 1. LOADING STATE */}
          {viewState === "loading" && (
            <div className="space-y-5">
              <div className="mx-auto w-16 h-16 rounded-full bg-blue-500/10 flex items-center justify-center border border-blue-500/20">
                <Loader2 className="w-8 h-8 text-blue-500 animate-spin" />
              </div>
              <div className="space-y-2">
                <h2 className="text-xl font-bold text-foreground">
                  Verifying your email...
                </h2>
                <p className="text-sm text-muted-foreground">
                  Please wait a moment while we confirm your TAMS Pro account.
                </p>
              </div>
            </div>
          )}

          {/* 2. VERIFIED STATE */}
          {viewState === "verified" && (
            <div className="space-y-5 animate-fade-in">
              <div className="mx-auto w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20">
                <CheckCircle2 className="w-9 h-9 text-emerald-500" />
              </div>

              <div className="space-y-2">
                <h2 className="text-xl font-bold text-foreground">
                  Email Verified!
                </h2>
                {platform === "mobile_browser" ? (
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Your email is verified. Now open the TAMS Pro app on your
                    phone and log in — or continue to Login in your browser
                    below.
                  </p>
                ) : (
                  <p className="text-sm text-muted-foreground leading-relaxed">
                    Your TAMS Pro email address has been verified. You can now
                    log in to your account.
                  </p>
                )}
              </div>

              {platform === "mobile_browser" && (
                <div className="p-3.5 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-left flex items-start gap-2.5">
                  <Smartphone className="w-4 h-4 text-emerald-500 shrink-0 mt-0.5" />
                  <p className="text-xs text-foreground/90 leading-relaxed">
                    <strong>Using the TAMS Pro app?</strong> Switch back to the
                    TAMS Pro icon on your home screen and sign in with your
                    email and password.
                  </p>
                </div>
              )}

              {originalTabUpdated && platform !== "mobile_browser" && (
                <div className="p-3 rounded-xl bg-emerald-500/10 border border-emerald-500/25 text-xs text-emerald-700 dark:text-emerald-300">
                  Your original TAMS Pro tab has already moved to Login. You can
                  close this tab or click below.
                </div>
              )}

              <Button
                type="button"
                onClick={() => goToLogin(true)}
                className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-2 cursor-pointer shadow-lg"
              >
                <span>Go to Login</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          )}

          {/* 3. ALREADY VERIFIED STATE */}
          {viewState === "already_verified" && (
            <div className="space-y-5 animate-fade-in">
              <div className="mx-auto w-16 h-16 rounded-full bg-emerald-500/10 flex items-center justify-center border border-emerald-500/20">
                <CheckCircle2 className="w-9 h-9 text-emerald-500" />
              </div>

              <div className="space-y-2">
                <h2 className="text-xl font-bold text-foreground">
                  {outcome.title}
                </h2>
                <p className="text-sm text-muted-foreground leading-relaxed">
                  {outcome.message}
                </p>
              </div>

              <Button
                type="button"
                onClick={() => goToLogin(true)}
                className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-2 cursor-pointer shadow-lg"
              >
                <span>Go to Login</span>
                <ArrowRight className="w-4 h-4" />
              </Button>
            </div>
          )}

          {/* 4. EXPIRED / ERROR STATE */}
          {(viewState === "expired" || viewState === "error") && (
            <div className="space-y-5 animate-fade-in text-left">
              <div className="text-center space-y-3">
                <div className="mx-auto w-16 h-16 rounded-full bg-amber-500/10 flex items-center justify-center border border-amber-500/20">
                  <AlertCircle className="w-8 h-8 text-amber-500" />
                </div>
                <div>
                  <h2 className="text-lg sm:text-xl font-bold text-foreground">
                    {outcome.title}
                  </h2>
                  <p className="text-xs text-muted-foreground mt-1.5 leading-relaxed">
                    {outcome.message}
                  </p>
                </div>
              </div>

              <Button
                type="button"
                onClick={() => goToLogin(false)}
                className="w-full h-11 bg-emerald-600 hover:bg-emerald-700 text-white font-semibold gap-2 cursor-pointer shadow-sm"
              >
                <span>Go to Login</span>
                <ArrowRight className="w-4 h-4" />
              </Button>

              {/* Recovery Resend Form */}
              <div className="p-4 rounded-xl bg-muted/40 border border-border space-y-3">
                <Label
                  htmlFor="callback-email"
                  className="text-xs font-semibold text-foreground flex items-center gap-1.5"
                >
                  <Mail className="w-3.5 h-3.5 text-blue-600" />
                  Need a fresh link? Enter your registered email
                </Label>
                <Input
                  id="callback-email"
                  type="email"
                  placeholder="agency@example.com"
                  value={emailInput}
                  onChange={(e) => setEmailInput(e.target.value)}
                  className="h-11 md:h-10 text-base md:text-xs"
                />

                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  disabled={resending || cooldownLeft > 0 || !emailInput.trim()}
                  onClick={() => handleResendVerification()}
                  className="w-full h-11 md:h-9 text-xs gap-1.5 cursor-pointer border-slate-300 dark:border-slate-700 font-semibold"
                >
                  {resending ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Mail className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {cooldownLeft > 0
                      ? `Resend verification email (${cooldownLeft}s)`
                      : "Resend verification email"}
                  </span>
                </Button>
              </div>

              <div className="pt-1 text-center">
                <Link
                  to="/signup"
                  className="text-xs font-semibold text-primary hover:underline inline-flex items-center gap-1"
                >
                  <span>Back to Sign Up</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </Link>
              </div>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
