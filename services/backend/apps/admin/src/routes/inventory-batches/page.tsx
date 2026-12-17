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

type Batch = {
  id: string;
  seq: number;
  batchCode: string;
  barcode: string;
  sku: string;
  kind: "batch" | "serial";
  mfgDate: string | null;
  expiryDate: string | null;
  quantity: number;
  supplierCode: string | null;
  grnNumber: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
};

type ExpiryInfo = {
  status: "expired" | "expiring_soon" | "ok" | "no_expiry";
  daysToExpiry: number | null;
};

type BatchWithExpiry = Batch & {
  expiryStatus: string;
  daysToExpiry: number | null;
};

type BatchListResponse = {
  items: BatchWithExpiry[];
  count: number;
  as_of: string;
  expiring_within_days: number;
};

type ScanResponse = {
  found: boolean;
  kind: "batch" | "sku";
  sku: string;
  quantity: number;
  format: string;
  product_id?: number | null;
  on_hand?: number;
  locations?: Array<{ id: number; name: string; on_hand: number; reserved: number; draft: number; atp: number }>;
  batch?: Batch & { expiryStatus: string; daysToExpiry: number | null };
};

export const config: RouteConfig = {
  label: "Batches & barcode",
  icon: ArchiveBox,
  rank: 15,
  nested: "/inventory",
};

