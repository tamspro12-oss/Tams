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
  buildWhatsAppWebUrl,
  isMobileWhatsAppShareDevice,
  openBlankWhatsAppTab,
  canUseWebShareFiles,
  executeFreeWhatsAppShare,
  logWhatsAppShareAudit,
} = await import("../src/lib/whatsappDocumentShare.ts");

const {
  protectPdfBytesWithPassword,
  jsPdfDocToUint8Array,
} = await import("../src/lib/pdfPasswordProtect.ts");

const {
  buildShareMessage,
  sanitizeBrandingAgencyName,
} = await import("../src/lib/shareMessageBuilder.ts");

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
  assert.equal(/\bTams\b/i.test(fallbackMsg), false);
  assert.match(fallbackMsg, /Travel Agency/i);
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

test("4. Device detection routes Mac/Windows/Linux desktop to desktop flow (never navigator.share) and mobile/iPad to Web Share", async () => {
  assert.equal(
    isMobileWhatsAppShareDevice(
      { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0", maxTouchPoints: 0 },
      {}
    ),
    false
  );
  assert.equal(
    isMobileWhatsAppShareDevice(
      { userAgent: "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Edg/131.0.0.0", maxTouchPoints: 0 },
      {}
    ),
    false
  );
  assert.equal(
    isMobileWhatsAppShareDevice(
      { userAgent: "Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 Chrome/131.0.0.0", maxTouchPoints: 0 },
      {}
    ),
    false
  );
  assert.equal(
    isMobileWhatsAppShareDevice(
      { userAgent: "Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 Mobile Safari/537.36", maxTouchPoints: 5 },
      { ontouchstart: null }
    ),
    true
  );
  assert.equal(
    isMobileWhatsAppShareDevice(
      { userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 Mobile/15E148 Safari/604.1", maxTouchPoints: 5 },
      { ontouchstart: null }
    ),
    true
  );
  // iPadOS reporting as Macintosh with multi-touch > 1
  assert.equal(
    isMobileWhatsAppShareDevice(
      { userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 Safari/605.1.15", maxTouchPoints: 5 },
      { ontouchstart: null }
    ),
    true
  );

  // Mobile Web Share API path
  const file1 = new File([new Uint8Array([37, 80, 68, 70])], "Invoice-INV-A00001-00000008.pdf", {
    type: "application/pdf",
  });
  const file2 = new File([new Uint8Array([37, 80, 68, 70])], "Booking-INV-A00001-00000008.pdf", {
    type: "application/pdf",
  });

  let sharedPayload = null;
  const mockMobileNav = {
    userAgent: "Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X)",
    maxTouchPoints: 5,
    canShare: ({ files }) => Array.isArray(files) && files.length > 0,
    share: async (data) => {
      sharedPayload = data;
    },
  };

  assert.equal(canUseWebShareFiles([file1, file2], mockMobileNav), true);

  const res = await executeFreeWhatsAppShare({
    files: [file1, file2],
    normalizedPhone: "923001234567",
    message: "Please find attached Invoice and Booking PDFs.",
    title: "Invoice INV-A00001-00000008",
    nav: mockMobileNav,
    win: { ontouchstart: null },
  });

  assert.equal(res.status, "shared");
  assert.equal(res.method, "mobile-share");
  assert.equal(sharedPayload.files.length, 2);

  // Cancelled mobile share (AbortError) returns cancelled cleanly without throwing
  const cancelRes = await executeFreeWhatsAppShare({
    files: [file1],
    normalizedPhone: "923001234567",
    message: "Invoice",
    isMobile: true,
    nav: {
      canShare: () => true,
      share: async () => {
        const err = new Error("User cancelled");
        err.name = "AbortError";
        throw err;
      },
    },
  });
  assert.equal(cancelRes.status, "cancelled");
  assert.equal(cancelRes.method, "mobile-share");
});

test("5. Desktop Chrome with navigator.canShare present NEVER calls navigator.share, points pre-opened tab to web.whatsapp.com (digits only), and handles popup blocker", async () => {
  const file = new File([new Uint8Array([37, 80, 68, 70])], "Voucher-CRV-00000008.pdf", {
    type: "application/pdf",
  });
  let shareCalled = false;

  const mockDesktopNav = {
    userAgent: "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 Chrome/131.0.0.0",
    maxTouchPoints: 0,
    canShare: () => true,
    share: async () => {
      shareCalled = true;
    },
  };

  const preOpenedTab = {
    closed: false,
    opener: "parent",
    location: { href: "about:blank" },
  };
  const openedBlank = openBlankWhatsAppTab({
    open: (url, target) => {
      assert.equal(url, "about:blank");
      assert.equal(target, "_blank");
      return preOpenedTab;
    },
  });
  assert.equal(openedBlank, preOpenedTab);
  assert.equal(preOpenedTab.opener, null);

  const res = await executeFreeWhatsAppShare({
    files: [file],
    normalizedPhone: "923001234567",
    message: "Your voucher is ready.",
    nav: mockDesktopNav,
    win: { open: () => ({}) },
    doc: undefined,
    preOpenedTab,
  });

  assert.equal(shareCalled, false, "Desktop MUST NEVER call navigator.share");
  assert.equal(res.status, "desktop_fallback");
  assert.equal(res.method, "desktop-download");
  assert.equal(res.popupBlocked, false);
  assert.equal(
    preOpenedTab.location.href,
    buildWhatsAppWebUrl("923001234567", "Your voucher is ready.")
  );
  assert.match(preOpenedTab.location.href, /^https:\/\/web\.whatsapp\.com\/send\?phone=923001234567&text=/);
  assert.equal(
    res.fallbackUrl,
    buildWaMeUrl("923001234567", "Your voucher is ready.")
  );

  // Popup blocker case: preOpenedTab is null and fallback window.open returns null
  const blockedRes = await executeFreeWhatsAppShare({
    files: [file],
    normalizedPhone: "923001234567",
    message: "Your voucher is ready.",
    nav: mockDesktopNav,
    win: { open: () => null },
    doc: undefined,
    preOpenedTab: null,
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
    shareMethod: "mobile-share",
  });

  assert.equal(ok, true);
  assert.equal(insertedRows.length, 1);
  assert.equal(insertedRows[0].table, "whatsapp_share_logs");
  assert.equal("password" in insertedRows[0].row, false);
  assert.equal("pdf" in insertedRows[0].row, false);
  assert.equal(insertedRows[0].row.password_protected, true);
  assert.equal(insertedRows[0].row.share_method, "mobile-share");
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
  assert.match(sql, /'mobile-share',\s*'desktop-download'/);
  assert.match(sql, /NOTIFY pgrst,\s*'reload schema'/);

  const dialogSrc = fs.readFileSync(
    path.join(REPO_ROOT, "src/components/ShareWhatsAppDialog.tsx"),
    "utf8"
  );
  assert.match(dialogSrc, /openBlankWhatsAppTab\(window\)/);
  assert.match(dialogSrc, /preOpenedTab\.close\(\)/);
  assert.match(dialogSrc, /finally\s*\{\s*setSending\(false\)/);
  assert.match(dialogSrc, /PDF downloaded\. In WhatsApp Web, drag the file into the chat or click the attach \(paperclip\) button, then press Send\./);
  assert.match(dialogSrc, /Download again/);
  assert.match(dialogSrc, /Open WhatsApp again/);
  assert.match(dialogSrc, /PDF downloaded, WhatsApp opened/);
  assert.match(dialogSrc, /buildShareMessage/);
  assert.match(dialogSrc, /isMessageManuallyEdited/);
  assert.match(dialogSrc, /templates\.ui\.resetMessage/);
  assert.match(dialogSrc, /templates\.ui\.selectAtLeastOnePdf/);
  assert.match(dialogSrc, /templates\.ui\.howItWorksDesktop/);
  assert.match(dialogSrc, /templates\.ui\.howItWorksDesktopTip/);
  assert.match(dialogSrc, /templates\.ui\.howItWorksMobile/);
  assert.match(dialogSrc, /isMobileDevice/);
  assert.match(dialogSrc, /getBrandingAsync\(\)/);
});

test("10. Dynamic shareMessageBuilder follows exact attachment, amount, branding, and no-duplication rules", () => {
  // 1) Invoice PDF only
  const invOnly = buildShareMessage({
    documentType: "invoice",
    documentNumber: "INV-A00001-00000005",
    recipientName: "Ahmed Khan",
    agencyName: "Al-Haramain Travels",
    amount: 20000,
    selectedAttachmentKeys: ["invoice_pdf"],
  });
  assert.equal(
    invOnly,
    "Dear Ahmed Khan,\n\nPlease find attached your Invoice INV-A00001-00000005.\n\nAmount: PKR 20,000\n\nRegards,\nAl-Haramain Travels"
  );

  // 2) Booking PDF only -> NO amount line
  const bkgOnly = buildShareMessage({
    documentType: "invoice",
    documentNumber: "INV-A00001-00000005",
    recipientName: "Ahmed Khan",
    agencyName: "Al-Haramain Travels",
    amount: 20000,
    selectedAttachmentKeys: ["booking_pdf"],
  });
  assert.equal(
    bkgOnly,
    "Dear Ahmed Khan,\n\nPlease find attached your Booking INV-A00001-00000005.\n\nRegards,\nAl-Haramain Travels"
  );
  assert.equal(/Amount:/i.test(bkgOnly), false);

  // 3) Both Invoice + Booking ticked
  const bothMsg = buildShareMessage({
    documentType: "invoice",
    documentNumber: "INV-A00001-00000005",
    recipientName: "Ahmed Khan",
    agencyName: "Al-Haramain Travels",
    amount: 20000,
    selectedAttachmentKeys: ["invoice_pdf", "booking_pdf"],
  });
  assert.equal(
    bothMsg,
    "Dear Ahmed Khan,\n\nPlease find attached your Invoice and Booking INV-A00001-00000005.\n\nAmount: PKR 20,000\n\nRegards,\nAl-Haramain Travels"
  );
  assert.equal((bothMsg.match(/INV-A00001-00000005/g) || []).length, 1);

  // 4) Receipt Voucher (CRV) & Payment Voucher (CPV)
  const crvMsg = buildShareMessage({
    documentType: "voucher",
    documentNumber: "CRV-00000008",
    voucherDirection: "received",
    recipientName: "Ahmed Khan",
    agencyName: "Al-Haramain Travels",
    amount: 15000,
  });
  assert.match(crvMsg, /Please find attached your Receipt Voucher CRV-00000008\./);
  assert.match(crvMsg, /Amount: PKR 15,000/);

  const cpvMsg = buildShareMessage({
    documentType: "voucher",
    documentNumber: "CPV-00000004",
    voucherDirection: "paid",
    recipientName: "PIA",
    agencyName: "Al-Haramain Travels",
    amount: 12000,
  });
  assert.match(cpvMsg, /Please find attached your Payment Voucher CPV-00000004\./);
  assert.match(cpvMsg, /Amount: PKR 12,000/);

  // 5) Expense Voucher (with and without party)
  const expNoParty = buildShareMessage({
    documentType: "expense",
    documentNumber: "EXP-000012",
    agencyName: "Al-Haramain Travels",
    amount: 5000,
  });
  assert.ok(expNoParty.startsWith("Hello,\n\nPlease find attached the Expense Voucher EXP-000012."));
  assert.match(expNoParty, /Amount: PKR 5,000/);

  const expWithParty = buildShareMessage({
    documentType: "expense",
    documentNumber: "EXP-000012",
    recipientName: "Office Landlord",
    agencyName: "Al-Haramain Travels",
    amount: 5000,
  });
  assert.ok(expWithParty.startsWith("Dear Office Landlord,"));

  // 6) Refund / Void
  const refundMsg = buildShareMessage({
    documentType: "refund",
    documentNumber: "RF-00000001",
    linkedInvoiceNumber: "INV-A00001-00000008",
    recipientName: "Ahmed Khan",
    agencyName: "Al-Haramain Travels",
    amount: 48000,
  });
  assert.match(
    refundMsg,
    /Please find attached your Refund RF-00000001 against Invoice INV-A00001-00000008\./
  );
  assert.match(refundMsg, /Refund Amount: PKR 48,000/);

  // 7) Quotation
  const quoteMsg = buildShareMessage({
    documentType: "quotation",
    documentNumber: "QT-0001",
    recipientName: "Bilal",
    agencyName: "Al-Haramain Travels",
    amount: 125000,
  });
  assert.match(quoteMsg, /Please find attached your Quotation QT-0001\./);
  assert.match(quoteMsg, /Quoted Amount: PKR 125,000/);

  // 8) Statement / Ledger / Report
  const stmtWithBal = buildShareMessage({
    documentType: "statement",
    periodLabel: "01 Dec 2026 to 08 Dec 2026",
    closingBalance: 35000,
    recipientName: "Ahmed Khan",
    agencyName: "Al-Haramain Travels",
  });
  assert.match(
    stmtWithBal,
    /Please find attached your Account Statement for 01 Dec 2026 to 08 Dec 2026\./
  );
  assert.match(stmtWithBal, /Closing Balance: PKR 35,000/);

  const stmtNoBal = buildShareMessage({
    documentType: "ledger",
    periodLabel: "Dec 2026",
    agencyName: "Al-Haramain Travels",
  });
  assert.equal(/Closing Balance:/i.test(stmtNoBal), false);

  // 9) Placeholder agency names ("Tams", "TAMS Pro") & emails/UUIDs stripped
  assert.equal(sanitizeBrandingAgencyName("Tams"), "Travel Agency");
  assert.equal(sanitizeBrandingAgencyName("TAMS Pro"), "Travel Agency");
  assert.equal(sanitizeBrandingAgencyName("Al-Haramain Travels"), "Al-Haramain Travels");
  const stripped = buildShareMessage({
    documentType: "invoice",
    documentNumber: "INV-100 123e4567-e89b-12d3-a456-426614174000",
    recipientName: "Ahmed ahmed@example.com",
    agencyName: "Tams",
    amount: 1000,
    selectedAttachmentKeys: ["invoice_pdf"],
  });
  assert.equal(/ahmed@example\.com/i.test(stripped), false);
  assert.equal(/123e4567/i.test(stripped), false);
  assert.equal(/\bTams\b/i.test(stripped), false);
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

