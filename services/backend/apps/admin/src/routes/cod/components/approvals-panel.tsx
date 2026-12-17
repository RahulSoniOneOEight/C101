import { Button, StatusBadge, Table, Text, Textarea } from "@medusajs/ui";
import { useState } from "react";
import { ConfirmModal, FieldBlock, Notice, formatDateTime } from "../../../components/erp-ui";

export type CodApproval = {
  id: string;
  action_type: "cash_correction" | "commission_override";
  order_group_id: string;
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

/**
 * Maker-checker approval inbox for COD cash corrections above threshold and commission
 * overrides. Decisions are taken through an explicit confirm modal with a note/reason.
 */
export function ApprovalsPanel({
  approvals,
  groups,
  onDecision,
}: {
  approvals: CodApproval[];
  groups: Record<string, CodGroupLite>;
  onDecision: (approval: CodApproval, decision: "approve" | "reject", note: string) => Promise<void>;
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

  const targetDetail = target
    ? target.approval.action_type === "cash_correction"
      ? `Cash correction on ${groups[target.approval.order_group_id]?.display ?? target.approval.order_group_id}: status "${String(target.approval.payload.status ?? "")}" for ${money(Number(target.approval.payload.amount_minor ?? 0))}. Reason: ${String(target.approval.payload.reason ?? "-")}.`
      : `Commission override on ${groups[target.approval.order_group_id]?.display ?? target.approval.order_group_id}${target.approval.seller_id ? ` for seller ${target.approval.seller_id}` : ""}: ${Number(target.approval.payload.commission_bps ?? 0) / 100}%. Reason: ${String(target.approval.payload.reason ?? "-")}.`
    : "";

  return (
    <div className="p-0">
      <div className="border-b border-ui-border-base px-6 py-4">
        <Text size="small" weight="plus">
          Pending finance approvals ({approvals.length})
        </Text>
        <Text size="xsmall" className="text-ui-fg-subtle">
          Cash corrections above the threshold and every commission override require a different
          finance operator to approve. The requester cannot approve their own action; approving
          executes the correction/override immediately, rejecting leaves the ledger untouched.
        </Text>
      </div>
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
              <Table.HeaderCell>Order</Table.HeaderCell>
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
                  <StatusBadge color="orange">
                    {approval.action_type === "cash_correction" ? "Cash correction" : "Commission override"}
                  </StatusBadge>
                </Table.Cell>
                <Table.Cell>
                  <Text size="small" weight="plus">
                    {groups[approval.order_group_id]?.display ?? approval.order_group_id}
                  </Text>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {groups[approval.order_group_id]?.orderIds ?? ""}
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
                  ) : (
                    <>
                      <Text size="small">
                        {Number(approval.payload.commission_bps ?? 0) / 100}%{" "}
                        {approval.seller_id ? `· seller ${approval.seller_id}` : ""}
                      </Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {String(approval.payload.reason ?? "")}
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
                    <Button size="small" variant="primary" onClick={() => open(approval, "approve")}>
                      Approve
                    </Button>
                    <Button size="small" variant="secondary" onClick={() => open(approval, "reject")}>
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
            ? `Approve ${target.approval.action_type === "cash_correction" ? "cash correction" : "commission override"}?`
            : `Reject ${target?.approval.action_type === "cash_correction" ? "cash correction" : "commission override"}?`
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
