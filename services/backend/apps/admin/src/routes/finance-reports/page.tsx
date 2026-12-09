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
import { useState } from "react";

declare const __BACKEND_URL__: string;

type Row = {
  code: string;
  name: string;
  class: string;
  debitMinor: number;
  creditMinor: number;
  balanceMinor: number;
};

type BalanceRow = {
  code: string;
  name: string;
  class: string;
  balanceMinor: number;
};

type Reports = {
  trialBalance: {
    companyName: string;
    period: string;
    rows: Row[];
    totalDebitMinor: number;
    totalCreditMinor: number;
    differenceMinor: number;
    balanced: boolean;
  };
  profitLoss: {
    incomeMinor: number;
    expensesMinor: number;
    netMinor: number;
    incomeRows: Row[];
    expenseRows: Row[];
  };
  balanceSheet: {
    asOf: string;
    assetRows: BalanceRow[];
    liabilityRows: BalanceRow[];
    equityRows: BalanceRow[];
    priorEarningsMinor: number;
    periodProfitMinor: number;
    totalAssetsMinor: number;
    totalLiabilitiesMinor: number;
    totalEquityMinor: number;
    differenceMinor: number;
    balanced: boolean;
  };
  cashFlow: {
    openingCashMinor: number;
    closingCashMinor: number;
    netChangeMinor: number;
    rows: {
      category: "operating" | "investing" | "financing";
      inflowMinor: number;
      outflowMinor: number;
      netMinor: number;
    }[];
    reconciled: boolean;
  };
};

export const config: RouteConfig = {
  label: "Financial reports",
  icon: ChartBar,
  rank: 14,
  nested: "/payouts",
};

const backend = __BACKEND_URL__.replace(/\/$/, "");
const currentPeriod = new Date().toISOString().slice(0, 7);

async function fetchReports(period: string, company: string): Promise<Reports> {
  const query = new URLSearchParams({ period, company });
  const response = await fetch(
    `${backend}/admin/buildkart/finance/reports/financials?${query}`,
    { credentials: "include" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `Reports failed (${response.status}).`);
  }
  return (await response.json()) as Reports;
}

