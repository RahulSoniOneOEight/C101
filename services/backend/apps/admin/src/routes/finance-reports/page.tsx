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
import { Link } from "react-router-dom";
import {
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  StatCard,
  StatRow,
  formatDateTime,
} from "../../components/erp-ui";
import { erpDownload, erpFetch, inr } from "../../lib/erp-finance";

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

type LedgerLine = {
  lineId: number;
  moveId: number;
  moveNumber: string | null;
  date: string;
  journalCode: string;
  journalName: string;
  accountCode: string;
  partyCode: string | null;
  partyName: string | null;
  description: string | null;
  reference: string | null;
  debitMinor: number;
  creditMinor: number;
  runningMinor: number;
};

type AccountLedger = {
  account: { code: string; name: string };
  company: string;
  from: string;
  to: string;
  openingMinor: number;
  lines: LedgerLine[];
  totals: {
    debitMinor: number;
    creditMinor: number;
    closingMinor: number;
    count: number;
  };
};

type MoveDetail = {
  moveId: number;
  number: string | null;
  date: string;
  state: string;
  journalCode: string;
  journalName: string;
  description: string | null;
  reference: string | null;
  lines: Array<{
    lineId: number;
    accountCode: string;
    accountName: string;
    partyCode: string | null;
    partyName: string | null;
    description: string | null;
    debitMinor: number;
    creditMinor: number;
  }>;
  totals: { debitMinor: number; creditMinor: number; balanced: boolean };
};

export const config: RouteConfig = {
  label: "Financial reports",
  icon: ChartBar,
  rank: 14,
  nested: "/payouts",
};

const currentPeriod = new Date().toISOString().slice(0, 7);

function deltaHint(current: number, previous: number | null, label: string): string | undefined {
  if (previous === null) return undefined;
  const delta = current - previous;
  return `vs ${label}: ${delta >= 0 ? "+" : ""}${inr(delta)}`;
}

function signedMinor(value: number): string {
  return `${value >= 0 ? "+" : ""}${inr(value)}`;
}

