import React, { useState, useEffect, useCallback, useMemo, useRef } from "react";
import { Dialog, DialogContent, DialogTitle } from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { Label } from "@/components/ui/label";
import { Textarea } from "@/components/ui/textarea";
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from "@/components/ui/select";
import { Switch } from "@/components/ui/switch";
import { Badge } from "@/components/ui/badge";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import {
  Command,
  CommandEmpty,
  CommandGroup,
  CommandInput,
  CommandItem,
  CommandList,
} from "@/components/ui/command";
import { AgencyBankSelect } from "@/components/banks/AgencyBankSelect";
import { LockedDateField, getTodayDateString } from "@/components/ui/LockedDateField";
import { useFormKeyboardNav } from "@/hooks/useFormKeyboardNav";
import { useCurrentAgencyId } from "@/hooks/useCurrentAgencyId";
import { useAccounts } from "@/hooks/useUnifiedTransactions";
import { getAuthenticatedAgencyId } from "@/lib/agencyContext";
import { fetchAgencyBookingInvoices, fetchAgencyRefunds } from "@/lib/agencyQueries";
import {
  resolveAccountIdForPayment,
  refreshAffectedFinancialQueries,
} from "@/lib/accountingEngine";
import {
  buildRefundJournalPreview,
  computeBookingRefundSummary,
  validateRefundAgainstBooking,
} from "@/lib/refundUtils";
import { supabase } from "@/integrations/supabase/client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { toast } from "sonner";
import { CopyValue } from "@/components/ui/CopyValue";
import { DocumentNumberControl } from "@/components/ui/DocumentNumberControl";
import {
  createRequestId,
  rpcWithPreSqlFallback,
  runBackgroundTask,
} from "@/lib/atomicSave";
import { runUiAtomicSave } from "@/lib/atomicSaveUi";
import {
  RotateCcw,
  CheckCircle2,
  CalendarDays,
  Lock,
  AlertTriangle,
  ChevronsUpDown,
  Check,
  Scale,
} from "lucide-react";
import {
  hydrateRefundForEdit,
  evaluateRefundEdit,
  buildEditedRefundNotes,
  type RefundEditSnapshot,
} from "@/lib/documentEditHelpers";

interface RefundVoidFormProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  onSuccess?: () => void;
  editingRefund?: any | null;
}

interface MatchedBooking {
  id: string;
  invoiceNo?: string;
  clientName: string;
  partyId?: string;
  vendorId?: string;
  vendorName?: string;
  pnr?: string;
  ticketNo?: string;
  totalAmount: number;
  paidAmount: number;
  remainingRefundable: number;
  service?: string;
  raw?: any;
  sourceTable?: "booking_invoices" | "invoices" | "clients";
}

