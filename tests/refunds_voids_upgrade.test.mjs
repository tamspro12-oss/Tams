import "./ts-alias-register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const {
  computeBookingRefundSummary,
  computeInvoiceRefundAccounting,
  validateRefundAgainstBooking,
  buildRefundJournalPreview,
  computeRefundServiceChargeIncome,
  isVendorRefundPending,
  isVendorRefundReceived,
} = await import("../src/lib/refundUtils.ts");

const { computeFinancialMetrics } = await import("../src/lib/accountingEngine.ts");
const { buildPartyLedger } = await import("../src/lib/partyLedger.ts");
const { evaluateRefundEdit } = await import("../src/lib/documentEditHelpers.ts");
const { buildRefundVoucherPdfDoc, buildRefundRegisterPdfDoc } = await import(
  "../src/lib/pdf/refundPdf.ts"
);

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("1. Sale 25,000, Refund 23,000, Service Charge 2,000 -> Debits=Credits, Profit=+2,000, Cash=+2,000, Client=0", () => {
  const preview = buildRefundJournalPreview({
    actionType: "refund",
    clientRefund: 23000,
    serviceCharge: 2000,
    vendorRefund: 0,
    pendingVendorRefund: false,
    bookingTotal: 25000,
    paidAmount: 25000,
    accountLabel: "Meezan Bank",
  });

  assert.equal(preview.isBalanced, true);
  assert.equal(preview.totalDebits, 25000);
  assert.equal(preview.totalCredits, 25000);
  assert.deepEqual(
    preview.lines.map((l) => `${l.side}:${l.account}:${l.amount}`),
    [
      "DR:Sales Returns / Refunds:25000",
      "CR:Meezan Bank:23000",
      "CR:Service Charge Income:2000",
    ]
  );

  const party = {
    id: "party-1",
    name: "TEST_Client",
    type: "client",
    opening_balance: 0,
  };
  const invoice = {
    id: "inv-25k",
    invoice_no: "INV-0001",
    invoice_date: "2026-12-06",
    party_id: "party-1",
    vendor_id: "vendor-1",
    client_amount: 25000,
    vendor_payable: 20000,
    paid_amount: 25000,
    payment_status: "refunded",
    is_void: true,
    created_at: "2026-12-06T10:00:00Z",
  };
  const voucher = {
    id: "vch-1",
    voucher_no: "CRV-0001",
    voucher_date: "2026-12-06",
    direction: "received",
    payment_mode: "bank",
    party_id: "party-1",
    amount: 25000,
    created_at: "2026-12-06T10:05:00Z",
  };
  const refund = {
    id: "ref-25k",
    refund_no: "RF-00000002",
    refund_date: "2026-12-06",
    refund_type: "refund",
    booking_id: "inv-25k",
    party_id: "party-1",
    client_refund_amount: 23000,
    refund_amount: 23000,
    deductions: 2000,
    vendor_refund_amount: 0,
    reason: "Schedule change",
    created_at: "2026-12-06T11:00:00Z",
  };

  const metrics = computeFinancialMetrics({
    invoices: [invoice],
    vouchers: [voucher],
    expenses: [],
    accounts: [{ id: "bank-1", type: "bank", name: "Meezan Bank", opening_balance: 0, active: true }],
    refunds: [refund],
    periodStartYmd: "2026-12-01",
    periodEndYmd: "2026-12-31",
    todayYmd: "2026-12-06",
  });

  assert.equal(metrics.periodServiceChargeIncome, 2000);
  assert.equal(metrics.periodProfit, 2000);
  assert.equal(metrics.allProfit, 2000);
  assert.equal(metrics.cashAndBank, 2000);
  assert.equal(metrics.clientDues, 0);
  assert.equal(metrics.vendorDues, 0);

  const ledger = buildPartyLedger({
    party,
    bookingInvoices: [invoice],
    paymentVouchers: [voucher],
    refunds: [refund],
    todayFallback: "2026-12-06",
  });
  assert.equal(ledger.closingBalance, 0);
});

