import React, { useState } from "react";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog";
import { Button } from "@/components/ui/button";
import { StatusChip } from "@/components/design-system";
import { computeInvoiceRefundAccounting } from "@/lib/refundUtils";
import { useAgencyBranding } from "@/hooks/useAgencyBranding";
import {
  SendDocumentEmailDialog,
  type DocumentEmailPayload,
} from "@/components/SendDocumentEmailDialog";
import { ShareWhatsAppDialog } from "@/components/ShareWhatsAppDialog";
import { ShareWhatsAppButton } from "@/components/ShareWhatsAppButton";
import { useShareDocument } from "@/hooks/useShareDocument";
import { jsPdfDocToUint8Array } from "@/lib/pdfPasswordProtect";
import { buildCleanDocumentFilename } from "@/lib/whatsappDocumentShare";
import { hasBookingPdfForInvoice } from "@/lib/invoiceEmailAttachments";
import {
  createBookingEmailBody,
  createInvoiceEmailBody,
  jsPdfDocToBase64,
} from "@/lib/emailService";
import { FileCheck, Mail, Printer } from "lucide-react";

interface InvoiceQuickViewDialogProps {
  invoice: any | null;
  onClose: () => void;
  fallbackPartyName?: string;
  linkedRefunds?: any[];
}

