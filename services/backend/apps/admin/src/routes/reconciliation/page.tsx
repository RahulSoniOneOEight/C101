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
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CopyableId, TestDataBanner } from "../../components/admin-primitives";
import {
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  StatCard,
  StatRow,
  StatusPill,
  formatDateTime,
} from "../../components/erp-ui";
import { erpFetch, inr } from "../../lib/erp-finance";

type Row = {
  sellerId: string;
  seller_name?: string | null;
  adminDuesMinor: number;
  trytonDuesMinor: number;
  duesDifferenceMinor: number;
  adminReceiptsMinor: number;
  trytonReceiptsMinor: number;
  receiptsDifferenceMinor: number;
  status: "matched" | "exception";
};

type Reconciliation = {
  companyName: string;
  period: string;
  rows: Row[];
  adminDuesTotalMinor: number;
  trytonDuesTotalMinor: number;
  adminReceiptsTotalMinor: number;
  trytonReceiptsTotalMinor: number;
  unexplainedDifferenceMinor: number;
  test_data?: boolean;
};

type CheckRun = {
  at: string;
  period: string;
  company: string;
  rows: number;
  exceptions: number;
  differenceMinor: number;
};

export const config: RouteConfig = {
  label: "Reconciliation",
  icon: ChartBar,
  rank: 13,
  nested: "/payouts",
};

const currentPeriod = new Date().toISOString().slice(0, 7);

