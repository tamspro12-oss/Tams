import "./ts-alias-register.mjs";
import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { PDFDocument } from "pdf-lib";

const {
  normalizeWhatsAppPhone,
  buildCleanDocumentFilename,
  buildWhatsAppDocumentMessage,
  buildWaMeUrl,
  canUseWebShareFiles,
  executeFreeWhatsAppShare,
  logWhatsAppShareAudit,
} = await import("../src/lib/whatsappDocumentShare.ts");

const {
  protectPdfBytesWithPassword,
  jsPdfDocToUint8Array,
} = await import("../src/lib/pdfPasswordProtect.ts");

const {
  buildBookingInvoicePdfDoc,
  buildBookingPdfDataFromInvoice,
} = await import("../src/lib/pdf/bookingInvoicePdf.ts");

const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");

test("1. Phone normalization & validation handles Pakistan +92, 03xx, 0092, international, and friendly errors", () => {
  const r1 = normalizeWhatsAppPhone("0300-1234567");
  assert.equal(r1.valid, true);
  assert.equal(r1.normalized, "923001234567");
  assert.equal(r1.display, "+92 300 1234567".replace(/\s+/g, "") ? "+923001234567" : r1.display);

  const r2 = normalizeWhatsAppPhone("0092 321 9876543");
  assert.equal(r2.valid, true);
  assert.equal(r2.normalized, "923219876543");

  const r3 = normalizeWhatsAppPhone("+92 333 5551122");
  assert.equal(r3.valid, true);
  assert.equal(r3.normalized, "923335551122");

  const r4 = normalizeWhatsAppPhone("+44 7700 900123");
  assert.equal(r4.valid, true);
  assert.equal(r4.normalized, "447700900123");

  const empty = normalizeWhatsAppPhone("   ");
  assert.equal(empty.valid, false);
  assert.match(empty.error, /Please enter a WhatsApp phone number/i);

  const badChars = normalizeWhatsAppPhone("abc-12345");
  assert.equal(badChars.valid, false);
  assert.match(badChars.error, /only contain digits/i);

  const shortPk = normalizeWhatsAppPhone("0300-123");
  assert.equal(shortPk.valid, false);
  assert.match(shortPk.error, /11 digits/i);
});

test("2. Clean PDF filenames & branding message never expose UUIDs or hardcoded TAMS Pro Travel Agency", () => {
  assert.equal(
    buildCleanDocumentFilename("Invoice", "INV-A00001-00000008"),
    "Invoice-INV-A00001-00000008.pdf"
  );
  assert.equal(
    buildCleanDocumentFilename(
      "Invoice",
      "INV-A00001-00000008-123e4567-e89b-12d3-a456-426614174000"
    ),
    "Invoice-INV-A00001-00000008.pdf"
  );

  const msg = buildWhatsAppDocumentMessage({
    agencyName: "Al-Haramain Travels",
    recipientName: "Ahmed Khan",
    documentType: "Invoice",
    documentNumber: "INV-A00001-00000008",
    amount: 50000,
  });
  assert.match(msg, /Al-Haramain Travels/);
  assert.match(msg, /INV-A00001-00000008/);
  assert.match(msg, /50,000/);
  assert.equal(/TAMS Pro Travel Agency/i.test(msg), false);

  const fallbackMsg = buildWhatsAppDocumentMessage({
    agencyName: "TAMS Pro Travel Agency",
    recipientName: "Bilal",
    documentType: "Voucher",
    documentNumber: "CRV-00000001",
  });
  assert.equal(/TAMS Pro Travel Agency/i.test(fallbackMsg), false);
  assert.match(fallbackMsg, /our travel agency/i);
});

