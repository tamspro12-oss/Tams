import React, { useState, useMemo, useEffect } from "react";
import { useLocation, useNavigate, useSearchParams } from "react-router-dom";
import { SeoHead } from "@/components/SeoHead";
import { Tabs } from "@/components/ui/tabs";
import { SectionTabsList, SectionTabsTrigger } from "@/components/ui/SectionTabs";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import {
  ExcelGrid,
  GridColumn,
  PageHeader,
  TotalsBar,
  StatusChip,
  EmptyState,
} from "@/components/design-system";
import { BookingInvoiceForm } from "@/components/bookings/BookingInvoiceForm";
import { PaymentVoucherForm } from "@/components/vouchers/PaymentVoucherForm";
import { RefundVoidForm } from "@/components/refunds/RefundVoidForm";
import { ReceiveVendorRefundDialog } from "@/components/refunds/ReceiveVendorRefundDialog";
import { ExpenseFormModal } from "@/components/expenses/ExpenseFormModal";
import { DateRangeFilter, type DateRangeFilterValue } from "@/components/DateRangeFilter";
import { formatDateRangeLabel, isDateWithinPreset } from "@/lib/dateFilterUtils";
import {
  isInvoiceVoidedOrRefunded,
  refreshAffectedFinancialQueries,
  scheduleCoalescedFinancialRefresh,
} from "@/lib/accountingEngine";
import {
  buildRefundRegisterPdfDoc,
  buildRefundVoucherPdfDoc,
  downloadRefundRegisterPdf,
  generateRefundVoucherPdf,
} from "@/lib/pdf/refundPdf";
import {
  buildExpensePdfDataFromRow,
  buildExpenseVoucherPdfDoc,
  generateExpenseVoucherPdf,
} from "@/lib/pdf/expensePdf";
import {
  getRefundClientAmount,
  getRefundServiceCharge,
  getRefundVendorAmount,
  isRefundDeleted,
  isVendorRefundPending,
} from "@/lib/refundUtils";
import {
  computeBookingInvoiceSummary,
  computeExpenseRegisterSummary,
  computeRefundRegisterSummary,
  computeVoucherRegisterSummary,
} from "@/lib/salesAccountingSelector";
import { useSalesAccounting } from "@/hooks/useSalesAccounting";
import { createRequestId } from "@/lib/atomicSave";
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
import { useQueryClient } from "@tanstack/react-query";
import { supabase } from "@/integrations/supabase/client";
import { useRealtimeMultiTable } from "@/hooks/useRealtimeTable";
import {
  buildBookingConfirmationPdfDoc,
  buildBookingInvoicePdfDoc,
  buildBookingPdfDataFromInvoice,
  generateBookingConfirmationPdf,
  generateBookingInvoicePdf,
} from "@/lib/pdf/bookingInvoicePdf";
import { buildVoucherReceiptPdfDoc, generateVoucherPdf } from "@/lib/pdf/voucherReceiptPdf";
import { useAgencyBranding } from "@/hooks/useAgencyBranding";
import {
  SendDocumentEmailDialog,
  type DocumentEmailPayload,
} from "@/components/SendDocumentEmailDialog";
import { ShareWhatsAppDialog } from "@/components/ShareWhatsAppDialog";
import { ShareWhatsAppButton } from "@/components/ShareWhatsAppButton";
import { useShareDocument } from "@/hooks/useShareDocument";
import { jsPdfDocToUint8Array } from "@/lib/pdfPasswordProtect";
import { buildCleanDocumentFilename } from "@/lib/whatsappDocumentShare";
import { hasBookingPdfForInvoice } from "@/lib/invoiceEmailAttachments";
import {
  createBookingEmailBody,
  createInvoiceEmailBody,
  createVoucherEmailBody,
  jsPdfDocToBase64,
} from "@/lib/emailService";
import { CopyValue } from "@/components/ui/CopyValue";
import { toast } from "sonner";
import { useUserPermissions } from "@/hooks/useUserPermissions";
import { InvoiceQuickViewDialog } from "@/components/vouchers/InvoiceQuickViewDialog";
import { VoucherQuickViewDialog } from "@/components/vouchers/VoucherQuickViewDialog";
import {
  clearPaymentVoucherUrlParams,
  hasPaymentPermission,
  parsePaymentVoucherUrlParams,
  type VoucherDirection,
} from "@/lib/paymentVoucherHelpers";
import { matchesSmartSearch, cleanPastedSearch } from "@/lib/searchUtils";
import { cn } from "@/lib/utils";
import {
  SALES_SUB_SECTIONS,
  normalizeSalesTab,
  type SalesSubSectionId,
} from "@/config/navigation";
import {
  FileText,
  Receipt,
  Plus,
  Printer,
  FileCheck,
  Search,
  X,
  Pencil,
  Mail,
  Download,
  Trash2,
} from "lucide-react";
import { EditedBadge } from "@/components/audit/EditedBadge";
import { DocumentEditHistoryDialog } from "@/components/audit/DocumentEditHistoryDialog";
import { TableRowActions } from "@/components/sales/TableRowActions";
import { createWhatsAppRowAction } from "@/components/sales/whatsappRowAction";
import {
  canEditSalesDocument,
  parseExpenseMetadataFromNotes,
  type EditableDocumentType,
} from "@/lib/documentEditHelpers";

