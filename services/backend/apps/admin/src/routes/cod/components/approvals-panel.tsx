import { Button, StatusBadge, Table, Text, Textarea } from "@medusajs/ui";
import { useState } from "react";
import { ConfirmModal, FieldBlock, Notice, formatDateTime } from "../../../components/erp-ui";

export type CodApprovalAction = "cash_correction" | "commission_override" | "dues_receipt";

export type CodApproval = {
  id: string;
  action_type: CodApprovalAction;
  order_group_id: string | null;
  seller_id: string | null;
  payload: Record<string, unknown>;
  requested_by: string;
  requested_at: string;
  status: string;
};

export type CodGroupLite = {
  display?: string;
  orderIds?: string;
};

const money = (minor: number) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    maximumFractionDigits: 2,
  }).format((Number(minor) || 0) / 100);

const ACTION_LABELS: Record<CodApprovalAction, string> = {
  cash_correction: "Cash correction",
  commission_override: "Commission override",
  dues_receipt: "Dues receipt",
};

function approvalTitle(approval: CodApproval, groups: Record<string, CodGroupLite>): string {
  if (approval.action_type === "dues_receipt") {
    const period = String(approval.payload.period ?? "");
    const seller = String(approval.payload.seller_id ?? approval.seller_id ?? "");
    return `Settlement receipt · ${seller || "seller"} · ${period}`;
  }
  const groupId = approval.order_group_id ?? "";
  return groups[groupId]?.display ?? groupId ?? "-";
}

/**
 * Maker-checker approval inbox for COD cash corrections above threshold, commission
 * overrides and settlement receipts at or above the receipts threshold. Decisions are taken
 * through an explicit confirm modal with a note/reason.
 */