test("3. Real AES-256 PDF encryption protects generated Invoice PDF in browser memory", async () => {
  const invoice = {
    id: "inv-enc-1",
    invoice_no: "INV-A00001-00000008",
    invoice_date: "2026-12-08",
    service: "Ticket",
    party: { name: "Ahmed Travels" },
    client_amount: 50000,
    paid_amount: 50000,
    payment_status: "paid",
  };
  const doc = buildBookingInvoicePdfDoc(
    buildBookingPdfDataFromInvoice(invoice, {
      agencyName: "Al-Haramain Travels",
      brandColor: "#0F5E63",
    })
  );
  const rawBytes = jsPdfDocToUint8Array(doc);
  const encrypted = await protectPdfBytesWithPassword(rawBytes, "Secret#2026");

  const ascii = Buffer.from(encrypted).toString("latin1");
  assert.equal(ascii.startsWith("%PDF-"), true);
  assert.match(ascii, /\/Encrypt\b/);
  assert.match(ascii, /\/V\s+5/);
  assert.match(ascii, /\/R\s+6/);
  assert.match(ascii, /AESV3/);

  // Unencrypted load must reject without password
  await assert.rejects(
    async () => {
      await PDFDocument.load(encrypted);
    },
    /encrypted/i
  );

  // Too-short password throws friendly validation error without leaking password
  await assert.rejects(
    async () => {
      await protectPdfBytesWithPassword(rawBytes, "12");
    },
    /at least 4 characters/i
  );
});

test("4. Web Share API path shares real File objects when canShare({ files }) is supported", async () => {
  const file1 = new File([new Uint8Array([37, 80, 68, 70])], "Invoice-INV-A00001-00000008.pdf", {
    type: "application/pdf",
  });
  const file2 = new File([new Uint8Array([37, 80, 68, 70])], "Booking-INV-A00001-00000008.pdf", {
    type: "application/pdf",
  });

  let sharedPayload = null;
  const mockNav = {
    canShare: ({ files }) => Array.isArray(files) && files.length > 0,
    share: async (data) => {
      sharedPayload = data;
    },
  };

  assert.equal(canUseWebShareFiles([file1, file2], mockNav), true);

  const res = await executeFreeWhatsAppShare({
    files: [file1, file2],
    normalizedPhone: "923001234567",
    message: "Please find attached Invoice and Booking PDFs.",
    title: "Invoice INV-A00001-00000008",
    nav: mockNav,
  });

  assert.equal(res.status, "shared");
  assert.equal(res.method, "web_share");
  assert.equal(sharedPayload.files.length, 2);
  assert.equal(sharedPayload.files[0].name, "Invoice-INV-A00001-00000008.pdf");
  assert.equal(sharedPayload.files[1].name, "Booking-INV-A00001-00000008.pdf");
});

test("5. Desktop fallback downloads PDFs, opens wa.me in a new tab with noopener,noreferrer, and detects popup blocker", async () => {
  const file = new File([new Uint8Array([37, 80, 68, 70])], "Voucher-CRV-00000008.pdf", {
    type: "application/pdf",
  });
  const openedCalls = [];

  const mockWin = {
    open: (url, target, features) => {
      openedCalls.push({ url, target, features });
      return {};
    },
  };

  const res = await executeFreeWhatsAppShare({
    files: [file],
    normalizedPhone: "923001234567",
    message: "Your voucher is ready.",
    nav: {},
    win: mockWin,
    doc: undefined,
  });

  assert.equal(res.status, "desktop_fallback");
  assert.equal(res.method, "wa_me_fallback");
  assert.equal(res.popupBlocked, false);
  assert.equal(openedCalls.length, 1);
  assert.equal(openedCalls[0].target, "_blank");
  assert.equal(openedCalls[0].features, "noopener,noreferrer");
  assert.equal(
    openedCalls[0].url,
    buildWaMeUrl("923001234567", "Your voucher is ready.")
  );

  // Popup blocker case: window.open returns null
  const blockedRes = await executeFreeWhatsAppShare({
    files: [file],
    normalizedPhone: "923001234567",
    message: "Your voucher is ready.",
    nav: {},
    win: { open: () => null },
    doc: undefined,
  });
  assert.equal(blockedRes.status, "desktop_fallback");
  assert.equal(blockedRes.popupBlocked, true);
});

