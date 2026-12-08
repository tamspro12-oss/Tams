import { getKarachiYmd } from "@/lib/karachiTime";

export interface RefundBookingSummary {
  totalAmount: number;
  paidAmount: number;
  alreadyReversed: number;
  remainingRefundable: number;
  isFullyLocked: boolean;
  lockedReason: string | null;
}

export interface RefundJournalLine {
  side: "DR" | "CR";
  account: string;
  amount: number;
  detail?: string;
}

export interface RefundJournalPreview {
  lines: RefundJournalLine[];
  totalDebits: number;
  totalCredits: number;
  isBalanced: boolean;
}

export function isRefundDeleted(r: any): boolean {
  return Boolean(r?.is_deleted);
}

export function getRefundClientAmount(r: any): number {
  return Math.max(0, Number(r?.client_refund_amount ?? r?.refund_amount ?? r?.amount) || 0);
}

export function getRefundServiceCharge(r: any): number {
  return Math.max(0, Number(r?.deductions) || 0);
}

export function getRefundVendorAmount(r: any): number {
  return Math.max(0, Number(r?.vendor_refund_amount) || 0);
}

export function isVendorRefundPending(r: any): boolean {
  if (!r || isRefundDeleted(r)) return false;
  const vendorAmt = getRefundVendorAmount(r);
  if (vendorAmt <= 0) return false;
  const status = String(r.vendor_refund_status || "").toLowerCase().trim();
  if (status === "received") return false;
  if (status === "pending") return true;
  if (r.pending_vendor_refund === true) return true;
  return String(r.notes || "").toLowerCase().includes("track as pending vendor refund: yes");
}

export function isVendorRefundReceived(r: any): boolean {
  if (!r || isRefundDeleted(r)) return false;
  return getRefundVendorAmount(r) > 0 && !isVendorRefundPending(r);
}

export function normalizeInvoiceKey(val?: string | null): string {
  return String(val || "").trim().toUpperCase();
}

export function extractRefundInvoiceRef(r: any): string {
  if (!r) return "";
  if (r.invoice_no && String(r.invoice_no).trim()) {
    return String(r.invoice_no).trim();
  }
  if (r.invoice_search && String(r.invoice_search).trim()) {
    return String(r.invoice_search).trim();
  }
  const match = String(r.notes || "").match(/Ref Invoice:\s*([^|]+)/i);
  if (match && match[1]) {
    return match[1].trim();
  }
  return "";
}

/**
 * Links every non-deleted refund to its booking invoice by exact booking_id,
 * or by normalized invoice_no fallback when booking_id is null (legacy refunds).
 */
export function indexRefundsByInvoice(
  invoices: any[] = [],
  refunds: any[] = []
): Map<string, any[]> {
  const map = new Map<string, any[]>();
  const idByInvoiceNo = new Map<string, string>();

  for (const inv of invoices || []) {
    if (!inv?.id) continue;
    const key = normalizeInvoiceKey(inv.invoice_no || inv.invoice_number);
    if (key && !idByInvoiceNo.has(key)) {
      idByInvoiceNo.set(key, String(inv.id));
    }
  }

  for (const r of refunds || []) {
    if (!r || isRefundDeleted(r)) continue;
    let targetId = r.booking_id ? String(r.booking_id) : "";
    if (!targetId) {
      const refKey = normalizeInvoiceKey(extractRefundInvoiceRef(r));
      if (refKey) {
        targetId = idByInvoiceNo.get(refKey) || "";
      }
    }
    if (!targetId) continue;
    const list = map.get(targetId) || [];
    list.push(r);
    map.set(targetId, list);
  }

  return map;
}

