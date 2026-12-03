import { useState, useEffect, useCallback, useMemo } from "react";
import { useNavigate } from "react-router-dom";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Button } from "@/components/ui/button";
import { Badge } from "@/components/ui/badge";
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
} from "@/components/ui/alert-dialog";
import { Collapsible, CollapsibleContent, CollapsibleTrigger } from "@/components/ui/collapsible";
import {
  AlertTriangle,
  Building2,
  Calendar,
  ChevronDown,
  Copy,
  CreditCard,
  Crown,
  Infinity as InfinityIcon,
  Loader2,
  LogOut,
  Monitor,
  Smartphone,
  Trash2,
} from "lucide-react";
import { toast } from "sonner";
import { useAuth } from "@/hooks/useAuth";
import { useAgency } from "@/hooks/useAgency";
import { useAgencyBranding } from "@/hooks/useAgencyBranding";
import { useIsAdmin } from "@/hooks/useIsAdmin";
import { useSubscription } from "@/hooks/useSubscription";
import { SubUserManagement } from "@/components/SubUserManagement";
import { supabase } from "@/integrations/supabase/client";
import { handleSupabaseError } from "@/lib/supabaseErrorHandler";
import { sessionManager } from "@/lib/sessionManager";
import { clearAllAgencyDataCache } from "@/lib/cacheManager";
import { clearLastAppRoute } from "@/lib/lastRouteStorage";
import {
  extractCurrentSessionId,
  formatSessionExpiry,
  formatSessionTimestamp,
  parseUserAgentDevice,
} from "@/lib/sessionUtils";
import { buildSubscriptionAccessSummary } from "@/lib/accountSubscriptionDisplay";

interface SessionInfo {
  id: string;
  created_at: string;
  user_agent: string;
  ip: string;
  not_after: string | null;
}

