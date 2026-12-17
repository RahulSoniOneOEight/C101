import { ChartBar } from "@medusajs/icons";
import {
  Button,
  Checkbox,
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

type LowStockRow = {
  sku: string;
  productName: string | null;
  onHandQty: number;
  inTransitQty: number;
  onOrderQty: number;
  projectedQty: number;
  reorderPoint: number;
  reorderQty: number;
  shortfallQty: number;
  suggestedOrderQty: number;
  preferredSupplierCode: string | null;
  leadTimeDays: number | null;
  severity: "out" | "critical" | "low";
  lastPurchaseUnitPrice: string | null;
  lastPurchaseUnitPriceMinor: number | null;
};

type DraftPoSuggestion = {
  supplierCode: string | null;
  skuCount: number;
  lines: Array<{
    sku: string;
    quantity: number;
    estimatedUnitPrice: string | null;
    estimatedUnitPriceMinor: number | null;
    estimatedValueMinor: number | null;
  }>;
  estimatedTotalMinor: number;
};

type LowStockReport = {
  asOf: string;
  policiesCount: number;
  lowStockCount: number;
  rows: LowStockRow[];
  draftPoSuggestions: DraftPoSuggestion[];
  totals: {
    onHandQty: number;
    inTransitQty: number;
    onOrderQty: number;
    suggestedOrderQty: number;
    estimatedValueMinor: number;
  };
};

type ReorderLevel = {
  sku: string;
  reorderPoint: number;
  reorderQty: number;
  supplierCode: string | null;
  leadTimeDays: number | null;
  active: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
};

type DraftPoResponse = {
  orders?: Array<{
    id: number;
    number: string | null;
    reference: string | null;
    state: string;
    totalAmount: number;
  }>;
  suggestions?: DraftPoSuggestion[];
  dry_run?: boolean;
};

export const config: RouteConfig = {
  label: "Low stock & reorder",
  icon: ChartBar,
  rank: 13,
  nested: "/inventory",
};

export default function LowStockPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canWrite = can("inventory-adjustment.submit");
  const writeDenied = cannot("inventory-adjustment.submit");
  const [asOf, setAsOf] = useState(todayIso());
  const [activeOnly, setActiveOnly] = useState(true);

  // Reorder form
  const [levelSku, setLevelSku] = useState("");
  const [levelPoint, setLevelPoint] = useState("");
  const [levelQty, setLevelQty] = useState("");
  const [levelSupplier, setLevelSupplier] = useState("");
  const [levelLead, setLevelLead] = useState("");
  const [levelActive, setLevelActive] = useState(true);
  const [levelBusy, setLevelBusy] = useState(false);
  const [levelMessage, setLevelMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );

  // Draft PO state
  const [draftPreview, setDraftPreview] = useState<DraftPoSuggestion[] | null>(null);
  const [draftBusy, setDraftBusy] = useState(false);
  const [draftError, setDraftError] = useState("");
  const [draftOrders, setDraftOrders] = useState<NonNullable<DraftPoResponse["orders"]>>([]);
  const [confirmDraft, setConfirmDraft] = useState(false);

  const report = useQuery({
    queryKey: ["buildkart", "low-stock", asOf],
    queryFn: () =>
      erpFetch<{ report: LowStockReport }>(
        `/admin/buildkart/inventory/low-stock?as_of=${encodeURIComponent(asOf)}`,
      ),
    refetchInterval: 60_000,
  });

  const levels = useQuery({
    queryKey: ["buildkart", "reorder-levels", activeOnly],
    queryFn: () =>
      erpFetch<{ items: ReorderLevel[]; count: number }>(
        `/admin/buildkart/inventory/reorder-levels?active_only=${activeOnly ? "true" : "false"}`,
      ),
  });

  const data = report.data?.report ?? null;
  const rows = data?.rows ?? [];
  const suggestions = draftPreview ?? data?.draftPoSuggestions ?? [];

  const draftTotals = useMemo(() => {
    let total = 0;
    let lines = 0;
    for (const suggestion of suggestions) {
      total += suggestion.estimatedTotalMinor;
      lines += suggestion.lines.length;
    }
    return { total, lines, suppliers: suggestions.length };
  }, [suggestions]);

  const editLevel = (level: ReorderLevel) => {
    setLevelSku(level.sku);
    setLevelPoint(String(level.reorderPoint));
    setLevelQty(String(level.reorderQty));
    setLevelSupplier(level.supplierCode ?? "");
    setLevelLead(level.leadTimeDays === null ? "" : String(level.leadTimeDays));
    setLevelActive(level.active);
    setLevelMessage(null);
  };

  const saveLevel = async () => {
    setLevelMessage(null);
    if (!levelSku.trim()) {
      setLevelMessage({ tone: "error", text: "SKU is required." });
      return;
    }
    const point = Number(levelPoint);
    const orderQty = Number(levelQty);
    if (!Number.isFinite(point) || point < 0 || !Number.isFinite(orderQty) || orderQty <= 0) {
      setLevelMessage({
        tone: "error",
        text: "Reorder point must be >= 0 and reorder quantity must be positive.",
      });
      return;
    }
    if (levelLead.trim() && (!Number.isInteger(Number(levelLead)) || Number(levelLead) < 0)) {
      setLevelMessage({ tone: "error", text: "Lead time days must be a non-negative integer." });
      return;
    }
    setLevelBusy(true);
    try {
      const body: Record<string, unknown> = {
        reorder_point: point,
        reorder_qty: orderQty,
        active: levelActive,
      };
      if (levelSupplier.trim()) body.supplier_code = levelSupplier.trim();
      if (levelLead.trim()) body.lead_time_days = Number(levelLead);
      const saved = await erpFetch<{ level: ReorderLevel }>(
        `/admin/buildkart/inventory/reorder-levels/${encodeURIComponent(levelSku.trim())}`,
        { method: "PUT", body: JSON.stringify(body) },
      );
      setLevelMessage({
        tone: "success",
        text: `Saved reorder level for ${saved.level.sku}: point ${qty(saved.level.reorderPoint)}, qty ${qty(saved.level.reorderQty)}${saved.level.supplierCode ? `, supplier ${saved.level.supplierCode}` : ""}${saved.level.leadTimeDays !== null ? `, lead ${saved.level.leadTimeDays}d` : ""}.`,
      });
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "reorder-levels"] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "low-stock"] }),
      ]);
    } catch (error) {
      setLevelMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setLevelBusy(false);
    }
  };

  const previewDraft = async () => {
    setDraftError("");
    setDraftOrders([]);
    setDraftBusy(true);
    try {
      const response = await erpFetch<DraftPoResponse>(
        "/admin/buildkart/inventory/low-stock/draft-pos",
        { method: "POST", body: JSON.stringify({ as_of: asOf, dry_run: true }) },
      );
      setDraftPreview(response.suggestions ?? []);
      if (!response.suggestions?.length) {
        setDraftError("No low-stock suggestions match the active reorder policies.");
      }
    } catch (error) {
      setDraftError((error as Error).message);
    } finally {
      setDraftBusy(false);
    }
  };

  const createDraftPos = async () => {
    setDraftError("");
    setDraftBusy(true);
    try {
      const response = await erpFetch<DraftPoResponse>(
        "/admin/buildkart/inventory/low-stock/draft-pos",
        { method: "POST", body: JSON.stringify({ as_of: asOf }) },
      );
      setDraftOrders(response.orders ?? []);
      setDraftPreview(null);
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "low-stock"] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "reorder-levels"] }),
      ]);
    } catch (error) {
      setDraftError((error as Error).message);
    } finally {
      setDraftBusy(false);
      setConfirmDraft(false);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Low stock &amp; reorder levels</Heading>
              {data ? <StatusBadge color="blue">as of {data.asOf}</StatusBadge> : null}
              <StatusBadge color="orange">{data?.lowStockCount ?? 0} low</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Projected stock = on hand + in transit + on order. Active reorder policies below their
              point are suggested as draft purchase orders grouped by preferred supplier.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FieldBlock label="As of">
              <Input className="w-32" value={asOf} onChange={(event) => setAsOf(event.target.value)} />
            </FieldBlock>
            <Button
              size="small"
              variant="secondary"
              onClick={() => {
                queryClient.invalidateQueries({ queryKey: ["buildkart", "low-stock"] });
                queryClient.invalidateQueries({ queryKey: ["buildkart", "reorder-levels"] });
              }}
            >
              Refresh
            </Button>
          </div>
        </div>

        {report.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading low-stock report...
          </Text>
        ) : report.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(report.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => report.refetch()}>
              Retry
            </Button>
          </div>
        ) : data ? (
          <>
            <StatRow>
              <StatCard label="Active policies" value={data.policiesCount} />
              <StatCard label="Low stock SKUs" value={data.lowStockCount} tone="danger" />
              <StatCard label="On hand" value={qty(data.totals.onHandQty)} />
              <StatCard label="In transit" value={qty(data.totals.inTransitQty)} />
              <StatCard label="On order" value={qty(data.totals.onOrderQty)} />
              <StatCard label="Suggested order qty" value={qty(data.totals.suggestedOrderQty)} />
              <StatCard label="Estimated value" value={inr(data.totals.estimatedValueMinor)} />
            </StatRow>
            <PermissionNotice show={writeDenied} permissions={["inventory-adjustment.submit"]} />

            {rows.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No active reorder levels are at or below their reorder point as of {data.asOf}.
                </Text>
                <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                  Add or edit a reorder level below to start monitoring a SKU.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>SKU / product</Table.HeaderCell>
                      <Table.HeaderCell>Severity</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">On hand</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">In transit</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">On order</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Projected</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Reorder point</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Reorder qty</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Shortfall</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Suggest order</Table.HeaderCell>
                      <Table.HeaderCell>Supplier</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Last price</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rows.map((row) => (
                      <Table.Row key={row.sku}>
                        <Table.Cell>
                          <Text weight="plus">
                            <code>{row.sku}</code>
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {row.productName ?? "-"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusPill status={row.severity} />
                        </Table.Cell>
                        <Table.Cell className="text-right">{qty(row.onHandQty)}</Table.Cell>
                        <Table.Cell className="text-right">{qty(row.inTransitQty)}</Table.Cell>
                        <Table.Cell className="text-right">{qty(row.onOrderQty)}</Table.Cell>
                        <Table.Cell className="text-right">{qty(row.projectedQty)}</Table.Cell>
                        <Table.Cell className="text-right">{qty(row.reorderPoint)}</Table.Cell>
                        <Table.Cell className="text-right">{qty(row.reorderQty)}</Table.Cell>
                        <Table.Cell className="text-right">{qty(row.shortfallQty)}</Table.Cell>
                        <Table.Cell className="text-right">
                          <Text weight="plus">{qty(row.suggestedOrderQty)}</Text>
                        </Table.Cell>
                        <Table.Cell>
                          {row.preferredSupplierCode ?? "-"}
                          {row.leadTimeDays !== null ? (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              lead {row.leadTimeDays}d
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell className="text-right">
                          {row.lastPurchaseUnitPriceMinor !== null
                            ? inr(row.lastPurchaseUnitPriceMinor)
                            : "-"}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}

            {/* Draft PO suggestions */}
            <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <Text size="small" weight="plus">
                    Draft purchase order suggestions
                  </Text>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    Grouped by preferred supplier using the latest accepted purchase prices.
                  </Text>
                </div>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <StatusBadge color="grey">
                    {suggestions.length} supplier(s) · {draftTotals.lines} line(s) · {inr(draftTotals.total)}
                  </StatusBadge>
                  <Button size="small" variant="secondary" onClick={previewDraft} disabled={draftBusy || !canWrite}>
                    {draftBusy ? "Working..." : "Preview draft POs"}
                  </Button>
                  <Button
                    size="small"
                    variant="primary"
                    onClick={() => setConfirmDraft(true)}
                    disabled={draftBusy || suggestions.length === 0 || !canWrite}
                  >
                    Create draft POs
                  </Button>
                </div>
              </div>
              {draftError ? (
                <Notice tone="error" onDismiss={() => setDraftError("")}>
                  {draftError}
                </Notice>
              ) : null}
              {draftOrders.length > 0 ? (
                <Notice tone="success" onDismiss={() => setDraftOrders([])}>
                  Created {draftOrders.length} purchase order(s):{" "}
                  {draftOrders
                    .map(
                      (order) =>
                        `#${order.id} ${order.number ?? ""} (${order.reference ?? "no ref"}, ${order.state}, ${inr(order.totalAmount)})`,
                    )
                    .join("; ")}
                </Notice>
              ) : null}
              {suggestions.length === 0 ? (
                <Text size="small" className="text-ui-fg-subtle">
                  No draft PO suggestions — set preferred suppliers and reorder levels for low-stock SKUs.
                </Text>
              ) : (
                <div className="overflow-x-auto">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>Supplier</Table.HeaderCell>
                        <Table.HeaderCell>SKU</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Quantity</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Est. unit price</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Est. value</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {suggestions.flatMap((suggestion) =>
                        suggestion.lines.map((line, index) => (
                          <Table.Row key={`${suggestion.supplierCode ?? "none"}-${line.sku}`}>
                            <Table.Cell>
                              {index === 0 ? (
                                <>
                                  <Text weight="plus">{suggestion.supplierCode ?? "No supplier"}</Text>
                                  <Text size="xsmall" className="text-ui-fg-subtle">
                                    {suggestion.lines.length} line(s) · {inr(suggestion.estimatedTotalMinor)}
                                  </Text>
                                </>
                              ) : null}
                            </Table.Cell>
                            <Table.Cell>
                              <code>{line.sku}</code>
                            </Table.Cell>
                            <Table.Cell className="text-right">{qty(line.quantity)}</Table.Cell>
                            <Table.Cell className="text-right">
                              {line.estimatedUnitPriceMinor !== null ? inr(line.estimatedUnitPriceMinor) : "-"}
                            </Table.Cell>
                            <Table.Cell className="text-right">
                              {line.estimatedValueMinor !== null ? inr(line.estimatedValueMinor) : "-"}
                            </Table.Cell>
                          </Table.Row>
                        )),
                      )}
                    </Table.Body>
                  </Table>
                </div>
              )}
            </div>
          </>
        ) : null}

        {/* Reorder levels */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
            <Text size="small" weight="plus">
              Reorder levels
            </Text>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
              <Checkbox
                checked={activeOnly}
                onCheckedChange={(checked) => setActiveOnly(checked === true)}
              />
              Active only
            </label>
          </div>
          {levelMessage ? (
            <Notice tone={levelMessage.tone} onDismiss={() => setLevelMessage(null)}>
              {levelMessage.text}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="SKU" width={210}>
              <Input value={levelSku} onChange={(event) => setLevelSku(event.target.value)} placeholder="EPCOS-2-5-MFD" />
            </FieldBlock>
            <FieldBlock label="Reorder point" width={120}>
              <Input value={levelPoint} onChange={(event) => setLevelPoint(event.target.value)} placeholder="30" />
            </FieldBlock>
            <FieldBlock label="Reorder qty" width={110}>
              <Input value={levelQty} onChange={(event) => setLevelQty(event.target.value)} placeholder="10" />
            </FieldBlock>
            <FieldBlock label="Preferred supplier" width={150}>
              <Input value={levelSupplier} onChange={(event) => setLevelSupplier(event.target.value)} placeholder="SUP-001" />
            </FieldBlock>
            <FieldBlock label="Lead time (days)" width={120}>
              <Input value={levelLead} onChange={(event) => setLevelLead(event.target.value)} placeholder="3" />
            </FieldBlock>
            <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, paddingBottom: 8 }}>
              <Checkbox checked={levelActive} onCheckedChange={(checked) => setLevelActive(checked === true)} />
              Active
            </label>
            <Button size="small" variant="primary" onClick={saveLevel} disabled={levelBusy || !canWrite}>
              {levelBusy ? "Saving..." : "Save level"}
            </Button>
          </div>

          {levels.isPending ? (
            <Text size="small" className="text-ui-fg-subtle">
              Loading reorder levels...
            </Text>
          ) : levels.isError ? (
            <Text size="small" className="text-ui-fg-error">
              {(levels.error as Error).message}
            </Text>
          ) : (levels.data?.items ?? []).length === 0 ? (
            <Text size="small" className="text-ui-fg-subtle">
              No reorder levels yet. Add one above (SKU, reorder point, reorder quantity, supplier).
            </Text>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>SKU</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Reorder point</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Reorder qty</Table.HeaderCell>
                    <Table.HeaderCell>Supplier</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Lead days</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                    <Table.HeaderCell>Updated</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {(levels.data?.items ?? []).map((level) => (
                    <Table.Row key={level.sku}>
                      <Table.Cell>
                        <code>{level.sku}</code>
                      </Table.Cell>
                      <Table.Cell className="text-right">{qty(level.reorderPoint)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(level.reorderQty)}</Table.Cell>
                      <Table.Cell>{level.supplierCode ?? "-"}</Table.Cell>
                      <Table.Cell className="text-right">
                        {level.leadTimeDays !== null ? level.leadTimeDays : "-"}
                      </Table.Cell>
                      <Table.Cell>
                        <StatusPill status={level.active ? "active" : "disabled"} />
                      </Table.Cell>
                      <Table.Cell>
                        {formatDateTime(level.updatedAt)}
                        {level.updatedBy ? (
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {level.updatedBy}
                          </Text>
                        ) : null}
                      </Table.Cell>
                      <Table.Cell>
                        <Button size="small" variant="secondary" onClick={() => editLevel(level)}>
                          Edit
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          )}
        </div>
      </Container>

      <ConfirmModal
        open={confirmDraft}
        title="Create draft purchase orders from low-stock suggestions?"
        confirmLabel="Create draft POs"
        busy={draftBusy}
        onCancel={() => setConfirmDraft(false)}
        onConfirm={() => void createDraftPos()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div>
            {suggestions.length} Tryton purchase order(s) will be created in draft/waiting state with{" "}
            {draftTotals.lines} line(s), estimated total <strong>{inr(draftTotals.total)}</strong>:
          </div>
          <ul style={{ paddingLeft: 18, listStyle: "disc" }}>
            {suggestions.map((suggestion, index) => (
              <li key={index}>
                <strong>{suggestion.supplierCode ?? "No supplier"}</strong> — {suggestion.skuCount} line(s),{" "}
                {inr(suggestion.estimatedTotalMinor)} (references REORDER-&lt;SKU&gt;-{asOf})
              </li>
            ))}
          </ul>
          <div>Nothing is received, billed or paid until you process the purchase orders.</div>
        </div>
      </ConfirmModal>
    </SingleColumnPage>
  );
}
