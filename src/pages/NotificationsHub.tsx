import React, { useState, useMemo, useCallback, useEffect } from "react";
import { useSearchParams, useNavigate } from "react-router-dom";
import { SeoHead } from "@/components/SeoHead";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Badge } from "@/components/ui/badge";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from "@/components/ui/dropdown-menu";
import {
  Bell,
  Plane,
  Wallet,
  Clock,
  Sliders,
  Plus,
  Search,
  CheckCircle2,
  Check,
  Moon,
  Trash2,
  ExternalLink,
  ChevronDown,
  ArrowUpDown,
  Filter,
  Volume2,
  VolumeX,
} from "lucide-react";
import { useUnifiedAlerts, type PortalAlertItem, type AlertPreferences } from "@/hooks/useUnifiedAlerts";
import {
  DEFAULT_DAYS_BEFORE_DEPARTURE,
  DEFAULT_DAYS_BEFORE_DUE_DATE,
  clampDaysBeforeDeparture,
  clampDaysBeforeDueDate,
} from "@/lib/alertPreferences";
import { openPaymentVoucher } from "@/lib/openPaymentVoucher";
import { normalizeVoucherDirection } from "@/lib/paymentVoucherHelpers";
import { DateRangeFilter, type DateRangeFilterValue } from "@/components/DateRangeFilter";
import { isDateWithinPreset } from "@/lib/dateFilterUtils";
import { cleanPastedSearch, matchesSmartSearch } from "@/lib/searchUtils";
import { NewReminderDialog } from "@/components/NewReminderDialog";
import { CopyValue } from "@/components/ui/CopyValue";
import { Switch } from "@/components/ui/switch";
import { Label } from "@/components/ui/label";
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
import { useReminders } from "@/hooks/useReminders";
import {
  getAsyncPushStatus,
  getCurrentPushStatus,
  requestPushNotificationAccess,
  type PushPermissionInfo,
} from "@/lib/pushNotifications";
import { toast } from "sonner";
import { cn } from "@/lib/utils";
import {
  SectionTabBar,
  SectionTabButton,
  SectionTabCount,
} from "@/components/ui/SectionTabs";

type NotificationTab = "all" | "travel" | "accounts" | "reminders" | "preferences";
type StatusFilter = "active" | "done" | "snoozed" | "all";

