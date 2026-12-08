import {
  computeInvoiceRefundAccounting,
  extractRefundInvoiceRef,
  getRefundClientAmount,
  getRefundServiceCharge,
  getRefundVendorAmount,
  indexRefundsByInvoice,
  isRefundDeleted,
  isVendorRefundPending,
  isVendorRefundReceived,
  normalizeInvoiceKey,
} from "@/lib/refundUtils";

export interface EnrichedBookingInvoice {
  [key: string]: any;
  id: string;
  _rawInvoice: any;
  _linkedRefunds: any[];
  original_client_amount: number;
  gross_paid_amount: number;
  client_amount: number;
  paid_amount: number;
  remaining_amount: number;
  refunded_amount: number;
  service_charge_retained: number;
  vendor_refund_amount: number;
  pending_vendor_refund_amount: number;
  net_vendor_payable: number;
  net_profit: number;
  profit: number;
  payment_status: string;
  is_full_cancellation: boolean;
  refund_refs: string[];
}

export type VoucherKind = "receipt" | "payment" | "refund" | "vendor_refund";

export interface UnifiedVoucherRow {
  [key: string]: any;
  id: string;
  voucher_no: string;
  voucher_date: string;
  direction: "received" | "paid";
  voucher_kind: VoucherKind;
  payment_mode: string;
  bank_name?: string | null;
  amount: number;
  party_id?: string | null;
  party?: { name?: string; phone?: string; email?: string } | null;
  reference_no?: string | null;
  notes?: string | null;
  is_void?: boolean;
  is_edited?: boolean;
  edit_count?: number;
  last_edited_at?: string | null;
  _isRefundVoucher: boolean;
  _sourceRefund?: any;
  _linkedInvoice?: any;
}

export function enrichInvoiceWithRefunds(
  inv: any,
  linkedRefunds: any[] = []
): EnrichedBookingInvoice {
  const raw = inv?._rawInvoice || inv;
  const acct = computeInvoiceRefundAccounting(raw, linkedRefunds);
  const rawVendorPayable = Math.max(0, Number(raw?.vendor_payable) || 0);
  const netVendorPayable = acct.isFullCancellation
    ? 0
    : Math.max(0, rawVendorPayable - acct.vendorRefundAmount);

  const netProfit = acct.isFullCancellation
    ? acct.serviceCharge
    : acct.hasRefunds
      ? Math.max(0, acct.originalTotal - acct.totalReversed) -
        netVendorPayable +
        acct.serviceCharge
      : acct.originalTotal - rawVendorPayable;

  return {
    ...raw,
    _rawInvoice: raw,
    _linkedRefunds: linkedRefunds,
    original_client_amount: acct.originalTotal,
    gross_paid_amount: acct.paidAmount,
    client_amount: acct.adjustedTotal,
    paid_amount: acct.netPaid,
    remaining_amount: Math.max(0, acct.remaining),
    refunded_amount: acct.refundedAmount,
    service_charge_retained: acct.serviceCharge,
    vendor_refund_amount: acct.vendorRefundAmount,
    pending_vendor_refund_amount: acct.pendingVendorRefundAmount,
    net_vendor_payable: netVendorPayable,
    net_profit: netProfit,
    profit: netProfit,
    payment_status: acct.status,
    is_full_cancellation: acct.isFullCancellation,
    refund_refs: acct.refundRefs,
  };
}

export function enrichInvoicesWithRefunds(
  invoices: any[] = [],
  refunds: any[] = []
): EnrichedBookingInvoice[] {
  const refundsByInvoiceId = indexRefundsByInvoice(invoices, refunds);
  return (invoices || []).map((inv) => {
    const linked = inv?.id ? refundsByInvoiceId.get(String(inv.id)) || [] : [];
    return enrichInvoiceWithRefunds(inv, linked);
  });
}

