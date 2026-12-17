import { describe, expect, test } from "bun:test";
import { createHash } from "node:crypto";
import {
  MAX_ATTACHMENT_BYTES,
  validateAttachmentInput,
  validateVoucherDecision,
} from "./voucher-workflow.js";

const HELLO = Buffer.from("hello voucher", "utf8").toString("base64");

describe("voucher attachment validation", () => {
  test("accepts PDF/image/CSV base64 payloads and computes digest", () => {
    const result = validateAttachmentInput({
      filename: "invoice-123.pdf",
      content_type: "application/pdf",
      data_base64: HELLO,
    });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error(result.errors.join("; "));
    expect(result.value.filename).toBe("invoice-123.pdf");
    expect(result.value.contentType).toBe("application/pdf");
    expect(result.value.sizeBytes).toBe(13);
    expect(new TextDecoder().decode(result.value.data)).toBe("hello voucher");
    expect(result.value.sha256).toBe(
      createHash("sha256").update("hello voucher").digest("hex"),
    );
  });

  test("accepts data URLs, strips path from filename and infers content type", () => {
    const result = validateAttachmentInput({
      filename: "C:\\Users\\me\\receipt.png",
      data_base64: `data:image/png;base64,${HELLO}`,
    });
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.value.filename).toBe("receipt.png");
      expect(result.value.contentType).toBe("image/png");
    }
    const prefixed = validateAttachmentInput({
      filename: "sheet.xlsx",
      data_base64: `data:application/vnd.openxmlformats-officedocument.spreadsheetml.sheet;base64,${HELLO}`,
    });
    expect(prefixed.ok).toBe(true);
  });

  test("rejects unsupported types, empty/oversized/invalid payloads and bad filenames", () => {
    const badType = validateAttachmentInput({
      filename: "file.exe",
      content_type: "application/x-msdownload",
      data_base64: HELLO,
    });
    expect(badType.ok).toBe(false);
    if (!badType.ok) expect(badType.errors.join(" ")).toContain("content_type must be one of");

    const badName = validateAttachmentInput({
      filename: "..",
      content_type: "text/plain",
      data_base64: HELLO,
    });
    expect(badName.ok).toBe(false);
    if (!badName.ok) expect(badName.errors.join(" ")).toContain("filename is required");

    const badBase64 = validateAttachmentInput({
      filename: "a.txt",
      content_type: "text/plain",
      data_base64: "not base64 !!!",
    });
    expect(badBase64.ok).toBe(false);

    const empty = validateAttachmentInput({
      filename: "empty.txt",
      content_type: "text/plain",
      data_base64: Buffer.from("").toString("base64"),
    });
    expect(empty.ok).toBe(false);

    const missing = validateAttachmentInput({ filename: "a.txt", content_type: "text/plain" });
    expect(missing.ok).toBe(false);
    if (!missing.ok) expect(missing.errors.join(" ")).toContain("data_base64 is required");

    const big = Buffer.alloc(MAX_ATTACHMENT_BYTES + 1, 1).toString("base64");
    const tooBig = validateAttachmentInput({
      filename: "big.pdf",
      content_type: "application/pdf",
      data_base64: big,
    });
    expect(tooBig.ok).toBe(false);
    if (!tooBig.ok) expect(tooBig.errors.join(" ")).toContain("maximum is");

    expect(validateAttachmentInput(null).ok).toBe(false);
  });
});

describe("maker-checker decision rules", () => {
  const pending = { status: "pending_approval", requestedBy: "maker-1", actorId: "checker-2" };

  test("approves pending voucher by a different actor", () => {
    expect(validateVoucherDecision({ ...pending, action: "approve", note: "Verified invoice" })).toEqual({
      ok: true,
      value: { action: "approve", note: "Verified invoice" },
    });
  });

  test("blocks self-approval (case-insensitive) and wrong status", () => {
    const self = validateVoucherDecision({ ...pending, actorId: "MAKER-1", action: "approve" });
    expect(self.ok).toBe(false);
    if (!self.ok) expect(self.errors.join(" ")).toContain("different person from the voucher submitter");

    const already = validateVoucherDecision({
      status: "posted",
      requestedBy: "maker-1",
      actorId: "checker-2",
      action: "approve",
    });
    expect(already.ok).toBe(false);
    if (!already.ok) expect(already.errors.join(" ")).toContain("only pending_approval vouchers can be approved");

    const noActor = validateVoucherDecision({ ...pending, actorId: "", action: "approve" });
    expect(noActor.ok).toBe(false);
    if (!noActor.ok) expect(noActor.errors.join(" ")).toContain("Actor identity is required");
  });

  test("rejection requires a reason and blocks self-rejection", () => {
    const noReason = validateVoucherDecision({ ...pending, action: "reject" });
    expect(noReason.ok).toBe(false);
    if (!noReason.ok) expect(noReason.errors.join(" ")).toContain("Rejection reason is required");

    const ok = validateVoucherDecision({ ...pending, action: "reject", reason: "Wrong GL account" });
    expect(ok).toEqual({ ok: true, value: { action: "reject", note: "Wrong GL account" } });

    const self = validateVoucherDecision({
      ...pending,
      actorId: "maker-1",
      action: "reject",
      reason: "x",
    });
    expect(self.ok).toBe(false);
    if (!self.ok) expect(self.errors.join(" ")).toContain("maker-checker");
  });

  test("retry is only allowed for failed vouchers and does not need a different actor", () => {
    const ok = validateVoucherDecision({
      status: "failed",
      requestedBy: "maker-1",
      actorId: "maker-1",
      action: "retry",
    });
    expect(ok).toEqual({ ok: true, value: { action: "retry", note: null } });
    const notFailed = validateVoucherDecision({
      status: "posted",
      requestedBy: "maker-1",
      actorId: "checker-2",
      action: "retry",
    });
    expect(notFailed.ok).toBe(false);
    if (!notFailed.ok) expect(notFailed.errors.join(" ")).toContain("only failed vouchers can be retried");
  });
});
