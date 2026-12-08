import {
  getShareMessageTemplates,
  type ShareMessageLocale,
} from "@/lib/shareMessageTemplates";
import type { WhatsAppDocumentType } from "@/lib/whatsappDocumentShare";

const UUID_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;
const EMAIL_REGEX = /[a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,}/g;

function cleanShareText(value: string | null | undefined): string {
  if (typeof value !== "string") return "";
  return value
    .replace(UUID_REGEX, "")
    .replace(EMAIL_REGEX, "")
    .replace(/\s+/g, " ")
    .trim();
}

/**
 * Resolves the agency name from Settings > Branding and blocks platform
 * placeholder names ("Tams", "TAMS Pro", "TAMS Pro Travel Agency").
 */
export function sanitizeBrandingAgencyName(
  agencyName?: string | null,
  locale: ShareMessageLocale = "en"
): string {
  const templates = getShareMessageTemplates(locale);
  const cleaned = cleanShareText(agencyName);
  if (!cleaned || /^tams(\s*pro)?(\s+travel\s+agency)?$/i.test(cleaned)) {
    return templates.defaultAgencyFallback;
  }
  return cleaned;
}

function formatShareAmount(amount: number): string {
  return Math.round(amount).toLocaleString("en-PK");
}

export interface BuildShareMessageInput {
  documentType: WhatsAppDocumentType;
  documentTypeLabel?: string | null;
  documentNumber?: string | null;
  recipientName?: string | null;
  agencyName?: string | null;
  amount?: number | null;
  currency?: string;
  selectedAttachmentKeys?: string[];
  voucherDirection?: "received" | "paid";
  linkedInvoiceNumber?: string | null;
  periodLabel?: string | null;
  closingBalance?: number | null;
  locale?: ShareMessageLocale;
}

/**
 * Single shared message builder driven by document type and currently ticked PDF attachments.
 * Each document number appears at most once; never includes UUIDs, internal IDs, or email addresses.
 */
export function buildShareMessage({
  documentType,
  documentTypeLabel,
  documentNumber,
  recipientName,
  agencyName,
  amount,
  currency = "PKR",
  selectedAttachmentKeys = [],
  voucherDirection,
  linkedInvoiceNumber,
  periodLabel,
  closingBalance,
  locale = "en",
}: BuildShareMessageInput): string {
  const templates = getShareMessageTemplates(locale);
  const safeAgency = sanitizeBrandingAgencyName(agencyName, locale);
  const cleanRecipient = cleanShareText(recipientName);
  const cleanDocNumber = cleanShareText(documentNumber);
  const cleanLinkedInv = cleanShareText(linkedInvoiceNumber);
  const cleanPeriod = cleanShareText(periodLabel);
  const cleanCurrency = cleanShareText(currency) || "PKR";

  const greeting = cleanRecipient
    ? templates.greetingWithName(cleanRecipient)
    : templates.greetingDefault;

  let attachmentLine = "";
  let amountLine = "";

  const hasValidAmount =
    typeof amount === "number" && Number.isFinite(amount) && amount > 0;

  if (documentType === "invoice" || documentType === "booking") {
    const keys = new Set(selectedAttachmentKeys);
    const hasInvoice =
      keys.size > 0
        ? keys.has("invoice_pdf")
        : documentType === "invoice";
    const hasBooking =
      keys.size > 0
        ? keys.has("booking_pdf")
        : documentType === "booking";

    if (hasInvoice && hasBooking) {
      attachmentLine = templates.attachmentLines.invoiceAndBooking(cleanDocNumber);
      if (hasValidAmount) {
        amountLine = templates.amountLines.amount(
          cleanCurrency,
          formatShareAmount(amount)
        );
      }
    } else if (hasBooking && !hasInvoice) {
      attachmentLine = templates.attachmentLines.bookingOnly(cleanDocNumber);
      // Booking PDF only -> NO amount line
    } else {
      attachmentLine = templates.attachmentLines.invoiceOnly(cleanDocNumber);
      if (hasValidAmount) {
        amountLine = templates.amountLines.amount(
          cleanCurrency,
          formatShareAmount(amount)
        );
      }
    }
  } else if (documentType === "voucher") {
    const isReceipt =
      voucherDirection === "received" || /^CRV\b/i.test(cleanDocNumber);
    const isPayment =
      voucherDirection === "paid" || /^CPV\b/i.test(cleanDocNumber);

    attachmentLine = isReceipt
      ? templates.attachmentLines.receiptVoucher(cleanDocNumber)
      : isPayment
        ? templates.attachmentLines.paymentVoucher(cleanDocNumber)
        : templates.attachmentLines.genericVoucher(cleanDocNumber);

    if (hasValidAmount) {
      amountLine = templates.amountLines.amount(
        cleanCurrency,
        formatShareAmount(amount)
      );
    }
  } else if (documentType === "expense") {
    attachmentLine = templates.attachmentLines.expenseVoucher(cleanDocNumber);
    if (hasValidAmount) {
      amountLine = templates.amountLines.amount(
        cleanCurrency,
        formatShareAmount(amount)
      );
    }
  } else if (documentType === "refund") {
    attachmentLine = cleanLinkedInv
      ? templates.attachmentLines.refundWithInvoice(
          cleanDocNumber || "RF",
          cleanLinkedInv
        )
      : templates.attachmentLines.refundOnly(cleanDocNumber);

    if (hasValidAmount) {
      amountLine = templates.amountLines.refundAmount(
        cleanCurrency,
        formatShareAmount(amount)
      );
    }
  } else if (documentType === "quotation") {
    attachmentLine = templates.attachmentLines.quotation(cleanDocNumber);
    if (hasValidAmount) {
      amountLine = templates.amountLines.quotedAmount(
        cleanCurrency,
        formatShareAmount(amount)
      );
    }
  } else if (
    documentType === "statement" ||
    documentType === "ledger" ||
    documentType === "report"
  ) {
    const effectivePeriod = cleanPeriod || cleanDocNumber;
    attachmentLine = effectivePeriod
      ? templates.attachmentLines.statementForPeriod(effectivePeriod)
      : templates.attachmentLines.statementGeneric;

    if (typeof closingBalance === "number" && Number.isFinite(closingBalance)) {
      amountLine = templates.amountLines.closingBalance(
        cleanCurrency,
        formatShareAmount(Math.abs(closingBalance))
      );
    }
  } else {
    const cleanTypeLabel = cleanShareText(documentTypeLabel) || "Document";
    attachmentLine = templates.attachmentLines.otherDocument(
      cleanTypeLabel,
      cleanDocNumber || undefined
    );
    if (hasValidAmount) {
      amountLine = templates.amountLines.amount(
        cleanCurrency,
        formatShareAmount(amount)
      );
    }
  }

  const sections: string[] = [greeting, "", attachmentLine];
  if (amountLine) {
    sections.push("", amountLine);
  }
  sections.push("", templates.signOffLabel, safeAgency);

  return sections.join("\n");
}

