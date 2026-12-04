/**
 * The email an invited operator receives.
 *
 * This is the instruction sheet for the whole onboarding: Cloudflare sign-in, authenticator
 * enrolment, recovery codes, then the console password. It is written as an ordered list because
 * the person has no other source — the steps run across three screens that look nothing like each
 * other, and a wrong order produces "codes always rejected" or "no Mercur account yet".
 *
 * Kept separate from the request handlers so the exact wording can be rendered and asserted without
 * a session, a database, or a mail provider.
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
    `Open ${portal} and enter this email address on the Cloudflare sign-in page. Cloudflare emails you a 6-digit code; enter it.`,
    "You will land on the account setup page. Check the badge in the corner says \"Ops · production\", add the setup key shown there to your authenticator app (Google Authenticator, 1Password, Authy) - or tap \"Open in an authenticator app\" - then enter the 6-digit code the app shows.",
    "Save the recovery codes shown on that page. They are the only way back in if you lose your phone - keep them somewhere you can reach without the phone.",
    `You are then taken to your password page. If you are not, open this link: ${input.inviteUrl} - choose a password for the console.`,
    `Return to ${portal}, enter the 6-digit code, then your email address and the password you just set. You are in.`,
  ];

  const text = [
    greeting,
    "",
    "You now have access to the BazarBee admin console.",
    "",
    "Before you start you need: access to this email address, a phone with an authenticator app, and about five minutes without interruptions.",
    "",
    ...steps.map((step, index) => `${index + 1}. ${step}`),
    "",
    "After today you will not need the password again: open the console link, sign in with Cloudflare, enter the 6-digit code, and you are in.",
    "",
    "Notes:",
    `- The password link above expires in about a day. If it has expired, ask the person who invited you for a new one.`,
    "- If the setup page says codes are wrong every time, your authenticator entry was probably created for a different environment. Ask for the invite to be re-sent.",
    "- If you see a 6-digit code request before you have set up the authenticator, follow the steps in order from the top.",
    "",
    "If anything does not work, reply to the person who invited you.",
  ].join("\n");

  const html = [
    `<p>${escapeHtml(greeting)}</p>`,
    "<p>You now have access to the BazarBee admin console.</p>",
    "<p>Before you start you need: access to this email address, a phone with an authenticator app, " +
      "and about five minutes without interruptions.</p>",
    "<ol>",
    `<li>Open <a href="${escapeHtml(portal)}">${escapeHtml(portal)}</a> and enter this email address on the Cloudflare sign-in page. Cloudflare emails you a 6-digit code; enter it.</li>`,
    "<li>You will land on the account setup page. Check the badge in the corner says " +
      "<strong>Ops &middot; production</strong>, add the setup key shown there to your authenticator app " +
      "(Google Authenticator, 1Password, Authy) &mdash; or tap &ldquo;Open in an authenticator app&rdquo; " +
      "&mdash; then enter the 6-digit code the app shows.</li>",
    "<li>Save the <strong>recovery codes</strong> shown on that page. They are the only way back in " +
      "if you lose your phone &mdash; keep them somewhere you can reach without the phone.</li>",
    `<li>You are then taken to your <a href="${escapeHtml(input.inviteUrl)}">password page</a> &mdash; choose a password for the console.</li>`,
    `<li>Return to <a href="${escapeHtml(portal)}">${escapeHtml(portal)}</a>, enter the 6-digit code, then your email address and the password you just set. You are in.</li>`,
    "</ol>",
    "<p>After today you will not need the password again: open the console link, sign in with " +
      "Cloudflare, enter the 6-digit code, and you are in.</p>",
    "<p><strong>Notes</strong></p>",
    "<ul>",
    "<li>The password link above expires in about a day. If it has expired, ask the person who " +
      "invited you for a new one.</li>",
    "<li>If the setup page says codes are wrong every time, your authenticator entry was probably " +
      "created for a different environment. Ask for the invite to be re-sent.</li>",
    "<li>If you see a 6-digit code request before you have set up the authenticator, follow the " +
      "steps in order from the top.</li>",
    "</ul>",
    "<p>If anything does not work, reply to the person who invited you.</p>",
  ].join("");

  return { subject: "Your BazarBee admin access", text, html };
}
