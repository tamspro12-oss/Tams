import type { SupabaseClient } from "@supabase/supabase-js";

export type WhatsAppDocumentType =
  | "invoice"
  | "booking"
  | "voucher"
  | "refund"
  | "expense"
  | "quotation"
  | "statement"
  | "ledger"
  | "report"
  | "umrah_quote";

export type WhatsAppShareMethod = "mobile-share" | "desktop-download";

export interface PhoneNormalizationResult {
  valid: boolean;
  normalized?: string;
  display?: string;
  error?: string;
}

const UUID_REGEX =
  /[0-9a-f]{8}-[0-9a-f]{4}-[1-5][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}/gi;

/**
 * Validates and normalizes a phone number to international E.164 digits (without leading '+')
 * for https://wa.me/<number>. Defaults to Pakistan (+92), handling 03xx and 0092 formats.
 */
export function normalizeWhatsAppPhone(
  input: string | null | undefined,
  defaultCountryCode = "92"
): PhoneNormalizationResult {
  const raw = typeof input === "string" ? input.trim() : "";
  if (!raw) {
    return {
      valid: false,
      error: "Please enter a WhatsApp phone number.",
    };
  }

  if (/[^0-9+\s\-().]/.test(raw)) {
    return {
      valid: false,
      error: "Phone number can only contain digits, +, spaces, or dashes.",
    };
  }

  const compact = raw.replace(/[\s\-().]/g, "");
  const plusCount = (compact.match(/\+/g) || []).length;
  if (plusCount > 1 || (plusCount === 1 && !compact.startsWith("+"))) {
    return {
      valid: false,
      error: "Please enter a valid phone number (e.g. 0300-1234567 or +92 300 1234567).",
    };
  }

  const digitsOnly = compact.replace(/\+/g, "");
  if (!digitsOnly) {
    return {
      valid: false,
      error: "Please enter a WhatsApp phone number.",
    };
  }

  let normalized = digitsOnly;

  if (compact.startsWith("+")) {
    normalized = digitsOnly;
  } else if (digitsOnly.startsWith("00")) {
    normalized = digitsOnly.slice(2);
  } else if (/^03\d{9}$/.test(digitsOnly)) {
    // Pakistani mobile: 03001234567 -> 923001234567
    normalized = `${defaultCountryCode}${digitsOnly.slice(1)}`;
  } else if (/^3\d{9}$/.test(digitsOnly)) {
    // Pakistani mobile without leading 0: 3001234567 -> 923001234567
    normalized = `${defaultCountryCode}${digitsOnly}`;
  } else if (digitsOnly.startsWith("0")) {
    // Other Pakistan local number: replace leading 0 with default country code
    normalized = `${defaultCountryCode}${digitsOnly.slice(1)}`;
  }

  if (normalized.startsWith("923") && normalized.length !== 12) {
    return {
      valid: false,
      error: "Pakistani mobile numbers should be 11 digits (e.g. 0300-1234567).",
    };
  }

  if (
    normalized.startsWith("0") ||
    normalized.length < 10 ||
    normalized.length > 15
  ) {
    return {
      valid: false,
      error: "Please enter a valid WhatsApp number (e.g. 0300-1234567 or +92 300 1234567).",
    };
  }

  return {
    valid: true,
    normalized,
    display: `+${normalized}`,
  };
}

/**
 * Produces a clean, user-friendly PDF filename with zero internal database IDs or UUIDs.
 */
