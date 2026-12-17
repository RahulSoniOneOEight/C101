import { ArchiveBox } from "@medusajs/icons";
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
import { erpFetch, inr } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";

type RfqLine = {
  lineNo: number;
  sku: string;
  quantity: number;
  targetUnitPrice: string | null;
  targetUnitPriceMinor: number | null;
};

type Rfq = {
  id: string;
  seq: number;
  number: string;
  title: string;
  notes: string | null;
  requiredBy: string | null;
  status: "open" | "quoted" | "awarded" | "cancelled";
  lines: RfqLine[];
  awardedQuoteId: string | null;
  awardResult: AwardResult | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
};

type QuoteLine = {
  sku: string;
  quantity: number;
  unitPrice: string;
  unitPriceMinor: number;
  lineTotalMinor: number;
};

type RfqQuote = {
  id: string;
  rfqId?: string;
  supplierCode: string;
  supplierName: string | null;
  leadTimeDays: number | null;
  validUntil: string | null;
  notes: string | null;
  lines: QuoteLine[];
  totalMinor: number;
  createdAt?: string | null;
};

type QuoteComparisonRow = {
  quoteId: string;
  supplierCode: string;
  supplierName: string | null;
  totalMinor: number;
  leadTimeDays: number | null;
  validUntil: string | null;
  expired: boolean;
  rank: number;
  isLowestTotal: boolean;
  isRecommended: boolean;
  varianceToBestMinor: number;
  savingsVsTargetMinor: number | null;
  linePrices: Array<{
    sku: string;
    unitPrice: string;
    unitPriceMinor: number;
    lineTotalMinor: number;
    lowestForLine: boolean;
  }>;
};

type RfqComparison = {
  asOf: string;
  quoteCount: number;
  validQuoteCount: number;
  targetTotalMinor: number | null;
  quotes: QuoteComparisonRow[];
  lineBest: Array<{
    sku: string;
    quantity: number;
    lowestUnitPrice: string;
    lowestUnitPriceMinor: number;
    supplierCodes: string[];
    targetUnitPriceMinor: number | null;
  }>;
  bestTotalQuoteId: string | null;
  recommendedQuoteId: string | null;
  recommendedSupplierCode: string | null;
  recommendedTotalMinor: number | null;
  bestSavingsVsTargetMinor: number | null;
  expiredQuoteIds: string[];
};

type RfqListResponse = { items: Rfq[]; count: number };
type RfqDetailResponse = { rfq: Rfq; quotes: RfqQuote[]; comparison: RfqComparison };

type AwardResult = {
  quoteId: string;
  supplierCode: string;
  supplierName: string | null;
  totalMinor: number;
  allowExpiredUsed: boolean;
  awardedAt: string;
  awardedBy: string | null;
  purchases: Array<{
    id: number;
    number: string | null;
    reference: string | null;
    state: string;
    totalAmount: number;
  }>;
};

type RfqLineForm = { sku: string; quantity: string; target: string };

export const config: RouteConfig = {
  label: "RFQs & quotes",
  icon: ArchiveBox,
  rank: 17,
  nested: "/inventory",
};

function priceString(value: string): string | null {
  const trimmed = value.trim();
  if (!/^\d+(\.\d{1,2})?$/.test(trimmed)) return null;
  if (Number(trimmed) <= 0) return null;
  return trimmed;
}