export const InvoiceQuickViewDialog: React.FC<InvoiceQuickViewDialogProps> = ({
  invoice,
  onClose,
  fallbackPartyName,
  linkedRefunds,
}) => {
  const { getBrandingAsync } = useAgencyBranding();
  const [emailPayload, setEmailPayload] = useState<DocumentEmailPayload | null>(null);
  const { whatsappPayload, openWhatsAppShare, closeWhatsAppShare } = useShareDocument();
  const rawInvoice = invoice?._rawInvoice || invoice;
  const resolvedRefunds = linkedRefunds ?? invoice?._linkedRefunds ?? [];
  const acct = invoice ? computeInvoiceRefundAccounting(rawInvoice, resolvedRefunds) : null;
  const total = acct ? acct.adjustedTotal : 0;
  const originalTotal = acct ? acct.originalTotal : 0;
  const paid = acct ? acct.netPaid : 0;
  const remaining = acct ? acct.remaining : 0;
  const refundedAmount = acct ? acct.refundedAmount : 0;
  const serviceCharge = acct ? acct.serviceCharge : 0;
  const refundRefs = acct ? acct.refundRefs : [];
  const effectiveStatus = acct ? acct.status : invoice?.payment_status || "pending";
  const displayClientName =
    invoice?.party?.name || invoice?.client_name || fallbackPartyName || "Customer";
  const defaultRecipientEmail = invoice?.party?.email || invoice?.email || "";

  return (
    <>
      <Dialog open={Boolean(invoice)} onOpenChange={(o) => !o && onClose()}>
        <DialogContent className="max-w-lg">
          {invoice && (
            <>
              <DialogHeader>
                <DialogTitle className="flex items-center justify-between gap-2 text-base pr-6">
                  <span className="font-mono font-bold text-primary">
                    {invoice.invoice_no || "Invoice"}
                  </span>
                  <StatusChip
                    status={effectiveStatus}
                    label={String(effectiveStatus).replace(/_/g, " ").toUpperCase()}
                    size="sm"
                  />
                </DialogTitle>
                <DialogDescription className="text-xs">
                  Booking Invoice Record · {invoice.invoice_date || "—"}
                </DialogDescription>
              </DialogHeader>
              <div className="space-y-3 text-xs pt-1">
                <div className="grid grid-cols-1 md:grid-cols-2 gap-2.5 p-3 rounded-lg bg-muted/40 border">
                  <div>
                    <span className="text-muted-foreground block">Client / Party</span>
                    <span className="font-semibold">{displayClientName}</span>
                  </div>
                  <div>
                    <span className="text-muted-foreground block">Service</span>
                    <span className="font-semibold">{invoice.service || "Booking"}</span>
                  </div>
                  {invoice.vendor?.name && (
                    <div>
                      <span className="text-muted-foreground block">Vendor</span>
                      <span className="font-medium">{invoice.vendor.name}</span>
                    </div>
                  )}
                  {(invoice.pnr || invoice.ticket_no) && (
                    <div>
                      <span className="text-muted-foreground block">PNR / Ticket</span>
                      <span className="font-mono font-medium">
                        {[invoice.pnr, invoice.ticket_no].filter(Boolean).join(" / ")}
                      </span>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-1 min-[375px]:grid-cols-3 gap-2 text-center p-3 rounded-lg border bg-card font-mono">
                  <div>
                    <span className="text-[11px] text-muted-foreground block font-sans">
                      {refundedAmount > 0 || serviceCharge > 0 ? "Net Total" : "Total"}
                    </span>
                    <span className="font-bold">PKR {total.toLocaleString()}</span>
                    {originalTotal > total && (
                      <span className="text-[10px] text-muted-foreground line-through block">
                        PKR {originalTotal.toLocaleString()}
                      </span>
                    )}
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block font-sans">
                      {refundedAmount > 0 ? "Net Paid" : "Paid"}
                    </span>
                    <span className="font-bold text-emerald-600 dark:text-emerald-400">
                      PKR {paid.toLocaleString()}
                    </span>
                  </div>
                  <div>
                    <span className="text-[11px] text-muted-foreground block font-sans">
                      Remaining
                    </span>
                    <span className="font-bold text-amber-600 dark:text-amber-400">
                      PKR {remaining.toLocaleString()}
                    </span>
                  </div>
                </div>
                {(refundedAmount > 0 || serviceCharge > 0 || refundRefs.length > 0) && (
                  <div className="p-2.5 rounded-lg border border-purple-200 dark:border-purple-900 bg-purple-50/50 dark:bg-purple-950/20 flex flex-wrap items-center justify-between gap-2 text-[11px]">
                    <span className="font-semibold text-purple-700 dark:text-purple-300">
                      Refunded{refundRefs.length > 0 ? ` (${refundRefs.join(", ")})` : ""}: PKR {refundedAmount.toLocaleString()}
                    </span>
                    {serviceCharge > 0 && (
                      <span className="font-mono text-emerald-700 dark:text-emerald-400">
                        Service Charge Retained: PKR {serviceCharge.toLocaleString()}
                      </span>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap justify-end gap-2 pt-2 border-t">
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1.5"
                    onClick={async () => {
                      const [{ buildBookingPdfDataFromInvoice, generateBookingConfirmationPdf }, branding] =
                        await Promise.all([
                          import("@/lib/pdf/bookingInvoicePdf"),
                          getBrandingAsync(),
                        ]);
                      generateBookingConfirmationPdf(
                        buildBookingPdfDataFromInvoice(
                          {
                            ...invoice,
                            client_name: displayClientName,
                            client_amount: total,
                            paid_amount: paid,
                            remaining_amount: remaining,
                            service: invoice.service || "Ticket",
                          },
                          branding
                        )
                      );
                    }}
                  >
                    <FileCheck className="w-3.5 h-3.5" />
                    Confirmation PDF
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1.5"
                    onClick={() => {
                      const invNo = invoice.invoice_no || "Booking";
                      const safeSlug = String(invNo).replace(/[^a-zA-Z0-9_-]/g, "_");
                      setEmailPayload({
                        documentLabel: `Booking Confirmation (${invNo})`,
                        emailType: "booking",
                        defaultRecipientEmail,
                        recipientName: displayClientName,
                        clientId: invoice.party_id || undefined,
                        subject: `Booking Confirmation ${invNo}`,
                        attachmentFileName: `Confirmation_${safeSlug}.pdf`,
                        buildPdfAndBody: async (agencyName) => {
                          const [{ buildBookingPdfDataFromInvoice, buildBookingConfirmationPdfDoc }, branding] =
                            await Promise.all([
                              import("@/lib/pdf/bookingInvoicePdf"),
                              getBrandingAsync(),
                            ]);
                          const doc = buildBookingConfirmationPdfDoc(
                            buildBookingPdfDataFromInvoice(
                              {
                                ...invoice,
                                client_name: displayClientName,
                                client_amount: total,
                                paid_amount: paid,
                                remaining_amount: remaining,
                                service: invoice.service || "Ticket",
                              },
                              branding
                            )
                          );
                          return {
                            pdfBase64: jsPdfDocToBase64(doc),
                            htmlBody: createBookingEmailBody({
                              clientName: displayClientName,
                              agencyName,
                              pnr: invoice.pnr || undefined,
                              travelType: invoice.service || "Booking",
                              flightDate: invoice.invoice_date || undefined,
                            }),
                          };
                        },
                      });
                    }}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Send Confirmation by email
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1.5"
                    onClick={async () => {
                      const [{ buildBookingPdfDataFromInvoice, generateBookingInvoicePdf }, branding] =
                        await Promise.all([
                          import("@/lib/pdf/bookingInvoicePdf"),
                          getBrandingAsync(),
                        ]);
                      generateBookingInvoicePdf(
                        buildBookingPdfDataFromInvoice(
                          {
                            ...invoice,
                            client_name: displayClientName,
                            client_amount: total,
                            paid_amount: paid,
                            remaining_amount: remaining,
                            service: invoice.service || "Ticket",
                          },
                          branding
                        )
                      );
                    }}
                  >
                    <Printer className="w-3.5 h-3.5" />
                    Invoice PDF
                  </Button>
                  <Button
                    type="button"
                    variant="outline"
                    size="sm"
                    className="h-8 text-xs gap-1.5"
                    onClick={() => {
                      const invNo = invoice.invoice_no || "Invoice";
                      const safeSlug = String(invNo).replace(/[^a-zA-Z0-9_-]/g, "_");
                      const invoicePayloadData = {
                        ...rawInvoice,
                        _linkedRefunds: resolvedRefunds,
                        client_name: displayClientName,
                        client_amount: total,
                        paid_amount: paid,
                        remaining_amount: remaining,
                        payment_status: effectiveStatus,
                        service: invoice.service || "Ticket",
                      };
                      const showBookingPdf = hasBookingPdfForInvoice(invoice);
                      setEmailPayload({
                        documentLabel: `Invoice ${invNo}`,
                        emailType: "invoice",
                        defaultRecipientEmail,
                        recipientName: displayClientName,
                        clientId: invoice.party_id || undefined,
                        subject: `Invoice ${invNo}`,
                        attachmentFileName: `Invoice_${safeSlug}.pdf`,
                        primaryAttachmentLabel: "Invoice PDF",
                        extraAttachments: showBookingPdf
                          ? [
                              {
                                key: "booking_pdf",
                                label: "Booking PDF",
                                fileName: `Booking_${safeSlug}.pdf`,
                                defaultChecked: true,
                                build: async () => {
                                  const [
                                    { buildBookingPdfDataFromInvoice, buildBookingConfirmationPdfDoc },
                                    branding,
                                  ] = await Promise.all([
                                    import("@/lib/pdf/bookingInvoicePdf"),
                                    getBrandingAsync(),
                                  ]);
                                  const doc = buildBookingConfirmationPdfDoc(
                                    buildBookingPdfDataFromInvoice(invoicePayloadData, branding)
                                  );
                                  return jsPdfDocToBase64(doc);
                                },
                              },
                            ]
                          : undefined,
                        buildPdfAndBody: async (agencyName, options) => {
                          const htmlBody = createInvoiceEmailBody({
                            clientName: displayClientName,
                            agencyName,
                            invoiceNumber: invNo,
                            amount: total,
                            status: effectiveStatus,
                            originalAmount: originalTotal,
                            paidAmount: acct?.paidAmount,
                            refundedAmount,
                            serviceCharge,
                            refundRefs,
                            balanceDue: remaining,
                          });
                          if (options?.includePrimaryPdf === false) {
                            return { pdfBase64: "", htmlBody };
                          }
                          const [{ buildBookingPdfDataFromInvoice, buildBookingInvoicePdfDoc }, branding] =
                            await Promise.all([
                              import("@/lib/pdf/bookingInvoicePdf"),
                              getBrandingAsync(),
                            ]);
                          const doc = buildBookingInvoicePdfDoc(
                            buildBookingPdfDataFromInvoice(invoicePayloadData, branding)
                          );
                          return {
                            pdfBase64: jsPdfDocToBase64(doc),
                            htmlBody,
                          };
                        },
                      });
                    }}
                  >
                    <Mail className="w-3.5 h-3.5" />
                    Send by email
                  </Button>
                  <ShareWhatsAppButton
                    mode="button"
                    label="Send via WhatsApp"
                    onClick={() => {
                      const invNo = invoice.invoice_no || "Invoice";
                      const invoicePayloadData = {
                        ...invoice,
                        client_name: displayClientName,
                        client_amount: total,
                        paid_amount: paid,
                        remaining_amount: remaining,
                        service: invoice.service || "Ticket",
                      };
                      const showBookingPdf = hasBookingPdfForInvoice(invoicePayloadData);
                      const attachments = [
                        {
                          key: "invoice_pdf",
                          label: "Invoice PDF",
                          fileName: buildCleanDocumentFilename("Invoice", invNo),
                          defaultChecked: true,
                          buildPdfBytes: async () => {
                            const [{ buildBookingPdfDataFromInvoice, buildBookingInvoicePdfDoc }, branding] =
                              await Promise.all([
                                import("@/lib/pdf/bookingInvoicePdf"),
                                getBrandingAsync(),
                              ]);
                            const doc = buildBookingInvoicePdfDoc(
                              buildBookingPdfDataFromInvoice(invoicePayloadData, branding)
                            );
                            return jsPdfDocToUint8Array(doc);
                          },
                        },
                        ...(showBookingPdf
                          ? [
                              {
                                key: "booking_pdf",
                                label: "Booking PDF",
                                fileName: buildCleanDocumentFilename("Booking", invNo),
                                defaultChecked: true,
                                buildPdfBytes: async () => {
                                  const [{ buildBookingPdfDataFromInvoice, buildBookingConfirmationPdfDoc }, branding] =
                                    await Promise.all([
                                      import("@/lib/pdf/bookingInvoicePdf"),
                                      getBrandingAsync(),
                                    ]);
                                  const doc = buildBookingConfirmationPdfDoc(
                                    buildBookingPdfDataFromInvoice(invoicePayloadData, branding)
                                  );
                                  return jsPdfDocToUint8Array(doc);
                                },
                              },
                            ]
                          : []),
                      ];

                      openWhatsAppShare({
                        documentLabel: `Invoice ${invNo}`,
                        documentType: "invoice",
                        documentNumber: invNo,
                        defaultPhone: invoice?.party?.whatsapp || invoice?.party?.phone || invoice?.phone || "",
                        recipientName: displayClientName,
                        amount: total,
                        extraMessageLine: invoice.pnr ? `PNR: ${invoice.pnr}` : undefined,
                        attachments,
                      });
                    }}
                  />
                  <Button type="button" size="sm" className="h-8 text-xs" onClick={onClose}>
                    Close
                  </Button>
                </div>
              </div>
            </>
          )}
        </DialogContent>
      </Dialog>

      <SendDocumentEmailDialog
        payload={emailPayload}
        onClose={() => setEmailPayload(null)}
      />

      <ShareWhatsAppDialog
        payload={whatsappPayload}
        onClose={closeWhatsAppShare}
      />
    </>
  );
};