test("6. Audit log records metadata only and never transmits passwords or PDF bytes", async () => {
  const insertedRows = [];
  const mockSupabase = {
    from: (table) => ({
      insert: async (row) => {
        insertedRows.push({ table, row });
        return { error: null };
      },
    }),
  };

  const ok = await logWhatsAppShareAudit(mockSupabase, {
    agencyId: "agency-uuid-1",
    sharedBy: "user-uuid-1",
    documentType: "invoice",
    documentNumber: "INV-A00001-00000008",
    recipientPhone: "+923001234567",
    attachmentNames: ["Invoice-INV-A00001-00000008.pdf"],
    passwordProtected: true,
    shareMethod: "web_share",
  });

  assert.equal(ok, true);
  assert.equal(insertedRows.length, 1);
  assert.equal(insertedRows[0].table, "whatsapp_share_logs");
  assert.equal("password" in insertedRows[0].row, false);
  assert.equal("pdf" in insertedRows[0].row, false);
  assert.equal(insertedRows[0].row.password_protected, true);
  assert.equal(insertedRows[0].row.share_method, "web_share");
});

test("7. Security & free-only guardrails: zero paid WhatsApp APIs, storage uploads, or signed links", () => {
  const filesToScan = [
    "src/lib/whatsappDocumentShare.ts",
    "src/lib/pdfPasswordProtect.ts",
    "src/components/ShareWhatsAppDialog.tsx",
    "src/components/ShareWhatsAppButton.tsx",
    "src/hooks/useShareDocument.tsx",
  ];

  for (const rel of filesToScan) {
    const content = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assert.equal(/twilio/i.test(content), false, `${rel} must not reference Twilio`);
    assert.equal(/graph\.facebook\.com/i.test(content), false, `${rel} must not call Meta Graph API`);
    assert.equal(/createSignedUrl|getPublicUrl|\.storage\.from\(/i.test(content), false, `${rel} must not upload to Supabase Storage or create signed/public links`);
  }
});

test("8. Additive SQL migration enforces agency RLS and stores metadata only", () => {
  const sql = fs.readFileSync(
    path.join(REPO_ROOT, "supabase/migrations/20261208120000_whatsapp_share_audit_log.sql"),
    "utf8"
  );
  const nonCommentSql = sql.replace(/--.*$/gm, "");
  assert.equal(/DROP\s+TABLE/i.test(nonCommentSql), false);
  assert.equal(/DROP\s+COLUMN/i.test(nonCommentSql), false);
  assert.equal(/storage\.buckets/i.test(nonCommentSql), false);
  assert.equal(/\bpassword\b/i.test(nonCommentSql), false);
  assert.match(sql, /CREATE TABLE IF NOT EXISTS public\.whatsapp_share_logs/);
  assert.match(sql, /ENABLE ROW LEVEL SECURITY/);
  assert.match(sql, /current_user_agency_id\(\)/);
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema'/);
});

test("9. WhatsApp share is wired across SalesExpensesHub, QuickView dialogs, Quotations, Reports, Statements, Ledgers, and Umrah Calculator", () => {
  const requiredMounts = [
    "src/pages/SalesExpensesHub.tsx",
    "src/components/vouchers/InvoiceQuickViewDialog.tsx",
    "src/components/vouchers/VoucherQuickViewDialog.tsx",
    "src/pages/Quotations.tsx",
    "src/components/reports/ReportExportDialog.tsx",
    "src/components/parties/SendStatementDialog.tsx",
    "src/components/accounts/AgencyLedgerTab.tsx",
    "src/components/accounts/StatementsTab.tsx",
    "src/pages/UmrahCalculator.tsx",
    "src/components/bookings/DirectBookingDetailModal.tsx",
    "src/components/bookings/PartyLedgerAndStatement.tsx",
    "src/components/VendorAgingReport.tsx",
    "src/components/MobileClientCard.tsx",
  ];

  for (const rel of requiredMounts) {
    const src = fs.readFileSync(path.join(REPO_ROOT, rel), "utf8");
    assert.match(
      src,
      /ShareWhatsAppDialog/,
      `${rel} must mount ShareWhatsAppDialog`
    );
  }
});

