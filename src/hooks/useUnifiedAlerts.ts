import { useMemo, useState, useEffect, useCallback } from "react";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import { useParties } from "@/hooks/useParties";
import { useAccounts } from "@/hooks/useUnifiedTransactions";
import { format, addDays } from "date-fns";
import { toast } from "sonner";
import { getInvoiceOverdueInfo } from "@/lib/overdueUtils";
import {
  getKarachiTodayNoon,
  getKarachiYmd,
  isInvoiceVoidedOrRefunded,
} from "@/lib/accountingEngine";
import { enrichInvoicesWithRefunds } from "@/lib/salesAccountingSelector";
import { getRefundVendorAmount, isVendorRefundPending } from "@/lib/refundUtils";
import {
  fetchAgencyBookingInvoices,
  fetchAgencyClients,
  fetchAgencyExpenses,
  fetchAgencyRefunds,
} from "@/lib/agencyQueries";
import {
  ALERT_PREFERENCES_STORAGE_KEY,
  LEGACY_ALERT_PREFERENCES_STORAGE_KEY,
  DEFAULT_PREFERENCES,
  clampDaysBeforeDeparture,
  clampDaysBeforeDueDate,
  normalizeAlertPreferences,
  migrateLegacyLocalPreferences,
  mergeReminderSettingsToPreferences,
  buildReminderSettingsUpsertPayload,
  type AlertPreferences,
  type ReminderSettingsPreferencesRow,
} from "@/lib/alertPreferences";

export { DEFAULT_PREFERENCES, type AlertPreferences };

export interface PortalAlertItem {
  id: string;
  agency_id?: string;
  title: string;
  description: string;
  type: "travel" | "accounts" | "reminders" | "system";
  priority: "overdue" | "due_today" | "upcoming" | "info";
  dueDate?: string;
  remindTime?: string;
  reminderNo?: string;
  sourceId?: string;
  sourceType?: "invoice" | "party" | "booking" | "query" | "quote" | "expense" | "refund" | "reminder";
  clientName?: string;
  vendorName?: string;
  invoiceNo?: string;
  pnr?: string;
  ticketNo?: string;
  passportNo?: string;
  amount?: number;
  isRead: boolean;
  isDone: boolean;
  snoozedUntil?: string | null;
  createdAt: string;
  mainAction: {
    label: string;
    url?: string;
    modalType?: "payment_voucher" | "booking_invoice" | "expense" | "refund" | "query" | "quotation";
    modalProps?: Record<string, any>;
  };
  secondaryAction?: {
    label: string;
    url?: string;
  };
}

const STORAGE_DONE_KEY = "tams_alert_done_ids";
const STORAGE_READ_KEY = "tams_alert_read_ids";
const STORAGE_SNOOZE_KEY = "tams_alert_snooze_map";

const scopedAlertKey = (base: string, agencyId?: string | null) =>
  agencyId ? `${base}_${agencyId}` : base;

export interface UseUnifiedAlertsOptions {
  enabled?: boolean;
  immediate?: boolean;
  delayMs?: number;
}