export function computeBookingRefundSummary(
  booking: any,
  refunds: any[] = [],
  excludeRefundId?: string | null
): RefundBookingSummary {
  const totalAmount = Math.max(0, Number(booking?.client_amount ?? booking?.selling_price) || 0);
  const paidAmount = Math.max(0, Number(booking?.paid_amount ?? booking?.amount_paid) || 0);
  const status = String(booking?.payment_status || booking?.status || "").toLowerCase().trim();
  const isVoidFlag = booking?.is_void === true;

  const alreadyReversed = (refunds || [])
    .filter((r) => {
      if (!r || isRefundDeleted(r)) return false;
      if (excludeRefundId && r.id === excludeRefundId) return false;
      if (r.booking_id && booking?.id) return r.booking_id === booking.id;
      const invKey = normalizeInvoiceKey(booking?.invoice_no || booking?.invoice_number);
      const refKey = normalizeInvoiceKey(extractRefundInvoiceRef(r));
      return Boolean(invKey && refKey && invKey === refKey);
    })
    .reduce(
      (sum, r) => sum + getRefundClientAmount(r) + getRefundServiceCharge(r),
      0
    );

  const remainingRefundable = Math.max(0, paidAmount - alreadyReversed);
  const isFullyLocked =
    isVoidFlag ||
    status === "void" ||
    status === "refunded" ||
    status === "cancelled" ||
    (paidAmount > 0 && remainingRefundable <= 0);

  let lockedReason: string | null = null;
  if (isVoidFlag || status === "void") {
    lockedReason = "Already voided";
  } else if (status === "refunded") {
    lockedReason = "Already fully refunded";
  } else if (status === "cancelled") {
    lockedReason = "Booking cancelled";
  } else if (paidAmount <= 0) {
    lockedReason = "No payment received yet (Paid: PKR 0)";
  } else if (remainingRefundable <= 0) {
    lockedReason = "Full paid amount already refunded";
  }

  return {
    totalAmount,
    paidAmount,
    alreadyReversed,
    remainingRefundable,
    isFullyLocked,
    lockedReason,
  };
}

export function validateRefundAgainstBooking(params: {
  actionType: "refund" | "void";
  booking: any | null;
  existingRefunds: any[];
  clientRefund: number;
  serviceCharge: number;
  vendorRefund: number;
  excludeRefundId?: string | null;
}): { ok: boolean; error?: string; summary?: RefundBookingSummary } {
  const {
    actionType,
    booking,
    existingRefunds,
    clientRefund,
    serviceCharge,
    vendorRefund,
    excludeRefundId,
  } = params;

  if (!booking?.id) {
    return { ok: false, error: "Please select an original booking invoice." };
  }

  if (clientRefund < 0 || serviceCharge < 0 || vendorRefund < 0) {
    return { ok: false, error: "Amounts cannot be negative." };
  }

  const summary = computeBookingRefundSummary(booking, existingRefunds, excludeRefundId);
  const rawStatus = String(booking?.payment_status || booking?.status || "").toLowerCase().trim();

  if (
    !excludeRefundId &&
    (booking?.is_void === true ||
      rawStatus === "void" ||
      rawStatus === "refunded" ||
      rawStatus === "cancelled")
  ) {
    return {
      ok: false,
      error: `Booking ${booking.invoice_no || ""} is already ${rawStatus || "closed"} and cannot be refunded again.`,
      summary,
    };
  }

  if (actionType === "refund") {
    if (clientRefund <= 0) {
      return { ok: false, error: "Client refund amount must be greater than zero.", summary };
    }
    if (summary.paidAmount <= 0) {
      return {
        ok: false,
        error: "Cannot refund a booking with PKR 0 paid. Record a Void instead or record client payment first.",
        summary,
      };
    }
    if (clientRefund > summary.remainingRefundable) {
      return {
        ok: false,
        error: `Refund amount (PKR ${clientRefund.toLocaleString()}) cannot exceed remaining amount paid (PKR ${summary.remainingRefundable.toLocaleString()}).`,
        summary,
      };
    }
    if (clientRefund + serviceCharge > summary.remainingRefundable) {
      return {
        ok: false,
        error: `Refund + Service Charge (PKR ${(clientRefund + serviceCharge).toLocaleString()}) cannot exceed remaining amount paid (PKR ${summary.remainingRefundable.toLocaleString()}).`,
        summary,
      };
    }
  }

  const preview = buildRefundJournalPreview({
    actionType,
    clientRefund,
    serviceCharge,
    vendorRefund,
    pendingVendorRefund: false,
    bookingTotal: summary.totalAmount,
    paidAmount: summary.paidAmount,
  });
  if (!preview.isBalanced) {
    return {
      ok: false,
      error: "Refund double-entry journal is not balanced.",
      summary,
    };
  }

  return { ok: true, summary };
}

