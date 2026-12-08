import "./ts-alias-register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const {
  enrichInvoicesWithRefunds,
  buildUnifiedVoucherRows,
  computeBookingInvoiceSummary,
  computeVoucherRegisterSummary,
  computeRefundRegisterSummary,
  computeExpenseRegisterSummary,
} = await import("../src/lib/salesAccountingSelector.ts");

const {
  validateRefundAgainstBooking,
  buildRefundJournalPreview,
  indexRefundsByInvoice,
} = await import("../src/lib/refundUtils.ts");

const { computeFinancialMetrics } = await import("../src/lib/accountingEngine.ts");
const { buildPartyLedger } = await import("../src/lib/partyLedger.ts");
const { buildAccountStatementRows } = await import("../src/lib/accountStatementUtils.ts");
const {
  buildBookingInvoicePdfDoc,
  buildBookingPdfDataFromInvoice,
} = await import("../src/lib/pdf/bookingInvoicePdf.ts");
const {
  buildExpensePdfDataFromRow,
  buildExpenseVoucherPdfDoc,
} = await import("../src/lib/pdf/expensePdf.ts");
const { createInvoiceEmailBody } = await import("../src/lib/emailService.ts");
const {
  hydrateExpenseForEdit,
  evaluateExpenseEdit,
  buildEditedExpenseNotes,
} = await import("../src/lib/documentEditHelpers.ts");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("1. Full end-to-end flow: invoice -> payment -> refund (including legacy booking_id: null) matches across all tabs, ledger, and dashboard", () => {
  const party = {
    id: "party-c1",
    name: "Ahmed Travels",
    type: "client",
    opening_balance: 0,
  };
  const vendor = {
    id: "party-v1",
    name: "PIA",
    type: "vendor",
    opening_balance: 0,
  };
  const invoice = {
    id: "inv-8",
    invoice_no: "INV-A00001-00000008",
    invoice_date: "2026-12-06",
    service: "Ticket",
    party_id: "party-c1",
    vendor_id: "party-v1",
    party: { name: "Ahmed Travels", email: "ahmed@example.com" },
    vendor: { name: "PIA" },
    client_amount: 50000,
    vendor_payable: 40000,
    paid_amount: 50000,
    payment_status: "paid",
    is_void: false,
    created_at: "2026-12-06T09:00:00Z",
  };
  const paymentVoucher = {
    id: "pv-1",
    voucher_no: "CRV-00000008",
    voucher_date: "2026-12-06",
    direction: "received",
    payment_mode: "bank",
    bank_name: "Meezan Bank",
    party_id: "party-c1",
    party: { name: "Ahmed Travels" },
    amount: 50000,
    reference_no: "INV-A00001-00000008",
    created_at: "2026-12-06T09:05:00Z",
  };
  const vendorVoucher = {
    id: "pv-2",
    voucher_no: "CPV-00000004",
    voucher_date: "2026-12-06",
    direction: "paid",
    payment_mode: "bank",
    bank_name: "Meezan Bank",
    party_id: "party-v1",
    party: { name: "PIA" },
    amount: 40000,
    created_at: "2026-12-06T09:10:00Z",
  };
  // Legacy-style refund where booking_id is null and linked via Ref Invoice in notes
  const refund = {
    id: "rf-1",
    refund_no: "RF-00000001",
    refund_date: "2026-12-07",
    refund_type: "refund",
    booking_id: null,
    party_id: "party-c1",
    vendor_id: "party-v1",
    client_refund_amount: 48000,
    refund_amount: 48000,
    deductions: 2000,
    vendor_refund_amount: 40000,
    pending_vendor_refund: false,
    vendor_refund_status: "received",
    payment_mode: "bank",
    bank_name: "Meezan Bank",
    reason: "Flight cancelled",
    notes: "Ref Invoice: INV-A00001-00000008 | Party: Ahmed Travels",
    created_at: "2026-12-07T10:00:00Z",
  };
  const expense = {
    id: "exp-1",
    expense_date: "2026-12-07",
    expense_type: "Rent",
    amount: 5000,
    payment_mode: "cash",
    reference_number: "EXP-000001",
    notes: "Office rent",
    created_at: "2026-12-07T11:00:00Z",
  };

  // 1. Indexer links legacy refund by invoice_no
  const indexed = indexRefundsByInvoice([invoice], [refund]);
  assert.equal((indexed.get("inv-8") || []).length, 1);

  // 2. Booking Invoice tab enriched values & summary
  const enriched = enrichInvoicesWithRefunds([invoice], [refund]);
  assert.equal(enriched.length, 1);
  assert.equal(enriched[0].original_client_amount, 50000);
  assert.equal(enriched[0].client_amount, 2000);
  assert.equal(enriched[0].paid_amount, 2000);
  assert.equal(enriched[0].remaining_amount, 0);
  assert.equal(enriched[0].refunded_amount, 48000);
  assert.equal(enriched[0].service_charge_retained, 2000);
  assert.equal(enriched[0].payment_status, "refunded");
  assert.deepEqual(enriched[0].refund_refs, ["RF-00000001"]);

  const invSummary = computeBookingInvoiceSummary(enriched);
  assert.equal(invSummary.totalInvoiced, 0);
  assert.equal(invSummary.serviceChargeIncome, 2000);
  assert.equal(invSummary.netProfit, 2000);
  assert.equal(invSummary.activeBookingsCount, 0);

  // 3. Payment Vouchers tab includes receipt, vendor payment, client refund, and vendor refund receipt
  const unifiedVouchers = buildUnifiedVoucherRows(
    [paymentVoucher, vendorVoucher],
    [refund],
    enriched
  );
  assert.equal(unifiedVouchers.length, 4);
  assert.equal(
    unifiedVouchers.some((v) => v.voucher_no === "RF-00000001" && v.voucher_kind === "refund" && v.amount === 48000),
    true
  );
  assert.equal(
    unifiedVouchers.some((v) => v.voucher_kind === "vendor_refund" && v.amount === 40000),
    true
  );

  const voucherSummary = computeVoucherRegisterSummary(unifiedVouchers);
  assert.equal(voucherSummary.totalReceived, 90000); // 50k client + 40k vendor refund
  assert.equal(voucherSummary.totalPaidOut, 88000); // 40k vendor + 48k client refund

  // 4. Refunds tab summary
  const refSummary = computeRefundRegisterSummary([refund]);
  assert.equal(refSummary.totalRefunded, 48000);
  assert.equal(refSummary.serviceChargeIncome, 2000);
  assert.equal(refSummary.pendingVendorRefunds, 0);
  assert.equal(refSummary.totalRecords, 1);

  // 5. Expenses summary
  const expSummary = computeExpenseRegisterSummary([expense]);
  assert.equal(expSummary.totalExpenses, 5000);
  assert.equal(expSummary.expenseCount, 1);

  // 6. Dashboard / Financial Metrics
  const metrics = computeFinancialMetrics({
    invoices: [invoice],
    vouchers: [paymentVoucher, vendorVoucher],
    expenses: [expense],
    accounts: [{ id: "acc-1", type: "bank", name: "Meezan Bank", opening_balance: 0, active: true }],
    refunds: [refund],
    periodStartYmd: "2026-12-01",
    periodEndYmd: "2026-12-31",
    todayYmd: "2026-12-07",
  });
  assert.equal(metrics.clientDues, 0);
  assert.equal(metrics.vendorDues, 0);
  assert.equal(metrics.periodServiceChargeIncome, 2000);
  assert.equal(metrics.periodExpenses, 5000);
  // Net profit = 2,000 service charge - 5,000 expense = -3,000
  assert.equal(metrics.periodProfit, -3000);
  // Cash = +50k - 40k - 5k - 48k + 40k = -3,000
  assert.equal(metrics.cashAndBank, -3000);

  // 7. Client Ledger & Account Statement
  const clientLedger = buildPartyLedger({
    party,
    bookingInvoices: [invoice],
    paymentVouchers: [paymentVoucher],
    refunds: [refund],
  });
  assert.equal(clientLedger.closingBalance, 0);

  const vendorLedger = buildPartyLedger({
    party: vendor,
    bookingInvoices: [invoice],
    paymentVouchers: [vendorVoucher],
    refunds: [refund],
  });
  assert.equal(vendorLedger.closingBalance, 0);

  const stmtRows = buildAccountStatementRows({
    rawInvoices: [invoice],
    rawRefunds: [refund],
    parties: [party, vendor],
    detailedView: false,
  });
  assert.equal(stmtRows.length, 1);
  assert.equal(stmtRows[0].debit, 2000);
  assert.equal(stmtRows[0].credit, 2000);
  assert.equal(stmtRows[0].payment_status, "refunded");
  assert.match(stmtRows[0].description, /RF-00000001/);
});

