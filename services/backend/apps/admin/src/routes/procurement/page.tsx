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
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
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
import { erpFetch, inr } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";

type PurchaseLine = {
  id: number;
  sku: string;
  productName: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  amount: string;
};

type PurchaseInvoice = {
  id: number;
  number: string | null;
  state: string;
  invoiceDate: string;
  amountToPay: string;
  totalAmount: string;
};

type Purchase = {
  id: number;
  number: string | null;
  reference: string | null;
  partyName: string;
  state: string;
  shipmentState: string;
  invoiceState: string;
  purchaseDate: string;
  totalAmount: string;
  lines: PurchaseLine[];
  moves: Array<{ id: number; state: string; quantity: string }>;
  invoices: PurchaseInvoice[];
};

type GrnLite = {
  id: string;
  number: string;
  date: string;
  totals: {
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
    acceptedValueMinor: number;
    rejectedValueMinor: number;
  };
  lines: Array<{
    sku: string;
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
    rejectionReason: string | null;
  }>;
  trytonMoveIds: number[];
  createdBy: string | null;
  createdAt: string | null;
};

type PaymentResult = {
  invoiceId: number;
  invoiceNumber: string | null;
  amountMinor: number;
  paymentMoveId: number | null;
  paymentNumber: string | null;
  invoiceState: string;
  amountToPay: string;
  reconciled: boolean;
};

type ActionTarget = { purchase: Purchase; action: "receive" | "bill" | "pay" };

export const config: RouteConfig = {
  label: "Procurement",
  icon: ArchiveBox,
  rank: 11,
  nested: "/inventory",
};

const money = (value: string) => `\u20B9${Number(value || 0).toFixed(2)}`;

