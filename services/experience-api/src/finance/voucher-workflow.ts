/**
 * Journal voucher attachments + maker-checker approval workflow (Phase 1.4 extension).
 *
 * Pure validation for voucher attachments (filename, MIME allowlist, base64 payload, 2 MB cap,
 * sha256 digest) and decision rules (approve/reject require pending status and a different actor
 * than the submitter; reject requires a reason; retry only applies to failed postings).
 */
import { createHash } from "node:crypto";

export const MAX_ATTACHMENT_BYTES = 2 * 1024 * 1024;

export const ALLOWED_ATTACHMENT_TYPES: readonly string[] = [
  "application/pdf",
  "image/png",
  "image/jpeg",
  "text/csv",
  "text/plain",
  "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
];

export interface VoucherAttachmentInput {
  filename: string;
  contentType: string;
  data: Uint8Array;
  sizeBytes: number;
  sha256: string;
}

export type WorkflowResult<T> = { ok: true; value: T } | { ok: false; errors: string[] };

function text(value: unknown): string {
  return typeof value === "string" ? value.trim() : "";
}

function sanitizeFilename(raw: string): string | null {
  const name = raw.replace(/\\/g, "/").split("/").pop()?.trim() ?? "";
  if (!name || name.length > 160) return null;
  if (name === "." || name === "..") return null;
  if (/[\u0000-\u001f\u007f]/.test(name)) return null;
  return name;
}

/** Validate an attachment upload `{filename, content_type, data_base64}`. */
export function validateAttachmentInput(input: unknown): WorkflowResult<VoucherAttachmentInput> {
  if (!input || typeof input !== "object") {
    return { ok: false, errors: ["Expected a JSON object."] };
  }
  const raw = input as Record<string, unknown>;
  const errors: string[] = [];
  const filename = sanitizeFilename(text(raw.filename));
  if (!filename) {
    errors.push("filename is required (1-160 characters, no path separators or control characters).");
  }
  let contentType = text(raw.content_type ?? raw.contentType).toLowerCase();
  let base64 = typeof raw.data_base64 === "string" ? raw.data_base64.trim() : "";
  if (base64.startsWith("data:")) {
    const comma = base64.indexOf(",");
    if (comma > 5) {
      const header = base64.slice(5, comma);
      if (!contentType) contentType = header.split(";")[0].trim().toLowerCase();
      base64 = base64.slice(comma + 1).trim();
    }
  }
  if (!ALLOWED_ATTACHMENT_TYPES.includes(contentType)) {
    errors.push(`content_type must be one of: ${ALLOWED_ATTACHMENT_TYPES.join(", ")}.`);
  }
  if (!base64) {
    errors.push("data_base64 is required.");
  } else if (!/^[A-Za-z0-9+/=\r\n\s]+$/.test(base64)) {
    errors.push("data_base64 is not valid base64.");
  }
  if (errors.length) return { ok: false, errors };
  const compact = base64.replace(/\s+/g, "");
  const data = new Uint8Array(Buffer.from(compact, "base64"));
  if (!data.length) {
    return { ok: false, errors: ["Attachment is empty."] };
  }
  if (data.length > MAX_ATTACHMENT_BYTES) {
    return {
      ok: false,
      errors: [`Attachment is ${data.length} bytes; maximum is ${MAX_ATTACHMENT_BYTES} bytes (2 MB).`],
    };
  }
  const sha256 = createHash("sha256").update(data).digest("hex");
  return {
    ok: true,
    value: {
      filename: filename!,
      contentType,
      data,
      sizeBytes: data.length,
      sha256,
    },
  };
}

export type VoucherAction = "approve" | "reject" | "retry";

export interface VoucherDecisionInput {
  status: string;
  requestedBy: string;
  actorId: string;
  action: VoucherAction;
  note?: string | null;
  reason?: string | null;
}

/** Validate approve/reject/retry decisions including the maker-checker (four-eyes) rule. */
export function validateVoucherDecision(
  input: VoucherDecisionInput,
): WorkflowResult<{ action: VoucherAction; note: string | null }> {
  const errors: string[] = [];
  const actorId = input.actorId.trim();
  if (!actorId) errors.push("Actor identity is required.");
  if (input.action === "retry") {
    if (input.status !== "failed") {
      errors.push(`Voucher is ${input.status}; only failed vouchers can be retried.`);
    }
    if (errors.length) return { ok: false, errors };
    return { ok: true, value: { action: "retry", note: text(input.note) || null } };
  }
  if (input.status !== "pending_approval") {
    errors.push(`Voucher is ${input.status}; only pending_approval vouchers can be ${input.action === "approve" ? "approved" : "rejected"}.`);
  }
  if (
    actorId &&
    input.requestedBy.trim() &&
    actorId.toLowerCase() === input.requestedBy.trim().toLowerCase()
  ) {
    errors.push("Approver must be a different person from the voucher submitter (maker-checker).");
  }
  const reason = text(input.reason ?? input.note);
  if (input.action === "reject" && !reason) {
    errors.push("Rejection reason is required.");
  }
  if (errors.length) return { ok: false, errors };
  return { ok: true, value: { action: input.action, note: reason || null } };
}