export default function ReconciliationPage() {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(currentPeriod);
  const [company, setCompany] = useState("BazarBee India");
  const [filter, setFilter] = useState<"all" | "exception" | "matched">("all");
  const [search, setSearch] = useState("");
  const [selectedSellerId, setSelectedSellerId] = useState<string | null>(null);
  const [runs, setRuns] = useState<CheckRun[]>([]);

  const reconciliation = useQuery({
    queryKey: ["buildkart", "reconciliation", period, company],
    queryFn: () => {
      const query = new URLSearchParams({ period, company });
      return erpFetch<Reconciliation>(`/admin/buildkart/finance/reconciliation/cod?${query}`);
    },
    refetchInterval: 30_000,
  });
  const data = reconciliation.data;

  const totalDifference = useMemo(
    () =>
      data
        ? Math.abs(data.adminDuesTotalMinor - data.trytonDuesTotalMinor) +
          Math.abs(data.adminReceiptsTotalMinor - data.trytonReceiptsTotalMinor)
        : 0,
    [data],
  );

  useEffect(() => {
    if (!data) return;
    const exceptions = data.rows.filter((row) => row.status === "exception").length;
    setRuns((current) => {
      const latest = current[0];
      if (
        latest &&
        latest.period === data.period &&
        latest.company === data.companyName &&
        latest.differenceMinor === totalDifference &&
        latest.exceptions === exceptions &&
        latest.rows === data.rows.length
      ) {
        return current;
      }
      return [
        {
          at: new Date().toISOString(),
          period: data.period,
          company: data.companyName,
          rows: data.rows.length,
          exceptions,
          differenceMinor: totalDifference,
        },
        ...current,
      ].slice(0, 12);
    });
  }, [data, totalDifference]);

  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    return (data?.rows ?? []).filter((row) => {
      if (filter === "exception" && row.status !== "exception") return false;
      if (filter === "matched" && row.status !== "matched") return false;
      if (!term) return true;
      return `${row.sellerId} ${row.seller_name ?? ""}`.toLowerCase().includes(term);
    });
  }, [data, filter, search]);

  const matchedCount = (data?.rows ?? []).filter((row) => row.status === "matched").length;
  const exceptionCount = (data?.rows ?? []).filter((row) => row.status === "exception").length;
  const selected = (data?.rows ?? []).find((row) => row.sellerId === selectedSellerId) ?? null;

  const exportCsv = () => {
    if (!data) return;
    const lines = [
      "seller_id,seller_name,admin_dues_minor,ledger_dues_minor,dues_difference_minor,admin_receipts_minor,ledger_receipts_minor,receipts_difference_minor,status",
      ...data.rows.map((row) =>
        [
          row.sellerId,
          JSON.stringify(row.seller_name ?? ""),
          row.adminDuesMinor,
          row.trytonDuesMinor,
          row.duesDifferenceMinor,
          row.adminReceiptsMinor,
          row.trytonReceiptsMinor,
          row.receiptsDifferenceMinor,
          row.status,
        ].join(","),
      ),
    ];
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `cod-reconciliation-${data.companyName.replace(/\s+/g, "-")}-${data.period}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">COD reconciliation</Heading>
              <StatusBadge color="blue">Admin COD ledger vs posted ledger</StatusBadge>
              {data ? (
                <StatusBadge color={totalDifference === 0 ? "green" : "red"}>
                  {totalDifference === 0 ? "matched" : "exceptions"}
                </StatusBadge>
              ) : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Compares the admin COD dues and receipts ledger with posted ledger journals per
              seller for a period. Unexplained difference should be zero before closing a period.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FieldBlock label="Period">
              <Input className="w-28" value={period} onChange={(event) => setPeriod(event.target.value)} placeholder="YYYY-MM" />
            </FieldBlock>
            <FieldBlock label="Company">
              <Input
                className="w-44"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
                list="cod-rec-companies"
              />
            </FieldBlock>
            <datalist id="cod-rec-companies">
              <option value="BazarBee India" />
              <option value="BazarBee Trading" />
            </datalist>
            <Button
              size="small"
              variant="secondary"
              onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "reconciliation"] })}
            >
              Refresh
            </Button>
            <Button size="small" variant="secondary" disabled={!data} onClick={exportCsv}>
              Export CSV
            </Button>
          </div>
        </div>
        <TestDataBanner visible={Boolean(data?.test_data)}>
          This reconciliation view is running against simulated accounting data.
        </TestDataBanner>

        {data ? (
          <StatRow>
            <StatCard label="Admin COD dues" value={inr(data.adminDuesTotalMinor)} />
            <StatCard label="Posted ledger dues" value={inr(data.trytonDuesTotalMinor)} />
            <StatCard label="Admin COD receipts" value={inr(data.adminReceiptsTotalMinor)} />
            <StatCard label="Posted ledger receipts" value={inr(data.trytonReceiptsTotalMinor)} />
            <StatCard
              label="Unexplained difference"
              value={inr(totalDifference)}
              tone={totalDifference === 0 ? "success" : "danger"}
              hint={data.unexplainedDifferenceMinor !== undefined ? `reported ${inr(data.unexplainedDifferenceMinor)}` : undefined}
            />
            <StatCard label="Matched sellers" value={matchedCount} tone="success" />
            <StatCard label="Exception sellers" value={exceptionCount} tone={exceptionCount > 0 ? "danger" : "default"} />
          </StatRow>
        ) : null}

        {reconciliation.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading reconciliation...
          </Text>
        ) : reconciliation.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(reconciliation.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => reconciliation.refetch()}>
              Retry
            </Button>
          </div>
        ) : (data?.rows.length ?? 0) === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No admin COD dues for {company} in {period}.
            </Text>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
              <Link to="/cod" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                COD collections
              </Link>
              <Link to="/settlement-statements" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Settlement statements
              </Link>
            </div>
          </div>
        ) : (
          <>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "12px 24px" }}>
              {(
                [
                  ["all", `All (${data?.rows.length ?? 0})`],
                  ["exception", `Exceptions (${exceptionCount})`],
                  ["matched", `Matched (${matchedCount})`],
                ] as Array<[typeof filter, string]>
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="small"
                  variant={filter === value ? "primary" : "secondary"}
                  onClick={() => setFilter(value)}
                >
                  {label}
                </Button>
              ))}
              <Input
                className="w-56"
                value={search}
                onChange={(event) => setSearch(event.target.value)}
                placeholder="Search seller id or name"
              />
            </div>

            {rows.length === 0 ? (
              <div style={{ padding: "0 24px 16px" }}>
                <Text size="small" className="text-ui-fg-subtle">
                  No sellers match this filter.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table aria-label="COD reconciliation">
                  <caption className="sr-only">COD reconciliation</caption>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Seller</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Admin dues</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Ledger dues</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Dues Δ</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Admin receipts</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Ledger receipts</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Receipts Δ</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rows.map((row) => (
                      <Table.Row
                        key={row.sellerId}
                        style={{
                          cursor: "pointer",
                          background: row.sellerId === selectedSellerId ? "#f8fafc" : undefined,
                        }}
                        onClick={() => setSelectedSellerId(row.sellerId === selectedSellerId ? null : row.sellerId)}
                      >
                        <Table.Cell className="min-w-[180px]">
                          <Text weight="plus">{row.seller_name ?? "Seller account"}</Text>
                          <div className="mt-1">
                            <CopyableId value={row.sellerId} label="seller ID" />
                          </div>
                        </Table.Cell>
                        <Table.Cell className="text-right">{inr(row.adminDuesMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.trytonDuesMinor)}</Table.Cell>
                        <Table.Cell className="text-right">
                          <Text weight="plus" className={row.duesDifferenceMinor !== 0 ? "text-ui-fg-error" : undefined}>
                            {inr(row.duesDifferenceMinor)}
                          </Text>
                        </Table.Cell>
                        <Table.Cell className="text-right">{inr(row.adminReceiptsMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.trytonReceiptsMinor)}</Table.Cell>
                        <Table.Cell className="text-right">
                          <Text weight="plus" className={row.receiptsDifferenceMinor !== 0 ? "text-ui-fg-error" : undefined}>
                            {inr(row.receiptsDifferenceMinor)}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusPill status={row.status} />
                        </Table.Cell>
                        <Table.Cell>
                          <Button size="small" variant={row.status === "exception" ? "primary" : "secondary"}>
                            {row.status === "exception" ? "Resolve" : "Details"}
                          </Button>
                        </Table.Cell>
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
                    {selected.seller_name ?? "Seller account"}
                  </Text>
                  <StatusPill status={selected.status} />
                  <Button size="small" variant="transparent" onClick={() => setSelectedSellerId(null)}>
                    Close
                  </Button>
                </div>
                <DetailGrid>
                  <DetailItem label="Seller id">{selected.sellerId}</DetailItem>
                  <DetailItem label="Dues difference">
                    {inr(selected.duesDifferenceMinor)} (admin {inr(selected.adminDuesMinor)} vs ledger{" "}
                    {inr(selected.trytonDuesMinor)})
                  </DetailItem>
                  <DetailItem label="Receipts difference">
                    {inr(selected.receiptsDifferenceMinor)} (admin {inr(selected.adminReceiptsMinor)} vs ledger{" "}
                    {inr(selected.trytonReceiptsMinor)})
                  </DetailItem>
                  <DetailItem label="Period / company">
                    {data?.period} · {data?.companyName}
                  </DetailItem>
                </DetailGrid>
                {selected.status === "exception" ? (
                  <div style={{ display: "flex", flexDirection: "column", gap: 8 }}>
                    <Notice tone="warning">
                      Resolution path: check the posting outbox for failed COD postings and retry;
                      if the admin ledger is wrong, correct the COD collection / settlement statement;
                      then re-run this reconciliation. Posting fixes are made on the linked screens —
                      this view never writes ledger entries.
                    </Notice>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                      <Link to="/outbox-tax-config" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                        Open outbox monitor (retry failed postings)
                      </Link>
                      <Link to="/cod" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                        Open COD collections
                      </Link>
                      <Link to="/settlement-statements" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                        Open settlement statements
                      </Link>
                      <Button
                        size="small"
                        variant="secondary"
                        onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "reconciliation"] })}
                      >
                        Re-check difference
                      </Button>
                    </div>
                  </div>
                ) : (
                  <Text size="small" className="text-ui-fg-subtle">
                    Admin and posted ledger agree for this seller in {data?.period}; nothing to resolve.
                  </Text>
                )}
              </div>
            ) : null}

            <div style={{ padding: "12px 24px 18px" }}>
              <Text size="small" weight="plus">
                Reconciliation checks ({runs.length})
              </Text>
              <ul style={{ fontSize: 12, marginTop: 6, display: "flex", flexDirection: "column", gap: 2 }}>
                {runs.map((run, index) => (
                  <li key={index}>
                    {formatDateTime(run.at)} · {run.company} · {run.period} · {run.rows} seller(s) ·{" "}
                    {run.exceptions} exception(s) · difference {inr(run.differenceMinor)}
                  </li>
                ))}
              </ul>
            </div>
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
