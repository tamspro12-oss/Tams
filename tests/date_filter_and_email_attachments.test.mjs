import "./ts-alias-register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const {
  DATE_RANGE_PRESETS,
  getDateRangeForPreset,
  getDateRangeYmd,
  formatDateRangeLabel,
  isDateWithinPreset,
} = await import("../src/lib/dateFilterUtils.ts");

const { resolveStatementDateRange } = await import("../src/lib/accountStatementUtils.ts");
const { resolveLedgerFilterDates, resolveStatementPeriod } = await import("../src/lib/partyLedger.ts");
const {
  hasBookingPdfForInvoice,
  buildSelectedEmailAttachments,
} = await import("../src/lib/invoiceEmailAttachments.ts");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("DateRangeFilter presets: exact 5 options in exact order, no removed presets", () => {
  assert.deepEqual(
    DATE_RANGE_PRESETS.map((p) => p.label),
    ["Today", "This Month", "This Year", "All Time", "Custom Range"]
  );
  assert.deepEqual(
    DATE_RANGE_PRESETS.map((p) => p.key),
    ["today", "this_month", "this_year", "all", "custom"]
  );
});

test("Shared date helper calculates exact boundaries for Today, This Month, This Year, All Time, Custom Range", () => {
  const anchor = new Date(2026, 11, 3, 12, 0, 0); // 2026-12-03

  assert.deepEqual(getDateRangeYmd("today", undefined, undefined, anchor), {
    fromDate: "2026-12-03",
    toDate: "2026-12-03",
  });

  assert.deepEqual(getDateRangeYmd("this_month", undefined, undefined, anchor), {
    fromDate: "2026-12-01",
    toDate: "2026-12-31",
  });

  assert.deepEqual(getDateRangeYmd("this_year", undefined, undefined, anchor), {
    fromDate: "2026-01-01",
    toDate: "2026-12-31",
  });

  assert.deepEqual(getDateRangeYmd("all", undefined, undefined, anchor), {
    fromDate: null,
    toDate: null,
  });

  assert.deepEqual(getDateRangeYmd("custom", "2026-12-03", "2026-12-10", anchor), {
    fromDate: "2026-12-03",
    toDate: "2026-12-10",
  });

  assert.equal(getDateRangeForPreset("custom", "2026-12-10", "2026-12-03", anchor), null);
  assert.equal(
    formatDateRangeLabel({ preset: "custom", customFrom: "2026-12-03", customTo: "2026-12-10" }),
    "03 Dec - 10 Dec"
  );

  assert.equal(isDateWithinPreset("2026-12-05", "custom", "2026-12-03", "2026-12-10"), true);
  assert.equal(isDateWithinPreset("2026-12-11", "custom", "2026-12-03", "2026-12-10"), false);
  assert.equal(isDateWithinPreset("2020-01-01", "all"), true);
});

test("Account statement and party ledger helpers delegate to shared date calculation", () => {
  const anchor = new Date(2026, 11, 3, 12, 0, 0);

  assert.deepEqual(resolveStatementDateRange("today", undefined, undefined, anchor), {
    fromDate: "2026-12-03",
    toDate: "2026-12-03",
  });
  assert.deepEqual(resolveStatementDateRange("this_month", undefined, undefined, anchor), {
    fromDate: "2026-12-01",
    toDate: "2026-12-31",
  });
  assert.deepEqual(resolveStatementDateRange("this_year", undefined, undefined, anchor), {
    fromDate: "2026-01-01",
    toDate: "2026-12-31",
  });
  assert.deepEqual(resolveStatementDateRange("all", undefined, undefined, anchor), {
    fromDate: "",
    toDate: "",
  });

  assert.deepEqual(resolveLedgerFilterDates("this_month", undefined, undefined, "2026-12-03"), {
    fromDate: "2026-12-01",
    toDate: "2026-12-31",
  });
  assert.deepEqual(resolveLedgerFilterDates("all", undefined, undefined, "2026-12-03"), {
    fromDate: null,
    toDate: null,
  });

  const stmtThisYear = resolveStatementPeriod("this_year", null, null, "2026-12-03");
  assert.equal(stmtThisYear.fromDate, "2026-01-01");
  assert.equal(stmtThisYear.toDate, "2026-12-03");
});