export default function FinancialReportsPage() {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(currentPeriod);
  const [comparePeriod, setComparePeriod] = useState("");
  const [company, setCompany] = useState("BazarBee India");
  const [exporting, setExporting] = useState<"xlsx" | "pdf" | null>(null);
  const [exportError, setExportError] = useState("");
  const [ledgerAccount, setLedgerAccount] = useState<string | null>(null);
  const [ledgerInput, setLedgerInput] = useState("");
  const [voucherMoveId, setVoucherMoveId] = useState<number | null>(null);

  const reports = useQuery({
    queryKey: ["buildkart", "financial-reports", period, company],
    queryFn: () => {
      const query = new URLSearchParams({ period, company });
      return erpFetch<Reports>(`/admin/buildkart/finance/reports/financials?${query}`);
    },
    refetchInterval: 60_000,
  });

  const compareValid = /^\d{4}-\d{2}$/.test(comparePeriod.trim()) && comparePeriod.trim() !== period;
  const compare = useQuery({
    queryKey: ["buildkart", "financial-reports", comparePeriod.trim(), company],
    queryFn: () => {
      const query = new URLSearchParams({ period: comparePeriod.trim(), company });
      return erpFetch<Reports>(`/admin/buildkart/finance/reports/financials?${query}`);
    },
    enabled: compareValid,
  });

  const ledger = useQuery({
    queryKey: ["buildkart", "account-ledger", ledgerAccount, period, company],
    queryFn: () => {
      const query = new URLSearchParams({
        account: ledgerAccount ?? "",
        period,
        company,
      });
      return erpFetch<{ ledger: AccountLedger; accountType: string | null }>(
        `/admin/buildkart/finance/reports/ledger?${query}`,
      );
    },
    enabled: Boolean(ledgerAccount),
  });

  const voucher = useQuery({
    queryKey: ["buildkart", "finance-move", voucherMoveId, company],
    queryFn: () =>
      erpFetch<{ voucher: MoveDetail }>(
        `/admin/buildkart/finance/moves/${voucherMoveId}?company=${encodeURIComponent(company)}`,
      ),
    enabled: voucherMoveId !== null,
  });

  const data = reports.data;
  const prior = compareValid ? compare.data ?? null : null;

  const balanceRows = useMemo(
    () =>
      data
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
        : [],
    [data],
  );

  const incomeRows = data?.profitLoss.incomeRows ?? [];
  const expenseRows = data?.profitLoss.expenseRows ?? [];

  const download = async (format: "xlsx" | "pdf") => {
    setExporting(format);
    setExportError("");
    try {
      const query = new URLSearchParams({ period, company, format });
      await erpDownload(
        `/admin/buildkart/finance/reports/financials/export?${query}`,
        `financial-reports-${period}.${format}`,
      );
    } catch (error) {
      setExportError((error as Error).message);
    } finally {
      setExporting(null);
    }
  };

  const openAccount = (code: string) => {
    setLedgerAccount(code);
    setLedgerInput(code);
    setVoucherMoveId(null);
  };

  const ledgerData = ledger.data?.ledger ?? null;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Financial reports</Heading>
              {data ? (
                <StatusBadge color={data.trialBalance.balanced ? "green" : "red"}>
                  {data.trialBalance.balanced ? "balanced" : "out of balance"}
                </StatusBadge>
              ) : null}
              <StatusBadge color="grey">Posted ledger · Indian chart 1-5</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Trial balance, profit &amp; loss, balance sheet and direct cash flow built from posted
              ledger moves. Click any trial balance or P&amp;L row to drill down into the account
              ledger and from there into each voucher.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FieldBlock label="Period">
              <Input className="w-28" value={period} onChange={(event) => setPeriod(event.target.value)} placeholder="YYYY-MM" />
            </FieldBlock>
            <FieldBlock label="Compare to (optional)">
              <Input
                className="w-28"
                value={comparePeriod}
                onChange={(event) => setComparePeriod(event.target.value)}
                placeholder="YYYY-MM"
              />
            </FieldBlock>
            <FieldBlock label="Company">
              <Input
                className="w-44"
                value={company}
                onChange={(event) => setCompany(event.target.value)}
                list="finance-report-companies"
              />
            </FieldBlock>
            <datalist id="finance-report-companies">
              <option value="BazarBee India" />
              <option value="BazarBee Trading" />
            </datalist>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({ queryKey: ["buildkart", "financial-reports"] })
              }
            >
              Refresh
            </Button>
            <Button size="small" variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
            <Button size="small" variant="secondary" disabled={exporting !== null} onClick={() => download("xlsx")}>
              {exporting === "xlsx" ? "Exporting..." : "Export XLSX"}
            </Button>
            <Button size="small" variant="secondary" disabled={exporting !== null} onClick={() => download("pdf")}>
              {exporting === "pdf" ? "Exporting..." : "Export PDF"}
            </Button>
          </div>
        </div>

        {exportError ? (
          <Notice tone="error" onDismiss={() => setExportError("")}>
            {exportError}
          </Notice>
        ) : null}
        {compareValid && compare.isError ? (
          <Notice tone="warning">
            Could not load comparison period {comparePeriod}: {(compare.error as Error).message}
          </Notice>
        ) : null}

        {data ? (
          <StatRow>
            <StatCard
              label="Revenue (income)"
              value={inr(data.profitLoss.incomeMinor)}
              hint={deltaHint(data.profitLoss.incomeMinor, prior ? prior.profitLoss.incomeMinor : null, comparePeriod)}
            />
            <StatCard
              label="Expenses"
              value={inr(data.profitLoss.expensesMinor)}
              hint={deltaHint(data.profitLoss.expensesMinor, prior ? prior.profitLoss.expensesMinor : null, comparePeriod)}
            />
            <StatCard
              label="Net profit"
              value={inr(data.profitLoss.netMinor)}
              tone={data.profitLoss.netMinor >= 0 ? "success" : "danger"}
              hint={deltaHint(data.profitLoss.netMinor, prior ? prior.profitLoss.netMinor : null, comparePeriod)}
            />
            <StatCard
              label="Closing cash"
              value={inr(data.cashFlow.closingCashMinor)}
              hint={deltaHint(data.cashFlow.closingCashMinor, prior ? prior.cashFlow.closingCashMinor : null, comparePeriod)}
            />
            <StatCard
              label="Assets"
              value={inr(data.balanceSheet.totalAssetsMinor)}
              hint={`as of ${data.balanceSheet.asOf}`}
            />
            <StatCard
              label="Liabilities + equity"
              value={inr(data.balanceSheet.totalLiabilitiesMinor + data.balanceSheet.totalEquityMinor)}
              tone={data.balanceSheet.balanced ? "success" : "danger"}
              hint={data.balanceSheet.balanced ? "balanced" : `difference ${inr(data.balanceSheet.differenceMinor)}`}
            />
            <StatCard
              label="TB debit / credit"
              value={inr(data.trialBalance.totalDebitMinor)}
              hint={`credit ${inr(data.trialBalance.totalCreditMinor)} · difference ${inr(data.trialBalance.differenceMinor)}`}
              tone={data.trialBalance.balanced ? "success" : "danger"}
            />
          </StatRow>
        ) : null}

        {reports.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading financial reports...
          </Text>
        ) : reports.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(reports.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => reports.refetch()}>
              Retry
            </Button>
          </div>
        ) : (data?.trialBalance.rows.length ?? 0) === 0 ? (
          <div className="px-6 py-8">
            <Text size="small" className="text-ui-fg-subtle">
              No posted moves for {company} in {period}. Profit &amp; loss and the balance sheet
              stay empty until opening balances and the first postings exist.
            </Text>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10, marginTop: 10 }}>
              <Link to="/outbox-tax-config" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Outbox monitor &amp; drain
              </Link>
              <Link to="/journal-vouchers" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Submit a journal voucher
              </Link>
              <Link to="/goods-receipts" className="text-ui-fg-interactive" style={{ fontSize: 13 }}>
                Post a vendor bill (Goods receipts)
              </Link>
            </div>
          </div>
        ) : (
          <>
            {/* Trial Balance */}
            <div className="px-6 py-4">
              <Text size="small" weight="plus">
                Trial Balance
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Click an account row to drill into its ledger for {period}.
              </Text>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Code</Table.HeaderCell>
                    <Table.HeaderCell>Account</Table.HeaderCell>
                    <Table.HeaderCell>Class</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Debit</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Credit</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Balance</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data?.trialBalance.rows.map((row) => (
                    <Table.Row
                      key={row.code}
                      style={{
                        cursor: "pointer",
                        background: ledgerAccount === row.code ? "#f8fafc" : undefined,
                      }}
                      onClick={() => openAccount(row.code)}
                    >
                      <Table.Cell>
                        <code>{row.code}</code>
                      </Table.Cell>
                      <Table.Cell>{row.name}</Table.Cell>
                      <Table.Cell>{row.class}</Table.Cell>
                      <Table.Cell className="text-right">{inr(row.debitMinor)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(row.creditMinor)}</Table.Cell>
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(row.balanceMinor)}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Button size="small" variant="secondary">
                          Ledger
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                  <Table.Row>
                    <Table.Cell />
                    <Table.Cell>
                      <Text weight="plus">Total</Text>
                    </Table.Cell>
                    <Table.Cell />
                    <Table.Cell className="text-right">
                      <Text weight="plus">{inr(data?.trialBalance.totalDebitMinor ?? 0)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{inr(data?.trialBalance.totalCreditMinor ?? 0)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      {inr(data?.trialBalance.differenceMinor ?? 0)}
                    </Table.Cell>
                    <Table.Cell />
                  </Table.Row>
                </Table.Body>
              </Table>
            </div>

            {/* Account ledger drill-down */}
            <div style={{ padding: "14px 24px 8px", display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
              <FieldBlock label="Open ledger for account code" width={220}>
                <Input
                  value={ledgerInput}
                  onChange={(event) => setLedgerInput(event.target.value)}
                  placeholder="e.g. 5040"
                  onKeyDown={(event) => {
                    if (event.key === "Enter" && ledgerInput.trim()) openAccount(ledgerInput.trim());
                  }}
                />
              </FieldBlock>
              <Button
                size="small"
                variant="secondary"
                disabled={!ledgerInput.trim()}
                onClick={() => openAccount(ledgerInput.trim())}
              >
                Open ledger
              </Button>
              {ledgerAccount ? (
                <Button size="small" variant="transparent" onClick={() => setLedgerAccount(null)}>
                  Close ledger
                </Button>
              ) : null}
            </div>
            {ledgerAccount ? (
              <div style={{ margin: "0 24px 14px", border: "1px solid #e5e7eb", borderRadius: 8 }}>
                {ledger.isPending ? (
                  <Text size="small" className="px-4 py-4 text-ui-fg-subtle">
                    Loading ledger for {ledgerAccount}...
                  </Text>
                ) : ledger.isError ? (
                  <Notice tone="error">{(ledger.error as Error).message}</Notice>
                ) : ledgerData ? (
                  <>
                    <div
                      style={{
                        display: "flex",
                        flexWrap: "wrap",
                        gap: 8,
                        alignItems: "center",
                        padding: "12px 16px 4px",
                      }}
                    >
                      <Text size="large" weight="plus">
                        {ledgerData.account.code} · {ledgerData.account.name}
                      </Text>
                      <StatusBadge color="blue">{ledgerData.company}</StatusBadge>
                      <StatusBadge color="grey">
                        {ledgerData.from} → {ledgerData.to}
                      </StatusBadge>
                      {ledger.data?.accountType ? (
                        <StatusBadge color="grey">{ledger.data.accountType}</StatusBadge>
                      ) : null}
                    </div>
                    <DetailGrid>
                      <DetailItem label="Opening balance">{inr(ledgerData.openingMinor)}</DetailItem>
                      <DetailItem label="Debits">{inr(ledgerData.totals.debitMinor)}</DetailItem>
                      <DetailItem label="Credits">{inr(ledgerData.totals.creditMinor)}</DetailItem>
                      <DetailItem label="Closing balance">
                        <strong>{inr(ledgerData.totals.closingMinor)}</strong>
                      </DetailItem>
                      <DetailItem label="Lines">{ledgerData.totals.count}</DetailItem>
                    </DetailGrid>
                    {ledgerData.lines.length === 0 ? (
                      <div style={{ padding: "4px 16px 14px" }}>
                        <Text size="small" className="text-ui-fg-subtle">
                          No posted lines for this account in {period}.
                        </Text>
                      </div>
                    ) : (
                      <div className="overflow-x-auto">
                        <Table>
                          <Table.Header>
                            <Table.Row>
                              <Table.HeaderCell>Date</Table.HeaderCell>
                              <Table.HeaderCell>Move</Table.HeaderCell>
                              <Table.HeaderCell>Journal</Table.HeaderCell>
                              <Table.HeaderCell>Party</Table.HeaderCell>
                              <Table.HeaderCell>Description</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Debit</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Credit</Table.HeaderCell>
                              <Table.HeaderCell className="text-right">Running</Table.HeaderCell>
                              <Table.HeaderCell />
                            </Table.Row>
                          </Table.Header>
                          <Table.Body>
                            {ledgerData.lines.map((line) => (
                              <Table.Row
                                key={line.lineId}
                                style={{
                                  cursor: "pointer",
                                  background: voucherMoveId === line.moveId ? "#f8fafc" : undefined,
                                }}
                                onClick={() => setVoucherMoveId(line.moveId)}
                              >
                                <Table.Cell>{line.date}</Table.Cell>
                                <Table.Cell>
                                  <Text weight="plus">{line.moveNumber ?? `#${line.moveId}`}</Text>
                                </Table.Cell>
                                <Table.Cell>{line.journalCode}</Table.Cell>
                                <Table.Cell>{line.partyCode ?? "-"}</Table.Cell>
                                <Table.Cell>
                                  {line.description ?? "-"}
                                  {line.reference ? (
                                    <Text size="xsmall" className="text-ui-fg-subtle">
                                      {line.reference}
                                    </Text>
                                  ) : null}
                                </Table.Cell>
                                <Table.Cell className="text-right">
                                  {line.debitMinor ? inr(line.debitMinor) : "-"}
                                </Table.Cell>
                                <Table.Cell className="text-right">
                                  {line.creditMinor ? inr(line.creditMinor) : "-"}
                                </Table.Cell>
                                <Table.Cell className="text-right">{inr(line.runningMinor)}</Table.Cell>
                                <Table.Cell>
                                  <Button size="small" variant="secondary">
                                    Voucher
                                  </Button>
                                </Table.Cell>
                              </Table.Row>
                            ))}
                          </Table.Body>
                        </Table>
                      </div>
                    )}

                    {/* Voucher drill */}
                    {voucherMoveId !== null ? (
                      <div style={{ borderTop: "1px solid #e5e7eb", padding: "10px 16px 14px" }}>
                        {voucher.isPending ? (
                          <Text size="small" className="text-ui-fg-subtle">
                            Loading voucher...
                          </Text>
                        ) : voucher.isError ? (
                          <Notice tone="error">{(voucher.error as Error).message}</Notice>
                        ) : voucher.data ? (
                          <>
                            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                              <Text size="small" weight="plus">
                                Voucher {voucher.data.voucher.number ?? `#${voucher.data.voucher.moveId}`}
                              </Text>
                              <StatusBadge color={voucher.data.voucher.state === "posted" ? "green" : "grey"}>
                                {voucher.data.voucher.state}
                              </StatusBadge>
                              <StatusBadge color="grey">
                                {voucher.data.voucher.journalCode} · {voucher.data.voucher.date}
                              </StatusBadge>
                              <StatusBadge color={voucher.data.voucher.totals.balanced ? "green" : "red"}>
                                {voucher.data.voucher.totals.balanced ? "balanced" : "unbalanced"}
                              </StatusBadge>
                              <Button
                                size="small"
                                variant="transparent"
                                onClick={() => setVoucherMoveId(null)}
                              >
                                Close voucher
                              </Button>
                            </div>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {voucher.data.voucher.description ?? ""}
                              {voucher.data.voucher.reference
                                ? ` · reference ${voucher.data.voucher.reference}`
                                : ""}
                            </Text>
                            <div className="overflow-x-auto" style={{ marginTop: 8 }}>
                              <Table>
                                <Table.Header>
                                  <Table.Row>
                                    <Table.HeaderCell>Account</Table.HeaderCell>
                                    <Table.HeaderCell>Party</Table.HeaderCell>
                                    <Table.HeaderCell>Description</Table.HeaderCell>
                                    <Table.HeaderCell className="text-right">Debit</Table.HeaderCell>
                                    <Table.HeaderCell className="text-right">Credit</Table.HeaderCell>
                                  </Table.Row>
                                </Table.Header>
                                <Table.Body>
                                  {voucher.data.voucher.lines.map((line) => (
                                    <Table.Row key={line.lineId}>
                                      <Table.Cell>
                                        <code>{line.accountCode}</code> {line.accountName}
                                      </Table.Cell>
                                      <Table.Cell>
                                        {line.partyCode ? `${line.partyCode} ${line.partyName ?? ""}` : "-"}
                                      </Table.Cell>
                                      <Table.Cell>{line.description ?? "-"}</Table.Cell>
                                      <Table.Cell className="text-right">
                                        {line.debitMinor ? inr(line.debitMinor) : "-"}
                                      </Table.Cell>
                                      <Table.Cell className="text-right">
                                        {line.creditMinor ? inr(line.creditMinor) : "-"}
                                      </Table.Cell>
                                    </Table.Row>
                                  ))}
                                </Table.Body>
                              </Table>
                            </div>
                          </>
                        ) : null}
                      </div>
                    ) : null}
                  </>
                ) : null}
              </div>
            ) : null}

            {/* Profit & Loss */}
            <div className="px-6 py-4">
              <Text size="small" weight="plus">
                Profit &amp; Loss
              </Text>
              {prior ? (
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Parentheses show change vs {comparePeriod}: income {signedMinor(data!.profitLoss.incomeMinor - prior.profitLoss.incomeMinor)}, expenses{" "}
                  {signedMinor(data!.profitLoss.expensesMinor - prior.profitLoss.expensesMinor)}, net{" "}
                  {signedMinor(data!.profitLoss.netMinor - prior.profitLoss.netMinor)}.
                </Text>
              ) : null}
            </div>
            {incomeRows.length === 0 && expenseRows.length === 0 ? (
              <div className="px-6 pb-4">
                <Text size="small" className="text-ui-fg-subtle">
                  No income or expense account movement in {period}.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Code</Table.HeaderCell>
                      <Table.HeaderCell>Account</Table.HeaderCell>
                      <Table.HeaderCell>Class</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {[...incomeRows, ...expenseRows].map((row) => (
                      <Table.Row
                        key={`pl-${row.code}`}
                        style={{ cursor: "pointer", background: ledgerAccount === row.code ? "#f8fafc" : undefined }}
                        onClick={() => openAccount(row.code)}
                      >
                        <Table.Cell>
                          <code>{row.code}</code>
                        </Table.Cell>
                        <Table.Cell>{row.name}</Table.Cell>
                        <Table.Cell>{row.class}</Table.Cell>
                        <Table.Cell className="text-right">
                          {inr(
                            row.class === "income"
                              ? row.creditMinor - row.debitMinor
                              : row.debitMinor - row.creditMinor,
                          )}
                        </Table.Cell>
                        <Table.Cell>
                          <Button size="small" variant="secondary">
                            Ledger
                          </Button>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                    <Table.Row>
                      <Table.Cell />
                      <Table.Cell>
                        <Text weight="plus">Net profit for {period}</Text>
                      </Table.Cell>
                      <Table.Cell />
                      <Table.Cell className="text-right">
                        <Text weight="plus">{inr(data?.profitLoss.netMinor ?? 0)}</Text>
                      </Table.Cell>
                      <Table.Cell />
                    </Table.Row>
                  </Table.Body>
                </Table>
              </div>
            )}

            {/* Balance Sheet */}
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
                    <Table.HeaderCell className="text-right">Balance</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {balanceRows.map((row, index) => (
                    <Table.Row
                      key={`bs-${row.code}-${index}`}
                      style={{ cursor: row.code ? "pointer" : undefined }}
                      onClick={() => {
                        if (row.code) openAccount(row.code);
                      }}
                    >
                      <Table.Cell>{row.group}</Table.Cell>
                      <Table.Cell>{row.code ? <code>{row.code}</code> : "-"}</Table.Cell>
                      <Table.Cell>{row.name}</Table.Cell>
                      <Table.Cell className="text-right">{inr(row.balanceMinor)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
            <div className="flex flex-wrap gap-6 px-6 py-4">
              <Text size="small">Assets {inr(data?.balanceSheet.totalAssetsMinor ?? 0)}</Text>
              <Text size="small">Liabilities {inr(data?.balanceSheet.totalLiabilitiesMinor ?? 0)}</Text>
              <Text size="small">Equity {inr(data?.balanceSheet.totalEquityMinor ?? 0)}</Text>
              <Text size="small" className="text-ui-fg-subtle">
                Difference {inr(data?.balanceSheet.differenceMinor ?? 0)}
              </Text>
            </div>

            {/* Cash Flow */}
            <div className="px-6 py-4">
              <div className="flex flex-wrap items-center gap-2">
                <Text size="small" weight="plus">
                  Cash Flow
                </Text>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  direct method · {data?.cashFlow.rows.length ?? 0} activity row(s)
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
                    <Table.HeaderCell className="text-right">Inflow</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Outflow</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Net</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {(data?.cashFlow.rows ?? []).map((row) => (
                    <Table.Row key={`cf-${row.category}`}>
                      <Table.Cell>{row.category}</Table.Cell>
                      <Table.Cell className="text-right">{inr(row.inflowMinor)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(row.outflowMinor)}</Table.Cell>
                      <Table.Cell className="text-right">{inr(row.netMinor)}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
            <div className="flex flex-wrap gap-6 px-6 py-4">
              <Text size="small">Opening cash {inr(data?.cashFlow.openingCashMinor ?? 0)}</Text>
              <Text size="small">Net change {inr(data?.cashFlow.netChangeMinor ?? 0)}</Text>
              <Text size="small">Closing cash {inr(data?.cashFlow.closingCashMinor ?? 0)}</Text>
            </div>
            <div className="px-6 pb-5">
              <Text size="xsmall" className="text-ui-fg-subtle">
                Reports generated for {company} · period {period} · last refreshed{" "}
                {formatDateTime(new Date().toISOString())} · quantities and balances in INR. Cost-centre
                filtering is not available in the posted ledger yet.
              </Text>
            </div>
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
