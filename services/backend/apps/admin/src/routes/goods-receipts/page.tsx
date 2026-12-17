import { ArchiveBox } from "@medusajs/icons";
import {
  Button,
  Container,
  Heading,
  Input,
  StatusBadge,
  Table,
  Text,
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useMemo, useState } from "react";
import {
  ConfirmModal,
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  PermissionNotice,
  StatCard,
  StatRow,
  StatusPill,
  formatDateTime,
  qty,
} from "../../components/erp-ui";
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";

type PurchaseOption = {
  id: number;
  number: string | null;
  reference: string | null;
  partyName: string;
  state: string;
  shipmentState: string;
  invoiceState: string;
  purchaseDate: string;
  totalAmount: string;
};

type GrnLinePlan = {
  purchaseLineId: number;
  sku: string;
  productName: string;
  orderedQty: number;
  previouslyAcceptedQty: number;
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
  rejectionReason: string | null;
  cumulativeAcceptedQty: number;
  remainingAfterQty: number;
  unit: string;
  unitPrice: string;
  unitPriceMinor: number;
  overReceived: boolean;
  acceptedValueMinor: number;
  rejectedValueMinor: number;
  replacementDueQty: number;
};

type GrnPlan = {
  date: string;
  notes: string | null;
  tolerancePercent: number;
  lines: GrnLinePlan[];
  totals: {
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
    acceptedValueMinor: number;
    rejectedValueMinor: number;
  };
  fullyReceived: boolean;
  partial: boolean;
  overReceipt: boolean;
};

type GrnRecord = {
  id: string;
  number: string;
  purchaseId: number;
  date: string;
  supplierCode: string | null;
  supplierName: string | null;
  tolerancePercent: number;
  totals: GrnPlan["totals"];
  lines: GrnLinePlan[];
  trytonMoveIds: number[];
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
};

type PoLine = {
  line_id: number;
  sku: string;
  product_name: string;
  ordered_qty: number;
  accepted_qty: number;
  pending_move_qty: number;
  unit: string;
  unit_price: string;
  unit_price_minor: number;
};

type GrnContext = {
  purchase: {
    id: number;
    number: string | null;
    reference: string | null;
    supplier_code: string | null;
    supplier_name: string | null;
    state: string;
    shipment_state: string;
    invoice_state: string;
    lines: PoLine[];
  };
  grns: GrnRecord[];
};

type ThreeWayLine = {
  purchaseLineId: number | null;
  sku: string | null;
  productName: string;
  orderedQty: number;
  acceptedQty: number;
  billedQty: number;
  pendingToReceiveQty: number;
  unbilledAcceptedQty: number;
  overBilledQty: number;
  poUnitPriceMinor: number | null;
  billUnitPriceMinor: number | null;
  flags: string[];
};

type ThreeWayMatch = {
  purchaseId: number;
  purchaseNumber: string | null;
  supplierCode: string | null;
  supplierName: string | null;
  status: "matched" | "mismatch" | "not_billed";
  blocking: boolean;
  bill: { invoiceId: number; number: string | null; state: string; totalMinor: number; untaxedMinor: number } | null;
  lines: ThreeWayLine[];
  mismatches: Array<{ code: string; message: string; purchaseLineId: number | null; sku: string | null }>;
  totals: {
    orderedQty: number;
    acceptedQty: number;
    billedQty: number;
    acceptedValueMinor: number;
    billedValueMinor: number;
  };
  tolerance: { qtyTolerancePercent: number; priceTolerancePercent: number };
};

type ThreeWayResponse = { match: ThreeWayMatch; grns: GrnRecord[] };

type ReceiptLineForm = { received: string; rejected: string; reason: string };

export const config: RouteConfig = {
  label: "Goods receipts (GRN)",
  icon: ArchiveBox,
  rank: 18,
  nested: "/inventory",
};

