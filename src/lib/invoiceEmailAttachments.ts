export interface ExtraEmailAttachmentSpec {
  key: string;
  label: string;
  fileName: string;
  build: (agencyName: string) => Promise<string>;
  defaultChecked?: boolean;
}

export interface BuildSelectedAttachmentsInput {
  agencyName: string;
  hasExtras: boolean;
  includePrimary: boolean;
  primaryFileName: string;
  extraAttachments?: ExtraEmailAttachmentSpec[];
  extraChecked: Record<string, boolean>;
  buildPdfAndBody: (
    agencyName: string,
    options?: { includePrimaryPdf?: boolean }
  ) => Promise<{ pdfBase64: string; htmlBody: string }>;
}

export interface BuildSelectedAttachmentsResult {
  attachments: { name: string; data: string }[];
  htmlBody: string;
  error?: string;
}

/**
 * Determines whether an invoice has booking confirmation data to generate a Booking PDF.
 */
export function hasBookingPdfForInvoice(inv: any): boolean {
  if (!inv || typeof inv !== "object") return false;
  if (inv.has_booking_pdf === false || inv.skip_booking_pdf === true) return false;

  const hasPassengers =
    (Array.isArray(inv.passengers) && inv.passengers.length > 0) ||
    (Array.isArray(inv.passengers_data) && inv.passengers_data.length > 0);
  const hasMoreDetails =
    Boolean(inv.more_details) &&
    typeof inv.more_details === "object" &&
    Object.keys(inv.more_details).length > 0;

  return Boolean(
    inv.service ||
      inv.travel_type ||
      inv.pnr ||
      inv.ticket_no ||
      inv.booking_ref ||
      hasPassengers ||
      hasMoreDetails
  );
}

/**
 * Generates and attaches ONLY the selected PDF attachments, skipping unselected generators.
 */
export async function buildSelectedEmailAttachments({
  agencyName,
  hasExtras,
  includePrimary,
  primaryFileName,
  extraAttachments = [],
  extraChecked,
  buildPdfAndBody,
}: BuildSelectedAttachmentsInput): Promise<BuildSelectedAttachmentsResult> {
  const selectedExtras = extraAttachments.filter((a) => Boolean(extraChecked[a.key]));
  const sendPrimary = !hasExtras || includePrimary;

  if (hasExtras && !sendPrimary && selectedExtras.length === 0) {
    return {
      attachments: [],
      htmlBody: "",
      error: "Select at least one attachment",
    };
  }

  const { pdfBase64, htmlBody } = await buildPdfAndBody(agencyName, {
    includePrimaryPdf: sendPrimary,
  });

  if (sendPrimary && !pdfBase64) {
    return {
      attachments: [],
      htmlBody: "",
      error: "Could not generate the PDF attachment. Please try again.",
    };
  }

  const attachments: { name: string; data: string }[] = [];
  if (sendPrimary) {
    attachments.push({ name: primaryFileName, data: pdfBase64 });
  }

  for (const extra of selectedExtras) {
    const extraBase64 = await extra.build(agencyName);
    if (!extraBase64) {
      return {
        attachments: [],
        htmlBody: "",
        error: `Could not generate the ${extra.label} attachment. Please try again.`,
      };
    }
    attachments.push({ name: extra.fileName, data: extraBase64 });
  }

  return { attachments, htmlBody };
}

