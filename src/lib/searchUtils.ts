import React from "react";

const LABEL_PREFIX_RE =
  /^(?:(?:pnr|invoice|inv|ticket|tkt|voucher|vch|refund|ref|passport|exp|expense)\s*(?:[:#–—]|(?:\s+(?:no\.?|number|#)\s*[:#]?))\s*|(?:pnr|invoice|ticket|tkt|voucher|vch|refund|passport|expense)\s+[-–—]\s+)/i;

const STRUCTURED_DOC_RE = /^([a-z]{1,6})-(?:(a\d+)-)?([a-z0-9]+)$/i;
const AGENCY_CODE_SEGMENT_RE = /\b([a-z]{1,6})-a\d+-([a-z0-9]+)/gi;
const EMBEDDED_DOC_TOKEN_RE = /\b[a-z]{1,6}-(?:a\d+-)?[a-z0-9]+\b/gi;

/**
 * Strips leading zeros from a digit string, preserving "0" if all zeros.
 */
export function stripLeadingZeros(digits: string): string {
  const stripped = String(digits || "").replace(/^0+/, "");
  return stripped.length > 0 ? stripped : "0";
}

/**
 * Removes the agency-code segment (e.g. "-A00001-") from document numbers
 * so searching "1" does not match every record in Agency 1.
 */
export function stripAgencyCodeSegment(text: string): string {
  if (!text) return "";
  return text.replace(AGENCY_CODE_SEGMENT_RE, "$1-$2");
}

/**
 * Normalizes search text by trimming, lowercasing, removing extra whitespace,
 * stripping label prefixes (e.g. "PNR:", "Invoice #"), and normalizing dashes/slashes.
 */
export function normalizeSearchQuery(text: string): string {
  if (!text) return "";
  let s = text.trim().toLowerCase();
  s = s.replace(LABEL_PREFIX_RE, "");
  s = s.replace(/[\s\-_/]+/g, " ");
  return s.trim();
}

/**
 * Clean pasted search value (removes label prefixes like "PNR:", "Invoice #"
 * and extra spaces, while preserving actual document numbers like "INV-00000004").
 */
export function cleanPastedSearch(text: string): string {
  if (!text) return "";
  return text.trim().replace(LABEL_PREFIX_RE, "").replace(/\s+/g, " ").trim();
}

/**
 * Shared paste handler for input elements that immediately strips labels,
 * trims spaces, and triggers state change.
 */
export function createPasteHandler(
  onChange: (val: string) => void,
  onImmediateSearch?: () => void
) {
  return (e: React.ClipboardEvent<HTMLInputElement>) => {
    const pasted = e.clipboardData.getData("text");
    if (pasted) {
      e.preventDefault();
      const cleaned = cleanPastedSearch(pasted);
      onChange(cleaned);
      if (onImmediateSearch) {
        setTimeout(onImmediateSearch, 0);
      }
    }
  };
}

/**
 * Matches a document number (invoice #, voucher #, quotation #, expense #, party code, etc.)
 * using smart rules:
 * - "contains" matching on the sequence number (not starts-with)
 * - excludes the agency-code segment (e.g. A00001) so searching "1" doesn't match everything
 * - ignores leading zeros ("4" or "04" finds 00000004)
 * - keeps prefix letters (INV, CRV, CPV, C, V, etc.) searchable
 * - full padded numbers (e.g. CRV-00000006 or INV-A00001-00000004) find that exact record
 * - case-insensitive and ignores extra spaces
 */
export function matchesDocumentNumber(
  docNo: string | number | null | undefined,
  query: string
): boolean {
  if (docNo === null || docNo === undefined) return false;
  const trimmedQ = String(query || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!trimmedQ) return true;

  const rawDoc = String(docNo).trim().toLowerCase();
  if (!rawDoc) return false;

  const docMatch = rawDoc.match(STRUCTURED_DOC_RE);
  if (docMatch) {
    const docPrefix = docMatch[1].toLowerCase();
    const docAgency = docMatch[2] ? docMatch[2].toLowerCase() : null;
    const docSeq = docMatch[3].toLowerCase();
    const docSeqIsNumeric = /^\d+$/.test(docSeq);
    const docSeqUnpadded = docSeqIsNumeric ? stripLeadingZeros(docSeq) : docSeq;

    // Case A: Pure numeric query (e.g. "4", "04", "00000004")
    if (/^\d+(?:\s+\d+)*$/.test(trimmedQ)) {
      const qDigits = trimmedQ.replace(/\s+/g, "");
      const qUnpadded = stripLeadingZeros(qDigits);
      if (docSeqIsNumeric) {
        if (qDigits.length >= 6 && qDigits.startsWith("0")) {
          return docSeqUnpadded === qUnpadded;
        }
        return docSeqUnpadded.includes(qUnpadded);
      }
      return docSeq.includes(qDigits) || docSeq.includes(qUnpadded);
    }

    // Case B: Structured prefix + number query (e.g. "INV-4", "INV 04", "CRV-00000006", "INV-A00001-00000004")
    const prefixNumSepMatch = trimmedQ.match(
      /^([a-z]{1,6})[\s\-_]+(?:(a\d+)[\s\-_]+)?(\d+)$/i
    );
    const prefixNumCompactMatch = !prefixNumSepMatch
      ? trimmedQ.match(/^([a-z]{1,6})(\d+)$/i)
      : null;

    if (prefixNumSepMatch || prefixNumCompactMatch) {
      const qPrefix = (prefixNumSepMatch ? prefixNumSepMatch[1] : prefixNumCompactMatch![1]).toLowerCase();
      const qAgency = prefixNumSepMatch && prefixNumSepMatch[2]
        ? prefixNumSepMatch[2].toLowerCase()
        : null;
      const qNum = prefixNumSepMatch ? prefixNumSepMatch[3] : prefixNumCompactMatch![2];

      if (docPrefix !== qPrefix) return false;
      if (qAgency && docAgency && docAgency !== qAgency) return false;

      if (docSeqIsNumeric) {
        const qNumUnpadded = stripLeadingZeros(qNum);
        if (qNum.length >= 4 && qNum.startsWith("0")) {
          return docSeqUnpadded === qNumUnpadded;
        }
        return docSeqUnpadded.includes(qNumUnpadded);
      }
      return docSeq.includes(qNum) || docSeq.includes(stripLeadingZeros(qNum));
    }

    // Case C: Prefix-only query (e.g. "INV", "INV-", "CRV", "CPV", "C", "C-", "V")
    if (/^[a-z]{1,6}[\s\-_]*$/i.test(trimmedQ)) {
      const hasTrailingSep = /[\s\-_]+$/.test(trimmedQ);
      const cleanPfx = trimmedQ.replace(/[\s\-_]+$/, "");
      return hasTrailingSep ? docPrefix === cleanPfx : docPrefix.includes(cleanPfx);
    }

    // Case D: Other alphanumeric query (e.g. "REF-1A2B", "INV-A00001")
    const compactQ = trimmedQ.replace(/\s+/g, "");
    if (docAgency && compactQ.includes(`-${docAgency}`)) {
      return rawDoc.includes(compactQ);
    }
    const strippedDoc = `${docPrefix}-${docSeq}`;
    const strippedDocUnpadded = `${docPrefix}-${docSeqUnpadded}`;
    const strippedQ = stripAgencyCodeSegment(compactQ);
    return strippedDoc.includes(strippedQ) || strippedDocUnpadded.includes(strippedQ);
  }

  // Fallback for non-standard document numbers (e.g. "INV-2026-0004" or "CHQ-991")
  const safeDoc = stripAgencyCodeSegment(rawDoc).replace(/\s+/g, " ");
  const safeQ = stripAgencyCodeSegment(trimmedQ);
  if (safeDoc.includes(safeQ)) return true;

  if (/^\d+(?:\s+\d+)*$/.test(trimmedQ)) {
    const qDigits = trimmedQ.replace(/\s+/g, "");
    const qUnpadded = stripLeadingZeros(qDigits);
    const numSegments = safeDoc.match(/\d+/g) || [];
    return numSegments.some((seg) => stripLeadingZeros(seg).includes(qUnpadded));
  }

  const compactSafeDoc = safeDoc.replace(/[\s\-_/]+/g, "");
  const compactQ = safeQ.replace(/[\s\-_/]+/g, "");
  return Boolean(compactQ && compactSafeDoc.includes(compactQ));
}

/**
 * Matches a general text field (client name, PNR, ticket #, phone, category, notes, etc.)
 * case-insensitively while ignoring extra spaces and excluding embedded agency codes.
 */
export function matchesTextField(
  candidate: string | number | null | undefined,
  query: string
): boolean {
  if (candidate === null || candidate === undefined) return false;
  const normQ = String(query || "").trim().toLowerCase().replace(/\s+/g, " ");
  if (!normQ) return true;

  const rawText = String(candidate).trim().toLowerCase().replace(/\s+/g, " ");
  if (!rawText) return false;

  // Allow explicit full-number search containing an agency code (e.g. INV-A00001-00000004)
  if (/-a\d+-/i.test(normQ)) {
    const normalizedDashQ = normQ.replace(/\s*-\s*/g, "-");
    if (rawText.includes(normalizedDashQ)) return true;
  }

  const safeText = stripAgencyCodeSegment(rawText);
  if (safeText.includes(normQ)) return true;

  const compactQ = normQ.replace(/[\s\-_/]+/g, "");
  const compactSafe = safeText.replace(/[\s\-_/]+/g, "");
  if (compactQ && compactSafe.includes(compactQ)) return true;

  const embeddedDocs = rawText.match(EMBEDDED_DOC_TOKEN_RE);
  if (embeddedDocs && embeddedDocs.some((tok) => matchesDocumentNumber(tok, normQ))) {
    return true;
  }

  return false;
}

/**
 * Shared smart search helper for all list pages.
 * Evaluates structured document numbers separately from free-text fields.
 */
export function matchesSmartSearch(
  options: {
    docNumbers?: Array<string | number | null | undefined>;
    textFields?: Array<string | number | null | undefined>;
  },
  query: string
): boolean {
  if (!query || !query.trim()) return true;
  const { docNumbers = [], textFields = [] } = options;
  return (
    docNumbers.some((docNo) => matchesDocumentNumber(docNo, query)) ||
    textFields.some((field) => matchesTextField(field, query))
  );
}

/**
 * Checks if a candidate field value matches the search query.
 * Automatically applies document-number rules when candidate matches a structured doc format.
 */
export function matchesSearchQuery(
  candidate: string | number | null | undefined,
  query: string
): boolean {
  if (candidate === null || candidate === undefined || !query) return false;
  const trimmed = String(candidate).trim();
  if (STRUCTURED_DOC_RE.test(trimmed)) {
    return matchesDocumentNumber(trimmed, query);
  }
  return matchesTextField(trimmed, query);
}

/**
 * Checks if ANY of the candidate fields matches the search query.
 */
export function matchesMultipleFields(
  fields: (string | number | null | undefined)[],
  query: string
): boolean {
  if (!query || !query.trim()) return true;
  return fields.some((field) => matchesSearchQuery(field, query));
}