export default function GrnPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canPostGrn = can("inventory-adjustment.post");
  const canBill = can("finance.configure");
  const grnDenied = cannot("inventory-adjustment.post");
  const billDenied = cannot("finance.configure");
  const [purchaseId, setPurchaseId] = useState<number | null>(null);

  // Purchase list
  const purchases = useQuery({
    queryKey: ["buildkart", "grn", "purchases"],
    queryFn: () =>
      erpFetch<{ purchases: PurchaseOption[] }>("/admin/buildkart/procurement/purchases?limit=100"),
  });

  const context = useQuery({
    queryKey: ["buildkart", "grn", "context", purchaseId],
    queryFn: () =>
      erpFetch<GrnContext>(`/admin/buildkart/procurement/purchases/${purchaseId}/grn`),
    enabled: purchaseId !== null,
  });

  const [qtyTol, setQtyTol] = useState("0");
  const [priceTol, setPriceTol] = useState("0");
  const match = useQuery({
    queryKey: ["buildkart", "grn", "match", purchaseId, qtyTol, priceTol],
    queryFn: () =>
      erpFetch<ThreeWayResponse>(
        `/admin/buildkart/procurement/purchases/${purchaseId}/three-way-match?qty_tolerance_percent=${encodeURIComponent(qtyTol)}&price_tolerance_percent=${encodeURIComponent(priceTol)}`,
      ),
    enabled: purchaseId !== null,
  });

  // Receipt form
  const [receiptDate, setReceiptDate] = useState(todayIso());
  const [tolerance, setTolerance] = useState("0");
  const [grnNotes, setGrnNotes] = useState("");
  const [lineForms, setLineForms] = useState<Record<number, ReceiptLineForm>>({});
  const [preview, setPreview] = useState<GrnPlan | null>(null);
  const [previewBusy, setPreviewBusy] = useState(false);
  const [grnBusy, setGrnBusy] = useState(false);
  const [confirmGrn, setConfirmGrn] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  // Bill posting
  const [overrideReason, setOverrideReason] = useState("");
  const [billBusy, setBillBusy] = useState(false);
  const [confirmBill, setConfirmBill] = useState(false);
  const [billMessage, setBillMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );

  const po = context.data?.purchase ?? null;
  const grns = context.data?.grns ?? [];

  useEffect(() => {
    if (!po) return;
    const initial: Record<number, ReceiptLineForm> = {};
    for (const line of po.lines) initial[line.line_id] = { received: "", rejected: "", reason: "" };
    setLineForms(initial);
    setPreview(null);
    setMessage(null);
    setBillMessage(null);
    setOverrideReason("");
    setReceiptDate(todayIso());
  }, [po?.id]);

  const activePurchases = useMemo(
    () => (purchases.data?.purchases ?? []).slice().sort((a, b) => b.id - a.id),
    [purchases.data],
  );

  const updateLine = (lineId: number, patch: Partial<ReceiptLineForm>) => {
    setLineForms((current) => ({
      ...current,
      [lineId]: { ...(current[lineId] ?? { received: "", rejected: "", reason: "" }), ...patch },
    }));
    setPreview(null);
  };

  const buildRequestLines = (): Array<Record<string, unknown>> | null => {
    if (!po) return null;
    const lines: Array<Record<string, unknown>> = [];
    for (const line of po.lines) {
      const form = lineForms[line.line_id];
      if (!form || !form.received.trim()) continue;
      const received = Number(form.received);
      if (!Number.isFinite(received) || received <= 0) {
        setMessage({
          tone: "error",
          text: `${line.sku}: received quantity must be a positive number.`,
        });
        return null;
      }
      const entry: Record<string, unknown> = {
        purchase_line_id: line.line_id,
        received_qty: received,
      };
      if (form.rejected.trim()) {
        const rejected = Number(form.rejected);
        if (!Number.isFinite(rejected) || rejected < 0) {
          setMessage({ tone: "error", text: `${line.sku}: rejected quantity must be a non-negative number.` });
          return null;
        }
        if (rejected > 0) {
          entry.rejected_qty = rejected;
          if (!form.reason.trim()) {
            setMessage({ tone: "error", text: `${line.sku}: rejection reason is required when rejected qty > 0.` });
            return null;
          }
          entry.rejection_reason = form.reason.trim();
        }
      }
      lines.push(entry);
    }
    if (!lines.length) {
      setMessage({
        tone: "error",
        text: "Enter a received quantity on at least one line (or use Receive all remaining).",
      });
      return null;
    }
    return lines;
  };

  const receiveAllRemaining = () => {
    if (!po) return;
    setLineForms((current) => {
      const next = { ...current };
      for (const line of po.lines) {
        const remaining = Math.max(0, line.ordered_qty - line.accepted_qty);
        next[line.line_id] = {
          ...(next[line.line_id] ?? { received: "", rejected: "", reason: "" }),
          received: remaining > 0 ? String(remaining) : "",
        };
      }
      return next;
    });
    setPreview(null);
    setMessage(null);
  };

  const runPreview = async () => {
    if (!po) return;
    setMessage(null);
    setPreview(null);
    const lines = buildRequestLines();
    if (!lines) return;
    setPreviewBusy(true);
    try {
      const response = await erpFetch<{ preview: GrnPlan }>(
        `/admin/buildkart/procurement/purchases/${po.id}/grn`,
        {
          method: "POST",
          body: JSON.stringify({
            date: receiptDate,
            notes: grnNotes.trim() || undefined,
            tolerance_percent: Number(tolerance) || 0,
            lines,
            dry_run: true,
          }),
        },
      );
      setPreview(response.preview);
    } catch (error) {
      setMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setPreviewBusy(false);
    }
  };

  const postGrn = async () => {
    if (!po) return;
    setMessage(null);
    const lines = buildRequestLines();
    if (!lines) {
      setConfirmGrn(false);
      return;
    }
    setGrnBusy(true);
    try {
      const response = await erpFetch<{ grn: GrnRecord }>(
        `/admin/buildkart/procurement/purchases/${po.id}/grn`,
        {
          method: "POST",
          body: JSON.stringify({
            date: receiptDate,
            notes: grnNotes.trim() || undefined,
            tolerance_percent: Number(tolerance) || 0,
            lines,
          }),
        },
      );
      setMessage({
        tone: "success",
        text: `GRN ${response.grn.number} posted: accepted ${qty(response.grn.totals.acceptedQty)} (${inr(response.grn.totals.acceptedValueMinor)}), rejected ${qty(response.grn.totals.rejectedQty)} (${inr(response.grn.totals.rejectedValueMinor)})${response.grn.trytonMoveIds.length ? `; Tryton move(s) ${response.grn.trytonMoveIds.join(", ")}` : "; no Tryton move (nothing accepted)"}.`,
      });
      setPreview(null);
      const empty: Record<number, ReceiptLineForm> = {};
      for (const line of po.lines) empty[line.line_id] = { received: "", rejected: "", reason: "" };
      setLineForms(empty);
      setGrnNotes("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "context", po.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "match", po.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "purchases"] }),
      ]);
    } catch (error) {
      setMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setGrnBusy(false);
      setConfirmGrn(false);
    }
  };

  const postBill = async () => {
    if (!po) return;
    setBillMessage(null);
    setBillBusy(true);
    try {
      const body: Record<string, unknown> = {
        qty_tolerance_percent: Number(qtyTol) || 0,
        price_tolerance_percent: Number(priceTol) || 0,
      };
      if (overrideReason.trim()) body.override_reason = overrideReason.trim();
      const response = await erpFetch<{
        purchase: PurchaseOption & {
          invoices: Array<{ id: number; number: string | null; state: string; totalAmount: string }>;
        };
        override?: { reason: string };
      }>(`/admin/buildkart/procurement/purchases/${po.id}/bill`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      const posted = response.purchase.invoices.filter((invoice) => invoice.state === "posted");
      setBillMessage({
        tone: "success",
        text: `Vendor bill posted for PO #${po.id}: ${posted
          .map((invoice) => `${invoice.number ?? invoice.id} (${invoice.state}, ${inr(Math.round(Number(invoice.totalAmount) * 100))})`)
          .join(", ") || "see invoices"}${response.override ? ` — price override: ${response.override.reason}` : ""}.`,
      });
      setOverrideReason("");
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "match", po.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "context", po.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "purchases"] }),
      ]);
    } catch (error) {
      setBillMessage({ tone: "error", text: (error as Error).message });
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "match", po.id] });
    } finally {
      setBillBusy(false);
      setConfirmBill(false);
    }
  };

  const m = match.data?.match ?? null;
  const onlyPriceMismatch =
    m !== null &&
    m.mismatches.length > 0 &&
    [...new Set(m.mismatches.map((item) => item.code))].every((code) => code === "price_mismatch");
  const billDraftOrAbsent = m ? !m.bill || m.bill.state === "draft" : false;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Goods receipts (GRN)</Heading>
              <StatusBadge color="blue">Partial receipt · QC · 3-way match</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Receive a purchase order partially or fully with QC accept/reject quantities, then
              review the PO ↔ GRN ↔ vendor bill three-way match before posting the bill.
            </Text>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
            <FieldBlock label="Purchase order" width={340}>
              <select
                value={purchaseId === null ? "" : String(purchaseId)}
                onChange={(event) =>
                  setPurchaseId(event.target.value ? Number(event.target.value) : null)
                }
                style={{
                  height: 32,
                  border: "1px solid #d1d5db",
                  borderRadius: 6,
                  padding: "0 8px",
                  background: "transparent",
                  fontSize: 13,
                  width: "100%",
                }}
              >
                <option value="">Select a purchase order…</option>
                {activePurchases.map((purchase) => (
                  <option key={purchase.id} value={purchase.id}>
                    #{purchase.id} · {purchase.reference ?? purchase.number ?? "no ref"} ·{" "}
                    {purchase.partyName} · {purchase.state} / {purchase.shipmentState}
                  </option>
                ))}
              </select>
            </FieldBlock>
            <Button
              size="small"
              variant="secondary"
              disabled={purchaseId === null}
              onClick={() => {
                if (purchaseId === null) return;
                queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "context", purchaseId] });
                queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "match", purchaseId] });
              }}
            >
              Refresh PO
            </Button>
          </div>
        </div>

        <PermissionNotice show={grnDenied} permissions={["inventory-adjustment.post"]} />
        <PermissionNotice show={billDenied} permissions={["finance.configure"]} />

        {purchaseId === null ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              Choose a purchase order above to record a goods receipt, inspect prior GRNs and run
              the three-way match.
            </Text>
            {purchases.isError ? (
              <Text size="small" className="mt-2 text-ui-fg-error">
                {(purchases.error as Error).message}
              </Text>
            ) : null}
          </div>
        ) : context.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading purchase order...
          </Text>
        ) : context.isError ? (
          <Notice tone="error">{(context.error as Error).message}</Notice>
        ) : po ? (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                alignItems: "center",
                padding: "14px 24px 4px",
              }}
            >
              <Text size="large" weight="plus">
                PO #{po.id}
              </Text>
              <Text size="small">{po.reference ?? po.number ?? ""}</Text>
              <StatusBadge color="blue">{po.supplier_code ?? "-"} · {po.supplier_name ?? "-"}</StatusBadge>
              <StatusPill status={po.state} />
              <StatusBadge color="grey">shipment: {po.shipment_state}</StatusBadge>
              <StatusBadge color="grey">invoice: {po.invoice_state}</StatusBadge>
            </div>
            <DetailGrid>
              <DetailItem label="Purchase number">{po.number ?? "-"}</DetailItem>
              <DetailItem label="Reference">{po.reference ?? "-"}</DetailItem>
              <DetailItem label="Supplier">{po.supplier_code ?? "-"} · {po.supplier_name ?? "-"}</DetailItem>
              <DetailItem label="Lines">{po.lines.length}</DetailItem>
              <DetailItem label="GRNs recorded">{grns.length}</DetailItem>
            </DetailGrid>

            {/* PO lines */}
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>SKU / product</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Ordered</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Accepted (GRN)</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Pending move qty</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Unit price</Table.HeaderCell>
                    <Table.HeaderCell>Unit</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {po.lines.map((line) => (
                    <Table.Row key={line.line_id}>
                      <Table.Cell>
                        <Text weight="plus">
                          <code>{line.sku}</code>
                        </Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {line.product_name}
                        </Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">{qty(line.ordered_qty)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(line.accepted_qty)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(line.pending_move_qty)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(line.unit_price_minor)}</Table.Cell>
                      <Table.Cell>{line.unit}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>

            {/* Receive goods */}
            <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
              <Text size="small" weight="plus">
                Record goods receipt (GRN)
              </Text>
              {message ? (
                <Notice tone={message.tone} onDismiss={() => setMessage(null)}>
                  {message.text}
                </Notice>
              ) : null}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <FieldBlock label="Receipt date" width={140}>
                  <Input value={receiptDate} onChange={(event) => setReceiptDate(event.target.value)} />
                </FieldBlock>
                <FieldBlock label="Over-receipt tolerance %" width={150}>
                  <Input value={tolerance} onChange={(event) => setTolerance(event.target.value)} placeholder="0" />
                </FieldBlock>
                <FieldBlock label="Notes (optional)" width={260}>
                  <Input value={grnNotes} onChange={(event) => setGrnNotes(event.target.value)} placeholder="Vehicle, condition, etc." />
                </FieldBlock>
                <Button size="small" variant="secondary" onClick={receiveAllRemaining}>
                  Fill remaining qty
                </Button>
              </div>
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>SKU</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Ordered</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Accepted so far</Table.HeaderCell>
                      <Table.HeaderCell>Received qty</Table.HeaderCell>
                      <Table.HeaderCell>Rejected qty</Table.HeaderCell>
                      <Table.HeaderCell>Rejection reason</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {po.lines.map((line) => {
                      const form = lineForms[line.line_id] ?? { received: "", rejected: "", reason: "" };
                      const remaining = Math.max(0, line.ordered_qty - line.accepted_qty);
                      return (
                        <Table.Row key={line.line_id}>
                          <Table.Cell>
                            <Text weight="plus">
                              <code>{line.sku}</code>
                            </Text>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              remaining {qty(remaining)} {line.unit}
                            </Text>
                          </Table.Cell>
                          <Table.Cell className="text-right">{qty(line.ordered_qty)}</Table.Cell>
                          <Table.Cell className="text-right">{qty(line.accepted_qty)}</Table.Cell>
                          <Table.Cell>
                            <Input
                              className="w-24"
                              value={form.received}
                              onChange={(event) => updateLine(line.line_id, { received: event.target.value })}
                              placeholder={remaining > 0 ? String(remaining) : "0"}
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <Input
                              className="w-24"
                              value={form.rejected}
                              onChange={(event) => updateLine(line.line_id, { rejected: event.target.value })}
                              placeholder="0"
                            />
                          </Table.Cell>
                          <Table.Cell>
                            <Input
                              value={form.reason}
                              onChange={(event) => updateLine(line.line_id, { reason: event.target.value })}
                              placeholder="Required if rejected > 0"
                            />
                          </Table.Cell>
                        </Table.Row>
                      );
                    })}
                  </Table.Body>
                </Table>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <Button size="small" variant="secondary" onClick={runPreview} disabled={previewBusy || !canPostGrn}>
                  {previewBusy ? "Checking..." : "Preview / validate"}
                </Button>
                <Button size="small" variant="primary" onClick={() => setConfirmGrn(true)} disabled={grnBusy || !canPostGrn}>
                  Post GRN
                </Button>
              </div>

              {preview ? (
                <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <StatusBadge color="blue">Preview</StatusBadge>
                    <Text size="small">
                      {preview.fullyReceived ? "Fully received" : "Partial receipt"}
                      {preview.overReceipt ? " · over-receipt within tolerance" : ""}
                    </Text>
                    <StatusBadge color="grey">tolerance {preview.tolerancePercent}%</StatusBadge>
                  </div>
                  <div className="overflow-x-auto" style={{ marginTop: 8 }}>
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>SKU</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Received</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Accepted</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Rejected</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Accepted value</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Rejected value</Table.HeaderCell>
                          <Table.HeaderCell>Flags</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {preview.lines.map((line) => (
                          <Table.Row key={line.purchaseLineId}>
                            <Table.Cell>
                              <code>{line.sku}</code>
                            </Table.Cell>
                            <Table.Cell className="text-right">{qty(line.receivedQty)}</Table.Cell>
                            <Table.Cell className="text-right">{qty(line.acceptedQty)}</Table.Cell>
                            <Table.Cell className="text-right">
                              {qty(line.rejectedQty)}
                              {line.rejectionReason ? (
                                <Text size="xsmall" className="text-ui-fg-subtle">
                                  {line.rejectionReason}
                                </Text>
                              ) : null}
                            </Table.Cell>
                            <Table.Cell className="text-right">{inr(line.acceptedValueMinor)}</Table.Cell>
                            <Table.Cell className="text-right">{inr(line.rejectedValueMinor)}</Table.Cell>
                            <Table.Cell>
                              {line.overReceived ? <StatusBadge color="orange">over-received</StatusBadge> : null}
                              {line.replacementDueQty > 0 ? (
                                <StatusBadge color="orange">replacement due {qty(line.replacementDueQty)}</StatusBadge>
                              ) : null}
                              {!line.overReceived && line.replacementDueQty === 0 ? "-" : null}
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table>
                  </div>
                </div>
              ) : null}
            </div>

            {/* Prior GRNs */}
            <div style={{ padding: "12px 24px 16px" }}>
              <Text size="small" weight="plus" className="mb-2">
                Goods receipt notes ({grns.length})
              </Text>
              {grns.length === 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  No GRNs recorded for this purchase order yet.
                </Text>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>GRN</Table.HeaderCell>
                        <Table.HeaderCell>Date</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Received</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Accepted</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Rejected</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Accepted value</Table.HeaderCell>
                        <Table.HeaderCell>Lines</Table.HeaderCell>
                        <Table.HeaderCell>Tryton moves</Table.HeaderCell>
                        <Table.HeaderCell>By</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {grns.map((grn) => (
                        <Table.Row key={grn.id}>
                          <Table.Cell>
                            <Text weight="plus">{grn.number}</Text>
                            {grn.notes ? (
                              <Text size="xsmall" className="text-ui-fg-subtle">
                                {grn.notes}
                              </Text>
                            ) : null}
                          </Table.Cell>
                          <Table.Cell>{grn.date}</Table.Cell>
                          <Table.Cell className="text-right">{qty(grn.totals.receivedQty)}</Table.Cell>
                          <Table.Cell className="text-right">{qty(grn.totals.acceptedQty)}</Table.Cell>
                          <Table.Cell className="text-right">{qty(grn.totals.rejectedQty)}</Table.Cell>
                          <Table.Cell className="text-right">{inr(grn.totals.acceptedValueMinor)}</Table.Cell>
                          <Table.Cell>
                            {grn.lines
                              .map(
                                (line) =>
                                  `${line.sku}: ${qty(line.receivedQty)} rec / ${qty(line.acceptedQty)} acc / ${qty(line.rejectedQty)} rej${line.rejectionReason ? ` (${line.rejectionReason})` : ""}`,
                              )
                              .join(" · ")}
                          </Table.Cell>
                          <Table.Cell>
                            {grn.trytonMoveIds.length ? grn.trytonMoveIds.join(", ") : "-"}
                          </Table.Cell>
                          <Table.Cell>
                            {grn.createdBy ?? "-"}
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {formatDateTime(grn.createdAt)}
                            </Text>
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
              )}
            </div>

            {/* Three-way match */}
            <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", justifyContent: "space-between" }}>
                <div>
                  <Text size="small" weight="plus">
                    Three-way match (PO ↔ GRN ↔ vendor bill)
                  </Text>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    Bill posting is blocked while mismatches remain, except a price-only mismatch
                    with a documented override reason.
                  </Text>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
                  <FieldBlock label="Qty tolerance %" width={110}>
                    <Input value={qtyTol} onChange={(event) => setQtyTol(event.target.value)} />
                  </FieldBlock>
                  <FieldBlock label="Price tolerance %" width={110}>
                    <Input value={priceTol} onChange={(event) => setPriceTol(event.target.value)} />
                  </FieldBlock>
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                      queryClient.invalidateQueries({ queryKey: ["buildkart", "grn", "match", purchaseId] })
                    }
                  >
                    Re-evaluate
                  </Button>
                </div>
              </div>

              {billMessage ? (
                <Notice tone={billMessage.tone} onDismiss={() => setBillMessage(null)}>
                  {billMessage.text}
                </Notice>
              ) : null}

              {match.isPending ? (
                <Text size="small" className="text-ui-fg-subtle">
                  Running three-way match...
                </Text>
              ) : match.isError ? (
                <Text size="small" className="text-ui-fg-error">
                  {(match.error as Error).message}
                </Text>
              ) : m ? (
                <>
                  <StatRow>
                    <StatCard
                      label="Match status"
                      value={m.status.replace(/_/g, " ")}
                      tone={m.status === "matched" ? "success" : m.status === "mismatch" ? "danger" : "default"}
                    />
                    <StatCard label="Blocking" value={m.blocking ? "Yes" : "No"} tone={m.blocking ? "danger" : "success"} />
                    <StatCard label="Ordered qty" value={qty(m.totals.orderedQty)} />
                    <StatCard label="Accepted qty" value={qty(m.totals.acceptedQty)} />
                    <StatCard label="Billed qty" value={qty(m.totals.billedQty)} />
                    <StatCard label="Accepted value" value={inr(m.totals.acceptedValueMinor)} />
                    <StatCard label="Billed value" value={inr(m.totals.billedValueMinor)} />
                  </StatRow>

                  <DetailGrid>
                    <DetailItem label="Vendor bill">
                      {m.bill ? (
                        <>
                          {m.bill.number ?? `#${m.bill.invoiceId}`} · <StatusPill status={m.bill.state} /> ·
                          total {inr(m.bill.totalMinor)} (untaxed {inr(m.bill.untaxedMinor)})
                        </>
                      ) : (
                        "No draft/posted bill yet"
                      )}
                    </DetailItem>
                    <DetailItem label="Tolerance (qty / price)">
                      {m.tolerance.qtyTolerancePercent}% / {m.tolerance.priceTolerancePercent}%
                    </DetailItem>
                    <DetailItem label="Supplier">
                      {m.supplierCode ?? "-"} · {m.supplierName ?? "-"}
                    </DetailItem>
                  </DetailGrid>

                  {m.mismatches.length > 0 ? (
                    <Notice tone={m.blocking ? "error" : "warning"}>
                      Flags:{" "}
                      {m.mismatches
                        .map((mismatch) => `[${mismatch.code}] ${mismatch.message}`)
                        .join(" · ")}
                    </Notice>
                  ) : (
                    <Notice tone="success">
                      No mismatches detected{m.bill ? "" : " (vendor bill not raised yet)"}.
                    </Notice>
                  )}

                  <div className="overflow-x-auto">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>SKU</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Ordered</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Accepted</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Billed</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Pending receive</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Unbilled accepted</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Over-billed</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">PO price</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Bill price</Table.HeaderCell>
                          <Table.HeaderCell>Flags</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {m.lines.map((line, index) => (
                          <Table.Row key={`${line.purchaseLineId ?? "x"}-${index}`}>
                            <Table.Cell>
                              <Text weight="plus">
                                <code>{line.sku ?? "-"}</code>
                              </Text>
                              <Text size="xsmall" className="text-ui-fg-subtle">
                                {line.productName}
                              </Text>
                            </Table.Cell>
                            <Table.Cell className="text-right">{qty(line.orderedQty)}</Table.Cell>
                            <Table.Cell className="text-right">{qty(line.acceptedQty)}</Table.Cell>
                            <Table.Cell className="text-right">{qty(line.billedQty)}</Table.Cell>
                            <Table.Cell className="text-right">{qty(line.pendingToReceiveQty)}</Table.Cell>
                            <Table.Cell className="text-right">{qty(line.unbilledAcceptedQty)}</Table.Cell>
                            <Table.Cell className="text-right">{qty(line.overBilledQty)}</Table.Cell>
                            <Table.Cell className="text-right">
                              {line.poUnitPriceMinor !== null ? inr(line.poUnitPriceMinor) : "-"}
                            </Table.Cell>
                            <Table.Cell className="text-right">
                              {line.billUnitPriceMinor !== null ? inr(line.billUnitPriceMinor) : "-"}
                            </Table.Cell>
                            <Table.Cell>
                              <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                                {line.flags.map((flag) => (
                                  <StatusBadge
                                    key={flag}
                                    color={flag === "matched" ? "green" : flag === "pending_bill" || flag === "partial_receipt" ? "orange" : "red"}
                                  >
                                    {flag.replace(/_/g, " ")}
                                  </StatusBadge>
                                ))}
                              </div>
                            </Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table>
                  </div>

                  {/* Bill actions */}
                  <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
                    {m.blocking && onlyPriceMismatch ? (
                      <FieldBlock label="Price override reason (required, 4+ characters) — only price mismatches remain">
                        <Input
                          value={overrideReason}
                          onChange={(event) => setOverrideReason(event.target.value)}
                          placeholder="e.g. Supplier revised price agreed on call 18 Dec"
                        />
                      </FieldBlock>
                    ) : null}
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <Button
                        size="small"
                        variant="primary"
                        disabled={
                          billBusy ||
                          !canBill ||
                          !billDraftOrAbsent ||
                          (m.blocking && !(onlyPriceMismatch && overrideReason.trim().length >= 4))
                        }
                        onClick={() => setConfirmBill(true)}
                      >
                        {m.bill && m.bill.state !== "draft" ? "Bill already posted" : "Post vendor bill"}
                      </Button>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {!billDraftOrAbsent
                          ? `Bill ${m.bill?.number ?? ""} is ${m.bill?.state}; nothing left to post.`
                          : m.blocking
                            ? onlyPriceMismatch
                              ? "Price mismatch only: enter an override reason (4+ chars) to allow posting."
                              : "Resolve quantity/GRN mismatches (or receive the pending quantity) before posting the bill."
                            : "The bill will be posted to Tryton GL through the procurement flow."}
                      </Text>
                    </div>
                  </div>
                </>
              ) : null}
            </div>
          </>
        ) : null}
      </Container>

      <ConfirmModal
        open={confirmGrn}
        title={`Post goods receipt for PO #${po?.id ?? ""}?`}
        confirmLabel="Post GRN"
        busy={grnBusy}
        onCancel={() => setConfirmGrn(false)}
        onConfirm={() => void postGrn()}
      >
        {po ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              Received quantities on PO #{po.id} ({po.reference ?? po.number ?? ""}) will be recorded
              as a GRN, and accepted quantities move into stock via Tryton stock moves.
            </div>
            <ul style={{ paddingLeft: 18, listStyle: "disc" }}>
              {po.lines
                .map((line) => ({ line, form: lineForms[line.line_id] }))
                .filter(({ form }) => form && form.received.trim())
                .map(({ line, form }) => (
                  <li key={line.line_id}>
                    <code>{line.sku}</code>: received {form.received}
                    {form.rejected.trim() ? `, rejected ${form.rejected} (${form.reason || "no reason"})` : ", accepted all"}
                  </li>
                ))}
            </ul>
            <div>Rejected quantities are recorded for replacement follow-up and are not taken into stock.</div>
          </div>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={confirmBill}
        title={`Post vendor bill for PO #${po?.id ?? ""}?`}
        confirmLabel="Post vendor bill"
        busy={billBusy}
        onCancel={() => setConfirmBill(false)}
        onConfirm={() => void postBill()}
      >
        {m ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              The draft supplier bill attached to PO #{m.purchaseId} will be posted to the Tryton
              ledger with match status <strong>{m.status.replace(/_/g, " ")}</strong>.
            </div>
            <div>
              Accepted value {inr(m.totals.acceptedValueMinor)} · billed value{" "}
              {inr(m.totals.billedValueMinor)} · tolerances {m.tolerance.qtyTolerancePercent}% qty /{" "}
              {m.tolerance.priceTolerancePercent}% price.
            </div>
            {overrideReason.trim() ? (
              <div>
                Price override reason: <strong>{overrideReason.trim()}</strong>
              </div>
            ) : null}
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
