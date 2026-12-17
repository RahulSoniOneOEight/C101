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
import { erpFetch, todayIso } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";

type TransferStatus = "pending" | "in_transit" | "received" | "cancelled";

type Transfer = {
  id: string;
  seq: number;
  reference: string;
  sku: string;
  quantity: number;
  fromLocationId: number;
  fromLocationName: string;
  toLocationId: number;
  toLocationName: string;
  transitLocationId: number | null;
  status: TransferStatus;
  notes: string | null;
  trytonOutMoveId: number | null;
  trytonInMoveId: number | null;
  error: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
};

type TransferList = { items: Transfer[]; count: number };

type StockLocation = {
  id: number;
  name: string;
  on_hand: number;
  reserved: number;
  draft: number;
  atp: number;
};

type BarcodeLookup = {
  found: boolean;
  kind: string;
  sku?: string;
  quantity?: number;
  on_hand?: number;
  locations?: StockLocation[];
};

type TransferActionResponse = {
  transfer: Transfer;
  move?: {
    moveId: number;
    state: string;
    quantity: number;
    sku: string;
    fromLocationId: number;
    toLocationId: number;
    reference: string;
  };
};

export const config: RouteConfig = {
  label: "Stock transfers",
  icon: ArchiveBox,
  rank: 12,
  nested: "/inventory",
};

const DEFAULT_LOCATIONS: Array<{ id: number; name: string }> = [
  { id: 1, name: "Input Zone" },
  { id: 3, name: "Storage Zone" },
];