test("2. Refund validation blocks over-refund, negative balance, and verifies double-entry balance", () => {
  const booking = {
    id: "inv-val",
    invoice_no: "INV-0001",
    client_amount: 30000,
    paid_amount: 20000,
    payment_status: "partial",
    is_void: false,
  };

  const over = validateRefundAgainstBooking({
    actionType: "refund",
    booking,
    existingRefunds: [],
    clientRefund: 21000,
    serviceCharge: 0,
    vendorRefund: 0,
  });
  assert.equal(over.ok, false);

  const preview = buildRefundJournalPreview({
    actionType: "refund",
    clientRefund: 18000,
    serviceCharge: 2000,
    vendorRefund: 15000,
    pendingVendorRefund: true,
    bookingTotal: 30000,
    paidAmount: 20000,
    accountLabel: "Cash",
  });
  assert.equal(preview.isBalanced, true);
  assert.equal(preview.totalDebits, preview.totalCredits);
});

test("3. Invoice PDF and Email propagate refund details, RF-xxxx reference, and REFUNDED stamp", () => {
  const invoice = {
    id: "inv-pdf",
    invoice_no: "INV-A00001-00000008",
    invoice_date: "2026-12-06",
    service: "Ticket",
    party: { name: "Ahmed Travels", email: "ahmed@example.com" },
    client_amount: 50000,
    paid_amount: 50000,
    payment_status: "paid",
    is_void: false,
  };
  const refund = {
    id: "rf-1",
    refund_no: "RF-00000001",
    refund_date: "2026-12-07",
    refund_type: "refund",
    booking_id: "inv-pdf",
    client_refund_amount: 48000,
    deductions: 2000,
    reason: "Customer cancelled",
  };
  const [enriched] = enrichInvoicesWithRefunds([invoice], [refund]);
  const pdfData = buildBookingPdfDataFromInvoice(enriched, {
    agencyName: "Test Travels",
    brandColor: "#0F5E63",
  });

  assert.equal(pdfData.originalAmount, 50000);
  assert.equal(pdfData.grossPaidAmount, 50000);
  assert.equal(pdfData.refundedAmount, 48000);
  assert.equal(pdfData.serviceChargeRetained, 2000);
  assert.equal(pdfData.balanceDue, 0);
  assert.deepEqual(pdfData.refundRefs, ["RF-00000001"]);

  const doc = buildBookingInvoicePdfDoc(pdfData);
  const pdfBytes = doc.output();
  assert.equal(pdfBytes.startsWith("%PDF-"), true);
  assert.match(pdfBytes, /REFUNDED/);
  assert.match(pdfBytes, /RF-00000001/);

  const html = createInvoiceEmailBody({
    clientName: "Ahmed Travels",
    agencyName: "Test Travels",
    invoiceNumber: "INV-A00001-00000008",
    amount: 2000,
    status: "refunded",
    originalAmount: 50000,
    paidAmount: 50000,
    refundedAmount: 48000,
    serviceCharge: 2000,
    refundRefs: ["RF-00000001"],
    balanceDue: 0,
  });
  assert.match(html, /REFUNDED/);
  assert.match(html, /RF-00000001/);
  assert.match(html, /50,000/);
  assert.match(html, /48,000/);
  assert.match(html, /2,000/);
});

