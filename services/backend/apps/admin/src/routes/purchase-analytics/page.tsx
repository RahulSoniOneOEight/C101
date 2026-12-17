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
import { useState } from "react";
import {
  DetailGrid,
  DetailItem,
  FieldBlock,
  StatCard,
  StatRow,
  StatusPill,
  bps,
  qty,
} from "../../components/erp-ui";
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";

type PurchaseRegisterRow = {
  invoiceId: number;
  invoiceNumber: string | null;
  invoiceDate: string;
  supplyType: "B2B" | "B2C";
  supplierCode: string;
  supplierName: string | null;
  state: string;
  taxableMinor: number;
  taxMinor: number;
  totalMinor: number;
  paidMinor: number;
  outstandingMinor: number;
  dueDate: string | null;
  purchaseOrderIds: number[];
  purchaseOrderNumbers: string[];
  grnNumbers: string[];
  receivedQty: number;
  acceptedQty: number;
  rejectedQty: number;
};

type PurchaseRegister = {
  from: string | null;
  to: string | null;
  supplierCode: string | null;
  includeDraft: boolean;
  rows: PurchaseRegisterRow[];
  totals: {
    billCount: number;
    taxableMinor: number;
    taxMinor: number;
    totalMinor: number;
    paidMinor: number;
    outstandingMinor: number;
  };
  byMonth: Array<{
    month: string;
    billCount: number;
    taxableMinor: number;
    taxMinor: number;
    totalMinor: number;
  }>;
};

type PriceTrend = {
  sku: string;
  productName: string;
  entries: Array<{
    orderId: number;
    orderNumber: string | null;
    date: string;
    quantity: number;
    unitPrice: string;
    unitPriceMinor: number;
  }>;
  latestUnitPriceMinor: number;
  averageUnitPriceMinor: number;
  changeBps: number | null;
  direction: "up" | "down" | "flat";
};

type VendorScorecard = {
  supplierCode: string;
  supplierName: string | null;
  asOf: string;
  defaultLeadDays: number;
  orders: {
    total: number;
    received: number;
    open: number;
    byState: Record<string, number>;
    totalValueMinor: number;
  };
  receipts: {
    grnCount: number;
    receivedQty: number;
    acceptedQty: number;
    rejectedQty: number;
    rejectionRateBps: number;
    onTimeCount: number;
    lateCount: number;
    onTimeRateBps: number | null;
    averageReceiptDelayDays: number | null;
    averageLeadTimeDays: number | null;
  };
  bills: {
    count: number;
    totalMinor: number;
    paidMinor: number;
    outstandingMinor: number;
    openCount: number;
  };
  payments: {
    paidCount: number;
    paidTotalMinor: number;
    onTimeCount: number;
    lateCount: number;
    onTimeRateBps: number | null;
    averageDelayDays: number | null;
    advanceCount: number;
    advanceTotalMinor: number;
  };
  priceTrend: PriceTrend[];
  flags: string[];
};

export const config: RouteConfig = {
  label: "Purchase analytics",
  icon: ChartBar,
  rank: 25,
  nested: "/payouts",
};

function days(value: number | null | undefined): string {
  if (value === null || value === undefined) return "-";
  return `${value.toFixed(1)} d`;
}