export default function InventoryTransfersPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canWrite = can("inventory-adjustment.submit");
  const writeDenied = cannot("inventory-adjustment.submit");
  const [statusFilter, setStatusFilter] = useState<string>("all");
  const [skuFilter, setSkuFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Create form
  const [sku, setSku] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [fromLocationId, setFromLocationId] = useState("1");
  const [toLocationId, setToLocationId] = useState("3");
  const [notes, setNotes] = useState("");
  const [stockLocations, setStockLocations] = useState<StockLocation[]>([]);
  const [stockLoading, setStockLoading] = useState(false);
  const [stockError, setStockError] = useState("");
  const [formBusy, setFormBusy] = useState(false);
  const [formMessage, setFormMessage] = useState<{ tone: "error" | "success" | "info"; text: string } | null>(
    null,
  );

  // Row action state
  const [actionError, setActionError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [pendingAction, setPendingAction] = useState<{ transfer: Transfer; action: "dispatch" | "receive" | "cancel" } | null>(
    null,
  );
  const [actionBusy, setActionBusy] = useState(false);

  const list = useQuery({
    queryKey: ["buildkart", "transfers", statusFilter, skuFilter],
    queryFn: () => {
      const query = new URLSearchParams();
      if (statusFilter !== "all") query.set("status", statusFilter);
      if (skuFilter.trim()) query.set("sku", skuFilter.trim());
      query.set("limit", "200");
      return erpFetch<TransferList>(`/admin/buildkart/inventory/transfers?${query}`);
    },
    refetchInterval: 30_000,
  });

  const transfers = useMemo(() => list.data?.items ?? [], [list.data]);
  const counts = useMemo(() => {
    const result: Record<string, number> = { all: 0, pending: 0, in_transit: 0, received: 0, cancelled: 0 };
    for (const transfer of transfers) {
      if (statusFilter === "all") result.all += 1;
      result[transfer.status] = (result[transfer.status] ?? 0) + 1;
    }
    return result;
  }, [transfers, statusFilter]);

  const selected = useMemo(
    () => transfers.find((transfer) => transfer.id === selectedId) ?? null,
    [transfers, selectedId],
  );

  const knownLocations = useMemo(() => {
    const map = new Map<number, string>();
    for (const location of DEFAULT_LOCATIONS) map.set(location.id, location.name);
    for (const location of stockLocations) map.set(location.id, location.name);
    for (const transfer of transfers) {
      map.set(transfer.fromLocationId, transfer.fromLocationName);
      map.set(transfer.toLocationId, transfer.toLocationName);
    }
    return [...map.entries()].map(([id, name]) => ({ id, name })).sort((a, b) => a.id - b.id);
  }, [stockLocations, transfers]);

  const checkStock = async () => {
    setStockError("");
    setFormMessage(null);
    if (!sku.trim()) {
      setStockError("Enter a SKU first.");
      return;
    }
    setStockLoading(true);
    try {
      const result = await erpFetch<BarcodeLookup>("/admin/buildkart/inventory/barcode/lookup", {
        method: "POST",
        body: JSON.stringify({ barcode: sku.trim() }),
      });
      if (result.kind !== "sku") {
        setStockLocations([]);
        setStockError("That barcode resolved to a batch; enter a SKU to check per-location stock.");
        return;
      }
      setStockLocations(result.locations ?? []);
    } catch (error) {
      setStockLocations([]);
      setStockError((error as Error).message);
    } finally {
      setStockLoading(false);
    }
  };

  const createTransfer = async () => {
    setFormMessage(null);
    const qtyNumber = Number(quantity);
    if (!sku.trim()) {
      setFormMessage({ tone: "error", text: "SKU is required." });
      return;
    }
    if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) {
      setFormMessage({ tone: "error", text: "Quantity must be a positive number." });
      return;
    }
    const fromId = Number(fromLocationId);
    const toId = Number(toLocationId);
    if (!Number.isInteger(fromId) || !Number.isInteger(toId) || fromId <= 0 || toId <= 0) {
      setFormMessage({ tone: "error", text: "From and to location must be numeric location ids." });
      return;
    }
    setFormBusy(true);
    try {
      const created = await erpFetch<{ transfer: Transfer }>("/admin/buildkart/inventory/transfers", {
        method: "POST",
        body: JSON.stringify({
          sku: sku.trim(),
          quantity: qtyNumber,
          from_location_id: fromId,
          to_location_id: toId,
          notes: notes.trim() || undefined,
        }),
      });
      setFormMessage({
        tone: "success",
        text: `Transfer ${created.transfer.reference} created (pending): ${qty(created.transfer.quantity)} × ${created.transfer.sku} from ${created.transfer.fromLocationName} to ${created.transfer.toLocationName}.`,
      });
      setSelectedId(created.transfer.id);
      setNotes("");
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "transfers"] });
    } catch (error) {
      setFormMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setFormBusy(false);
    }
  };

  const runAction = async () => {
    if (!pendingAction) return;
    const { transfer, action } = pendingAction;
    setActionBusy(true);
    setActionError("");
    setActionMessage("");
    try {
      const response = await erpFetch<TransferActionResponse>(
        `/admin/buildkart/inventory/transfers/${transfer.id}/${action}`,
        { method: "POST", body: JSON.stringify({}) },
      );
      if (action === "dispatch" && response.move) {
        setActionMessage(
          `Dispatched ${transfer.reference}: Tryton move ${response.move.moveId} moved ${qty(response.move.quantity)} × ${transfer.sku} to ${transfer.transitLocationId ?? "Transit Zone"} (state ${response.move.state}). Now in transit.`,
        );
      } else if (action === "receive" && response.move) {
        setActionMessage(
          `Received ${transfer.reference}: Tryton move ${response.move.moveId} moved ${qty(response.move.quantity)} × ${transfer.sku} into ${transfer.toLocationName}. Transfer complete.`,
        );
      } else {
        setActionMessage(`${transfer.reference} cancelled.`);
      }
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "transfers"] });
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setActionBusy(false);
      setPendingAction(null);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Stock transfers</Heading>
              <StatusBadge color="blue">In-transit tracked</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Move stock between storage locations through the Transit Zone: create a pending transfer,
              dispatch it (stock moves into transit), then receive it at the destination.
            </Text>
          </div>
          <Button
            size="small"
            variant="secondary"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "transfers"] })}
          >
            Refresh
          </Button>
        </div>

        <StatRow>
          <StatCard label="Pending dispatch" value={counts.pending ?? 0} tone="warning" />
          <StatCard label="In transit" value={counts.in_transit ?? 0} />
          <StatCard label="Received" value={counts.received ?? 0} tone="success" />
          <StatCard label="Cancelled" value={counts.cancelled ?? 0} />
        </StatRow>
        <PermissionNotice show={writeDenied} permissions={["inventory-adjustment.submit"]} />

        {/* Create form */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          <Text size="small" weight="plus">
            New transfer
          </Text>
          {formMessage ? (
            <Notice tone={formMessage.tone} onDismiss={() => setFormMessage(null)}>
              {formMessage.text}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="SKU" width={220}>
              <Input value={sku} onChange={(event) => setSku(event.target.value)} placeholder="EPCOS-2-5-MFD" />
            </FieldBlock>
            <Button size="small" variant="secondary" onClick={checkStock} disabled={stockLoading}>
              {stockLoading ? "Checking..." : "Check stock by location"}
            </Button>
            <FieldBlock label="Quantity" width={110}>
              <Input value={quantity} onChange={(event) => setQuantity(event.target.value)} placeholder="1" />
            </FieldBlock>
            <FieldBlock label="From location" width={170}>
              <Input
                value={fromLocationId}
                onChange={(event) => setFromLocationId(event.target.value)}
                placeholder="1"
              />
            </FieldBlock>
            <FieldBlock label="To location" width={170}>
              <Input value={toLocationId} onChange={(event) => setToLocationId(event.target.value)} placeholder="3" />
            </FieldBlock>
            <FieldBlock label="Notes (optional)" width={260}>
              <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="e.g. Replenishment" />
            </FieldBlock>
            <Button size="small" variant="primary" onClick={createTransfer} disabled={formBusy || !canWrite}>
              {formBusy ? "Creating..." : "Create transfer"}
            </Button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center" }}>
            <Text size="xsmall" className="text-ui-fg-subtle">
              Locations:
            </Text>
            {knownLocations.map((location) => (
              <StatusBadge key={location.id} color="grey">
                {location.id} · {location.name}
              </StatusBadge>
            ))}
          </div>
          {stockError ? <Notice tone="error">{stockError}</Notice> : null}
          {stockLocations.length > 0 ? (
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Location</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">On hand</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Reserved</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Draft</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">ATP</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {stockLocations.map((location) => (
                    <Table.Row key={location.id}>
                      <Table.Cell>
                        <Text weight="plus">
                          {location.id} · {location.name}
                        </Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">{qty(location.on_hand)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(location.reserved)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(location.draft)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(location.atp)}</Table.Cell>
                      <Table.Cell>
                        <div style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}>
                          <Button
                            size="small"
                            variant="secondary"
                            onClick={() => setFromLocationId(String(location.id))}
                          >
                            Use as from
                          </Button>
                          <Button
                            size="small"
                            variant="secondary"
                            onClick={() => setToLocationId(String(location.id))}
                          >
                            Use as to
                          </Button>
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          ) : null}
        </div>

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
                ["pending", "Pending"],
                ["in_transit", "In transit"],
                ["received", "Received"],
                ["cancelled", "Cancelled"],
              ] as Array<[string, string]>
            ).map(([value, label]) => (
              <Button
                key={value}
                size="small"
                variant={statusFilter === value ? "primary" : "secondary"}
                onClick={() => setStatusFilter(value)}
              >
                {label}
                {statusFilter === "all" && value !== "all" && counts[value] ? ` (${counts[value]})` : ""}
              </Button>
            ))}
          </div>
          <Input
            className="w-48"
            value={skuFilter}
            onChange={(event) => setSkuFilter(event.target.value)}
            placeholder="Filter by SKU"
          />
        </div>

        {actionMessage ? (
          <Notice tone="success" onDismiss={() => setActionMessage("")}>
            {actionMessage}
          </Notice>
        ) : null}
        {actionError ? (
          <Notice tone="error" onDismiss={() => setActionError("")}>
            {actionError}
          </Notice>
        ) : null}

        {list.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading transfers...
          </Text>
        ) : list.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(list.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => list.refetch()}>
              Retry
            </Button>
          </div>
        ) : transfers.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No stock transfers match the filters. Create one above to move stock between locations.
            </Text>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Reference</Table.HeaderCell>
                  <Table.HeaderCell>SKU</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Qty</Table.HeaderCell>
                  <Table.HeaderCell>Route</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Tryton moves</Table.HeaderCell>
                  <Table.HeaderCell>Created</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {transfers.map((transfer) => (
                  <Table.Row
                    key={transfer.id}
                    style={{
                      cursor: "pointer",
                      background: transfer.id === selectedId ? "#f8fafc" : undefined,
                    }}
                    onClick={() => setSelectedId(transfer.id === selectedId ? null : transfer.id)}
                  >
                    <Table.Cell>
                      <Text weight="plus">{transfer.reference}</Text>
                      {transfer.notes ? (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {transfer.notes}
                        </Text>
                      ) : null}
                    </Table.Cell>
                    <Table.Cell>
                      <code>{transfer.sku}</code>
                    </Table.Cell>
                    <Table.Cell className="text-right">{qty(transfer.quantity)}</Table.Cell>
                    <Table.Cell>
                      {transfer.fromLocationName} → {transfer.toLocationName}
                      {transfer.status === "in_transit" ? (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          currently in Transit Zone
                        </Text>
                      ) : null}
                    </Table.Cell>
                    <Table.Cell>
                      <StatusPill status={transfer.status} />
                    </Table.Cell>
                    <Table.Cell>
                      {transfer.trytonOutMoveId ? `out #${transfer.trytonOutMoveId}` : "-"}
                      {transfer.trytonInMoveId ? ` · in #${transfer.trytonInMoveId}` : ""}
                    </Table.Cell>
                    <Table.Cell>{formatDateTime(transfer.createdAt)}</Table.Cell>
                    <Table.Cell>
                      <div
                        style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}
                        onClick={(event) => event.stopPropagation()}
                      >
                        {transfer.status === "pending" ? (
                          <>
                            <Button
                              size="small"
                              variant="primary"
                              disabled={actionBusy || !canWrite}
                              onClick={() => setPendingAction({ transfer, action: "dispatch" })}
                            >
                              Dispatch
                            </Button>
                            <Button
                              size="small"
                              variant="secondary"
                              disabled={actionBusy || !canWrite}
                              onClick={() => setPendingAction({ transfer, action: "cancel" })}
                            >
                              Cancel
                            </Button>
                          </>
                        ) : null}
                        {transfer.status === "in_transit" ? (
                          <Button
                            size="small"
                            variant="primary"
                            disabled={actionBusy || !canWrite}
                            onClick={() => setPendingAction({ transfer, action: "receive" })}
                          >
                            Receive
                          </Button>
                        ) : null}
                      </div>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}

        {selected ? (
          <div style={{ borderTop: "1px solid #e5e7eb" }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                alignItems: "center",
                padding: "12px 24px 4px",
              }}
            >
              <Text size="large" weight="plus">
                {selected.reference}
              </Text>
              <StatusPill status={selected.status} />
              <Button size="small" variant="transparent" onClick={() => setSelectedId(null)}>
                Close detail
              </Button>
            </div>
            {selected.error ? <Notice tone="error">Last error: {selected.error}</Notice> : null}
            <DetailGrid>
              <DetailItem label="SKU / quantity">
                <code>{selected.sku}</code> · {qty(selected.quantity)}
              </DetailItem>
              <DetailItem label="From">
                {selected.fromLocationId} · {selected.fromLocationName}
              </DetailItem>
              <DetailItem label="To">
                {selected.toLocationId} · {selected.toLocationName}
              </DetailItem>
              <DetailItem label="Transit location">
                {selected.transitLocationId ?? "-"}
              </DetailItem>
              <DetailItem label="Out move (Tryton)">{selected.trytonOutMoveId ?? "-"}</DetailItem>
              <DetailItem label="In move (Tryton)">{selected.trytonInMoveId ?? "-"}</DetailItem>
              <DetailItem label="Created by">{selected.createdBy ?? "-"}</DetailItem>
              <DetailItem label="Created at">{formatDateTime(selected.createdAt)}</DetailItem>
              <DetailItem label="Dispatched at">{formatDateTime(selected.dispatchedAt)}</DetailItem>
              <DetailItem label="Received at">{formatDateTime(selected.receivedAt)}</DetailItem>
              <DetailItem label="Notes">{selected.notes ?? "-"}</DetailItem>
            </DetailGrid>
          </div>
        ) : null}
      </Container>

      <ConfirmModal
        open={pendingAction !== null}
        title={
          pendingAction?.action === "dispatch"
            ? `Dispatch ${pendingAction.transfer.reference}?`
            : pendingAction?.action === "receive"
              ? `Receive ${pendingAction.transfer.reference}?`
              : `Cancel ${pendingAction?.transfer.reference ?? "transfer"}?`
        }
        confirmLabel={
          pendingAction?.action === "dispatch"
            ? "Dispatch to transit"
            : pendingAction?.action === "receive"
              ? "Receive into destination"
              : "Cancel transfer"
        }
        danger={pendingAction?.action === "cancel"}
        busy={actionBusy}
        onCancel={() => setPendingAction(null)}
        onConfirm={() => void runAction()}
      >
        {pendingAction?.action === "dispatch" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              A posted Tryton stock move will take{" "}
              <strong>
                {qty(pendingAction.transfer.quantity)} × {pendingAction.transfer.sku}
              </strong>{" "}
              (dated {todayIso()}) out of <strong>{pendingAction.transfer.fromLocationName}</strong> and
              place it in the Transit Zone.
            </div>
            <div>
              Stock becomes unavailable at the source immediately and stays in transit until received
              at {pendingAction.transfer.toLocationName}.
            </div>
          </div>
        ) : pendingAction?.action === "receive" ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              A posted Tryton stock move will move{" "}
              <strong>
                {qty(pendingAction.transfer.quantity)} × {pendingAction.transfer.sku}
              </strong>{" "}
              from the Transit Zone into <strong>{pendingAction.transfer.toLocationName}</strong>.
            </div>
            <div>The transfer is marked received and cannot be reversed from this screen.</div>
          </div>
        ) : pendingAction ? (
          <div>
            Cancel <strong>{pendingAction.transfer.reference}</strong>? Only pending transfers can be
            cancelled; no stock has moved yet.
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