test("4. Expense edit hydration handles [Recurring Monthly] without duplicating prefix & Expense Voucher PDF generates valid PDF", () => {
  const recurringExpense = {
    id: "exp-rec-1",
    expense_date: "2026-12-01",
    expense_type: "Rent",
    amount: 25000,
    payment_mode: "bank",
    bank_name: "Meezan Bank",
    reference_number: "EXP-000012",
    is_recurring: true,
    recurring_frequency: "monthly",
    notes: "[Recurring Monthly] — Bill/Ref: REC-77 — December office rent",
  };

  const hydrated = hydrateExpenseForEdit(recurringExpense, [
    { id: "acc-bank-1", type: "bank", name: "Meezan Bank" },
  ]);
  assert.equal(hydrated.expenseMode, "recurring");
  assert.equal(hydrated.frequency, "Monthly");
  assert.equal(hydrated.billRef, "REC-77");
  assert.equal(hydrated.notes, "December office rent");

  const rebuiltNotes = buildEditedExpenseNotes({
    isRecurring: true,
    frequency: "Monthly",
    paymentMode: "bank",
    selectedBank: "Meezan Bank",
    billRef: "REC-77",
    notes: "December office rent (revised)",
  });
  assert.equal(
    (rebuiltNotes || "").match(/\[Recurring Monthly\]/g)?.length,
    1,
    "Should never duplicate [Recurring Monthly] tag"
  );

  const evalRes = evaluateExpenseEdit(
    hydrated.initialSnapshot,
    {
      expenseDate: "2026-12-01",
      category: "Rent",
      amount: 28000,
      paymentMode: "bank",
      selectedBank: "Meezan Bank",
      billRef: "REC-77",
      notes: "December office rent (revised)",
      isRecurring: true,
      frequency: "Monthly",
    },
    "Landlord revised rent"
  );
  assert.equal(evalRes.ok, true);
  assert.equal(evalRes.affectsLedger, true);

  const pdfData = buildExpensePdfDataFromRow(recurringExpense, {
    agencyName: "Test Travels",
    brandColor: "#0F5E63",
  });
  const doc = buildExpenseVoucherPdfDoc(pdfData);
  const out = doc.output();
  assert.equal(out.startsWith("%PDF-"), true);
});

