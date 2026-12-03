export type OpeningBalanceDirection = "receivable" | "payable";
export type PartyTypeValue = "client" | "vendor" | "both";

export interface OpeningBalanceDirectionOption {
  value: OpeningBalanceDirection;
  label: string;
  shortTag: string;
}

/**
 * Returns the default opening balance direction for a party type:
 * - Vendor -> "payable" (we have to pay vendor, stored negative)
 * - Client / Both -> "receivable" (client has to pay us, stored positive)
 */
export function getDefaultOpeningBalanceDirection(
  partyType: PartyTypeValue
): OpeningBalanceDirection {
  return partyType === "vendor" ? "payable" : "receivable";
}

/**
 * Sanitizes opening balance input to a non-negative decimal string.
 * Strips minus signs and invalid characters while allowing empty string while typing.
 */
export function sanitizeOpeningBalanceAmountInput(raw: string): string {
  const cleaned = String(raw || "").replace(/[^0-9.]/g, "");
  if (cleaned === "") return "";

  const dotIndex = cleaned.indexOf(".");
  if (dotIndex === -1) return cleaned;

  return `${cleaned.slice(0, dotIndex + 1)}${cleaned.slice(dotIndex + 1).replace(/\./g, "")}`;
}

/**
 * Parses a stored signed opening_balance into an unsigned amount string + direction.
 */
export function parseOpeningBalanceFromParty(
  openingBalance: number | null | undefined,
  partyType: PartyTypeValue
): { amountText: string; direction: OpeningBalanceDirection } {
  const num = Number(openingBalance);
  if (!Number.isFinite(num) || Math.abs(num) <= 0.0001) {
    return {
      amountText: "0",
      direction: getDefaultOpeningBalanceDirection(partyType),
    };
  }
  if (num > 0) {
    return {
      amountText: String(Math.abs(num)),
      direction: "receivable",
    };
  }
  return {
    amountText: String(Math.abs(num)),
    direction: "payable",
  };
}

/**
 * Converts an unsigned amount string + selected direction into the canonical signed number
 * expected by `parties.opening_balance` (positive = receivable/DR, negative = payable/CR).
 */
export function resolveOpeningBalanceSignedValue(
  amountText: string,
  direction: OpeningBalanceDirection
): number {
  const parsed = Number.parseFloat(String(amountText || "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(parsed) || parsed <= 0) {
    return 0;
  }
  return direction === "receivable" ? parsed : -parsed;
}

/**
 * Returns the two toggle options for Balance Direction, with the default option first.
 */
export function getOpeningBalanceDirectionMeta(
  partyType: PartyTypeValue
): OpeningBalanceDirectionOption[] {
  if (partyType === "vendor") {
    return [
      { value: "payable", label: "We have to pay vendor", shortTag: "CR / Payable" },
      { value: "receivable", label: "Vendor has to pay us (advance given)", shortTag: "DR / Receivable" },
    ];
  }
  return [
    { value: "receivable", label: "Client has to pay us", shortTag: "DR / Receivable" },
    { value: "payable", label: "We have to pay client (advance)", shortTag: "CR / Payable" },
  ];
}

/**
 * Formats the colored helper line shown below Opening Balance.
 */
export function formatOpeningBalanceHelper(
  amountText: string,
  direction: OpeningBalanceDirection
): { text: string; tone: "receivable" | "payable" | "neutral" } {
  const abs = Number.parseFloat(String(amountText || "").replace(/[^0-9.]/g, ""));
  if (!Number.isFinite(abs) || abs <= 0) {
    return { text: "Opening balance: PKR 0 (Settled)", tone: "neutral" };
  }
  if (direction === "receivable") {
    return { text: `Receivable: PKR ${abs.toLocaleString()} (DR)`, tone: "receivable" };
  }
  return { text: `Payable: PKR ${abs.toLocaleString()} (CR)`, tone: "payable" };
}