test("2. Over-refund, double-refund, and partial refund remaining balance enforcement", () => {
  const paidBooking = {
    id: "inv-1",
    invoice_no: "INV-0001",
    client_amount: 25000,
    paid_amount: 25000,
    payment_status: "paid",
    is_void: false,
  };

  // Over-refund blocked
  const over = validateRefundAgainstBooking({
    actionType: "refund",
    booking: paidBooking,
    existingRefunds: [],
    clientRefund: 24000,
    serviceCharge: 2000,
    vendorRefund: 0,
  });
  assert.equal(over.ok, false);
  assert.match(over.error, /exceed remaining amount paid/i);

  // Partial refund allowed (10,000 + 2,000 = 12,000)
  const partial1 = validateRefundAgainstBooking({
    actionType: "refund",
    booking: paidBooking,
    existingRefunds: [],
    clientRefund: 10000,
    serviceCharge: 2000,
    vendorRefund: 0,
  });
  assert.equal(partial1.ok, true);

  const existingPartial = [
    {
      id: "r1",
      booking_id: "inv-1",
      client_refund_amount: 10000,
      deductions: 2000,
    },
  ];
  const summaryAfterPartial = computeBookingRefundSummary(paidBooking, existingPartial);
  assert.equal(summaryAfterPartial.remainingRefundable, 13000);

  // Exceeding remaining 13,000 blocked
  const partialOver = validateRefundAgainstBooking({
    actionType: "refund",
    booking: paidBooking,
    existingRefunds: existingPartial,
    clientRefund: 14000,
    serviceCharge: 0,
    vendorRefund: 0,
  });
  assert.equal(partialOver.ok, false);

  // Double refund on already refunded booking blocked
  const closed = validateRefundAgainstBooking({
    actionType: "refund",
    booking: { ...paidBooking, payment_status: "refunded", is_void: true },
    existingRefunds: [],
    clientRefund: 1000,
    serviceCharge: 0,
    vendorRefund: 0,
  });
  assert.equal(closed.ok, false);
  assert.match(closed.error, /already refunded/i);
});

test("3. Pending vendor refund creates Vendor Receivable & cash stays unchanged until Receive Vendor Refund", () => {
  const previewPending = buildRefundJournalPreview({
    actionType: "refund",
    clientRefund: 23000,
    serviceCharge: 2000,
    vendorRefund: 20000,
    pendingVendorRefund: true,
    bookingTotal: 25000,
    paidAmount: 25000,
  });
  assert.equal(previewPending.isBalanced, true);
  assert.equal(previewPending.totalDebits, 45000);
  assert.equal(previewPending.totalCredits, 45000);
  assert.ok(previewPending.lines.some((l) => l.side === "DR" && l.account === "Vendor Receivable" && l.amount === 20000));
  assert.ok(previewPending.lines.some((l) => l.side === "CR" && l.account === "Ticket / Supplier Cost" && l.amount === 20000));

  const pendingRef = {
    id: "ref-p1",
    refund_date: "2026-12-06",
    booking_id: "inv-1",
    client_refund_amount: 23000,
    deductions: 2000,
    vendor_refund_amount: 20000,
    pending_vendor_refund: true,
    vendor_refund_status: "pending",
  };
  assert.equal(isVendorRefundPending(pendingRef), true);
  assert.equal(isVendorRefundReceived(pendingRef), false);

  const receivedRef = {
    ...pendingRef,
    pending_vendor_refund: false,
    vendor_refund_status: "received",
  };
  assert.equal(isVendorRefundPending(receivedRef), false);
  assert.equal(isVendorRefundReceived(receivedRef), true);

  const metricsPending = computeFinancialMetrics({
    invoices: [{ id: "inv-1", client_amount: 25000, vendor_payable: 20000, payment_status: "refunded", is_void: true }],
    vouchers: [
      { id: "v1", direction: "received", amount: 25000 },
      { id: "v2", direction: "paid", amount: 20000 },
    ],
    accounts: [{ id: "a1", type: "cash", name: "Cash", opening_balance: 0, active: true }],
    refunds: [pendingRef],
    periodStartYmd: "2026-12-01",
    periodEndYmd: "2026-12-31",
    todayYmd: "2026-12-06",
  });
  // Cash: +25k - 20k - 23k = -18k (vendor 20k not received yet)
  assert.equal(metricsPending.cashAndBank, -18000);

  const metricsReceived = computeFinancialMetrics({
    invoices: [{ id: "inv-1", client_amount: 25000, vendor_payable: 20000, payment_status: "refunded", is_void: true }],
    vouchers: [
      { id: "v1", direction: "received", amount: 25000 },
      { id: "v2", direction: "paid", amount: 20000 },
    ],
    accounts: [{ id: "a1", type: "cash", name: "Cash", opening_balance: 0, active: true }],
    refunds: [receivedRef],
    periodStartYmd: "2026-12-01",
    periodEndYmd: "2026-12-31",
    todayYmd: "2026-12-06",
  });
  // Cash: -18k + 20k received = +2k (equals Service Charge Income!)
  assert.equal(metricsReceived.cashAndBank, 2000);
});

