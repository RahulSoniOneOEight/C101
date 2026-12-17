import { CheckCircle } from "@medusajs/icons";
import {
  Button,
  Container,
  Heading,
  Input,
  StatusBadge,
  Table,
  Text,
  Textarea,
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

type CycleLine = {
  sku: string;
  systemQty: number;
  countedQty: number | null;
  unitCostMinor: number;
  countedAt?: string | null;
  countedBy?: string | null;
};

type CountCycle = {
  id: string;
  seq: number;
  number: string;
  name: string;
  locationId: number;
  locationName: string;
  scheduledDate: string | null;
  status: "open" | "closed" | "cancelled";
  lines: CycleLine[];
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  closedAt: string | null;
  closedBy: string | null;
};

type VarianceLine = {
  sku: string;
  systemQty: number;
  countedQty: number | null;
  varianceQty: number | null;
  unitCostMinor: number;
  varianceValueMinor: number | null;
};

type VarianceTotals = {
  lineCount: number;
  countedCount: number;
  uncountedCount: number;
  systemQty: number;
  countedQty: number;
  varianceQty: number;
  increases: number;
  decreases: number;
  varianceValueMinor: number;
  absoluteVarianceValueMinor: number;
};

type VarianceReport = { lines: VarianceLine[]; totals: VarianceTotals };

type CycleListItem = CountCycle & { variance: VarianceTotals };

type CycleDetailResponse = { cycle: CountCycle; variance: VarianceReport };

export const config: RouteConfig = {
  label: "Stock count cycles",
  icon: CheckCircle,
  rank: 14,
  nested: "/inventory",
};

const LOCATIONS: Array<{ id: number; name: string }> = [
  { id: 1, name: "Input Zone" },
  { id: 3, name: "Storage Zone" },
];

function localVariance(lines: CycleLine[], counts: Record<string, string>): VarianceReport {
  const resultLines: VarianceLine[] = lines.map((line) => {
    const raw = counts[line.sku];
    const hasCount = raw !== undefined && raw.trim() !== "";
    const countedQty = hasCount && Number.isFinite(Number(raw)) ? Number(raw) : line.countedQty;
    if (countedQty === null || countedQty === undefined) {
      return {
        sku: line.sku,
        systemQty: line.systemQty,
        countedQty: null,
        varianceQty: null,
        unitCostMinor: line.unitCostMinor,
        varianceValueMinor: null,
      };
    }
    const varianceQty = Math.round((countedQty - line.systemQty + Number.EPSILON) * 1000) / 1000;
    return {
      sku: line.sku,
      systemQty: line.systemQty,
      countedQty,
      varianceQty,
      unitCostMinor: line.unitCostMinor,
      varianceValueMinor: Math.round(varianceQty * line.unitCostMinor),
    };
  });
  const counted = resultLines.filter((line) => line.varianceQty !== null);
  let varianceValueMinor = 0;
  let absoluteVarianceValueMinor = 0;
  let varianceQty = 0;
  let increases = 0;
  let decreases = 0;
  for (const line of counted) {
    varianceQty = Math.round((varianceQty + (line.varianceQty ?? 0)) * 1000) / 1000;
    varianceValueMinor += line.varianceValueMinor ?? 0;
    absoluteVarianceValueMinor += Math.abs(line.varianceValueMinor ?? 0);
    if ((line.varianceQty ?? 0) > 0) increases += 1;
    if ((line.varianceQty ?? 0) < 0) decreases += 1;
  }
  return {
    lines: resultLines,
    totals: {
      lineCount: resultLines.length,
      countedCount: counted.length,
      uncountedCount: resultLines.length - counted.length,
      systemQty: resultLines.reduce((sum, line) => sum + line.systemQty, 0),
      countedQty: counted.reduce((sum, line) => sum + (line.countedQty ?? 0), 0),
      varianceQty,
      increases,
      decreases,
      varianceValueMinor,
      absoluteVarianceValueMinor,
    },
  };
}

export default function StockCountsPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canWrite = can("inventory-adjustment.submit");
  const writeDenied = cannot("inventory-adjustment.submit");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Create form
  const [name, setName] = useState("");
  const [locationId, setLocationId] = useState("1");
  const [scheduledDate, setScheduledDate] = useState(todayIso());
  const [skusText, setSkusText] = useState("");
  const [notes, setNotes] = useState("");
  const [createBusy, setCreateBusy] = useState(false);
  const [createMessage, setCreateMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );

  // Detail state
  const [counts, setCounts] = useState<Record<string, string>>({});
  const [saveBusy, setSaveBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionMessage, setActionMessage] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);

  const list = useQuery({
    queryKey: ["buildkart", "count-cycles", statusFilter],
    queryFn: () => {
      const query = new URLSearchParams({ limit: "200" });
      if (statusFilter !== "all") query.set("status", statusFilter);
      return erpFetch<{ items: CycleListItem[]; count: number }>(
        `/admin/buildkart/inventory/count-cycles?${query}`,
      );
    },
    refetchInterval: 45_000,
  });

  const detail = useQuery({
    queryKey: ["buildkart", "count-cycle", selectedId],
    queryFn: () =>
      erpFetch<CycleDetailResponse>(
        `/admin/buildkart/inventory/count-cycles/${encodeURIComponent(String(selectedId))}`,
      ),
    enabled: Boolean(selectedId),
  });

  const cycles = list.data?.items ?? [];
  const selected = detail.data?.cycle ?? null;

  useEffect(() => {
    if (!detail.data) return;
    const prefill: Record<string, string> = {};
    for (const line of detail.data.cycle.lines) {
      prefill[line.sku] = line.countedQty === null ? "" : String(line.countedQty);
    }
    setCounts(prefill);
  }, [detail.data?.cycle.id, detail.data?.cycle.updatedAt]);

  const liveVariance = useMemo(() => {
    if (!detail.data) return null;
    return localVariance(detail.data.cycle.lines, counts);
  }, [detail.data, counts]);

  const statusCounts = useMemo(() => {
    const result: Record<string, number> = { all: cycles.length, open: 0, closed: 0, cancelled: 0 };
    for (const cycle of cycles) result[cycle.status] = (result[cycle.status] ?? 0) + 1;
    return result;
  }, [cycles]);

  const createCycle = async () => {
    setCreateMessage(null);
    const skus = skusText
      .split(/[\s,;]+/)
      .map((value) => value.trim())
      .filter(Boolean);
    if (!skus.length) {
      setCreateMessage({ tone: "error", text: "Enter at least one SKU (comma or newline separated)." });
      return;
    }
    setCreateBusy(true);
    try {
      const body: Record<string, unknown> = {
        skus,
        location_id: Number(locationId),
      };
      if (name.trim()) body.name = name.trim();
      if (scheduledDate.trim()) body.scheduled_date = scheduledDate.trim();
      if (notes.trim()) body.notes = notes.trim();
      const created = await erpFetch<CycleDetailResponse>("/admin/buildkart/inventory/count-cycles", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setCreateMessage({
        tone: "success",
        text: `Cycle ${created.cycle.number} created at ${created.cycle.locationName} with ${created.cycle.lines.length} SKU(s); system quantities snapshotted.`,
      });
      setSelectedId(created.cycle.id);
      setSkusText("");
      setNotes("");
      setName("");
      setActionError("");
      setActionMessage("");
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "count-cycles"] });
    } catch (error) {
      setCreateMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setCreateBusy(false);
    }
  };

  const saveCounts = async () => {
    if (!selected) return;
    setActionError("");
    setActionMessage("");
    const lines = selected.lines
      .filter((line) => {
        const raw = counts[line.sku];
        return raw !== undefined && raw.trim() !== "";
      })
      .map((line) => ({ sku: line.sku, counted_qty: Number(counts[line.sku]) }));
    const invalid = lines.find((line) => !Number.isFinite(line.counted_qty) || line.counted_qty < 0);
    if (invalid) {
      setActionError(`Counted quantity for ${invalid.sku} must be a non-negative number.`);
      return;
    }
    if (!lines.length) {
      setActionError("Enter at least one counted quantity.");
      return;
    }
    setSaveBusy(true);
    try {
      const saved = await erpFetch<CycleDetailResponse>(
        `/admin/buildkart/inventory/count-cycles/${selected.id}/counts`,
        { method: "POST", body: JSON.stringify({ lines }) },
      );
      setActionMessage(
        `Saved counts for ${lines.length} line(s). Net variance ${qty(saved.variance.totals.varianceQty)} unit(s), valuation impact ${inr(saved.variance.totals.varianceValueMinor)}.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "count-cycle", selected.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "count-cycles"] }),
      ]);
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setSaveBusy(false);
    }
  };

  const closeCycle = async () => {
    if (!selected) return;
    setSaveBusy(true);
    setActionError("");
    setActionMessage("");
    try {
      const closed = await erpFetch<CycleDetailResponse>(
        `/admin/buildkart/inventory/count-cycles/${selected.id}/close`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setActionMessage(
        `Cycle ${closed.cycle.number} closed with net variance ${qty(closed.variance.totals.varianceQty)} unit(s), valuation impact ${inr(closed.variance.totals.varianceValueMinor)} (absolute ${inr(closed.variance.totals.absoluteVarianceValueMinor)}).`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "count-cycle", selected.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "count-cycles"] }),
      ]);
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setSaveBusy(false);
      setConfirmClose(false);
    }
  };

  const totals = liveVariance?.totals ?? detail.data?.variance.totals ?? null;
  const varianceBySku = new Map((liveVariance?.lines ?? []).map((line) => [line.sku, line]));

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Stock count cycles</Heading>
              <StatusBadge color="blue">Variance + valuation</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Schedule a cycle count for a storage location, snapshot system quantities and last
              purchase cost, record counted quantities and close the cycle for a variance valuation
              report. Closing locks the cycle; it does not post stock adjustments by itself.
            </Text>
          </div>
          <Button
            size="small"
            variant="secondary"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "count-cycles"] })}
          >
            Refresh
          </Button>
        </div>

        <PermissionNotice show={writeDenied} permissions={["inventory-adjustment.submit"]} />
        {/* Create form */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          <Text size="small" weight="plus">
            New count cycle
          </Text>
          {createMessage ? (
            <Notice tone={createMessage.tone} onDismiss={() => setCreateMessage(null)}>
              {createMessage.text}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="Name (optional)" width={210}>
              <Input value={name} onChange={(event) => setName(event.target.value)} placeholder="Monthly Input Zone count" />
            </FieldBlock>
            <FieldBlock label="Location" width={170}>
              <select
                value={locationId}
                onChange={(event) => setLocationId(event.target.value)}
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
                {LOCATIONS.map((location) => (
                  <option key={location.id} value={location.id}>
                    {location.id} · {location.name}
                  </option>
                ))}
              </select>
            </FieldBlock>
            <FieldBlock label="Scheduled date" width={140}>
              <Input
                value={scheduledDate}
                onChange={(event) => setScheduledDate(event.target.value)}
                placeholder="YYYY-MM-DD"
              />
            </FieldBlock>
            <FieldBlock label="Notes (optional)" width={230}>
              <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional instructions" />
            </FieldBlock>
          </div>
          <FieldBlock label="SKUs to count (one per line or comma separated, max 500)">
            <Textarea
              rows={3}
              value={skusText}
              onChange={(event) => setSkusText(event.target.value)}
              placeholder={"EPCOS-2-5-MFD\nANKUR-GC-SHEET-10FT-0-40MM"}
            />
          </FieldBlock>
          <div>
            <Button size="small" variant="primary" onClick={createCycle} disabled={createBusy || !canWrite}>
              {createBusy ? "Creating..." : "Create count cycle"}
            </Button>
          </div>
        </div>

        {/* List */}
        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            padding: "12px 24px",
          }}
        >
          {(
            [
              ["all", "All"],
              ["open", "Open"],
              ["closed", "Closed"],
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
              {value !== "all" && statusCounts[value] ? ` (${statusCounts[value]})` : ""}
            </Button>
          ))}
        </div>

        {list.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading count cycles...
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
        ) : cycles.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No count cycles match the filter. Create one above to schedule a physical count.
            </Text>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Cycle</Table.HeaderCell>
                  <Table.HeaderCell>Location</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Counted lines</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Variance qty</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Variance value</Table.HeaderCell>
                  <Table.HeaderCell>Scheduled</Table.HeaderCell>
                  <Table.HeaderCell>Closed</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {cycles.map((cycle) => (
                  <Table.Row
                    key={cycle.id}
                    style={{
                      cursor: "pointer",
                      background: cycle.id === selectedId ? "#f8fafc" : undefined,
                    }}
                    onClick={() => {
                      setSelectedId(cycle.id);
                      setActionError("");
                      setActionMessage("");
                    }}
                  >
                    <Table.Cell>
                      <Text weight="plus">{cycle.number}</Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {cycle.name}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>
                      {cycle.locationId} · {cycle.locationName}
                    </Table.Cell>
                    <Table.Cell>
                      <StatusPill status={cycle.status} />
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      {cycle.variance.countedCount} / {cycle.variance.lineCount}
                    </Table.Cell>
                    <Table.Cell className="text-right">{qty(cycle.variance.varianceQty)}</Table.Cell>
                    <Table.Cell className="text-right">{inr(cycle.variance.varianceValueMinor)}</Table.Cell>
                    <Table.Cell>{cycle.scheduledDate ?? "-"}</Table.Cell>
                    <Table.Cell>{formatDateTime(cycle.closedAt)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}

        {/* Detail */}
        {selectedId ? (
          <div style={{ borderTop: "1px solid #e5e7eb" }}>
            {detail.isPending ? (
              <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
                Loading count cycle...
              </Text>
            ) : detail.isError ? (
              <Notice tone="error">{(detail.error as Error).message}</Notice>
            ) : selected ? (
              <>
                <div
                  style={{
                    display: "flex",
                    flexWrap: "wrap",
                    gap: 10,
                    alignItems: "center",
                    justifyContent: "space-between",
                    padding: "14px 24px 4px",
                  }}
                >
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <Text size="large" weight="plus">
                      {selected.number}
                    </Text>
                    <StatusPill status={selected.status} />
                    <StatusBadge color="blue">
                      {selected.locationId} · {selected.locationName}
                    </StatusBadge>
                    <Text size="small">{selected.name}</Text>
                  </div>
                  <Button
                    size="small"
                    variant="transparent"
                    onClick={() => {
                      setSelectedId(null);
                      setActionError("");
                      setActionMessage("");
                    }}
                  >
                    Close detail
                  </Button>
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
                <DetailGrid>
                  <DetailItem label="Scheduled date">{selected.scheduledDate ?? "-"}</DetailItem>
                  <DetailItem label="Created by">{selected.createdBy ?? "-"}</DetailItem>
                  <DetailItem label="Created at">{formatDateTime(selected.createdAt)}</DetailItem>
                  <DetailItem label="Closed by">{selected.closedBy ?? "-"}</DetailItem>
                  <DetailItem label="Closed at">{formatDateTime(selected.closedAt)}</DetailItem>
                  <DetailItem label="Notes">{selected.notes ?? "-"}</DetailItem>
                </DetailGrid>

                {totals ? (
                  <StatRow>
                    <StatCard label="Counted lines" value={`${totals.countedCount} / ${totals.lineCount}`} />
                    <StatCard
                      label="Uncounted lines"
                      value={totals.uncountedCount}
                      tone={totals.uncountedCount > 0 ? "warning" : "success"}
                    />
                    <StatCard label="Net variance qty" value={qty(totals.varianceQty)} />
                    <StatCard label="Increases / decreases" value={`${totals.increases} / ${totals.decreases}`} />
                    <StatCard
                      label="Net valuation impact"
                      value={inr(totals.varianceValueMinor)}
                      tone={totals.varianceValueMinor < 0 ? "danger" : totals.varianceValueMinor > 0 ? "success" : "default"}
                    />
                    <StatCard
                      label="Absolute variance value"
                      value={inr(totals.absoluteVarianceValueMinor)}
                    />
                  </StatRow>
                ) : null}

                <div className="overflow-x-auto">
                  <Table>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>SKU</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">System qty</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Unit cost</Table.HeaderCell>
                        <Table.HeaderCell>Counted qty</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Variance qty</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Variance value</Table.HeaderCell>
                        <Table.HeaderCell>Counted</Table.HeaderCell>
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {selected.lines.map((line) => {
                        const variance = varianceBySku.get(line.sku);
                        return (
                          <Table.Row key={line.sku}>
                            <Table.Cell>
                              <code>{line.sku}</code>
                            </Table.Cell>
                            <Table.Cell className="text-right">{qty(line.systemQty)}</Table.Cell>
                            <Table.Cell className="text-right">
                              {line.unitCostMinor > 0 ? inr(line.unitCostMinor) : "-"}
                            </Table.Cell>
                            <Table.Cell>
                              {selected.status === "open" ? (
                                <Input
                                  className="w-24"
                                  value={counts[line.sku] ?? ""}
                                  onChange={(event) =>
                                    setCounts((current) => ({
                                      ...current,
                                      [line.sku]: event.target.value,
                                    }))
                                  }
                                  placeholder="Counted"
                                />
                              ) : (
                                <span>{line.countedQty !== null ? qty(line.countedQty) : "-"}</span>
                              )}
                            </Table.Cell>
                            <Table.Cell className="text-right">
                              {variance?.varianceQty !== null && variance?.varianceQty !== undefined
                                ? qty(variance.varianceQty)
                                : "-"}
                            </Table.Cell>
                            <Table.Cell className="text-right">
                              {variance?.varianceValueMinor !== null && variance?.varianceValueMinor !== undefined
                                ? inr(variance.varianceValueMinor)
                                : "-"}
                            </Table.Cell>
                            <Table.Cell>
                              {line.countedAt ? (
                                <>
                                  <div>{formatDateTime(line.countedAt)}</div>
                                  <Text size="xsmall" className="text-ui-fg-subtle">
                                    {line.countedBy ?? "-"}
                                  </Text>
                                </>
                              ) : (
                                "-"
                              )}
                            </Table.Cell>
                          </Table.Row>
                        );
                      })}
                    </Table.Body>
                  </Table>
                </div>

                {selected.status === "open" ? (
                  <div
                    style={{
                      display: "flex",
                      flexWrap: "wrap",
                      gap: 8,
                      alignItems: "center",
                      padding: "14px 24px 18px",
                    }}
                  >
                    <Button size="small" variant="primary" onClick={saveCounts} disabled={saveBusy || !canWrite}>
                      {saveBusy ? "Saving..." : "Save counts"}
                    </Button>
                    <Button
                      size="small"
                      variant="secondary"
                      onClick={() => setConfirmClose(true)}
                      disabled={saveBusy || !canWrite || (totals?.uncountedCount ?? 0) > 0}
                    >
                      Close cycle
                    </Button>
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {(totals?.uncountedCount ?? 0) > 0
                        ? `${totals?.uncountedCount} line(s) still uncounted — enter and save counts before closing.`
                        : "All lines are counted. Closing locks the cycle and preserves the variance report."}
                    </Text>
                  </div>
                ) : (
                  <div style={{ padding: "12px 24px 18px" }}>
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      This cycle is {selected.status}; counts and variance are read-only.
                    </Text>
                  </div>
                )}
              </>
            ) : null}
          </div>
        ) : null}
      </Container>

      <ConfirmModal
        open={confirmClose}
        title={`Close count cycle ${selected?.number ?? ""}?`}
        confirmLabel="Close cycle"
        busy={saveBusy}
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => void closeCycle()}
      >
        {selected && totals ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              All {totals.lineCount} line(s) at {selected.locationName} are counted. Net variance:{" "}
              <strong>{qty(totals.varianceQty)} unit(s)</strong>; valuation impact{" "}
              <strong>{inr(totals.varianceValueMinor)}</strong> (absolute{" "}
              {inr(totals.absoluteVarianceValueMinor)}).
            </div>
            <div>
              Increases: {totals.increases} line(s), decreases: {totals.decreases} line(s). Saved
              counts will be frozen and the cycle becomes read-only.
            </div>
            <div>
              This does not post a stock adjustment to Tryton. Use the Inventory requests screen to
              adjust quantities if required.
            </div>
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