export function buildRefundJournalPreview(params: {
  actionType: "refund" | "void";
  clientRefund: number;
  serviceCharge: number;
  vendorRefund: number;
  pendingVendorRefund: boolean;
  bookingTotal?: number;
  paidAmount?: number;
  accountLabel?: string;
}): RefundJournalPreview {
  const {
    actionType,
    clientRefund,
    serviceCharge,
    vendorRefund,
    pendingVendorRefund,
    bookingTotal = 0,
    paidAmount = 0,
    accountLabel = "Bank / Cash",
  } = params;

  const lines: RefundJournalLine[] = [];

  if (actionType === "refund") {
    const totalReversed = Math.max(0, clientRefund) + Math.max(0, serviceCharge);
    if (totalReversed > 0) {
      lines.push({
        side: "DR",
        account: "Sales Returns / Refunds",
        amount: totalReversed,
      });
    }
    if (clientRefund > 0) {
      lines.push({
        side: "CR",
        account: accountLabel,
        amount: clientRefund,
        detail: "Refunded to client",
      });
    }
    if (serviceCharge > 0) {
      lines.push({
        side: "CR",
        account: "Service Charge Income",
        amount: serviceCharge,
        detail: "Flows to Profit",
      });
    }
    const unpaidPortion = Math.max(0, bookingTotal - Math.max(paidAmount, totalReversed));
    const isFullCancel =
      bookingTotal > 0 &&
      (totalReversed >= bookingTotal || (paidAmount > 0 && totalReversed >= paidAmount));
    if (isFullCancel && unpaidPortion > 0) {
      lines.push({
        side: "DR",
        account: "Sales Returns / Refunds",
        amount: unpaidPortion,
        detail: "Unpaid receivable reversal",
      });
      lines.push({
        side: "CR",
        account: "Client Receivable",
        amount: unpaidPortion,
        detail: "Clears unpaid balance",
      });
    }
  } else {
    if (bookingTotal > 0) {
      lines.push({ side: "DR", account: "Sales Returns / Refunds", amount: bookingTotal });
      lines.push({ side: "CR", account: "Client Receivable", amount: bookingTotal });
    }
    if (serviceCharge > 0) {
      lines.push({ side: "DR", account: "Client Receivable", amount: serviceCharge });
      lines.push({ side: "CR", account: "Service Charge Income", amount: serviceCharge });
    }
  }

  if (vendorRefund > 0) {
    if (pendingVendorRefund) {
      lines.push({
        side: "DR",
        account: "Vendor Receivable",
        amount: vendorRefund,
        detail: "Pending recovery",
      });
    } else {
      lines.push({
        side: "DR",
        account: accountLabel,
        amount: vendorRefund,
        detail: "Vendor refund received",
      });
    }
    lines.push({
      side: "CR",
      account: "Ticket / Supplier Cost",
      amount: vendorRefund,
    });
  }

  const totalDebits = lines
    .filter((l) => l.side === "DR")
    .reduce((sum, l) => sum + l.amount, 0);
  const totalCredits = lines
    .filter((l) => l.side === "CR")
    .reduce((sum, l) => sum + l.amount, 0);

  return {
    lines,
    totalDebits,
    totalCredits,
    isBalanced: Math.abs(totalDebits - totalCredits) < 0.01,
  };
}

export function computeRefundServiceChargeIncome(
  refunds: any[] = [],
  periodStartYmd?: string,
  periodEndYmd?: string
): number {
  return (refunds || [])
    .filter((r) => {
      if (!r || isRefundDeleted(r)) return false;
      if (!periodStartYmd || !periodEndYmd) return true;
      const ymd = getKarachiYmd(r.refund_date || r.created_at || "");
      return Boolean(ymd && ymd >= periodStartYmd && ymd <= periodEndYmd);
    })
    .reduce((sum, r) => sum + getRefundServiceCharge(r), 0);
}

export interface InvoiceRefundAccounting {
  originalTotal: number;
  paidAmount: number;
  refundedAmount: number;
  serviceCharge: number;
  vendorRefundAmount: number;
  pendingVendorRefundAmount: number;
  refundRefs: string[];
  totalReversed: number;
  cancelledAmount: number;
  adjustedTotal: number;
  netPaid: number;
  remaining: number;
  unpaidReceivableReversed: number;
  isFullCancellation: boolean;
  hasRefunds: boolean;
  status: string;
}

/**
 * Computes adjusted invoice totals, net paid, remaining balance, and status
 * when a booking invoice has linked refunds or voids.
 *
 * Example: total 50,000, paid 25,000, refund 23,000, fee 2,000
 * -> full cancellation (totalReversed 25,000 >= paid 25,000)
 * -> adjustedTotal = 2,000, netPaid = 2,000, remaining = 0, status = "refunded"
 */
