import { ChartBar } from "@medusajs/icons";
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
  formatDateTime,
  qty,
} from "../../components/erp-ui";
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";

type Allocation = "value" | "quantity" | "weight";

type LandedCharge = {
  name: string;
  amountMinor: number;
  allocation: Allocation;
  allocations: Array<{ sku: string; amountMinor: number }>;
};

type LandedLine = {
  sku: string;
  quantity: number;
  baseUnitPriceMinor: number;
  baseValueMinor: number;
  weightPerUnit: number;
  weightTotal: number;
  allocatedMinor: number;
  landedValueMinor: number;
  landedUnitCostMinor: number;
};

type LandedCostRecord = {
  id: string;
  seq: number;
  reference: string;
  purchaseId: number;
  costDate: string;
  charges: LandedCharge[];
  lines: LandedLine[];
  totals: {
    baseValueMinor: number;
    chargesTotalMinor: number;
    allocatedMinor: number;
    landedValueMinor: number;
    lineCount: number;
  };
  createdBy: string | null;
  createdAt: string | null;
};

type ChargeForm = { name: string; amount: string; allocation: Allocation };

export const config: RouteConfig = {
  label: "Landed costs",
  icon: ChartBar,
  rank: 16,
  nested: "/inventory",
};

function rupeesToMinor(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const number = Number(trimmed);
  if (!Number.isFinite(number) || number <= 0) return null;
  const minor = Math.round(number * 100);
  if (Math.abs(number * 100 - minor) > 1e-6) return null;
  return minor;
}

function parseWeights(text: string): { weights: Record<string, number>; error: string | null } {
  const weights: Record<string, number> = {};
  const parts = text
    .split(/[\n,;]+/)
    .map((part) => part.trim())
    .filter(Boolean);
  for (const part of parts) {
    const [skuRaw, weightRaw] = part.split("=").map((value) => value?.trim() ?? "");
    const weight = Number(weightRaw);
    if (!skuRaw || !Number.isFinite(weight) || weight <= 0) {
      return { weights: {}, error: `Invalid weight entry "${part}" — use SKU=weight (positive).` };
    }
    weights[skuRaw] = weight;
  }
  return { weights, error: null };
}

