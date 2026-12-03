import { format } from "date-fns";
import { getDaysRemaining, isLicenseExpiredWithGrace } from "@/lib/licenseUtils";
import { parseValidDate } from "@/lib/sessionUtils";

export interface SubscriptionAccessSummaryInput {
  plan?: string | null;
  licenseStatus?: string | null;
  licenseExpiry?: string | null;
  createdAt?: string | null;
  isLifetime?: boolean;
  now?: Date;
}

export interface SubscriptionAccessSummary {
  planLabel: string;
  isLifetime: boolean;
  statusLabel: string;
  isExpired: boolean;
  startDateLabel: string | null;
  expiryDateLabel: string | null;
  daysLeftLabel: string | null;
}

export function formatSubscriptionPlanLabel(
  plan?: string | null,
  isLifetimeFlag?: boolean
): string {
  const normalized = (plan || "").trim().toLowerCase();
  if (isLifetimeFlag || normalized === "lifetime") return "Lifetime";
  if (normalized === "monthly") return "Monthly";
  if (normalized === "yearly") return "Yearly";
  if (!normalized || normalized === "free" || normalized === "trial") return "Trial";
  return normalized.charAt(0).toUpperCase() + normalized.slice(1);
}

export function buildSubscriptionAccessSummary(
  input: SubscriptionAccessSummaryInput
): SubscriptionAccessSummary {
  const now = input.now ?? new Date();
  const normalizedPlan = (input.plan || "").trim().toLowerCase();
  const isLifetime = Boolean(input.isLifetime || normalizedPlan === "lifetime");
  const planLabel = formatSubscriptionPlanLabel(input.plan, isLifetime);

  const startDate = parseValidDate(input.createdAt);
  const startDateLabel = startDate ? format(startDate, "MMM dd, yyyy") : null;

  if (isLifetime) {
    return {
      planLabel,
      isLifetime: true,
      statusLabel: "Active",
      isExpired: false,
      startDateLabel,
      expiryDateLabel: null,
      daysLeftLabel: null,
    };
  }

  const expiryDate = parseValidDate(input.licenseExpiry);
  const expiryDateLabel = expiryDate ? format(expiryDate, "MMM dd, yyyy") : null;

  const isExpiredByDate = expiryDate
    ? isLicenseExpiredWithGrace(expiryDate, now)
    : false;
  const normalizedStatus = (input.licenseStatus || "").trim().toLowerCase();
  const isExpired = isExpiredByDate || normalizedStatus === "expired" || normalizedStatus === "suspended";

  let statusLabel = "Active";
  if (normalizedStatus === "expired" || isExpiredByDate) statusLabel = "Expired";
  else if (normalizedStatus === "suspended") statusLabel = "Suspended";
  else if (normalizedStatus) {
    statusLabel = normalizedStatus.charAt(0).toUpperCase() + normalizedStatus.slice(1);
  }

  let daysLeftLabel: string | null = null;
  if (expiryDate) {
    const days = getDaysRemaining(expiryDate, now);
    if (days < 0) daysLeftLabel = "Expired";
    else if (days === 0) daysLeftLabel = "Expires today";
    else if (days === 1) daysLeftLabel = "1 day left";
    else daysLeftLabel = `${days} days left`;
  }

  return {
    planLabel,
    isLifetime: false,
    statusLabel,
    isExpired,
    startDateLabel,
    expiryDateLabel,
    daysLeftLabel,
  };
}