export default function ProcurementPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canCreatePo = can("inventory-adjustment.submit");
  const canPostReceiptPerm = can("inventory-adjustment.post");
  const canPostBillPay = can("finance.configure");
  const createDenied = cannot("inventory-adjustment.submit");
  const receiptDenied = cannot("inventory-adjustment.post");
  const billPayDenied = cannot("finance.configure");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<number | null>(null);

  // Create form
  const [supplierCode, setSupplierCode] = useState("SUP-001");
  const [sku, setSku] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [unitPrice, setUnitPrice] = useState("");
  const [reference, setReference] = useState("");
  const [createError, setCreateError] = useState("");
  const [createNotice, setCreateNotice] = useState("");
  const [createBusy, setCreateBusy] = useState(false);

  // Actions
  const [actionTarget, setActionTarget] = useState<ActionTarget | null>(null);
  const [actionBusy, setActionBusy] = useState(false);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");

  const purchases = useQuery({
    queryKey: ["buildkart", "procurement-purchases"],
    queryFn: () =>
      erpFetch<{ purchases: Purchase[] }>("/admin/buildkart/procurement/purchases?limit=100").then(
        (body) => body.purchases ?? [],
      ),
    refetchInterval: 30_000,
  });

  const detail = useQuery({
    queryKey: ["buildkart", "procurement-purchase", selectedId],
    queryFn: () =>
      erpFetch<{ purchase: Purchase; grns: GrnLite[] }>(
        `/admin/buildkart/procurement/purchases/${selectedId}`,
      ),
    enabled: selectedId !== null,
  });

  const list = purchases.data ?? [];
  const selected = detail.data?.purchase ?? null;
  const grns = detail.data?.grns ?? [];

  const kpis = useMemo(() => {
    let open = 0;
    let awaitingGrn = 0;
    let billsDueCount = 0;
    let billsDueMinor = 0;
    let received = 0;
    for (const purchase of list) {
      if (purchase.state !== "done" && purchase.state !== "cancelled") open += 1;
      if (purchase.shipmentState === "received") received += 1;
      else if (purchase.state !== "cancelled") awaitingGrn += 1;
      for (const invoice of purchase.invoices) {
        if (invoice.state === "posted" && Number(invoice.amountToPay) > 0) {
          billsDueCount += 1;
          billsDueMinor += Math.round(Number(invoice.amountToPay) * 100);
        }
      }
    }
    return { open, awaitingGrn, billsDueCount, billsDueMinor, received };
  }, [list]);

  const filtered = useMemo(() => {
    const q = search.trim().toLowerCase();
    return list.filter((purchase) => {
      if (q) {
        const haystack = [
          `#${purchase.id}`,
          purchase.number ?? "",
          purchase.reference ?? "",
          purchase.partyName ?? "",
          ...purchase.lines.map((line) => `${line.sku} ${line.productName}`),
        ]
          .join(" ")
          .toLowerCase();
        if (!haystack.includes(q)) return false;
      }
      if (statusFilter === "open") {
        return purchase.state !== "done" && purchase.state !== "cancelled";
      }
      if (statusFilter === "awaiting_grn") {
        return purchase.shipmentState !== "received" && purchase.state !== "cancelled";
      }
      if (statusFilter === "received") return purchase.shipmentState === "received";
      if (statusFilter === "bill_due") {
        return purchase.invoices.some(
          (invoice) => invoice.state === "posted" && Number(invoice.amountToPay) > 0,
        );
      }
      return true;
    });
  }, [list, search, statusFilter]);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["buildkart", "procurement-purchases"] });
    if (selectedId !== null) {
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "procurement-purchase", selectedId] });
    }
  };

  const createPurchase = async () => {
    setCreateError("");
    setCreateNotice("");
    if (!supplierCode.trim()) {
      setCreateError("Supplier code is required (for example SUP-001).");
      return;
    }
    if (!sku.trim()) {
      setCreateError("SKU is required.");
      return;
    }
    const qtyNumber = Number(quantity);
    if (!Number.isInteger(qtyNumber) || qtyNumber <= 0) {
      setCreateError("Quantity must be a positive integer.");
      return;
    }
    if (!/^\d+(\.\d{1,2})?$/.test(unitPrice.trim()) || Number(unitPrice) <= 0) {
      setCreateError("Unit price must be a positive amount with at most 2 decimals.");
      return;
    }
    setCreateBusy(true);
    try {
      const response = await erpFetch<{ purchase: Purchase }>(
        "/admin/buildkart/procurement/purchases",
        {
          method: "POST",
          body: JSON.stringify({
            supplier_code: supplierCode.trim(),
            sku: sku.trim(),
            quantity: qtyNumber,
            unit_price: unitPrice.trim(),
            ...(reference.trim() ? { reference: reference.trim() } : {}),
          }),
        },
      );
      const purchase = response.purchase;
      setCreateNotice(
        `PO ${purchase.number ?? `#${purchase.id}`} created — ${purchase.state}, receipt ${purchase.shipmentState}, bill ${purchase.invoiceState}, total ${money(purchase.totalAmount)}.`,
      );
      setSelectedId(purchase.id);
      setReference("");
      setSku("");
      setUnitPrice("");
      setQuantity("1");
      await refresh();
    } catch (createFailure) {
      setCreateError((createFailure as Error).message);
    } finally {
      setCreateBusy(false);
    }
  };

  const runAction = async () => {
    if (!actionTarget) return;
    const { purchase, action } = actionTarget;
    setActionBusy(true);
    setError("");
    setNotice("");
    try {
      if (action === "pay") {
        const response = await erpFetch<{ payment: PaymentResult }>(
          `/admin/buildkart/procurement/purchases/${purchase.id}/pay`,
          { method: "POST", body: JSON.stringify({}) },
        );
        const payment = response.payment;
        setNotice(
          `${payment.invoiceNumber ?? `bill #${payment.invoiceId}`} paid: ${inr(payment.amountMinor)}${payment.paymentMoveId ? ` (payment move ${payment.paymentMoveId}${payment.paymentNumber ? ` / ${payment.paymentNumber}` : ""})` : ""}; invoice state ${payment.invoiceState}, balance ${payment.amountToPay}${payment.reconciled ? ", reconciled" : ""}.`,
        );
      } else {
        const response = await erpFetch<{ purchase: Purchase }>(
          `/admin/buildkart/procurement/purchases/${purchase.id}/${action}`,
          { method: "POST", body: JSON.stringify({}) },
        );
        const updated = response.purchase;
        if (action === "receive") {
          setNotice(
            `${updated.number ?? `#${updated.id}`} receipt: shipment state ${updated.shipmentState}; moves ${updated.moves
              .map((move) => `#${move.id} ${move.state} (${move.quantity})`)
              .join(", ")}.`,
          );
        } else {
          const posted = updated.invoices
            .filter((invoice) => invoice.state === "posted")
            .map((invoice) => `${invoice.number ?? `#${invoice.id}`} ${money(invoice.totalAmount)}`)
            .join(", ");
          setNotice(
            `${updated.number ?? `#${updated.id}`} bill: invoice state ${updated.invoiceState}${posted ? `; posted ${posted}` : ""}; amount to pay ${updated.invoices.map((invoice) => `${invoice.number ?? invoice.id}: ${invoice.amountToPay}`).join(", ") || "-"}.`,
          );
        }
      }
      await refresh();
    } catch (actionError) {
      setError((actionError as Error).message);
      await refresh();
    } finally {
      setActionBusy(false);
      setActionTarget(null);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Procurement</Heading>
              <StatusBadge color="blue">Purchase orders</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Create, receive, bill and pay purchase orders in BazarBee Trading. Partial receipts,
              QC rejection and three-way match live on the Goods receipts screen.
            </Text>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Link to="/goods-receipts" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
              Goods receipts (GRN)
            </Link>
            <Link to="/rfqs" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
              RFQs
            </Link>
            <Link to="/vendor-payments" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
              Vendor payments
            </Link>
            <Button size="small" variant="secondary" onClick={() => void refresh()}>
              Refresh
            </Button>
          </div>
        </div>

        <StatRow>
          <StatCard label="Open POs" value={kpis.open} tone={kpis.open > 0 ? "warning" : "default"} />
          <StatCard label="Awaiting goods receipt" value={kpis.awaitingGrn} tone={kpis.awaitingGrn > 0 ? "warning" : "default"} />
          <StatCard label="Received" value={kpis.received} tone="success" />
          <StatCard
            label="Posted bills with balance"
            value={kpis.billsDueCount}
            hint={inr(kpis.billsDueMinor)}
            tone={kpis.billsDueCount > 0 ? "warning" : "default"}
          />
          <StatCard label="Total POs" value={list.length} />
        </StatRow>
        <PermissionNotice show={createDenied} permissions={["inventory-adjustment.submit"]} />
        <PermissionNotice show={receiptDenied} permissions={["inventory-adjustment.post"]} />
        <PermissionNotice show={billPayDenied} permissions={["finance.configure"]} />

        {/* Create PO */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
          <Text size="small" weight="plus">
            New purchase order
          </Text>
          {createError ? (
            <Notice tone="error" onDismiss={() => setCreateError("")}>
              {createError}
            </Notice>
          ) : null}
          {createNotice ? (
            <Notice tone="success" onDismiss={() => setCreateNotice("")}>
              {createNotice}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="Supplier code" width={130}>
              <Input
                value={supplierCode}
                onChange={(event) => setSupplierCode(event.target.value)}
                placeholder="SUP-001"
                list="procurement-supplier-codes"
              />
            </FieldBlock>
            <datalist id="procurement-supplier-codes">
              <option value="SUP-001" />
            </datalist>
            <FieldBlock label="SKU" width={190}>
              <Input
                value={sku}
                onChange={(event) => setSku(event.target.value)}
                placeholder="EPCOS-2-5-MFD"
              />
            </FieldBlock>
            <FieldBlock label="Quantity" width={100}>
              <Input
                type="number"
                min={1}
                step={1}
                value={quantity}
                onChange={(event) => setQuantity(event.target.value)}
              />
            </FieldBlock>
            <FieldBlock label="Unit price (INR)" width={130}>
              <Input
                value={unitPrice}
                onChange={(event) => setUnitPrice(event.target.value)}
                placeholder="100.00"
              />
            </FieldBlock>
            <FieldBlock label="Reference (optional)" width={200}>
              <Input
                value={reference}
                onChange={(event) => setReference(event.target.value)}
                placeholder="RESTOCK-DEC"
              />
            </FieldBlock>
            <Button size="small" variant="primary" onClick={createPurchase} disabled={createBusy || !canCreatePo}>
              {createBusy ? "Creating..." : "Create purchase order"}
            </Button>
          </div>
          <Text size="xsmall" className="text-ui-fg-subtle">
            Purchase orders are created in Tryton (procurement company). For multi-line quotes use
            RFQs → award; for reorder-driven draft POs use Low stock &amp; reorder.
          </Text>
        </div>

        {error ? (
          <Notice tone="error" onDismiss={() => setError("")}>
            {error}
          </Notice>
        ) : null}
        {notice ? (
          <Notice tone="success" onDismiss={() => setNotice("")}>
            {notice}
          </Notice>
        ) : null}

        {/* Filters */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 10,
            alignItems: "center",
            padding: "12px 24px",
          }}
        >
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
            {(
              [
                ["all", "All"],
                ["open", "Open"],
                ["awaiting_grn", "Awaiting GRN"],
                ["received", "Received"],
                ["bill_due", "Bill due"],
              ] as Array<[string, string]>
            ).map(([value, label]) => (
              <Button
                key={value}
                size="small"
                variant={statusFilter === value ? "primary" : "secondary"}
                onClick={() => setStatusFilter(value)}
              >
                {label}
              </Button>
            ))}
          </div>
          <Input
            className="w-64"
            value={search}
            onChange={(event) => setSearch(event.target.value)}
            placeholder="Search PO, reference, supplier, SKU"
          />
          <Text size="xsmall" className="text-ui-fg-subtle">
            {filtered.length} of {list.length} purchase orders
          </Text>
        </div>

        {purchases.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading purchase orders...
          </Text>
        ) : purchases.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(purchases.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => purchases.refetch()}>
              Retry
            </Button>
          </div>
        ) : filtered.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              {list.length === 0
                ? "No purchase orders yet. Create the first one above or award an RFQ."
                : "No purchase orders match the filters."}
            </Text>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Purchase</Table.HeaderCell>
                  <Table.HeaderCell>Supplier</Table.HeaderCell>
                  <Table.HeaderCell>Items</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                  <Table.HeaderCell>Status pipeline</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {filtered.map((purchase) => {
                  const firstLine = purchase.lines[0];
                  const draftBill = purchase.invoices.some((invoice) => invoice.state === "draft");
                  const canReceive =
                    purchase.shipmentState !== "received" &&
                    purchase.state !== "cancelled" &&
                    purchase.moves.some((move) => move.state !== "done" && move.state !== "cancelled");
                  const canPay = purchase.invoices.some(
                    (invoice) => invoice.state === "posted" && Number(invoice.amountToPay) > 0,
                  );
                  return (
                    <Table.Row
                      key={purchase.id}
                      style={{
                        cursor: "pointer",
                        background: purchase.id === selectedId ? "#f8fafc" : undefined,
                      }}
                      onClick={() => setSelectedId(purchase.id === selectedId ? null : purchase.id)}
                    >
                      <Table.Cell>
                        <Text weight="plus">{purchase.number ?? `#${purchase.id}`}</Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {purchase.purchaseDate || "-"}
                          {purchase.reference ? ` · ${purchase.reference}` : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>{purchase.partyName || "-"}</Table.Cell>
                      <Table.Cell>
                        <Text size="small">{firstLine?.sku ?? "-"}</Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {purchase.lines.length > 1
                            ? `${firstLine ? `${firstLine.quantity} ${firstLine.unit} @ ${firstLine.unitPrice} +${purchase.lines.length - 1} more` : ""}`
                            : firstLine
                              ? `${firstLine.quantity} ${firstLine.unit} @ ${firstLine.unitPrice}`
                              : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{money(purchase.totalAmount)}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <div style={{ display: "flex", flexWrap: "wrap", gap: 4 }}>
                          <StatusPill status={purchase.state} />
                          <StatusBadge color={purchase.shipmentState === "received" ? "green" : "orange"}>
                            receipt: {purchase.shipmentState}
                          </StatusBadge>
                          <StatusBadge color={purchase.invoiceState === "paid" ? "green" : purchase.invoiceState === "none" ? "grey" : "blue"}>
                            bill: {purchase.invoiceState}
                          </StatusBadge>
                        </div>
                      </Table.Cell>
                      <Table.Cell>
                        <div
                          style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}
                          onClick={(event) => event.stopPropagation()}
                        >
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={!canReceive || !canPostReceiptPerm || actionBusy}
                            onClick={() => setActionTarget({ purchase, action: "receive" })}
                          >
                            Receive all
                          </Button>
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={!draftBill || !canPostBillPay || actionBusy}
                            onClick={() => setActionTarget({ purchase, action: "bill" })}
                          >
                            Post bill
                          </Button>
                          <Button
                            size="small"
                            variant="secondary"
                            disabled={!canPay || !canPostBillPay || actionBusy}
                            onClick={() => setActionTarget({ purchase, action: "pay" })}
                          >
                            Pay bill
                          </Button>
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table>
          </div>
        )}

        {/* PO detail */}
        {selectedId !== null ? (
          <div style={{ borderTop: "1px solid #e5e7eb" }}>
            {detail.isPending ? (
              <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
                Loading purchase order...
              </Text>
            ) : detail.isError ? (
              <Notice tone="error">{(detail.error as Error).message}</Notice>
            ) : selected ? (
              <>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 8,
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "14px 24px 4px",
                  }}
                >
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <Text size="large" weight="plus">
                      PO {selected.number ?? `#${selected.id}`}
                    </Text>
                    <StatusPill status={selected.state} />
                    <StatusBadge color="grey">{selected.partyName || "-"}</StatusBadge>
                    {selected.reference ? <StatusBadge color="grey">{selected.reference}</StatusBadge> : null}
                  </div>
                  <div style={{ display: "flex", gap: 10, alignItems: "center" }}>
                    <Link to="/goods-receipts" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                      Partial GRN &amp; 3-way match
                    </Link>
                    <Button size="small" variant="transparent" onClick={() => setSelectedId(null)}>
                      Close detail
                    </Button>
                  </div>
                </div>
                <DetailGrid>
                  <DetailItem label="Order state">
                    <StatusPill status={selected.state} />
                  </DetailItem>
                  <DetailItem label="Receipt state">
                    <StatusPill status={selected.shipmentState} />
                  </DetailItem>
                  <DetailItem label="Bill state">
                    <StatusPill status={selected.invoiceState} />
                  </DetailItem>
                  <DetailItem label="Purchase date">{selected.purchaseDate || "-"}</DetailItem>
                  <DetailItem label="Total">{money(selected.totalAmount)}</DetailItem>
                  <DetailItem label="Tryton reference">
                    {selected.reference ?? selected.number ?? `#${selected.id}`}
                  </DetailItem>
                </DetailGrid>

                <div style={{ padding: "4px 24px 8px" }}>
                  <Text size="small" weight="plus" className="mb-2">
                    Lines
                  </Text>
                </div>
                <div className="overflow-x-auto">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>SKU / product</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Quantity</Table.HeaderCell>
                        <Table.HeaderCell>Unit</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Unit price</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {selected.lines.map((line) => (
                        <Table.Row key={line.id}>
                          <Table.Cell>
                            <Text weight="plus">
                              <code>{line.sku}</code>
                            </Text>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {line.productName}
                            </Text>
                          </Table.Cell>
                          <Table.Cell className="text-right">{line.quantity}</Table.Cell>
                          <Table.Cell>{line.unit}</Table.Cell>
                          <Table.Cell className="text-right">{money(line.unitPrice)}</Table.Cell>
                          <Table.Cell className="text-right">{money(line.amount)}</Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>

                <div style={{ padding: "14px 24px 10px" }}>
                  <Text size="small" weight="plus">
                    GRN timeline ({grns.length})
                  </Text>
                </div>
                {grns.length === 0 ? (
                  <div style={{ padding: "0 24px 8px" }}>
                    <Text size="small" className="text-ui-fg-subtle">
                      No goods receipts recorded yet. Use Receive all for a full receipt, or Goods
                      receipts for partial receipts with QC accept/reject.
                    </Text>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>GRN</Table.HeaderCell>
                          <Table.HeaderCell>Date</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Received / accepted / rejected</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Accepted value</Table.HeaderCell>
                          <Table.HeaderCell>Lines</Table.HeaderCell>
                          <Table.HeaderCell>Moves</Table.HeaderCell>
                          <Table.HeaderCell>By</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {grns.map((grn) => (
                          <Table.Row key={grn.id}>
                            <Table.Cell>
                              <Text weight="plus">{grn.number}</Text>
                            </Table.Cell>
                            <Table.Cell>{grn.date}</Table.Cell>
                            <Table.Cell className="text-right">
                              {qty(grn.totals.receivedQty)} / {qty(grn.totals.acceptedQty)} /{" "}
                              {qty(grn.totals.rejectedQty)}
                            </Table.Cell>
                            <Table.Cell className="text-right">{inr(grn.totals.acceptedValueMinor)}</Table.Cell>
                            <Table.Cell>
                              {grn.lines
                                .map(
                                  (line) =>
                                    `${line.sku}: ${qty(line.receivedQty)} rec, ${qty(line.acceptedQty)} acc, ${qty(line.rejectedQty)} rej${line.rejectionReason ? ` (${line.rejectionReason})` : ""}`,
                                )
                                .join(" · ")}
                            </Table.Cell>
                            <Table.Cell>{grn.trytonMoveIds.length ? grn.trytonMoveIds.join(", ") : "-"}</Table.Cell>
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

                <div style={{ padding: "14px 24px 6px" }}>
                  <Text size="small" weight="plus">
                    Invoices ({selected.invoices.length})
                  </Text>
                </div>
                {selected.invoices.length === 0 ? (
                  <div style={{ padding: "0 24px 8px" }}>
                    <Text size="small" className="text-ui-fg-subtle">
                      No supplier bill generated yet.
                    </Text>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell>Invoice</Table.HeaderCell>
                          <Table.HeaderCell>State</Table.HeaderCell>
                          <Table.HeaderCell>Invoice date</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Amount to pay</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {selected.invoices.map((invoice) => (
                          <Table.Row key={invoice.id}>
                            <Table.Cell>
                              <Text weight="plus">{invoice.number ?? `#${invoice.id}`}</Text>
                            </Table.Cell>
                            <Table.Cell>
                              <StatusPill status={invoice.state} />
                            </Table.Cell>
                            <Table.Cell>{invoice.invoiceDate || "-"}</Table.Cell>
                            <Table.Cell className="text-right">{money(invoice.totalAmount)}</Table.Cell>
                            <Table.Cell className="text-right">{money(invoice.amountToPay)}</Table.Cell>
                          </Table.Row>
                        ))}
                      </Table.Body>
                    </Table>
                  </div>
                )}

                <div style={{ padding: "14px 24px 6px" }}>
                  <Text size="small" weight="plus">
                    Tryton stock moves ({selected.moves.length})
                  </Text>
                </div>
                <div style={{ padding: "0 24px 18px" }}>
                  <Text size="small" className="text-ui-fg-subtle">
                    {selected.moves.length
                      ? selected.moves
                          .map((move) => `#${move.id} ${move.state} (${move.quantity})`)
                          .join(" · ")
                      : "No stock moves on this purchase order."}
                  </Text>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </Container>

      <ConfirmModal
        open={actionTarget !== null}
        title={
          actionTarget?.action === "receive"
            ? `Receive all goods for PO ${actionTarget.purchase.number ?? `#${actionTarget.purchase.id}`}?`
            : actionTarget?.action === "bill"
              ? `Post vendor bill for PO ${actionTarget.purchase.number ?? `#${actionTarget.purchase.id}`}?`
              : `Pay vendor bill for PO ${actionTarget?.purchase.number ?? `#${actionTarget?.purchase.id}`}?`
        }
        confirmLabel={
          actionTarget?.action === "receive"
            ? "Receive goods"
            : actionTarget?.action === "bill"
              ? "Post bill"
              : "Post payment"
        }
        busy={actionBusy}
        onCancel={() => setActionTarget(null)}
        onConfirm={() => void runAction()}
      >
        {actionTarget?.action === "receive" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              Posts the remaining Tryton stock moves for{" "}
              <strong>
                {actionTarget.purchase.lines
                  .map((line) => `${line.quantity} ${line.unit} ${line.sku}`)
                  .join(", ")}
              </strong>{" "}
              into stock (Input Zone). GL impact: inventory value Dr / stock input Cr per Tryton
              continental accounting.
            </div>
            <div>
              Pending moves:{" "}
              {actionTarget.purchase.moves
                .filter((move) => move.state !== "done" && move.state !== "cancelled")
                .map((move) => `#${move.id} ${move.state} (${move.quantity})`)
                .join(", ") || "none"}
              . Shipment state becomes received.
            </div>
            <div>
              For partial receipts, QC rejections or over-receipt tolerance, use the Goods receipts
              screen instead.
            </div>
          </div>
        ) : actionTarget?.action === "bill" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              Posts the draft supplier bill for PO {actionTarget.purchase.number ?? `#${actionTarget.purchase.id}`}:
            </div>
            <ul style={{ paddingLeft: 18, listStyle: "disc" }}>
              {actionTarget.purchase.invoices
                .filter((invoice) => invoice.state === "draft")
                .map((invoice) => (
                  <li key={invoice.id}>
                    {invoice.number ?? `#${invoice.id}`} — total {money(invoice.totalAmount)}, to pay{" "}
                    {money(invoice.amountToPay)}
                  </li>
                ))}
            </ul>
            <div>
              GL impact: expense/purchase Dr + input GST Dr / supplier payable Cr. The 3-way match
              (PO ↔ GRN accepted ↔ bill) is enforced: missing GRN or quantity/price mismatches block
              posting. Use Goods receipts for tolerance and price override review.
            </div>
          </div>
        ) : actionTarget ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              Posts full payment for the outstanding balance on PO{" "}
              {actionTarget.purchase.number ?? `#${actionTarget.purchase.id}`}:
            </div>
            <ul style={{ paddingLeft: 18, listStyle: "disc" }}>
              {actionTarget.purchase.invoices
                .filter((invoice) => invoice.state === "posted" && Number(invoice.amountToPay) > 0)
                .map((invoice) => (
                  <li key={invoice.id}>
                    {invoice.number ?? `#${invoice.id}`} — outstanding {money(invoice.amountToPay)}
                  </li>
                ))}
            </ul>
            <div>
              GL impact: Dr supplier control 2000 / Cr bank account 1320, linked to the invoice and
              reconciled when the balance reaches zero (invoice → paid).
            </div>
            <div>
              For partial payments, payment scheduling or advances, use the Vendor payments screen.
            </div>
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