test("5. SalesExpensesHub layout & column guardrails across all four tabs", () => {
  const hubSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/pages/SalesExpensesHub.tsx"),
    "utf8"
  );

  // Payment Vouchers: ONE merged actions column after party, NO separate edit or print column
  const vStart = hubSrc.indexOf("const voucherColumns: GridColumn[] = [");
  const vEnd = hubSrc.indexOf("\n  ];", vStart);
  const vBlock = hubSrc.slice(vStart, vEnd);
  assert.equal(vBlock.includes('header: "Edit"'), false);
  assert.equal(vBlock.includes('header: "PDF / Email"'), false);
  const vPartyIdx = vBlock.indexOf('key: "party"');
  const vActionsIdx = vBlock.indexOf('key: "actions"');
  const vModeIdx = vBlock.indexOf('key: "payment_mode"');
  assert.ok(vPartyIdx !== -1 && vActionsIdx !== -1 && vModeIdx !== -1);
  assert.ok(vPartyIdx < vActionsIdx && vActionsIdx < vModeIdx);
  assert.match(vBlock, /header:\s*"PDF \/ Email \/ Edit"/);

  // Expenses: Actions column right after TYPE (is_recurring)
  const eStart = hubSrc.indexOf("const expenseColumns: GridColumn[] = [");
  const eEnd = hubSrc.indexOf("];", eStart);
  const eBlock = hubSrc.slice(eStart, eEnd);
  const eTypeIdx = eBlock.indexOf('key: "is_recurring"');
  const eActionsIdx = eBlock.indexOf('key: "actions"');
  const ePaidIdx = eBlock.indexOf('key: "payment_mode"');
  assert.ok(eTypeIdx !== -1 && eActionsIdx !== -1 && ePaidIdx !== -1);
  assert.ok(eTypeIdx < eActionsIdx && eActionsIdx < ePaidIdx);

  // Booking Invoices: PDF/Email handlers receive enriched `inv`, not `inv._rawInvoice`
  const iStart = hubSrc.indexOf("const invoiceColumns: GridColumn[] = [");
  const iEnd = hubSrc.indexOf("];", iStart);
  const iBlock = hubSrc.slice(iStart, iEnd);
  assert.match(iBlock, /generateBookingInvoicePdf\(buildBookingPdfDataFromInvoice\(inv,\s*branding\)\)/);
  assert.match(iBlock, /openBookingInvoiceEmailDialog\(inv\)/);
});