export function computeInvoiceRefundAccounting(
  inv: any,
  linkedRefunds: any[] = []
): InvoiceRefundAccounting {
  const originalTotal = Math.max(0, Number(inv?.client_amount) || 0);
  const paidAmount = Math.max(0, Number(inv?.paid_amount) || 0);
  const rawStatus = String(inv?.payment_status || inv?.status || "")
    .trim()
    .toLowerCase();

  const activeRefunds = (linkedRefunds || []).filter((r) => !isRefundDeleted(r));
  const refundedAmount = activeRefunds.reduce(
    (sum, r) => sum + getRefundClientAmount(r),
    0
  );
  const serviceCharge = activeRefunds.reduce(
    (sum, r) => sum + getRefundServiceCharge(r),
    0
  );
  const vendorRefundAmount = activeRefunds.reduce(
    (sum, r) => sum + getRefundVendorAmount(r),
    0
  );
  const pendingVendorRefundAmount = activeRefunds
    .filter((r) => isVendorRefundPending(r))
    .reduce((sum, r) => sum + getRefundVendorAmount(r), 0);
  const refundRefs = activeRefunds
    .map((r) =>
      String(
        r?.refund_no ||
          r?.reference_no ||
          (r?.id ? `RF-${String(r.id).slice(0, 6).toUpperCase()}` : "")
      ).trim()
    )
    .filter(Boolean);

  const totalReversed = refundedAmount + serviceCharge;
  const hasVoidRecord = activeRefunds.some(
    (r) => String(r?.refund_type || r?.action_type || "").trim().toLowerCase() === "void"
  );
  const hasLinkedRefund = activeRefunds.length > 0;

  const isStatusCancelled =
    rawStatus === "refunded" || rawStatus === "void" || rawStatus === "cancelled";

  const isFullCancellation =
    hasVoidRecord ||
    isStatusCancelled ||
    (originalTotal > 0 && totalReversed >= originalTotal) ||
    (paidAmount > 0 && totalReversed >= paidAmount);

  if (isFullCancellation) {
    const adjustedTotal = hasLinkedRefund
      ? Math.min(originalTotal, serviceCharge)
      : 0;
    const cancelledAmount = Math.max(0, originalTotal - adjustedTotal);
    const netPaid = Math.max(0, paidAmount - refundedAmount);
    const remaining = Math.max(0, adjustedTotal - netPaid);
    const unpaidReceivableReversed = Math.max(
      0,
      originalTotal - Math.max(paidAmount, totalReversed)
    );

    let status = "refunded";
    if (hasVoidRecord && refundedAmount === 0) {
      status = "void";
    } else if (!hasLinkedRefund && (rawStatus === "void" || rawStatus === "cancelled")) {
      status = rawStatus;
    }

    return {
      originalTotal,
      paidAmount,
      refundedAmount,
      serviceCharge,
      vendorRefundAmount,
      pendingVendorRefundAmount,
      refundRefs,
      totalReversed,
      cancelledAmount,
      adjustedTotal,
      netPaid,
      remaining,
      unpaidReceivableReversed,
      isFullCancellation: true,
      hasRefunds: hasLinkedRefund,
      status,
    };
  }

  if (hasLinkedRefund || rawStatus === "partially_refunded") {
    const cancelledAmount = refundedAmount;
    const adjustedTotal = Math.max(0, originalTotal - cancelledAmount);
    const netPaid = Math.max(0, paidAmount - refundedAmount);
    const remaining = Math.max(0, adjustedTotal - netPaid);
    return {
      originalTotal,
      paidAmount,
      refundedAmount,
      serviceCharge,
      vendorRefundAmount,
      pendingVendorRefundAmount,
      refundRefs,
      totalReversed,
      cancelledAmount,
      adjustedTotal,
      netPaid,
      remaining,
      unpaidReceivableReversed: 0,
      isFullCancellation: false,
      hasRefunds: hasLinkedRefund,
      status: "partially_refunded",
    };
  }

  const remaining = Math.max(0, originalTotal - paidAmount);
  const status =
    remaining === 0 && originalTotal > 0 ? "paid" : paidAmount > 0 ? "partial" : "unpaid";

  return {
    originalTotal,
    paidAmount,
    refundedAmount: 0,
    serviceCharge: 0,
    vendorRefundAmount: 0,
    pendingVendorRefundAmount: 0,
    refundRefs: [],
    totalReversed: 0,
    cancelledAmount: 0,
    adjustedTotal: originalTotal,
    netPaid: paidAmount,
    remaining,
    unpaidReceivableReversed: 0,
    isFullCancellation: false,
    hasRefunds: false,
    status,
  };
}

