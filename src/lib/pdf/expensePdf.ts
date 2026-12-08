import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatPdfEditedNote, parseExpenseMetadataFromNotes } from "@/lib/documentEditHelpers";
import {
  DEFAULT_BRAND_COLOR,
  drawBrandLogo,
  enrichWithCachedBranding,
  ensureReadableOnWhite,
  formatBrandingContactParts,
  getContrastTextRgb,
  hexToRgb,
  resolveAgencyBrandingFromRecords,
  tintRgb,
  type AgencyBranding,
  type RgbTuple,
} from "@/lib/pdf/agencyBranding";
import { openPdfInNewTab } from "@/lib/pdf/openPdfInNewTab";

export interface ExpenseVoucherPdfData {
  expenseNo: string;
  expenseDate: string;
  category: string;
  expenseTypeLabel: string;
  paidFrom: string;
  referenceNo?: string;
  particulars?: string;
  amount: number;
  isEdited?: boolean;
  lastEditedAt?: string | null;
  branding?: AgencyBranding;
}

const TEXT_BODY: RgbTuple = [30, 41, 59];
const TEXT_MUTED: RgbTuple = [100, 116, 139];
const BORDER_LIGHT: RgbTuple = [226, 232, 240];

function resolveBranding(input?: AgencyBranding): AgencyBranding {
  return enrichWithCachedBranding(
    input ??
      resolveAgencyBrandingFromRecords({
        signupAgencyName: null,
        invoiceTemplate: { themeColor: DEFAULT_BRAND_COLOR },
      })
  );
}

export function buildExpensePdfDataFromRow(
  e: any,
  branding?: AgencyBranding
): ExpenseVoucherPdfData {
  const meta = parseExpenseMetadataFromNotes(e?.notes);
  const expenseNo =
    String(
      e?.reference_number ||
        e?.reference_no ||
        (e?.id ? `EXP-${String(e.id).slice(0, 6).toUpperCase()}` : "EXP-1001")
    ).trim();
  const expenseDate = String(
    e?.expense_date || (e?.created_at ? String(e.created_at).slice(0, 10) : "")
  ).trim();
  const category = String(e?.expense_type || e?.category || "General").trim();
  const isRecurring =
    Boolean(e?.is_recurring && !e?.recurring_parent_id) || meta.isRecurringFromNotes;
  const freq = String(
    e?.recurring_frequency || meta.frequencyFromNotes || "Monthly"
  ).trim();
  const capitalizedFreq = freq
    ? freq.charAt(0).toUpperCase() + freq.slice(1).toLowerCase()
    : "Monthly";
  const expenseTypeLabel = isRecurring
    ? `Recurring (${capitalizedFreq})`
    : "Normal";
  const bankName = String(e?.bank_name || meta.bankFromNotes || "").trim();
  const paidFrom =
    String(e?.payment_mode || "cash").toLowerCase() === "bank"
      ? bankName
        ? `Bank (${bankName})`
        : "Bank Account"
      : "Cash in Hand";
  const referenceNo =
    String(meta.billRefFromNotes || e?.reference_number || e?.reference_no || "").trim() ||
    undefined;
  const particulars = meta.cleanNotes || String(e?.notes || "").trim() || undefined;

  return {
    expenseNo,
    expenseDate,
    category,
    expenseTypeLabel,
    paidFrom,
    referenceNo,
    particulars,
    amount: Math.max(0, Number(e?.amount) || 0),
    isEdited: Boolean(e?.is_edited),
    lastEditedAt: e?.last_edited_at || null,
    branding,
  };
}

