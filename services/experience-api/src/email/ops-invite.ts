/**
 * The email an invited operator receives.
 *
 * Kept separate from the request handlers so the exact message can be rendered and asserted without
 * a session, a database, or a mail provider — the invite flow is the one place where a wrong
 * instruction costs a person an hour and a support call.
 */

export interface OpsInviteEmailInput {
  email: string;
  name?: string | null;
  inviteUrl: string;
  portalUrl: string;
}

export interface OpsInviteEmail {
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

export function buildOpsInviteEmail(input: OpsInviteEmailInput): OpsInviteEmail {
  const name = (input.name ?? "").trim();
  const greeting = name ? `Hello ${name},` : "Hello,";
  const portal = input.portalUrl;

  const steps = [
    `Open ${portal} and sign in with this email address. Cloudflare emails you a 6-digit code.`,
    "Set up an authenticator app when asked - scan the QR code and enter the 6-digit code.",
    "Keep the recovery codes shown at the end. They are the only way back in if you lose the phone.",
    `Set your console password here: ${input.inviteUrl}`,
  ];

  const text = [
    greeting,
    "",
    "You have been given access to the BazarBee admin console.",
    "",
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    "",
    "The password link expires in about a day. If it has expired, ask a superadmin for a new one.",
  ].join("\n");

  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    "<p>You have been given access to the BazarBee admin console.</p>",
    "<ol>",
    `<li>Open <a href="${escapeHtml(portal)}">${escapeHtml(portal)}</a> and sign in with this email address. Cloudflare emails you a 6-digit code.</li>`,
    "<li>Set up an authenticator app when asked &mdash; scan the QR code and enter the 6-digit code.</li>",
    "<li>Keep the recovery codes shown at the end. They are the only way back in if you lose the phone.</li>",
    `<li><a href="${escapeHtml(input.inviteUrl)}">Set your console password</a></li>`,
    "</ol>",
    "<p>The password link expires in about a day. If it has expired, ask a superadmin for a new one.</p>",
  ].join("");

  return { subject: "Your BazarBee admin access", text, html };
}