test("4. Edit deductions flags ledger update, deleted refunds are ignored, and legacy RF-00000001 works", () => {
  const editRes = evaluateRefundEdit(
    {
      clientRefundAmount: 23000,
      vendorRefundAmount: 0,
      deductionsAmount: 2000,
      reason: "Cancellation",
      notes: "",
    },
    {
      clientRefundAmount: 22000,
      vendorRefundAmount: 0,
      deductionsAmount: 3000,
      reason: "Cancellation",
      notes: "",
    },
    "refund",
    "Adjusted service charge",
    25000
  );
  assert.equal(editRes.ok, true);
  assert.equal(editRes.affectsLedger, true);

  const legacyRf1 = {
    id: "legacy-rf-1",
    refund_no: "RF-00000001",
    refund_date: "2026-11-10",
    refund_amount: 15000,
    deductions: 0,
    reason: "Legacy refund",
    notes: "Ref Invoice: INV-0001 | Party: Legacy Client",
  };
  assert.equal(isVendorRefundPending(legacyRf1), false);
  assert.equal(
    computeRefundServiceChargeIncome([
      legacyRf1,
      { id: "del-1", deductions: 5000, is_deleted: true },
      { id: "ok-1", deductions: 2000, is_deleted: false },
    ]),
    2000
  );
});

test("5. Branded Refund Voucher PDF & Register PDF generate valid PDFs", () => {
  const voucherDoc = buildRefundVoucherPdfDoc({
    refundNo: "RF-00000002",
    refundDate: "2026-12-06",
    actionType: "refund",
    partyName: "TEST_Ahmed Khan",
    invoiceNo: "INV-A00001-00000001",
    ticketNo: "214-1234567890",
    pnr: "ABC123",
    reason: "Flight cancelled",
    clientRefundAmount: 23000,
    serviceCharge: 2000,
    vendorRefundAmount: 20000,
    vendorRefundStatus: "Pending",
    paymentMode: "bank",
    bankOrAccountName: "Meezan Bank",
  });
  const voucherOut = voucherDoc.output();
  assert.equal(voucherOut.startsWith("%PDF-"), true);

  const registerDoc = buildRefundRegisterPdfDoc({
    dateLabel: "This Month",
    searchQuery: "INV",
    rows: [
      {
        refundNo: "RF-00000002",
        refundDate: "2026-12-06",
        actionType: "refund",
        invoiceNo: "INV-A00001-00000001",
        ticketOrPnr: "214-1234567890 / ABC123",
        partyName: "TEST_Ahmed Khan",
        reason: "Flight cancelled",
        paymentMode: "bank",
        bankOrAccount: "Meezan Bank",
        clientRefundAmount: 23000,
        serviceCharge: 2000,
        vendorRefundAmount: 20000,
        vendorRefundStatus: "Pending",
      },
    ],
  });
  const registerOut = registerDoc.output();
  assert.equal(registerOut.startsWith("%PDF-"), true);
});