export function buildUnifiedVoucherRows(
  vouchers: any[] = [],
  refunds: any[] = [],
  invoices: any[] = []
): UnifiedVoucherRow[] {
  const invoiceById = new Map<string, any>();
  const invoiceByNo = new Map<string, any>();
  for (const inv of invoices || []) {
    if (inv?.id) invoiceById.set(String(inv.id), inv);
    const key = normalizeInvoiceKey(inv?.invoice_no || inv?.invoice_number);
    if (key && !invoiceByNo.has(key)) invoiceByNo.set(key, inv);
  }

  const baseRows: UnifiedVoucherRow[] = (vouchers || []).map((v) => ({
    ...v,
    direction: v?.direction === "received" ? "received" : "paid",
    voucher_kind: v?.direction === "received" ? "receipt" : "payment",
    amount: Math.max(0, Number(v?.amount) || 0),
    _isRefundVoucher: false,
  }));

  const refundRows: UnifiedVoucherRow[] = [];
  for (const r of refunds || []) {
    if (!r || isRefundDeleted(r)) continue;
    const refInvNo = extractRefundInvoiceRef(r);
    const linkedInv =
      (r.booking_id && invoiceById.get(String(r.booking_id))) ||
      (refInvNo ? invoiceByNo.get(normalizeInvoiceKey(refInvNo)) : undefined) ||
      null;

    const rNo =
      r.refund_no ||
      r.reference_no ||
      (r.id ? `RF-${String(r.id).slice(0, 6).toUpperCase()}` : "RF-REFUND");
    const invoiceRef = linkedInv?.invoice_no || refInvNo || rNo;
    const clientAmt = getRefundClientAmount(r);
    const clientPartyName =
      linkedInv?.party?.name || r.party_name || linkedInv?.client_name || "Customer";

    if (clientAmt > 0) {
      refundRows.push({
        id: `refund-out-${r.id}`,
        voucher_no: rNo,
        voucher_date: r.refund_date || (r.created_at ? String(r.created_at).slice(0, 10) : ""),
        created_at: r.created_at,
        direction: "paid",
        voucher_kind: "refund",
        payment_mode: r.payment_mode || "cash",
        bank_name: r.bank_name || null,
        amount: clientAmt,
        party_id: r.party_id || linkedInv?.party_id || null,
        party: linkedInv?.party || { name: clientPartyName },
        reference_no: invoiceRef,
        notes: r.reason || r.notes || "Customer refund",
        is_void: false,
        is_edited: Boolean(r.is_edited),
        edit_count: r.edit_count,
        last_edited_at: r.last_edited_at,
        _isRefundVoucher: true,
        _sourceRefund: r,
        _linkedInvoice: linkedInv,
      });
    }

    const vendorAmt = getRefundVendorAmount(r);
    if (isVendorRefundReceived(r) && vendorAmt > 0) {
      const vNo = r.vendor_refund_ref_no || rNo;
      const vendorName = linkedInv?.vendor?.name || "Supplier / Vendor";
      refundRows.push({
        id: `refund-in-${r.id}`,
        voucher_no: vNo,
        voucher_date:
          r.vendor_refund_received_at ||
          r.refund_date ||
          (r.created_at ? String(r.created_at).slice(0, 10) : ""),
        created_at: r.created_at,
        direction: "received",
        voucher_kind: "vendor_refund",
        payment_mode: r.vendor_refund_mode || r.payment_mode || "bank",
        bank_name: r.vendor_refund_bank_name || r.bank_name || null,
        amount: vendorAmt,
        party_id: r.vendor_id || linkedInv?.vendor_id || null,
        party: linkedInv?.vendor || { name: vendorName },
        reference_no: invoiceRef,
        notes: `Vendor refund received${r.reason ? ` — ${r.reason}` : ""}`,
        is_void: false,
        is_edited: Boolean(r.is_edited),
        edit_count: r.edit_count,
        last_edited_at: r.last_edited_at,
        _isRefundVoucher: true,
        _sourceRefund: r,
        _linkedInvoice: linkedInv,
      });
    }
  }

  return [...baseRows, ...refundRows].sort((a, b) => {
    const dA = String(a.voucher_date || "");
    const dB = String(b.voucher_date || "");
    if (dA !== dB) return dB.localeCompare(dA);
    return String(b.created_at || "").localeCompare(String(a.created_at || ""));
  });
}

export function computeBookingInvoiceSummary(
  enrichedInvoices: EnrichedBookingInvoice[] = []
) {
  let totalInvoiced = 0;
  let serviceChargeIncome = 0;
  let netProfit = 0;
  let activeBookingsCount = 0;
  let refundedOrVoidCount = 0;

  for (const inv of enrichedInvoices || []) {
    const sc = Number(inv?.service_charge_retained) || 0;
    serviceChargeIncome += sc;
    netProfit += Number(inv?.net_profit) || 0;

    if (inv?.is_full_cancellation) {
      refundedOrVoidCount += 1;
    } else {
      activeBookingsCount += 1;
      const reversed = (Number(inv?.refunded_amount) || 0) + sc;
      totalInvoiced += Math.max(0, (Number(inv?.original_client_amount) || 0) - reversed);
    }
  }

  return {
    totalInvoiced,
    serviceChargeIncome,
    netProfit,
    activeBookingsCount,
    totalBookingsCount: (enrichedInvoices || []).length,
    refundedOrVoidCount,
  };
}

export function computeVoucherRegisterSummary(vouchers: UnifiedVoucherRow[] = []) {
  let totalReceived = 0;
  let totalPaidOut = 0;
  for (const v of vouchers || []) {
    if (v?.is_void) continue;
    const amt = Number(v?.amount) || 0;
    if (v?.direction === "received") totalReceived += amt;
    else if (v?.direction === "paid") totalPaidOut += amt;
  }
  return {
    totalReceived,
    totalPaidOut,
    vouchersCount: (vouchers || []).length,
  };
}

export function computeRefundRegisterSummary(refunds: any[] = []) {
  let totalRefunded = 0;
  let serviceChargeIncome = 0;
  let pendingVendorRefunds = 0;
  let totalRecords = 0;

  for (const r of refunds || []) {
    if (!r || isRefundDeleted(r)) continue;
    totalRecords += 1;
    totalRefunded += getRefundClientAmount(r);
    serviceChargeIncome += getRefundServiceCharge(r);
    if (isVendorRefundPending(r)) {
      pendingVendorRefunds += getRefundVendorAmount(r);
    }
  }

  return {
    totalRefunded,
    serviceChargeIncome,
    pendingVendorRefunds,
    totalRecords,
  };
}

export function computeExpenseRegisterSummary(expenses: any[] = []) {
  let totalExpenses = 0;
  for (const e of expenses || []) {
    totalExpenses += Number(e?.amount) || 0;
  }
  return {
    totalExpenses,
    expenseCount: (expenses || []).length,
  };
}