export default function SalesExpensesHub() {
  const queryClient = useQueryClient();
  const {
    userAgencyId,
    enrichedInvoices,
    invoiceById,
    refundsByInvoiceId,
    unifiedVouchers,
    expenses,
    clientsData,
    refunds,
    refetchAll,
  } = useSalesAccounting();
  const { getBrandingAsync } = useAgencyBranding();
  const location = useLocation();
  const navigate = useNavigate();
  const [searchParams, setSearchParams] = useSearchParams();
  const currentTab: SalesSubSectionId = normalizeSalesTab(searchParams.get("tab"));

  // Modals state
  const [isInvoiceOpen, setIsInvoiceOpen] = useState(false);
  const [invoicePrefill, setInvoicePrefill] = useState<Record<string, any> | null>(null);
  const [isVoucherOpen, setIsVoucherOpen] = useState(false);
  const [isRefundOpen, setIsRefundOpen] = useState(false);
  const [isExpenseOpen, setIsExpenseOpen] = useState(false);
  const [editingInvoice, setEditingInvoice] = useState<any | null>(null);
  const [editingVoucher, setEditingVoucher] = useState<any | null>(null);
  const [editingRefund, setEditingRefund] = useState<any | null>(null);
  const [editingExpense, setEditingExpense] = useState<any | null>(null);
  const [historyTarget, setHistoryTarget] = useState<{
    documentType: EditableDocumentType;
    documentId: string;
    documentNo: string;
  } | null>(null);
  const [inspectedInvoice, setInspectedInvoice] = useState<any | null>(null);
  const [inspectedVoucher, setInspectedVoucher] = useState<any | null>(null);
  const [emailPayload, setEmailPayload] = useState<DocumentEmailPayload | null>(null);
  const { whatsappPayload, openWhatsAppShare, closeWhatsAppShare } = useShareDocument();
  const {
    isSubUser,
    isActive,
    permissions,
    isLoading: isLoadingPerms,
  } = useUserPermissions();
  const canRecordPayments = hasPaymentPermission({
    isSubUser,
    isActive,
    permissions,
    isLoading: isLoadingPerms,
  });
  const canEditInvoice = canEditSalesDocument(
    { isSubUser, isActive, permissions, isLoading: isLoadingPerms },
    "booking_invoice"
  );
  const canEditVoucher = canEditSalesDocument(
    { isSubUser, isActive, permissions, isLoading: isLoadingPerms },
    "payment_voucher"
  );
  const canEditRefund = canEditSalesDocument(
    { isSubUser, isActive, permissions, isLoading: isLoadingPerms },
    "refund"
  );
  const canEditExpense = canEditSalesDocument(
    { isSubUser, isActive, permissions, isLoading: isLoadingPerms },
    "expense"
  );
  const [voucherPrefill, setVoucherPrefill] = useState<{
    partyId?: string;
    direction?: VoucherDirection;
    invoiceNo?: string;
    amount?: number;
  }>({});

  // Filters state for Booking Invoices (Default This Month)
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [invoiceDateFilter, setInvoiceDateFilter] = useState<DateRangeFilterValue>({
    preset: "this_month",
  });

  // Filters state for Payment Vouchers (Default This Month)
  const [voucherSearch, setVoucherSearch] = useState("");
  const [voucherDateFilter, setVoucherDateFilter] = useState<DateRangeFilterValue>({
    preset: "this_month",
  });

  // Filters state for Refunds / Voids (Default This Month)
  const [refundSearch, setRefundSearch] = useState("");
  const [refundDateFilter, setRefundDateFilter] = useState<DateRangeFilterValue>({
    preset: "this_month",
  });
  const [receivingVendorRefund, setReceivingVendorRefund] = useState<any | null>(null);
  const [deletingRefund, setDeletingRefund] = useState<any | null>(null);
  const [deleteRefundReason, setDeleteRefundReason] = useState("");
  const [isDeletingRefund, setIsDeletingRefund] = useState(false);

  // Filters state for Expenses (Default This Month)
  const [expenseSearch, setExpenseSearch] = useState("");
  const [expenseDateFilter, setExpenseDateFilter] = useState<DateRangeFilterValue>({
    preset: "this_month",
  });

  // Real-time live sync across devices for all sales and financial operations
  const triggerSalesHubSync = () =>
    scheduleCoalescedFinancialRefresh(queryClient, "sales-hub-rt", "all", 350);

  useRealtimeMultiTable({
    channelPrefix: "sales-hub-live-sync",
    enabled: !!userAgencyId,
    subscriptions: [
      {
        table: "booking_invoices",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
      {
        table: "payment_vouchers",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
      {
        table: "expenses",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
      {
        table: "refunds",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
      {
        table: "parties",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
      {
        table: "accounts",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
      {
        table: "transactions",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
      {
        table: "document_edit_history",
        filter: userAgencyId ? `agency_id=eq.${userAgencyId}` : undefined,
        callback: triggerSalesHubSync,
      },
    ],
  });

  const handleTabChange = (val: string) => {
    setSearchParams({ tab: val }, { replace: true });
  };

  // Consume router prefill state (Convert to Booking from Queries / Quotations / Umrah Calculator)
  useEffect(() => {
    const state = location.state as { prefill?: Record<string, any> } | null;
    if (state?.prefill) {
      setInvoicePrefill(state.prefill);
      setIsInvoiceOpen(true);
      navigate(location.pathname + location.search, { replace: true, state: null });
    }
  }, [location.state, location.pathname, location.search, navigate]);

  // Sync URL search parameters for ?new=1&party=...&direction=..., ?date=today/all, ?search=...
  useEffect(() => {
    const urlDate = searchParams.get("date");
    if (urlDate === "today") {
      setInvoiceDateFilter({ preset: "today" });
    } else if (urlDate === "all") {
      if (currentTab === "booking-invoice") setInvoiceDateFilter({ preset: "all" });
      else if (currentTab === "payment-vouchers") setVoucherDateFilter({ preset: "all" });
    }

    const urlSearch = searchParams.get("search");
    if (urlSearch) {
      const cleaned = cleanPastedSearch(urlSearch);
      if (currentTab === "booking-invoice") setInvoiceSearch(cleaned);
      else if (currentTab === "payment-vouchers") setVoucherSearch(cleaned);
    }

    const isNew = searchParams.get("new") === "1" || searchParams.get("action") === "new";
    if (isNew) {
      if (currentTab === "booking-invoice") {
        setIsInvoiceOpen(true);
      } else if (currentTab === "payment-vouchers") {
        if (isLoadingPerms) return;
        const parsed = parsePaymentVoucherUrlParams(searchParams);
        if (!canRecordPayments) {
          toast.error("You do not have permission to record payments.");
          if (parsed.hasTransientParams) {
            setSearchParams(clearPaymentVoucherUrlParams(searchParams), { replace: true });
          }
          return;
        }
        setVoucherPrefill({
          partyId: parsed.partyId || undefined,
          direction: parsed.direction,
          invoiceNo: parsed.invoiceNo || undefined,
          amount: parsed.amount,
        });
        setIsVoucherOpen(true);
        if (parsed.hasTransientParams) {
          setSearchParams(clearPaymentVoucherUrlParams(searchParams), { replace: true });
        }
      } else if (currentTab === "refunds-voids") {
        setIsRefundOpen(true);
      } else if (currentTab === "expenses") {
        setIsExpenseOpen(true);
      }
    }
  }, [searchParams, currentTab, isLoadingPerms, canRecordPayments, setSearchParams]);

  const handleVoucherClose = (open: boolean) => {
    setIsVoucherOpen(open);
    if (!open) {
      setVoucherPrefill({});
      const parsed = parsePaymentVoucherUrlParams(searchParams);
      if (parsed.hasTransientParams) {
        setSearchParams(clearPaymentVoucherUrlParams(searchParams), { replace: true });
      }
    }
  };

  const handleModalClose = (setter: React.Dispatch<React.SetStateAction<boolean>>) => (open: boolean) => {
    setter(open);
    if (!open && (searchParams.get("new") || searchParams.get("action"))) {
      const nextParams = new URLSearchParams(searchParams);
      nextParams.delete("new");
      nextParams.delete("action");
      setSearchParams(nextParams, { replace: true });
    }
  };

  // Unified data & selectors from useSalesAccounting()
  const handleAnyFinancialMutationSuccess = () => {
    refetchAll();
  };

  // Open deep-linked record when navigated from Global Search (?highlightId=...)
  const highlightId = searchParams.get("highlightId");
  useEffect(() => {
    if (!highlightId) return;
    if (currentTab === "booking-invoice" && enrichedInvoices.length > 0) {
      const matched = enrichedInvoices.find((inv: any) => inv.id === highlightId);
      if (matched) {
        setInspectedInvoice(matched);
        const next = new URLSearchParams(searchParams);
        next.delete("highlightId");
        setSearchParams(next, { replace: true });
      }
    } else if (currentTab === "payment-vouchers" && unifiedVouchers.length > 0) {
      const matched = unifiedVouchers.find((v: any) => v.id === highlightId);
      if (matched) {
        setInspectedVoucher(matched);
        const next = new URLSearchParams(searchParams);
        next.delete("highlightId");
        setSearchParams(next, { replace: true });
      }
    }
  }, [highlightId, currentTab, enrichedInvoices, unifiedVouchers, searchParams, setSearchParams]);

  const clientsLookup = useMemo(() => {
    const map: Record<string, { name: string; pnr?: string; passport_number?: string }> = {};
    clientsData.forEach((c: any) => {
      map[c.id] = c;
    });
    return map;
  }, [clientsData]);

  // Helper resolvers for refund party & reference info
  const getRefundPartyName = (r: any) => {
    const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
    if (linkedInv?.party?.name) return linkedInv.party.name;
    const client =
      (r.client_id && clientsLookup[r.client_id]) ||
      (r.booking_id && clientsLookup[r.booking_id]);
    if (client?.name) return client.name;
    if (r.party_name) return String(r.party_name).trim();
    const match = r.notes?.match(/Party:\s*([^|]+)/);
    if (match) return match[1].trim();
    return "Customer";
  };

  const getRefundInvoiceNo = (r: any) => {
    const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
    if (linkedInv?.invoice_no) return String(linkedInv.invoice_no);
    if (r.invoice_no) return String(r.invoice_no);
    if (r.invoice_search) return String(r.invoice_search).trim();
    const matchInv = r.notes?.match(/Ref Invoice:\s*([^|]+)/);
    if (matchInv) return matchInv[1].trim();
    return "";
  };

  const getRefundRefInfo = (r: any) => {
    const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
    const invNo = getRefundInvoiceNo(r);
    const tkt = r.ticket_no || linkedInv?.ticket_no || "";
    const pnr = r.pnr || linkedInv?.pnr || "";
    const parts = [invNo, tkt || pnr].filter(Boolean);
    if (parts.length > 0) return parts.join(" · ");
    const client =
      (r.client_id && clientsLookup[r.client_id]) ||
      (r.booking_id && clientsLookup[r.booking_id]);
    if (client?.pnr) return client.pnr;
    if (client?.passport_number) return client.passport_number;
    return "—";
  };

  // -------------------------------------------------------------
  // Filtered Booking Invoices (by Search & Date)
  // -------------------------------------------------------------
  const filteredInvoices = useMemo(() => {
    return enrichedInvoices.filter((inv: any) => {
      // 1. Date Filter (defaults to This Month, Asia/Karachi calendar date)
      if (
        !isDateWithinPreset(
          inv.invoice_date || inv.created_at,
          invoiceDateFilter.preset,
          invoiceDateFilter.customFrom,
          invoiceDateFilter.customTo
        )
      ) {
        return false;
      }

      // 2. Search query live-filter: invoice number, client/vendor name, phone, PNR, ticket/passport number, service, status
      if (invoiceSearch.trim()) {
        const clientName = inv.party?.name || inv.client_name || "";
        const matches = matchesSmartSearch(
          {
            docNumbers: [inv.invoice_no, ...(inv.refund_refs || [])],
            textFields: [
              clientName,
              inv.vendor?.name,
              inv.party?.phone,
              inv.pnr,
              inv.ticket_no,
              inv.passport_no,
              inv.service,
              inv.payment_status,
            ],
          },
          invoiceSearch
        );
        if (!matches) return false;
      }

      return true;
    });
  }, [enrichedInvoices, invoiceSearch, invoiceDateFilter]);

  // Dynamic summary cards for Booking Invoices (single shared selector)
  const invoiceSummary = useMemo(
    () => computeBookingInvoiceSummary(filteredInvoices),
    [filteredInvoices]
  );

  // -------------------------------------------------------------
  // Filtered Vouchers (by Search & Date, including refund vouchers)
  // -------------------------------------------------------------
  const filteredVouchers = useMemo(() => {
    return unifiedVouchers.filter((v: any) => {
      // 1. Date Filter (defaults to This Month)
      if (
        !isDateWithinPreset(
          v.voucher_date || v.created_at,
          voucherDateFilter.preset,
          voucherDateFilter.customFrom,
          voucherDateFilter.customTo
        )
      ) {
        return false;
      }

      // 2. Search query live-filter
      if (voucherSearch.trim()) {
        const matches = matchesSmartSearch(
          {
            docNumbers: [v.voucher_no, v.reference_no],
            textFields: [
              v.party?.name,
              v.party?.phone,
              v.notes,
              v.payment_mode,
              v.amount,
              v.ticket_no,
              v.pnr,
              v.voucher_kind,
            ],
          },
          voucherSearch
        );
        if (!matches) return false;
      }

      return true;
    });
  }, [unifiedVouchers, voucherSearch, voucherDateFilter]);

  const voucherSummary = useMemo(
    () => computeVoucherRegisterSummary(filteredVouchers),
    [filteredVouchers]
  );

  // -------------------------------------------------------------
  // Filtered Refunds (by Search & Date)
  // -------------------------------------------------------------
  const filteredRefunds = useMemo(() => {
    return refunds.filter((r: any) => {
      if (!r || isRefundDeleted(r)) return false;
      // 1. Date filter (defaults to This Month)
      if (
        !isDateWithinPreset(
          r.refund_date || r.created_at,
          refundDateFilter.preset,
          refundDateFilter.customFrom,
          refundDateFilter.customTo
        )
      ) {
        return false;
      }

      // 2. Search query live-filter
      if (refundSearch.trim()) {
        const refundNo = r.refund_no || r.reference_no || `REF-${r.id.slice(0, 6)}`;
        const party = getRefundPartyName(r);
        const refInfo = getRefundRefInfo(r);
        const matches = matchesSmartSearch(
          {
            docNumbers: [refundNo, getRefundInvoiceNo(r)],
            textFields: [
              party,
              refInfo,
              r.ticket_no,
              r.pnr,
              r.reason,
              r.payment_mode,
              r.bank_name,
              r.notes,
              r.refund_amount,
            ],
          },
          refundSearch
        );
        if (!matches) return false;
      }

      return true;
    });
  }, [refunds, refundSearch, refundDateFilter, clientsLookup, invoiceById]);

  const refundSummary = useMemo(
    () => computeRefundRegisterSummary(filteredRefunds),
    [filteredRefunds]
  );

  // -------------------------------------------------------------
  // Filtered Expenses (by Search & Date)
  // -------------------------------------------------------------
  const filteredExpenses = useMemo(() => {
    return expenses.filter((e: any) => {
      // 1. Date Filter (defaults to This Month)
      if (
        !isDateWithinPreset(
          e.expense_date || e.created_at,
          expenseDateFilter.preset,
          expenseDateFilter.customFrom,
          expenseDateFilter.customTo
        )
      ) {
        return false;
      }

      // 2. Search query live-filter: category, particulars, ref no, paid from, amount
      if (expenseSearch.trim()) {
        const category = e.expense_type || e.category || "";
        const particulars = e.notes || "";
        const refNo = e.reference_number || e.reference_no || "";
        const paidFrom = e.payment_mode === "bank" ? "Bank Account" : "Cash in Hand";
        const amt = String(e.amount || "");
        const expNo =
          e.reference_number ||
          e.reference_no ||
          (e.id ? `EXP-${e.id.slice(0, 6)}` : "");

        const matches = matchesSmartSearch(
          {
            docNumbers: [refNo, expNo],
            textFields: [category, particulars, paidFrom, amt, e.bank_name],
          },
          expenseSearch
        );
        if (!matches) return false;
      }

      return true;
    });
  }, [expenses, expenseSearch, expenseDateFilter]);

  const expenseSummary = useMemo(
    () => computeExpenseRegisterSummary(filteredExpenses),
    [filteredExpenses]
  );

  // -------------------------------------------------------------
  // Table Columns
  // -------------------------------------------------------------

  const openBookingInvoiceEmailDialog = (inv: any) => {
    const invNo = inv.invoice_no || "Invoice";
    const safeSlug = String(invNo).replace(/[^a-zA-Z0-9_-]/g, "_");
    const cName = inv.party?.name || inv.client_name || "Customer";
    const showBookingPdf = hasBookingPdfForInvoice(inv);

    setEmailPayload({
      documentLabel: `Invoice ${invNo}`,
      emailType: "invoice",
      defaultRecipientEmail: inv.party?.email || inv.email || "",
      recipientName: cName,
      clientId: inv.party_id || undefined,
      subject: `Invoice ${invNo}`,
      attachmentFileName: `Invoice_${safeSlug}.pdf`,
      primaryAttachmentLabel: "Invoice PDF",
      extraAttachments: showBookingPdf
        ? [
            {
              key: "booking_pdf",
              label: "Booking PDF",
              fileName: `Booking_${safeSlug}.pdf`,
              defaultChecked: true,
              build: async () => {
                const branding = await getBrandingAsync();
                const doc = buildBookingConfirmationPdfDoc(
                  buildBookingPdfDataFromInvoice(inv, branding)
                );
                return jsPdfDocToBase64(doc);
              },
            },
          ]
        : undefined,
      buildPdfAndBody: async (agencyName, options) => {
        const htmlBody = createInvoiceEmailBody({
          clientName: cName,
          agencyName,
          invoiceNumber: invNo,
          amount: Number(inv.client_amount) || 0,
          status: inv.payment_status,
          originalAmount: Number(inv.original_client_amount ?? inv.client_amount) || 0,
          paidAmount: Number(inv.gross_paid_amount ?? inv.paid_amount) || 0,
          refundedAmount: Number(inv.refunded_amount) || 0,
          serviceCharge: Number(inv.service_charge_retained) || 0,
          refundRefs: inv.refund_refs || [],
          balanceDue: Number(inv.remaining_amount) || 0,
        });
        if (options?.includePrimaryPdf === false) {
          return { pdfBase64: "", htmlBody };
        }
        const branding = await getBrandingAsync();
        const doc = buildBookingInvoicePdfDoc(
          buildBookingPdfDataFromInvoice(inv, branding)
        );
        return {
          pdfBase64: jsPdfDocToBase64(doc),
          htmlBody,
        };
      },
    });
  };

  const openBookingInvoiceWhatsAppDialog = (inv: any) => {
    const invNo = inv.invoice_no || "Invoice";
    const cName = inv.party?.name || inv.client_name || "Customer";
    const showBookingPdf = hasBookingPdfForInvoice(inv);
    const attachments = [
      {
        key: "invoice_pdf",
        label: "Invoice PDF",
        fileName: buildCleanDocumentFilename("Invoice", invNo),
        defaultChecked: true,
        buildPdfBytes: async () => {
          const branding = await getBrandingAsync();
          const doc = buildBookingInvoicePdfDoc(
            buildBookingPdfDataFromInvoice(inv, branding)
          );
          return jsPdfDocToUint8Array(doc);
        },
      },
      ...(showBookingPdf
        ? [
            {
              key: "booking_pdf",
              label: "Booking PDF",
              fileName: buildCleanDocumentFilename("Booking", invNo),
              defaultChecked: true,
              buildPdfBytes: async () => {
                const branding = await getBrandingAsync();
                const doc = buildBookingConfirmationPdfDoc(
                  buildBookingPdfDataFromInvoice(inv, branding)
                );
                return jsPdfDocToUint8Array(doc);
              },
            },
          ]
        : []),
    ];

    openWhatsAppShare({
      documentLabel: `Invoice ${invNo}`,
      documentType: "invoice",
      documentNumber: invNo,
      defaultPhone: inv.party?.whatsapp || inv.party?.phone || inv.phone || "",
      recipientName: cName,
      amount: Number(inv.client_amount) || 0,
      attachments,
    });
  };

  const openRefundVoucherWhatsAppDialog = (r: any, fallbackPhone?: string | null) => {
    const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
    const rNo = r.refund_no || r.reference_no || "Refund";
    const actionType: "refund" | "void" =
      String(r.refund_type || "refund").toLowerCase() === "void" ? "void" : "refund";
    const voucherLabel = actionType === "void" ? "Booking Void Voucher" : "Customer Refund Voucher";
    const partyName = getRefundPartyName(r);

    openWhatsAppShare({
      documentLabel: `${voucherLabel} (${rNo})`,
      documentType: "refund",
      documentNumber: rNo,
      linkedInvoiceNumber: getRefundInvoiceNo(r) || undefined,
      defaultPhone:
        fallbackPhone ||
        linkedInv?.party?.whatsapp ||
        linkedInv?.party?.phone ||
        "",
      recipientName: partyName,
      amount: getRefundClientAmount(r),
      attachments: [
        {
          key: "refund_pdf",
          label: voucherLabel,
          fileName: buildCleanDocumentFilename("Refund", rNo),
          defaultChecked: true,
          buildPdfBytes: async () => {
            const branding = await getBrandingAsync();
            const doc = buildRefundVoucherPdfDoc({
              refundNo: rNo,
              refundDate: r.refund_date || "",
              actionType,
              partyName,
              invoiceNo: getRefundInvoiceNo(r) || undefined,
              ticketNo: r.ticket_no || linkedInv?.ticket_no || undefined,
              pnr: r.pnr || linkedInv?.pnr || undefined,
              reason: r.reason || "Refund",
              notes: r.notes || undefined,
              clientRefundAmount: getRefundClientAmount(r),
              serviceCharge: getRefundServiceCharge(r),
              vendorRefundAmount: getRefundVendorAmount(r),
              vendorRefundStatus: isVendorRefundPending(r)
                ? "Pending"
                : getRefundVendorAmount(r) > 0
                  ? "Received"
                  : "None",
              paymentMode: r.payment_mode || "cash",
              bankOrAccountName:
                r.bank_name ||
                (String(r.payment_mode || "").toLowerCase() === "bank"
                  ? "Bank Account"
                  : "Cash in Hand"),
              isEdited: r.is_edited,
              lastEditedAt: r.last_edited_at,
              branding,
            });
            return jsPdfDocToUint8Array(doc);
          },
        },
      ],
    });
  };

  // 1. Booking Invoices (Single-Screen Viewport Fit):
  // Invoice # | Date | Service | Client | PDF / Edit | Status | Remaining Amount (PKR) | Paid Amount (PKR) | Total Amount (PKR)
  const invoiceColumns: GridColumn[] = [
    {
      key: "invoice_no",
      header: "Invoice #",
      width: 150,
      render: (inv) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <CopyValue
            value={inv.invoice_no}
            label="invoice number"
            className="font-mono text-xs font-bold text-slate-800 dark:text-slate-200"
          />
          <EditedBadge
            isEdited={inv.is_edited}
            editCount={inv.edit_count}
            lastEditedAt={inv.last_edited_at}
            onClick={() =>
              setHistoryTarget({
                documentType: "booking_invoice",
                documentId: inv.id,
                documentNo: inv.invoice_no,
              })
            }
          />
        </div>
      ),
    },
    {
      key: "invoice_date",
      header: "Date",
      width: 90,
      render: (inv) => <span className="text-xs font-mono">{inv.invoice_date}</span>,
    },
    {
      key: "service",
      header: "Service",
      width: 85,
      render: (inv) => (
        <span className="px-1.5 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 border">
          {inv.service}
        </span>
      ),
    },
    {
      key: "client_name",
      header: "Client",
      minWidth: 140,
      render: (inv) => {
        const cName = inv.party?.name || inv.client_name || "—";
        return (
          <CopyValue value={cName} label="client name" className="font-semibold text-xs block truncate" />
        );
      },
    },
    {
      key: "actions",
      header: "PDF / Email / Edit",
      width: 154,
      align: "center",
      sortable: false,
      filterable: false,
      render: (inv) => (
        <TableRowActions
          items={[
            {
              key: "confirmation",
              icon: <FileCheck className="w-3.5 h-3.5" />,
              title: "Download Confirmation",
              colorClass: "text-teal-600",
              onClick: async () => {
                const branding = await getBrandingAsync();
                generateBookingConfirmationPdf(buildBookingPdfDataFromInvoice(inv, branding));
              },
            },
            {
              key: "invoice",
              icon: <FileText className="w-3.5 h-3.5" />,
              title: "Download Invoice",
              colorClass: "text-blue-600",
              onClick: async () => {
                const branding = await getBrandingAsync();
                generateBookingInvoicePdf(buildBookingPdfDataFromInvoice(inv, branding));
              },
            },
            {
              key: "email",
              icon: <Mail className="w-3.5 h-3.5" />,
              title: "Send by email",
              ariaLabel: `Send invoice ${inv.invoice_no} by email`,
              colorClass: "text-indigo-600 hover:text-indigo-700",
              onClick: () => {
                openBookingInvoiceEmailDialog(inv);
              },
            },
            createWhatsAppRowAction({
              ariaLabel: `Send invoice ${inv.invoice_no} via WhatsApp`,
              onClick: () => openBookingInvoiceWhatsAppDialog(inv),
            }),
            {
              key: "edit",
              icon: <Pencil className="w-3.5 h-3.5" />,
              title: "Edit Booking Invoice",
              ariaLabel: `Edit invoice ${inv.invoice_no}`,
              colorClass: "text-amber-600 hover:text-amber-700",
              hidden: !(
                canEditInvoice &&
                !inv._isLegacyClientFallback &&
                !isInvoiceVoidedOrRefunded(inv)
              ),
              onClick: () => {
                setEditingInvoice(inv._rawInvoice || inv);
              },
            },
          ]}
        />
      ),
    },
    {
      key: "payment_status",
      header: "Status",
      width: 115,
      align: "center",
      render: (inv) => {
        const linked = refundsByInvoiceId.get(String(inv.id)) || [];
        return (
          <div className="flex flex-col items-center gap-0.5">
            <StatusChip status={inv.payment_status} size="sm" />
            {linked.length > 0 && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  const rNo = linked[0].refund_no || linked[0].reference_no || "";
                  setRefundDateFilter({ preset: "all" });
                  setRefundSearch(rNo || inv.invoice_no || "");
                  handleTabChange("refunds-voids");
                }}
                className="text-[10px] font-mono text-purple-600 dark:text-purple-400 hover:underline cursor-pointer"
                title="View linked refund record"
              >
                {linked[0].refund_no || "View Refund"}
              </button>
            )}
          </div>
        );
      },
    },
    {
      key: "remaining_amount",
      header: "Remaining Amount (PKR)",
      width: 130,
      isNumeric: true,
      align: "right",
      totalType: "sum",
      render: (inv) => {
        const rem = inv.remaining_amount || 0;
        return (
          <CopyValue
            value={rem}
            isAmount={true}
            displayValue={
              <span
                className={cn(
                  "font-mono font-bold text-xs",
                  rem > 0 ? "text-red-600 dark:text-red-400" : "text-emerald-600 dark:text-emerald-400"
                )}
              >
                {rem.toLocaleString()}
              </span>
            }
            label="remaining amount"
          />
        );
      },
    },
    {
      key: "paid_amount",
      header: "Paid Amount (PKR)",
      width: 120,
      isNumeric: true,
      align: "right",
      totalType: "sum",
      render: (inv) => (
        <CopyValue
          value={inv.paid_amount || 0}
          isAmount={true}
          displayValue={
            <span className="font-mono font-medium text-xs text-emerald-600 dark:text-emerald-400">
              {(inv.paid_amount || 0).toLocaleString()}
            </span>
          }
          label="paid amount"
        />
      ),
    },
    {
      key: "client_amount",
      header: "Total Amount (PKR)",
      width: 125,
      isNumeric: true,
      align: "right",
      totalType: "sum",
      render: (inv) => {
        const orig = Number(inv.original_client_amount) || 0;
        const adj = Number(inv.client_amount) || 0;
        const hasReduction = orig > adj;
        return (
          <div className="flex flex-col items-end">
            <CopyValue
              value={adj}
              isAmount={true}
              displayValue={
                <span className="font-mono font-bold text-xs">
                  {adj.toLocaleString()}
                </span>
              }
              label="total amount"
            />
            {hasReduction && (
              <span className="text-[10px] font-mono text-muted-foreground line-through">
                {orig.toLocaleString()}
              </span>
            )}
          </div>
        );
      },
    },
  ];

  // Secondary Booking Details Drawer (Accordion for Bookings)
  const renderInvoiceExpandedRow = (inv: any) => {
    return (
      <div className="grid grid-cols-1 md:grid-cols-3 gap-4 bg-white dark:bg-slate-900/90 p-4 rounded-xl border border-slate-200 dark:border-slate-800 shadow-sm text-xs">
        {/* Travel & Ticket Identifiers */}
        <div className="space-y-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-blue-600 dark:text-blue-400 flex items-center gap-1.5">
            <FileText className="w-3.5 h-3.5" /> Travel & Service Metadata
          </span>
          <div className="space-y-1.5 text-slate-700 dark:text-slate-300">
            <div className="flex items-center gap-2">
              <span className="text-slate-500 w-20">PNR:</span>
              <CopyValue value={inv.pnr || "—"} label="PNR" className="font-mono font-bold" />
            </div>
            <div className="flex items-center gap-2">
              <span className="text-slate-500 w-20">Ticket #:</span>
              <CopyValue value={inv.ticket_no || "—"} label="ticket number" className="font-mono font-bold" />
            </div>
            {inv.passport_no && (
              <div className="flex items-center gap-2">
                <span className="text-slate-500 w-20">Passport:</span>
                <CopyValue value={inv.passport_no} label="passport number" className="font-mono" />
              </div>
            )}
            {inv.vendor?.name && (
              <div className="flex items-center gap-2">
                <span className="text-slate-500 w-20">Vendor:</span>
                <span className="font-semibold text-slate-800 dark:text-slate-200">{inv.vendor.name}</span>
              </div>
            )}
          </div>
        </div>

        {/* Financial Breakdown */}
        <div className="space-y-2">
          <span className="text-[11px] font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400 flex items-center gap-1.5">
            <Receipt className="w-3.5 h-3.5" /> Financial Accounting
          </span>
          <div className="space-y-1.5 text-slate-700 dark:text-slate-300">
            {(Number(inv.original_client_amount) || 0) > (Number(inv.client_amount) || 0) && (
              <div className="flex items-center justify-between">
                <span className="text-slate-500">Original Total:</span>
                <span className="font-mono line-through text-slate-400">
                  PKR {(inv.original_client_amount || 0).toLocaleString()}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Net Invoiced:</span>
              <span className="font-mono font-semibold">PKR {(inv.client_amount || 0).toLocaleString()}</span>
            </div>
            {(Number(inv.refunded_amount) || 0) > 0 && (
              <div className="flex items-center justify-between text-purple-600 dark:text-purple-400">
                <span>
                  Refunded{inv.refund_refs?.length ? ` (${inv.refund_refs.join(", ")})` : ""}:
                </span>
                <span className="font-mono font-semibold">
                  - PKR {(inv.refunded_amount || 0).toLocaleString()}
                </span>
              </div>
            )}
            {(Number(inv.service_charge_retained) || 0) > 0 && (
              <div className="flex items-center justify-between text-teal-600 dark:text-teal-400">
                <span>Service Charge Retained:</span>
                <span className="font-mono font-semibold">
                  PKR {(inv.service_charge_retained || 0).toLocaleString()}
                </span>
              </div>
            )}
            <div className="flex items-center justify-between">
              <span className="text-slate-500">Vendor Payable:</span>
              <span className="font-mono text-slate-600 dark:text-slate-400">
                PKR {(inv.net_vendor_payable ?? inv.vendor_payable ?? 0).toLocaleString()}
              </span>
            </div>
            <div className="flex items-center justify-between font-bold pt-1 border-t border-slate-100 dark:border-slate-800">
              <span className="text-slate-700 dark:text-slate-200">Net Profit:</span>
              <span className={cn("font-mono", (inv.net_profit ?? inv.profit ?? 0) >= 0 ? "text-teal-600 dark:text-teal-400" : "text-red-500")}>
                PKR {(inv.net_profit ?? inv.profit ?? 0).toLocaleString()}
              </span>
            </div>
          </div>
        </div>

        {/* Remarks & Quick Document Buttons */}
        <div className="space-y-2 flex flex-col justify-between">
          <div>
            <span className="text-[11px] font-bold uppercase tracking-wider text-purple-600 dark:text-purple-400 flex items-center gap-1.5">
              <Printer className="w-3.5 h-3.5" /> Documents & Notes
            </span>
            {inv.notes ? (
              <p className="mt-1.5 text-[11px] text-slate-600 dark:text-slate-400 italic line-clamp-3 bg-slate-50 dark:bg-slate-800/50 p-2 rounded border">
                {inv.notes}
              </p>
            ) : (
              <p className="mt-1.5 text-[11px] text-slate-400 italic">No notes</p>
            )}
          </div>
          <div className="flex flex-wrap items-center gap-2 pt-2">
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async (e) => {
                e.stopPropagation();
                const branding = await getBrandingAsync();
                generateBookingConfirmationPdf(buildBookingPdfDataFromInvoice(inv, branding));
              }}
              className="h-7 text-xs gap-1.5 text-blue-600 hover:text-blue-700 border-blue-200 hover:bg-blue-50 cursor-pointer"
            >
              <FileCheck className="w-3 h-3" /> Confirmation PDF
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={(e) => {
                e.stopPropagation();
                const invNo = inv.invoice_no || "Booking";
                const safeSlug = String(invNo).replace(/[^a-zA-Z0-9_-]/g, "_");
                const cName = inv.party?.name || inv.client_name || "Customer";
                setEmailPayload({
                  documentLabel: `Booking Confirmation (${invNo})`,
                  emailType: "booking",
                  defaultRecipientEmail: inv.party?.email || inv.email || "",
                  recipientName: cName,
                  clientId: inv.party_id || undefined,
                  subject: `Booking Confirmation ${invNo}`,
                  attachmentFileName: `Confirmation_${safeSlug}.pdf`,
                  buildPdfAndBody: async (agencyName) => {
                    const branding = await getBrandingAsync();
                    const doc = buildBookingConfirmationPdfDoc(
                      buildBookingPdfDataFromInvoice(inv, branding)
                    );
                    return {
                      pdfBase64: jsPdfDocToBase64(doc),
                      htmlBody: createBookingEmailBody({
                        clientName: cName,
                        agencyName,
                        pnr: inv.pnr || undefined,
                        travelType: inv.service || "Booking",
                        flightDate: inv.invoice_date || undefined,
                      }),
                    };
                  },
                });
              }}
              className="h-7 text-xs gap-1.5 text-teal-700 hover:text-teal-800 border-teal-200 hover:bg-teal-50 cursor-pointer"
            >
              <Mail className="w-3 h-3" /> Send Confirmation by email
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={async (e) => {
                e.stopPropagation();
                const branding = await getBrandingAsync();
                generateBookingInvoicePdf(buildBookingPdfDataFromInvoice(inv, branding));
              }}
              className="h-7 text-xs gap-1.5 text-slate-700 hover:text-slate-900 border-slate-300 hover:bg-slate-100 cursor-pointer"
            >
              <Printer className="w-3 h-3" /> Invoice PDF
            </Button>
            <Button
              type="button"
              size="sm"
              variant="outline"
              onClick={(e) => {
                e.stopPropagation();
                openBookingInvoiceEmailDialog(inv);
              }}
              className="h-7 text-xs gap-1.5 text-indigo-700 hover:text-indigo-800 border-indigo-200 hover:bg-indigo-50 cursor-pointer"
            >
              <Mail className="w-3 h-3" /> Send Invoice by email
            </Button>
            <ShareWhatsAppButton
              mode="button"
              label="Send via WhatsApp"
              className="h-7 text-xs"
              onClick={() => openBookingInvoiceWhatsAppDialog(inv)}
            />
          </div>
        </div>
      </div>
    );
  };

  // 2. Payment Vouchers:
  const voucherColumns: GridColumn[] = [
    {
      key: "voucher_no",
      header: "Voucher #",
      width: 155,
      render: (v) => (
        <div className="flex items-center gap-1.5 flex-wrap">
          <CopyValue
            value={v.voucher_no}
            label="voucher number"
            className="font-mono font-bold text-xs"
          />
          <EditedBadge
            isEdited={v.is_edited}
            editCount={v.edit_count}
            lastEditedAt={v.last_edited_at}
            onClick={() =>
              setHistoryTarget({
                documentType: "payment_voucher",
                documentId: v.id,
                documentNo: v.voucher_no,
              })
            }
          />
        </div>
      ),
    },
    {
      key: "voucher_date",
      header: "Date",
      width: 95,
      render: (v) => <span className="text-xs font-mono">{v.voucher_date}</span>,
    },
    {
      key: "direction",
      header: "Type",
      width: 110,
      render: (v) => {
        const kind = v.voucher_kind || (v.direction === "received" ? "receipt" : "payment");
        const badgeStyle =
          kind === "refund"
            ? "bg-purple-50 text-purple-700 border-purple-200 dark:bg-purple-950/40 dark:text-purple-300"
            : kind === "vendor_refund"
              ? "bg-teal-50 text-teal-700 border-teal-200 dark:bg-teal-950/40 dark:text-teal-300"
              : v.direction === "received"
                ? "bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-emerald-950/40 dark:text-emerald-300"
                : "bg-red-50 text-red-700 border-red-200 dark:bg-red-950/40 dark:text-red-300";
        const label =
          kind === "refund"
            ? "REFUND"
            : kind === "vendor_refund"
              ? "VENDOR REF"
              : v.direction === "received"
                ? "RECEIPT"
                : "PAYMENT";
        return (
          <span className={`px-2 py-0.5 rounded-full text-[10px] font-bold border ${badgeStyle}`}>
            {label}
          </span>
        );
      },
    },
    {
      key: "party",
      header: "Party / Particulars",
      minWidth: 160,
      render: (v) => (
        <div>
          <CopyValue
            value={v.party?.name || "Direct Account"}
            label="party name"
            className="font-semibold block"
          />
          {v.notes && <span className="text-[10px] text-muted-foreground block">{v.notes}</span>}
          {v.reference_no && (
            <span className="text-[10px] text-muted-foreground font-mono block">
              Ref: <CopyValue value={v.reference_no} label="reference" />
            </span>
          )}
        </div>
      ),
    },
    {
      key: "actions",
      header: "PDF / Email / Edit",
      width: 138,
      minWidth: 138,
      align: "center",
      sortable: false,
      filterable: false,
      render: (v) => {
        const isRefundVoucher = Boolean(v._isRefundVoucher && v._sourceRefund);
        const canEditRow = isRefundVoucher
          ? canEditRefund
          : canEditVoucher && !v.is_void && !v._isLegacyTxFallback;

        return (
          <TableRowActions
            items={[
              {
                key: "pdf",
                icon: <Printer className="w-3.5 h-3.5" />,
                title: isRefundVoucher
                  ? "Download / Print Refund Voucher PDF"
                  : "Download / Print Voucher PDF",
                ariaLabel: `Download PDF for ${v.voucher_no}`,
                colorClass: "text-blue-600",
                onClick: async () => {
                  if (isRefundVoucher) {
                    await handleOpenRefundVoucherPdf(v._sourceRefund);
                    return;
                  }
                  const branding = await getBrandingAsync();
                  const modeStr = String(v.payment_mode || "cash").toUpperCase();
                  generateVoucherPdf({
                    voucherNo: v.voucher_no,
                    voucherDate: v.voucher_date,
                    direction: v.direction,
                    paymentMode: v.payment_mode || "cash",
                    partyName: v.party?.name || "Customer",
                    amount: v.amount,
                    accountName: v.bank_name ? `${modeStr} (${v.bank_name})` : `${modeStr} Account`,
                    referenceNo: v.reference_no,
                    notes: v.notes,
                    isEdited: v.is_edited,
                    lastEditedAt: v.last_edited_at,
                    branding,
                  });
                },
              },
              {
                key: "email",
                icon: <Mail className="w-3.5 h-3.5" />,
                title: "Send by email",
                ariaLabel: `Send voucher ${v.voucher_no} by email`,
                colorClass: "text-indigo-600 hover:text-indigo-700",
                onClick: () => {
                  const vNo = v.voucher_no || "Voucher";
                  const safeSlug = String(vNo).replace(/[^a-zA-Z0-9_-]/g, "_");
                  const pName = v.party?.name || "Customer";

                  if (isRefundVoucher) {
                    const r = v._sourceRefund;
                    const linkedInv = r.booking_id ? invoiceById[r.booking_id] : v._linkedInvoice;
                    const rNo = r.refund_no || r.reference_no || vNo;
                    const actionType: "refund" | "void" =
                      String(r.refund_type || "refund").toLowerCase() === "void" ? "void" : "refund";
                    const voucherLabel = actionType === "void" ? "Booking Void Voucher" : "Customer Refund Voucher";
                    setEmailPayload({
                      documentLabel: `${voucherLabel} (${rNo})`,
                      emailType: "voucher",
                      defaultRecipientEmail: v.party?.email || linkedInv?.party?.email || "",
                      recipientName: pName,
                      clientId: v.party_id || undefined,
                      subject: `${voucherLabel} ${rNo}`,
                      attachmentFileName: `Refund_Voucher_${safeSlug}.pdf`,
                      buildPdfAndBody: async (agencyName) => {
                        const branding = await getBrandingAsync();
                        const doc = buildRefundVoucherPdfDoc({
                          refundNo: rNo,
                          refundDate: r.refund_date || "",
                          actionType,
                          partyName: getRefundPartyName(r),
                          invoiceNo: getRefundInvoiceNo(r) || undefined,
                          ticketNo: r.ticket_no || linkedInv?.ticket_no || undefined,
                          pnr: r.pnr || linkedInv?.pnr || undefined,
                          reason: r.reason || "Refund",
                          notes: r.notes || undefined,
                          clientRefundAmount: getRefundClientAmount(r),
                          serviceCharge: getRefundServiceCharge(r),
                          vendorRefundAmount: getRefundVendorAmount(r),
                          vendorRefundStatus: isVendorRefundPending(r)
                            ? "Pending"
                            : getRefundVendorAmount(r) > 0
                              ? "Received"
                              : "None",
                          paymentMode: r.payment_mode || "cash",
                          bankOrAccountName:
                            r.bank_name ||
                            (String(r.payment_mode || "").toLowerCase() === "bank"
                              ? "Bank Account"
                              : "Cash in Hand"),
                          isEdited: r.is_edited,
                          lastEditedAt: r.last_edited_at,
                          branding,
                        });
                        return {
                          pdfBase64: jsPdfDocToBase64(doc),
                          htmlBody: createVoucherEmailBody({
                            clientName: pName,
                            agencyName,
                            voucherNumber: rNo,
                            voucherLabel,
                            amount: Number(v.amount) || 0,
                          }),
                        };
                      },
                    });
                    return;
                  }

                  const isRec = v.direction === "received";
                  const voucherLabel = isRec ? "Payment Receipt Voucher" : "Payment Voucher";
                  setEmailPayload({
                    documentLabel: `${voucherLabel} (${vNo})`,
                    emailType: "voucher",
                    defaultRecipientEmail: v.party?.email || "",
                    recipientName: pName,
                    clientId: v.party_id || undefined,
                    subject: `${voucherLabel} ${vNo}`,
                    attachmentFileName: `Voucher_${safeSlug}.pdf`,
                    buildPdfAndBody: async (agencyName) => {
                      const branding = await getBrandingAsync();
                      const modeStr = String(v.payment_mode || "cash").toUpperCase();
                      const doc = buildVoucherReceiptPdfDoc({
                        voucherNo: vNo,
                        voucherDate: v.voucher_date,
                        direction: isRec ? "received" : "paid",
                        paymentMode: v.payment_mode || "cash",
                        partyName: pName,
                        amount: Number(v.amount) || 0,
                        accountName: v.bank_name ? `${modeStr} (${v.bank_name})` : `${modeStr} Account`,
                        referenceNo: v.reference_no,
                        notes: v.notes,
                        isEdited: v.is_edited,
                        lastEditedAt: v.last_edited_at,
                        branding,
                      });
                      return {
                        pdfBase64: jsPdfDocToBase64(doc),
                        htmlBody: createVoucherEmailBody({
                          clientName: pName,
                          agencyName,
                          voucherNumber: vNo,
                          voucherLabel,
                          amount: Number(v.amount) || 0,
                        }),
                      };
                    },
                  });
                },
              },
              createWhatsAppRowAction({
                ariaLabel: `Send voucher ${v.voucher_no} via WhatsApp`,
                onClick: () => {
                  const vNo = v.voucher_no || "Voucher";
                  const pName = v.party?.name || "Customer";
                  if (isRefundVoucher) {
                    openRefundVoucherWhatsAppDialog(
                      v._sourceRefund,
                      v.party?.whatsapp || v.party?.phone || ""
                    );
                    return;
                  }
                  const isRec = v.direction === "received";
                  const voucherLabel = isRec ? "Payment Receipt Voucher" : "Payment Voucher";
                  openWhatsAppShare({
                    documentLabel: `${voucherLabel} (${vNo})`,
                    documentType: "voucher",
                    documentNumber: vNo,
                    voucherDirection: isRec ? "received" : "paid",
                    defaultPhone: v.party?.whatsapp || v.party?.phone || "",
                    recipientName: pName,
                    amount: Number(v.amount) || 0,
                    attachments: [
                      {
                        key: "voucher_pdf",
                        label: voucherLabel,
                        fileName: buildCleanDocumentFilename("Voucher", vNo),
                        defaultChecked: true,
                        buildPdfBytes: async () => {
                          const branding = await getBrandingAsync();
                          const modeStr = String(v.payment_mode || "cash").toUpperCase();
                          const doc = buildVoucherReceiptPdfDoc({
                            voucherNo: vNo,
                            voucherDate: v.voucher_date,
                            direction: isRec ? "received" : "paid",
                            paymentMode: v.payment_mode || "cash",
                            partyName: pName,
                            amount: Number(v.amount) || 0,
                            accountName: v.bank_name ? `${modeStr} (${v.bank_name})` : `${modeStr} Account`,
                            referenceNo: v.reference_no,
                            notes: v.notes,
                            isEdited: v.is_edited,
                            lastEditedAt: v.last_edited_at,
                            branding,
                          });
                          return jsPdfDocToUint8Array(doc);
                        },
                      },
                    ],
                  });
                },
              }),
              {
                key: "edit",
                icon: <Pencil className="w-3.5 h-3.5" />,
                title: isRefundVoucher ? "Edit Refund / Void" : "Edit Payment Voucher",
                ariaLabel: `Edit voucher ${v.voucher_no}`,
                colorClass: "text-amber-600 hover:text-amber-700",
                hidden: !canEditRow,
                onClick: () => {
                  if (isRefundVoucher) {
                    setEditingRefund(v._sourceRefund);
                  } else {
                    setEditingVoucher(v);
                  }
                },
              },
            ]}
          />
        );
      },
    },
    {
      key: "payment_mode",
      header: "Mode",
      width: 80,
      render: (v) => (
        <span className="text-xs uppercase font-medium">{v.payment_mode || "CASH"}</span>
      ),
    },
    {
      key: "amount",
      header: "Amount (PKR)",
      width: 130,
      isNumeric: true,
      align: "right",
      totalType: "sum",
      render: (v) => (
        <CopyValue
          value={v.amount || 0}
          isAmount={true}
          displayValue={
            <span
              className={`font-mono font-bold ${v.direction === "received" ? "text-emerald-600 dark:text-emerald-400" : "text-red-600 dark:text-red-400"
                }`}
            >
              {(v.amount || 0).toLocaleString()}
            </span>
          }
          label="amount"
        />
      ),
    },
  ];

  const handleOpenRefundVoucherPdf = async (r: any) => {
    const preTab = window.open("", "_blank");
    try {
      const branding = await getBrandingAsync();
      const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
      const rNo = r.refund_no || r.reference_no || `REF-${r.id.slice(0, 6).toUpperCase()}`;
      generateRefundVoucherPdf(
        {
          refundNo: rNo,
          refundDate: r.refund_date || "",
          actionType: String(r.refund_type || "refund").toLowerCase() === "void" ? "void" : "refund",
          partyName: getRefundPartyName(r),
          invoiceNo: getRefundInvoiceNo(r) || undefined,
          ticketNo: r.ticket_no || linkedInv?.ticket_no || undefined,
          pnr: r.pnr || linkedInv?.pnr || undefined,
          reason: r.reason || "Refund",
          notes: r.notes || undefined,
          clientRefundAmount: getRefundClientAmount(r),
          serviceCharge: getRefundServiceCharge(r),
          vendorRefundAmount: getRefundVendorAmount(r),
          vendorRefundStatus: isVendorRefundPending(r)
            ? "Pending"
            : getRefundVendorAmount(r) > 0
              ? "Received"
              : "None",
          paymentMode: r.payment_mode || "cash",
          bankOrAccountName:
            r.bank_name || (String(r.payment_mode || "").toLowerCase() === "bank" ? "Bank Account" : "Cash in Hand"),
          isEdited: r.is_edited,
          lastEditedAt: r.last_edited_at,
          branding,
        },
        preTab
      );
    } catch {
      if (preTab && !preTab.closed) preTab.close();
      toast.error("Could not generate refund voucher PDF.");
    }
  };

  const handleDownloadRefundRegisterPdf = async () => {
    try {
      const branding = await getBrandingAsync();
      const rows = filteredRefunds.map((r: any) => {
        const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
        const rNo = r.refund_no || r.reference_no || `REF-${r.id.slice(0, 6).toUpperCase()}`;
        const tktPnr = [r.ticket_no || linkedInv?.ticket_no, r.pnr || linkedInv?.pnr]
          .filter(Boolean)
          .join(" / ");
        return {
          refundNo: rNo,
          refundDate: r.refund_date || "",
          actionType: r.refund_type || "refund",
          invoiceNo: getRefundInvoiceNo(r) || "—",
          ticketOrPnr: tktPnr || "—",
          partyName: getRefundPartyName(r),
          reason: r.reason || "Refund",
          paymentMode: r.payment_mode || "cash",
          bankOrAccount: r.bank_name || "Cash in Hand",
          clientRefundAmount: getRefundClientAmount(r),
          serviceCharge: getRefundServiceCharge(r),
          vendorRefundAmount: getRefundVendorAmount(r),
          vendorRefundStatus: isVendorRefundPending(r)
            ? "Pending"
            : getRefundVendorAmount(r) > 0
              ? "Received"
              : "—",
        };
      });
      downloadRefundRegisterPdf({
        rows,
        dateLabel: formatDateRangeLabel(refundDateFilter),
        searchQuery: refundSearch,
        branding,
      });
      toast.success("Refunds & Voids PDF downloaded");
    } catch {
      toast.error("Failed to generate Refunds & Voids register PDF.");
    }
  };

  const handleConfirmDeleteRefund = async () => {
    if (!deletingRefund || isDeletingRefund) return;
    setIsDeletingRefund(true);
    try {
      const { data, error } = await (supabase as any).rpc("delete_refund_atomic", {
        p_refund_id: deletingRefund.id,
        p_reason: deleteRefundReason.trim() || "Deleted refund record",
        p_request_id: createRequestId(),
      });
      if (error) throw error;
      if (data && data.success === false) {
        throw new Error(data.error || "Failed to delete refund record");
      }
      toast.success(
        `${deletingRefund.refund_no || "Refund"} deleted & ledger entries reversed`
      );
      setDeletingRefund(null);
      setDeleteRefundReason("");
      refreshAffectedFinancialQueries(queryClient, "refund", userAgencyId);
      refetchAll();
    } catch (err: any) {
      toast.error(err?.message || "Failed to delete refund record");
    } finally {
      setIsDeletingRefund(false);
    }
  };

  // 3. Refunds / Voids:
  const refundColumns: GridColumn[] = [
    {
      key: "refund_date",
      header: "Date",
      width: 95,
      minWidth: 95,
      render: (r) => <span className="text-xs font-mono">{r.refund_date}</span>,
    },
    {
      key: "refund_no",
      header: "Refund #",
      width: 145,
      render: (r) => {
        const rNo = r.refund_no || r.reference_no || `REF-${r.id.slice(0, 6).toUpperCase()}`;
        return (
          <div className="flex items-center gap-1.5 flex-wrap">
            <CopyValue
              value={rNo}
              label="refund number"
              className="font-mono font-bold text-xs"
            />
            <EditedBadge
              isEdited={r.is_edited}
              editCount={r.edit_count}
              lastEditedAt={r.last_edited_at}
              onClick={() =>
                setHistoryTarget({
                  documentType: "refund",
                  documentId: r.id,
                  documentNo: rNo,
                })
              }
            />
          </div>
        );
      },
    },
    {
      key: "ref_info",
      header: "Invoice / Ticket / PNR",
      minWidth: 165,
      render: (r) => {
        const invNo = getRefundInvoiceNo(r);
        const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
        const tktPnr = [r.ticket_no || linkedInv?.ticket_no, r.pnr || linkedInv?.pnr]
          .filter(Boolean)
          .join(" / ");
        if (!invNo && !tktPnr) {
          const fallback = getRefundRefInfo(r);
          return fallback !== "—" ? (
            <CopyValue value={fallback} label="reference" className="text-xs font-mono" />
          ) : (
            <span className="text-xs font-mono text-muted-foreground">—</span>
          );
        }
        return (
          <div className="space-y-0.5">
            {invNo && (
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setInvoiceDateFilter({ preset: "all" });
                  setInvoiceSearch(invNo);
                  handleTabChange("booking-invoice");
                }}
                className="font-mono text-xs font-semibold text-blue-600 dark:text-blue-400 hover:underline cursor-pointer block"
                title="Open linked booking invoice"
              >
                {invNo}
              </button>
            )}
            {tktPnr && (
              <span className="text-[10px] font-mono text-muted-foreground block">
                {tktPnr}
              </span>
            )}
          </div>
        );
      },
    },
    {
      key: "party_name",
      header: "Party Name",
      minWidth: 140,
      render: (r) => (
        <CopyValue
          value={getRefundPartyName(r)}
          label="party name"
          className="text-xs font-semibold"
        />
      ),
    },
    {
      key: "actions",
      header: "Actions",
      width: 134,
      minWidth: 134,
      align: "center",
      sortable: false,
      filterable: false,
      sticky: "both",
      stickyLeft: 95,
      render: (r) => (
        <TableRowActions
          items={[
            {
              key: "pdf",
              icon: <Printer className="w-3.5 h-3.5" />,
              title: "Print Refund Voucher PDF",
              ariaLabel: `Voucher PDF ${r.refund_no || r.id}`,
              colorClass: "text-blue-600 hover:text-blue-700",
              onClick: () => {
                void handleOpenRefundVoucherPdf(r);
              },
            },
            createWhatsAppRowAction({
              ariaLabel: `Send refund ${r.refund_no || "voucher"} via WhatsApp`,
              onClick: () => openRefundVoucherWhatsAppDialog(r),
            }),
            {
              key: "edit",
              icon: <Pencil className="w-3.5 h-3.5" />,
              title: "Edit Refund / Void",
              ariaLabel: `Edit refund ${r.refund_no || r.id}`,
              colorClass: "text-amber-600 hover:text-amber-700",
              hidden: !canEditRefund,
              onClick: () => {
                setEditingRefund(r);
              },
            },
            {
              key: "delete",
              icon: <Trash2 className="w-3.5 h-3.5" />,
              title: "Delete Refund & Reverse Ledger",
              ariaLabel: `Delete refund ${r.refund_no || r.id}`,
              colorClass: "text-red-600 hover:text-red-700",
              hidden: !canEditRefund,
              onClick: () => {
                setDeleteRefundReason("");
                setDeletingRefund(r);
              },
            },
          ]}
        />
      ),
    },
    {
      key: "reason",
      header: "Reason",
      minWidth: 150,
      render: (r) => (
        <div>
          <span className="font-semibold text-xs block">{r.reason || "Refund"}</span>
          {r.notes && (
            <span className="text-[10px] text-muted-foreground line-clamp-1">
              {r.notes}
            </span>
          )}
        </div>
      ),
    },
    {
      key: "payment_mode",
      header: "Mode / Bank",
      width: 115,
      render: (r) => (
        <div className="text-xs">
          <span className="uppercase font-medium block">{r.payment_mode || "CASH"}</span>
          {r.bank_name && (
            <span className="text-[10px] text-muted-foreground truncate block max-w-[105px]">
              {r.bank_name}
            </span>
          )}
        </div>
      ),
    },
    {
      key: "refund_amount",
      header: "Refunded (PKR)",
      width: 120,
      isNumeric: true,
      align: "right",
      totalType: "sum",
      render: (r) => {
        const amt = getRefundClientAmount(r);
        return (
          <CopyValue
            value={amt}
            isAmount={true}
            displayValue={
              <span className="font-mono font-bold text-purple-600 dark:text-purple-400">
                {amt.toLocaleString()}
              </span>
            }
            label="amount"
          />
        );
      },
    },
    {
      key: "deductions",
      header: "Service Chg",
      width: 100,
      isNumeric: true,
      align: "right",
      totalType: "sum",
      render: (r) => {
        const sc = getRefundServiceCharge(r);
        return (
          <span className="font-mono text-xs text-emerald-700 dark:text-emerald-400 font-semibold">
            {sc > 0 ? sc.toLocaleString() : "—"}
          </span>
        );
      },
    },
    {
      key: "vendor_refund_amount",
      header: "Vendor Refund",
      width: 140,
      align: "center",
      render: (r) => {
        const vAmt = getRefundVendorAmount(r);
        if (vAmt <= 0) return <span className="text-xs text-muted-foreground">—</span>;
        const pending = isVendorRefundPending(r);
        return (
          <div className="flex flex-col items-center gap-1">
            <span className="font-mono text-xs font-semibold">
              PKR {vAmt.toLocaleString()}
            </span>
            {pending ? (
              <Button
                type="button"
                size="sm"
                variant="outline"
                onClick={(e) => {
                  e.stopPropagation();
                  setReceivingVendorRefund(r);
                }}
                className="h-6 px-2 text-[10px] border-amber-300 bg-amber-50 hover:bg-amber-100 text-amber-800 dark:bg-amber-950/30 dark:text-amber-300 cursor-pointer"
              >
                Receive Refund
              </Button>
            ) : (
              <Badge variant="outline" className="text-[9px] border-teal-300 text-teal-700 dark:text-teal-300">
                Received
              </Badge>
            )}
          </div>
        );
      },
    },
  ];

  // 4. Expenses:
  // Date | Expense No | Category | Type (Normal/Recurring) | Paid From | Ref / Receipt # | Particulars | Amount (PKR)
  const expenseColumns: GridColumn[] = [
    {
      key: "expense_date",
      header: "Date",
      width: 95,
      render: (e) => <span className="text-xs font-mono">{e.expense_date}</span>,
    },
    {
      key: "expense_no",
      header: "Expense #",
      width: 135,
      render: (e) => {
        const expNo =
          e.reference_number ||
          e.reference_no ||
          (e.id ? `EXP-${e.id.slice(0, 6).toUpperCase()}` : "EXP-1001");
        return (
          <div className="flex items-center gap-1.5 flex-wrap">
            <CopyValue
              value={expNo}
              label="expense number"
              className="font-mono font-bold text-xs"
            />
            <EditedBadge
              isEdited={e.is_edited}
              editCount={e.edit_count}
              lastEditedAt={e.last_edited_at}
              onClick={() =>
                setHistoryTarget({
                  documentType: "expense",
                  documentId: e.id,
                  documentNo: expNo,
                })
              }
            />
          </div>
        );
      },
    },
    {
      key: "expense_type",
      header: "Category",
      minWidth: 140,
      render: (e) => (
        <CopyValue
          value={e.expense_type || e.category || "General"}
          label="category"
          className="font-semibold text-xs text-slate-800 dark:text-slate-200"
        />
      ),
    },
    {
      key: "is_recurring",
      header: "Type",
      width: 120,
      render: (e) => {
        const meta = parseExpenseMetadataFromNotes(e.notes);
        const isRec = Boolean(e.is_recurring && !e.recurring_parent_id) || meta.isRecurringFromNotes;
        const rawFreq = e.recurring_frequency || meta.frequencyFromNotes || "Monthly";
        const freqLabel = String(rawFreq).charAt(0).toUpperCase() + String(rawFreq).slice(1).toLowerCase();
        return isRec ? (
          <span className="px-2 py-0.5 rounded text-[10px] font-bold bg-teal-50 dark:bg-teal-950/40 text-teal-700 dark:text-teal-300 border border-teal-200">
            Recurring ({freqLabel})
          </span>
        ) : (
          <span className="px-2 py-0.5 rounded text-[10px] font-medium bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 border">
            Normal
          </span>
        );
      },
    },
    {
      key: "actions",
      header: "PDF / Edit",
      width: 120,
      minWidth: 120,
      align: "center",
      sortable: false,
      filterable: false,
      render: (e) => {
        const expNo =
          e.reference_number ||
          e.reference_no ||
          (e.id ? `EXP-${e.id.slice(0, 6).toUpperCase()}` : "EXP-1001");
        return (
          <TableRowActions
            items={[
              {
                key: "pdf",
                icon: <FileText className="w-3.5 h-3.5" />,
                title: "Download Expense Voucher PDF",
                ariaLabel: `Download PDF for expense ${expNo}`,
                colorClass: "text-blue-600",
                onClick: async () => {
                  const branding = await getBrandingAsync();
                  generateExpenseVoucherPdf(buildExpensePdfDataFromRow(e, branding));
                },
              },
              createWhatsAppRowAction({
                ariaLabel: `Send expense ${expNo} via WhatsApp`,
                onClick: () => {
                  openWhatsAppShare({
                    documentLabel: `Expense Voucher (${expNo})`,
                    documentType: "expense",
                    documentNumber: expNo,
                    recipientName: e.party?.name || e.vendor_name || undefined,
                    amount: Number(e.amount) || 0,
                    attachments: [
                      {
                        key: "expense_pdf",
                        label: "Expense Voucher PDF",
                        fileName: buildCleanDocumentFilename("Expense", expNo),
                        defaultChecked: true,
                        buildPdfBytes: async () => {
                          const branding = await getBrandingAsync();
                          const doc = buildExpenseVoucherPdfDoc(
                            buildExpensePdfDataFromRow(e, branding)
                          );
                          return jsPdfDocToUint8Array(doc);
                        },
                      },
                    ],
                  });
                },
              }),
              {
                key: "edit",
                icon: <Pencil className="w-3.5 h-3.5" />,
                title: "Edit Expense",
                ariaLabel: `Edit expense ${expNo}`,
                colorClass: "text-amber-600 hover:text-amber-700",
                hidden: !canEditExpense,
                onClick: () => {
                  setEditingExpense(e);
                },
              },
            ]}
          />
        );
      },
    },
    {
      key: "payment_mode",
      header: "Paid From",
      width: 120,
      render: (e) => (
        <span className="text-xs text-slate-600 dark:text-slate-400 capitalize">
          {e.payment_mode === "bank"
            ? e.bank_name
              ? `Bank (${e.bank_name})`
              : "Bank Account"
            : "Cash in Hand"}
        </span>
      ),
    },
    {
      key: "reference_no",
      header: "Ref / Receipt #",
      width: 120,
      render: (e) => {
        const ref = e.reference_number || e.reference_no;
        return ref ? (
          <CopyValue value={ref} label="reference" className="text-xs font-mono text-slate-500" />
        ) : (
          <span className="text-xs text-muted-foreground">—</span>
        );
      },
    },
    {
      key: "notes",
      header: "Particulars",
      minWidth: 180,
      render: (e) => (
        <span className="text-xs text-muted-foreground select-text">{e.notes || "—"}</span>
      ),
    },
    {
      key: "amount",
      header: "Amount (PKR)",
      width: 130,
      isNumeric: true,
      align: "right",
      totalType: "sum",
      render: (e) => (
        <CopyValue
          value={e.amount || 0}
          isAmount={true}
          displayValue={
            <span className="font-mono font-bold text-red-600 dark:text-red-400">
              {(e.amount || 0).toLocaleString()}
            </span>
          }
          label="amount"
        />
      ),
    },
  ];

  return (
    <div className="space-y-4">
      <SeoHead
        title="Sales & Expenses - TAMS Pro"
        description="Unified hub for booking invoices, receipt and payment vouchers, customer refunds, and operating expenses."
        path="/app/sales-expenses"
      />

      {/* Header with Action Buttons */}
      <PageHeader
        title="Sales & Expenses"
        subtitle="Manage booking invoices, payment vouchers, customer refunds, and operating expenses with automatic double-entry posting."
        actions={
          <div className="flex items-center gap-2">
            {currentTab === "booking-invoice" && (
              <Button
                onClick={() => setIsInvoiceOpen(true)}
                size="sm"
                className="bg-[#0B192C] hover:bg-[#1E3E62] text-white text-xs gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Booking Invoice
              </Button>
            )}
            {currentTab === "payment-vouchers" && canRecordPayments && (
              <Button
                onClick={() => {
                  setVoucherPrefill({});
                  setIsVoucherOpen(true);
                }}
                size="sm"
                className="bg-[#0B192C] hover:bg-[#1E3E62] text-white text-xs gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Payment Voucher
              </Button>
            )}
            {currentTab === "refunds-voids" && (
              <Button
                onClick={() => setIsRefundOpen(true)}
                size="sm"
                className="bg-[#0B192C] hover:bg-[#1E3E62] text-white text-xs gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                New Refund / Void
              </Button>
            )}
            {currentTab === "expenses" && (
              <Button
                onClick={() => setIsExpenseOpen(true)}
                size="sm"
                className="bg-[#0B192C] hover:bg-[#1E3E62] text-white text-xs gap-1.5 cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                Record Daily Expense
              </Button>
            )}
          </div>
        }
      />

      {/* 4 Canonical Sub-Tabs */}
      <div className="sticky top-0 z-30 bg-background/95 backdrop-blur-md pb-2 pt-1 border-b border-border/50">
        <Tabs value={currentTab} onValueChange={handleTabChange} className="w-full">
          <SectionTabsList>
            {SALES_SUB_SECTIONS.map((sub) => (
              <SectionTabsTrigger
                key={sub.id}
                value={sub.id}
              >
                <sub.icon className={cn("w-4 h-4", sub.iconColorClass)} />
                {sub.fullLabel}
              </SectionTabsTrigger>
            ))}
          </SectionTabsList>
        </Tabs>
      </div>

      {/* Tab 1: Booking Invoice */}
      {currentTab === "booking-invoice" && (
        <div className="space-y-4">
          <TotalsBar
            metrics={[
              {
                label: "Total Invoiced",
                value: invoiceSummary.totalInvoiced,
                prefix: "PKR",
                highlight: "neutral",
              },
              {
                label: "Net Profit",
                value: invoiceSummary.netProfit,
                prefix: "PKR",
                highlight: "teal",
              },
              {
                label: "Service Charge Income",
                value: invoiceSummary.serviceChargeIncome,
                prefix: "PKR",
                highlight: "teal",
              },
              {
                label: "Total Bookings",
                value: invoiceSummary.activeBookingsCount,
                highlight: "neutral",
              },
            ]}
          />

          {/* Search bar + Date filter toolbar (Booking Invoices) */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-card border rounded-lg p-2.5 shadow-xs">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="sales-invoices-search"
                name="invoiceSearch"
                aria-label="Search invoices by invoice number, client name, PNR, ticket number, service, or status"
                value={invoiceSearch}
                onChange={(e) => setInvoiceSearch(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (pasted) {
                    e.preventDefault();
                    setInvoiceSearch(cleanPastedSearch(pasted));
                  }
                }}
                placeholder="Search invoices by invoice #, client name, PNR, ticket #, service, status..."
                className="pl-9 pr-8 h-9 text-xs rounded-lg bg-background"
              />
              {invoiceSearch && (
                <button
                  type="button"
                  onClick={() => setInvoiceSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <DateRangeFilter
              value={invoiceDateFilter}
              onChange={setInvoiceDateFilter}
              defaultValue={{ preset: "this_month" }}
              className="h-9 shrink-0"
            />
          </div>

          <ExcelGrid
            id="sales_booking_invoices"
            data={filteredInvoices}
            columns={invoiceColumns}
            keyExtractor={(inv) => inv.id}
            title="Booking Invoices Register"
            filename="Booking_Invoices"
            hideColumnsButton={true}
            hideCopyButton={true}
            hideExportButton={true}
            renderExpandedRow={renderInvoiceExpandedRow}
            emptyState={
              <EmptyState
                type="empty"
                actionLabel="Create First Booking Invoice"
                onAction={() => setIsInvoiceOpen(true)}
              />
            }
          />
        </div>
      )}

      {/* Tab 2: Payment Vouchers */}
      {currentTab === "payment-vouchers" && (
        <div className="space-y-4">
          <TotalsBar
            metrics={[
              {
                label: "Total Receipts (CRV)",
                value: voucherSummary.totalReceived,
                prefix: "PKR",
                highlight: "emerald",
              },
              {
                label: "Total Payments (CPV)",
                value: voucherSummary.totalPaidOut,
                prefix: "PKR",
                highlight: "red",
              },
              {
                label: "Vouchers Count",
                value: voucherSummary.vouchersCount,
                highlight: "neutral",
              },
            ]}
          />

          {/* Search bar + Date filter toolbar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-card border rounded-lg p-2.5 shadow-xs">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="sales-vouchers-search"
                name="voucherSearch"
                aria-label="Search vouchers by number, client or vendor, invoice number, ticket, PNR, reference, bank, mode, or amount"
                value={voucherSearch}
                onChange={(e) => setVoucherSearch(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (pasted) {
                    e.preventDefault();
                    setVoucherSearch(cleanPastedSearch(pasted));
                  }
                }}
                placeholder="Search vouchers by #, client/vendor, invoice #, ticket, PNR, cheque/ref, bank, mode, amount..."
                className="pl-9 pr-8 h-9 text-xs rounded-lg bg-background"
              />
              {voucherSearch && (
                <button
                  type="button"
                  onClick={() => setVoucherSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <DateRangeFilter
              value={voucherDateFilter}
              onChange={setVoucherDateFilter}
              defaultValue={{ preset: "this_month" }}
              className="h-9 shrink-0"
            />
          </div>

          <ExcelGrid
            id="sales_payment_vouchers"
            data={filteredVouchers}
            columns={voucherColumns}
            keyExtractor={(v) => v.id}
            title="Payment Vouchers Register"
            filename="Payment_Vouchers"
            hideColumnsButton={true}
            hideCopyButton={true}
            hideExportButton={true}
            emptyState={
              <EmptyState
                type="empty"
                actionLabel={canRecordPayments ? "Create Payment Voucher" : undefined}
                onAction={
                  canRecordPayments
                    ? () => {
                      setVoucherPrefill({});
                      setIsVoucherOpen(true);
                    }
                    : undefined
                }
              />
            }
          />
        </div>
      )}

      {/* Tab 3: Refunds / Voids */}
      {currentTab === "refunds-voids" && (
        <div className="space-y-4">
          <TotalsBar
            metrics={[
              {
                label: "Total Refunded",
                value: refundSummary.totalRefunded,
                prefix: "PKR",
                highlight: "neutral",
              },
              {
                label: "Service Charge Income",
                value: refundSummary.serviceChargeIncome,
                prefix: "PKR",
                highlight: "teal",
              },
              {
                label: "Pending Vendor Refunds",
                value: refundSummary.pendingVendorRefunds,
                prefix: "PKR",
                highlight: refundSummary.pendingVendorRefunds > 0 ? "amber" : "neutral",
              },
              {
                label: "Total Records",
                value: refundSummary.totalRecords,
                highlight: "neutral",
              },
            ]}
          />

          {/* Search bar + Date filter + Download PDF toolbar */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-card border rounded-lg p-2.5 shadow-xs">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="sales-refunds-search"
                name="refundSearch"
                aria-label="Search refunds and voids by number, invoice number, ticket, PNR, party name, reason, mode, or amount"
                value={refundSearch}
                onChange={(e) => setRefundSearch(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (pasted) {
                    e.preventDefault();
                    setRefundSearch(cleanPastedSearch(pasted));
                  }
                }}
                placeholder="Search refunds / voids by #, invoice #, ticket, PNR, party name, reason, mode, amount..."
                className="pl-9 pr-8 h-9 text-xs rounded-lg bg-background"
              />
              {refundSearch && (
                <button
                  type="button"
                  onClick={() => setRefundSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <DateRangeFilter
              value={refundDateFilter}
              onChange={setRefundDateFilter}
              defaultValue={{ preset: "this_month" }}
              className="h-9 shrink-0"
            />

            <Button
              type="button"
              variant="outline"
              size="sm"
              onClick={handleDownloadRefundRegisterPdf}
              disabled={filteredRefunds.length === 0}
              className="h-9 text-xs gap-1.5 shrink-0 cursor-pointer"
            >
              <Download className="w-3.5 h-3.5" />
              Download PDF
            </Button>

            <ShareWhatsAppButton
              mode="button"
              disabled={filteredRefunds.length === 0}
              className="h-9 shrink-0"
              onClick={() => {
                const dateLabel = formatDateRangeLabel(refundDateFilter);
                openWhatsAppShare({
                  documentLabel: `Refunds & Voids Register (${dateLabel})`,
                  documentType: "report",
                  documentNumber: `Refunds-${dateLabel}`,
                  periodLabel: dateLabel,
                  attachments: [
                    {
                      key: "refund_register_pdf",
                      label: "Refunds & Voids Register PDF",
                      fileName: buildCleanDocumentFilename("Refunds-Register", dateLabel),
                      defaultChecked: true,
                      buildPdfBytes: async () => {
                        const branding = await getBrandingAsync();
                        const rows = filteredRefunds.map((r: any) => {
                          const linkedInv = r.booking_id ? invoiceById[r.booking_id] : null;
                          const rNo = r.refund_no || r.reference_no || "REF";
                          const tktPnr = [r.ticket_no || linkedInv?.ticket_no, r.pnr || linkedInv?.pnr]
                            .filter(Boolean)
                            .join(" / ");
                          return {
                            refundNo: rNo,
                            refundDate: r.refund_date || "",
                            actionType: r.refund_type || "refund",
                            invoiceNo: getRefundInvoiceNo(r) || "—",
                            ticketOrPnr: tktPnr || "—",
                            partyName: getRefundPartyName(r),
                            reason: r.reason || "Refund",
                            paymentMode: r.payment_mode || "cash",
                            bankOrAccount: r.bank_name || "Cash in Hand",
                            clientRefundAmount: getRefundClientAmount(r),
                            serviceCharge: getRefundServiceCharge(r),
                            vendorRefundAmount: getRefundVendorAmount(r),
                            vendorRefundStatus: isVendorRefundPending(r)
                              ? "Pending"
                              : getRefundVendorAmount(r) > 0
                                ? "Received"
                                : "—",
                          };
                        });
                        const doc = buildRefundRegisterPdfDoc({
                          rows,
                          dateLabel,
                          searchQuery: refundSearch,
                          branding,
                        });
                        return jsPdfDocToUint8Array(doc);
                      },
                    },
                  ],
                });
              }}
            />
          </div>

          <ExcelGrid
            id="sales_refunds_voids"
            data={filteredRefunds}
            columns={refundColumns}
            keyExtractor={(r) => r.id}
            title="Refunds & Voids Register"
            filename="Refunds_Voids"
            hideColumnsButton={true}
            hideCopyButton={true}
            hideExportButton={true}
            emptyState={
              <EmptyState
                type="empty"
                actionLabel="Process Refund or Void"
                onAction={() => setIsRefundOpen(true)}
              />
            }
          />
        </div>
      )}

      {/* Tab 4: Expenses */}
      {currentTab === "expenses" && (
        <div className="space-y-4">
          <TotalsBar
            metrics={[
              {
                label: "Total Operating Expenses",
                value: expenseSummary.totalExpenses,
                prefix: "PKR",
                highlight: "red",
              },
              {
                label: "Expense Entries",
                value: expenseSummary.expenseCount,
                highlight: "neutral",
              },
            ]}
          />

          {/* Search bar + Date filter toolbar (Expenses) */}
          <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5 bg-card border rounded-lg p-2.5 shadow-xs">
            <div className="relative flex-1">
              <Search className="w-3.5 h-3.5 absolute left-3 top-1/2 -translate-y-1/2 text-muted-foreground" />
              <Input
                id="sales-expenses-search"
                name="expenseSearch"
                aria-label="Search expenses by category, particulars, reference number, paid from, or amount"
                value={expenseSearch}
                onChange={(e) => setExpenseSearch(e.target.value)}
                onPaste={(e) => {
                  const pasted = e.clipboardData.getData("text");
                  if (pasted) {
                    e.preventDefault();
                    setExpenseSearch(cleanPastedSearch(pasted));
                  }
                }}
                placeholder="Search expenses by category, particulars, ref #, paid from, amount..."
                className="pl-9 pr-8 h-9 text-xs rounded-lg bg-background"
              />
              {expenseSearch && (
                <button
                  type="button"
                  onClick={() => setExpenseSearch("")}
                  className="absolute right-2.5 top-1/2 -translate-y-1/2 text-muted-foreground hover:text-foreground cursor-pointer"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <DateRangeFilter
              value={expenseDateFilter}
              onChange={setExpenseDateFilter}
              defaultValue={{ preset: "this_month" }}
              className="h-9 shrink-0"
            />
          </div>

          <ExcelGrid
            id="sales_expenses"
            data={filteredExpenses}
            columns={expenseColumns}
            keyExtractor={(e) => e.id}
            title="Operating Expenses Register"
            filename="Daily_Expenses"
            hideColumnsButton={true}
            hideCopyButton={true}
            hideExportButton={true}
            emptyState={
              <EmptyState
                type="empty"
                actionLabel="Record New Expense"
                onAction={() => setIsExpenseOpen(true)}
              />
            }
          />
        </div>
      )}

      {/* Modals */}
      <BookingInvoiceForm
        open={isInvoiceOpen || Boolean(editingInvoice)}
        editingInvoice={editingInvoice}
        prefill={invoicePrefill}
        onOpenChange={(open) => {
          if (!open) {
            setEditingInvoice(null);
            setInvoicePrefill(null);
            handleModalClose(setIsInvoiceOpen)(false);
          } else {
            setIsInvoiceOpen(true);
          }
        }}
        onSuccess={handleAnyFinancialMutationSuccess}
      />
      <PaymentVoucherForm
        open={isVoucherOpen || Boolean(editingVoucher)}
        editingVoucher={editingVoucher}
        onOpenChange={(open) => {
          if (!open) {
            setEditingVoucher(null);
            handleVoucherClose(false);
          } else {
            setIsVoucherOpen(true);
          }
        }}
        onSuccess={handleAnyFinancialMutationSuccess}
        initialPartyId={voucherPrefill.partyId}
        initialDirection={voucherPrefill.direction}
        initialInvoiceNo={voucherPrefill.invoiceNo}
        initialAmount={voucherPrefill.amount}
      />
      <RefundVoidForm
        open={isRefundOpen || Boolean(editingRefund)}
        editingRefund={editingRefund}
        onOpenChange={(open) => {
          if (!open) {
            setEditingRefund(null);
            handleModalClose(setIsRefundOpen)(false);
          } else {
            setIsRefundOpen(true);
          }
        }}
        onSuccess={handleAnyFinancialMutationSuccess}
      />
      <ExpenseFormModal
        open={isExpenseOpen || Boolean(editingExpense)}
        editingExpense={editingExpense}
        onOpenChange={(open) => {
          if (!open) {
            setEditingExpense(null);
            handleModalClose(setIsExpenseOpen)(false);
          } else {
            setIsExpenseOpen(true);
          }
        }}
        onSuccess={handleAnyFinancialMutationSuccess}
      />

      {/* Document Edit Audit History Panel */}
      <DocumentEditHistoryDialog
        open={Boolean(historyTarget)}
        onOpenChange={(open) => {
          if (!open) setHistoryTarget(null);
        }}
        documentType={historyTarget?.documentType || null}
        documentId={historyTarget?.documentId || null}
        documentNo={historyTarget?.documentNo || null}
      />

      {/* Global Search Deep-Link Quick View: Invoice */}
      <InvoiceQuickViewDialog
        invoice={inspectedInvoice}
        linkedRefunds={inspectedInvoice ? refundsByInvoiceId.get(String(inspectedInvoice.id)) || [] : []}
        onClose={() => setInspectedInvoice(null)}
      />

      {/* Global Search Deep-Link Quick View: Voucher */}
      <VoucherQuickViewDialog
        voucher={inspectedVoucher}
        onClose={() => setInspectedVoucher(null)}
      />

      {/* Receive Pending Vendor Refund */}
      <ReceiveVendorRefundDialog
        open={Boolean(receivingVendorRefund)}
        refund={receivingVendorRefund}
        onOpenChange={(open) => {
          if (!open) setReceivingVendorRefund(null);
        }}
        onSuccess={handleAnyFinancialMutationSuccess}
      />

      {/* Delete Refund Confirmation (Reverses all ledger & transaction entries) */}
      <AlertDialog
        open={Boolean(deletingRefund)}
        onOpenChange={(open) => {
          if (!open) {
            setDeletingRefund(null);
            setDeleteRefundReason("");
          }
        }}
      >
        <AlertDialogContent>
          <AlertDialogHeader>
            <AlertDialogTitle>Delete Refund & Reverse Ledger Entries?</AlertDialogTitle>
            <AlertDialogDescription>
              This will soft-delete{" "}
              <strong className="font-mono">
                {deletingRefund?.refund_no || deletingRefund?.id}
              </strong>
              , reverse all posted journal/bank/party entries, and restore the linked booking status.
            </AlertDialogDescription>
          </AlertDialogHeader>
          <div className="py-1">
            <Input
              id="delete-refund-reason"
              name="deleteRefundReason"
              aria-label="Reason for deleting refund"
              value={deleteRefundReason}
              onChange={(e) => setDeleteRefundReason(e.target.value)}
              placeholder="Reason for deletion (optional)"
              className="h-8 text-xs"
            />
          </div>
          <AlertDialogFooter>
            <AlertDialogCancel disabled={isDeletingRefund}>Cancel</AlertDialogCancel>
            <AlertDialogAction
              onClick={(e) => {
                e.preventDefault();
                handleConfirmDeleteRefund();
              }}
              disabled={isDeletingRefund}
              className="bg-red-600 hover:bg-red-700 text-white"
            >
              {isDeletingRefund ? "Reversing..." : "Delete & Reverse"}
            </AlertDialogAction>
          </AlertDialogFooter>
        </AlertDialogContent>
      </AlertDialog>

      {/* Agency Gmail Document Sender */}
      <SendDocumentEmailDialog
        payload={emailPayload}
        onClose={() => setEmailPayload(null)}
      />

      {/* Free WhatsApp PDF Share */}
      <ShareWhatsAppDialog
        payload={whatsappPayload}
        onClose={closeWhatsAppShare}
      />
    </div>
  );
}