test("Every page preserves its exact default and uses shared DateRangeFilter", () => {
  const checks = [
    { file: "src/pages/Dashboard.tsx", expectedDefault: 'preset: "this_month"' },
    { file: "src/pages/SalesExpensesHub.tsx", expectedDefault: 'preset: "this_month"' },
    { file: "src/pages/Queries.tsx", expectedDefault: 'preset: "this_month"' },
    { file: "src/pages/Quotations.tsx", expectedDefault: 'preset: "this_month"' },
    { file: "src/pages/NotificationsHub.tsx", expectedDefault: 'preset: "this_month"' },
    { file: "src/pages/EmailHistory.tsx", expectedDefault: "preset: 'this_month'" },
    { file: "src/components/parties/PartyLedgerView.tsx", expectedDefault: 'preset: "all"' },
    { file: "src/components/parties/SendStatementDialog.tsx", expectedDefault: 'preset: "this_month"' },
    { file: "src/components/design-system/FilterBar.tsx", expectedDefault: 'dateRange: "this_month"' },
    { file: "src/components/reports/ReportExportDialog.tsx", expectedDefault: 'initialDateRange = "this_month"' },
    { file: "src/components/bookings/PartyLedgerAndStatement.tsx", expectedDefault: 'preset: "all"' },
    { file: "src/components/VendorLedgerView.tsx", expectedDefault: "preset: 'all'" },
    { file: "src/components/accounts/AgencyLedgerTab.tsx", expectedDefault: 'preset: "this_month"' },
    { file: "src/components/accounts/StatementsTab.tsx", expectedDefault: 'preset: "this_month"' },
  ];

  for (const { file, expectedDefault } of checks) {
    const src = fs.readFileSync(path.join(REPO_ROOT, file), "utf8");
    assert.ok(src.includes(expectedDefault), `${file} missing expected default: ${expectedDefault}`);
    if (file !== "src/pages/ReportsHub.tsx") {
      assert.ok(src.includes("DateRangeFilter"), `${file} should use DateRangeFilter`);
    }
  }
});

test("Email attachments: (a) both selected sends 2, (b) only invoice sends 1, (c) only booking sends 1, (d) none blocks send", async () => {
  const makeInputs = (includePrimary, includeBooking) => {
    let invoiceCalls = 0;
    let bookingCalls = 0;

    return {
      getCounts: () => ({ invoiceCalls, bookingCalls }),
      run: () =>
        buildSelectedEmailAttachments({
          agencyName: "Al-Haramain Travels",
          hasExtras: true,
          includePrimary,
          primaryFileName: "Invoice_INV-001.pdf",
          extraChecked: { booking_pdf: includeBooking },
          extraAttachments: [
            {
              key: "booking_pdf",
              label: "Booking PDF",
              fileName: "Booking_INV-001.pdf",
              defaultChecked: true,
              build: async () => {
                bookingCalls += 1;
                return "BOOKING_BASE64";
              },
            },
          ],
          buildPdfAndBody: async (_agencyName, opts) => {
            if (opts?.includePrimaryPdf !== false) {
              invoiceCalls += 1;
              return { pdfBase64: "INVOICE_BASE64", htmlBody: "<p>Invoice</p>" };
            }
            return { pdfBase64: "", htmlBody: "<p>Invoice</p>" };
          },
        }),
    };
  };

  // (a) Both selected -> 2 attachments
  const both = makeInputs(true, true);
  const resBoth = await both.run();
  assert.equal(resBoth.error, undefined);
  assert.deepEqual(
    resBoth.attachments.map((a) => a.name),
    ["Invoice_INV-001.pdf", "Booking_INV-001.pdf"]
  );
  assert.deepEqual(both.getCounts(), { invoiceCalls: 1, bookingCalls: 1 });

  // (b) Only invoice selected -> 1 attachment, booking generator not called
  const onlyInv = makeInputs(true, false);
  const resInv = await onlyInv.run();
  assert.equal(resInv.error, undefined);
  assert.deepEqual(
    resInv.attachments.map((a) => a.name),
    ["Invoice_INV-001.pdf"]
  );
  assert.deepEqual(onlyInv.getCounts(), { invoiceCalls: 1, bookingCalls: 0 });

  // (c) Only booking selected -> 1 attachment, invoice generator not called
  const onlyBook = makeInputs(false, true);
  const resBook = await onlyBook.run();
  assert.equal(resBook.error, undefined);
  assert.deepEqual(
    resBook.attachments.map((a) => a.name),
    ["Booking_INV-001.pdf"]
  );
  assert.deepEqual(onlyBook.getCounts(), { invoiceCalls: 0, bookingCalls: 1 });

  // (d) Neither selected -> blocks send with exact message, neither generator called
  const none = makeInputs(false, false);
  const resNone = await none.run();
  assert.equal(resNone.error, "Select at least one attachment");
  assert.deepEqual(resNone.attachments, []);
  assert.deepEqual(none.getCounts(), { invoiceCalls: 0, bookingCalls: 0 });
});

test("hasBookingPdfForInvoice hides booking PDF when invoice has no booking data", () => {
  assert.equal(hasBookingPdfForInvoice(null), false);
  assert.equal(hasBookingPdfForInvoice({ invoice_no: "INV-1", client_amount: 5000 }), false);
  assert.equal(
    hasBookingPdfForInvoice({ invoice_no: "INV-2", service: "Ticket", has_booking_pdf: false }),
    false
  );
  assert.equal(hasBookingPdfForInvoice({ invoice_no: "INV-3", service: "Ticket" }), true);
  assert.equal(hasBookingPdfForInvoice({ invoice_no: "INV-4", pnr: "ABC123" }), true);
});