export function ApprovalsPanel({
  approvals,
  groups,
  onDecision,
  canDecide = true,
  receiptThresholdMinor,
}: {
  approvals: CodApproval[];
  groups: Record<string, CodGroupLite>;
  onDecision: (approval: CodApproval, decision: "approve" | "reject", note: string) => Promise<void>;
  canDecide?: boolean;
  receiptThresholdMinor?: number | null;
}) {
  const [target, setTarget] = useState<{ approval: CodApproval; decision: "approve" | "reject" } | null>(
    null,
  );
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  const open = (approval: CodApproval, decision: "approve" | "reject") => {
    setTarget({ approval, decision });
    setNote(decision === "approve" ? "Approved from COD approvals queue" : "");
    setError("");
  };

  const submit = async () => {
    if (!target) return;
    const trimmed = note.trim();
    if (target.decision === "reject" && trimmed.length < 3) {
      setError("A rejection reason is required (at least 3 characters).");
      return;
    }
    setBusy(true);
    setError("");
    try {
      await onDecision(
        target.approval,
        target.decision,
        trimmed || (target.decision === "approve" ? "Approved from COD approvals queue" : trimmed),
      );
      setTarget(null);
      setNote("");
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const detailFor = (approval: CodApproval): string => {
    const title = approvalTitle(approval, groups);
    if (approval.action_type === "cash_correction") {
      return `Cash correction on ${title}: status "${String(approval.payload.status ?? "")}" for ${money(Number(approval.payload.amount_minor ?? 0))}. Reason: ${String(approval.payload.reason ?? "-")}.`;
    }
    if (approval.action_type === "commission_override") {
      return `Commission override on ${title}${approval.seller_id ? ` for seller ${approval.seller_id}` : ""}: ${Number(approval.payload.commission_bps ?? 0) / 100}%. Reason: ${String(approval.payload.reason ?? "-")}.`;
    }
    return `Settlement receipt on ${title}: ${money(Number(approval.payload.amount_minor ?? 0))} with reference ${String(approval.payload.reference ?? "-")}${approval.payload.note ? ` (${String(approval.payload.note)})` : ""}. Approving records the receipt against the seller's statement for that period.`;
  };

  const targetDetail = target ? detailFor(target.approval) : "";

  return (
    <div className="p-0">
      <div className="border-b border-ui-border-base px-6 py-4">
        <Text size="small" weight="plus">
          Pending finance approvals ({approvals.length})
        </Text>
        <Text size="xsmall" className="text-ui-fg-subtle">
          Cash corrections above the threshold, every commission override and settlement receipts at
          or above {receiptThresholdMinor && receiptThresholdMinor > 0 ? money(receiptThresholdMinor) : "the configured threshold"} require a different finance
          operator to approve. The requester cannot approve their own action; approving executes
          the action immediately, rejecting leaves the ledger untouched.
        </Text>
      </div>
      {!canDecide ? (
        <Notice tone="warning">
          Your account lacks the finance approve permission (finance.approve); you can review the
          queue but Approve / Reject buttons are disabled.
        </Notice>
      ) : null}
      {error && !target ? (
        <Notice tone="error" onDismiss={() => setError("")}>
          {error}
        </Notice>
      ) : null}
      <div style={{ overflowX: "auto" }}>
        <Table>
          <Table.Header>
            <Table.Row>
              <Table.HeaderCell>Action</Table.HeaderCell>
              <Table.HeaderCell>Reference</Table.HeaderCell>
              <Table.HeaderCell>Detail</Table.HeaderCell>
              <Table.HeaderCell>Maker</Table.HeaderCell>
              <Table.HeaderCell>Requested</Table.HeaderCell>
              <Table.HeaderCell />
            </Table.Row>
          </Table.Header>
          <Table.Body>
            {approvals.map((approval) => (
              <Table.Row key={approval.id}>
                <Table.Cell>
                  <StatusBadge color="orange">{ACTION_LABELS[approval.action_type]}</StatusBadge>
                </Table.Cell>
                <Table.Cell>
                  <Text size="small" weight="plus">
                    {approvalTitle(approval, groups)}
                  </Text>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {approval.action_type === "dues_receipt"
                      ? `seller ${String(approval.payload.seller_id ?? approval.seller_id ?? "-")}`
                      : groups[approval.order_group_id ?? ""]?.orderIds ?? ""}
                  </Text>
                </Table.Cell>
                <Table.Cell>
                  {approval.action_type === "cash_correction" ? (
                    <>
                      <Text size="small">
                        {String(approval.payload.status ?? "")} ·{" "}
                        {money(Number(approval.payload.amount_minor ?? 0))}
                      </Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {String(approval.payload.reason ?? "")}
                      </Text>
                    </>
                  ) : approval.action_type === "commission_override" ? (
                    <>
                      <Text size="small">
                        {Number(approval.payload.commission_bps ?? 0) / 100}%{" "}
                        {approval.seller_id ? `· seller ${approval.seller_id}` : ""}
                      </Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {String(approval.payload.reason ?? "")}
                      </Text>
                    </>
                  ) : (
                    <>
                      <Text size="small">
                        {money(Number(approval.payload.amount_minor ?? 0))} · ref{" "}
                        {String(approval.payload.reference ?? "-")}
                      </Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        period {String(approval.payload.period ?? "-")}
                        {approval.payload.note ? ` · ${String(approval.payload.note)}` : ""}
                      </Text>
                    </>
                  )}
                </Table.Cell>
                <Table.Cell>
                  <Text size="small">{approval.requested_by}</Text>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    You must be signed in as a different operator to decide.
                  </Text>
                </Table.Cell>
                <Table.Cell>{formatDateTime(approval.requested_at)}</Table.Cell>
                <Table.Cell className="text-right">
                  <div className="flex justify-end gap-2">
                    <Button
                      size="small"
                      variant="primary"
                      disabled={!canDecide}
                      onClick={() => open(approval, "approve")}
                    >
                      Approve
                    </Button>
                    <Button
                      size="small"
                      variant="secondary"
                      disabled={!canDecide}
                      onClick={() => open(approval, "reject")}
                    >
                      Reject
                    </Button>
                  </div>
                </Table.Cell>
              </Table.Row>
            ))}
            {approvals.length === 0 ? (
              <Table.Row>
                <Table.Cell>
                  <Text size="small" className="text-ui-fg-subtle">
                    No pending approvals.
                  </Text>
                </Table.Cell>
              </Table.Row>
            ) : null}
          </Table.Body>
        </Table>
      </div>

      <ConfirmModal
        open={target !== null}
        title={
          target?.decision === "approve"
            ? `Approve ${target ? ACTION_LABELS[target.approval.action_type].toLowerCase() : "action"}?`
            : `Reject ${target ? ACTION_LABELS[target.approval.action_type].toLowerCase() : "action"}?`
        }
        confirmLabel={target?.decision === "approve" ? "Approve & execute" : "Reject"}
        danger={target?.decision === "reject"}
        busy={busy}
        onCancel={() => {
          setTarget(null);
          setError("");
        }}
        onConfirm={() => void submit()}
      >
        {target ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <div>{targetDetail}</div>
            <div>
              Maker: <strong>{target.approval.requested_by}</strong>.{" "}
              {target.decision === "approve"
                ? "Approval executes this action and writes an audit event."
                : "Rejection cancels the request; no ledger change is made."}
            </div>
            {error ? <Notice tone="error">{error}</Notice> : null}
            <FieldBlock
              label={
                target.decision === "reject"
                  ? "Rejection reason (required, at least 3 characters)"
                  : "Approval note"
              }
            >
              <Textarea
                rows={2}
                value={note}
                onChange={(event) => setNote(event.target.value)}
                placeholder={
                  target.decision === "reject"
                    ? "Explain why this request is rejected"
                    : "Approval note (recorded in the audit trail)"
                }
              />
            </FieldBlock>
          </div>
        ) : null}
      </ConfirmModal>
    </div>
  );
}
