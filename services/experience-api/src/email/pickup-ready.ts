export interface PickupReadyEmailInput {
  orderNumber: string;
  buyerName?: string | null;
  sellerName?: string | null;
  pointName?: string | null;
  city: string;
  state: string;
  postalCode: string;
  hours: string;
  otp: string;
  otpExpiresAt: string;
  amountText: string;
  orderUrl?: string | null;
}

export interface PickupReadyEmail {
  subject: string;
  text: string;
  html: string;
}

function escapeHtml(value: string): string {
  return value
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function expiresLabel(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "in 72 hours";
  return `on ${date.toLocaleString("en-IN", {
    timeZone: "Asia/Kolkata",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    hour12: true,
  })} IST`;
}

/** Email sent when the seller marks a pickup order ready. Carries the one-time collection code. */
export function buildPickupReadyEmail(input: PickupReadyEmailInput): PickupReadyEmail {
  const name = (input.buyerName ?? "").trim();
  const greeting = name ? `Hello ${name},` : "Hello,";
  const place = [input.pointName, `${input.city}, ${input.state} ${input.postalCode}`]
    .filter((part) => Boolean(part && part.trim()))
    .join(" · ");
  const seller = (input.sellerName ?? "").trim() || "the seller";
  const lines = [
    greeting,
    "",
    `Your order ${input.orderNumber} is ready for pickup from ${seller}.`,
    "",
    `Pickup point: ${place}`,
    `Collection hours: ${input.hours}`,
    `Pay at pickup: ${input.amountText} (cash or UPI)`,
    "",
    `Your collection code: ${input.otp}`,
    `Show or read this 6-digit code to the seller when you collect. It is valid until ${expiresLabel(input.otpExpiresAt)}.`,
    "",
    "The seller will share the exact street address when you arrive. Do not share this code with anyone before you collect the order.",
    ...(input.orderUrl ? ["", `Order details: ${input.orderUrl}`] : []),
    "",
    "- BazarBee",
  ];
  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    `<p>Your order <strong>${escapeHtml(input.orderNumber)}</strong> is ready for pickup from ${escapeHtml(seller)}.</p>`,
    `<p><strong>Pickup point:</strong> ${escapeHtml(place)}<br/>`,
    `<strong>Collection hours:</strong> ${escapeHtml(input.hours)}<br/>`,
    `<strong>Pay at pickup:</strong> ${escapeHtml(input.amountText)} (cash or UPI)</p>`,
    `<p style="font-size:22px;letter-spacing:4px;font-weight:700">${escapeHtml(input.otp)}</p>`,
    `<p>Show or read this 6-digit code to the seller when you collect. It is valid until ${escapeHtml(expiresLabel(input.otpExpiresAt))}.</p>`,
    `<p>The seller will share the exact street address when you arrive. Do not share this code with anyone before you collect the order.</p>`,
    ...(input.orderUrl ? [`<p><a href="${escapeHtml(input.orderUrl)}">Order details</a></p>`] : []),
    "<p>- BazarBee</p>",
  ].join("");
  return {
    subject: `Ready for pickup - code ${input.otp} - order ${input.orderNumber}`,
    text: lines.join("\n"),
    html,
  };
}
