import type { jsPDF } from "jspdf";

/**
 * Converts a jsPDF instance to a raw Uint8Array in browser memory.
 */
export function jsPdfDocToUint8Array(doc: jsPDF): Uint8Array {
  return new Uint8Array(doc.output("arraybuffer"));
}

function generateRandomOwnerPassword(): string {
  const bytes = new Uint8Array(24);
  if (typeof globalThis.crypto?.getRandomValues === "function") {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) {
      bytes[i] = Math.floor(Math.random() * 256);
    }
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}

/**
 * Encrypts PDF bytes in browser memory using AES-256 PDF 2.0 encryption.
 * Never logs or stores the password.
 */
export async function protectPdfBytesWithPassword(
  pdfBytes: Uint8Array,
  userPassword: string
): Promise<Uint8Array> {
  const cleanPassword = userPassword.trim();
  if (cleanPassword.length < 4) {
    throw new Error("Please enter a PDF password of at least 4 characters.");
  }

  const { encryptPDF } = await import("@pdfsmaller/pdf-encrypt");
  return encryptPDF(pdfBytes, cleanPassword, {
    ownerPassword: generateRandomOwnerPassword(),
    algorithm: "AES-256",
    allowPrinting: true,
    allowHighQualityPrint: true,
    allowCopying: true,
    allowExtraction: true,
    allowModifying: false,
    allowAnnotating: false,
    allowFillingForms: false,
    allowAssembly: false,
  });
}