export function buildExpenseVoucherPdfDoc(data: ExpenseVoucherPdfData): jsPDF {
  const branding = resolveBranding(data.branding);
  const primaryRgb = hexToRgb(branding.brandColor);
  const readablePrimary = ensureReadableOnWhite(primaryRgb);
  const contrastOnPrimary = getContrastTextRgb(primaryRgb);
  const softTint = tintRgb(primaryRgb, 0.93);

  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Top Header Bar
  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, pageWidth, 30, "F");

  let leftTextX = 14;
  if (branding.logo) {
    const logoRes = drawBrandLogo(doc, branding.logo, 14, 5, 22, 18, "left", {
      backing: "white-pill",
    });
    if (logoRes.rendered) {
      leftTextX = 14 + logoRes.width + 4;
    }
  }

  doc.setTextColor(...contrastOnPrimary);
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(branding.agencyName, leftTextX, 13);

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text("EXPENSE VOUCHER", leftTextX, 20.5);

  const contactParts = formatBrandingContactParts(branding);
  if (contactParts.length > 0) {
    doc.setFontSize(7.5);
    const hdrLine = doc.splitTextToSize(contactParts.join("  |  "), 78).slice(0, 2);
    doc.text(hdrLine, pageWidth - 14, 13, { align: "right" });
  }

  // Accent line
  doc.setFillColor(...readablePrimary);
  doc.rect(0, 29, pageWidth, 1.5, "F");

  let y = 40;
  doc.setTextColor(...TEXT_BODY);
  doc.setFontSize(9);
  doc.setFont("helvetica", "bold");
  doc.text(`EXPENSE NO: ${data.expenseNo}`, 14, y);
  doc.setFont("helvetica", "normal");
  doc.text(`Date: ${data.expenseDate || "—"}`, 14, y + 6);
  doc.text(`Type: ${data.expenseTypeLabel}`, 14, y + 12);

  doc.setFont("helvetica", "bold");
  doc.text("PAYMENT DETAILS:", 120, y);
  doc.setFont("helvetica", "normal");
  doc.text(`Category: ${data.category}`, 120, y + 6);
  doc.text(`Paid From: ${data.paidFrom}`, 120, y + 12);
  if (data.referenceNo) {
    doc.text(`Ref / Receipt #: ${data.referenceNo}`, 120, y + 18);
  }

  y += 28;

  // Amount Highlight Box
  doc.setFillColor(...softTint);
  doc.setDrawColor(...BORDER_LIGHT);
  doc.roundedRect(14, y, pageWidth - 28, 24, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...readablePrimary);
  doc.text(
    `AMOUNT PAID: PKR ${Number(data.amount || 0).toLocaleString()}`,
    20,
    y + 10
  );

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...TEXT_MUTED);
  doc.text(
    `Category: ${data.category}   |   Paid via ${data.paidFrom}`,
    20,
    y + 18
  );

  y += 32;

  // Details Table
  autoTable(doc, {
    startY: y,
    head: [["Field", "Details"]],
    body: [
      ["Expense #", data.expenseNo],
      ["Date", data.expenseDate || "—"],
      ["Category", data.category],
      ["Type", data.expenseTypeLabel],
      ["Paid From", data.paidFrom],
      ["Ref / Receipt #", data.referenceNo || "—"],
      ["Particulars", data.particulars || "—"],
      ["Amount", `PKR ${Number(data.amount || 0).toLocaleString()}`],
    ],
    headStyles: {
      fillColor: primaryRgb,
      textColor: contrastOnPrimary,
      fontSize: 8.5,
    },
    bodyStyles: { fontSize: 8.5 },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 55 } },
    margin: { left: 14, right: 14 },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 60) + 12;

  // Signatures
  y = Math.max(y + 14, 236);
  doc.setDrawColor(200, 200, 200);
  doc.line(14, y, 64, y);
  doc.line(140, y, 190, y);

  doc.setFontSize(8);
  doc.setTextColor(...TEXT_MUTED);
  doc.text("Prepared By", 14, y + 5);
  doc.text("Approved By", 140, y + 5);

  // Footer
  doc.setDrawColor(...BORDER_LIGHT);
  doc.setLineWidth(0.35);
  doc.line(14, pageHeight - 16, pageWidth - 14, pageHeight - 16);
  doc.setFontSize(7.5);
  doc.setTextColor(...TEXT_MUTED);
  doc.text(
    contactParts.length > 0
      ? `${branding.agencyName}  |  ${contactParts.join("  |  ")}`
      : branding.agencyName,
    14,
    pageHeight - 10
  );

  const editedNote = formatPdfEditedNote(data.isEdited, data.lastEditedAt);
  if (editedNote) {
    doc.setFont("helvetica", "italic");
    doc.setFontSize(7.5);
    doc.text(editedNote, pageWidth - 14, pageHeight - 10, { align: "right" });
    doc.setFont("helvetica", "normal");
  }

  return doc;
}

export function generateExpenseVoucherPdf(
  data: ExpenseVoucherPdfData,
  preOpenedTab?: Window | null
) {
  const doc = buildExpenseVoucherPdfDoc(data);
  const safeSlug = String(data.expenseNo || "Expense").replace(/[^a-zA-Z0-9_-]/g, "_");
  openPdfInNewTab(doc, `Expense_${safeSlug}.pdf`, preOpenedTab);
}