test("6. Additive migration safety: zero DROP TABLE/COLUMN, preserves RLS & agency isolation", () => {
  const sql = fs.readFileSync(
    path.join(REPO_ROOT, "supabase/migrations/20261206160000_refunds_voids_upgrade.sql"),
    "utf8"
  );
  const nonCommentSql = sql.replace(/--.*$/gm, "");

  assert.equal(/DROP\s+TABLE/i.test(nonCommentSql), false);
  assert.equal(/DROP\s+COLUMN/i.test(nonCommentSql), false);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS vendor_id UUID/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS pending_vendor_refund BOOLEAN NOT NULL DEFAULT false/);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS is_deleted BOOLEAN NOT NULL DEFAULT false/);
  assert.match(sql, /'partially_refunded'/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.record_refund\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.receive_vendor_refund_atomic\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.edit_refund_atomic\(/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.delete_refund_atomic\(/);
  assert.match(sql, /public\.assert_agency_scope\(/);
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema'/);
});

test("7. Partial-pay full cancellation: total 50,000, paid 25,000, refund 23,000, fee 2,000 -> adjustedTotal 2,000, netPaid 2,000, remaining 0, status refunded, Client=0, Profit=2,000", () => {
  const inv = {
    id: "inv-50k",
    invoice_no: "INV-00000050",
    invoice_date: "2026-12-06",
    party_id: "party-c1",
    client_amount: 50000,
    paid_amount: 25000,
    vendor_payable: 0,
    payment_status: "partial",
    is_void: false,
  };
  const ref = {
    id: "ref-23k",
    booking_id: "inv-50k",
    party_id: "party-c1",
    refund_no: "RF-00000050",
    refund_date: "2026-12-06",
    refund_type: "refund",
    refund_amount: 23000,
    client_refund_amount: 23000,
    deductions: 2000,
    vendor_refund_amount: 0,
    payment_mode: "cash",
  };

  // 1) Invoice adjusted accounting
  const acct = computeInvoiceRefundAccounting(inv, [ref]);
  assert.equal(acct.isFullCancellation, true);
  assert.equal(acct.refundedAmount, 23000);
  assert.equal(acct.serviceCharge, 2000);
  assert.equal(acct.cancelledAmount, 48000);
  assert.equal(acct.adjustedTotal, 2000);
  assert.equal(acct.netPaid, 2000);
  assert.equal(acct.remaining, 0);
  assert.equal(acct.unpaidReceivableReversed, 25000);
  assert.equal(acct.status, "refunded");

  // 2) Partial refund (part of booking still active: 50k total, 50k paid, 23k refund, 2k fee -> 25k still active)
  const partialAcct = computeInvoiceRefundAccounting({ ...inv, paid_amount: 50000 }, [ref]);
  assert.equal(partialAcct.isFullCancellation, false);
  assert.equal(partialAcct.adjustedTotal, 27000);
  assert.equal(partialAcct.netPaid, 27000);
  assert.equal(partialAcct.remaining, 0);
  assert.equal(partialAcct.status, "partially_refunded");

  // 3) Double-entry preview includes unpaid 25,000 receivable reversal and balances 50k = 50k
  const preview = buildRefundJournalPreview({
    actionType: "refund",
    clientRefund: 23000,
    serviceCharge: 2000,
    vendorRefund: 0,
    pendingVendorRefund: false,
    bookingTotal: 50000,
    paidAmount: 25000,
    accountLabel: "Cash",
  });
  assert.equal(preview.isBalanced, true);
  assert.equal(preview.totalDebits, 50000);
  assert.equal(preview.totalCredits, 50000);
  assert.ok(
    preview.lines.some(
      (l) => l.side === "CR" && l.account === "Client Receivable" && l.amount === 25000
    )
  );

  // 4) Dashboard metrics: clientDues = 0, Net Profit = +2,000, Cash = +2,000
  const metrics = computeFinancialMetrics({
    invoices: [inv],
    vouchers: [{ id: "pv-1", direction: "received", amount: 25000, party_id: "party-c1" }],
    accounts: [{ id: "acc-1", type: "cash", name: "Cash", opening_balance: 0, active: true }],
    refunds: [ref],
    periodStartYmd: "2026-12-01",
    periodEndYmd: "2026-12-31",
    todayYmd: "2026-12-06",
  });
  assert.equal(metrics.clientDues, 0);
  assert.equal(metrics.overdueCount, 0);
  assert.equal(metrics.periodProfit, 2000);
  assert.equal(metrics.cashAndBank, 2000);

  // 5) Client ledger closing balance = 0
  const ledger = buildPartyLedger({
    party: { id: "party-c1", name: "TEST_Client_50k", type: "client", opening_balance: 0 },
    bookingInvoices: [inv],
    paymentVouchers: [
      { id: "pv-1", voucher_date: "2026-12-06", direction: "received", amount: 25000, party_id: "party-c1" },
    ],
    refunds: [ref],
  });
  assert.equal(ledger.closingBalance, 0);
});

test("8. Refunds/Voids table places sticky Actions column immediately after Party Name", () => {
  const hubSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/pages/SalesExpensesHub.tsx"),
    "utf8"
  );
  const start = hubSrc.indexOf("const refundColumns: GridColumn[] = [");
  const end = hubSrc.indexOf("];", start);
  const block = hubSrc.slice(start, end);
  const partyIdx = block.indexOf('key: "party_name"');
  const actionsIdx = block.indexOf('key: "actions"');
  const reasonIdx = block.indexOf('key: "reason"');
  assert.ok(partyIdx !== -1 && actionsIdx !== -1 && reasonIdx !== -1);
  assert.ok(partyIdx < actionsIdx && actionsIdx < reasonIdx);
  assert.match(block, /sticky:\s*"both"/);
});
