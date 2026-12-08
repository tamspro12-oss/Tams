export type ShareMessageLocale = "en";

export interface ShareMessageTemplateSet {
  greetingWithName: (name: string) => string;
  greetingDefault: string;
  signOffLabel: string;
  defaultAgencyFallback: string;
  attachmentLines: {
    invoiceOnly: (docNo: string) => string;
    bookingOnly: (docNo: string) => string;
    invoiceAndBooking: (docNo: string) => string;
    receiptVoucher: (docNo: string) => string;
    paymentVoucher: (docNo: string) => string;
    genericVoucher: (docNo: string) => string;
    expenseVoucher: (docNo: string) => string;
    refundWithInvoice: (rfNo: string, invNo: string) => string;
    refundOnly: (rfNo: string) => string;
    quotation: (docNo: string) => string;
    statementForPeriod: (period: string) => string;
    statementGeneric: string;
    otherDocument: (docTypeLabel: string, docNo?: string) => string;
  };
  amountLines: {
    amount: (currency: string, formatted: string) => string;
    refundAmount: (currency: string, formatted: string) => string;
    quotedAmount: (currency: string, formatted: string) => string;
    closingBalance: (currency: string, formatted: string) => string;
  };
  ui: {
    selectAtLeastOnePdf: string;
    resetMessage: string;
    howItWorksDesktop: string;
    howItWorksDesktopTip: string;
    howItWorksMobile: string;
  };
}

export const SHARE_MESSAGE_TEMPLATES: Record<ShareMessageLocale, ShareMessageTemplateSet> = {
  en: {
    greetingWithName: (name) => `Dear ${name},`,
    greetingDefault: "Hello,",
    signOffLabel: "Regards,",
    defaultAgencyFallback: "Travel Agency",
    attachmentLines: {
      invoiceOnly: (docNo) =>
        docNo
          ? `Please find attached your Invoice ${docNo}.`
          : "Please find attached your Invoice.",
      bookingOnly: (docNo) =>
        docNo
          ? `Please find attached your Booking ${docNo}.`
          : "Please find attached your Booking.",
      invoiceAndBooking: (docNo) =>
        docNo
          ? `Please find attached your Invoice and Booking ${docNo}.`
          : "Please find attached your Invoice and Booking.",
      receiptVoucher: (docNo) =>
        docNo
          ? `Please find attached your Receipt Voucher ${docNo}.`
          : "Please find attached your Receipt Voucher.",
      paymentVoucher: (docNo) =>
        docNo
          ? `Please find attached your Payment Voucher ${docNo}.`
          : "Please find attached your Payment Voucher.",
      genericVoucher: (docNo) =>
        docNo
          ? `Please find attached your Voucher ${docNo}.`
          : "Please find attached your Voucher.",
      expenseVoucher: (docNo) =>
        docNo
          ? `Please find attached the Expense Voucher ${docNo}.`
          : "Please find attached the Expense Voucher.",
      refundWithInvoice: (rfNo, invNo) =>
        `Please find attached your Refund ${rfNo} against Invoice ${invNo}.`,
      refundOnly: (rfNo) =>
        rfNo
          ? `Please find attached your Refund ${rfNo}.`
          : "Please find attached your Refund.",
      quotation: (docNo) =>
        docNo
          ? `Please find attached your Quotation ${docNo}.`
          : "Please find attached your Quotation.",
      statementForPeriod: (period) =>
        `Please find attached your Account Statement for ${period}.`,
      statementGeneric: "Please find attached your Account Statement.",
      otherDocument: (docTypeLabel, docNo) =>
        docNo
          ? `Please find attached your ${docTypeLabel} ${docNo}.`
          : `Please find attached your ${docTypeLabel}.`,
    },
    amountLines: {
      amount: (currency, formatted) => `Amount: ${currency} ${formatted}`,
      refundAmount: (currency, formatted) => `Refund Amount: ${currency} ${formatted}`,
      quotedAmount: (currency, formatted) => `Quoted Amount: ${currency} ${formatted}`,
      closingBalance: (currency, formatted) => `Closing Balance: ${currency} ${formatted}`,
    },
    ui: {
      selectAtLeastOnePdf: "Select at least one PDF",
      resetMessage: "Reset message",
      howItWorksDesktop:
        "How it works: When you click Send, your PDFs download and WhatsApp Web opens in a new tab. Drag the downloaded PDF(s) into the chat, or click the attach (paperclip) button and choose them, then press Send.",
      howItWorksDesktopTip:
        "Tip: In Chrome, drag the file from the downloads icon at the top right of the browser, or from your Downloads folder.",
      howItWorksMobile:
        "How it works: When you click Send, choose WhatsApp from the share sheet. The PDF(s) attach automatically.",
    },
  },
};

export function getShareMessageTemplates(
  locale: ShareMessageLocale = "en"
): ShareMessageTemplateSet {
  return SHARE_MESSAGE_TEMPLATES[locale] || SHARE_MESSAGE_TEMPLATES.en;
}