export function buildCleanDocumentFilename(
  prefix: string,
  docNumber?: string | null
): string {
  const cleanPrefix = (prefix || "Document")
    .replace(UUID_REGEX, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  const cleanDoc = (docNumber || "")
    .replace(/\.pdf$/i, "")
    .replace(UUID_REGEX, "")
    .replace(/[^a-zA-Z0-9_-]+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-|-$/g, "");

  const base = [cleanPrefix || "Document", cleanDoc].filter(Boolean).join("-");
  return `${base}.pdf`;
}

function sanitizeAgencyLabel(agencyName?: string | null): string {
  const trimmed = typeof agencyName === "string" ? agencyName.trim() : "";
  if (!trimmed || /^tams\s*pro(\s+travel\s+agency)?$/i.test(trimmed)) {
    return "our travel agency";
  }
  return trimmed.replace(UUID_REGEX, "").trim() || "our travel agency";
}

export interface BuildWhatsAppMessageParams {
  agencyName?: string | null;
  recipientName?: string | null;
  documentType: string;
  documentNumber?: string | null;
  amount?: number | null;
  currency?: string;
  extraLine?: string | null;
}

/**
 * Builds a clean, editable WhatsApp message using Settings > Branding agency name
 * without exposing internal IDs or hardcoded "TAMS Pro Travel Agency".
 */
export function buildWhatsAppDocumentMessage({
  agencyName,
  recipientName,
  documentType,
  documentNumber,
  amount,
  currency = "PKR",
  extraLine,
}: BuildWhatsAppMessageParams): string {
  const safeAgency = sanitizeAgencyLabel(agencyName);
  const cleanRecipient = (recipientName || "").replace(UUID_REGEX, "").trim();
  const cleanDocNumber = (documentNumber || "").replace(UUID_REGEX, "").trim();
  const cleanExtra = (extraLine || "").replace(UUID_REGEX, "").trim();

  const greeting = cleanRecipient ? `Dear ${cleanRecipient},` : "Assalam-o-Alaikum,";
  const docLabel = cleanDocNumber
    ? `${documentType} (${cleanDocNumber})`
    : documentType;

  const lines: string[] = [
    greeting,
    "",
    `Please find attached your ${docLabel} from ${safeAgency}.`,
  ];

  if (typeof amount === "number" && Number.isFinite(amount) && amount > 0) {
    lines.push(`Amount: ${currency} ${Math.round(amount).toLocaleString("en-PK")}`);
  }

  if (cleanExtra) {
    lines.push(cleanExtra);
  }

  lines.push("", "Regards,", safeAgency);
  return lines.join("\n");
}

export function buildWaMeUrl(normalizedPhone: string, message: string): string {
  const cleanPhone = normalizedPhone.replace(/[^0-9]/g, "");
  const encodedText = encodeURIComponent(message);
  return cleanPhone
    ? `https://wa.me/${cleanPhone}?text=${encodedText}`
    : `https://wa.me/?text=${encodedText}`;
}

export function buildWhatsAppWebUrl(normalizedPhone: string, message: string): string {
  const cleanPhone = normalizedPhone.replace(/[^0-9]/g, "");
  const encodedText = encodeURIComponent(message);
  return cleanPhone
    ? `https://web.whatsapp.com/send?phone=${cleanPhone}&text=${encodedText}`
    : `https://web.whatsapp.com/send?text=${encodedText}`;
}

/**
 * Detects real mobile/tablet devices (Android, iPhone, iPad, iPod) using BOTH
 * user agent and touch support (including iPadOS reporting as Macintosh).
 * Desktop Mac/Windows/Linux browsers always return false so they never invoke navigator.share.
 */
export function isMobileWhatsAppShareDevice(
  nav: { userAgent?: string; maxTouchPoints?: number; userAgentData?: { mobile?: boolean } } | undefined =
    typeof navigator !== "undefined" ? (navigator as any) : undefined,
  win: Record<string, any> | undefined = typeof window !== "undefined" ? window : undefined
): boolean {
  if (!nav) return false;
  const ua = typeof nav.userAgent === "string" ? nav.userAgent : "";
  const maxTouchPoints = typeof nav.maxTouchPoints === "number" ? nav.maxTouchPoints : 0;
  const hasTouch =
    maxTouchPoints > 0 || Boolean(win && "ontouchstart" in win);

  if (nav.userAgentData?.mobile === true) {
    return true;
  }

  // iPadOS Safari/Chrome often reports "Macintosh" in UA while having multi-touch (> 1)
  if (/Macintosh/i.test(ua) && maxTouchPoints > 1) {
    return true;
  }

  // Android / iPhone / iPad / iPod require both mobile UA and touch support
  if (/Android|iPhone|iPad|iPod/i.test(ua) && hasTouch) {
    return true;
  }

  return false;
}

/**
 * Opens a blank tab synchronously on user click before async PDF work
 * so desktop browsers' popup blockers allow navigating it once PDFs are ready.
 */
export function openBlankWhatsAppTab(
  win: Pick<Window, "open"> | undefined = typeof window !== "undefined" ? window : undefined
): Window | null {
  if (!win?.open) return null;
  try {
    const tab = win.open("about:blank", "_blank");
    if (tab) {
      try {
        tab.opener = null;
      } catch {
        // Ignore cross-origin/readonly opener assignment errors
      }
      return tab;
    }
    return null;
  } catch {
    return null;
  }
}

export function canUseWebShareFiles(
  files: File[],
  nav: Pick<Navigator, "share" | "canShare"> | undefined = typeof navigator !== "undefined"
    ? navigator
    : undefined
): boolean {
  if (!nav || typeof nav.share !== "function" || typeof nav.canShare !== "function") {
    return false;
  }
  if (!files.length) return false;
  try {
    return Boolean(nav.canShare({ files }));
  } catch {
    return false;
  }
}

export function triggerBrowserFileDownloads(
  files: File[],
  doc: Pick<Document, "createElement" | "body"> | undefined = typeof document !== "undefined"
    ? document
    : undefined,
  staggerMs = 400
): void {
  if (!doc || typeof URL === "undefined" || typeof URL.createObjectURL !== "function") {
    return;
  }

  files.forEach((file, index) => {
    const runDownload = () => {
      const objectUrl = URL.createObjectURL(file);
      const link = doc.createElement("a");
      link.href = objectUrl;
      link.download = file.name;
      link.style.display = "none";
      doc.body.appendChild(link);
      link.click();
      doc.body.removeChild(link);
      setTimeout(() => {
        URL.revokeObjectURL(objectUrl);
      }, 30_000);
    };

    if (index === 0) {
      runDownload();
    } else {
      setTimeout(runDownload, index * staggerMs);
    }
  });
}

export interface ExecuteFreeWhatsAppShareInput {
  files: File[];
  normalizedPhone: string;
  message: string;
  title?: string;
  isMobile?: boolean;
  preOpenedTab?: Window | null;
  nav?: Pick<Navigator, "share" | "canShare"> & {
    userAgent?: string;
    maxTouchPoints?: number;
    userAgentData?: { mobile?: boolean };
  };
  win?: Pick<Window, "open"> & Record<string, any>;
  doc?: Pick<Document, "createElement" | "body">;
}

export type ExecuteFreeWhatsAppShareResult =
  | { status: "shared"; method: "mobile-share" }
  | { status: "cancelled"; method: "mobile-share" }
  | {
      status: "desktop_fallback";
      method: "desktop-download";
      popupBlocked: boolean;
      waUrl: string;
      fallbackUrl: string;
      fileNames: string[];
    };

/**
 * Shares the actual PDF File(s) using ONLY free browser-native methods:
 * - Mobile (Android, iPhone, iPad): navigator.canShare({ files }) + navigator.share({ files, text })
 * - Desktop (Mac, Windows, Linux): NEVER calls navigator.share. Auto-downloads PDF(s) with 400ms
 *   stagger and points the pre-opened blank tab to WhatsApp Web (with wa.me fallback).
 */
export async function executeFreeWhatsAppShare({
  files,
  normalizedPhone,
  message,
  title,
  isMobile,
  preOpenedTab,
  nav = typeof navigator !== "undefined" ? (navigator as any) : undefined,
  win = typeof window !== "undefined" ? (window as any) : undefined,
  doc = typeof document !== "undefined" ? document : undefined,
}: ExecuteFreeWhatsAppShareInput): Promise<ExecuteFreeWhatsAppShareResult> {
  const resolvedIsMobile =
    typeof isMobile === "boolean"
      ? isMobile
      : isMobileWhatsAppShareDevice(nav, win);

  if (resolvedIsMobile && canUseWebShareFiles(files, nav) && nav?.share) {
    try {
      await nav.share({
        files,
        title: title || files[0]?.name || "Document",
        text: message,
      });
      return { status: "shared", method: "mobile-share" };
    } catch (err: any) {
      if (err?.name === "AbortError") {
        return { status: "cancelled", method: "mobile-share" };
      }
      // Mobile share failed -> fall back to download + wa.me
    }
  }

  triggerBrowserFileDownloads(files, doc, 400);

  const waMeUrl = buildWaMeUrl(normalizedPhone, message);
  const whatsappWebUrl = buildWhatsAppWebUrl(normalizedPhone, message);
  const targetUrl = resolvedIsMobile ? waMeUrl : whatsappWebUrl;

  let finalUrl = targetUrl;
  let popupBlocked = false;

  if (preOpenedTab && !preOpenedTab.closed) {
    try {
      preOpenedTab.location.href = targetUrl;
    } catch {
      try {
        preOpenedTab.location.href = waMeUrl;
        finalUrl = waMeUrl;
      } catch {
        popupBlocked = true;
      }
    }
  } else {
    const opened = win?.open
      ? win.open(targetUrl, "_blank", "noopener,noreferrer")
      : null;
    if (!opened) {
      popupBlocked = true;
    }
  }

  return {
    status: "desktop_fallback",
    method: "desktop-download",
    popupBlocked,
    waUrl: finalUrl,
    fallbackUrl: waMeUrl,
    fileNames: files.map((f) => f.name),
  };
}

export interface WhatsAppShareAuditEntry {
  agencyId: string;
  sharedBy: string;
  documentType: WhatsAppDocumentType;
  documentNumber?: string | null;
  recipientPhone: string;
  attachmentNames: string[];
  passwordProtected: boolean;
  shareMethod: WhatsAppShareMethod;
}

/**
 * Records metadata-only audit log of a WhatsApp PDF share.
 * Never logs or stores passwords or PDF contents.
 */
export async function logWhatsAppShareAudit(
  client: Pick<SupabaseClient<any>, "from">,
  entry: WhatsAppShareAuditEntry
): Promise<boolean> {
  if (!entry.agencyId || !entry.sharedBy) return false;
  try {
    const { error } = await (client as any).from("whatsapp_share_logs").insert({
      agency_id: entry.agencyId,
      shared_by: entry.sharedBy,
      document_type: entry.documentType,
      document_number: entry.documentNumber || null,
      recipient_phone: entry.recipientPhone,
      attachment_names: entry.attachmentNames,
      password_protected: Boolean(entry.passwordProtected),
      share_method: entry.shareMethod,
    });
    if (error) {
      console.warn("WhatsApp share audit log skipped:", error.message);
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