export const AdminAccountInfo = () => {
  const { user, session: authSession } = useAuth();
  const { data: agency } = useAgency();
  const { branding } = useAgencyBranding();
  const { isAdmin } = useIsAdmin();
  const { data: subscription } = useSubscription();
  const navigate = useNavigate();

  const [activeSessions, setActiveSessions] = useState<SessionInfo[]>([]);
  const [serverCurrentSessionId, setServerCurrentSessionId] = useState<string | null>(null);
  const [loading, setLoading] = useState(true);
  const [logoutAllDialogOpen, setLogoutAllDialogOpen] = useState(false);
  const [deleteSessionId, setDeleteSessionId] = useState<string | null>(null);
  const [actionLoading, setActionLoading] = useState(false);
  const [sessionsExpanded, setSessionsExpanded] = useState(false);

  const currentSessionId = useMemo(
    () => extractCurrentSessionId(authSession?.access_token) || serverCurrentSessionId,
    [authSession?.access_token, serverCurrentSessionId]
  );

  const fetchActiveSessions = useCallback(async () => {
    if (!user) return;

    setLoading(true);
    try {
      const { data, error } = await supabase.functions.invoke("manage-sessions", {
        body: { action: "list" },
      });

      if (error) {
        if (error.message?.includes("401") || error.message?.includes("Unauthorized")) {
          return;
        }
        throw error;
      }

      setActiveSessions((data?.sessions as SessionInfo[]) || []);
      if (typeof data?.currentSessionId === "string" && data.currentSessionId) {
        setServerCurrentSessionId(data.currentSessionId);
      }
    } catch (error: any) {
      console.error("Error fetching sessions:", error);
      if (!error.message?.includes("401") && !error.message?.includes("Unauthorized")) {
        toast.error("Failed to load session information");
      }
    } finally {
      setLoading(false);
    }
  }, [user]);

  useEffect(() => {
    if (user) {
      void fetchActiveSessions();
    }
  }, [user, fetchActiveSessions]);

  const sortedSessions = useMemo(() => {
    if (!currentSessionId) return activeSessions;
    return [...activeSessions].sort((a, b) => {
      if (a.id === currentSessionId) return -1;
      if (b.id === currentSessionId) return 1;
      return 0;
    });
  }, [activeSessions, currentSessionId]);

  const handleLogoutAll = async () => {
    if (!user) return;
    setActionLoading(true);
    try {
      let serverRevoked = false;
      const { error: fnError } = await supabase.functions.invoke("manage-sessions", {
        body: { action: "delete-all" },
      });
      if (!fnError) {
        serverRevoked = true;
      } else {
        try {
          const { error: rpcErr } = await (supabase as any).rpc("delete_all_user_sessions", {
            p_user_id: user.id,
          });
          if (!rpcErr) serverRevoked = true;
        } catch {
          // Handled below via global signOut
        }
      }

      const { error: signOutError } = await supabase.auth.signOut({ scope: "global" });
      if (signOutError && !serverRevoked) {
        throw signOutError;
      }

      sessionManager.endSession();
      clearLastAppRoute(user.id);
      clearAllAgencyDataCache();

      toast.success("Logged out from all devices");
      navigate("/login", {
        replace: true,
        state: { message: "You have been logged out of all devices." },
      });
    } catch (error: unknown) {
      handleSupabaseError(error, "Failed to logout all devices", "AdminAccountInfo.handleLogoutAll");
    } finally {
      setActionLoading(false);
      setLogoutAllDialogOpen(false);
    }
  };

  const handleDeleteSession = async (sessionId: string) => {
    setActionLoading(true);
    try {
      const { error } = await supabase.functions.invoke("manage-sessions", {
        body: { action: "delete-one", sessionId },
      });

      if (error) throw error;

      toast.success("Session terminated successfully");
      if (currentSessionId && sessionId === currentSessionId) {
        try {
          await supabase.auth.signOut({ scope: "local" });
        } catch {
          // Ignore local signOut errors
        }
        sessionManager.endSession();
        clearLastAppRoute(user?.id);
        clearAllAgencyDataCache();
        navigate("/login?reason=session-invalidated", { replace: true });
        return;
      }

      await fetchActiveSessions();
    } catch (error: unknown) {
      handleSupabaseError(error, "Failed to terminate session", "AdminAccountInfo.handleDeleteSession");
    } finally {
      setActionLoading(false);
      setDeleteSessionId(null);
    }
  };

  const adminEmail = user?.email || agency?.email || agency?.contact_email || "—";
  const phoneValue = (agency?.phone_number || branding?.phone || "").trim();
  const cityOrContactValue = ((agency as { city?: string | null } | null)?.city || agency?.contact_info || "").trim();

  const subscriptionSummary = useMemo(
    () =>
      buildSubscriptionAccessSummary({
        plan: isAdmin ? "lifetime" : agency?.subscription_plan ?? subscription?.plan,
        licenseStatus: agency?.license_status ?? subscription?.status,
        licenseExpiry: agency?.license_expiry ?? subscription?.expiryDate,
        createdAt: agency?.created_at ?? null,
        isLifetime: Boolean(isAdmin || subscription?.isLifetime),
      }),
    [agency, isAdmin, subscription]
  );

  return (
    <div className="space-y-4">
      {/* Card 1: Agency Profile */}
      <Card className="border shadow-xs">
        <CardHeader className="py-3.5 px-4 sm:px-6 border-b">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2.5">
              <div className="p-2 rounded-lg bg-primary/10">
                <Building2 className="h-4 w-4 text-primary" />
              </div>
              <div>
                <div className="flex flex-wrap items-center gap-2">
                  <CardTitle className="text-base sm:text-lg">Agency Profile</CardTitle>
                  {isAdmin ? (
                    <Badge className="bg-gradient-to-r from-amber-500 to-orange-500 text-white border-none text-[11px]">
                      <Crown className="h-3 w-3 mr-1" />
                      Super Admin
                    </Badge>
                  ) : (
                    <Badge variant="secondary" className="text-[11px]">
                      Agency Admin
                    </Badge>
                  )}
                </div>
                <CardDescription className="text-xs">
                  Account &amp; agency identification details
                </CardDescription>
              </div>
            </div>

            {agency?.agency_code && (
              <Badge
                variant="outline"
                className="font-mono text-xs font-bold bg-primary/10 text-primary border-primary/20"
              >
                {agency.agency_code}
              </Badge>
            )}
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-6">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Agency Name</p>
              <p className="text-sm font-medium text-foreground break-words">{agency?.name || "—"}</p>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Agency Code (Read-Only)</p>
              <div className="flex items-center gap-2">
                <span className="font-mono text-sm font-semibold text-primary">
                  {agency?.agency_code || "—"}
                </span>
                {agency?.agency_code && (
                  <Button
                    type="button"
                    variant="ghost"
                    size="icon"
                    className="h-6 w-6 text-muted-foreground hover:text-foreground"
                    onClick={() => {
                      navigator.clipboard.writeText(agency.agency_code);
                      toast.success("Agency code copied to clipboard");
                    }}
                    title="Copy Agency Code"
                  >
                    <Copy className="h-3 w-3" />
                  </Button>
                )}
              </div>
            </div>

            <div className="space-y-1">
              <p className="text-xs text-muted-foreground">Admin Email</p>
              <p className="text-sm font-medium text-foreground break-all">{adminEmail}</p>
            </div>

            {phoneValue && (
              <div className="space-y-1">
                <p className="text-xs text-muted-foreground">Phone</p>
                <p className="text-sm font-medium text-foreground">{phoneValue}</p>
              </div>
            )}

            {cityOrContactValue && (
              <div className="space-y-1 sm:col-span-2">
                <p className="text-xs text-muted-foreground">
                  {(agency as { city?: string | null } | null)?.city ? "City" : "Contact / City"}
                </p>
                <p className="text-sm font-medium text-foreground break-words">{cityOrContactValue}</p>
              </div>
            )}
          </div>
        </CardContent>
      </Card>

      {/* Card 2: Subscription & Access */}
      <Card className="border shadow-xs">
        <CardHeader className="py-3.5 px-4 sm:px-6 border-b">
          <div className="flex items-center gap-2.5">
            <div className="p-2 rounded-lg bg-primary/10">
              <CreditCard className="h-4 w-4 text-primary" />
            </div>
            <div>
              <CardTitle className="text-base sm:text-lg">Subscription &amp; Access</CardTitle>
              <CardDescription className="text-xs">
                Current plan, access period, and active devices
              </CardDescription>
            </div>
          </div>
        </CardHeader>

        <CardContent className="p-4 sm:p-6 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
            <div className="space-y-1.5">
              <p className="text-xs text-muted-foreground">Plan</p>
              <Badge className="text-sm px-3 py-1 bg-primary text-primary-foreground font-semibold">
                {subscriptionSummary.planLabel}
              </Badge>
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Calendar className="h-3.5 w-3.5" />
                <span>Access Period</span>
              </div>
              {subscriptionSummary.isLifetime ? (
                <div className="space-y-1">
                  <Badge className="text-sm px-3 py-1 bg-gradient-to-r from-amber-500 to-orange-500 text-white border-none">
                    <InfinityIcon className="h-3.5 w-3.5 mr-1" />
                    Lifetime Access
                  </Badge>
                  {subscriptionSummary.startDateLabel && (
                    <p className="text-xs text-muted-foreground">
                      Started: {subscriptionSummary.startDateLabel}
                    </p>
                  )}
                </div>
              ) : (
                <div className="space-y-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <Badge
                      variant={subscriptionSummary.isExpired ? "destructive" : "default"}
                      className="text-xs px-2.5 py-0.5 capitalize"
                    >
                      {subscriptionSummary.statusLabel}
                    </Badge>
                    {subscriptionSummary.daysLeftLabel && (
                      <span className="text-xs font-medium text-foreground">
                        {subscriptionSummary.daysLeftLabel}
                      </span>
                    )}
                  </div>
                  {subscriptionSummary.startDateLabel && (
                    <p className="text-xs text-muted-foreground">
                      Start: {subscriptionSummary.startDateLabel}
                    </p>
                  )}
                  {subscriptionSummary.expiryDateLabel && (
                    <p className="text-xs text-muted-foreground">
                      Expiry: {subscriptionSummary.expiryDateLabel}
                    </p>
                  )}
                </div>
              )}
            </div>

            <div className="space-y-1.5">
              <div className="flex items-center gap-1.5 text-xs text-muted-foreground">
                <Monitor className="h-3.5 w-3.5" />
                <span>Active Devices</span>
              </div>
              <Badge variant={activeSessions.length > 0 ? "default" : "secondary"} className="text-sm px-3 py-1 font-mono">
                {loading ? "..." : activeSessions.length}
              </Badge>
            </div>
          </div>

          <div className="p-3 rounded-lg bg-muted/50 border border-border/50">
            <p className="text-xs sm:text-sm text-muted-foreground">
              <AlertTriangle className="h-4 w-4 inline mr-2 text-amber-500" />
              For subscription changes or license inquiries, please contact support or administration.
            </p>
          </div>
        </CardContent>
      </Card>

      {/* Card 3: Sub-Users */}
      <SubUserManagement />

      {/* Card 4: Active Login Sessions */}
      <Card className="border shadow-xs">
        <Collapsible open={sessionsExpanded} onOpenChange={setSessionsExpanded}>
          <CardHeader className="py-3.5 px-4 sm:px-6">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <CollapsibleTrigger asChild>
                <button
                  type="button"
                  className="flex items-center gap-3 text-left flex-1 min-w-0 group cursor-pointer"
                >
                  <div className="p-2 rounded-lg bg-primary/10 shrink-0">
                    <Monitor className="h-4 w-4 text-primary" />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="text-base sm:text-lg font-semibold text-foreground">
                        Active Login Sessions
                      </span>
                      <Badge variant="secondary" className="text-xs">
                        {loading
                          ? "..."
                          : `${activeSessions.length} ${activeSessions.length === 1 ? "device" : "devices"}`}
                      </Badge>
                    </div>
                    <p className="text-xs text-muted-foreground">
                      View and manage devices signed in to this account
                    </p>
                  </div>
                  <ChevronDown
                    className={`h-4 w-4 text-muted-foreground transition-transform duration-200 shrink-0 ${
                      sessionsExpanded ? "rotate-180" : ""
                    }`}
                  />
                </button>
              </CollapsibleTrigger>

              {!loading && activeSessions.length > 0 && (
                <Button
                  type="button"
                  variant="destructive"
                  size="sm"
                  onClick={() => setLogoutAllDialogOpen(true)}
                  disabled={actionLoading}
                  className="gap-1.5 shrink-0"
                >
                  <LogOut className="h-3.5 w-3.5" />
                  Logout All
                </Button>
              )}
            </div>
          </CardHeader>

          <CollapsibleContent>
            <CardContent className="pt-0 px-4 sm:px-6 pb-4 sm:pb-6 border-t">
              {loading ? (
                <div className="flex items-center justify-center py-6">
                  <Loader2 className="h-6 w-6 animate-spin text-primary" />
                </div>
              ) : sortedSessions.length === 0 ? (
                <div className="text-center py-6 text-muted-foreground text-sm">
                  No active sessions found
                </div>
              ) : (
                <div className="space-y-2.5 max-h-[400px] overflow-y-auto pt-4 pr-1">
                  {sortedSessions.map((session) => {
                    const deviceInfo = parseUserAgentDevice(session.user_agent);
                    const isCurrentDevice = Boolean(currentSessionId && session.id === currentSessionId);
                    const loginFormatted = formatSessionTimestamp(session.created_at);
                    const expiryFormatted = formatSessionExpiry(session.not_after);

                    return (
                      <div
                        key={session.id}
                        className="p-3 rounded-lg border border-border/60 bg-card hover:bg-accent/5 transition-colors"
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="flex items-start gap-3 flex-1 min-w-0">
                            <div className="mt-0.5 text-muted-foreground shrink-0">
                              {deviceInfo.isMobile ? (
                                <Smartphone className="h-4 w-4" />
                              ) : (
                                <Monitor className="h-4 w-4" />
                              )}
                            </div>
                            <div className="space-y-1 flex-1 min-w-0">
                              <div className="flex flex-wrap items-center gap-2">
                                <p className="text-sm font-medium text-foreground">{deviceInfo.browser}</p>
                                {isCurrentDevice && (
                                  <Badge className="bg-primary/15 text-primary border border-primary/30 text-[10px] px-1.5 py-0 h-4">
                                    This device
                                  </Badge>
                                )}
                              </div>
                              <p className="text-xs text-muted-foreground">{deviceInfo.os}</p>
                              <div className="space-y-0.5 text-xs text-muted-foreground">
                                {session.ip && <p className="break-all">IP: {session.ip}</p>}
                                {loginFormatted && <p>Login: {loginFormatted}</p>}
                                {expiryFormatted && <p>Expires: {expiryFormatted}</p>}
                              </div>
                            </div>
                          </div>

                          <Button
                            type="button"
                            onClick={() => setDeleteSessionId(session.id)}
                            variant="ghost"
                            size="sm"
                            disabled={actionLoading}
                            className="text-destructive hover:text-destructive hover:bg-destructive/10 shrink-0"
                            title="Terminate session"
                          >
                            <Trash2 className="h-4 w-4" />
                          </Button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </CardContent>
          </CollapsibleContent>
        </Collapsible>
      </Card>

      {/* Logout All Dialog */}
      <AlertDialog open={logoutAllDialogOpen} onOpenChange={setLogoutAllDialogOpen}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Logout All Devices?</AlertDialogTitle>
            <AlertDialogDescription>
              This will log you out of all devices, including this one.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={actionLoading}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={handleLogoutAll}
              disabled={actionLoading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {actionLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Logout All
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Delete Single Session Dialog */}
      <AlertDialog open={!!deleteSessionId} onOpenChange={(open) => !open && setDeleteSessionId(null)}>
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Terminate Session?</AlertDialogTitle>
            <AlertDialogDescription>
              This will immediately end this login session. The device will need to log in again to access the account.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={actionLoading}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={() => deleteSessionId && handleDeleteSession(deleteSessionId)}
              disabled={actionLoading}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
            >
              {actionLoading && <Loader2 className="h-4 w-4 mr-2 animate-spin" />}
              Terminate Session
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
};
