import { jsPDF } from "jspdf";
import autoTable from "jspdf-autotable";
import { formatPdfEditedNote } from "@/lib/documentEditHelpers";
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

export interface RefundVoucherPdfData {
  refundNo: string;
  refundDate: string;
  actionType: "refund" | "void";
  partyName: string;
  invoiceNo?: string;
  ticketNo?: string;
  pnr?: string;
  reason: string;
  notes?: string;
  clientRefundAmount: number;
  serviceCharge: number;
  vendorRefundAmount?: number;
  vendorRefundStatus?: string;
  paymentMode: string;
  bankOrAccountName: string;
  isEdited?: boolean;
  lastEditedAt?: string | null;
  branding?: AgencyBranding;
}

export interface RefundRegisterRow {
  refundNo: string;
  refundDate: string;
  actionType: string;
  invoiceNo: string;
  ticketOrPnr: string;
  partyName: string;
  reason: string;
  paymentMode: string;
  bankOrAccount: string;
  clientRefundAmount: number;
  serviceCharge: number;
  vendorRefundAmount: number;
  vendorRefundStatus: string;
}

export interface RefundRegisterPdfData {
  rows: RefundRegisterRow[];
  dateLabel: string;
  searchQuery?: string;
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

export function buildRefundVoucherPdfDoc(data: RefundVoucherPdfData): jsPDF {
  const branding = resolveBranding(data.branding);
  const primaryRgb = hexToRgb(branding.brandColor);
  const readablePrimary = ensureReadableOnWhite(primaryRgb);
  const contrastOnPrimary = getContrastTextRgb(primaryRgb);
  const softTint = tintRgb(primaryRgb, 0.93);

  const doc = new jsPDF();
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Header bar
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

  const title =
    data.actionType === "void" ? "BOOKING VOID VOUCHER" : "CUSTOMER REFUND VOUCHER";

  doc.setTextColor(...contrastOnPrimary);
  doc.setFontSize(14);
  doc.setFont("helvetica", "bold");
  doc.text(branding.agencyName, leftTextX, 13);

  doc.setFontSize(9);
  doc.setFont("helvetica", "normal");
  doc.text(title, leftTextX, 20.5);

  const contactParts = formatBrandingContactParts(branding);
  if (contactParts.length > 0) {
    doc.setFontSize(7.5);
    const hdrLine = doc.splitTextToSize(contactParts.join("  |  "), 78).slice(0, 2);
    doc.text(hdrLine, pageWidth - 14, 13, { align: "right" });
  }

  doc.setFillColor(...readablePrimary);
  doc.rect(0, 29, pageWidth, 1.5, "F");

  let y = 40;
  doc.setTextColor(...TEXT_BODY);
  doc.setFontSize(9);
  doc.setFont("helvetica", "bold");
  doc.text(`${data.actionType === "void" ? "VOID NO" : "REFUND NO"}: ${data.refundNo}`, 14, y);
  doc.setFont("helvetica", "normal");
  doc.text(`Date: ${data.refundDate || "—"}`, 14, y + 6);
  doc.text(
    `Mode / Account: ${String(data.paymentMode || "CASH").toUpperCase()} (${data.bankOrAccountName || "Cash in Hand"})`,
    14,
    y + 12
  );

  doc.setFont("helvetica", "bold");
  doc.text("CUSTOMER / PARTY:", 120, y);
  doc.setFont("helvetica", "normal");
  doc.text(data.partyName || "Customer", 120, y + 6);
  if (data.invoiceNo) doc.text(`Invoice #: ${data.invoiceNo}`, 120, y + 12);
  const ticketPnr = [
    data.ticketNo ? `Ticket: ${data.ticketNo}` : null,
    data.pnr ? `PNR: ${data.pnr}` : null,
  ]
    .filter(Boolean)
    .join("  |  ");
  if (ticketPnr) doc.text(ticketPnr, 120, y + 18);

  y += 28;

  // Amount Summary Box
  const refundedAmt = Number(data.clientRefundAmount) || 0;
  const serviceCharge = Number(data.serviceCharge) || 0;
  const totalReversed = refundedAmt + serviceCharge;

  doc.setFillColor(...softTint);
  doc.setDrawColor(...BORDER_LIGHT);
  doc.roundedRect(14, y, pageWidth - 28, 28, 3, 3, "FD");

  doc.setFont("helvetica", "bold");
  doc.setFontSize(12);
  doc.setTextColor(...readablePrimary);
  doc.text(`AMOUNT REFUNDED: PKR ${refundedAmt.toLocaleString()}`, 20, y + 10);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.setTextColor(...TEXT_BODY);
  doc.text(
    `Service Charge Retained: PKR ${serviceCharge.toLocaleString()}   |   Total Booking Reversed: PKR ${totalReversed.toLocaleString()}`,
    20,
    y + 18
  );
  if ((data.vendorRefundAmount || 0) > 0) {
    doc.setTextColor(...TEXT_MUTED);
    doc.text(
      `Supplier Refund: PKR ${Number(data.vendorRefundAmount).toLocaleString()} (${String(data.vendorRefundStatus || "none").toUpperCase()})`,
      20,
      y + 24
    );
  }

  y += 36;

  // Details Table
  autoTable(doc, {
    startY: y,
    head: [["Field", "Details"]],
    body: [
      ["Refund / Void #", data.refundNo],
      ["Date", data.refundDate || "—"],
      ["Linked Booking Invoice", data.invoiceNo || "—"],
      ["Ticket # / PNR", ticketPnr || "—"],
      ["Party Name", data.partyName || "Customer"],
      ["Reason", data.reason || "Refund"],
      ["Amount Refunded to Client", `PKR ${refundedAmt.toLocaleString()}`],
      ["Service Charge (Retained)", `PKR ${serviceCharge.toLocaleString()}`],
      ["Payment Mode / Bank", `${String(data.paymentMode || "CASH").toUpperCase()} — ${data.bankOrAccountName || "Cash in Hand"}`],
    ],
    headStyles: { fillColor: primaryRgb, textColor: contrastOnPrimary, fontSize: 8.5 },
    bodyStyles: { fontSize: 8.5 },
    columnStyles: { 0: { fontStyle: "bold", cellWidth: 62 } },
    margin: { left: 14, right: 14 },
  });

  y = ((doc as any).lastAutoTable?.finalY || y + 60) + 10;

  if (data.notes) {
    doc.setFontSize(8.5);
    doc.setFont("helvetica", "bold");
    doc.setTextColor(...TEXT_BODY);
    doc.text("Notes / Breakdown:", 14, y);
    doc.setFont("helvetica", "normal");
    const noteLines = doc.splitTextToSize(data.notes, pageWidth - 28);
    doc.text(noteLines, 14, y + 5);
    y += noteLines.length * 4.5 + 10;
  }

  y = Math.max(y + 14, 240);
  doc.setDrawColor(200, 200, 200);
  doc.line(14, y, 64, y);
  doc.line(140, y, 190, y);

  doc.setFontSize(8);
  doc.setTextColor(...TEXT_MUTED);
  doc.text("Prepared By", 14, y + 5);
  doc.text("Customer / Authorized Signature", 140, y + 5);

  // Footer
  doc.setDrawColor(...BORDER_LIGHT);
  doc.setLineWidth(0.35);
  doc.line(14, pageHeight - 16, pageWidth - 14, pageHeight - 16);
  doc.setFontSize(7.5);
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
    doc.text(editedNote, pageWidth - 14, pageHeight - 10, { align: "right" });
    doc.setFont("helvetica", "normal");
  }

