const TIME_ZONE = "Asia/Kolkata";

export function formatDateTime(value: string | number | Date | null | undefined): string {
  if (value === null || value === undefined || value === "") return "—";
  const date = value instanceof Date ? value : new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  const text = new Intl.DateTimeFormat("en-IN", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit",
    hour12: true,
    timeZone: TIME_ZONE,
  }).format(date);
  return `${text} IST`;
}

export function formatMoneyMinor(
  minor: number | null | undefined,
  currency = "INR",
): string {
  if (minor === null || minor === undefined || !Number.isFinite(minor)) return "—";
  const code = (currency || "INR").toUpperCase();
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: code,
    maximumFractionDigits: code === "INR" ? 0 : 2,
  }).format(minor / 100);
}

export function titleCaseLabel(value: string | null | undefined): string {
  if (!value) return "—";
  return value
    .replaceAll("_", " ")
    .replace(/\b\w/g, (character) => character.toUpperCase());
}

/** Short, stable reference for a UUID-shaped seller record. */
export function shortReference(prefix: string, value: string | null | undefined): string {
  if (!value) return "—";
  const compact = value.replaceAll("-", "").slice(-6).toUpperCase();
  return `${prefix}-${compact}`;
}