export const RefundVoidForm: React.FC<RefundVoidFormProps> = ({
  open,
  onOpenChange,
  onSuccess,
  editingRefund,
}) => {
  const queryClient = useQueryClient();
  const { data: currentAgencyId } = useCurrentAgencyId();
  const { accounts = [] } = useAccounts();

  const formRef = useRef<HTMLDivElement>(null);

  // Line 1: Date | Type | Original Booking Invoice * | Party
  const [refundDate, setRefundDate] = useState<string>(
    () => getTodayDateString()
  );
  const [actionType, setActionType] = useState<"refund" | "void">("refund");
  const [bookingPickerOpen, setBookingPickerOpen] = useState(false);
  const [invoiceSearch, setInvoiceSearch] = useState("");
  const [matchedBooking, setMatchedBooking] = useState<MatchedBooking | null>(null);
  const [partyName, setPartyName] = useState("");

  // Line 2: Client Refund / Void Charges | Supplier Refund | Deductions | Mode | Bank
  const [clientRefundAmount, setClientRefundAmount] = useState<string>("0");
  const [vendorRefundAmount, setVendorRefundAmount] = useState<string>("0");
  const [deductionsAmount, setDeductionsAmount] = useState<string>("0");
  const [paymentMode, setPaymentMode] = useState<"cash" | "bank">("cash");
  const [selectedBank, setSelectedBank] = useState<string>("");

  // Line 3: Reason | Notes | Pending Vendor Toggle | Edit Reason
  const [reason, setReason] = useState<string>("");
  const [notes, setNotes] = useState<string>("");
  const [pendingVendorRefund, setPendingVendorRefund] = useState<boolean>(true);
  const [editReason, setEditReason] = useState<string>("");
  const [preservedMetaTokens, setPreservedMetaTokens] = useState<string[]>([]);
  const [initialEditSnapshot, setInitialEditSnapshot] = useState<RefundEditSnapshot | null>(null);

  const isEditMode = Boolean(editingRefund?.id);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const isSubmittingRef = useRef<boolean>(false);
  const requestIdRef = useRef<string>(createRequestId());

  // Auto-generated sequence preview + optional manual override
  const [autoRecordNo, setAutoRecordNo] = useState<string>("Auto-assigned");
  const [isManualRecordNo, setIsManualRecordNo] = useState<boolean>(false);
  const [manualRecordNo, setManualRecordNo] = useState<string>("");

  const activeDocType = actionType === "void" ? "void" : "refund";

  // Generate sequence preview on open or actionType change
  const fetchNextNumber = useCallback(async () => {
    try {
      const { data, error } = await supabase.rpc("preview_next_number", {
        p_counter_type: actionType === "void" ? "void" : "refund",
      });
      if (!error && data) {
        setAutoRecordNo(String(data));
        return;
      }
    } catch { }
    setAutoRecordNo(`${actionType === "void" ? "VOID" : "RF"}-Auto`);
  }, [actionType]);

  useEffect(() => {
    if (!open) {
      setEditReason("");
      setInitialEditSnapshot(null);
      return;
    }

    requestIdRef.current = createRequestId();

    if (editingRefund?.id) {
      const hydrated = hydrateRefundForEdit(editingRefund);
      setRefundDate(String(editingRefund.refund_date || getTodayDateString()).slice(0, 10));
      setActionType(hydrated.actionType);
      const refMatch = String(editingRefund.notes || "").match(/Ref Invoice:\s*([^|]+)/);
      const partyMatch = String(editingRefund.notes || "").match(/Party:\s*([^|]+)/);
      setInvoiceSearch(
        String(editingRefund.invoice_search || refMatch?.[1]?.trim() || "")
      );
      setMatchedBooking(null);
      setPartyName(
        String(editingRefund.party_name || partyMatch?.[1]?.trim() || "Customer")
      );
      setClientRefundAmount(hydrated.clientRefundAmount);
      setVendorRefundAmount(hydrated.vendorRefundAmount);
      setDeductionsAmount(hydrated.deductionsAmount);
      setPaymentMode(
        String(editingRefund.payment_mode || "cash").toLowerCase() === "bank" ? "bank" : "cash"
      );
      setSelectedBank(String(editingRefund.bank_name || ""));
      setReason(hydrated.reason);
      setNotes(hydrated.notes);
      setPreservedMetaTokens(hydrated.preservedMetaTokens);
      setInitialEditSnapshot(hydrated.initialSnapshot);
      setEditReason("");
      setIsManualRecordNo(false);
      setManualRecordNo("");
      return;
    }

    setRefundDate(getTodayDateString());
    setActionType("refund");
    setInvoiceSearch("");
    setMatchedBooking(null);
    setPartyName("");
    setClientRefundAmount("0");
    setVendorRefundAmount("0");
    setDeductionsAmount("0");
    setPaymentMode("cash");
    setSelectedBank("");
    setReason("");
    setNotes("");
    setPendingVendorRefund(true);
    setPreservedMetaTokens([]);
    setInitialEditSnapshot(null);
    setEditReason("");
    setIsManualRecordNo(false);
    setManualRecordNo("");
  }, [open, editingRefund]);

  useEffect(() => {
    if (open && !editingRefund?.id) {
      fetchNextNumber();
    }
  }, [open, editingRefund?.id, actionType, fetchNextNumber]);

  // Fetch agency bookings & refunds for searchable booking picker + validation
  const { data: agencyBookings = [] } = useQuery({
    queryKey: ["booking_invoices", currentAgencyId],
    queryFn: async () => {
      const activeAgencyId = currentAgencyId || (await getAuthenticatedAgencyId());
      if (!activeAgencyId) return [];
      return fetchAgencyBookingInvoices(activeAgencyId);
    },
    enabled: open && !!currentAgencyId,
  });

  const { data: agencyRefunds = [], refetch: refetchRecentRefunds } = useQuery({
    queryKey: ["refunds", currentAgencyId],
    queryFn: async () => {
      const activeAgencyId = currentAgencyId || (await getAuthenticatedAgencyId());
      if (!activeAgencyId) return [];
      return fetchAgencyRefunds(activeAgencyId);
    },
    enabled: open && !!currentAgencyId,
  });

  const recentRefunds = useMemo(() => (agencyRefunds || []).slice(0, 5), [agencyRefunds]);

  const handleSelectBooking = useCallback(
    (inv: any) => {
      const summary = computeBookingRefundSummary(inv, agencyRefunds);
      const rawStatus = String(inv?.payment_status || inv?.status || "").toLowerCase().trim();
      if (
        inv?.is_void === true ||
        rawStatus === "void" ||
        rawStatus === "refunded" ||
        rawStatus === "cancelled"
      ) {
        toast.error(
          `Invoice ${inv.invoice_no || ""} is already ${rawStatus || "closed"} and cannot be refunded again.`
        );
        return;
      }
      if (actionType === "refund" && summary.remainingRefundable <= 0) {
        toast.error(
          summary.lockedReason || "No refundable paid balance remains on this booking."
        );
        return;
      }

      const clientName = inv.party?.name || inv.client_name || "Customer";
      const match: MatchedBooking = {
        id: inv.id,
        invoiceNo: inv.invoice_no,
        clientName,
        partyId: inv.party_id || undefined,
        vendorId: inv.vendor_id || undefined,
        vendorName: inv.vendor?.name || undefined,
        pnr: inv.pnr || undefined,
        ticketNo: inv.ticket_no || undefined,
        totalAmount: summary.totalAmount,
        paidAmount: summary.paidAmount,
        remainingRefundable: summary.remainingRefundable,
        service: inv.service || "Booking",
        raw: inv,
        sourceTable: "booking_invoices",
      };
      setMatchedBooking(match);
      setInvoiceSearch(inv.invoice_no || inv.pnr || inv.ticket_no || "");
      setPartyName(clientName);
      if (actionType === "refund") {
        setClientRefundAmount(String(summary.remainingRefundable));
      }
      setBookingPickerOpen(false);
    },
    [actionType, agencyRefunds]
  );

  const rawClientRefundNum = Number.parseFloat(clientRefundAmount);
  const rawVendorRefundNum = Number.parseFloat(vendorRefundAmount);
  const rawDeductionsNum = Number.parseFloat(deductionsAmount);
  const clientRefundNum = Number.isFinite(rawClientRefundNum) ? rawClientRefundNum : 0;
  const vendorRefundNum = Number.isFinite(rawVendorRefundNum) ? rawVendorRefundNum : 0;
  const deductionsNum = Number.isFinite(rawDeductionsNum) ? rawDeductionsNum : 0;
  const refundAmountChanged = Boolean(
    isEditMode &&
      initialEditSnapshot &&
      (clientRefundNum !== initialEditSnapshot.clientRefundAmount ||
        vendorRefundNum !== initialEditSnapshot.vendorRefundAmount ||
        deductionsNum !== initialEditSnapshot.deductionsAmount)
  );

  const journalPreview = useMemo(
    () =>
      buildRefundJournalPreview({
        actionType,
        clientRefund: clientRefundNum,
        serviceCharge: deductionsNum,
        vendorRefund: vendorRefundNum,
        pendingVendorRefund,
        bookingTotal: matchedBooking?.totalAmount || 0,
        paidAmount: matchedBooking?.paidAmount || 0,
        accountLabel:
          paymentMode === "bank" && selectedBank
            ? selectedBank
            : paymentMode === "bank"
              ? "Bank Account"
              : "Cash in Hand",
      }),
    [
      actionType,
      clientRefundNum,
      deductionsNum,
      vendorRefundNum,
      pendingVendorRefund,
      matchedBooking?.totalAmount,
      matchedBooking?.paidAmount,
      paymentMode,
      selectedBank,
    ]
  );

  const handleSave = async () => {
    if (isSubmittingRef.current || isSubmitting) return;

    if (typeof navigator !== "undefined" && !navigator.onLine) {
      toast.error("Network connection issue. You are offline, not saved.");
      return;
    }

    if (isEditMode && editingRefund && initialEditSnapshot) {
      const linkedBooking = editingRefund.booking_id
        ? agencyBookings.find((b: any) => b.id === editingRefund.booking_id)
        : null;
      const maxTotalReversed = linkedBooking
        ? computeBookingRefundSummary(linkedBooking, agencyRefunds, editingRefund.id)
            .remainingRefundable
        : null;

      const evaluation = evaluateRefundEdit(
        initialEditSnapshot,
        {
          clientRefundAmount: clientRefundNum,
          vendorRefundAmount: vendorRefundNum,
          deductionsAmount: deductionsNum,
          reason,
          notes,
        },
        actionType,
        editReason,
        maxTotalReversed
      );

      if (evaluation.noChanges) {
        toast.info("No changes were made.");
        onOpenChange(false);
        return;
      }

      if (!evaluation.ok) {
        toast.error(evaluation.error || "Please review your changes.");
        return;
      }

      const changed = new Set(evaluation.changedFields);
      const rebuiltNotes = buildEditedRefundNotes(
        notes,
        deductionsNum,
        preservedMetaTokens
      );

      await runUiAtomicSave({
        requestIdRef,
        isLockedRef: isSubmittingRef,
        setIsSubmitting,
        contextLabel: "RefundVoidForm.handleEditSave",
        fallbackErrorMessage: "Failed to update refund/void record. Please try again.",
        execute: async (requestId) => {
          const { data: rpcData, error: rpcErr } = await (supabase as any).rpc(
            "edit_refund_atomic",
            {
              p_refund_id: editingRefund.id,
              p_reason: editReason.trim(),
              p_refund_amount: changed.has("refund_amount") ? clientRefundNum : null,
              p_vendor_refund_amount: changed.has("vendor_refund_amount")
                ? vendorRefundNum
                : null,
              p_deductions: changed.has("deductions") ? deductionsNum : null,
              p_refund_reason: changed.has("reason") ? reason.trim() : null,
              p_notes:
                changed.has("notes") || changed.has("deductions")
                  ? rebuiltNotes || ""
                  : null,
              p_request_id: requestId,
            }
          );
          if (rpcErr) throw rpcErr;
          if (rpcData && rpcData.success === false) {
            throw new Error(rpcData.error || "Failed to update refund/void");
          }
          return rpcData;
        },
        onSuccess: (rpcData) => {
          onOpenChange(false);
          const displayNo =
            rpcData?.refund_no ||
            editingRefund.refund_no ||
            `REF-${String(editingRefund.id).slice(0, 6).toUpperCase()}`;
          toast.success(
            rpcData?.affected_ledger
              ? `${displayNo} updated & ledger corrected`
              : `${displayNo} updated`
          );

          runBackgroundTask("refund-void-post-edit", () => {
            refreshAffectedFinancialQueries(queryClient, "all", currentAgencyId);
            refetchRecentRefunds();
            if (onSuccess) onSuccess();
          });
        },
      });
      return;
    }

    const rawClientAmt = Number.parseFloat(clientRefundAmount);
    const rawDeductions = Number.parseFloat(deductionsAmount);
    const rawVendorRefAmt = Number.parseFloat(vendorRefundAmount);
    const clientAmt = Number.isFinite(rawClientAmt) ? rawClientAmt : 0;
    const deductions = Number.isFinite(rawDeductions) ? rawDeductions : 0;
    const vendorRefAmt = Number.isFinite(rawVendorRefAmt) ? rawVendorRefAmt : 0;

    const bookingValidation = validateRefundAgainstBooking({
      actionType,
      booking: matchedBooking?.raw || (matchedBooking ? {
        id: matchedBooking.id,
        invoice_no: matchedBooking.invoiceNo,
        client_amount: matchedBooking.totalAmount,
        paid_amount: matchedBooking.paidAmount,
      } : null),
      existingRefunds: agencyRefunds,
      clientRefund: clientAmt,
      serviceCharge: deductions,
      vendorRefund: vendorRefAmt,
    });

    if (!bookingValidation.ok) {
      toast.error(bookingValidation.error || "Please select a valid booking invoice.");
      return;
    }

    if (!reason.trim()) {
      toast.error(`Please provide a ${actionType === "void" ? "void" : "refund"} reason`);
      return;
    }

    if (actionType !== "void" && clientAmt > 0 && paymentMode === "bank" && !selectedBank) {
      toast.error("Please select a bank account");
      return;
    }

    if (isManualRecordNo) {
      const customNo = manualRecordNo.trim();
      if (!customNo) {
        toast.error("Please enter a custom refund/void number or switch back to Auto");
        return;
      }
    }

    const combinedNotes = [
      notes,
      paymentMode === "bank" && selectedBank ? `Bank: ${selectedBank}` : null,
      deductions > 0 ? `Service Charges/Deductions: PKR ${deductions}` : null,
      pendingVendorRefund && actionType === "refund" ? `Track as pending vendor refund: YES` : null,
      matchedBooking ? `Ref Invoice: ${matchedBooking.invoiceNo || matchedBooking.pnr}` : null,
      partyName ? `Party: ${partyName}` : null,
    ]
      .filter(Boolean)
      .join(" | ");

    const resolvedAccountId =
      actionType !== "void" && clientAmt > 0
        ? resolveAccountIdForPayment(accounts, paymentMode, selectedBank)
        : null;

    const legacyParams = {
      p_amount: actionType === "void" ? 0 : clientAmt,
      p_account_id: resolvedAccountId,
      p_party_id: matchedBooking?.partyId || null,
      p_party_type: "client",
      p_booking_id:
        matchedBooking?.sourceTable === "booking_invoices" ? matchedBooking.id : null,
      p_date: refundDate,
      p_method: paymentMode,
      p_reference_no: isManualRecordNo ? manualRecordNo.trim() : null,
      p_reason: reason.trim(),
      p_notes: combinedNotes || null,
      p_action_type: actionType,
      p_vendor_refund_amount: vendorRefAmt,
      p_deductions: actionType === "void" ? clientAmt : deductions,
      p_bank_name: paymentMode === "bank" ? selectedBank || null : null,
      p_party_name: partyName || null,
      p_invoice_search: invoiceSearch || null,
      p_void_invoice: actionType === "void" ? true : null,
      p_is_manual: isManualRecordNo,
    };

    await runUiAtomicSave({
      requestIdRef,
      isLockedRef: isSubmittingRef,
      setIsSubmitting,
      contextLabel: "RefundVoidForm.handleSave",
      fallbackErrorMessage: "Failed to process refund/void. Please try again.",
      execute: async (requestId) => {
        const data = await rpcWithPreSqlFallback(
          supabase as any,
          "record_refund",
          {
            ...legacyParams,
            p_request_id: requestId,
            p_pending_vendor_refund: actionType === "refund" ? pendingVendorRefund : false,
          },
          { legacyParams, isAutoMode: !isManualRecordNo }
        );
        if (data && data.success === false) {
          throw new Error(data.error || "Failed to record refund/void");
        }
        return data;
      },
      onSuccess: (rpcData) => {
        const assignedNo =
          rpcData?.refund_no || (isManualRecordNo ? manualRecordNo.trim() : autoRecordNo);
        const typeLabel = actionType === "void" ? "Void" : "Refund";

        // Close modal IMMEDIATELY on successful save
        onOpenChange(false);
        toast.success(`${typeLabel} ${assignedNo} saved`);

        // Clear fields cleanly & refresh affected queries in background
        setInvoiceSearch("");
        setMatchedBooking(null);
        setPartyName("");
        setClientRefundAmount("0");
        setVendorRefundAmount("0");
        setDeductionsAmount("0");
        setReason("");
        setNotes("");
        setIsManualRecordNo(false);
        setManualRecordNo("");

        runBackgroundTask("refund-void-post-save", () => {
          refreshAffectedFinancialQueries(queryClient, "refund", currentAgencyId);
          refetchRecentRefunds();
          fetchNextNumber();
          if (onSuccess) onSuccess();
        });
      },
    });
  };

  const isDirty = useMemo(() => {
    if (isEditMode && initialEditSnapshot) {
      const ev = evaluateRefundEdit(
        initialEditSnapshot,
        {
          clientRefundAmount: clientRefundNum,
          vendorRefundAmount: vendorRefundNum,
          deductionsAmount: deductionsNum,
          reason,
          notes,
        },
        actionType,
        editReason
      );
      return Boolean(editReason.trim() || !ev.noChanges);
    }
    return Boolean(
      invoiceSearch.trim() ||
      matchedBooking ||
      partyName.trim() ||
      (parseFloat(clientRefundAmount) || 0) > 0 ||
      (parseFloat(vendorRefundAmount) || 0) > 0 ||
      (parseFloat(deductionsAmount) || 0) > 0 ||
      reason.trim() ||
      notes.trim()
    );
  }, [
    isEditMode,
    initialEditSnapshot,
    clientRefundNum,
    vendorRefundNum,
    deductionsNum,
    actionType,
    editReason,
    invoiceSearch,
    matchedBooking,
    partyName,
    clientRefundAmount,
    vendorRefundAmount,
    deductionsAmount,
    reason,
    notes,
  ]);

  useFormKeyboardNav({
    containerRef: formRef,
    enabled: open,
    isDirty,
    onSave: handleSave,
    onCancel: () => onOpenChange(false),
  });

  const lockedRefundNumber =
    editingRefund?.refund_no ||
    editingRefund?.reference_no ||
    (editingRefund?.id ? `REF-${String(editingRefund.id).slice(0, 6).toUpperCase()}` : "");

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="w-[96vw] max-w-5xl max-h-[92vh] flex flex-col overflow-hidden p-0 gap-0 bg-background border rounded-xl shadow-2xl">
        {/* HEADER: Title, Auto/Manual Refund # badge, Close (X) */}
        <div className="px-4 sm:px-5 pr-10 py-2.5 border-b flex flex-wrap items-center justify-between gap-2 shrink-0 bg-white dark:bg-slate-900">
          <DialogTitle className="text-base font-bold text-slate-900 dark:text-slate-100 flex items-center gap-2">
            <RotateCcw className="w-4 h-4 text-purple-600 shrink-0" />
            {isEditMode ? "Edit Refund / Void" : "Process Refund / Void"}
          </DialogTitle>

          {isEditMode && editingRefund ? (
            <div className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-md bg-slate-100 dark:bg-slate-800 border text-xs font-mono font-bold text-purple-600 dark:text-purple-400">
              <Lock className="w-3 h-3 text-amber-600 shrink-0" />
              <span>{actionType === "void" ? "Void #:" : "Refund #:"} {lockedRefundNumber}</span>
            </div>
          ) : (
            <DocumentNumberControl
              label={actionType === "void" ? "Void #:" : "Refund #:"}
              docType={activeDocType}
              previewNumber={autoRecordNo}
              isManual={isManualRecordNo}
              manualValue={manualRecordNo}
              onManualModeChange={setIsManualRecordNo}
              onManualValueChange={setManualRecordNo}
              accentClassName={
                actionType === "void"
                  ? "text-red-600 dark:text-red-400"
                  : "text-purple-600 dark:text-purple-400"
              }
            />
          )}
        </div>

        {/* BODY + FOOTER wrapped for keyboard navigation */}
        <div ref={formRef} className="flex flex-col flex-1 min-h-0 overflow-hidden">
          <div className="flex-1 min-h-0 overflow-y-auto px-4 md:px-5 py-3 space-y-2.5">
            {/* LINE 1: Date | Type | Original Invoice / PNR / Ticket No * | Party */}
            <div className="grid grid-cols-1 sm:grid-cols-4 lg:grid-cols-12 gap-2 items-start">
              {/* Date (Locked to System Date or Original Entry Date) */}
              <div className="lg:col-span-2">
                <LockedDateField
                  label="Date"
                  value={refundDate}
                  lockedDate={isEditMode ? refundDate : undefined}
                  onChange={isEditMode ? undefined : setRefundDate}
                  helperText={
                    isEditMode
                      ? "Original entry date is locked"
                      : "Locked to current system date for audit integrity"
                  }
                  required
                />
              </div>

              {/* Type: DROPDOWN styled like Service Type (Locked in Edit mode) */}
              <div className="lg:col-span-2 space-y-1">
                <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  <span>Type <span className="text-red-500">*</span></span>
                  {isEditMode && <Lock className="w-2.5 h-2.5 text-amber-600" />}
                </Label>
                <Select
                  value={actionType}
                  onValueChange={(val: any) => setActionType(val)}
                  disabled={isEditMode}
                >
                  <SelectTrigger className="h-8 text-xs">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="refund">Refund</SelectItem>
                    <SelectItem value="void">Void</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Original Booking Invoice * (Searchable Dropdown) */}
              <div className="lg:col-span-5 space-y-1">
                <Label htmlFor="refund-booking-select" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  <span>Original Booking Invoice <span className="text-red-500">*</span></span>
                  {isEditMode && <Lock className="w-2.5 h-2.5 text-amber-600" />}
                </Label>
                {isEditMode ? (
                  <Input
                    id="refund-booking-select"
                    name="refundBookingNo"
                    value={invoiceSearch || "—"}
                    readOnly
                    tabIndex={-1}
                    className="h-8 text-xs font-mono uppercase bg-slate-100 dark:bg-slate-800 cursor-not-allowed"
                  />
                ) : (
                  <Popover open={bookingPickerOpen} onOpenChange={setBookingPickerOpen}>
                    <PopoverTrigger asChild>
                      <Button
                        id="refund-booking-select"
                        type="button"
                        variant="outline"
                        role="combobox"
                        aria-expanded={bookingPickerOpen}
                        className="w-full h-8 justify-between text-xs font-normal px-2.5 bg-background"
                      >
                        <span className="truncate font-mono">
                          {matchedBooking
                            ? `${matchedBooking.invoiceNo || matchedBooking.pnr} — ${matchedBooking.clientName}`
                            : "Select invoice #, ticket, PNR, or party..."}
                        </span>
                        <ChevronsUpDown className="ml-2 h-3.5 w-3.5 shrink-0 opacity-50" />
                      </Button>
                    </PopoverTrigger>
                    <PopoverContent className="w-[460px] max-w-[92vw] p-0" align="start">
                      <Command>
                        <CommandInput
                          placeholder="Search invoice #, ticket, PNR, or party name..."
                          className="h-9 text-xs"
                        />
                        <CommandList className="max-h-64">
                          <CommandEmpty className="py-4 text-center text-xs text-muted-foreground">
                            No matching booking invoices found.
                          </CommandEmpty>
                          <CommandGroup>
                            {agencyBookings.map((inv: any) => {
                              const summary = computeBookingRefundSummary(inv, agencyRefunds);
                              const cName = inv.party?.name || inv.client_name || "Customer";
                              const searchValue = [
                                inv.invoice_no,
                                inv.ticket_no,
                                inv.pnr,
                                cName,
                                inv.service,
                              ]
                                .filter(Boolean)
                                .join(" ");
                              const isSelected = matchedBooking?.id === inv.id;

                              return (
                                <CommandItem
                                  key={inv.id}
                                  value={searchValue}
                                  onSelect={() => handleSelectBooking(inv)}
                                  className={`flex items-center justify-between gap-2 text-xs py-2 cursor-pointer ${
                                    summary.isFullyLocked ? "opacity-60" : ""
                                  }`}
                                >
                                  <div className="min-w-0 flex-1">
                                    <div className="flex items-center gap-1.5">
                                      <Check
                                        className={`h-3.5 w-3.5 shrink-0 ${
                                          isSelected ? "opacity-100 text-purple-600" : "opacity-0"
                                        }`}
                                      />
                                      <span className="font-mono font-bold text-foreground">
                                        {inv.invoice_no}
                                      </span>
                                      <span className="font-medium truncate">{cName}</span>
                                    </div>
                                    <div className="pl-5 text-[10px] text-muted-foreground font-mono truncate">
                                      {[
                                        inv.ticket_no ? `Tkt: ${inv.ticket_no}` : null,
                                        inv.pnr ? `PNR: ${inv.pnr}` : null,
                                        `Paid: PKR ${summary.paidAmount.toLocaleString()}`,
                                        !summary.isFullyLocked
                                          ? `Avail: PKR ${summary.remainingRefundable.toLocaleString()}`
                                          : null,
                                      ]
                                        .filter(Boolean)
                                        .join(" • ")}
                                    </div>
                                  </div>
                                  {summary.isFullyLocked && (
                                    <Badge variant="outline" className="text-[9px] shrink-0">
                                      {inv.payment_status === "refunded"
                                        ? "Refunded"
                                        : inv.is_void || inv.payment_status === "void"
                                          ? "Void"
                                          : summary.paidAmount <= 0
                                            ? "Unpaid"
                                            : "Maxed"}
                                    </Badge>
                                  )}
                                </CommandItem>
                              );
                            })}
                          </CommandGroup>
                        </CommandList>
                      </Command>
                    </PopoverContent>
                  </Popover>
                )}
              </div>

              {/* Party (auto-filled, read-only) */}
              <div className="lg:col-span-3 space-y-1">
                <Label htmlFor="refund-party-name" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  <span>Party Name</span>
                  {isEditMode && <Lock className="w-2.5 h-2.5 text-amber-600" />}
                </Label>
                <Input
                  id="refund-party-name"
                  name="refundPartyName"
                  value={partyName || (matchedBooking ? matchedBooking.clientName : "")}
                  readOnly
                  tabIndex={-1}
                  placeholder="Auto-filled from booking"
                  className="h-8 text-xs bg-slate-100 dark:bg-slate-800 text-slate-800 dark:text-slate-200 cursor-not-allowed font-medium"
                />
              </div>
            </div>

            {/* Matched booking brief preview */}
            {!isEditMode && matchedBooking && (
              <div className="p-2 bg-purple-50/60 dark:bg-purple-950/30 border border-purple-200 dark:border-purple-800/50 rounded flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-1.5">
                  <CheckCircle2 className="w-3.5 h-3.5 text-purple-600" />
                  <span className="font-bold text-purple-900 dark:text-purple-200">
                    {matchedBooking.clientName}
                  </span>
                  <Badge variant="outline" className="text-[10px] font-mono">
                    {matchedBooking.invoiceNo || matchedBooking.pnr}
                  </Badge>
                  {matchedBooking.ticketNo && (
                    <span className="text-muted-foreground text-[10px] font-mono">• Tkt: {matchedBooking.ticketNo}</span>
                  )}
                  {matchedBooking.pnr && (
                    <span className="text-muted-foreground text-[10px] font-mono">• PNR: {matchedBooking.pnr}</span>
                  )}
                </div>
                <div className="flex items-center gap-3 font-mono text-[11px]">
                  <span>Sale: <strong>PKR {matchedBooking.totalAmount.toLocaleString()}</strong></span>
                  <span>Paid: <strong className="text-teal-600">PKR {matchedBooking.paidAmount.toLocaleString()}</strong></span>
                  <span>Remaining: <strong className="text-purple-700 dark:text-purple-300">PKR {matchedBooking.remainingRefundable.toLocaleString()}</strong></span>
                </div>
              </div>
            )}

            {/* LINE 2: Client Refund / Void Charges | Supplier Refund | Deductions | Mode | Bank */}
            <div className="grid grid-cols-1 sm:grid-cols-4 lg:grid-cols-12 gap-2 items-end">
              <div className={actionType === "void" ? "lg:col-span-6" : paymentMode === "bank" ? "lg:col-span-3" : "lg:col-span-3"}>
                <Label htmlFor="refund-client-amount" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                  {actionType === "void" ? "Void Charges (PKR)" : (
                    <>
                      Client Refund (PKR) <span className="text-red-500">*</span>
                    </>
                  )}
                </Label>
                <Input
                  id="refund-client-amount"
                  name="clientRefundAmount"
                  type="number"
                  value={clientRefundAmount}
                  onChange={(e) => setClientRefundAmount(e.target.value)}
                  placeholder="0"
                  className="h-8 text-xs font-mono font-bold text-right mt-0.5"
                  required={actionType === "refund"}
                  data-required-positive={actionType === "refund" ? "true" : undefined}
                  data-required-message="Client refund amount must be greater than zero"
                />
              </div>

              {/* If Type != Void, show Supplier Refund and Service Charge */}
              {actionType !== "void" && (
                <>
                  <div className={paymentMode === "bank" ? "lg:col-span-2" : "lg:col-span-3"}>
                    <Label htmlFor="refund-vendor-amount" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Vendor Refund (PKR)
                    </Label>
                    <Input
                      id="refund-vendor-amount"
                      name="vendorRefundAmount"
                      type="number"
                      value={vendorRefundAmount}
                      onChange={(e) => setVendorRefundAmount(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono text-right mt-0.5"
                    />
                  </div>

                  <div className={paymentMode === "bank" ? "lg:col-span-2" : "lg:col-span-3"}>
                    <Label htmlFor="refund-service-charge" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                      Service Charge (PKR)
                    </Label>
                    <Input
                      id="refund-service-charge"
                      name="serviceCharge"
                      type="number"
                      value={deductionsAmount}
                      onChange={(e) => setDeductionsAmount(e.target.value)}
                      placeholder="0"
                      className="h-8 text-xs font-mono text-right mt-0.5"
                    />
                  </div>
                </>
              )}

              {/* Mode (locked in Edit mode) */}
              <div className={actionType === "void" ? "lg:col-span-6" : paymentMode === "bank" ? "lg:col-span-2" : "lg:col-span-3"}>
                <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                  <span>{actionType === "void" ? "Void Mode" : "Refund Mode"}</span>
                  {isEditMode && <Lock className="w-2.5 h-2.5 text-amber-600" />}
                </Label>
                <Select
                  value={paymentMode}
                  onValueChange={(val: any) => setPaymentMode(val)}
                  disabled={isEditMode}
                >
                  <SelectTrigger className="h-8 text-xs mt-0.5">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value="cash">Cash in Hand</SelectItem>
                    <SelectItem value="bank">Bank Account</SelectItem>
                  </SelectContent>
                </Select>
              </div>

              {/* Bank Dropdown */}
              {paymentMode === "bank" && (
                <div className={actionType === "void" ? "lg:col-span-12" : "lg:col-span-3"}>
                  {isEditMode ? (
                    <div className="space-y-1">
                      <Label className="text-[11px] font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1">
                        <span>Bank Account</span>
                        <Lock className="w-2.5 h-2.5 text-amber-600" />
                      </Label>
                      <Input
                        value={selectedBank || "Bank Account"}
                        readOnly
                        tabIndex={-1}
                        className="h-8 text-xs bg-slate-100 dark:bg-slate-800 cursor-not-allowed"
                      />
                    </div>
                  ) : (
                    <AgencyBankSelect
                      value={selectedBank}
                      onChange={setSelectedBank}
                      label="Bank Account"
                      required={true}
                    />
                  )}
                </div>
              )}
            </div>

            {refundAmountChanged && (
              <div className="rounded-md border border-amber-300 bg-amber-50 dark:bg-amber-950/30 dark:border-amber-800 px-3 py-1.5 text-xs text-amber-800 dark:text-amber-300 flex items-center gap-2">
                <AlertTriangle className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Refund amount changed — the original ledger entry will be reversed and a corrected entry will be posted automatically, updating cash/bank balances, party dues, and reports.
                </span>
              </div>
            )}

            {/* LINE 3: Refund Reason * | Notes / Deductions Breakdown | Pending Vendor or Reason for Edit */}
            <div className="space-y-2 pt-1 border-t">
              <div className="grid grid-cols-1 md:grid-cols-12 gap-2 items-end">
                {/* Refund / Void Reason * */}
                <div className="md:col-span-5">
                  <Label htmlFor="refund-reason" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    {actionType === "void" ? "Void Reason" : "Refund Reason"} <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    id="refund-reason"
                    name="refundReason"
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                    placeholder={
                      actionType === "void"
                        ? "e.g. Cancelled before ticket issuance"
                        : "e.g. Flight cancellation, medical emergency, visa refusal"
                    }
                    className="h-8 text-xs mt-0.5"
                    required
                  />
                </div>

                {/* Notes / Deductions Breakdown */}
                <div className={isEditMode || actionType === "void" ? "md:col-span-7" : "md:col-span-5"}>
                  <Label htmlFor="refund-notes" className="text-[11px] font-semibold text-slate-700 dark:text-slate-300">
                    Notes / Breakdown
                  </Label>
                  <Textarea
                    id="refund-notes"
                    name="refundNotes"
                    value={notes}
                    onChange={(e) => setNotes(e.target.value)}
                    placeholder="Airline penalty, service fee, vendor claim reference..."
                    className="w-full min-h-[32px] h-8 max-h-[80px] text-xs resize-y mt-0.5 py-1.5 leading-snug"
                  />
                </div>

                {/* Track as Pending Refund from Vendor (Create mode only) */}
                {!isEditMode && actionType === "refund" && (
                  <div
                    className="md:col-span-2 flex items-center justify-between h-8 px-2 bg-background border rounded-md mt-0.5"
                    title="Flag this in Accounts as awaiting supplier refund recovery"
                  >
                    <Label className="text-[10px] font-medium text-slate-700 dark:text-slate-300 cursor-pointer truncate mr-1">
                      Pending Vendor
                    </Label>
                    <Switch
                      checked={pendingVendorRefund}
                      onCheckedChange={setPendingVendorRefund}
                      className="scale-75 origin-right"
                    />
                  </div>
                )}
              </div>

              {isEditMode && (
                <div>
                  <Label className="text-[11px] font-semibold text-amber-800 dark:text-amber-300">
                    Reason for Edit (Audit Trail) <span className="text-red-500">*</span>
                  </Label>
                  <Input
                    value={editReason}
                    onChange={(e) => setEditReason(e.target.value)}
                    placeholder="e.g. Airline waived penalty and increased client refund..."
                    required
                    data-required-message="Please enter a reason for this edit"
                    className="h-8 text-xs mt-0.5 border-amber-300 dark:border-amber-800 focus-visible:ring-amber-500"
                  />
                </div>
              )}
            </div>

            {/* Live Double-Entry Preview */}
            {!isEditMode && journalPreview.lines.length > 0 && (
              <div className="rounded-lg border border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-900/50 p-2.5 text-[11px] space-y-1.5">
                <div className="flex items-center justify-between">
                  <span className="font-semibold text-slate-700 dark:text-slate-300 flex items-center gap-1.5">
                    <Scale className="w-3.5 h-3.5 text-teal-600" />
                    Double-Entry Ledger Preview
                  </span>
                  <Badge variant="outline" className="text-[10px] font-mono border-teal-300 text-teal-700 dark:text-teal-300">
                    DR PKR {journalPreview.totalDebits.toLocaleString()} = CR PKR {journalPreview.totalCredits.toLocaleString()}
                  </Badge>
                </div>
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-1.5">
                  {journalPreview.lines.map((line, i) => (
                    <div key={i} className="flex items-center justify-between px-2 py-1 rounded bg-background border text-[10px] font-mono">
                      <span className={line.side === "DR" ? "text-amber-700 dark:text-amber-400 font-bold" : "text-teal-700 dark:text-teal-400 font-bold"}>
                        {line.side} {line.account}
                      </span>
                      <span>PKR {line.amount.toLocaleString()}</span>
                    </div>
                  ))}
                </div>
              </div>
            )}

            {/* COMPACT SHEET BELOW FORM: Recent Recorded Refunds & Voids (Create mode only) */}
            {!isEditMode && (
            <div className="pt-2 border-t space-y-1.5">
              <div className="flex flex-wrap items-center justify-between gap-1">
                <div className="flex items-center gap-1.5">
                  <CalendarDays className="w-3.5 h-3.5 text-slate-500" />
                  <span className="text-[11px] font-bold text-slate-800 dark:text-slate-200 uppercase tracking-wider">
                    Recent Recorded Refunds & Voids
                  </span>
                  <Badge variant="secondary" className="text-[9px] h-4 px-1.5">
                    {recentRefunds.length} entries
                  </Badge>
                </div>
                <span className="text-[10px] text-muted-foreground">
                  Newly saved entries appear here immediately
                </span>
              </div>

              <div className="md:hidden space-y-2 max-h-[200px] overflow-y-auto">
                {recentRefunds.length === 0 ? (
                  <div className="p-3 text-center text-muted-foreground text-xs rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900">
                    No records yet. Save an entry above to see it here.
                  </div>
                ) : (
                  recentRefunds.map((r: any, idx: number) => {
                    const rNo = r.refund_no || r.reference_no || `REF-${idx + 1}`;
                    const matchParty = r.notes?.match(/Party:\s*([^|]+)/);
                    const pName = matchParty ? matchParty[1].trim() : "Customer";
                    const matchInv = r.notes?.match(/Ref Invoice:\s*([^|]+)/);
                    const invPnr = matchInv ? matchInv[1].trim() : r.invoice_no || "—";
                    const amt = Number(r.refund_amount) || 0;

                    return (
                      <div key={r.id || idx} className="p-2.5 rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 space-y-1.5 text-xs select-text">
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="font-mono font-bold text-slate-800 dark:text-slate-200">
                              <CopyValue value={rNo} label="refund number" />
                            </div>
                            <div className="text-[11px] font-medium text-slate-700 dark:text-slate-300 truncate">
                              <CopyValue value={pName} label="party name" />
                            </div>
                          </div>
                          <div className="font-mono font-bold text-right text-purple-600 dark:text-purple-400 shrink-0">
                            <CopyValue value={amt} isAmount={true} displayValue={`PKR ${amt.toLocaleString()}`} label="amount" />
                          </div>
                        </div>
                        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 text-[11px] text-slate-500 border-t border-slate-100 dark:border-slate-800 pt-1">
                          <span className="font-mono">{r.refund_date || "—"}</span>
                          <span className="font-mono">{invPnr !== "—" ? <CopyValue value={invPnr} label="invoice or PNR" /> : "—"}</span>
                          <span className="uppercase">{r.payment_mode || "CASH"}</span>
                        </div>
                      </div>
                    );
                  })
                )}
              </div>

              <div className="hidden md:block rounded border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 max-h-[140px] overflow-y-auto">
                <table className="w-full text-xs text-left">
                  <thead className="sticky top-0 bg-slate-100/90 dark:bg-slate-800/90 text-slate-600 dark:text-slate-400 font-semibold border-b text-[11px]">
                    <tr>
                      <th className="py-1.5 px-2.5">Date</th>
                      <th className="py-1.5 px-2.5">Refund No</th>
                      <th className="py-1.5 px-2.5">Invoice / PNR</th>
                      <th className="py-1.5 px-2.5">Party</th>
                      <th className="py-1.5 px-2.5">Mode</th>
                      <th className="py-1.5 px-2.5 text-right">Amount</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800 text-[11px]">
                    {recentRefunds.length === 0 ? (
                      <tr>
                        <td colSpan={6} className="py-3 text-center text-muted-foreground text-xs">
                          No records yet. Save an entry above to see it here.
                        </td>
                      </tr>
                    ) : (
                      recentRefunds.map((r: any, idx: number) => {
                        const rNo = r.refund_no || r.reference_no || `REF-${idx + 1}`;
                        const matchParty = r.notes?.match(/Party:\s*([^|]+)/);
                        const pName = matchParty ? matchParty[1].trim() : "Customer";
                        const matchInv = r.notes?.match(/Ref Invoice:\s*([^|]+)/);
                        const invPnr = matchInv ? matchInv[1].trim() : r.invoice_no || "—";
                        const amt = Number(r.refund_amount) || 0;

                        return (
                          <tr key={r.id || idx} className="hover:bg-slate-50/60 dark:hover:bg-slate-800/40 select-text">
                            <td className="py-1.5 px-2.5 font-mono text-slate-600 dark:text-slate-300">
                              {r.refund_date || "—"}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-slate-800 dark:text-slate-200">
                              <CopyValue value={rNo} label="refund number" />
                            </td>
                            <td className="py-1.5 px-2.5 font-mono text-slate-600 dark:text-slate-400">
                              {invPnr !== "—" ? <CopyValue value={invPnr} label="invoice or PNR" /> : "—"}
                            </td>
                            <td className="py-1.5 px-2.5 font-medium text-slate-800 dark:text-slate-100 truncate max-w-[150px]">
                              <CopyValue value={pName} label="party name" />
                            </td>
                            <td className="py-1.5 px-2.5 uppercase text-slate-600 dark:text-slate-400">
                              {r.payment_mode || "CASH"}
                            </td>
                            <td className="py-1.5 px-2.5 font-mono font-bold text-right text-purple-600 dark:text-purple-400">
                              <CopyValue value={amt} isAmount={true} displayValue={`PKR ${amt.toLocaleString()}`} label="amount" />
                            </td>
                          </tr>
                        );
                      })
                    )}
                  </tbody>
                </table>
              </div>
            </div>
            )}
          </div>

          {/* FOOTER: Only Cancel and Record Void / Record Refund / Save Changes */}
          <div className="px-4 md:px-5 py-2.5 border-t bg-gray-50 dark:bg-slate-900/60 flex flex-col-reverse sm:flex-row items-stretch sm:items-center justify-end gap-2.5 shrink-0">
            <Button
              type="button"
              variant="outline"
              size="sm"
              tabIndex={-1}
              onClick={() => onOpenChange(false)}
              className="h-8 text-xs cursor-pointer w-full sm:w-auto"
            >
              Cancel
            </Button>
            <Button
              type="button"
              size="sm"
              data-save-button="true"
              disabled={isSubmitting}
              onClick={handleSave}
              className={`h-8 text-xs text-white cursor-pointer w-full sm:w-auto min-w-[120px] ${actionType === "void"
                ? "bg-red-600 hover:bg-red-700"
                : "bg-purple-600 hover:bg-purple-700"
                }`}
            >
              {isSubmitting
                ? "Saving..."
                : isEditMode
                  ? "Save Changes"
                  : actionType === "void"
                    ? "Record Void"
                    : "Record Refund"}
            </Button>
          </div>
        </div>
      </DialogContent>
    </Dialog>
  );
};