export default function LandedCostsPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canWrite = can("inventory-adjustment.submit");
  const writeDenied = cannot("inventory-adjustment.submit");
  const [purchaseFilter, setPurchaseFilter] = useState("");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  const [purchaseId, setPurchaseId] = useState("");
  const [costDate, setCostDate] = useState(todayIso());
  const [charges, setCharges] = useState<ChargeForm[]>([
    { name: "Freight", amount: "", allocation: "value" },
  ]);
  const [weightsText, setWeightsText] = useState("");
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);
  const [inventoryAccount, setInventoryAccount] = useState("1100");
  const [contraAccount, setContraAccount] = useState("");
  const [glBusy, setGlBusy] = useState(false);
  const [glMessage, setGlMessage] = useState<{ tone: "error" | "success"; text: string } | null>(null);

  const list = useQuery({
    queryKey: ["buildkart", "landed-costs", purchaseFilter],
    queryFn: () => {
      const query = new URLSearchParams({ limit: "200" });
      if (purchaseFilter.trim()) query.set("purchase_id", purchaseFilter.trim());
      return erpFetch<{ items: LandedCostRecord[]; count: number }>(
        `/admin/buildkart/inventory/landed-costs?${query}`,
      );
    },
  });

  const items = list.data?.items ?? [];
  const selected = useMemo(
    () => items.find((record) => record.id === selectedId) ?? null,
    [items, selectedId],
  );

  const requestGlTrueUp = async () => {
    if (!selected) return;
    setGlMessage(null);
    const inv = inventoryAccount.trim();
    const contra = contraAccount.trim();
    if (!/^[A-Za-z0-9._-]{2,20}$/.test(inv) || !/^[A-Za-z0-9._-]{2,20}$/.test(contra)) {
      setGlMessage({
        tone: "error",
        text: "Enter valid inventory and contra account codes (2-20 letters/digits/._-).",
      });
      return;
    }
    if (selected.totals.chargesTotalMinor <= 0) {
      setGlMessage({ tone: "error", text: "This allocation has no charges to capitalise." });
      return;
    }
    setGlBusy(true);
    try {
      const response = await erpFetch<{
        voucher: { number: string; status: string; postingReference: string };
      }>("/admin/buildkart/finance/vouchers", {
        method: "POST",
        body: JSON.stringify({
          kind: "journal",
          company: "BazarBee Trading",
          journal: "MISC",
          date: todayIso(),
          description: `Landed cost ${selected.reference} GL true-up — PO #${selected.purchaseId}`,
          lines: [
            {
              account: inv,
              debit_minor: selected.totals.chargesTotalMinor,
              description: `Landed cost ${selected.reference} capitalised into inventory`,
            },
            {
              account: contra,
              credit_minor: selected.totals.chargesTotalMinor,
              description: `Landed cost ${selected.reference} contra`,
            },
          ],
        }),
      });
      setGlMessage({
        tone: "success",
        text: `Voucher ${response.voucher.number} submitted for maker-checker approval (status ${response.voucher.status}, ref ${response.voucher.postingReference}): Dr ${inv} / Cr ${contra} ${inr(selected.totals.chargesTotalMinor)}. Approve it on Journal vouchers with a different finance operator.`,
      });
    } catch (error) {
      setGlMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setGlBusy(false);
    }
  };

  const updateCharge = (index: number, patch: Partial<ChargeForm>) => {
    setCharges((current) => current.map((charge, i) => (i === index ? { ...charge, ...patch } : charge)));
  };

  const submit = async () => {
    setMessage(null);
    const poId = Number(purchaseId);
    if (!Number.isInteger(poId) || poId <= 0) {
      setMessage({ tone: "error", text: "Purchase order id must be a positive integer." });
      return;
    }
    const payloadCharges: Array<{ name: string; amount_minor: number; allocation: Allocation }> = [];
    for (let i = 0; i < charges.length; i += 1) {
      const charge = charges[i];
      if (!charge.name.trim()) {
        setMessage({ tone: "error", text: `Charge ${i + 1}: name is required.` });
        return;
      }
      const minor = rupeesToMinor(charge.amount);
      if (minor === null) {
        setMessage({
          tone: "error",
          text: `Charge ${i + 1} (${charge.name}): amount must be positive rupees with at most 2 decimals.`,
        });
        return;
      }
      payloadCharges.push({
        name: charge.name.trim(),
        amount_minor: minor,
        allocation: charge.allocation,
      });
    }
    if (!payloadCharges.length) {
      setMessage({ tone: "error", text: "Add at least one charge." });
      return;
    }
    const parsedWeights = parseWeights(weightsText);
    if (parsedWeights.error) {
      setMessage({ tone: "error", text: parsedWeights.error });
      return;
    }
    setBusy(true);
    try {
      const body: Record<string, unknown> = {
        purchase_id: poId,
        date: costDate,
        charges: payloadCharges,
      };
      if (Object.keys(parsedWeights.weights).length > 0) body.weights = parsedWeights.weights;
      const created = await erpFetch<{ landed_cost: LandedCostRecord }>(
        "/admin/buildkart/inventory/landed-costs",
        { method: "POST", body: JSON.stringify(body) },
      );
      const record = created.landed_cost;
      setMessage({
        tone: "success",
        text: `Allocated ${record.reference} on PO #${record.purchaseId}: base ${inr(record.totals.baseValueMinor)} + charges ${inr(record.totals.chargesTotalMinor)} = landed value ${inr(record.totals.landedValueMinor)} across ${record.totals.lineCount} line(s).`,
      });
      setSelectedId(record.id);
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "landed-costs"] });
    } catch (error) {
      setMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setBusy(false);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Landed costs</Heading>
              <StatusBadge color="blue">Value · quantity · weight</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Allocate freight, duty and insurance over a purchase order&apos;s accepted GRN
              quantities and PO unit prices. Allocated paise always sum exactly to each charge.
              Allocations are recorded on the receipt; post any GL true-up through a journal voucher.
            </Text>
          </div>
          <Button
            size="small"
            variant="secondary"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "landed-costs"] })}
          >
            Refresh
          </Button>
        </div>

        <PermissionNotice show={writeDenied} permissions={["inventory-adjustment.submit"]} />
        {/* Create */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          <Text size="small" weight="plus">
            Allocate landed cost
          </Text>
          {message ? (
            <Notice tone={message.tone} onDismiss={() => setMessage(null)}>
              {message.text}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="Purchase order id" width={150}>
              <Input value={purchaseId} onChange={(event) => setPurchaseId(event.target.value)} placeholder="2" />
            </FieldBlock>
            <FieldBlock label="Cost date" width={140}>
              <Input value={costDate} onChange={(event) => setCostDate(event.target.value)} placeholder="YYYY-MM-DD" />
            </FieldBlock>
            <FieldBlock label="Weights per SKU (optional for weight basis)" width={280}>
              <Input
                value={weightsText}
                onChange={(event) => setWeightsText(event.target.value)}
                placeholder="EPCOS-2-5-MFD=0.25, OTHER=1.5"
              />
            </FieldBlock>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Charge name</Table.HeaderCell>
                  <Table.HeaderCell>Amount (INR)</Table.HeaderCell>
                  <Table.HeaderCell>Allocation basis</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {charges.map((charge, index) => (
                  <Table.Row key={index}>
                    <Table.Cell>
                      <Input
                        value={charge.name}
                        onChange={(event) => updateCharge(index, { name: event.target.value })}
                        placeholder="Freight"
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <Input
                        value={charge.amount}
                        onChange={(event) => updateCharge(index, { amount: event.target.value })}
                        placeholder="50.00"
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <div style={{ display: "flex", gap: 6 }}>
                        {(["value", "quantity", "weight"] as Allocation[]).map((basis) => (
                          <Button
                            key={basis}
                            size="small"
                            variant={charge.allocation === basis ? "primary" : "secondary"}
                            onClick={() => updateCharge(index, { allocation: basis })}
                          >
                            {basis}
                          </Button>
                        ))}
                      </div>
                    </Table.Cell>
                    <Table.Cell>
                      <Button
                        size="small"
                        variant="transparent"
                        disabled={charges.length <= 1}
                        onClick={() => setCharges((current) => current.filter((_, i) => i !== index))}
                      >
                        Remove
                      </Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                setCharges((current) => [...current, { name: "", amount: "", allocation: "value" }])
              }
            >
              Add charge
            </Button>
            <Button size="small" variant="primary" onClick={submit} disabled={busy || !canWrite}>
              {busy ? "Allocating..." : "Allocate landed cost"}
            </Button>
          </div>
        </div>

        {/* List */}
        <div style={{ padding: "12px 24px", display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center" }}>
          <Text size="small" weight="plus">
            Allocations
          </Text>
          <Input
            className="w-40"
            value={purchaseFilter}
            onChange={(event) => setPurchaseFilter(event.target.value)}
            placeholder="Filter by PO id"
          />
        </div>

        {list.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading landed costs...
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
              No landed cost allocations yet. Receive goods against a purchase order (GRN) first,
              then allocate freight/duty/insurance above using the PO id.
            </Text>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Reference</Table.HeaderCell>
                  <Table.HeaderCell>PO</Table.HeaderCell>
                  <Table.HeaderCell>Date</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Base value</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Charges</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Landed value</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Lines</Table.HeaderCell>
                  <Table.HeaderCell>Created</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {items.map((record) => (
                  <Table.Row
                    key={record.id}
                    style={{
                      cursor: "pointer",
                      background: record.id === selectedId ? "#f8fafc" : undefined,
                    }}
                    onClick={() => setSelectedId(record.id === selectedId ? null : record.id)}
                  >
                    <Table.Cell>
                      <Text weight="plus">{record.reference}</Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {record.charges.map((charge) => charge.name).join(", ")}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>#{record.purchaseId}</Table.Cell>
                    <Table.Cell>{record.costDate}</Table.Cell>
                    <Table.Cell className="text-right">{inr(record.totals.baseValueMinor)}</Table.Cell>
                    <Table.Cell className="text-right">{inr(record.totals.chargesTotalMinor)}</Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{inr(record.totals.landedValueMinor)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">{record.totals.lineCount}</Table.Cell>
                    <Table.Cell>{formatDateTime(record.createdAt)}</Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}

        {selected ? (
          <div style={{ borderTop: "1px solid #e5e7eb", paddingBottom: 8 }}>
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
              <StatusBadge color="blue">PO #{selected.purchaseId}</StatusBadge>
              <StatusBadge color="grey">{selected.costDate}</StatusBadge>
              <Button size="small" variant="transparent" onClick={() => setSelectedId(null)}>
                Close detail
              </Button>
            </div>
            <DetailGrid>
              <DetailItem label="Created by">{selected.createdBy ?? "-"}</DetailItem>
              <DetailItem label="Created at">{formatDateTime(selected.createdAt)}</DetailItem>
              <DetailItem label="Reference">{selected.reference}</DetailItem>
              <DetailItem label="Purchase order">#{selected.purchaseId}</DetailItem>
            </DetailGrid>
            <StatRow>
              <StatCard label="Base value" value={inr(selected.totals.baseValueMinor)} />
              <StatCard label="Charges total" value={inr(selected.totals.chargesTotalMinor)} />
              <StatCard label="Allocated" value={inr(selected.totals.allocatedMinor)} tone="success" />
              <StatCard label="Landed value" value={inr(selected.totals.landedValueMinor)} tone="success" />
              <StatCard label="Lines" value={selected.totals.lineCount} />
            </StatRow>

            <div style={{ padding: "0 24px 8px" }}>
              <Text size="small" weight="plus" className="mb-2">
                Line allocation
              </Text>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>SKU</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Qty</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Base unit price</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Base value</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Weight / unit</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Weight total</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Allocated</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Landed value</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Landed unit cost</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {selected.lines.map((line) => (
                    <Table.Row key={line.sku}>
                      <Table.Cell>
                        <code>{line.sku}</code>
                      </Table.Cell>
                      <Table.Cell className="text-right">{qty(line.quantity)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(line.baseUnitPriceMinor)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(line.baseValueMinor)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(line.weightPerUnit)}</Table.Cell>
                      <Table.Cell className="text-right">{qty(line.weightTotal)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(line.allocatedMinor)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(line.landedValueMinor)}</Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(line.landedUnitCostMinor)}</Text>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>

            <div style={{ padding: "14px 24px 4px" }}>
              <Text size="small" weight="plus" className="mb-2">
                Charge allocations
              </Text>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Charge</Table.HeaderCell>
                    <Table.HeaderCell>Basis</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                    <Table.HeaderCell>Per-SKU allocation</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {selected.charges.map((charge, index) => (
                    <Table.Row key={index}>
                      <Table.Cell>
                        <Text weight="plus">{charge.name}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <StatusBadge color="grey">{charge.allocation}</StatusBadge>
                      </Table.Cell>
                      <Table.Cell className="text-right">{inr(charge.amountMinor)}</Table.Cell>
                      <Table.Cell>
                        {charge.allocations
                          .map((allocation) => `${allocation.sku}: ${inr(allocation.amountMinor)}`)
                          .join(" · ")}
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>

            <div style={{ padding: "14px 24px 4px" }}>
              <Text size="small" weight="plus" className="mb-2">
                GL true-up (capitalise charges)
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Submits a journal voucher request (maker-checker) to Dr inventory / Cr contra for the
                charges total {inr(selected.totals.chargesTotalMinor)}. The contra account must come
                from the company chart (e.g. landed-cost clearing or expense). Nothing posts until a
                different finance operator approves it on Journal vouchers.
              </Text>
            </div>
            {glMessage ? (
              <Notice tone={glMessage.tone} onDismiss={() => setGlMessage(null)}>
                {glMessage.text}
              </Notice>
            ) : null}
            {cannot("finance.configure") ? (
              <Notice tone="warning">
                Your account lacks finance.configure; the GL true-up voucher request button is disabled.
              </Notice>
            ) : null}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end", padding: "0 24px 14px" }}>
              <FieldBlock label="Inventory account (Dr)" width={150}>
                <Input value={inventoryAccount} onChange={(event) => setInventoryAccount(event.target.value)} placeholder="1100" />
              </FieldBlock>
              <FieldBlock label="Contra account (Cr)" width={160}>
                <Input value={contraAccount} onChange={(event) => setContraAccount(event.target.value)} placeholder="e.g. 5000 / clearing" />
              </FieldBlock>
              <Button
                size="small"
                variant="secondary"
                disabled={glBusy || !can("finance.configure")}
                onClick={() => void requestGlTrueUp()}
              >
                {glBusy ? "Submitting..." : "Submit GL true-up voucher request"}
              </Button>
            </div>
          </div>
        ) : null}
      </Container>
    </SingleColumnPage>
  );
}
