import React, { useState, useMemo, useEffect, useRef } from "react";
import { useFormKeyboardNav } from "@/hooks/useFormKeyboardNav";
import {
  Dialog,
  DialogContent,
  DialogHeader,
  DialogTitle,
  DialogFooter,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import { Input } from "@/components/ui/input";
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select";
import {
  FileText,
  Search,
  Check,
  CheckSquare,
  Square,
  Users,
  Loader2,
  AlertCircle,
  ExternalLink,
  Calendar,
  X,
} from "lucide-react";
import { toast } from "sonner";
import { handleSupabaseError } from "@/lib/supabaseErrorHandler";
import { useAgencyBranding } from "@/hooks/useAgencyBranding";
import { brandingToReportAgencyInfo } from "@/lib/pdf/agencyBranding";
import { openPdfInNewTab } from "@/lib/pdf/openPdfInNewTab";
import { ShareWhatsAppDialog } from "@/components/ShareWhatsAppDialog";
import { ShareWhatsAppButton } from "@/components/ShareWhatsAppButton";
import { useShareDocument } from "@/hooks/useShareDocument";
import { jsPdfDocToUint8Array } from "@/lib/pdfPasswordProtect";
import { buildCleanDocumentFilename } from "@/lib/whatsappDocumentShare";
import {
  format,
  parseISO,
} from "date-fns";
import {
  DateRangeFilter,
  type DateRangeFilterValue,
  type DateRangePreset,
} from "@/components/DateRangeFilter";
import {
  buildAccountStatementRows,
  filterAccountStatementRows,
  isPlainYmdInRange,
  resolveStatementDateRange,
  syncPartiesWithLedgerRows,
  toPlainYmd,
} from "@/lib/accountStatementUtils";
import {
  generateAccountStatementPdf,
  generateBookingReportPdf,
  generateDailyReportPdf,
  generateFinancialReportsPdf,
  sanitizeFilename,
  AgencyInfo,
  StatementRow,
  BookingRow,
  DailyReportRow,
  AccountSummaryRow,
  AssetDueRow,
  FinancialPnlData,
  MonthlyFigureRow,
} from "@/lib/reportPdfGenerator";

export type ReportTab = "daily-report" | "account-statement" | "booking-report" | "financial-reports";
export type DatePreset = "today" | "yesterday" | "this_month" | "last_month" | "this_year" | "all" | "custom";

export interface ReportExportDialogProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  reportTab: ReportTab;
  agency?: AgencyInfo;
  parties: any[];
  accounts: any[];
  // Raw Data passed from page to preserve single source of truth
  rawInvoices: any[];
  rawExpenses: any[];
  rawTransactions: any[];
  rawRefunds?: any[];
  rawStatementData: StatementRow[];
  financialSubReport?: "pnl" | "accounts_summary" | "assets_dues" | "monthly_income" | "monthly_expenses";
  // Initial page settings to mirror defaults
  initialDateRange?: string;
  initialStartDate?: string;
  initialEndDate?: string;
  initialPartyId?: string;
  initialDetailedView?: boolean;
  initialOnlyUnpaid?: boolean;
  initialOverdueBucket?: string;
  initialStatus?: string;
  initialSearchQuery?: string;
  quotationSummary?: {
    totalQuotes: number;
    acceptedQuotes: number;
    convertedQuotes: number;
    conversionRate: number;
  };
}