const money = (minor: number) =>
  `₹${(minor / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

export default function FinancialReportsPage() {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(currentPeriod);
  const [company, setCompany] = useState("BazarBee India");
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [exportError, setExportError] = useState("");
  const reports = useQuery({
    queryKey: ["buildkart", "financial-reports", period, company],
    queryFn: () => fetchReports(period, company),
    refetchInterval: 60_000,
  });
  const data = reports.data;
  const balanceRows = data
    ? [
      ...data.balanceSheet.assetRows.map((row) => ({ ...row, group: "Assets" })),
      ...data.balanceSheet.liabilityRows.map((row) => ({ ...row, group: "Liabilities" })),
      ...data.balanceSheet.equityRows.map((row) => ({ ...row, group: "Equity" })),
      {
        code: "",
        name: "Prior-period earnings",
        class: "equity",
        balanceMinor: data.balanceSheet.priorEarningsMinor,
        group: "Equity",
      },
      {
        code: "",
        name: "Profit for the period",
        class: "equity",
        balanceMinor: data.balanceSheet.periodProfitMinor,
        group: "Equity",
      },
    ]
    : [];

  const download = async (format: "xlsx" | "pdf") => {
    setExporting(format);
    setExportError("");
    try {
      const query = new URLSearchParams({ period, company, format });
      const response = await fetch(
        `${backend}/admin/buildkart/finance/reports/financials/export?${query}`,
        { credentials: "include" },
      );
      if (!response.ok) {
        const body = (await response.json().catch(() => ({}))) as {
          message?: string;
        };
        throw new Error(body.message ?? `Export failed (${response.status}).`);
      }
      const blob = await response.blob();
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement("a");
      anchor.href = url;
      anchor.download = `financial-reports-${period}.${format}`;
      anchor.click();
      URL.revokeObjectURL(url);
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setExporting(null);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Financial reports</Heading>
              <StatusBadge color="blue">Tryton GL</StatusBadge>
              {data ? (
                <StatusBadge color={data.trialBalance.balanced ? "green" : "red"}>
                  {data.trialBalance.balanced ? "balanced" : "out of balance"}
                </StatusBadge>
              ) : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Trial Balance, Profit &amp; Loss, Balance Sheet and direct Cash Flow from
              posted Tryton move lines. Account classes follow the 1–5 Indian chart
              ranges.
            </Text>
          </div>
          <div className="flex items-end gap-2">
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Period
              </Text>
              <Input
                className="w-28"
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Company
              </Text>
              <Input
                className="w-44"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
              />
            </div>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({
                  queryKey: ["buildkart", "financial-reports"],
                })
              }
            >
              Refresh
            </Button>
            <Button
              size="small"
              variant="secondary"
              isLoading={exporting === "xlsx"}
              onClick={() => download("xlsx")}
            >
              XLSX
            </Button>
            <Button
              size="small"
              variant="secondary"
              isLoading={exporting === "pdf"}
              onClick={() => download("pdf")}
            >
              PDF
            </Button>
          </div>
        </div>

        {exportError ? (
          <Text size="small" className="px-6 py-3 text-ui-fg-error">
            {exportError}
          </Text>
        ) : null}

        {data ? (
          <div
            style={{
              display: "flex",
              flexWrap: "wrap",
              gap: 12,
              padding: "16px 24px",
            }}
          >
            {[
              ["TB debit", data.trialBalance.totalDebitMinor],
              ["TB credit", data.trialBalance.totalCreditMinor],
              ["TB difference", data.trialBalance.differenceMinor],
              ["Income", data.profitLoss.incomeMinor],
              ["Expenses", data.profitLoss.expensesMinor],
              ["Net profit", data.profitLoss.netMinor],
              ["Assets", data.balanceSheet.totalAssetsMinor],
              [
                "Liabilities + equity",
                data.balanceSheet.totalLiabilitiesMinor + data.balanceSheet.totalEquityMinor,
              ],
              ["Closing cash", data.cashFlow.closingCashMinor],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                style={{
                  minWidth: 145,
                  flex: "1 1 145px",
                  border: "1px solid #e5e7eb",
                  borderRadius: 8,
                  padding: "10px 12px",
                  background: "#ffffff",
                }}
              >
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {label}
                </Text>
                <Text size="large" weight="plus">
                  {money(Number(value))}
                </Text>
              </div>
            ))}
          </div>
        ) : null}

        {reports.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading financial reports…
          </Text>
        ) : reports.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            {(reports.error as Error).message}
          </Text>
        ) : (data?.trialBalance.rows.length ?? 0) === 0 ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            No posted moves for {period}.
          </Text>
        ) : (
          <>
            <div className="px-6 py-4">
              <Text size="small" weight="plus">
                Trial Balance
              </Text>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Code</Table.HeaderCell>
                    <Table.HeaderCell>Account</Table.HeaderCell>
                    <Table.HeaderCell>Class</Table.HeaderCell>
                    <Table.HeaderCell>Debit</Table.HeaderCell>
                    <Table.HeaderCell>Credit</Table.HeaderCell>
                    <Table.HeaderCell>Balance</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data?.trialBalance.rows.map((row) => (
                    <Table.Row key={row.code}>
                      <Table.Cell>{row.code}</Table.Cell>
                      <Table.Cell>{row.name}</Table.Cell>
                      <Table.Cell>{row.class}</Table.Cell>
                      <Table.Cell>{money(row.debitMinor)}</Table.Cell>
                      <Table.Cell>{money(row.creditMinor)}</Table.Cell>
                      <Table.Cell>{money(row.balanceMinor)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>

            <div className="px-6 py-4">
              <Text size="small" weight="plus">
                Profit & Loss
              </Text>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Code</Table.HeaderCell>
                    <Table.HeaderCell>Account</Table.HeaderCell>
                    <Table.HeaderCell>Class</Table.HeaderCell>
                    <Table.HeaderCell>Amount</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {[...(data?.profitLoss.incomeRows ?? []), ...(data?.profitLoss.expenseRows ?? [])]
                    .map((row) => (
                      <Table.Row key={`pl-${row.code}`}>
                        <Table.Cell>{row.code}</Table.Cell>
                        <Table.Cell>{row.name}</Table.Cell>
                        <Table.Cell>{row.class}</Table.Cell>
                        <Table.Cell>
                          {money(
                            row.class === "income"
                              ? row.creditMinor - row.debitMinor
                              : row.debitMinor - row.creditMinor,
                          )}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                </Table.Body>
              </Table>
            </div>

            <div className="px-6 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <Text size="small" weight="plus">
                  Balance Sheet
                </Text>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  as of {data?.balanceSheet.asOf}
                </Text>
                <StatusBadge color={data?.balanceSheet.balanced ? "green" : "red"}>
                  {data?.balanceSheet.balanced ? "balanced" : "out of balance"}
                </StatusBadge>
              </div>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Group</Table.HeaderCell>
                    <Table.HeaderCell>Code</Table.HeaderCell>
                    <Table.HeaderCell>Account</Table.HeaderCell>
                    <Table.HeaderCell>Balance</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {balanceRows.map((row, index) => (
                    <Table.Row key={`bs-${row.code}-${index}`}>
                      <Table.Cell>{row.group}</Table.Cell>
                      <Table.Cell>{row.code}</Table.Cell>
                      <Table.Cell>{row.name}</Table.Cell>
                      <Table.Cell>{money(row.balanceMinor)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
            <div className="flex flex-wrap gap-6 px-6 py-4">
              <Text size="small">
                Assets {money(data?.balanceSheet.totalAssetsMinor ?? 0)}
              </Text>
              <Text size="small">
                Liabilities {money(data?.balanceSheet.totalLiabilitiesMinor ?? 0)}
              </Text>
              <Text size="small">
                Equity {money(data?.balanceSheet.totalEquityMinor ?? 0)}
              </Text>
              <Text size="small" className="text-ui-fg-subtle">
                Difference {money(data?.balanceSheet.differenceMinor ?? 0)}
              </Text>
            </div>

            <div className="px-6 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <Text size="small" weight="plus">
                  Cash Flow
                </Text>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  direct method
                </Text>
                <StatusBadge color={data?.cashFlow.reconciled ? "green" : "red"}>
                  {data?.cashFlow.reconciled ? "reconciled" : "not reconciled"}
                </StatusBadge>
              </div>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Activity</Table.HeaderCell>
                    <Table.HeaderCell>Inflow</Table.HeaderCell>
                    <Table.HeaderCell>Outflow</Table.HeaderCell>
                    <Table.HeaderCell>Net</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {(data?.cashFlow.rows ?? []).map((row) => (
                    <Table.Row key={`cf-${row.category}`}>
                      <Table.Cell>{row.category}</Table.Cell>
                      <Table.Cell>{money(row.inflowMinor)}</Table.Cell>
                      <Table.Cell>{money(row.outflowMinor)}</Table.Cell>
                      <Table.Cell>{money(row.netMinor)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
            <div className="flex flex-wrap gap-6 px-6 py-4">
              <Text size="small">
                Opening cash {money(data?.cashFlow.openingCashMinor ?? 0)}
              </Text>
              <Text size="small">
                Net change {money(data?.cashFlow.netChangeMinor ?? 0)}
              </Text>
              <Text size="small">
                Closing cash {money(data?.cashFlow.closingCashMinor ?? 0)}
              </Text>
            </div>
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