export function useUnifiedAlerts(options?: UseUnifiedAlertsOptions) {
  const queryClient = useQueryClient();
  const { data: agencyId } = useCurrentAgencyId();
  const [delayedReady, setDelayedReady] = useState<boolean>(() => Boolean(options?.immediate));

  useEffect(() => {
    if (!agencyId || options?.immediate) {
      if (options?.immediate) setDelayedReady(true);
      return;
    }
    setDelayedReady(false);
    const timer = setTimeout(() => {
      setDelayedReady(true);
    }, options?.delayMs ?? 1500);
    return () => clearTimeout(timer);
  }, [agencyId, options?.immediate, options?.delayMs]);

  const alertsEnabled =
    !!agencyId && (Boolean(options?.immediate) || options?.enabled === true || delayedReady);

  const { parties = [] } = useParties({ enabled: alertsEnabled });
  const { cashAccount } = useAccounts({ enabled: alertsEnabled });

  // 1. UI Preferences State (strictly scoped by agencyId, synced with Supabase reminder_settings)
  const [localPrefs, setLocalPrefs] = useState<Partial<AlertPreferences> | null>(null);
  const [doneIds, setDoneIds] = useState<Set<string>>(() => new Set());
  const [readIds, setReadIds] = useState<Set<string>>(() => new Set());
  const [snoozeMap, setSnoozeMap] = useState<Record<string, string>>(() => ({}));

  const { data: dbReminderSettings } = useQuery<ReminderSettingsPreferencesRow | null>({
    queryKey: ["reminder_settings", agencyId],
    queryFn: async () => {
      if (!agencyId) return null;
      const { data, error } = await supabase
        .from("reminder_settings" as any)
        .select("*")
        .eq("agency_id", agencyId)
        .maybeSingle();

      if (error) {
        console.warn("Could not fetch reminder_settings:", error);
        return null;
      }
      return (data as unknown as ReminderSettingsPreferencesRow | null) ?? null;
    },
    enabled: !!agencyId,
    staleTime: 60 * 1000,
  });

  useEffect(() => {
    if (!agencyId) {
      setLocalPrefs(null);
      setDoneIds(new Set());
      setReadIds(new Set());
      setSnoozeMap({});
      return;
    }
    try {
      const savedPrefs = localStorage.getItem(scopedAlertKey(ALERT_PREFERENCES_STORAGE_KEY, agencyId));
      if (savedPrefs) {
        setLocalPrefs(JSON.parse(savedPrefs));
      } else {
        const legacyPrefs = localStorage.getItem(scopedAlertKey(LEGACY_ALERT_PREFERENCES_STORAGE_KEY, agencyId));
        if (legacyPrefs) {
          const migrated = migrateLegacyLocalPreferences(JSON.parse(legacyPrefs));
          setLocalPrefs(migrated);
          if (migrated) {
            localStorage.setItem(
              scopedAlertKey(ALERT_PREFERENCES_STORAGE_KEY, agencyId),
              JSON.stringify(migrated)
            );
          }
        } else {
          setLocalPrefs(null);
        }
      }
    } catch {
      setLocalPrefs(null);
    }
    try {
      const savedDone = localStorage.getItem(scopedAlertKey(STORAGE_DONE_KEY, agencyId));
      setDoneIds(savedDone ? new Set(JSON.parse(savedDone)) : new Set());
    } catch {
      setDoneIds(new Set());
    }
    try {
      const savedRead = localStorage.getItem(scopedAlertKey(STORAGE_READ_KEY, agencyId));
      setReadIds(savedRead ? new Set(JSON.parse(savedRead)) : new Set());
    } catch {
      setReadIds(new Set());
    }
    try {
      const savedSnooze = localStorage.getItem(scopedAlertKey(STORAGE_SNOOZE_KEY, agencyId));
      setSnoozeMap(savedSnooze ? JSON.parse(savedSnooze) : {});
    } catch {
      setSnoozeMap({});
    }
  }, [agencyId]);

  const preferences = useMemo<AlertPreferences>(
    () => mergeReminderSettingsToPreferences(dbReminderSettings, localPrefs),
    [dbReminderSettings, localPrefs]
  );

  const savePreferences = useCallback(
    async (newPrefs: Partial<AlertPreferences>) => {
      const updated = normalizeAlertPreferences({ ...preferences, ...newPrefs });
      setLocalPrefs(updated);

      if (agencyId) {
        try {
          localStorage.setItem(
            scopedAlertKey(ALERT_PREFERENCES_STORAGE_KEY, agencyId),
            JSON.stringify(updated)
          );
        } catch (e) {
          console.warn("Could not save preferences to localStorage:", e);
        }

        const payload = buildReminderSettingsUpsertPayload(agencyId, updated);
        queryClient.setQueryData(["reminder_settings", agencyId], (prev: any) => ({
          ...(prev || {}),
          ...payload,
        }));

        const { error } = await supabase
          .from("reminder_settings" as any)
          .upsert(payload, { onConflict: "agency_id" });
        if (error) {
          console.warn("Could not save reminder_settings to Supabase:", error);
          toast.error("Failed to save preferences. Please try again.");
          return;
        }
      }
      toast.success("Preferences saved successfully");
    },
    [agencyId, preferences, queryClient]
  );

  // 3. Shared canonical queries (reuses cached data from Dashboard / SalesExpensesHub / ReportsHub)
  const { data: bookingInvoices = [] } = useQuery({
    queryKey: ["booking_invoices", agencyId],
    queryFn: () => fetchAgencyBookingInvoices(agencyId!),
    enabled: alertsEnabled,
  });

  const { data: clientsData = [] } = useQuery({
    queryKey: ["clients", agencyId],
    queryFn: () => fetchAgencyClients(agencyId!),
    enabled: alertsEnabled,
  });

  const { data: expenses = [] } = useQuery({
    queryKey: ["expenses", agencyId],
    queryFn: () => fetchAgencyExpenses(agencyId!),
    enabled: alertsEnabled,
  });

  const { data: refunds = [] } = useQuery({
    queryKey: ["refunds", agencyId],
    queryFn: () => fetchAgencyRefunds(agencyId!),
    enabled: alertsEnabled,
  });

  // 4. Independent alert-specific fetches executed in parallel via Promise.all
  const {
    data: alertRecords = { queries: [], quotations: [], reminders: [] },
    isError: remindersError,
    refetch: refetchReminders,
  } = useQuery({
    queryKey: ["alert_custom_reminders", agencyId],
    queryFn: async () => {
      if (!agencyId) return { queries: [], quotations: [], reminders: [] };
      const [queriesRes, quotationsRes, remindersRes] = await Promise.all([
        supabase
          .from("queries")
          .select("*")
          .eq("agency_id", agencyId)
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("quotations")
          .select("*")
          .eq("agency_id", agencyId)
          .order("created_at", { ascending: false })
          .limit(50),
        supabase
          .from("reminders" as any)
          .select("*")
          .eq("agency_id", agencyId)
          .eq("is_completed", false)
          .order("remind_date", { ascending: true }),
      ]);

      if (remindersRes.error) {
        console.error("Failed to fetch custom reminders:", remindersRes.error);
        throw remindersRes.error;
      }

      return {
        queries: queriesRes.data || [],
        quotations: quotationsRes.data || [],
        reminders: remindersRes.data || [],
      };
    },
    enabled: alertsEnabled,
  });

  const queries = alertRecords.queries;
  const quotations = alertRecords.quotations;
  const customReminders = alertRecords.reminders;

  // 5. GENERATE DYNAMIC ALERTS (100% aligned with Dashboard & Overdue Single Source of Truth)
  const generatedAlerts = useMemo<PortalAlertItem[]>(() => {
    const list: PortalAlertItem[] = [];
    const now = getKarachiTodayNoon();
    const todayStr = getKarachiYmd(now);
    const nowTimeStr = format(new Date(), "HH:mm");
    const departureWindowDate = format(
      addDays(now, clampDaysBeforeDeparture(preferences.daysBeforeDeparture)),
      "yyyy-MM-dd"
    );
    const dueWindowDate = format(
      addDays(now, clampDaysBeforeDueDate(preferences.daysBeforeDueDate)),
      "yyyy-MM-dd"
    );

    // A. CLIENT PAYMENT & OVERDUE INVOICES
    const processedInvoiceNos = new Set<string>();
    const enrichedBookingInvoices = enrichInvoicesWithRefunds(bookingInvoices, refunds);

    enrichedBookingInvoices.forEach((inv: any) => {
      if (inv.is_full_cancellation || isInvoiceVoidedOrRefunded(inv)) return;
      const remaining = Math.max(0, Number(inv.remaining_amount) || 0);
      if (remaining <= 0 || inv.payment_status === "paid") return;

      processedInvoiceNos.add(inv.invoice_no);

      const { isOverdue, dueDate } = getInvoiceOverdueInfo(inv, now);
      const isDueToday = dueDate === todayStr;
      const isDueSoon = dueDate > todayStr && dueDate <= dueWindowDate;

      const clientName = inv.party?.name || "Client";
      const id = `inv-${inv.id}`;

      if (isOverdue && preferences.invoiceOverdue) {
        list.push({
          id,
          title: `Overdue Invoice: ${inv.invoice_no} (${clientName})`,
          description: `Outstanding balance of PKR ${remaining.toLocaleString()} is overdue (Due: ${dueDate}).`,
          type: "accounts",
          priority: "overdue",
          dueDate,
          sourceId: inv.id,
          sourceType: "invoice",
          clientName,
          invoiceNo: inv.invoice_no,
          pnr: inv.pnr,
          ticketNo: inv.ticket_no,
          amount: remaining,
          isRead: readIds.has(id),
          isDone: doneIds.has(id),
          snoozedUntil: snoozeMap[id] || null,
          createdAt: inv.created_at || dueDate,
          mainAction: {
            label: "Receive Payment",
            modalType: "payment_voucher",
            modalProps: {
              partyId: inv.party_id,
              partyName: clientName,
              amount: remaining,
              invoiceNo: inv.invoice_no,
              direction: "in",
            },
          },
          secondaryAction: {
            label: "View Statement",
            url: inv.party_id
              ? `/app/clients-vendors?tab=parties&partyId=${inv.party_id}`
              : "/app/reports?tab=ledger&section=account-statement",
          },
        });
      } else if ((isDueToday || isDueSoon) && (preferences.paymentDueSoon || preferences.pendingClientPayment)) {
        list.push({
          id,
          title: `Payment ${isDueToday ? "Due Today" : "Due Soon"}: ${inv.invoice_no} (${clientName})`,
          description: `Pending balance of PKR ${remaining.toLocaleString()} due by ${dueDate}.`,
          type: "accounts",
          priority: isDueToday ? "due_today" : "upcoming",
          dueDate,
          sourceId: inv.id,
          sourceType: "invoice",
          clientName,
          invoiceNo: inv.invoice_no,
          pnr: inv.pnr,
          ticketNo: inv.ticket_no,
          amount: remaining,
          isRead: readIds.has(id),
          isDone: doneIds.has(id),
          snoozedUntil: snoozeMap[id] || null,
          createdAt: inv.created_at || dueDate,
          mainAction: {
            label: "Receive Payment",
            modalType: "payment_voucher",
            modalProps: {
              partyId: inv.party_id,
              partyName: clientName,
              amount: remaining,
              invoiceNo: inv.invoice_no,
              direction: "in",
            },
          },
          secondaryAction: {
            label: "View Statement",
            url: inv.party_id
              ? `/app/clients-vendors?tab=parties&partyId=${inv.party_id}`
              : "/app/reports?tab=ledger&section=account-statement",
          },
        });
      }
    });

    // Fallback: legacy clients table ONLY when booking_invoices has zero rows for this agency
    if (bookingInvoices.length === 0) {
      clientsData.forEach((c: any) => {
        if (isInvoiceVoidedOrRefunded(c)) return;
        const total = Number(c.selling_price) || 0;
        const paid = Number(c.amount_paid) || 0;
        const remaining = Math.max(0, total - paid);
        if (remaining <= 0 || c.payment_status?.toLowerCase() === "paid") return;

        const { isOverdue, dueDate } = getInvoiceOverdueInfo(c, now);
        const id = `client-due-${c.id}`;

        if (isOverdue && preferences.invoiceOverdue) {
          list.push({
            id,
            title: `Overdue Balance: ${c.name}`,
            description: `Outstanding balance of PKR ${remaining.toLocaleString()} is overdue (Due: ${dueDate}).`,
            type: "accounts",
            priority: "overdue",
            dueDate,
            sourceId: c.id,
            sourceType: "invoice",
            clientName: c.name,
            pnr: c.pnr,
            ticketNo: c.passport_number,
            amount: remaining,
            isRead: readIds.has(id),
            isDone: doneIds.has(id),
            snoozedUntil: snoozeMap[id] || null,
            createdAt: c.created_at || dueDate,
            mainAction: {
              label: "Receive Payment",
              modalType: "payment_voucher",
              modalProps: {
                partyName: c.name,
                amount: remaining,
                direction: "in",
              },
            },
          });
        }
      });
    }

    // B. VENDOR PAYABLES DUE (only supplier/both parties with genuine payable balance < 0)
    if (preferences.vendorPayableDue) {
      parties
        .filter((p) => p.type !== "client" && p.current_balance < 0)
        .forEach((v) => {
          const payableAmt = Math.abs(v.current_balance);
          const id = `vendor-pay-${v.id}`;
          list.push({
            id,
            title: `Vendor Payable Due: ${v.name}`,
            description: `Outstanding payable of PKR ${payableAmt.toLocaleString()} due on supplier ledger.`,
            type: "accounts",
            priority: "due_today",
            sourceId: v.id,
            sourceType: "party",
            vendorName: v.name,
            amount: payableAmt,
            isRead: readIds.has(id),
            isDone: doneIds.has(id),
            snoozedUntil: snoozeMap[id] || null,
            createdAt: v.created_at || todayStr,
            mainAction: {
              label: "Pay Vendor",
              modalType: "payment_voucher",
              modalProps: {
                partyId: v.id,
                partyName: v.name,
                amount: payableAmt,
                direction: "out",
              },
            },
            secondaryAction: {
              label: "View Ledger",
              url: `/app/clients-vendors?tab=parties&partyId=${v.id}`,
            },
          });
        });
    }

    // C. UPCOMING FLIGHT & UMRAH DEPARTURES (within daysBeforeDeparture)
    if (preferences.upcomingDeparture) {
      enrichedBookingInvoices.forEach((inv: any) => {
        if (inv.is_full_cancellation || isInvoiceVoidedOrRefunded(inv)) return;
        const details = inv.more_details || {};
        const flightDate = details.flight_date || details.departure_date;
        if (!flightDate) return;

        const dateStr = flightDate.slice(0, 10);
        if (dateStr >= todayStr && dateStr <= departureWindowDate) {
          const isDepartingToday = dateStr === todayStr;
          const isUmrah = (inv.service || "").toLowerCase().includes("umrah");
          const clientName = inv.party?.name || "Passenger";
          const id = `depart-${inv.id}`;

          list.push({
            id,
            title: `${isUmrah ? "🕋 Umrah Departure" : "✈️ Flight Departure"} ${isDepartingToday ? "TODAY" : "Soon"}: ${clientName}`,
            description: `${inv.service} booking (${inv.invoice_no || inv.pnr || "Flight"}) departs on ${dateStr}.`,
            type: "travel",
            priority: isDepartingToday ? "due_today" : "upcoming",
            dueDate: dateStr,
            sourceId: inv.id,
            sourceType: "booking",
            clientName,
            invoiceNo: inv.invoice_no,
            pnr: inv.pnr,
            ticketNo: inv.ticket_no,
            isRead: readIds.has(id),
            isDone: doneIds.has(id),
            snoozedUntil: snoozeMap[id] || null,
            createdAt: inv.created_at || dateStr,
            mainAction: {
              label: "View Booking",
              url: `/app/sales-expenses?tab=booking-invoice&search=${encodeURIComponent(inv.invoice_no || inv.pnr || "")}`,
            },
          });
        }
      });

      clientsData.forEach((c: any) => {
        if (!c.flight_date) return;
        const dateStr = c.flight_date.slice(0, 10);
        if (dateStr >= todayStr && dateStr <= departureWindowDate) {
          const isDepartingToday = dateStr === todayStr;
          const isUmrah = (c.travel_type || "").toLowerCase().includes("umrah");
          const id = `client-depart-${c.id}`;

          if (!list.some((item) => item.id === id || (c.pnr && item.pnr === c.pnr))) {
            list.push({
              id,
              title: `${isUmrah ? "🕋 Umrah Departure" : "✈️ Flight Departure"} ${isDepartingToday ? "TODAY" : "Soon"}: ${c.name}`,
              description: `${c.travel_type || "Ticket"} to ${c.destination || "Destination"} departs on ${dateStr}.`,
              type: "travel",
              priority: isDepartingToday ? "due_today" : "upcoming",
              dueDate: dateStr,
              sourceId: c.id,
              sourceType: "booking",
              clientName: c.name,
              pnr: c.pnr,
              ticketNo: c.passport_number,
              isRead: readIds.has(id),
              isDone: doneIds.has(id),
              snoozedUntil: snoozeMap[id] || null,
              createdAt: c.created_at || dateStr,
              mainAction: {
                label: "View Booking",
                url: `/app/sales-expenses?tab=booking-invoice&search=${encodeURIComponent(c.pnr || c.name || "")}`,
              },
            });
          }
        }
      });
    }

    // D. RECURRING EXPENSES DUE
    if (preferences.recurringExpenseDue) {
      expenses
        .filter((e: any) => e.is_recurring)
        .slice(0, 50)
        .forEach((exp: any) => {
          const id = `rec-exp-${exp.id}`;
          list.push({
            id,
            title: `Recurring Expense Due: ${exp.expense_type}`,
            description: `Scheduled recurring expense of PKR ${Number(exp.amount || 0).toLocaleString()} (${exp.recurring_frequency || "monthly"}).`,
            type: "accounts",
            priority: "due_today",
            sourceId: exp.id,
            sourceType: "expense",
            amount: Number(exp.amount || 0),
            isRead: readIds.has(id),
            isDone: doneIds.has(id),
            snoozedUntil: snoozeMap[id] || null,
            createdAt: exp.created_at || todayStr,
            mainAction: {
              label: "Record Expense",
              modalType: "expense",
              modalProps: {
                category: exp.expense_type,
                amount: exp.amount,
                notes: exp.notes,
              },
            },
          });
        });
    }

    // E. PENDING REFUNDS FROM VENDOR
    if (preferences.pendingRefund) {
      refunds
        .filter((rf: any) => isVendorRefundPending(rf))
        .slice(0, 10)
        .forEach((rf: any) => {
          const vendorAmt = getRefundVendorAmount(rf);
          const id = `refund-${rf.id}`;
          list.push({
            id,
            title: `Pending Vendor Refund: ${rf.refund_no || "Refund Record"}`,
            description: `Pending supplier recovery of PKR ${vendorAmt.toLocaleString()} (${rf.reason || "Refund"}).`,
            type: "accounts",
            priority: "due_today",
            sourceId: rf.id,
            sourceType: "refund",
            amount: vendorAmt,
            isRead: readIds.has(id),
            isDone: doneIds.has(id),
            snoozedUntil: snoozeMap[id] || null,
            createdAt: rf.created_at || todayStr,
            mainAction: {
              label: "Receive Refund",
              url: `/app/sales-expenses?tab=refunds-voids&search=${encodeURIComponent(rf.refund_no || "")}`,
            },
          });
        });
    }

    // F. QUERY & QUOTE FOLLOW-UPS DUE
    if (preferences.queryQuoteFollowUp) {
      queries
        .filter((q: any) => q.status === "pending" || q.status === "in_progress")
        .slice(0, 5)
        .forEach((query: any) => {
          const isOverdue = query.due_date && query.due_date < todayStr;
          const isDueToday = query.due_date === todayStr;
          const id = `query-${query.id}`;

          list.push({
            id,
            title: `Follow-up Due: Inquiry for ${query.name || "Client"}`,
            description: `${query.travel_type || "Trip"}: ${query.notes || "Follow-up with client regarding requirements."}`,
            type: "reminders",
            priority: isOverdue ? "overdue" : isDueToday ? "due_today" : "upcoming",
            dueDate: query.due_date,
            sourceId: query.id,
            sourceType: "query",
            clientName: query.name,
            isRead: readIds.has(id),
            isDone: doneIds.has(id),
            snoozedUntil: snoozeMap[id] || null,
            createdAt: query.created_at || todayStr,
            mainAction: {
              label: "Open Query",
              url: `/app/leads-quotes?tab=queries`,
            },
          });
        });

      quotations
        .filter((q: any) => q.status === "sent" && q.valid_until)
        .forEach((qt: any) => {
          const isExpired = qt.valid_until < todayStr;
          const isExpiringSoon = qt.valid_until >= todayStr && qt.valid_until <= dueWindowDate;
          if (!isExpired && !isExpiringSoon) return;

          const id = `quote-${qt.id}`;
          list.push({
            id,
            title: `Quotation ${isExpired ? "Expired" : "Expiring Soon"}: ${qt.quotation_number}`,
            description: `Proposal for ${qt.client_name} (PKR ${Number(qt.total_amount || 0).toLocaleString()}) valid until ${qt.valid_until}.`,
            type: "reminders",
            priority: isExpired ? "overdue" : "due_today",
            dueDate: qt.valid_until,
            sourceId: qt.id,
            sourceType: "quote",
            clientName: qt.client_name,
            amount: Number(qt.total_amount || 0),
            isRead: readIds.has(id),
            isDone: doneIds.has(id),
            snoozedUntil: snoozeMap[id] || null,
            createdAt: qt.created_at || todayStr,
            mainAction: {
              label: "Open Quotation",
              url: `/app/leads-quotes?tab=quotations`,
            },
          });
        });
    }

    // G. END-OF-DAY CLOSING REMINDER
    if (preferences.endOfDayReminder) {
      const eodTime = preferences.endOfDayTime || "19:00";
      const isPastEod = nowTimeStr >= eodTime;
      const id = `eod-close-${todayStr}`;
      list.push({
        id,
        title: `End-of-Day Ledger Close & Expenses`,
        description: `Verify cash in hand, record daily operating expenses, and review today's vouchers.`,
        type: "accounts",
        priority: isPastEod ? "due_today" : "info",
        isRead: readIds.has(id),
        isDone: doneIds.has(id),
        snoozedUntil: snoozeMap[id] || null,
        createdAt: todayStr,
        mainAction: {
          label: "Record Daily Expenses",
          modalType: "expense",
        },
        secondaryAction: {
          label: "View Daily Report",
          url: `/app/reports?tab=ledger&section=daily-report`,
        },
      });
    }

    // H. LOW OR NEGATIVE CASH/BANK BALANCE
    if (preferences.lowBalanceAlert) {
      const cashBal = cashAccount?.current_balance || 0;
      if (cashBal < preferences.lowBalanceThreshold) {
        const id = `low-cash-${todayStr}`;
        list.push({
          id,
          title: `Low / Negative Cash Balance Alert`,
          description: `Current cash in hand is PKR ${cashBal.toLocaleString()}, which is below the threshold (PKR ${preferences.lowBalanceThreshold.toLocaleString()}).`,
          type: "accounts",
          priority: "overdue",
          isRead: readIds.has(id),
          isDone: doneIds.has(id),
          snoozedUntil: snoozeMap[id] || null,
          createdAt: todayStr,
          mainAction: {
            label: "View Cash Accounts",
            url: `/app/sales-expenses?tab=payment-vouchers`,
          },
        });
      }
    }

    // I. CUSTOM USER REMINDERS (from reminders table)
    customReminders.forEach((r: any) => {
      const isOverdue = r.remind_date < todayStr;
      const isDueToday = r.remind_date === todayStr;
      const id = `custom-rem-${r.id}`;

      list.push({
        id,
        title: r.title,
        description: r.notes || `Scheduled ${r.type || "task"} reminder at ${r.remind_time || "09:00"}.`,
        type: "reminders",
        priority: isOverdue ? "overdue" : isDueToday ? "due_today" : "upcoming",
        dueDate: r.remind_date,
        remindTime: r.remind_time ? String(r.remind_time).slice(0, 5) : undefined,
        reminderNo: r.reminder_no || undefined,
        sourceId: r.id,
        sourceType: "reminder",
        isRead: readIds.has(id),
        isDone: doneIds.has(id) || Boolean(r.is_completed),
        snoozedUntil: snoozeMap[id] || null,
        createdAt: r.created_at || r.remind_date,
        mainAction: {
          label: "View Reminder",
          url: `/app/notifications?tab=reminders`,
        },
      });
    });

    // Deduplicate items by ID
    const uniqueMap = new Map<string, PortalAlertItem>();
    list.forEach((item) => {
      if (!uniqueMap.has(item.id)) {
        uniqueMap.set(item.id, item);
      }
    });

    return Array.from(uniqueMap.values());
  }, [
    bookingInvoices,
    clientsData,
    parties,
    expenses,
    refunds,
    queries,
    quotations,
    customReminders,
    cashAccount,
    preferences,
    readIds,
    doneIds,
    snoozeMap,
  ]);

  // Filter out snoozed items that are still in snooze window
  const activeAlerts = useMemo(() => {
    const nowIso = new Date().toISOString();
    return generatedAlerts.filter((item) => {
      if (item.isDone) return false;
      if (item.snoozedUntil && item.snoozedUntil > nowIso) return false;
      return true;
    });
  }, [generatedAlerts]);

  // Counts by tab
  const counts = useMemo(() => {
    const all = activeAlerts.filter((a) => !a.isRead).length;
    const travel = activeAlerts.filter((a) => a.type === "travel" && !a.isRead).length;
    const accounts = activeAlerts.filter((a) => a.type === "accounts" && !a.isRead).length;
    const reminders = activeAlerts.filter((a) => a.type === "reminders" && !a.isRead).length;
    return { all, travel, accounts, reminders, total: activeAlerts.length };
  }, [activeAlerts]);

  // Actions: Mark Read, Mark Done, Snooze, Dismiss, Mark All Read
  const markAsRead = useCallback((id: string) => {
    setReadIds((prev) => {
      const next = new Set(prev);
      next.add(id);
      if (agencyId) {
        try {
          localStorage.setItem(scopedAlertKey(STORAGE_READ_KEY, agencyId), JSON.stringify(Array.from(next)));
        } catch (e) {
          console.warn("Could not save read alert ID:", e);
        }
      }
      return next;
    });
  }, [agencyId]);

  const markAllAsRead = useCallback(() => {
    const allIds = generatedAlerts.map((a) => a.id);
    setReadIds(new Set(allIds));
    if (agencyId) {
      try {
        localStorage.setItem(scopedAlertKey(STORAGE_READ_KEY, agencyId), JSON.stringify(allIds));
      } catch (e) {
        console.warn("Could not save all read alert IDs:", e);
      }
    }
    toast.success("All notifications marked as read");
  }, [generatedAlerts, agencyId]);

  const markAsDone = useCallback(
    async (id: string) => {
      if (id.startsWith("custom-rem-") && agencyId) {
        const reminderId = id.replace(/^custom-rem-/, "");
        const { error } = await supabase
          .from("reminders" as any)
          .update({ is_completed: true, updated_at: new Date().toISOString() })
          .eq("id", reminderId)
          .eq("agency_id", agencyId);
        if (error) {
          console.error("Failed to mark reminder as completed:", error);
          toast.error("Failed to mark reminder as done. Please try again.");
          return;
        }
        queryClient.invalidateQueries({ queryKey: ["reminders"] });
        queryClient.invalidateQueries({ queryKey: ["alert_custom_reminders"] });
      }

      setDoneIds((prev) => {
        const next = new Set(prev);
        next.add(id);
        if (agencyId) {
          try {
            localStorage.setItem(
              scopedAlertKey(STORAGE_DONE_KEY, agencyId),
              JSON.stringify(Array.from(next))
            );
          } catch (e) {
            console.warn("Could not save done alert ID:", e);
          }
        }
        return next;
      });
      markAsRead(id);
      toast.success(
        id.startsWith("custom-rem-") ? "Reminder marked as done" : "Alert marked as completed"
      );
    },
    [markAsRead, agencyId, queryClient]
  );

  const snoozeAlert = useCallback((id: string, duration: "1h" | "tonight" | "tomorrow" | "custom", customIso?: string) => {
    const now = new Date();
    let untilIso = "";

    if (duration === "1h") {
      untilIso = new Date(now.getTime() + 60 * 60 * 1000).toISOString();
    } else if (duration === "tonight") {
      const tonight = new Date();
      tonight.setHours(21, 0, 0, 0);
      untilIso = tonight.toISOString();
    } else if (duration === "tomorrow") {
      const tomorrow = new Date(now.getTime() + 24 * 60 * 60 * 1000);
      tomorrow.setHours(9, 0, 0, 0);
      untilIso = tomorrow.toISOString();
    } else if (duration === "custom" && customIso) {
      untilIso = customIso;
    } else {
      untilIso = new Date(now.getTime() + 24 * 60 * 60 * 1000).toISOString();
    }

    setSnoozeMap((prev) => {
      const next = { ...prev, [id]: untilIso };
      if (agencyId) {
        try {
          localStorage.setItem(scopedAlertKey(STORAGE_SNOOZE_KEY, agencyId), JSON.stringify(next));
        } catch (e) {
          console.warn("Could not save snooze map:", e);
        }
      }
      return next;
    });

    toast.info("Alert snoozed");
  }, [agencyId]);

  const dismissAlert = useCallback((id: string) => {
    markAsDone(id);
  }, [markAsDone]);

  return {
    allAlerts: generatedAlerts,
    activeAlerts,
    unreadCount: counts.all,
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
  };
}