export const ReportExportDialog: React.FC<ReportExportDialogProps> = ({
  open,
  onOpenChange,
  reportTab,
  agency,
  parties = [],
  accounts = [],
  rawInvoices = [],
  rawExpenses = [],
  rawTransactions = [],
  rawRefunds = [],
  rawStatementData = [],
  financialSubReport = "pnl",
  initialDateRange = "this_month",
  initialStartDate = "",
  initialEndDate = "",
  initialPartyId = "all",
  initialDetailedView = false,
  initialOnlyUnpaid = false,
  initialOverdueBucket = "none",
  initialStatus = "all",
  initialSearchQuery = "",
  quotationSummary,
}) => {
  const { getBrandingAsync } = useAgencyBranding();
  const dialogContainerRef = useRef<HTMLDivElement>(null);
  // --------------------------------------------------------------------------
  // 1. DATE RANGE STATE (Synced to defaults on open)
  // --------------------------------------------------------------------------
  const initialResolvedRange = useMemo(
    () => resolveStatementDateRange(initialDateRange, initialStartDate, initialEndDate),
    [initialDateRange, initialStartDate, initialEndDate]
  );
  const [datePreset, setDatePreset] = useState<DateRangePreset>(
    (initialDateRange as DateRangePreset) || "this_month"
  );
  const [fromDate, setFromDate] = useState<string>(initialResolvedRange.fromDate);
  const [toDate, setToDate] = useState<string>(initialResolvedRange.toDate);
  const wasOpenRef = useRef(false);
  const lastReportTabRef = useRef<ReportTab | null>(null);

  useEffect(() => {
    if (!open) {
      wasOpenRef.current = false;
      lastReportTabRef.current = null;
      return;
    }
    if (!wasOpenRef.current || lastReportTabRef.current !== reportTab) {
      const validPresets: DateRangePreset[] = [
        "today",
        "this_month",
        "this_year",
        "all",
        "custom",
      ];
      const nextPreset: DateRangePreset = validPresets.includes(initialDateRange as DateRangePreset)
        ? (initialDateRange as DateRangePreset)
        : "this_month";
      const resolved = resolveStatementDateRange(nextPreset, initialStartDate, initialEndDate);
      setDatePreset(nextPreset);
      setFromDate(resolved.fromDate);
      setToDate(resolved.toDate);
    }
  }, [open, reportTab, initialDateRange, initialStartDate, initialEndDate]);

  const handleDateFilterChange = (next: DateRangeFilterValue) => {
    setDatePreset(next.preset);
    if (next.preset === "custom") {
      setFromDate(next.customFrom || "");
      setToDate(next.customTo || next.customFrom || "");
    } else {
      const resolved = resolveStatementDateRange(next.preset);
      setFromDate(resolved.fromDate);
      setToDate(resolved.toDate);
    }
  };

  const isDateInvalid = useMemo(() => {
    if (datePreset === "all") return false;
    const f = toPlainYmd(fromDate);
    const t = toPlainYmd(toDate);
    if (datePreset === "custom" && (!f || !t)) return true;
    if (f && t && f > t) return true;
    return false;
  }, [datePreset, fromDate, toDate]);

  // --------------------------------------------------------------------------
  // 2. REPORT FILTERS
  // --------------------------------------------------------------------------
  // Party Selector (Multi-select)
  const [selectedPartyIds, setSelectedPartyIds] = useState<string[]>([]);
  const [partySearchQuery, setPartySearchQuery] = useState("");
  const [partyDropdownOpen, setPartyDropdownOpen] = useState(false);

  // Account Statement options
  const [separateParties, setSeparateParties] = useState<boolean>(false);
  const [detailedView, setDetailedView] = useState<boolean>(initialDetailedView);
  const [onlyUnpaid, setOnlyUnpaid] = useState<boolean>(initialOnlyUnpaid);
  const [overdueBucket, setOverdueBucket] = useState<string>(initialOverdueBucket || "none");
  const [selectedServices, setSelectedServices] = useState<string[]>(["Ticket", "Umrah", "Visa", "Hotel", "Insurance", "Other"]);

  useEffect(() => {
    if (!open) return;
    if (!wasOpenRef.current || lastReportTabRef.current !== reportTab) {
      if (initialPartyId && initialPartyId !== "all") {
        setSelectedPartyIds([initialPartyId]);
      } else {
        setSelectedPartyIds([]); // empty means All Parties
      }
      setDetailedView(Boolean(initialDetailedView));
      setOnlyUnpaid(Boolean(initialOnlyUnpaid));
      setOverdueBucket(initialOverdueBucket || "none");
      if (financialSubReport) {
        setSelectedFinSubReport(financialSubReport);
      }
      wasOpenRef.current = true;
      lastReportTabRef.current = reportTab;
    }
  }, [
    open,
    reportTab,
    initialPartyId,
    initialDetailedView,
    initialOnlyUnpaid,
    initialOverdueBucket,
    financialSubReport,
  ]);

  // Booking Report options
  const [selectedStatuses, setSelectedStatuses] = useState<string[]>(["Paid", "Partial", "Pending"]);
  const [includeProfitColumns, setIncludeProfitColumns] = useState<boolean>(true);
  const [includeQuoteSummary, setIncludeQuoteSummary] = useState<boolean>(true);

  // Daily Report options
  const [dailyAccountFilter, setDailyAccountFilter] = useState<string>("all");
  const [dailyEntryType, setDailyEntryType] = useState<string>("all");

  // Financial Reports options
  const [selectedFinSubReport, setSelectedFinSubReport] = useState<string>(financialSubReport);
  const { whatsappPayload, openWhatsAppShare, closeWhatsAppShare } = useShareDocument();

  // UI state
  const [isExporting, setIsExporting] = useState<boolean>(false);
  const [lastExportedParty, setLastExportedParty] = useState<{ name: string; phone?: string } | null>(null);

  // Helper date checker (plain YYYY-MM-DD comparison, no timezone conversion)
  const isDateInRange = (dateStr?: string) =>
    isPlainYmdInRange(dateStr, fromDate, toDate, datePreset);

  // Shared Account Statement data source & filter function (identical to Account Statement table)
  const statementSourceRows = useMemo(() => {
    if (detailedView === initialDetailedView && rawStatementData.length > 0) {
      return rawStatementData;
    }
    if (
      rawInvoices.length > 0 ||
      rawTransactions.length > 0 ||
      rawExpenses.length > 0 ||
      rawRefunds.length > 0
    ) {
      return buildAccountStatementRows({
        rawInvoices,
        rawTransactions,
        rawExpenses,
        rawRefunds,
        parties,
        detailedView,
      });
    }
    return rawStatementData;
  }, [
    detailedView,
    initialDetailedView,
    rawStatementData,
    rawInvoices,
    rawTransactions,
    rawExpenses,
    rawRefunds,
    parties,
  ]);

  const dialogParties = useMemo(
    () => syncPartiesWithLedgerRows(parties, statementSourceRows as any),
    [parties, statementSourceRows]
  );

  // Categorized Parties
  const clientParties = useMemo(
    () =>
      dialogParties.filter((p) => {
        const t = String(p?.type || "client").trim().toLowerCase();
        return t === "client" || t === "both" || t !== "vendor";
      }),
    [dialogParties]
  );
  const vendorParties = useMemo(
    () =>
      dialogParties.filter((p) => {
        const t = String(p?.type || "").trim().toLowerCase();
        return t === "vendor" || t === "both";
      }),
    [dialogParties]
  );

  const filteredClientParties = useMemo(() => {
    if (!partySearchQuery.trim()) return clientParties;
    const q = partySearchQuery.toLowerCase();
    return clientParties.filter((p) => p.name?.toLowerCase().includes(q) || p.phone?.includes(q));
  }, [clientParties, partySearchQuery]);

  const filteredVendorParties = useMemo(() => {
    if (!partySearchQuery.trim()) return vendorParties;
    const q = partySearchQuery.toLowerCase();
    return vendorParties.filter((p) => p.name?.toLowerCase().includes(q) || p.phone?.includes(q));
  }, [vendorParties, partySearchQuery]);

  const togglePartyId = (id: string) => {
    setSelectedPartyIds((prev) =>
      prev.includes(id) ? prev.filter((x) => x !== id) : [...prev, id]
    );
  };

  const selectAllParties = () => {
    setSelectedPartyIds(dialogParties.map((p) => p.id));
  };

  const clearParties = () => {
    setSelectedPartyIds([]);
  };

  const filteredAccountStatementRows = useMemo(() => {
    if (reportTab !== "account-statement" || isDateInvalid) return [];
    return filterAccountStatementRows(
      statementSourceRows,
      {
        datePreset,
        fromDate,
        toDate,
        selectedPartyIds,
        onlyUnpaid,
        overdueBucket,
        detailedView,
        status: initialStatus,
        searchQuery: initialSearchQuery,
      },
      dialogParties
    );
  }, [
    reportTab,
    isDateInvalid,
    statementSourceRows,
    datePreset,
    fromDate,
    toDate,
    selectedPartyIds,
    onlyUnpaid,
    overdueBucket,
    detailedView,
    initialStatus,
    initialSearchQuery,
    dialogParties,
  ]);

  // --------------------------------------------------------------------------
  // 3. LIVE RECORD COUNT COMPUTATION & PREVIEWS
  // --------------------------------------------------------------------------
  const preview = useMemo(() => {
    if (isDateInvalid) {
      return { count: 0, text: "Invalid date range (From date must not be after To date)", isValid: false };
    }

    const periodStr =
      datePreset === "all"
        ? "All Time"
        : fromDate && toDate
        ? `${format(parseISO(fromDate), "dd MMM yyyy")} to ${format(parseISO(toDate), "dd MMM yyyy")}`
        : "Selected Period";

    if (reportTab === "account-statement") {
      if (filteredAccountStatementRows.length === 0) {
        return { count: 0, text: "No records for this selection", isValid: false };
      }
      const totalDebit = filteredAccountStatementRows.reduce(
        (sum, r) => sum + (Number(r.debit) || 0),
        0
      );
      const totalCredit = filteredAccountStatementRows.reduce(
        (sum, r) => sum + (Number(r.credit) || 0),
        0
      );
      return {
        count: filteredAccountStatementRows.length,
        text: `${filteredAccountStatementRows.length} records, Debit ${totalDebit.toLocaleString()}, Credit ${totalCredit.toLocaleString()}`,
        isValid: true,
      };
    }

    if (reportTab === "booking-report") {
      let filtered = rawInvoices.filter((inv) => isDateInRange(inv.invoice_date || inv.created_at));
      if (selectedPartyIds.length > 0) {
        filtered = filtered.filter((inv) => inv.party_id && selectedPartyIds.includes(inv.party_id));
      }
      if (selectedServices.length > 0) {
        filtered = filtered.filter((inv) => selectedServices.includes(inv.service || "Ticket"));
      }
      if (selectedStatuses.length > 0) {
        filtered = filtered.filter((inv) => selectedStatuses.includes(inv.payment_status || "Pending"));
      }
      if (filtered.length === 0) {
        return { count: 0, text: "No records for this selection", isValid: false };
      }
      return {
        count: filtered.length,
        text: `${filtered.length} bookings, ${periodStr}`,
        isValid: true,
      };
    }

    if (reportTab === "daily-report") {
      const recs = rawTransactions.filter(
        (t) => (t.type === "payment_in" || t.direction === "received") && isDateInRange(t.date)
      );
      const pmts = rawTransactions.filter(
        (t) => (t.type === "payment_out" || t.direction === "paid") && isDateInRange(t.date)
      );
      const total = recs.length + pmts.length;
      if (total === 0) {
        return { count: 0, text: "No records for this selection", isValid: false };
      }
      return {
        count: total,
        text: `${total} daily transactions (${recs.length} in, ${pmts.length} out), ${periodStr}`,
        isValid: true,
      };
    }

    if (reportTab === "financial-reports") {
      const invCount = rawInvoices.filter((i) => isDateInRange(i.invoice_date)).length;
      const expCount = rawExpenses.filter((e) => isDateInRange(e.expense_date)).length;
      const count = invCount + expCount;
      return {
        count,
        text: `${invCount} sales invoices, ${expCount} expense records, ${periodStr}`,
        isValid: true,
      };
    }

    return { count: 1, text: periodStr, isValid: true };
  }, [
    reportTab,
    isDateInvalid,
    datePreset,
    fromDate,
    toDate,
    filteredAccountStatementRows,
    rawInvoices,
    rawExpenses,
    rawTransactions,
    selectedPartyIds,
    selectedServices,
    selectedStatuses,
  ]);

  // Report Title string
  const reportTitleName = useMemo(() => {
    if (reportTab === "daily-report") return "Daily Report (Day Book)";
    if (reportTab === "account-statement") return "Account Statement";
    if (reportTab === "booking-report") return "Booking Report (Profit)";
    if (reportTab === "financial-reports") {
      if (selectedFinSubReport === "pnl") return "Financial Reports - Profit & Loss";
      if (selectedFinSubReport === "accounts_summary") return "Financial Reports - Accounts Summary";
      if (selectedFinSubReport === "assets_dues") return "Financial Reports - Assets & Dues";
      if (selectedFinSubReport === "monthly_income") return "Financial Reports - Monthly Income";
      if (selectedFinSubReport === "monthly_expenses") return "Financial Reports - Monthly Expenses";
      return "Financial Reports";
    }
    return "Report";
  }, [reportTab, selectedFinSubReport]);

  // ----------------------------------------------------------------------
  // 4. SHARED REPORT PDF BUILDER + EXPORT & WHATSAPP HANDLERS
  // ----------------------------------------------------------------------
  const buildSelectedReportPdf = async () => {
    const resolvedBranding = await getBrandingAsync();
    const reportAgency: AgencyInfo = brandingToReportAgencyInfo(resolvedBranding);
    const agencyName = resolvedBranding.agencyName || "Agency";
    const periodText =
      datePreset === "all"
        ? "All Time"
        : fromDate && toDate
        ? `${format(parseISO(fromDate), "dd MMM yyyy")} to ${format(parseISO(toDate), "dd MMM yyyy")}`
        : "Period";

    const fromSlug = datePreset === "all" ? "All" : fromDate || "All";
    const toSlug = datePreset === "all" ? "Time" : toDate || "Time";

    if (reportTab === "account-statement") {
      const filtered = filteredAccountStatementRows;

      const selectedPartyObjs =
        selectedPartyIds.length > 0
          ? dialogParties
              .filter((p) => selectedPartyIds.includes(p.id))
              .map((p) => ({
                id: p.id,
                name: p.name,
                phone: p.phone,
                type: p.type,
                opening_balance: Number(p.opening_balance) || 0,
              }))
          : [{ id: "all", name: "All Parties", phone: undefined, type: undefined, opening_balance: 0 }];

      const partySlug =
        selectedPartyObjs.length === 1 ? sanitizeFilename(selectedPartyObjs[0].name) : "All_Parties";

      const doc = generateAccountStatementPdf({
        agency: reportAgency,
        periodText,
        fromIso: fromDate,
        toIso: toDate,
        rows: filtered,
        selectedParties: selectedPartyObjs,
        separateParties: separateParties && selectedPartyObjs.length > 1,
        detailedJournalLines: detailedView,
        onlyUnpaid,
      });

      const filename = `${sanitizeFilename(agencyName)}_AccountStatement_${partySlug}_${fromSlug}_to_${toSlug}.pdf`;
      const singleParty =
        selectedPartyObjs.length === 1 && selectedPartyObjs[0].id !== "all"
          ? { name: selectedPartyObjs[0].name, phone: selectedPartyObjs[0].phone }
          : null;

      return {
        doc,
        filename,
        cleanFileName: buildCleanDocumentFilename("Statement", `${partySlug}-${fromSlug}-${toSlug}`),
        successToast: "Account statement exported successfully",
        singleParty,
        periodText,
      };
    }

    if (reportTab === "booking-report") {
      let filtered = rawInvoices.filter((inv) => isDateInRange(inv.invoice_date || inv.created_at));
      if (selectedPartyIds.length > 0) {
        filtered = filtered.filter((inv) => inv.party_id && selectedPartyIds.includes(inv.party_id));
      }
      if (selectedServices.length > 0) {
        filtered = filtered.filter((inv) => selectedServices.includes(inv.service || "Ticket"));
      }
      if (selectedStatuses.length > 0) {
        filtered = filtered.filter((inv) => selectedStatuses.includes(inv.payment_status || "Pending"));
      }

      const bookingRows: BookingRow[] = filtered.map((inv) => {
        const selling = Number(inv.client_amount) || Number(inv.amount) || 0;
        const cost = Number(inv.vendor_payable) || Number(inv.purchasing_price) || 0;
        return {
          invoice_no: inv.invoice_no || inv.invoice_number || "INV",
          invoice_date: inv.invoice_date || inv.created_at?.slice(0, 10) || "—",
          client_name: inv.party?.name || inv.client_name || inv.client?.name || "Client",
          vendor_name: inv.vendor?.name,
          service: inv.service || inv.travel_type || "Booking",
          sector_or_pnr: inv.pnr || inv.sector || inv.item_description || "—",
          client_amount: selling,
          vendor_payable: cost,
          profit: selling - cost,
          status: inv.payment_status || "Active",
        };
      });

      const singlePartyObj =
        selectedPartyIds.length === 1
          ? parties.find((p) => p.id === selectedPartyIds[0]) || null
          : null;
      const partySlug = singlePartyObj ? sanitizeFilename(singlePartyObj.name || "Party") : "All";

      const doc = generateBookingReportPdf({
        agency: reportAgency,
        periodText,
        rows: bookingRows,
        includeProfit: includeProfitColumns,
        includeQuotationConversion: includeQuoteSummary,
        quotationSummary,
      });

      const filename = `${sanitizeFilename(agencyName)}_BookingReport_${partySlug}_${fromSlug}_to_${toSlug}.pdf`;
      return {
        doc,
        filename,
        cleanFileName: buildCleanDocumentFilename("Booking-Report", `${partySlug}-${fromSlug}-${toSlug}`),
        successToast: "Booking report exported successfully",
        singleParty: singlePartyObj
          ? { name: singlePartyObj.name, phone: singlePartyObj.whatsapp || singlePartyObj.phone }
          : null,
        periodText,
      };
    }

    if (reportTab === "daily-report") {
      let receipts: DailyReportRow[] = rawTransactions
        .filter((t) => (t.type === "payment_in" || t.direction === "received") && isDateInRange(t.date))
        .map((t) => ({
          id: t.id,
          date: t.date || "—",
          reference_no: t.reference_no || "REC",
          type: "inflow",
          party_name: t.party_name || t.notes || "Receipt",
          method: t.method || "Cash",
          amount: Number(t.debit || t.amount || 0),
        }));

      let payments: DailyReportRow[] = rawTransactions
        .filter((t) => (t.type === "payment_out" || t.direction === "paid") && isDateInRange(t.date))
        .map((t) => ({
          id: t.id,
          date: t.date || "—",
          reference_no: t.reference_no || "PMT",
          type: "outflow",
          party_name: t.party_name || t.category || t.notes || "Disbursement",
          method: t.method || "Cash",
          amount: Number(t.credit || t.amount || 0),
        }));

      if (dailyAccountFilter === "cash") {
        receipts = receipts.filter((r) => r.method?.toLowerCase() === "cash");
        payments = payments.filter((p) => p.method?.toLowerCase() === "cash");
      } else if (dailyAccountFilter === "bank") {
        receipts = receipts.filter((r) => r.method?.toLowerCase() !== "cash");
        payments = payments.filter((p) => p.method?.toLowerCase() !== "cash");
      }

      if (dailyEntryType === "receipts") payments = [];
      if (dailyEntryType === "payments") receipts = [];

      const doc = generateDailyReportPdf({
        agency: reportAgency,
        periodText,
        receipts,
        payments,
        openingBalance: 0,
        accountType: dailyAccountFilter === "all" ? "Cash & Bank" : dailyAccountFilter.toUpperCase(),
      });

      const filename = `${sanitizeFilename(agencyName)}_DailyReport_${fromSlug}_to_${toSlug}.pdf`;
      return {
        doc,
        filename,
        cleanFileName: buildCleanDocumentFilename("Daily-Report", `${fromSlug}-${toSlug}`),
        successToast: "Daily report exported successfully",
        singleParty: null,
        periodText,
      };
    }

    // EXPORT 4: FINANCIAL REPORTS
    const isActiveInvoice = (i: any) =>
      !i.is_void &&
      !["void", "refunded", "cancelled"].includes(String(i.payment_status || "").toLowerCase());
    const voidedInvoiceIds = new Set(
      rawInvoices.filter((i) => !isActiveInvoice(i)).map((i) => i.id)
    );
    const filteredInvoices = rawInvoices.filter(
      (i) => isDateInRange(i.invoice_date || i.created_at) && isActiveInvoice(i)
    );
    const filteredExpenses = rawExpenses.filter((e) => isDateInRange(e.expense_date || e.created_at));

    const rev = filteredInvoices.reduce((s, i) => s + (Number(i.client_amount) || Number(i.amount) || 0), 0);
    const cost = filteredInvoices.reduce((s, i) => s + (Number(i.vendor_payable) || Number(i.purchasing_price) || 0), 0);
    const gp = rev - cost;
    const exp = filteredExpenses.reduce((s, e) => s + (Number(e.amount) || 0), 0);
    const ref = rawRefunds
      .filter(
        (r) =>
          isDateInRange(r.refund_date || r.created_at) &&
          (!r.invoice_id || !voidedInvoiceIds.has(r.invoice_id))
      )
      .reduce(
        (s, r) => s + (Number(r.client_refund_amount ?? r.refund_amount ?? r.amount) || 0),
        0
      );
    const net = gp - exp - ref;

    const expMap: Record<string, number> = {};
    filteredExpenses.forEach((e) => {
      const cat = e.expense_type || "General";
      expMap[cat] = (expMap[cat] || 0) + (Number(e.amount) || 0);
    });
    const expenseBreakdown = Object.entries(expMap).map(([category, amount]) => ({ category, amount }));

    const pnlData: FinancialPnlData = {
      grossRevenue: rev,
      costOfSales: cost,
      grossProfit: gp,
      operatingExpenses: exp,
      refunds: ref,
      netCleanProfit: net,
      expenseBreakdown,
    };

    const accountsData: AccountSummaryRow[] = accounts.map((acc) => {
      const accTx = rawTransactions.filter(
        (t: any) =>
          t.account_id === acc.id &&
          !t.is_void &&
          !t.is_reversed &&
          !t.reversed_of &&
          isDateInRange(t.date || t.created_at)
      );
      const debitIn = accTx.reduce(
        (s: number, t: any) =>
          s + (Number(t.debit) || (t.type === "payment_in" ? Number(t.amount) : 0)),
        0
      );
      const creditOut = accTx.reduce(
        (s: number, t: any) =>
          s +
          (Number(t.credit) ||
            (t.type === "payment_out" || t.type === "expense" ? Number(t.amount) : 0)),
        0
      );
      return {
        account_name: acc.account_name || acc.name,
        account_type: acc.account_type || acc.type || "Bank",
        opening_balance: Number(acc.opening_balance) || 0,
        total_debit: debitIn,
        total_credit: creditOut,
        closing_balance: Number(acc.current_balance) || 0,
      };
    });

    const incomeMonthMap = new Map<
      string,
      { monthKey: string; month: string; revenue: number; cost: number; profit: number; count: number }
    >();
    filteredInvoices.forEach((inv: any) => {
      const d = inv.invoice_date || inv.created_at || "";
      if (!d) return;
      const mKey = String(d).slice(0, 7);
      let label = mKey;
      if (/^\d{4}-\d{2}$/.test(mKey)) {
        const [y, m] = mKey.split("-").map(Number);
        const dt = new Date(y, m - 1, 1);
        if (!Number.isNaN(dt.getTime())) {
          label = format(dt, "MMM yyyy");
        }
      }
      const curr = incomeMonthMap.get(mKey) || {
        monthKey: mKey,
        month: label,
        revenue: 0,
        cost: 0,
        profit: 0,
        count: 0,
      };
      const invRev = Number(inv.client_amount) || Number(inv.amount) || 0;
      const invCost = Number(inv.vendor_payable) || Number(inv.purchasing_price) || 0;
      curr.count += 1;
      curr.revenue += invRev;
      curr.cost += invCost;
      curr.profit += Number(inv.profit) || invRev - invCost;
      incomeMonthMap.set(mKey, curr);
    });
    const monthlyIncomeData: MonthlyFigureRow[] = Array.from(incomeMonthMap.values())
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .map((m) => ({
        month: m.month,
        amount: m.revenue,
        details: `${m.count} bookings | Cost: PKR ${m.cost.toLocaleString()} | Profit: PKR ${m.profit.toLocaleString()}`,
      }));

    const expenseMonthMap = new Map<
      string,
      { monthKey: string; month: string; amount: number; count: number }
    >();
    filteredExpenses.forEach((e: any) => {
      const d = e.expense_date || e.created_at || "";
      if (!d) return;
      const mKey = String(d).slice(0, 7);
      let label = mKey;
      if (/^\d{4}-\d{2}$/.test(mKey)) {
        const [y, m] = mKey.split("-").map(Number);
        const dt = new Date(y, m - 1, 1);
        if (!Number.isNaN(dt.getTime())) {
          label = format(dt, "MMM yyyy");
        }
      }
      const curr = expenseMonthMap.get(mKey) || {
        monthKey: mKey,
        month: label,
        amount: 0,
        count: 0,
      };
      curr.count += 1;
      curr.amount += Number(e.amount) || 0;
      expenseMonthMap.set(mKey, curr);
    });
    const monthlyExpensesData: MonthlyFigureRow[] = Array.from(expenseMonthMap.values())
      .sort((a, b) => a.monthKey.localeCompare(b.monthKey))
      .map((m) => ({
        month: m.month,
        amount: m.amount,
        details: `${m.count} expense voucher${m.count === 1 ? "" : "s"}`,
      }));

    const assetsDuesData: AssetDueRow[] = [
      ...accounts.map((acc) => ({
        category: "Cash & Bank" as const,
        name: acc.account_name || acc.name,
        amount: Number(acc.current_balance) || 0,
      })),
      ...parties
        .filter((p) => (Number(p.current_balance) || 0) > 0)
        .map((p) => ({
          category: "Client Receivable" as const,
          name: p.name,
          amount: Number(p.current_balance) || 0,
        })),
      ...parties
        .filter((p) => (Number(p.current_balance) || 0) < 0)
        .map((p) => ({
          category: "Vendor Payable" as const,
          name: p.name,
          amount: Math.abs(Number(p.current_balance) || 0),
        })),
    ];

    const doc = generateFinancialReportsPdf({
      agency: reportAgency,
      periodText,
      subReport: selectedFinSubReport as any,
      asOfDateText: toDate ? `As of ${format(parseISO(toDate), "dd MMM yyyy")}` : "As of Today",
      pnlData,
      accountsData,
      assetsDuesData,
      monthlyIncomeData,
      monthlyExpensesData,
    });

    const filename = `${sanitizeFilename(agencyName)}_Financial_${selectedFinSubReport}_${fromSlug}_to_${toSlug}.pdf`;
    return {
      doc,
      filename,
      cleanFileName: buildCleanDocumentFilename(`Financial-${selectedFinSubReport}`, `${fromSlug}-${toSlug}`),
      successToast: "Financial report exported successfully",
      singleParty: null,
      periodText,
    };
  };

  const handleExport = async () => {
    if (!preview.isValid || preview.count === 0) {
      toast.error("No records found for the selected filters");
      return;
    }

    setIsExporting(true);
    setLastExportedParty(null);

    try {
      const built = await buildSelectedReportPdf();
      openPdfInNewTab(built.doc, built.filename);
      if (built.singleParty) {
        setLastExportedParty(built.singleParty);
      }
      toast.success(built.successToast);
    } catch (err: unknown) {
      handleSupabaseError(err, "Could not export PDF. Please try again.", "ReportExportDialog.handleExportPDF");
    } finally {
      setIsExporting(false);
    }
  };

  const handleOpenWhatsAppShare = () => {
    if (!preview.isValid || preview.count === 0) {
      toast.error("No records found for the selected filters");
      return;
    }
    const singlePartyObj =
      (reportTab === "account-statement" || reportTab === "booking-report") &&
      selectedPartyIds.length === 1
        ? (reportTab === "account-statement" ? dialogParties : parties).find(
            (p) => p.id === selectedPartyIds[0]
          ) || null
        : null;
    const fromSlug = datePreset === "all" ? "All" : fromDate || "All";
    const toSlug = datePreset === "all" ? "Time" : toDate || "Time";
    const periodText =
      datePreset === "all"
        ? "All Time"
        : fromDate && toDate
        ? `${fromDate} to ${toDate}`
        : "Selected Period";

    const cleanFileName =
      reportTab === "account-statement"
        ? buildCleanDocumentFilename(
            "Statement",
            `${singlePartyObj?.name || "All-Parties"}-${fromSlug}-${toSlug}`
          )
        : reportTab === "booking-report"
          ? buildCleanDocumentFilename(
              "Booking-Report",
              `${singlePartyObj?.name || "All"}-${fromSlug}-${toSlug}`
            )
          : reportTab === "daily-report"
            ? buildCleanDocumentFilename("Daily-Report", `${fromSlug}-${toSlug}`)
            : buildCleanDocumentFilename(
                `Financial-${selectedFinSubReport}`,
                `${fromSlug}-${toSlug}`
              );

    openWhatsAppShare({
      documentLabel: reportTitleName,
      documentType: reportTab === "account-statement" ? "statement" : "report",
      documentNumber: `${reportTitleName} (${periodText})`,
      defaultPhone: singlePartyObj?.whatsapp || singlePartyObj?.phone || "",
      recipientName: singlePartyObj?.name || undefined,
      extraMessageLine: `Period: ${periodText}`,
      attachments: [
        {
          key: "report_pdf",
          label: `${reportTitleName} PDF`,
          fileName: cleanFileName,
          defaultChecked: true,
          buildPdfBytes: async () => {
            const built = await buildSelectedReportPdf();
            return jsPdfDocToUint8Array(built.doc);
          },
        },
      ],
    });
  };

  // WhatsApp share link
  const whatsappUrl = useMemo(() => {
    if (!lastExportedParty || !lastExportedParty.phone) return null;
    const cleanPhone = lastExportedParty.phone.replace(/[^0-9]/g, "");
    if (!cleanPhone) return null;

    const periodStr =
      datePreset === "all"
        ? "All Time"
        : fromDate && toDate
        ? `${format(parseISO(fromDate), "dd MMM yyyy")} to ${format(parseISO(toDate), "dd MMM yyyy")}`
        : "the requested period";

    const msg = `Dear ${lastExportedParty.name}, please find your account statement from ${agency?.name || "our agency"} for ${periodStr}. Thank you!`;
    return `https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`;
  }, [lastExportedParty, agency, datePreset, fromDate, toDate]);

  useFormKeyboardNav({
    containerRef: dialogContainerRef,
    enabled: open,
    autoFocusFirst: true,
    onCancel: () => onOpenChange(false),
    onSave: () => {
      if (preview.isValid && preview.count > 0 && !isExporting) {
        handleExport();
      }
    },
  });

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent
        ref={dialogContainerRef}
        className="w-[96vw] max-w-xl max-h-[92vh] flex flex-col p-0 gap-0 overflow-hidden bg-background border border-border shadow-2xl rounded-xl"
      >
        {/* HEADER: Title & Close */}
        <DialogHeader className="px-5 py-3 border-b shrink-0 bg-muted/30">
          <div className="flex items-center justify-between">
            <DialogTitle className="text-sm sm:text-base font-bold flex items-center gap-2 text-foreground">
              <FileText className="w-4 h-4 text-rose-600" />
              <span>Export PDF — {reportTitleName}</span>
            </DialogTitle>
          </div>
        </DialogHeader>

        {/* BODY: Compact controls without redundant section headings */}
        <div className="p-4 sm:p-5 space-y-4 overflow-y-auto flex-1 text-xs">
          {/* 1. Date Range Row */}
          <div className="space-y-1.5">
            <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300">
              Date Range
            </Label>
            <div className="flex flex-col sm:flex-row sm:items-center gap-2">
              <DateRangeFilter
                value={{
                  preset: datePreset,
                  customFrom: fromDate,
                  customTo: toDate,
                }}
                defaultValue={{ preset: "this_month" }}
                onChange={handleDateFilterChange}
                triggerClassName="h-8 w-full sm:w-[165px]"
                withinDialog
              />
              <div className="flex-1 flex items-center px-3 py-1.5 bg-muted/40 rounded border text-muted-foreground text-[11px] font-mono truncate">
                <Calendar className="w-3.5 h-3.5 mr-1.5 shrink-0 text-slate-400" />
                {datePreset === "all" ? "All Time" : `${fromDate || "—"} to ${toDate || "—"}`}
              </div>
            </div>
            {isDateInvalid && (
              <p className="text-[11px] text-rose-600 font-medium flex items-center gap-1">
                <AlertCircle className="w-3.5 h-3.5" />
                From date must not be after To date.
              </p>
            )}
          </div>

          {/* 2. TAB-SPECIFIC FILTERS */}

          {/* ----------------- ACCOUNT STATEMENT FILTERS ----------------- */}
          {reportTab === "account-statement" && (
            <div className="space-y-3 pt-1">
              {/* Party Multi-Select */}
              <div className="space-y-1.5">
                <div className="flex items-center justify-between">
                  <Label className="text-xs font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Users className="w-3.5 h-3.5 text-blue-600" />
                    Parties ({selectedPartyIds.length === 0 ? "All Parties Selected" : `${selectedPartyIds.length} Selected`})
                  </Label>
                  <div className="flex items-center gap-2 text-[11px]">
                    <button
                      type="button"
                      onClick={selectAllParties}
                      className="text-blue-600 hover:underline font-medium cursor-pointer"
                    >
                      Select All
                    </button>
                    <span className="text-muted-foreground">•</span>
                    <button
                      type="button"
                      onClick={clearParties}
                      className="text-slate-500 hover:underline font-medium cursor-pointer"
                    >
                      Clear
                    </button>
                  </div>
                </div>

                {/* Searchable Dropdown Button / Sheet */}
                <div className="relative">
                  <Button
                    type="button"
                    variant="outline"
                    onClick={() => setPartyDropdownOpen(!partyDropdownOpen)}
                    className="w-full justify-between h-8 text-xs font-normal"
                  >
                    <span className="truncate">
                      {selectedPartyIds.length === 0
                        ? "All Parties (Clients & Vendors)"
                        : selectedPartyIds.length === 1
                        ? dialogParties.find((p) => p.id === selectedPartyIds[0])?.name || "1 party selected"
                        : `${selectedPartyIds.length} parties selected`}
                    </span>
                    <span className="text-[10px] text-muted-foreground">▼</span>
                  </Button>

                  {partyDropdownOpen && (
                    <div className="absolute z-50 left-0 right-0 top-9 bg-card border rounded-lg shadow-xl p-2 space-y-2 max-h-56 flex flex-col">
                      <div className="relative shrink-0">
                        <Search className="w-3.5 h-3.5 absolute left-2 top-2 text-muted-foreground" />
                        <Input
                          placeholder="Search client or vendor..."
                          value={partySearchQuery}
                          onChange={(e) => setPartySearchQuery(e.target.value)}
                          className="h-7 pl-7 text-xs"
                        />
                      </div>

                      <div className="overflow-y-auto space-y-2 flex-1 text-xs">
                        {/* Clients Group */}
                        <div>
                          <div className="text-[10px] uppercase font-bold text-slate-400 px-2 py-0.5">
                            Clients ({filteredClientParties.length})
                          </div>
                          {filteredClientParties.map((c) => {
                            const isChecked = selectedPartyIds.includes(c.id);
                            return (
                              <div
                                key={c.id}
                                onClick={() => togglePartyId(c.id)}
                                className="flex items-center justify-between px-2 py-1 rounded hover:bg-muted cursor-pointer"
                              >
                                <div className="flex items-center gap-1.5 truncate">
                                  {isChecked ? (
                                    <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                  <span className="truncate font-medium">{c.name}</span>
                                </div>
                                <span className="text-[10px] text-muted-foreground">{c.phone || "No phone"}</span>
                              </div>
                            );
                          })}
                        </div>

                        {/* Vendors Group */}
                        <div>
                          <div className="text-[10px] uppercase font-bold text-slate-400 px-2 py-0.5">
                            Vendors ({filteredVendorParties.length})
                          </div>
                          {filteredVendorParties.map((v) => {
                            const isChecked = selectedPartyIds.includes(v.id);
                            return (
                              <div
                                key={v.id}
                                onClick={() => togglePartyId(v.id)}
                                className="flex items-center justify-between px-2 py-1 rounded hover:bg-muted cursor-pointer"
                              >
                                <div className="flex items-center gap-1.5 truncate">
                                  {isChecked ? (
                                    <CheckSquare className="w-3.5 h-3.5 text-blue-600" />
                                  ) : (
                                    <Square className="w-3.5 h-3.5 text-slate-400" />
                                  )}
                                  <span className="truncate font-medium">{v.name}</span>
                                </div>
                                <span className="text-[10px] text-muted-foreground">{v.city || "Supplier"}</span>
                              </div>
                            );
                          })}
                        </div>
                      </div>

                      <div className="pt-1 border-t flex justify-end">
                        <Button
                          size="sm"
                          variant="secondary"
                          onClick={() => setPartyDropdownOpen(false)}
                          className="h-6 text-[11px] px-2"
                        >
                          Done
                        </Button>
                      </div>
                    </div>
                  )}
                </div>
              </div>

              {/* Multi-party Layout Question (When 2+ parties are chosen) */}
              {selectedPartyIds.length > 1 && (
                <div className="p-2.5 rounded-lg bg-blue-50/70 dark:bg-blue-950/30 border border-blue-200 dark:border-blue-900 space-y-1.5">
                  <span className="text-[11px] font-semibold text-blue-900 dark:text-blue-200">
                    Multiple parties selected. How should the statement be exported?
                  </span>
                  <div className="space-y-1">
                    <label className="flex items-center gap-2 cursor-pointer text-xs">
                      <input
                        type="radio"
                        name="separate"
                        checked={!separateParties}
                        onChange={() => setSeparateParties(false)}
                        className="text-blue-600"
                      />
                      <span>One combined master statement</span>
                    </label>
                    <label className="flex items-center gap-2 cursor-pointer text-xs">
                      <input
                        type="radio"
                        name="separate"
                        checked={separateParties}
                        onChange={() => setSeparateParties(true)}
                        className="text-blue-600"
                      />
                      <span>
                        Separate statement for each party (one PDF, each party starts on a new page)
                      </span>
                    </label>
                  </div>
                </div>
              )}

              {/* Toggles & Overdue */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2 pt-1">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={detailedView}
                    onChange={(e) => setDetailedView(e.target.checked)}
                    className="rounded text-teal-600"
                  />
                  <span>Detailed journal lines</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={onlyUnpaid}
                    onChange={(e) => setOnlyUnpaid(e.target.checked)}
                    className="rounded text-teal-600"
                  />
                  <span>Only unpaid invoices</span>
                </label>
              </div>

              {/* Overdue Bucket */}
              <div className="flex items-center justify-between text-xs pt-1">
                <span className="text-muted-foreground font-medium">Overdue Filter:</span>
                <Select
                  value={overdueBucket}
                  onValueChange={(val) => {
                    setOverdueBucket(val);
                    if (val === "none") {
                      setOnlyUnpaid(false);
                    }
                  }}
                >
                  <SelectTrigger className="h-7 w-36 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">All Records</SelectItem>
                    <SelectItem value="all">All Overdue Only</SelectItem>
                    <SelectItem value="0-30">0-30 Days</SelectItem>
                    <SelectItem value="31-60">31-60 Days</SelectItem>
                    <SelectItem value="61-90">61-90 Days</SelectItem>
                    <SelectItem value="90+">90+ Days</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {/* ----------------- BOOKING REPORT FILTERS ----------------- */}
          {reportTab === "booking-report" && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={includeProfitColumns}
                    onChange={(e) => setIncludeProfitColumns(e.target.checked)}
                    className="rounded text-emerald-600"
                  />
                  <span>Include profit & cost columns</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer font-medium">
                  <input
                    type="checkbox"
                    checked={includeQuoteSummary}
                    onChange={(e) => setIncludeQuoteSummary(e.target.checked)}
                    className="rounded text-teal-600"
                  />
                  <span>Include quotation conversion summary</span>
                </label>
              </div>

              {/* Service checklist */}
              <div className="space-y-1">
                <span className="text-[11px] font-semibold text-muted-foreground uppercase">Services:</span>
                <div className="flex flex-wrap gap-2">
                  {["Ticket", "Umrah", "Visa", "Hotel", "Insurance", "Other"].map((srv) => {
                    const isChecked = selectedServices.includes(srv);
                    return (
                      <button
                        key={srv}
                        type="button"
                        onClick={() =>
                          setSelectedServices((prev) =>
                            isChecked ? prev.filter((s) => s !== srv) : [...prev, srv]
                          )
                        }
                        className={`px-2 py-0.5 rounded text-[11px] font-medium border transition-colors ${
                          isChecked
                            ? "bg-primary/10 border-primary text-primary"
                            : "bg-muted text-muted-foreground border-border hover:bg-muted/80"
                        }`}
                      >
                        {srv}
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>
          )}

          {/* ----------------- DAILY REPORT FILTERS ----------------- */}
          {reportTab === "daily-report" && (
            <div className="space-y-3 pt-1">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div className="space-y-1">
                  <Label className="text-xs">Account Filter</Label>
                  <Select value={dailyAccountFilter} onValueChange={setDailyAccountFilter}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">All Cash & Bank Accounts</SelectItem>
                      <SelectItem value="cash">Cash Accounts Only</SelectItem>
                      <SelectItem value="bank">Bank Accounts Only</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
                <div className="space-y-1">
                  <Label className="text-xs">Entry Filter</Label>
                  <Select value={dailyEntryType} onValueChange={setDailyEntryType}>
                    <SelectTrigger className="h-8 text-xs">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value="all">Receipts & Payments (All)</SelectItem>
                      <SelectItem value="receipts">Receipts (Money In Only)</SelectItem>
                      <SelectItem value="payments">Payments (Money Out Only)</SelectItem>
                    </SelectContent>
                  </Select>
                </div>
              </div>
            </div>
          )}

          {/* ----------------- FINANCIAL REPORTS FILTERS ----------------- */}
          {reportTab === "financial-reports" && (
            <div className="space-y-3 pt-1">
              <div className="space-y-1">
                <Label className="text-xs font-semibold">Sub-Report to Export</Label>
                <Select value={selectedFinSubReport} onValueChange={setSelectedFinSubReport}>
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="pnl">1. Profit & Loss Report</SelectItem>
                    <SelectItem value="accounts_summary">2. Accounts Summary</SelectItem>
                    <SelectItem value="assets_dues">3. Assets & Dues</SelectItem>
                    <SelectItem value="monthly_income">4. Monthly Income</SelectItem>
                    <SelectItem value="monthly_expenses">5. Monthly Expenses</SelectItem>
                    <SelectItem value="all">All Financial Reports in One PDF</SelectItem>
                  </SelectContent>
                </Select>
              </div>
            </div>
          )}

          {/* LIVE PREVIEW BADGE */}
          <div
            className={`p-2.5 rounded-lg border text-xs flex items-center justify-between ${
              preview.isValid && preview.count > 0
                ? "bg-slate-50 dark:bg-slate-800/40 border-slate-200 dark:border-slate-800 text-slate-700 dark:text-slate-300"
                : "bg-rose-50 dark:bg-rose-950/30 border-rose-200 dark:border-rose-900 text-rose-700 dark:text-rose-400 font-medium"
            }`}
          >
            <div className="flex items-center gap-1.5 truncate">
              <span className="font-semibold">Live Preview:</span>
              <span className="truncate">{preview.text}</span>
            </div>
          </div>

          {/* WHATSAPP SHARE SECONDARY LINK (Appears when 1 party with phone was exported) */}
          {whatsappUrl && (
            <div className="p-2 rounded bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-900 flex items-center justify-between">
              <span className="text-[11px] text-emerald-800 dark:text-emerald-300 font-medium">
                Statement ready for {lastExportedParty?.name}!
              </span>
              <a
                href={whatsappUrl}
                target="_blank"
                rel="noreferrer"
                className="text-xs font-bold text-emerald-600 hover:text-emerald-700 underline flex items-center gap-1"
              >
                Share on WhatsApp →
                <ExternalLink className="w-3 h-3" />
              </a>
            </div>
          )}
        </div>

        {/* FOOTER: Cancel and Export PDF only */}
        <DialogFooter className="px-5 py-3 border-t bg-muted/20 shrink-0 flex items-center justify-between sm:justify-end gap-2">
          <Button
            type="button"
            variant="outline"
            size="sm"
            onClick={() => onOpenChange(false)}
            className="h-8 text-xs font-medium cursor-pointer"
          >
            Cancel
          </Button>

          <ShareWhatsAppButton
            mode="button"
            label="Send via WhatsApp"
            disabled={!preview.isValid || preview.count === 0 || isExporting}
            onClick={handleOpenWhatsAppShare}
          />

          <Button
            type="button"
            size="sm"
            data-save-button="true"
            disabled={!preview.isValid || preview.count === 0 || isExporting}
            onClick={handleExport}
            className="h-8 px-4 text-xs font-semibold bg-rose-600 hover:bg-rose-700 text-white gap-1.5 cursor-pointer shadow-xs disabled:opacity-50"
          >
            {isExporting ? (
              <>
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
                <span>Generating PDF...</span>
              </>
            ) : (
              <>
                <FileText className="w-3.5 h-3.5" />
                <span>Export PDF</span>
              </>
            )}
          </Button>
        </DialogFooter>
      </DialogContent>

      <ShareWhatsAppDialog
        payload={whatsappPayload}
        onClose={closeWhatsAppShare}
      />
    </Dialog>
  );
};