export default function PurchaseAnalyticsPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"register" | "scorecard">("register");

  // Register filters
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [supplierFilter, setSupplierFilter] = useState("");
  const [includeDraft, setIncludeDraft] = useState(false);

  // Scorecard filters
  const [scoreSupplier, setScoreSupplier] = useState("");
  const [scoreAsOf, setScoreAsOf] = useState(todayIso());
  const [leadDays, setLeadDays] = useState("0");

  const register = useQuery({
    queryKey: ["buildkart", "purchase-register", from, to, supplierFilter, includeDraft],
    queryFn: () => {
      const query = new URLSearchParams();
      if (from.trim()) query.set("from", from.trim());
      if (to.trim()) query.set("to", to.trim());
      if (supplierFilter.trim()) query.set("supplier_code", supplierFilter.trim());
      if (includeDraft) query.set("include_draft", "true");
      return erpFetch<{ register: PurchaseRegister }>(
        `/admin/buildkart/finance/reports/purchase-register${query.toString() ? `?${query}` : ""}`,
      );
    },
    enabled: tab === "register",
  });

  const scorecard = useQuery({
    queryKey: ["buildkart", "vendor-scorecard", scoreSupplier, scoreAsOf, leadDays],
    queryFn: () => {
      const query = new URLSearchParams({ as_of: scoreAsOf, default_lead_days: leadDays || "0" });
      if (scoreSupplier.trim()) query.set("supplier_code", scoreSupplier.trim());
      return erpFetch<{ as_of: string; default_lead_days: number; suppliers: VendorScorecard[] }>(
        `/admin/buildkart/finance/reports/vendor-scorecard?${query}`,
      );
    },
    enabled: tab === "scorecard",
  });

  const data = register.data?.register ?? null;
  const rows = data?.rows ?? [];
  const suppliers = scorecard.data?.suppliers ?? [];

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Purchase analytics</Heading>
              <StatusBadge color="blue">Register + vendor scorecard</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Bill-wise purchase register linked to purchase orders and GRNs, and per-supplier
              scorecards covering delivery, QC rejection, payment behaviour and price trends.
            </Text>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
            <Button
              size="small"
              variant={tab === "register" ? "primary" : "secondary"}
              onClick={() => setTab("register")}
            >
              Purchase register
            </Button>
            <Button
              size="small"
              variant={tab === "scorecard" ? "primary" : "secondary"}
              onClick={() => setTab("scorecard")}
            >
              Vendor scorecard
            </Button>
            <Button
              size="small"
              variant="secondary"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "purchase-register"] })}
            >
              Refresh
            </Button>
          </div>
        </div>

        {tab === "register" ? (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                alignItems: "flex-end",
                padding: "14px 24px",
              }}
            >
              <FieldBlock label="From" width={140}>
                <Input value={from} onChange={(event) => setFrom(event.target.value)} placeholder="YYYY-MM-DD" />
              </FieldBlock>
              <FieldBlock label="To" width={140}>
                <Input value={to} onChange={(event) => setTo(event.target.value)} placeholder="YYYY-MM-DD" />
              </FieldBlock>
              <FieldBlock label="Supplier code" width={150}>
                <Input
                  value={supplierFilter}
                  onChange={(event) => setSupplierFilter(event.target.value)}
                  placeholder="SUP-001"
                />
              </FieldBlock>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, paddingBottom: 8 }}>
                <Checkbox
                  checked={includeDraft}
                  onCheckedChange={(checked) => setIncludeDraft(checked === true)}
                />
                Include draft bills
              </label>
            </div>

            {register.isPending ? (
              <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                Loading purchase register...
              </Text>
            ) : register.isError ? (
              <div className="flex items-center gap-3 px-6 py-6">
                <Text size="small" className="text-ui-fg-error">
                  {(register.error as Error).message}
                </Text>
                <Button size="small" variant="secondary" onClick={() => register.refetch()}>
                  Retry
                </Button>
              </div>
            ) : data ? (
              <>
                <StatRow>
                  <StatCard label="Bills" value={data.totals.billCount} />
                  <StatCard label="Taxable value" value={inr(data.totals.taxableMinor)} />
                  <StatCard label="Tax" value={inr(data.totals.taxMinor)} />
                  <StatCard label="Total" value={inr(data.totals.totalMinor)} />
                  <StatCard label="Paid" value={inr(data.totals.paidMinor)} tone="success" />
                  <StatCard
                    label="Outstanding"
                    value={inr(data.totals.outstandingMinor)}
                    tone={data.totals.outstandingMinor > 0 ? "warning" : "default"}
                  />
                </StatRow>

                {rows.length === 0 ? (
                  <div className="px-6 py-8">
                    <Text size="small" className="text-ui-fg-subtle">
                      No purchase bills match the filters. Post a vendor bill from the Goods receipts
                      screen to populate the register.
                    </Text>
                  </div>
                ) : (
                  <>
                    <div className="overflow-x-auto">
                      <Table>
                        <Table.Header>
                          <Table.Row>
                            <Table.HeaderCell>Invoice</Table.HeaderCell>
                            <Table.HeaderCell>Supplier</Table.HeaderCell>
                            <Table.HeaderCell>State</Table.HeaderCell>
                            <Table.HeaderCell>PO / GRN refs</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Received / accepted / rejected</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Taxable</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Tax</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Paid</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Outstanding</Table.HeaderCell>
                            <Table.HeaderCell>Due</Table.HeaderCell>
                          </Table.Row>
                        </Table.Header>
                        <Table.Body>
                          {rows.map((row) => (
                            <Table.Row key={row.invoiceId}>
                              <Table.Cell>
                                <Text weight="plus">{row.invoiceNumber ?? `#${row.invoiceId}`}</Text>
                                <Text size="xsmall" className="text-ui-fg-subtle">
                                  {row.invoiceDate} · {row.supplyType}
                                </Text>
                              </Table.Cell>
                              <Table.Cell>
                                {row.supplierCode}
                                <Text size="xsmall" className="text-ui-fg-subtle">
                                  {row.supplierName ?? "-"}
                                </Text>
                              </Table.Cell>
                              <Table.Cell>
                                <StatusPill status={row.state} />
                              </Table.Cell>
                              <Table.Cell>
                                PO:{" "}
                                {row.purchaseOrderIds.length
                                  ? row.purchaseOrderIds
                                      .map(
                                        (id, index) =>
                                          `#${id}${row.purchaseOrderNumbers[index] ? ` (${row.purchaseOrderNumbers[index]})` : ""}`,
                                      )
                                      .join(", ")
                                  : "-"}
                                <Text size="xsmall" className="text-ui-fg-subtle">
                                  GRN: {row.grnNumbers.length ? row.grnNumbers.join(", ") : "-"}
                                </Text>
                              </Table.Cell>
                              <Table.Cell className="text-right">
                                {qty(row.receivedQty)} / {qty(row.acceptedQty)} / {qty(row.rejectedQty)}
                              </Table.Cell>
                              <Table.Cell className="text-right">{inr(row.taxableMinor)}</Table.Cell>
                              <Table.Cell className="text-right">{inr(row.taxMinor)}</Table.Cell>
                              <Table.Cell className="text-right">
                                <Text weight="plus">{inr(row.totalMinor)}</Text>
                              </Table.Cell>
                              <Table.Cell className="text-right">{inr(row.paidMinor)}</Table.Cell>
                              <Table.Cell className="text-right">{inr(row.outstandingMinor)}</Table.Cell>
                              <Table.Cell>{row.dueDate ?? "-"}</Table.Cell>
                            </Table.Row>
                          ))}
                        </Table.Body>
                      </Table>
                    </div>

                    {data.byMonth.length > 0 ? (
                      <div style={{ padding: "16px 24px 18px" }}>
                        <Text size="small" weight="plus" className="mb-2">
                          Monthly totals
                        </Text>
                        <Table>
                          <Table.Header>
                            <Table.Row>
                              <Table.HeaderCell>Month</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Bills</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Taxable</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Tax</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {data.byMonth.map((month) => (
                              <Table.Row key={month.month}>
                                <Table.Cell>
                                  <Text weight="plus">{month.month}</Text>
                                </Table.Cell>
                                <Table.Cell className="text-right">{month.billCount}</Table.Cell>
                                <Table.Cell className="text-right">{inr(month.taxableMinor)}</Table.Cell>
                                <Table.Cell className="text-right">{inr(month.taxMinor)}</Table.Cell>
                                <Table.Cell className="text-right">{inr(month.totalMinor)}</Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table>
                      </div>
                    ) : null}
                  </>
                )}
              </>
            ) : null}
          </>
        ) : (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                alignItems: "flex-end",
                padding: "14px 24px",
              }}
            >
              <FieldBlock label="Supplier code (optional)" width={150}>
                <Input
                  value={scoreSupplier}
                  onChange={(event) => setScoreSupplier(event.target.value)}
                  placeholder="SUP-001"
                />
              </FieldBlock>
              <FieldBlock label="As of" width={140}>
                <Input value={scoreAsOf} onChange={(event) => setScoreAsOf(event.target.value)} />
              </FieldBlock>
              <FieldBlock label="Default lead days" width={130}>
                <Input value={leadDays} onChange={(event) => setLeadDays(event.target.value)} placeholder="0" />
              </FieldBlock>
              <Button
                size="small"
                variant="secondary"
                onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "vendor-scorecard"] })}
              >
                Refresh scorecard
              </Button>
            </div>

            {scorecard.isPending ? (
              <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                Building vendor scorecard...
              </Text>
            ) : scorecard.isError ? (
              <div className="flex items-center gap-3 px-6 py-6">
                <Text size="small" className="text-ui-fg-error">
                  {(scorecard.error as Error).message}
                </Text>
                <Button size="small" variant="secondary" onClick={() => scorecard.refetch()}>
                  Retry
                </Button>
              </div>
            ) : suppliers.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No suppliers with procurement data as of {scoreAsOf}.
                </Text>
              </div>
            ) : (
              suppliers.map((vendor) => (
                <div key={vendor.supplierCode} style={{ borderBottom: "1px solid #e5e7eb", paddingBottom: 8 }}>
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
                      {vendor.supplierCode}
                    </Text>
                    <Text size="small">{vendor.supplierName ?? ""}</Text>
                    <StatusBadge color="grey">as of {vendor.asOf}</StatusBadge>
                    <StatusBadge color="grey">default lead {vendor.defaultLeadDays}d</StatusBadge>
                    {(vendor.flags ?? []).map((flag) => (
                      <StatusBadge key={flag} color="orange">
                        {flag.replace(/_/g, " ")}
                      </StatusBadge>
                    ))}
                  </div>
                  <StatRow>
                    <StatCard
                      label="Orders"
                      value={vendor.orders.total}
                      hint={`${vendor.orders.received} received · ${vendor.orders.open} open · ${inr(vendor.orders.totalValueMinor)}`}
                    />
                    <StatCard
                      label="Rejection rate"
                      value={bps(vendor.receipts.rejectionRateBps)}
                      hint={`${qty(vendor.receipts.rejectedQty)} of ${qty(vendor.receipts.receivedQty)} rejected · ${vendor.receipts.grnCount} GRN(s)`}
                      tone={vendor.receipts.rejectionRateBps > 0 ? "warning" : "success"}
                    />
                    <StatCard
                      label="On-time receipts"
                      value={bps(vendor.receipts.onTimeRateBps)}
                      hint={`${vendor.receipts.onTimeCount} on time · ${vendor.receipts.lateCount} late · avg lead ${days(vendor.receipts.averageLeadTimeDays)}`}
                    />
                    <StatCard
                      label="Bills"
                      value={vendor.bills.count}
                      hint={`${inr(vendor.bills.outstandingMinor)} outstanding of ${inr(vendor.bills.totalMinor)} · ${vendor.bills.openCount} open`}
                      tone={vendor.bills.outstandingMinor > 0 ? "warning" : "success"}
                    />
                    <StatCard
                      label="Payments"
                      value={vendor.payments.paidCount}
                      hint={`${inr(vendor.payments.paidTotalMinor)} paid · on-time ${bps(vendor.payments.onTimeRateBps)} · avg delay ${days(vendor.payments.averageDelayDays)}`}
                    />
                    <StatCard
                      label="Advances"
                      value={vendor.payments.advanceCount}
                      hint={inr(vendor.payments.advanceTotalMinor)}
                    />
                  </StatRow>
                  <DetailGrid>
                    <DetailItem label="Order states">
                      {Object.entries(vendor.orders.byState)
                        .map(([state, count]) => `${state}: ${count}`)
                        .join(" · ") || "-"}
                    </DetailItem>
                    <DetailItem label="Receipts">
                      received {qty(vendor.receipts.receivedQty)} · accepted {qty(vendor.receipts.acceptedQty)} ·
                      rejected {qty(vendor.receipts.rejectedQty)}
                    </DetailItem>
                    <DetailItem label="Avg receipt delay (days)">
                      {days(vendor.receipts.averageReceiptDelayDays)}
                    </DetailItem>
                    <DetailItem label="Bills paid / total">
                      {inr(vendor.bills.paidMinor)} / {inr(vendor.bills.totalMinor)}
                    </DetailItem>
                  </DetailGrid>

                  {vendor.priceTrend.length === 0 ? (
                    <div style={{ padding: "4px 24px 14px" }}>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        No purchase price history yet for this supplier.
                      </Text>
                    </div>
                  ) : (
                    <div className="overflow-x-auto" style={{ paddingBottom: 8 }}>
                      <Table>
                        <Table.Header>
                          <Table.Row>
                            <Table.HeaderCell>SKU / product</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Latest price</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Average price</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Change</Table.HeaderCell>
                            <Table.HeaderCell>Direction</Table.HeaderCell>
                            <Table.HeaderCell>Price history</Table.HeaderCell>
                          </Table.Row>
                        </Table.Header>
                        <Table.Body>
                          {vendor.priceTrend.map((trend) => (
                            <Table.Row key={trend.sku}>
                              <Table.Cell>
                                <Text weight="plus">
                                  <code>{trend.sku}</code>
                                </Text>
                                <Text size="xsmall" className="text-ui-fg-subtle">
                                  {trend.productName}
                                </Text>
                              </Table.Cell>
                              <Table.Cell className="text-right">{inr(trend.latestUnitPriceMinor)}</Table.Cell>
                              <Table.Cell className="text-right">{inr(trend.averageUnitPriceMinor)}</Table.Cell>
                              <Table.Cell className="text-right">
                                {trend.changeBps !== null ? `${(trend.changeBps / 100).toFixed(2)}%` : "-"}
                              </Table.Cell>
                              <Table.Cell>
                                <StatusBadge
                                  color={
                                    trend.direction === "up" ? "red" : trend.direction === "down" ? "green" : "grey"
                                  }
                                >
                                  {trend.direction}
                                </StatusBadge>
                              </Table.Cell>
                              <Table.Cell>
                                {trend.entries
                                  .map(
                                    (entry) =>
                                      `${entry.date}: ${qty(entry.quantity)} @ ${inr(entry.unitPriceMinor)}${entry.orderNumber ? ` (PO ${entry.orderNumber})` : ` (PO #${entry.orderId})`}`,
                                  )
                                  .join(" · ")}
                              </Table.Cell>
                            </Table.Row>
                          ))}
                        </Table.Body>
                      </Table>
                    </div>
                  )}
                </div>
              ))
            )}
            {scorecard.data && suppliers.length > 0 ? (
              <div style={{ padding: "12px 24px" }}>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Rates are shown as percentages derived from basis points. On-time receipts compare
                  GRN dates with PO delivery dates or the supplier lead time; payments compare payment
                  dates with bill due dates.
                </Text>
              </div>
            ) : null}
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