export default function NotificationsHub() {
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const rawTab = searchParams.get("tab") as NotificationTab;
  const currentTab: NotificationTab =
    rawTab === "travel" || rawTab === "accounts" || rawTab === "reminders" || rawTab === "preferences"
      ? rawTab
      : "all";

  const {
    allAlerts = [],
    activeAlerts = [],
    counts,
    preferences,
    savePreferences,
    markAsRead,
    markAllAsRead,
    markAsDone,
    snoozeAlert,
    dismissAlert,
    remindersError,
    refetchReminders,
  } = useUnifiedAlerts({ immediate: true });
  const { deleteReminder } = useReminders();
  const [reminderToDelete, setReminderToDelete] = useState<{
    alertId: string;
    sourceId?: string;
    title?: string;
  } | null>(null);

  // Search, Status, and Date filters
  const [searchQuery, setSearchQuery] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("active");
  const [dateFilter, setDateFilter] = useState<DateRangeFilterValue>({
    preset: "this_month",
  });

  const [isAddReminderOpen, setIsAddReminderOpen] = useState(false);
  const [pushStatus, setPushStatus] = useState<PushPermissionInfo>(() => getCurrentPushStatus());
  const [requestingPush, setRequestingPush] = useState(false);

  const refreshPushStatus = useCallback(async () => {
    const next = await getAsyncPushStatus();
    setPushStatus(next);
  }, []);

  useEffect(() => {
    void refreshPushStatus();
    const handleFocusOrVisibility = () => {
      if (typeof document !== "undefined" && document.visibilityState === "hidden") return;
      void refreshPushStatus();
    };
    window.addEventListener("focus", handleFocusOrVisibility);
    document.addEventListener("visibilitychange", handleFocusOrVisibility);
    return () => {
      window.removeEventListener("focus", handleFocusOrVisibility);
      document.removeEventListener("visibilitychange", handleFocusOrVisibility);
    };
  }, [refreshPushStatus]);

  const handleTabChange = useCallback(
    (val: NotificationTab) => {
      setSearchParams({ tab: val }, { replace: true });
    },
    [setSearchParams]
  );

  // Filter alerts by Tab, Date, Search, and Status
  const filteredAlerts = useMemo(() => {
    return allAlerts.filter((item) => {
      // 1. Tab filter
      if (currentTab === "travel" && item.type !== "travel") return false;
      if (currentTab === "accounts" && item.type !== "accounts") return false;
      if (currentTab === "reminders" && item.type !== "reminders") return false;

      // 2. Status filter
      const nowIso = new Date().toISOString();
      const isSnoozed = item.snoozedUntil && item.snoozedUntil > nowIso;
      if (statusFilter === "active" && (item.isDone || isSnoozed)) return false;
      if (statusFilter === "done" && !item.isDone) return false;
      if (statusFilter === "snoozed" && !isSnoozed) return false;

      // 3. Date filter
      const itemDate = item.dueDate || item.createdAt.slice(0, 10);
      if (!isDateWithinPreset(itemDate, dateFilter.preset, dateFilter.customFrom, dateFilter.customTo)) {
        return false;
      }

      // 4. Search query: title, client, invoice no, PNR, ticket no
      if (searchQuery.trim()) {
        const matched = matchesSmartSearch(
          {
            docNumbers: [item.invoiceNo],
            textFields: [
              item.title,
              item.description,
              item.clientName,
              item.vendorName,
              item.pnr,
              item.ticketNo,
            ],
          },
          searchQuery
        );
        if (!matched) {
          return false;
        }
      }

      return true;
    });
  }, [allAlerts, currentTab, statusFilter, dateFilter, searchQuery]);

  // Priority border and badge styling
  const getPriorityStyle = (priority: PortalAlertItem["priority"]) => {
    switch (priority) {
      case "overdue":
        return {
          border: "border-l-4 border-l-red-500",
          badge: <Badge className="bg-red-500 text-white text-[10px] px-1.5 py-0 h-4 font-bold">OVERDUE</Badge>,
          bg: "bg-red-50/30 dark:bg-red-950/20",
        };
      case "due_today":
        return {
          border: "border-l-4 border-l-amber-500",
          badge: <Badge className="bg-amber-500 text-white text-[10px] px-1.5 py-0 h-4 font-bold">DUE TODAY</Badge>,
          bg: "bg-amber-50/30 dark:bg-amber-950/20",
        };
      case "upcoming":
        return {
          border: "border-l-4 border-l-blue-500",
          badge: <Badge className="bg-blue-500 text-white text-[10px] px-1.5 py-0 h-4 font-bold">UPCOMING</Badge>,
          bg: "bg-blue-50/20 dark:bg-blue-950/20",
        };
      default:
        return {
          border: "border-l-4 border-l-slate-400",
          badge: <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">INFO</Badge>,
          bg: "bg-slate-50/30 dark:bg-slate-900/30",
        };
    }
  };

  const handleActionClick = (alert: PortalAlertItem) => {
    markAsRead(alert.id);
    if (alert.mainAction.url) {
      navigate(alert.mainAction.url);
    } else if (alert.mainAction.modalType === "payment_voucher") {
      openPaymentVoucher({
        partyId: alert.mainAction.modalProps?.partyId,
        direction: normalizeVoucherDirection(alert.mainAction.modalProps?.direction),
        invoiceNo: alert.mainAction.modalProps?.invoiceNo,
        amount: alert.mainAction.modalProps?.amount,
      });
    } else if (alert.mainAction.modalType === "expense") {
      navigate("/app/sales-expenses?tab=expenses&new=1");
    } else if (alert.mainAction.modalType === "refund") {
      navigate("/app/sales-expenses?tab=refunds-voids&new=1");
    }
  };

  return (
    <div className="space-y-3 max-w-7xl mx-auto">
      <SeoHead
        title="Notifications & Alerts Hub - TAMS Pro"
        description="Unified live alert feed: flights, Umrah departures, daily expense prompts, and custom tasks."
        path="/app/notifications"
      />

      {/* 1. TOP HEADER & PILL TABS */}
      <div className="bg-background/95 backdrop-blur-md pb-2 pt-1 border-b space-y-2.5">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 rounded-lg bg-indigo-50 dark:bg-indigo-950/60 text-indigo-600 dark:text-indigo-400 flex items-center justify-center shrink-0">
              <Bell className="w-4 h-4" />
            </div>
            <div>
              <h1 className="text-xl font-bold tracking-tight text-foreground flex items-center gap-2">
                Notifications & Alerts Hub
                {counts.all > 0 && (
                  <Badge variant="destructive" className="text-xs font-bold h-5 px-1.5">
                    {counts.all} Unread
                  </Badge>
                )}
              </h1>
            </div>
          </div>

          <div className="flex items-center gap-2 self-start sm:self-auto flex-wrap">
            <DateRangeFilter
              value={dateFilter}
              onChange={setDateFilter}
              defaultValue={{ preset: "this_month" }}
              className="h-8 text-xs shrink-0"
            />
            <Button
              size="sm"
              onClick={() => setIsAddReminderOpen(true)}
              className="h-8 px-3 text-xs font-bold gap-1.5 bg-amber-600 hover:bg-amber-700 text-white shadow-xs"
            >
              <Plus className="w-3.5 h-3.5" />
              New Reminder
            </Button>
          </div>
        </div>

        {/* Tabs Bar: All Activity | Flights & Umrah | Accounts & Operations | My Reminders | Preferences */}
        <div className="flex items-center justify-between gap-2 pb-1">
          <SectionTabBar>
            <SectionTabButton
              active={currentTab === "all"}
              size="sm"
              onClick={() => handleTabChange("all")}
            >
              <Bell className="w-3.5 h-3.5" />
              <span>All Activity</span>
              <SectionTabCount active={currentTab === "all"}>
                {counts.all}
              </SectionTabCount>
            </SectionTabButton>

            <SectionTabButton
              active={currentTab === "travel"}
              size="sm"
              onClick={() => handleTabChange("travel")}
            >
              <Plane className="w-3.5 h-3.5 text-blue-500" />
              <span>Flights & Umrah</span>
              <SectionTabCount active={currentTab === "travel"}>
                {counts.travel}
              </SectionTabCount>
            </SectionTabButton>

            <SectionTabButton
              active={currentTab === "accounts"}
              size="sm"
              onClick={() => handleTabChange("accounts")}
            >
              <Wallet className="w-3.5 h-3.5 text-emerald-500" />
              <span>Accounts & Operations</span>
              <SectionTabCount active={currentTab === "accounts"}>
                {counts.accounts}
              </SectionTabCount>
            </SectionTabButton>

            <SectionTabButton
              active={currentTab === "reminders"}
              size="sm"
              onClick={() => handleTabChange("reminders")}
            >
              <Clock className="w-3.5 h-3.5 text-amber-500" />
              <span>My Reminders</span>
              <SectionTabCount active={currentTab === "reminders"}>
                {counts.reminders}
              </SectionTabCount>
            </SectionTabButton>

            <SectionTabButton
              active={currentTab === "preferences"}
              size="sm"
              onClick={() => handleTabChange("preferences")}
            >
              <Sliders className="w-3.5 h-3.5 text-purple-500" />
              <span>Preferences</span>
            </SectionTabButton>
          </SectionTabBar>

          {currentTab !== "preferences" && (
            <div className="flex items-center gap-2 shrink-0">
              <Button
                variant="ghost"
                size="sm"
                onClick={() => markAllAsRead()}
                className="h-8 text-xs font-semibold text-primary hover:bg-primary/10"
              >
                Mark all read
              </Button>
            </div>
          )}
        </div>
      </div>

      {/* FILTER BAR: Search Bar & Status Filter (for tabs other than preferences) */}
      {currentTab !== "preferences" && (
        <div className="flex flex-col md:flex-row md:items-center justify-between gap-2.5 p-2 bg-slate-50 dark:bg-slate-900/60 rounded-xl border">
          <div className="relative flex-1 min-w-0 md:min-w-[200px]">
            <Search className="w-4 h-4 absolute left-2.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            <Input
              id="notifications-search"
              name="notificationsSearch"
              aria-label="Search notifications by title, client, invoice number, PNR, or ticket number"
              type="text"
              placeholder="Search by title, client, invoice no, PNR, or ticket no..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              onPaste={(e) => {
                const pasted = e.clipboardData.getData("text");
                if (pasted) {
                  e.preventDefault();
                  setSearchQuery(cleanPastedSearch(pasted));
                }
              }}
              className="h-11 md:h-8 pl-8 text-base md:text-xs bg-white dark:bg-slate-950"
            />
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <span className="text-[11px] font-semibold text-muted-foreground">Status:</span>
            <div className="flex flex-wrap items-center gap-1">
              {(["active", "done", "snoozed", "all"] as StatusFilter[]).map((st) => (
                <button
                  key={st}
                  type="button"
                  data-compact-btn=""
                  onClick={() => setStatusFilter(st)}
                  className={cn(
                    "min-h-[38px] md:min-h-0 md:h-7 px-3 md:px-2.5 rounded-lg text-xs font-semibold transition-all capitalize",
                    statusFilter === st
                      ? "bg-slate-900 text-white dark:bg-slate-100 dark:text-slate-900 shadow-xs"
                      : "bg-white dark:bg-slate-800 text-slate-600 dark:text-slate-300 border hover:bg-slate-100"
                  )}
                >
                  {st}
                </button>
              ))}
            </div>
          </div>
        </div>
      )}

      {/* TAB CONTENT */}

      {/* TAB 1, 2, 3: CARDS FEED (All Activity, Flights & Umrah, Accounts & Operations) */}
      {(currentTab === "all" || currentTab === "travel" || currentTab === "accounts") && (
        <div className="space-y-2.5">
          {filteredAlerts.length === 0 ? (
            <div className="p-12 text-center border rounded-2xl bg-white dark:bg-slate-900 shadow-xs space-y-2">
              <CheckCircle2 className="w-10 h-10 mx-auto text-emerald-500/60" />
              <h3 className="font-bold text-sm text-foreground">No alerts match your filter</h3>
              <p className="text-xs text-muted-foreground max-w-sm mx-auto">
                All client dues, departures, and operational tasks are up to date for this period.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              {filteredAlerts.map((alert) => {
                const style = getPriorityStyle(alert.priority);
                return (
                  <div
                    key={alert.id}
                    className={cn(
                      "p-3 sm:p-3.5 rounded-xl border bg-white dark:bg-slate-900 shadow-xs transition-all hover:shadow-md flex flex-col sm:flex-row sm:items-center justify-between gap-3",
                      style.border,
                      !alert.isRead ? style.bg : "opacity-90"
                    )}
                  >
                    {/* Left: Alert Information */}
                    <div className="space-y-1 min-w-0 flex-1">
                      <div className="flex items-center gap-2 flex-wrap">
                        {style.badge}
                        <span
                          className={cn(
                            "text-xs sm:text-sm text-foreground truncate",
                            !alert.isRead ? "font-bold text-slate-950 dark:text-white" : "font-semibold"
                          )}
                        >
                          {alert.title}
                        </span>
                        {alert.dueDate && (
                          <span className="text-[11px] font-mono text-muted-foreground ml-auto sm:ml-0">
                            Due: {alert.dueDate}
                          </span>
                        )}
                      </div>

                      <p className="text-xs text-muted-foreground line-clamp-2">
                        {alert.description}
                      </p>

                      {/* Copyable tags */}
                      <div className="flex items-center gap-3 text-[11px] text-muted-foreground flex-wrap pt-0.5">
                        {alert.invoiceNo && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            Inv: <CopyValue value={alert.invoiceNo} label="invoice no" className="text-primary font-bold" />
                          </span>
                        )}
                        {alert.pnr && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            PNR: <CopyValue value={alert.pnr} label="PNR" className="text-primary font-bold" />
                          </span>
                        )}
                        {alert.ticketNo && (
                          <span className="inline-flex items-center gap-1 font-mono">
                            Ticket: <CopyValue value={alert.ticketNo} label="ticket no" className="text-primary font-bold" />
                          </span>
                        )}
                        {alert.clientName && (
                          <span className="inline-flex items-center gap-1">
                            Client: <CopyValue value={alert.clientName} label="client name" className="text-primary" />
                          </span>
                        )}
                      </div>
                    </div>

                    {/* Right: Actions */}
                    <div className="flex items-center gap-1.5 shrink-0 self-end sm:self-center">
                      <Button
                        size="sm"
                        onClick={() => handleActionClick(alert)}
                        className="h-8 text-xs font-bold px-3 shadow-xs"
                      >
                        {alert.mainAction.label}
                      </Button>

                      {alert.secondaryAction && (
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => {
                            markAsRead(alert.id);
                            navigate(alert.secondaryAction!.url!);
                          }}
                          className="h-8 text-xs font-medium"
                        >
                          {alert.secondaryAction.label}
                        </Button>
                      )}

                      {/* Mark Done button */}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => markAsDone(alert.id)}
                        className="h-8 text-xs font-medium text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/40"
                        title="Mark Done"
                      >
                        <Check className="w-3.5 h-3.5 mr-1" />
                        Done
                      </Button>

                      {/* Snooze Dropdown */}
                      <DropdownMenu>
                        <DropdownMenuTrigger asChild>
                          <Button variant="ghost" size="sm" className="h-8 text-xs px-2 text-muted-foreground">
                            <Moon className="w-3.5 h-3.5 mr-1" />
                            Snooze
                          </Button>
                        </DropdownMenuTrigger>
                        <DropdownMenuContent align="end" className="text-xs">
                          <DropdownMenuItem onClick={() => snoozeAlert(alert.id, "1h")}>
                            Snooze for 1 hour
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => snoozeAlert(alert.id, "tonight")}>
                            Snooze until tonight (9 PM)
                          </DropdownMenuItem>
                          <DropdownMenuItem onClick={() => snoozeAlert(alert.id, "tomorrow")}>
                            Snooze until tomorrow morning
                          </DropdownMenuItem>
                        </DropdownMenuContent>
                      </DropdownMenu>

                      {/* Dismiss */}
                      <Button
                        variant="ghost"
                        size="sm"
                        onClick={() => dismissAlert(alert.id)}
                        className="h-8 px-2 text-xs text-muted-foreground hover:text-destructive"
                        title="Dismiss"
                      >
                        Dismiss
                      </Button>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}

      {/* TAB 4: MY REMINDERS REGISTER TABLE */}
      {currentTab === "reminders" && (
        <div className="space-y-3">
          {/* Reminders Table Register */}
          <div className="border rounded-xl overflow-hidden bg-white dark:bg-slate-900 shadow-xs">
            {/* Mobile Reminder Cards (< 768px) */}
            <div className="md:hidden divide-y divide-border/60">
              {remindersError ? (
                <div className="p-6 text-center space-y-2">
                  <p className="text-xs font-medium text-destructive">Could not load custom reminders.</p>
                  <Button variant="outline" size="sm" onClick={() => void refetchReminders()}>
                    Tap to retry
                  </Button>
                </div>
              ) : filteredAlerts.length === 0 ? (
                <div className="py-8 text-center text-xs text-muted-foreground">
                  No reminders found for this filter.
                </div>
              ) : (
                filteredAlerts.map((r) => {
                  const isOverdue = r.priority === "overdue";
                  return (
                    <div
                      key={r.id}
                      className={cn("p-3.5 space-y-2 text-xs", isOverdue && "bg-red-50/20")}
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <span className="font-mono text-[11px] text-muted-foreground">
                            {r.dueDate || r.createdAt.slice(0, 10)} • {r.remindTime || "09:00"} •{" "}
                            <CopyValue value={r.reminderNo || (r.sourceId ? `REM-${r.sourceId.slice(0, 4)}` : "REM-AUTO")} label="reminder no" />
                          </span>
                          <p className="font-semibold text-sm text-foreground break-words mt-0.5">{r.title}</p>
                        </div>
                        {getPriorityStyle(r.priority).badge}
                      </div>
                      <div className="flex items-center justify-between gap-2 text-muted-foreground">
                        <span className="truncate">{r.clientName || r.vendorName || "General"}</span>
                        <div className="flex items-center gap-1.5 shrink-0">
                          <Badge variant="outline" className="text-[10px] uppercase">
                            {r.sourceType || "Task"}
                          </Badge>
                          <span className={r.isDone ? "font-bold text-emerald-600" : "font-bold text-amber-600"}>
                            {r.isDone ? "Done" : "Active"}
                          </span>
                        </div>
                      </div>
                      <div className="flex flex-wrap items-center justify-end gap-1.5 pt-1.5 border-t border-border/50">
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => markAsDone(r.id)}
                          className="text-xs font-semibold text-emerald-600"
                        >
                          Done
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => snoozeAlert(r.id, "tomorrow")}
                          className="text-xs text-muted-foreground"
                        >
                          Snooze
                        </Button>
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() =>
                            setReminderToDelete({
                              alertId: r.id,
                              sourceId: r.sourceId,
                              title: r.title,
                            })
                          }
                          className="text-xs text-destructive hover:bg-destructive/10"
                        >
                          Delete
                        </Button>
                      </div>
                    </div>
                  );
                })
              )}
            </div>

            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-xs text-left">
                <thead className="bg-[#0B192C] text-white uppercase text-[11px] font-bold tracking-wider">
                  <tr>
                    <th className="py-2.5 px-3">Date</th>
                    <th className="py-2.5 px-3">Time</th>
                    <th className="py-2.5 px-3">Reminder No</th>
                    <th className="py-2.5 px-4 min-w-[200px]">Title</th>
                    <th className="py-2.5 px-3">Linked To</th>
                    <th className="py-2.5 px-3">Type</th>
                    <th className="py-2.5 px-3">Priority</th>
                    <th className="py-2.5 px-3">Status</th>
                    <th className="py-2.5 px-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-border/60">
                  {remindersError ? (
                    <tr>
                      <td colSpan={9} className="py-6 text-center">
                        <p className="text-xs sm:text-sm font-medium text-destructive mb-2">
                          Could not load custom reminders.
                        </p>
                        <Button
                          variant="outline"
                          size="sm"
                          onClick={() => void refetchReminders()}
                        >
                          Tap to retry
                        </Button>
                      </td>
                    </tr>
                  ) : filteredAlerts.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-muted-foreground">
                        No reminders found for this filter.
                      </td>
                    </tr>
                  ) : (
                    filteredAlerts.map((r) => {
                      const isOverdue = r.priority === "overdue";
                      return (
                        <tr
                          key={r.id}
                          className={cn(
                            "hover:bg-muted/40 transition-colors",
                            isOverdue && "bg-red-50/20 text-red-700 dark:text-red-400"
                          )}
                        >
                          <td className="py-2.5 px-3 font-mono">
                            {r.dueDate || r.createdAt.slice(0, 10)}
                          </td>
                          <td className="py-2.5 px-3 font-mono text-muted-foreground">
                            {r.remindTime || "09:00"}
                          </td>
                          <td className="py-2.5 px-3 font-mono font-bold">
                            <CopyValue value={r.reminderNo || (r.sourceId ? `REM-${r.sourceId.slice(0, 4)}` : "REM-AUTO")} label="reminder no" />
                          </td>
                          <td className="py-2.5 px-4 font-semibold text-foreground">
                            {r.title}
                          </td>
                          <td className="py-2.5 px-3 text-muted-foreground">
                            {r.clientName || r.vendorName || "General"}
                          </td>
                          <td className="py-2.5 px-3">
                            <Badge variant="outline" className="text-[10px] uppercase">
                              {r.sourceType || "Task"}
                            </Badge>
                          </td>
                          <td className="py-2.5 px-3">
                            {getPriorityStyle(r.priority).badge}
                          </td>
                          <td className="py-2.5 px-3 font-bold">
                            {r.isDone ? (
                              <span className="text-emerald-600">Done</span>
                            ) : (
                              <span className="text-amber-600">Active</span>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right">
                            <div className="flex items-center justify-end gap-1">
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => markAsDone(r.id)}
                                className="h-7 px-2 text-[11px] font-semibold text-emerald-600"
                              >
                                Done
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() => snoozeAlert(r.id, "tomorrow")}
                                className="h-7 px-2 text-[11px] text-muted-foreground"
                              >
                                Snooze
                              </Button>
                              <Button
                                variant="ghost"
                                size="sm"
                                onClick={() =>
                                  setReminderToDelete({
                                    alertId: r.id,
                                    sourceId: r.sourceId,
                                    title: r.title,
                                  })
                                }
                                className="h-7 px-2 text-[11px] text-destructive hover:bg-destructive/10"
                              >
                                Delete
                              </Button>
                            </div>
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>

            {/* Total count footer */}
            <div className="p-2.5 border-t bg-muted/20 flex items-center justify-between text-xs font-semibold text-muted-foreground">
              <span>TOTAL REMINDERS</span>
              <span className="font-mono text-foreground font-bold">{filteredAlerts.length}</span>
            </div>
          </div>
        </div>
      )}

      {/* TAB 5: PREFERENCES TAB (functional, saved per user) */}
      {currentTab === "preferences" && (
        <div className="max-w-4xl space-y-4">
          <div className="p-4 sm:p-5 rounded-xl border bg-white dark:bg-slate-900 shadow-xs space-y-4">
            <div>
              <h2 className="text-base font-bold text-foreground">Notification & Alert Generator Preferences</h2>
              <p className="text-xs text-muted-foreground mt-0.5">
                Configure auto alert rules, threshold settings, and daily operational reminders.
              </p>
            </div>

            {/* Alert Type Toggles */}
            <div className="space-y-2 pt-2 border-t">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Alert Triggers
              </span>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5">
                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Pending Client Payments</p>
                    <p className="text-[11px] text-muted-foreground">Alert when invoice remaining amount is &gt; 0</p>
                  </div>
                  <Switch
                    checked={preferences.pendingClientPayment}
                    onCheckedChange={(val) => savePreferences({ pendingClientPayment: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Invoice Overdue Alerts</p>
                    <p className="text-[11px] text-muted-foreground">Flag invoices past Remaining Due Date</p>
                  </div>
                  <Switch
                    checked={preferences.invoiceOverdue}
                    onCheckedChange={(val) => savePreferences({ invoiceOverdue: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Payment Due Soon</p>
                    <p className="text-[11px] text-muted-foreground">Alert for balances due within configured days</p>
                  </div>
                  <Switch
                    checked={preferences.paymentDueSoon}
                    onCheckedChange={(val) => savePreferences({ paymentDueSoon: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Vendor Payable Due</p>
                    <p className="text-[11px] text-muted-foreground">Alert for outstanding supplier payable balances</p>
                  </div>
                  <Switch
                    checked={preferences.vendorPayableDue}
                    onCheckedChange={(val) => savePreferences({ vendorPayableDue: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Upcoming Departures (Flight/Umrah)</p>
                    <p className="text-[11px] text-muted-foreground">Flag passenger travel within departure window</p>
                  </div>
                  <Switch
                    checked={preferences.upcomingDeparture}
                    onCheckedChange={(val) => savePreferences({ upcomingDeparture: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Recurring Operating Expenses</p>
                    <p className="text-[11px] text-muted-foreground">Reminder when recurring rent/utility is due</p>
                  </div>
                  <Switch
                    checked={preferences.recurringExpenseDue}
                    onCheckedChange={(val) => savePreferences({ recurringExpenseDue: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Query & Quotation Follow-ups</p>
                    <p className="text-[11px] text-muted-foreground">Follow-up due for open leads & proposals</p>
                  </div>
                  <Switch
                    checked={preferences.queryQuoteFollowUp}
                    onCheckedChange={(val) => savePreferences({ queryQuoteFollowUp: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">End-of-Day Ledger Close</p>
                    <p className="text-[11px] text-muted-foreground">Prompt team to log expenses and check cash</p>
                  </div>
                  <Switch
                    checked={preferences.endOfDayReminder}
                    onCheckedChange={(val) => savePreferences({ endOfDayReminder: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Low Cash/Bank Balance Alert</p>
                    <p className="text-[11px] text-muted-foreground">Flag when cash in hand drops below threshold</p>
                  </div>
                  <Switch
                    checked={preferences.lowBalanceAlert}
                    onCheckedChange={(val) => savePreferences({ lowBalanceAlert: val })}
                  />
                </div>

                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Pending Vendor Refunds</p>
                    <p className="text-[11px] text-muted-foreground">Track recovered refunds from airlines/suppliers</p>
                  </div>
                  <Switch
                    checked={preferences.pendingRefund}
                    onCheckedChange={(val) => savePreferences({ pendingRefund: val })}
                  />
                </div>
              </div>
            </div>

            {/* Threshold & Timing Settings */}
            <div className="space-y-3 pt-3 border-t">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                  Timing & Threshold Settings
                </span>
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  onClick={() =>
                    savePreferences({
                      daysBeforeDeparture: DEFAULT_DAYS_BEFORE_DEPARTURE,
                      daysBeforeDueDate: DEFAULT_DAYS_BEFORE_DUE_DATE,
                    })
                  }
                  className="h-7 text-[11px] px-2.5 font-semibold"
                >
                  Reset Defaults (2d / 1d)
                </Button>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-3 gap-3">
                <div>
                  <Label className="text-xs font-semibold text-foreground">Days Before Departure to Alert</Label>
                  <Input
                    type="number"
                    min="1"
                    max="30"
                    value={preferences.daysBeforeDeparture}
                    onChange={(e) => savePreferences({ daysBeforeDeparture: clampDaysBeforeDeparture(e.target.value) })}
                    className="h-8 text-xs mt-1"
                  />
                  <p className="text-[11px] text-muted-foreground mt-1">Default: 2 days</p>
                </div>

                <div>
                  <Label className="text-xs font-semibold text-foreground">Days Before Due Date to Alert</Label>
                  <Input
                    type="number"
                    min="1"
                    max="14"
                    value={preferences.daysBeforeDueDate}
                    onChange={(e) => savePreferences({ daysBeforeDueDate: clampDaysBeforeDueDate(e.target.value) })}
                    className="h-8 text-xs mt-1"
                  />
                  <p className="text-[11px] text-muted-foreground mt-1">Default: 1 day</p>
                </div>

                <div>
                  <Label className="text-xs font-semibold text-foreground">End-of-Day Reminder Time</Label>
                  <Input
                    type="time"
                    value={preferences.endOfDayTime}
                    onChange={(e) => savePreferences({ endOfDayTime: e.target.value })}
                    className="h-8 text-xs mt-1"
                  />
                </div>

                <div>
                  <Label className="text-xs font-semibold text-foreground">Low Cash Balance Threshold (PKR)</Label>
                  <Input
                    type="number"
                    value={preferences.lowBalanceThreshold}
                    onChange={(e) => savePreferences({ lowBalanceThreshold: Number(e.target.value) || 0 })}
                    className="h-8 text-xs mt-1"
                  />
                </div>

                <div>
                  <Label className="text-xs font-semibold text-foreground">Quiet Hours Start</Label>
                  <Input
                    type="time"
                    value={preferences.quietHoursStart}
                    onChange={(e) => savePreferences({ quietHoursStart: e.target.value })}
                    className="h-8 text-xs mt-1"
                  />
                </div>

                <div>
                  <Label className="text-xs font-semibold text-foreground">Quiet Hours End</Label>
                  <Input
                    type="time"
                    value={preferences.quietHoursEnd}
                    onChange={(e) => savePreferences({ quietHoursEnd: e.target.value })}
                    className="h-8 text-xs mt-1"
                  />
                </div>
              </div>
            </div>

            {/* Delivery Channels */}
            <div className="space-y-2 pt-3 border-t">
              <span className="text-xs font-bold uppercase tracking-wider text-muted-foreground">
                Delivery Channels
              </span>

              <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                <div className="flex items-center justify-between p-2.5 rounded-lg border bg-muted/15">
                  <div className="pr-2">
                    <p className="font-semibold text-xs text-foreground">Sound Notifications</p>
                    <p className="text-[11px] text-muted-foreground">Play gentle chime on new high-priority alerts</p>
                  </div>
                  <Switch
                    checked={preferences.soundEnabled}
                    onCheckedChange={(val) => savePreferences({ soundEnabled: val })}
                  />
                </div>

                <div className="flex flex-col gap-2 p-2.5 rounded-lg border bg-muted/15">
                  <div className="flex items-center justify-between gap-3">
                    <div className="pr-2 min-w-0">
                      <div className="flex items-center gap-2 flex-wrap">
                        <p className="font-semibold text-xs text-foreground">Browser Push Notifications</p>
                        {pushStatus.state === "enabled" && (
                          <Badge className="bg-emerald-600 text-white text-[10px] px-1.5 py-0 h-4">
                            Enabled
                          </Badge>
                        )}
                        {pushStatus.state === "not_enabled" && (
                          <Badge variant="secondary" className="text-[10px] px-1.5 py-0 h-4">
                            Not enabled
                          </Badge>
                        )}
                        {pushStatus.state === "blocked" && (
                          <Badge variant="destructive" className="text-[10px] px-1.5 py-0 h-4">
                            {pushStatus.statusLabel}
                          </Badge>
                        )}
                        {(pushStatus.state === "ios_install_required" || pushStatus.state === "unsupported") && (
                          <Badge variant="outline" className="text-[10px] px-1.5 py-0 h-4">
                            {pushStatus.statusLabel}
                          </Badge>
                        )}
                      </div>
                      <p className="text-[11px] text-muted-foreground">
                        Receive background notifications on this device
                      </p>
                    </div>
                    {pushStatus.state === "enabled" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled
                        className="h-7 text-xs px-2.5 shrink-0 border-emerald-500/40 text-emerald-700 dark:text-emerald-300 opacity-100"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 mr-1 text-emerald-600 dark:text-emerald-400" />
                        Enabled
                      </Button>
                    ) : pushStatus.state === "not_enabled" ? (
                      <Button
                        type="button"
                        variant="outline"
                        size="sm"
                        disabled={requestingPush}
                        onClick={async () => {
                          setRequestingPush(true);
                          try {
                            const result = await requestPushNotificationAccess(() => {
                              savePreferences({ pushEnabled: true });
                            });
                            await refreshPushStatus();
                            if (result.granted) {
                              toast.success(result.message);
                            } else if (result.state === "blocked") {
                              toast.error(result.message);
                            } else if (result.message) {
                              toast.info(result.message);
                            }
                          } finally {
                            setRequestingPush(false);
                          }
                        }}
                        className="h-7 text-xs px-2.5 shrink-0"
                      >
                        {requestingPush ? "Requesting..." : "Request Access"}
                      </Button>
                    ) : null}
                  </div>
                  {pushStatus.helperMessage ? (
                    <p className="text-[11px] text-muted-foreground leading-relaxed bg-background/70 border rounded-md px-2.5 py-1.5">
                      {pushStatus.helperMessage}
                    </p>
                  ) : null}
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* New Reminder Dialog */}
      <NewReminderDialog
        open={isAddReminderOpen}
        onOpenChange={setIsAddReminderOpen}
        onSuccess={() => {
          setIsAddReminderOpen(false);
        }}
      />

      {/* Confirm Reminder Deletion */}
      <AlertDialog
        open={Boolean(reminderToDelete)}
        onOpenChange={(open) => {
          if (!open && !deleteReminder.isPending) setReminderToDelete(null);
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete reminder?</AlertDialogTitle>
            <AlertDialogDescription>
              {reminderToDelete?.title
                ? `Are you sure you want to delete "${reminderToDelete.title}"? This action cannot be undone.`
                : "Are you sure you want to delete this reminder? This action cannot be undone."}
            </AlertDialogDescription>
          </AlertDialogHeader>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={deleteReminder.isPending}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              disabled={deleteReminder.isPending}
              className="bg-destructive text-destructive-foreground hover:bg-destructive/90"
              onClick={async (e) => {
                e.preventDefault();
                if (!reminderToDelete) return;
                try {
                  if (reminderToDelete.sourceId) {
                    await deleteReminder.mutateAsync(reminderToDelete.sourceId);
                  }
                  dismissAlert(reminderToDelete.alertId);
                  setReminderToDelete(null);
                } catch {
                  // Error toast handled by useReminders
                }
              }}
            >
              {deleteReminder.isPending ? "Deleting..." : "Delete Reminder"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>
    </div>
  );
}