  return doc;
}

export function generateRefundVoucherPdf(
  data: RefundVoucherPdfData,
  preOpenedTab?: Window | null
) {
  const doc = buildRefundVoucherPdfDoc(data);
  openPdfInNewTab(doc, `Refund_Voucher_${data.refundNo}.pdf`, preOpenedTab);
}

export function buildRefundRegisterPdfDoc(data: RefundRegisterPdfData): jsPDF {
  const branding = resolveBranding(data.branding);
  const primaryRgb = hexToRgb(branding.brandColor);
  const readablePrimary = ensureReadableOnWhite(primaryRgb);
  const contrastOnPrimary = getContrastTextRgb(primaryRgb);

  const doc = new jsPDF({ orientation: "landscape", unit: "mm", format: "a4" });
  const pageWidth = doc.internal.pageSize.getWidth();
  const pageHeight = doc.internal.pageSize.getHeight();

  // Header
  doc.setFillColor(...primaryRgb);
  doc.rect(0, 0, pageWidth, 24, "F");

  let leftTextX = 14;
  if (branding.logo) {
    const logoRes = drawBrandLogo(doc, branding.logo, 14, 3.5, 18, 16, "left", {
      backing: "white-pill",
    });
    if (logoRes.rendered) {
      leftTextX = 14 + logoRes.width + 4;
    }
  }

  doc.setTextColor(...contrastOnPrimary);
  doc.setFont("helvetica", "bold");
  doc.setFontSize(13);
  doc.text(branding.agencyName, leftTextX, 10.5);

  doc.setFont("helvetica", "normal");
  doc.setFontSize(8.5);
  doc.text(`Refunds & Voids Register  •  Period: ${data.dateLabel}`, leftTextX, 17);

  if (data.searchQuery?.trim()) {
    doc.setFontSize(8);
    doc.text(`Filter: "${data.searchQuery.trim()}"`, pageWidth - 14, 17, { align: "right" });
  }

  const totalRefunded = data.rows.reduce((s, r) => s + (Number(r.clientRefundAmount) || 0), 0);
  const totalServiceCharge = data.rows.reduce((s, r) => s + (Number(r.serviceCharge) || 0), 0);
  const totalVendorRefund = data.rows.reduce((s, r) => s + (Number(r.vendorRefundAmount) || 0), 0);

  doc.setTextColor(...TEXT_BODY);
  doc.setFontSize(8.5);
  doc.setFont("helvetica", "bold");
  doc.text(
    `Records: ${data.rows.length}   |   Total Refunded: PKR ${totalRefunded.toLocaleString()}   |   Service Charge Income: PKR ${totalServiceCharge.toLocaleString()}   |   Vendor Refunds: PKR ${totalVendorRefund.toLocaleString()}`,
    14,
    31
  );

  const bodyRows = data.rows.map((r) => [
    r.refundDate || "—",
    r.refundNo,
    r.invoiceNo || "—",
    r.ticketOrPnr || "—",
    r.partyName,
    r.reason || "Refund",
    `${String(r.paymentMode || "CASH").toUpperCase()} (${r.bankOrAccount || "Cash"})`,
    Number(r.clientRefundAmount || 0).toLocaleString(),
    Number(r.serviceCharge || 0).toLocaleString(),
    r.vendorRefundAmount > 0
      ? `${Number(r.vendorRefundAmount).toLocaleString()} (${r.vendorRefundStatus})`
      : "—",
  ]);

  autoTable(doc, {
    startY: 35,
    head: [[
      "Date",
      "Refund #",
      "Invoice #",
      "Ticket / PNR",
      "Party",
      "Reason",
      "Mode / Bank",
      "Refunded (PKR)",
      "Service Chg",
      "Vendor Refund",
    ]],
    body: bodyRows,
    foot: [[
      "TOTAL",
      `${data.rows.length} items`,
      "",
      "",
      "",
      "",
      "",
      totalRefunded.toLocaleString(),
      totalServiceCharge.toLocaleString(),
      totalVendorRefund.toLocaleString(),
    ]],
    headStyles: { fillColor: primaryRgb, textColor: contrastOnPrimary, fontSize: 7.5 },
    footStyles: { fillColor: [241, 245, 249], textColor: readablePrimary, fontStyle: "bold", fontSize: 7.5 },
    bodyStyles: { fontSize: 7.5 },
    columnStyles: {
      7: { halign: "right" },
      8: { halign: "right" },
      9: { halign: "right" },
    },
    margin: { left: 14, right: 14, bottom: 16 },
    didDrawPage: (hookData) => {
      doc.setFontSize(7.5);
      doc.setTextColor(...TEXT_MUTED);
      doc.text(
        `${branding.agencyName} — Refunds & Voids Register`,
        14,
        pageHeight - 8
      );
      doc.text(
        `Page ${hookData.pageNumber}`,
        pageWidth - 14,
        pageHeight - 8,
        { align: "right" }
      );
    },
  });

  return doc;
}

export function downloadRefundRegisterPdf(data: RefundRegisterPdfData) {
  const doc = buildRefundRegisterPdfDoc(data);
  doc.save(`Refunds_Voids_Register_${new Date().toISOString().slice(0, 10)}.pdf`);
}