export default function InventoryBatchesPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canWrite = can("inventory-adjustment.submit");
  const writeDenied = cannot("inventory-adjustment.submit");
  const [asOf, setAsOf] = useState(todayIso());
  const [warnDays, setWarnDays] = useState("30");
  const [statusFilter, setStatusFilter] = useState("all");
  const [skuFilter, setSkuFilter] = useState("");
  const [selected, setSelected] = useState<Batch | null>(null);

  // Register form
  const [sku, setSku] = useState("");
  const [kind, setKind] = useState<"batch" | "serial">("batch");
  const [batchCode, setBatchCode] = useState("");
  const [mfgDate, setMfgDate] = useState("");
  const [expiryDate, setExpiryDate] = useState("");
  const [quantity, setQuantity] = useState("1");
  const [supplierCode, setSupplierCode] = useState("SUP-001");
  const [grnNumber, setGrnNumber] = useState("");
  const [notes, setNotes] = useState("");
  const [registerBusy, setRegisterBusy] = useState(false);
  const [registerMessage, setRegisterMessage] = useState<{
    tone: "error" | "success";
    text: string;
  } | null>(null);

  // Scan state
  const [barcode, setBarcode] = useState("");
  const [scanBusy, setScanBusy] = useState(false);
  const [scanError, setScanError] = useState("");
  const [scanResult, setScanResult] = useState<ScanResponse | null>(null);

  const list = useQuery({
    queryKey: ["buildkart", "batches", statusFilter, skuFilter, asOf, warnDays],
    queryFn: () => {
      const query = new URLSearchParams({ as_of: asOf, expiring_within_days: warnDays || "30" });
      if (statusFilter !== "all") query.set("status", statusFilter);
      if (skuFilter.trim()) query.set("sku", skuFilter.trim());
      return erpFetch<BatchListResponse>(`/admin/buildkart/inventory/batches?${query}`);
    },
    refetchInterval: 60_000,
  });

  const allList = useQuery({
    queryKey: ["buildkart", "batches-all", asOf, warnDays],
    queryFn: () =>
      erpFetch<BatchListResponse>(
        `/admin/buildkart/inventory/batches?as_of=${encodeURIComponent(asOf)}&expiring_within_days=${encodeURIComponent(warnDays || "30")}`,
      ),
  });

  const items = list.data?.items ?? [];
  const counts = useMemo(() => {
    const source = allList.data?.items ?? items;
    const result: Record<string, number> = {
      all: source.length,
      expired: 0,
      expiring_soon: 0,
      ok: 0,
      no_expiry: 0,
    };
    for (const batch of source) result[batch.expiryStatus] = (result[batch.expiryStatus] ?? 0) + 1;
    return result;
  }, [allList.data, items]);

  const registerBatch = async () => {
    setRegisterMessage(null);
    const qtyNumber = Number(quantity);
    if (!sku.trim()) {
      setRegisterMessage({ tone: "error", text: "SKU is required." });
      return;
    }
    if (!Number.isFinite(qtyNumber) || qtyNumber <= 0) {
      setRegisterMessage({ tone: "error", text: "Quantity must be a positive number." });
      return;
    }
    if (kind === "serial" && qtyNumber !== 1) {
      setRegisterMessage({ tone: "error", text: "Serial-tracked items must have quantity 1." });
      return;
    }
    setRegisterBusy(true);
    try {
      const body: Record<string, unknown> = {
        sku: sku.trim(),
        kind,
        quantity: qtyNumber,
      };
      if (batchCode.trim()) body.batch_code = batchCode.trim();
      if (mfgDate.trim()) body.mfg_date = mfgDate.trim();
      if (expiryDate.trim()) body.expiry_date = expiryDate.trim();
      if (supplierCode.trim()) body.supplier_code = supplierCode.trim();
      if (grnNumber.trim()) body.grn_number = grnNumber.trim();
      if (notes.trim()) body.notes = notes.trim();
      const created = await erpFetch<{ batch: Batch; expiry: ExpiryInfo }>(
        "/admin/buildkart/inventory/batches",
        { method: "POST", body: JSON.stringify(body) },
      );
      setRegisterMessage({
        tone: "success",
        text: `Registered ${created.batch.kind} ${created.batch.batchCode} (barcode ${created.batch.barcode}) for ${created.batch.sku} qty ${qty(created.batch.quantity)}; expiry status ${created.expiry.status}${created.expiry.daysToExpiry !== null ? ` (${created.expiry.daysToExpiry} days)` : ""}.`,
      });
      setSelected(created.batch);
      setBatchCode("");
      setNotes("");
      setGrnNumber("");
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "batches"] });
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "batches-all"] });
    } catch (error) {
      setRegisterMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setRegisterBusy(false);
    }
  };

  const scan = async () => {
    setScanError("");
    setScanResult(null);
    if (!barcode.trim()) {
      setScanError("Scan or type a barcode / SKU first.");
      return;
    }
    setScanBusy(true);
    try {
      const result = await erpFetch<ScanResponse>("/admin/buildkart/inventory/barcode/lookup", {
        method: "POST",
        body: JSON.stringify({ barcode: barcode.trim(), as_of: asOf }),
      });
      setScanResult(result);
    } catch (error) {
      setScanError((error as Error).message);
    } finally {
      setScanBusy(false);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Batches, expiry &amp; barcode</Heading>
              <StatusBadge color="blue">Tryton moves stay quantity-based</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Operational batch / serial registry linked to SKU, supplier and GRN, with expiry alerts
              and a barcode lookup that resolves batch codes or SKU payloads (SKU or SKU|quantity)
              to Tryton stock per location.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FieldBlock label="As of">
              <Input className="w-32" value={asOf} onChange={(event) => setAsOf(event.target.value)} />
            </FieldBlock>
            <FieldBlock label="Expiring within (days)">
              <Input className="w-24" value={warnDays} onChange={(event) => setWarnDays(event.target.value)} />
            </FieldBlock>
            <Button
              size="small"
              variant="secondary"
              onClick={() => {
                queryClient.invalidateQueries({ queryKey: ["buildkart", "batches"] });
                queryClient.invalidateQueries({ queryKey: ["buildkart", "batches-all"] });
              }}
            >
              Refresh
            </Button>
          </div>
        </div>

        <StatRow>
          <StatCard label="Registered batches" value={counts.all ?? 0} />
          <StatCard label="Expired" value={counts.expired ?? 0} tone="danger" />
          <StatCard label={`Expiring ≤ ${warnDays || 30}d`} value={counts.expiring_soon ?? 0} tone="warning" />
          <StatCard label="OK" value={counts.ok ?? 0} tone="success" />
          <StatCard label="No expiry" value={counts.no_expiry ?? 0} />
        </StatRow>
        <PermissionNotice show={writeDenied} permissions={["inventory-adjustment.submit"]} />

        {/* Barcode scan */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
          <Text size="small" weight="plus">
            Barcode scan
          </Text>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
            <FieldBlock label="Barcode / batch code / SKU payload" width={340}>
              <Input
                value={barcode}
                onChange={(event) => setBarcode(event.target.value)}
                onKeyDown={(event) => {
                  if (event.key === "Enter") void scan();
                }}
                placeholder="LOT-000001, EPCOS-2-5-MFD or EPCOS-2-5-MFD|2"
              />
            </FieldBlock>
            <Button size="small" variant="primary" onClick={scan} disabled={scanBusy}>
              {scanBusy ? "Scanning..." : "Scan lookup"}
            </Button>
          </div>
          {scanError ? (
            <Notice tone="error" onDismiss={() => setScanError("")}>
              {scanError}
            </Notice>
          ) : null}
          {scanResult ? (
            <div style={{ border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
              {scanResult.kind === "batch" && scanResult.batch ? (
                <>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <StatusBadge color="purple">Batch hit</StatusBadge>
                    <Text weight="plus">{scanResult.batch.batchCode}</Text>
                    <StatusPill status={scanResult.batch.expiryStatus} />
                    <StatusBadge color="grey">
                      {scanResult.batch.daysToExpiry !== null
                        ? `${scanResult.batch.daysToExpiry} days to expiry`
                        : "no expiry"}
                    </StatusBadge>
                  </div>
                  <DetailGrid>
                    <DetailItem label="SKU">{scanResult.batch.sku}</DetailItem>
                    <DetailItem label="Kind / quantity">
                      {scanResult.batch.kind} · {qty(scanResult.batch.quantity)}
                    </DetailItem>
                    <DetailItem label="Mfg date">{scanResult.batch.mfgDate ?? "-"}</DetailItem>
                    <DetailItem label="Expiry date">{scanResult.batch.expiryDate ?? "-"}</DetailItem>
                    <DetailItem label="Supplier">{scanResult.batch.supplierCode ?? "-"}</DetailItem>
                    <DetailItem label="GRN">{scanResult.batch.grnNumber ?? "-"}</DetailItem>
                  </DetailGrid>
                </>
              ) : (
                <>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                    <StatusBadge color="blue">SKU hit</StatusBadge>
                    <Text weight="plus">{scanResult.sku}</Text>
                    <StatusBadge color="grey">
                      scan qty {qty(scanResult.quantity)} · format {scanResult.format}
                    </StatusBadge>
                    <StatusBadge color="green">on hand {qty(scanResult.on_hand ?? 0)}</StatusBadge>
                  </div>
                  {(scanResult.locations ?? []).filter((location) => location.on_hand !== 0).length === 0 ? (
                    <Text size="small" className="mt-2 text-ui-fg-subtle">
                      No stock on hand at any storage location.
                    </Text>
                  ) : (
                    <div className="overflow-x-auto" style={{ marginTop: 8 }}>
                      <Table>
                        <Table.Header>
                          <Table.Row>
                            <Table.HeaderCell>Location</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">On hand</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Reserved</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Draft</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">ATP</Table.HeaderCell>
                          </Table.Row>
                        </Table.Header>
                        <Table.Body>
                          {(scanResult.locations ?? [])
                            .filter((location) => location.on_hand !== 0 || location.draft !== 0)
                            .map((location) => (
                              <Table.Row key={location.id}>
                                <Table.Cell>
                                  {location.id} · {location.name}
                                </Table.Cell>
                                <Table.Cell className="text-right">{qty(location.on_hand)}</Table.Cell>
                                <Table.Cell className="text-right">{qty(location.reserved)}</Table.Cell>
                                <Table.Cell className="text-right">{qty(location.draft)}</Table.Cell>
                                <Table.Cell className="text-right">{qty(location.atp)}</Table.Cell>
                              </Table.Row>
                            ))}
                        </Table.Body>
                      </Table>
                    </div>
                  )}
                </>
              )}
            </div>
          ) : null}
        </div>

        {/* Register batch */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          <Text size="small" weight="plus">
            Register batch / serial
          </Text>
          {registerMessage ? (
            <Notice tone={registerMessage.tone} onDismiss={() => setRegisterMessage(null)}>
              {registerMessage.text}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="SKU" width={200}>
              <Input value={sku} onChange={(event) => setSku(event.target.value)} placeholder="EPCOS-2-5-MFD" />
            </FieldBlock>
            <div style={{ display: "flex", gap: 6 }}>
              {(
                [
                  ["batch", "Batch / lot"],
                  ["serial", "Serial (qty 1)"],
                ] as Array<["batch" | "serial", string]>
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="small"
                  variant={kind === value ? "primary" : "secondary"}
                  onClick={() => {
                    setKind(value);
                    if (value === "serial") setQuantity("1");
                  }}
                >
                  {label}
                </Button>
              ))}
            </div>
            <FieldBlock label="Batch code (optional)" width={150}>
              <Input value={batchCode} onChange={(event) => setBatchCode(event.target.value)} placeholder="Auto LOT-000001" />
            </FieldBlock>
            <FieldBlock label="Mfg date" width={130}>
              <Input value={mfgDate} onChange={(event) => setMfgDate(event.target.value)} placeholder="YYYY-MM-DD" />
            </FieldBlock>
            <FieldBlock label="Expiry date" width={130}>
              <Input value={expiryDate} onChange={(event) => setExpiryDate(event.target.value)} placeholder="YYYY-MM-DD" />
            </FieldBlock>
            <FieldBlock label="Quantity" width={100}>
              <Input value={quantity} onChange={(event) => setQuantity(event.target.value)} />
            </FieldBlock>
            <FieldBlock label="Supplier" width={120}>
              <Input value={supplierCode} onChange={(event) => setSupplierCode(event.target.value)} />
            </FieldBlock>
            <FieldBlock label="GRN number" width={130}>
              <Input value={grnNumber} onChange={(event) => setGrnNumber(event.target.value)} placeholder="GRN-000007" />
            </FieldBlock>
            <FieldBlock label="Notes" width={190}>
              <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Optional" />
            </FieldBlock>
            <Button size="small" variant="primary" onClick={registerBatch} disabled={registerBusy || !canWrite}>
              {registerBusy ? "Registering..." : "Register"}
            </Button>
          </div>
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
                ["expired", "Expired"],
                ["expiring_soon", "Expiring soon"],
                ["ok", "OK"],
                ["no_expiry", "No expiry"],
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
            className="w-48"
            value={skuFilter}
            onChange={(event) => setSkuFilter(event.target.value)}
            placeholder="Filter by SKU"
          />
        </div>

        {list.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading batches...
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
        ) : items.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No batches match the current filters as of {asOf}.
            </Text>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Batch / barcode</Table.HeaderCell>
                  <Table.HeaderCell>SKU</Table.HeaderCell>
                  <Table.HeaderCell>Kind</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Qty</Table.HeaderCell>
                  <Table.HeaderCell>Mfg</Table.HeaderCell>
                  <Table.HeaderCell>Expiry</Table.HeaderCell>
                  <Table.HeaderCell>Expiry status</Table.HeaderCell>
                  <Table.HeaderCell>Supplier / GRN</Table.HeaderCell>
                  <Table.HeaderCell>Registered</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((batch) => (
                  <Table.Row
                    key={batch.id}
                    style={{
                      cursor: "pointer",
                      background: selected?.id === batch.id ? "#f8fafc" : undefined,
                    }}
                    onClick={() => setSelected(selected?.id === batch.id ? null : batch)}
                  >
                    <Table.Cell>
                      <Text weight="plus">{batch.batchCode}</Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        barcode {batch.barcode}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>
                      <code>{batch.sku}</code>
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge color={batch.kind === "serial" ? "purple" : "grey"}>{batch.kind}</StatusBadge>
                    </Table.Cell>
                    <Table.Cell className="text-right">{qty(batch.quantity)}</Table.Cell>
                    <Table.Cell>{batch.mfgDate ?? "-"}</Table.Cell>
                    <Table.Cell>{batch.expiryDate ?? "-"}</Table.Cell>
                    <Table.Cell>
                      <StatusPill status={batch.expiryStatus} />
                      {batch.daysToExpiry !== null ? (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {batch.daysToExpiry} day(s)
                        </Text>
                      ) : null}
                    </Table.Cell>
                    <Table.Cell>
                      {batch.supplierCode ?? "-"}
                      {batch.grnNumber ? (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {batch.grnNumber}
                        </Text>
                      ) : null}
                    </Table.Cell>
                    <Table.Cell>{formatDateTime(batch.createdAt)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}

        {selected ? (
          <div style={{ borderTop: "1px solid #e5e7eb", padding: "12px 24px 18px" }}>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
              <Text size="large" weight="plus">
                {selected.batchCode}
              </Text>
              <StatusBadge color="grey">{selected.kind}</StatusBadge>
              <Button size="small" variant="transparent" onClick={() => setSelected(null)}>
                Close detail
              </Button>
            </div>
            <DetailGrid>
              <DetailItem label="Barcode">{selected.barcode}</DetailItem>
              <DetailItem label="SKU">{selected.sku}</DetailItem>
              <DetailItem label="Quantity">{qty(selected.quantity)}</DetailItem>
              <DetailItem label="Mfg date">{selected.mfgDate ?? "-"}</DetailItem>
              <DetailItem label="Expiry date">{selected.expiryDate ?? "-"}</DetailItem>
              <DetailItem label="Supplier">{selected.supplierCode ?? "-"}</DetailItem>
              <DetailItem label="GRN">{selected.grnNumber ?? "-"}</DetailItem>
              <DetailItem label="Created by">{selected.createdBy ?? "-"}</DetailItem>
              <DetailItem label="Created at">{formatDateTime(selected.createdAt)}</DetailItem>
              <DetailItem label="Notes">{selected.notes ?? "-"}</DetailItem>
            </DetailGrid>
          </div>
        ) : null}
      </Container>
    </SingleColumnPage>
  );
}