test("6. Additive migration safety for 20261207120000_expense_edit_atomic_and_refund_sync.sql", () => {
  const sql = fs.readFileSync(
    path.join(
      REPO_ROOT,
      "supabase/migrations/20261207120000_expense_edit_atomic_and_refund_sync.sql"
    ),
    "utf8"
  );
  const nonCommentSql = sql.replace(/--.*$/gm, "");
  assert.equal(/DROP\s+TABLE/i.test(nonCommentSql), false);
  assert.equal(/DROP\s+COLUMN/i.test(nonCommentSql), false);
  assert.match(sql, /ADD COLUMN IF NOT EXISTS updated_at/);
  assert.match(sql, /CREATE OR REPLACE FUNCTION public\.edit_expense_atomic\(/);
  assert.match(sql, /public\._resolve_editor_name\(/);
  assert.match(sql, /public\.assert_agency_scope\(/);
  assert.match(sql, /public\.assert_module_permission\(ARRAY\['expenses'\],\s*'write'\)/);
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema'/);
});

test("7. Reusable TableRowActions component is wired across all 4 tabs in SalesExpensesHub", () => {
  const compSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/components/sales/TableRowActions.tsx"),
    "utf8"
  );
  assert.match(compSrc, /export interface RowActionItem/);
  assert.match(compSrc, /export const TableRowActions/);

  const hubSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/pages/SalesExpensesHub.tsx"),
    "utf8"
  );
  assert.match(hubSrc, /import \{ TableRowActions \} from "@\/components\/sales\/TableRowActions"/);
  const matches = hubSrc.match(/<TableRowActions/g) || [];
  assert.equal(matches.length, 4, "All 4 tabs must render TableRowActions");
});

test("8. Separate backfill script is non-destructive, agency-scoped, and uses canonical RPCs", () => {
  const sql = fs.readFileSync(
    path.join(
      REPO_ROOT,
      "supabase/scripts/backfill_refund_links_and_balances.sql"
    ),
    "utf8"
  );
  const nonCommentSql = sql.replace(/--.*$/gm, "");
  assert.equal(/DROP\s+TABLE/i.test(nonCommentSql), false);
  assert.equal(/DROP\s+COLUMN/i.test(nonCommentSql), false);
  assert.equal(/DELETE\s+FROM/i.test(nonCommentSql), false);
  assert.equal(/TRUNCATE/i.test(nonCommentSql), false);
  assert.match(sql, /agency_id/);
  assert.match(sql, /public\._recompute_booking_refund_status\(/);
  assert.match(sql, /public\.recalculate_party_balance\(/);
});
