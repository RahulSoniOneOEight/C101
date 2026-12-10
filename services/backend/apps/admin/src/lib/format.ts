/**
 * Shared admin formatting. Keep dates, money and labels consistent across pages
 * instead of letting each table call toLocaleString with its own options.
 */

export const ADMIN_TIME_ZONE = "Asia/Kolkata";

type DateInput = string | number | Date | null | undefined;

function asDate(value: DateInput): Date | null {
  if (value === null || value === undefined || value === "") return null;
  const date = value instanceof Date ? value : new Date(value);
  return Number.isNaN(date.getTime()) ? null : date;
}

export function formatDateTime(value: DateInput): string {
  const date = asDate(value);
  if (!date) return "—";
  const text = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: ADMIN_TIME_ZONE,
  }).format(date);
  return `${text} IST`;
}

export function formatRelativeDateTime(value: DateInput): string {
  const date = asDate(value);
  if (!date) return "—";
  const seconds = Math.round((date.getTime() - Date.now()) / 1000);
  const absolute = Math.abs(seconds);
  if (absolute < 60) return seconds <= 0 ? "just now" : "in a moment";
  if (absolute < 3600) {
    const minutes = Math.round(absolute / 60);
    return seconds < 0 ? `${minutes}m ago` : `in ${minutes}m`;
  }
  if (absolute < 86_400) {
    const hours = Math.round(absolute / 3600);
    return seconds < 0 ? `${hours}h ago` : `in ${hours}h`;
  }
  if (absolute < 7 * 86_400) {
    const days = Math.round(absolute / 86_400);
    return seconds < 0 ? `${days}d ago` : `in ${days}d`;
  }
  return formatDateTime(value);
}

export function formatMoneyMinor(
  minor: number | null | undefined,
  currency = "INR",
): string {
  if (minor === null || minor === undefined || !Number.isFinite(minor)) {
    return "—";
  }
  const code = (currency || "INR").toUpperCase();
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: code,
    maximumFractionDigits: code === "INR" ? 0 : 2,
  }).format(minor / 100);
}

/** Medusa order totals are already in major currency units. */
export function formatMoneyMajor(
  amount: number | null | undefined,
  currency = "INR",
): string {
  if (amount === null || amount === undefined || !Number.isFinite(amount)) {
    return "—";
  }
  const code = (currency || "INR").toUpperCase();
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: code,
    maximumFractionDigits: code === "INR" ? 0 : 2,
  }).format(amount);
}

export function formatNumber(value: number | null | undefined): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? "—"
    : new Intl.NumberFormat("en-IN").format(value);
}

export function pluralize(
  count: number,
  singular: string,
  plural = `${singular}s`,
): string {
  return `${formatNumber(count)} ${count === 1 ? singular : plural}`;
}

export function titleCaseLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

export function maskEmail(value: string | null | undefined): string | null {
  if (!value || !value.includes("@")) return null;
  const [local, domain] = value.split("@");
  if (!local || !domain) return null;
  return `${local.slice(0, 1)}***@${domain}`;
}

export function initials(value: string | null | undefined): string {
  if (!value?.trim()) return "?";
  const parts = value.trim().split(/\s+/).slice(0, 2);
  return parts.map((part) => part[0]?.toUpperCase() ?? "").join("") || "?";
}