export default function RfqsPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canWrite = can("inventory-adjustment.submit");
  const writeDenied = cannot("inventory-adjustment.submit");
  const [statusFilter, setStatusFilter] = useState("all");
  const [selectedId, setSelectedId] = useState<string | null>(null);

  // Create RFQ
  const [title, setTitle] = useState("");
  const [requiredBy, setRequiredBy] = useState("");
  const [notes, setNotes] = useState("");
  const [rfqLines, setRfqLines] = useState<RfqLineForm[]>([{ sku: "", quantity: "1", target: "" }]);
  const [createBusy, setCreateBusy] = useState(false);
  const [createMessage, setCreateMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );

  // Quote form
  const [quoteSupplier, setQuoteSupplier] = useState("SUP-001");
  const [quoteSupplierName, setQuoteSupplierName] = useState("");
  const [quoteLead, setQuoteLead] = useState("");
  const [quoteValidUntil, setQuoteValidUntil] = useState("");
  const [quoteNotes, setQuoteNotes] = useState("");
  const [quotePrices, setQuotePrices] = useState<Record<string, string>>({});
  const [quoteBusy, setQuoteBusy] = useState(false);
  const [actionError, setActionError] = useState("");
  const [actionMessage, setActionMessage] = useState("");

  // Award state
  const [awardTarget, setAwardTarget] = useState<{ row: QuoteComparisonRow; quote: RfqQuote } | null>(null);
  const [allowExpired, setAllowExpired] = useState(false);
  const [awardBusy, setAwardBusy] = useState(false);

  const list = useQuery({
    queryKey: ["buildkart", "rfqs", statusFilter],
    queryFn: () => {
      const query = new URLSearchParams({ limit: "200" });
      if (statusFilter !== "all") query.set("status", statusFilter);
      return erpFetch<RfqListResponse>(`/admin/buildkart/procurement/rfqs?${query}`);
    },
    refetchInterval: 45_000,
  });

  const detail = useQuery({
    queryKey: ["buildkart", "rfq", selectedId],
    queryFn: () =>
      erpFetch<RfqDetailResponse>(
        `/admin/buildkart/procurement/rfqs/${encodeURIComponent(String(selectedId))}`,
      ),
    enabled: Boolean(selectedId),
  });

  const rfqs = list.data?.items ?? [];
  const rfq = detail.data?.rfq ?? null;
  const quotes = detail.data?.quotes ?? [];
  const comparison = detail.data?.comparison ?? null;

  useEffect(() => {
    if (!rfq) return;
    setQuoteSupplier("SUP-001");
    setQuoteSupplierName("");
    setQuoteLead("");
    setQuoteValidUntil("");
    setQuoteNotes("");
    const initial: Record<string, string> = {};
    for (const line of rfq.lines) initial[line.sku] = "";
    setQuotePrices(initial);
  }, [rfq?.id]);

  const statusCounts = useMemo(() => {
    const result: Record<string, number> = { all: rfqs.length, open: 0, quoted: 0, awarded: 0, cancelled: 0 };
    for (const item of rfqs) result[item.status] = (result[item.status] ?? 0) + 1;
    return result;
  }, [rfqs]);

  const createRfq = async () => {
    setCreateMessage(null);
    const lines: Array<Record<string, unknown>> = [];
    for (let i = 0; i < rfqLines.length; i += 1) {
      const line = rfqLines[i];
      if (!line.sku.trim()) {
        setCreateMessage({ tone: "error", text: `Line ${i + 1}: SKU is required.` });
        return;
      }
      const quantity = Number(line.quantity);
      if (!Number.isInteger(quantity) || quantity <= 0) {
        setCreateMessage({ tone: "error", text: `Line ${i + 1}: quantity must be a positive integer.` });
        return;
      }
      const payloadLine: Record<string, unknown> = { sku: line.sku.trim(), quantity };
      if (line.target.trim()) {
        const price = priceString(line.target);
        if (!price) {
          setCreateMessage({
            tone: "error",
            text: `Line ${i + 1}: target unit price must be a positive price with at most 2 decimals.`,
          });
          return;
        }
        payloadLine.target_unit_price = price;
      }
      lines.push(payloadLine);
    }
    setCreateBusy(true);
    try {
      const body: Record<string, unknown> = { lines };
      if (title.trim()) body.title = title.trim();
      if (requiredBy.trim()) body.required_by = requiredBy.trim();
      if (notes.trim()) body.notes = notes.trim();
      const created = await erpFetch<{ rfq: Rfq }>("/admin/buildkart/procurement/rfqs", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setCreateMessage({
        tone: "success",
        text: `RFQ ${created.rfq.number} created with ${created.rfq.lines.length} line(s) (status ${created.rfq.status}).`,
      });
      setSelectedId(created.rfq.id);
      setRfqLines([{ sku: "", quantity: "1", target: "" }]);
      setTitle("");
      setNotes("");
      setRequiredBy("");
      setActionError("");
      setActionMessage("");
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "rfqs"] });
    } catch (error) {
      setCreateMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setCreateBusy(false);
    }
  };

  const submitQuote = async () => {
    if (!rfq) return;
    setActionError("");
    setActionMessage("");
    if (!quoteSupplier.trim()) {
      setActionError("Supplier code is required.");
      return;
    }
    const lines: Array<{ sku: string; unit_price: string }> = [];
    for (const line of rfq.lines) {
      const price = priceString(quotePrices[line.sku] ?? "");
      if (!price) {
        setActionError(`Enter a positive unit price (up to 2 decimals) for ${line.sku}.`);
        return;
      }
      lines.push({ sku: line.sku, unit_price: price });
    }
    setQuoteBusy(true);
    try {
      const body: Record<string, unknown> = {
        supplier_code: quoteSupplier.trim(),
        lines,
      };
      if (quoteSupplierName.trim()) body.supplier_name = quoteSupplierName.trim();
      if (quoteLead.trim()) body.lead_time_days = Number(quoteLead.trim());
      if (quoteValidUntil.trim()) body.valid_until = quoteValidUntil.trim();
      if (quoteNotes.trim()) body.notes = quoteNotes.trim();
      const response = await erpFetch<{
        quote: RfqQuote;
        created: boolean;
        comparison: RfqComparison;
      }>(`/admin/buildkart/procurement/rfqs/${rfq.id}/quotes`, {
        method: "POST",
        body: JSON.stringify(body),
      });
      setActionMessage(
        `Quote from ${response.quote.supplierCode} ${response.created ? "recorded" : "updated"}: total ${inr(response.quote.totalMinor)}${response.quote.leadTimeDays !== null ? `, lead ${response.quote.leadTimeDays}d` : ""}. Recommended supplier: ${response.comparison.recommendedSupplierCode ?? "none"} (${response.comparison.recommendedTotalMinor !== null ? inr(response.comparison.recommendedTotalMinor) : "-"}).`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "rfq", rfq.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "rfqs"] }),
      ]);
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setQuoteBusy(false);
    }
  };

  const awardQuote = async () => {
    if (!rfq || !awardTarget) return;
    setAwardBusy(true);
    setActionError("");
    setActionMessage("");
    try {
      const response = await erpFetch<{ rfq: Rfq; award: AwardResult }>(
        `/admin/buildkart/procurement/rfqs/${rfq.id}/award`,
        {
          method: "POST",
          body: JSON.stringify({
            quote_id: awardTarget.quote.id,
            ...(allowExpired ? { allow_expired: true } : {}),
          }),
        },
      );
      const purchases = response.award.purchases ?? [];
      setActionMessage(
        `Awarded ${rfq.number} to ${response.award.supplierCode} (${inr(response.award.totalMinor)}). Created PO(s): ${purchases
          .map((purchase) => `#${purchase.id} ${purchase.number ?? ""} (${purchase.reference ?? "no ref"}, ${purchase.state})`)
          .join("; ")}.`,
      );
      await Promise.all([
        queryClient.invalidateQueries({ queryKey: ["buildkart", "rfq", rfq.id] }),
        queryClient.invalidateQueries({ queryKey: ["buildkart", "rfqs"] }),
      ]);
    } catch (error) {
      setActionError((error as Error).message);
    } finally {
      setAwardBusy(false);
      setAwardTarget(null);
      setAllowExpired(false);
    }
  };

  const quoteById = (quoteId: string) => quotes.find((quote) => quote.id === quoteId) ?? null;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">RFQs &amp; quotes</Heading>
              <StatusBadge color="blue">Compare · award → PO</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Request quotes from suppliers, compare totals, lead times and line prices, then award
              the winning quote to create one Tryton purchase order per RFQ line.
            </Text>
          </div>
          <Button
            size="small"
            variant="secondary"
            onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "rfqs"] })}
          >
            Refresh
          </Button>
        </div>

        <PermissionNotice show={writeDenied} permissions={["inventory-adjustment.submit"]} />
        {/* Create RFQ */}
        <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
          <Text size="small" weight="plus">
            New request for quotation
          </Text>
          {createMessage ? (
            <Notice tone={createMessage.tone} onDismiss={() => setCreateMessage(null)}>
              {createMessage.text}
            </Notice>
          ) : null}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
            <FieldBlock label="Title" width={240}>
              <Input value={title} onChange={(event) => setTitle(event.target.value)} placeholder="December capacitors restock" />
            </FieldBlock>
            <FieldBlock label="Required by (optional)" width={150}>
              <Input value={requiredBy} onChange={(event) => setRequiredBy(event.target.value)} placeholder="YYYY-MM-DD" />
            </FieldBlock>
            <FieldBlock label="Notes (optional)" width={260}>
              <Input value={notes} onChange={(event) => setNotes(event.target.value)} placeholder="Delivery terms, quality requirements" />
            </FieldBlock>
          </div>
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>SKU</Table.HeaderCell>
                  <Table.HeaderCell>Quantity</Table.HeaderCell>
                  <Table.HeaderCell>Target unit price (INR, optional)</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rfqLines.map((line, index) => (
                  <Table.Row key={index}>
                    <Table.Cell>
                      <Input
                        value={line.sku}
                        onChange={(event) =>
                          setRfqLines((current) =>
                            current.map((item, i) => (i === index ? { ...item, sku: event.target.value } : item)),
                          )
                        }
                        placeholder="EPCOS-2-5-MFD"
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <Input
                        className="w-24"
                        value={line.quantity}
                        onChange={(event) =>
                          setRfqLines((current) =>
                            current.map((item, i) =>
                              i === index ? { ...item, quantity: event.target.value } : item,
                            ),
                          )
                        }
                        placeholder="10"
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <Input
                        className="w-36"
                        value={line.target}
                        onChange={(event) =>
                          setRfqLines((current) =>
                            current.map((item, i) =>
                              i === index ? { ...item, target: event.target.value } : item,
                            ),
                          )
                        }
                        placeholder="100.00"
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <Button
                        size="small"
                        variant="transparent"
                        disabled={rfqLines.length <= 1}
                        onClick={() => setRfqLines((current) => current.filter((_, i) => i !== index))}
                      >
                        Remove
                      </Button>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
          <div style={{ display: "flex", gap: 8 }}>
            <Button
              size="small"
              variant="secondary"
              onClick={() => setRfqLines((current) => [...current, { sku: "", quantity: "1", target: "" }])}
            >
              Add line
            </Button>
            <Button size="small" variant="primary" onClick={createRfq} disabled={createBusy || !canWrite}>
              {createBusy ? "Creating..." : "Create RFQ"}
            </Button>
          </div>
        </div>

        {/* List + filter */}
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
              ["quoted", "Quoted"],
              ["awarded", "Awarded"],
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
            Loading RFQs...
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
        ) : rfqs.length === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No RFQs yet. Create one above with the SKUs and quantities you want quoted.
            </Text>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>RFQ</Table.HeaderCell>
                  <Table.HeaderCell>Title</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell className="text-right">Lines</Table.HeaderCell>
                  <Table.HeaderCell>Required by</Table.HeaderCell>
                  <Table.HeaderCell>Awarded to</Table.HeaderCell>
                  <Table.HeaderCell>Created</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {rfqs.map((item) => (
                  <Table.Row
                    key={item.id}
                    style={{
                      cursor: "pointer",
                      background: item.id === selectedId ? "#f8fafc" : undefined,
                    }}
                    onClick={() => {
                      setSelectedId(item.id);
                      setActionError("");
                      setActionMessage("");
                    }}
                  >
                    <Table.Cell>
                      <Text weight="plus">{item.number}</Text>
                    </Table.Cell>
                    <Table.Cell>{item.title}</Table.Cell>
                    <Table.Cell>
                      <StatusPill status={item.status} />
                    </Table.Cell>
                    <Table.Cell className="text-right">{item.lines.length}</Table.Cell>
                    <Table.Cell>{item.requiredBy ?? "-"}</Table.Cell>
                    <Table.Cell>
                      {item.awardResult
                        ? `${item.awardResult.supplierCode} · ${inr(item.awardResult.totalMinor)}`
                        : "-"}
                    </Table.Cell>
                    <Table.Cell>{formatDateTime(item.createdAt)}</Table.Cell>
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
                Loading RFQ...
              </Text>
            ) : detail.isError ? (
              <Notice tone="error">{(detail.error as Error).message}</Notice>
            ) : rfq && comparison ? (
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
                      {rfq.number}
                    </Text>
                    <Text size="small">{rfq.title}</Text>
                    <StatusPill status={rfq.status} />
                    <StatusBadge color="grey">as of {comparison.asOf}</StatusBadge>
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
                  <DetailItem label="Required by">{rfq.requiredBy ?? "-"}</DetailItem>
                  <DetailItem label="Created by">{rfq.createdBy ?? "-"}</DetailItem>
                  <DetailItem label="Created at">{formatDateTime(rfq.createdAt)}</DetailItem>
                  <DetailItem label="Notes">{rfq.notes ?? "-"}</DetailItem>
                  <DetailItem label="Target total">
                    {comparison.targetTotalMinor !== null ? inr(comparison.targetTotalMinor) : "-"}
                  </DetailItem>
                  <DetailItem label="Best savings vs target">
                    {comparison.bestSavingsVsTargetMinor !== null
                      ? inr(comparison.bestSavingsVsTargetMinor)
                      : "-"}
                  </DetailItem>
                </DetailGrid>

                {rfq.awardResult ? (
                  <Notice tone="success">
                    Awarded to {rfq.awardResult.supplierCode}
                    {rfq.awardResult.supplierName ? ` (${rfq.awardResult.supplierName})` : ""} ·{" "}
                    {inr(rfq.awardResult.totalMinor)} · {formatDateTime(rfq.awardResult.awardedAt)} by{" "}
                    {rfq.awardResult.awardedBy ?? "-"}. Purchase orders:{" "}
                    {(rfq.awardResult.purchases ?? [])
                      .map(
                        (purchase) =>
                          `#${purchase.id} ${purchase.number ?? ""} (${purchase.reference ?? "no ref"}, ${purchase.state}, ${inr(purchase.totalAmount)})`,
                      )
                      .join("; ") || "none"}
                    {rfq.awardResult.allowExpiredUsed ? " · expired quote override was used" : ""}
                  </Notice>
                ) : null}

                <StatRow>
                  <StatCard label="Quotes received" value={comparison.quoteCount} />
                  <StatCard label="Valid quotes" value={comparison.validQuoteCount} />
                  <StatCard
                    label="Recommended"
                    value={comparison.recommendedSupplierCode ?? "-"}
                    hint={
                      comparison.recommendedTotalMinor !== null
                        ? inr(comparison.recommendedTotalMinor)
                        : undefined
                    }
                  />
                  <StatCard
                    label="Expired quotes"
                    value={comparison.expiredQuoteIds.length}
                    tone={comparison.expiredQuoteIds.length > 0 ? "warning" : "default"}
                  />
                  <StatCard
                    label="Target total"
                    value={comparison.targetTotalMinor !== null ? inr(comparison.targetTotalMinor) : "-"}
                  />
                </StatRow>

                {/* Awarded status / add quote */}
                {rfq.status === "awarded" || rfq.status === "cancelled" ? (
                  <div style={{ padding: "0 24px 12px" }}>
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      This RFQ is {rfq.status}; quotes and awards are closed.
                    </Text>
                  </div>
                ) : (
                  <div style={{ padding: "12px 24px", display: "flex", flexDirection: "column", gap: 10 }}>
                    <Text size="small" weight="plus">
                      Add / update supplier quote
                    </Text>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                      <FieldBlock label="Supplier code" width={140}>
                        <Input
                          value={quoteSupplier}
                          onChange={(event) => setQuoteSupplier(event.target.value)}
                          placeholder="SUP-001"
                        />
                      </FieldBlock>
                      <FieldBlock label="Supplier name (optional)" width={170}>
                        <Input
                          value={quoteSupplierName}
                          onChange={(event) => setQuoteSupplierName(event.target.value)}
                          placeholder="Supplier name"
                        />
                      </FieldBlock>
                      <FieldBlock label="Lead time (days)" width={110}>
                        <Input
                          value={quoteLead}
                          onChange={(event) => setQuoteLead(event.target.value)}
                          placeholder="3"
                        />
                      </FieldBlock>
                      <FieldBlock label="Valid until" width={140}>
                        <Input
                          value={quoteValidUntil}
                          onChange={(event) => setQuoteValidUntil(event.target.value)}
                          placeholder="YYYY-MM-DD"
                        />
                      </FieldBlock>
                      <FieldBlock label="Notes (optional)" width={220}>
                        <Input
                          value={quoteNotes}
                          onChange={(event) => setQuoteNotes(event.target.value)}
                          placeholder="Freight included"
                        />
                      </FieldBlock>
                    </div>
                    <div className="overflow-x-auto">
                      <Table>
                        <Table.Header>
                          <Table.Row>
                            <Table.HeaderCell>RFQ SKU</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Quantity</Table.HeaderCell>
                            <Table.HeaderCell>Target unit price</Table.HeaderCell>
                            <Table.HeaderCell>Quoted unit price (INR)</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Line total</Table.HeaderCell>
                          </Table.Row>
                        </Table.Header>
                        <Table.Body>
                          {rfq.lines.map((line) => {
                            const price = priceString(quotePrices[line.sku] ?? "");
                            const lineTotal =
                              price && Number.isFinite(Number(price))
                                ? Math.round(line.quantity * Number(price) * 100)
                                : null;
                            return (
                              <Table.Row key={line.sku}>
                                <Table.Cell>
                                  <code>{line.sku}</code>
                                </Table.Cell>
                                <Table.Cell className="text-right">{qty(line.quantity)}</Table.Cell>
                                <Table.Cell>
                                  {line.targetUnitPrice !== null ? inr(line.targetUnitPriceMinor ?? 0) : "-"}
                                </Table.Cell>
                                <Table.Cell>
                                  <Input
                                    className="w-32"
                                    value={quotePrices[line.sku] ?? ""}
                                    onChange={(event) =>
                                      setQuotePrices((current) => ({
                                        ...current,
                                        [line.sku]: event.target.value,
                                      }))
                                    }
                                    placeholder="100.00"
                                  />
                                </Table.Cell>
                                <Table.Cell className="text-right">
                                  {lineTotal !== null ? inr(lineTotal) : "-"}
                                </Table.Cell>
                              </Table.Row>
                            );
                          })}
                        </Table.Body>
                      </Table>
                    </div>
                    <div>
                      <Button size="small" variant="primary" onClick={submitQuote} disabled={quoteBusy || !canWrite}>
                        {quoteBusy ? "Saving quote..." : "Save quote"}
                      </Button>
                    </div>
                  </div>
                )}

                {/* Comparison */}
                <div style={{ padding: "12px 24px 6px" }}>
                  <Text size="small" weight="plus">
                    Quote comparison ({comparison.quotes.length})
                  </Text>
                </div>
                {comparison.quotes.length === 0 ? (
                  <div style={{ padding: "0 24px 16px" }}>
                    <Text size="small" className="text-ui-fg-subtle">
                      No quotes yet — add a supplier quote above to populate the comparison.
                    </Text>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell className="text-right">Rank</Table.HeaderCell>
                          <Table.HeaderCell>Supplier</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Vs best</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Savings vs target</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Lead days</Table.HeaderCell>
                          <Table.HeaderCell>Valid until</Table.HeaderCell>
                          <Table.HeaderCell>Line prices</Table.HeaderCell>
                          <Table.HeaderCell />
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {comparison.quotes.map((row) => {
                          const quote = quoteById(row.quoteId);
                          return (
                            <Table.Row key={row.quoteId}>
                              <Table.Cell className="text-right">
                                <Text weight="plus">#{row.rank}</Text>
                              </Table.Cell>
                              <Table.Cell>
                                <div style={{ display: "flex", flexWrap: "wrap", gap: 4, alignItems: "center" }}>
                                  <Text weight="plus">{row.supplierCode}</Text>
                                  {row.isRecommended ? <StatusBadge color="green">recommended</StatusBadge> : null}
                                  {row.isLowestTotal && !row.isRecommended ? (
                                    <StatusBadge color="grey">lowest total</StatusBadge>
                                  ) : null}
                                  {row.expired ? <StatusBadge color="red">expired</StatusBadge> : null}
                                </div>
                                <Text size="xsmall" className="text-ui-fg-subtle">
                                  {row.supplierName ?? "-"} · quote {row.quoteId}
                                </Text>
                              </Table.Cell>
                              <Table.Cell className="text-right">
                                <Text weight="plus">{inr(row.totalMinor)}</Text>
                              </Table.Cell>
                              <Table.Cell className="text-right">
                                {row.varianceToBestMinor > 0 ? `+${inr(row.varianceToBestMinor)}` : inr(0)}
                              </Table.Cell>
                              <Table.Cell className="text-right">
                                {row.savingsVsTargetMinor !== null ? inr(row.savingsVsTargetMinor) : "-"}
                              </Table.Cell>
                              <Table.Cell className="text-right">
                                {row.leadTimeDays !== null ? row.leadTimeDays : "-"}
                              </Table.Cell>
                              <Table.Cell>{row.validUntil ?? "-"}</Table.Cell>
                              <Table.Cell>
                                {row.linePrices
                                  .map((linePrice) => `${linePrice.sku} ${inr(linePrice.unitPriceMinor)}${linePrice.lowestForLine ? " ★" : ""}`)
                                  .join(" · ")}
                              </Table.Cell>
                              <Table.Cell>
                                {quote && rfq.status !== "awarded" && rfq.status !== "cancelled" ? (
                                  <Button
                                    size="small"
                                    variant={row.isRecommended ? "primary" : "secondary"}
                                    disabled={!canWrite}
                                    onClick={() => {
                                      setAwardTarget({ row, quote });
                                      setAllowExpired(false);
                                    }}
                                  >
                                    Award
                                  </Button>
                                ) : null}
                              </Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table>
                  </div>
                )}

                <div style={{ padding: "14px 24px 18px" }}>
                  <Text size="small" weight="plus" className="mb-2">
                    RFQ lines
                  </Text>
                  <div className="overflow-x-auto">
                    <Table>
                      <Table.Header>
                        <Table.Row>
                          <Table.HeaderCell className="text-right">#</Table.HeaderCell>
                          <Table.HeaderCell>SKU</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Quantity</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Target unit price</Table.HeaderCell>
                          <Table.HeaderCell className="text-right">Line best</Table.HeaderCell>
                        </Table.Row>
                      </Table.Header>
                      <Table.Body>
                        {rfq.lines.map((line) => {
                          const best = comparison.lineBest.find((entry) => entry.sku === line.sku);
                          return (
                            <Table.Row key={line.sku}>
                              <Table.Cell className="text-right">{line.lineNo}</Table.Cell>
                              <Table.Cell>
                                <code>{line.sku}</code>
                              </Table.Cell>
                              <Table.Cell className="text-right">{qty(line.quantity)}</Table.Cell>
                              <Table.Cell className="text-right">
                                {line.targetUnitPriceMinor !== null ? inr(line.targetUnitPriceMinor) : "-"}
                              </Table.Cell>
                              <Table.Cell className="text-right">
                                {best && best.supplierCodes.length > 0
                                  ? `${inr(best.lowestUnitPriceMinor)} (${best.supplierCodes.join(", ")})`
                                  : "-"}
                              </Table.Cell>
                            </Table.Row>
                          );
                        })}
                      </Table.Body>
                    </Table>
                  </div>
                </div>
              </>
            ) : null}
          </div>
        ) : null}
      </Container>

      <ConfirmModal
        open={awardTarget !== null}
        title={`Award ${rfq?.number ?? "RFQ"} to ${awardTarget?.row.supplierCode ?? ""}?`}
        confirmLabel="Award & create POs"
        busy={awardBusy}
        onCancel={() => {
          setAwardTarget(null);
          setAllowExpired(false);
        }}
        onConfirm={() => void awardQuote()}
      >
        {rfq && awardTarget ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
            <div>
              Winner: <strong>{awardTarget.row.supplierCode}</strong>
              {awardTarget.row.supplierName ? ` (${awardTarget.row.supplierName})` : ""} · total{" "}
              <strong>{inr(awardTarget.row.totalMinor)}</strong>
              {awardTarget.row.leadTimeDays !== null ? ` · lead ${awardTarget.row.leadTimeDays} days` : ""}.
            </div>
            <div>
              {rfq.lines.length} Tryton purchase order(s) will be created (references{" "}
              {rfq.lines.map((_, index) => `${rfq.number}-L${index + 1}`).join(", ")}) in waiting state:
            </div>
            <ul style={{ paddingLeft: 18, listStyle: "disc" }}>
              {awardTarget.quote.lines.map((line) => (
                <li key={line.sku}>
                  <code>{line.sku}</code> — {qty(line.quantity)} × {inr(line.unitPriceMinor)} ={" "}
                  {inr(line.lineTotalMinor)}
                </li>
              ))}
            </ul>
            {awardTarget.row.expired ? (
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
                <Checkbox checked={allowExpired} onCheckedChange={(checked) => setAllowExpired(checked === true)} />
                This quote is expired (valid until {awardTarget.row.validUntil ?? "-"}) — allow award
                with expired quote override
              </label>
            ) : null}
            <Text size="xsmall" className="text-ui-fg-subtle">
              Awarding is final for this RFQ; quotes can no longer be added afterwards.
            </Text>
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
