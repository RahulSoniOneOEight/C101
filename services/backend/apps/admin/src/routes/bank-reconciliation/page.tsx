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
  ConfirmModal,
  FieldBlock,
  Notice,
  StatCard,
  StatRow,
  StatusPill,
  formatDateTime,
} from "../../components/erp-ui";
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";

type Account = {
  accountId: number;
  code: string;
  name: string;
  glBalanceMinor: number;
  statementGlMinor: number;
  directGlMinor: number;
  postedStatementMinor: number;
  draftStatementMinor: number;
  differenceMinor: number;
  unmatchedPostedLineCount: number;
  unmatchedPostedMinor: number;
  draftLineCount: number;
  status: "reconciled" | "explained" | "unexplained";
};

type Statement = {
  id: number;
  name: string;
  state: string;
  date: string;
  totalMinor: number;
  glMovementMinor: number;
  differenceMinor: number;
  lineCount: number;
  matchedCount: number;
  unmatchedCount: number;
  toReconcile: boolean;
};

type Report = {
  companyName: string;
  asOf: string;
  accounts: Account[];
  statements: Statement[];
  glMinor: number;
  postedStatementMinor: number;
  draftStatementMinor: number;
  differenceMinor: number;
  directGlMinor: number;
  unmatchedPostedLineCount: number;
  unmatchedPostedMinor: number;
  reconciled: boolean;
  explained: boolean;
};

type MatchOutcome = {
  statementId: number;
  statementName: string;
  matched: number;
  unmatched: number;
  alreadyMatched: number;
  error?: string;
};

type Snapshot = {
  at: string;
  company: string;
  asOf: string;
  glMinor: number;
  postedStatementMinor: number;
  differenceMinor: number;
  directGlMinor: number;
  draftStatementMinor: number;
  unmatchedPostedMinor: number;
  reconciled: boolean;
  explained: boolean;
};

export const config: RouteConfig = {
  label: "Bank reconciliation",
  icon: ChartBar,
  rank: 15,
  nested: "/payouts",
};

const now = new Date();
const defaultAsOf = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0))
  .toISOString()
  .slice(0, 10);

function guessCompanyId(name: string): string {
  const normalized = name.trim().toLowerCase();
  if (normalized.includes("trading")) return "2";
  if (normalized.includes("india")) return "1";
  return "";
}

export default function BankReconciliationPage() {
  const queryClient = useQueryClient();
  const [company, setCompany] = useState("BazarBee Trading");
  const [asOf, setAsOf] = useState(defaultAsOf);
  const [companyId, setCompanyId] = useState(() => guessCompanyId("BazarBee Trading"));
  const [lookbackDays, setLookbackDays] = useState("");
  const [futureDays, setFutureDays] = useState("");
  const [statementFilter, setStatementFilter] = useState<"all" | "to_reconcile" | "draft" | "posted">("all");
  const [matchBusy, setMatchBusy] = useState(false);
  const [confirmMatch, setConfirmMatch] = useState(false);
  const [matchResults, setMatchResults] = useState<MatchOutcome[]>([]);
  const [actionError, setActionError] = useState("");
  const [actionNotice, setActionNotice] = useState("");
  const [snapshots, setSnapshots] = useState<Snapshot[]>([]);

  // Voucher request for bank fee / interest
  const [entryType, setEntryType] = useState<"fee" | "interest">("fee");
  const [entryAccount, setEntryAccount] = useState("");
  const [entryContra, setEntryContra] = useState("");
  const [entryAmount, setEntryAmount] = useState("");
  const [entryDate, setEntryDate] = useState(todayIso());
  const [entryDescription, setEntryDescription] = useState("");
  const [entryBusy, setEntryBusy] = useState(false);
  const [entryError, setEntryError] = useState("");
  const [entryNotice, setEntryNotice] = useState("");

  const report = useQuery({
    queryKey: ["buildkart", "bank-reconciliation", company, asOf],
    queryFn: () => {
      const query = new URLSearchParams({ company, as_of: asOf });
      return erpFetch<Report>(`/admin/buildkart/finance/reconciliation/bank?${query}`);
    },
    refetchInterval: 60_000,
  });
  const data = report.data;

  const statements = useMemo(() => data?.statements ?? [], [data]);
  const filteredStatements = useMemo(() => {
    return statements.filter((statement) => {
      if (statementFilter === "to_reconcile") return statement.toReconcile;
      if (statementFilter === "draft") return statement.state === "draft";
      if (statementFilter === "posted") return statement.state === "posted";
      return true;
    });
  }, [statements, statementFilter]);

  const draftStatements = statements.filter((statement) => statement.state === "draft");

  const runExactMatch = async () => {
    setConfirmMatch(false);
    setMatchBusy(true);
    setActionError("");
    setActionNotice("");
    const results: MatchOutcome[] = [];
    const numericCompanyId = Number(companyId);
    if (!Number.isInteger(numericCompanyId) || numericCompanyId <= 0) {
      setActionError("Enter a valid numeric company id (for example 1 = BazarBee India, 2 = BazarBee Trading).");
      setMatchBusy(false);
      return;
    }
    for (const statement of draftStatements) {
      try {
        const body: Record<string, unknown> = { company_id: numericCompanyId };
        if (lookbackDays.trim()) body.lookback_days = Number(lookbackDays.trim());
        if (futureDays.trim()) body.future_days = Number(futureDays.trim());
        const response = await erpFetch<{
          matched: unknown[];
          unmatched: unknown[];
          alreadyMatchedLineIds: unknown[];
        }>(`/admin/buildkart/finance/bank-statements/${statement.id}/match`, {
          method: "POST",
          body: JSON.stringify(body),
        });
        results.push({
          statementId: statement.id,
          statementName: statement.name,
          matched: response.matched.length,
          unmatched: response.unmatched.length,
          alreadyMatched: response.alreadyMatchedLineIds.length,
        });
      } catch (error) {
        results.push({
          statementId: statement.id,
          statementName: statement.name,
          matched: 0,
          unmatched: 0,
          alreadyMatched: 0,
          error: (error as Error).message,
        });
      }
    }
    setMatchResults(results);
    const failed = results.filter((item) => item.error);
    setActionNotice(
      `Exact-match run finished for ${results.length - failed.length} of ${draftStatements.length} draft statement(s): ${results.reduce((sum, item) => sum + item.matched, 0)} line(s) matched, ${results.reduce((sum, item) => sum + item.unmatched, 0)} left unmatched.`,
    );
    await queryClient.invalidateQueries({ queryKey: ["buildkart", "bank-reconciliation"] });
    setMatchBusy(false);
  };

  const submitVoucherRequest = async () => {
    setEntryError("");
    setEntryNotice("");
    if (!entryAccount.trim()) {
      setEntryError("Bank account code is required (choose one of the accounts above).");
      return;
    }
    if (!entryContra.trim()) {
      setEntryError(entryType === "fee" ? "Expense account code is required." : "Income account code is required.");
      return;
    }
    const amount = Number(entryAmount);
    if (!Number.isFinite(amount) || amount <= 0) {
      setEntryError("Amount must be a positive number.");
      return;
    }
    const amountMinor = Math.round(amount * 100);
    if (amountMinor <= 0) {
      setEntryError("Amount must be at least 0.01.");
      return;
    }
    if (!entryDescription.trim()) {
      setEntryError("Description is required.");
      return;
    }
    setEntryBusy(true);
    try {
      const bankLine =
        entryType === "fee"
          ? { account: entryContra.trim(), debit_minor: amountMinor, description: `Bank fee: ${entryDescription.trim()}` }
          : { account: entryAccount.trim(), debit_minor: amountMinor, description: `Bank interest: ${entryDescription.trim()}` };
      const contraLine =
        entryType === "fee"
          ? { account: entryAccount.trim(), credit_minor: amountMinor, description: `Bank fee: ${entryDescription.trim()}` }
          : { account: entryContra.trim(), credit_minor: amountMinor, description: `Bank interest: ${entryDescription.trim()}` };
      const response = await erpFetch<{ voucher: { number: string; status: string; postingReference: string } }>(
        "/admin/buildkart/finance/vouchers",
        {
          method: "POST",
          body: JSON.stringify({
            kind: "journal",
            company,
            journal: "MISC",
            date: entryDate,
            description: `${entryType === "fee" ? "Bank fee / charges" : "Bank interest"} — ${entryDescription.trim()}`,
            lines: [bankLine, contraLine],
          }),
        },
      );
      setEntryNotice(
        `Voucher ${response.voucher.number} submitted for approval (status ${response.voucher.status}, ref ${response.voucher.postingReference}). A different finance operator must approve it on Journal vouchers before it posts to the ledger.`,
      );
      setEntryAmount("");
      setEntryDescription("");
    } catch (error) {
      setEntryError((error as Error).message);
    } finally {
      setEntryBusy(false);
    }
  };

  const recordSnapshot = () => {
    if (!data) return;
    setSnapshots((current) => [
      {
        at: new Date().toISOString(),
        company: data.companyName,
        asOf: data.asOf,
        glMinor: data.glMinor,
        postedStatementMinor: data.postedStatementMinor,
        differenceMinor: data.differenceMinor,
        directGlMinor: data.directGlMinor,
        draftStatementMinor: data.draftStatementMinor,
        unmatchedPostedMinor: data.unmatchedPostedMinor,
        reconciled: data.reconciled,
        explained: data.explained,
      },
      ...current,
    ].slice(0, 20));
  };

  const exportSnapshotCsv = () => {
    if (!data) return;
    const lines: string[] = [];
    lines.push("section,key,value");
    lines.push(`summary,company,${JSON.stringify(data.companyName)}`);
    lines.push(`summary,as_of,${data.asOf}`);
    lines.push(`summary,gl_bank_minor,${data.glMinor}`);
    lines.push(`summary,posted_statements_minor,${data.postedStatementMinor}`);
    lines.push(`summary,difference_minor,${data.differenceMinor}`);
    lines.push(`summary,direct_gl_minor,${data.directGlMinor}`);
    lines.push(`summary,draft_statements_minor,${data.draftStatementMinor}`);
    lines.push(`summary,unmatched_posted_lines,${data.unmatchedPostedLineCount}`);
    lines.push(`summary,unmatched_posted_minor,${data.unmatchedPostedMinor}`);
    lines.push(`summary,reconciled,${data.reconciled}`);
    for (const account of data.accounts) {
      lines.push(
        `account,${JSON.stringify(`${account.code} ${account.name}`)},gl=${account.glBalanceMinor};statements=${account.postedStatementMinor};difference=${account.differenceMinor};status=${account.status}`,
      );
    }
    for (const statement of data.statements) {
      lines.push(
        `statement,${JSON.stringify(statement.name)},date=${statement.date};state=${statement.state};total=${statement.totalMinor};difference=${statement.differenceMinor};matched=${statement.matchedCount}/${statement.lineCount}`,
      );
    }
    const blob = new Blob([lines.join("\n") + "\n"], { type: "text/csv;charset=utf-8" });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `bank-reconciliation-${data.companyName.replace(/\s+/g, "-")}-${data.asOf}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Bank reconciliation</Heading>
              {data ? (
                <StatusBadge color={data.reconciled ? "green" : data.explained ? "orange" : "red"}>
                  {data.reconciled ? "reconciled" : data.explained ? "explained difference" : "unexplained difference"}
                </StatusBadge>
              ) : null}
              <StatusBadge color="grey">Posted bank statements vs ledger bank account</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Compare posted bank statements with the bank account in the general ledger for a
              company and date. Direct GL entries, unmatched posted statement lines and draft
              statements are shown separately so the difference is explained element by element.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <FieldBlock label="Company">
              <Input
                className="w-44"
                value={company}
                onChange={(event) => {
                  setCompany(event.target.value);
                  setCompanyId(guessCompanyId(event.target.value));
                }}
                list="bank-rec-companies"
              />
            </FieldBlock>
            <datalist id="bank-rec-companies">
              <option value="BazarBee Trading" />
              <option value="BazarBee India" />
            </datalist>
            <FieldBlock label="As of">
              <Input className="w-32" value={asOf} onChange={(event) => setAsOf(event.target.value)} />
            </FieldBlock>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({ queryKey: ["buildkart", "bank-reconciliation"] })
              }
            >
              Refresh
            </Button>
            <Button size="small" variant="secondary" disabled={!data} onClick={exportSnapshotCsv}>
              Export snapshot CSV
            </Button>
          </div>
        </div>

        {data ? (
          <StatRow>
            <StatCard label="GL bank balance" value={inr(data.glMinor)} />
            <StatCard label="Posted statements" value={inr(data.postedStatementMinor)} />
            <StatCard
              label="Difference"
              value={inr(data.differenceMinor)}
              tone={data.differenceMinor === 0 ? "success" : data.explained ? "warning" : "danger"}
              hint={data.reconciled ? "reconciled" : data.explained ? "explained" : "unexplained"}
            />
            <StatCard label="Direct GL entries" value={inr(data.directGlMinor)} hint="not on a statement" />
            <StatCard label="Draft statements" value={inr(data.draftStatementMinor)} hint="awaiting post" />
            <StatCard
              label="Unmatched posted lines"
              value={data.unmatchedPostedLineCount}
              hint={inr(data.unmatchedPostedMinor)}
              tone={data.unmatchedPostedLineCount > 0 ? "warning" : "default"}
            />
          </StatRow>
        ) : null}

        {report.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading bank reconciliation...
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
            {/* Difference explanation */}
            <div style={{ margin: "12px 24px", border: "1px solid #e5e7eb", borderRadius: 8, padding: 12 }}>
              <Text size="small" weight="plus">
                Difference walk
              </Text>
              <div style={{ fontSize: 13, marginTop: 6, display: "flex", flexDirection: "column", gap: 4 }}>
                <div>GL bank balance: {inr(data.glMinor)}</div>
                <div>− Posted statement movement: {inr(data.postedStatementMinor)}</div>
                <div>
                  = <strong>Difference {inr(data.differenceMinor)}</strong>
                </div>
                <div className="text-ui-fg-subtle">
                  Explained by: direct GL entries {inr(data.directGlMinor)} · unmatched posted
                  statement lines {inr(data.unmatchedPostedMinor)} ({data.unmatchedPostedLineCount} line(s)) ·
                  draft statements not yet posted {inr(data.draftStatementMinor)}.
                </div>
              </div>
            </div>

            {/* Account cards */}
            <div style={{ padding: "4px 24px 12px" }}>
              <Text size="small" weight="plus" className="mb-2">
                Bank accounts ({data.accounts.length})
              </Text>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12 }}>
                {data.accounts.map((account) => (
                  <div
                    key={account.accountId}
                    style={{
                      minWidth: 260,
                      flex: "1 1 300px",
                      border: `1px solid ${account.differenceMinor === 0 ? "#bbf7d0" : account.status === "unexplained" ? "#fecaca" : "#fde68a"}`,
                      borderRadius: 8,
                      padding: 12,
                      cursor: "pointer",
                    }}
                    onClick={() => setEntryAccount(account.code)}
                    title="Click to use this account code in the bank fee/interest entry form"
                  >
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 6, alignItems: "center", justifyContent: "space-between" }}>
                      <Text weight="plus">
                        {account.code} · {account.name}
                      </Text>
                      <StatusPill status={account.status} />
                    </div>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 14, marginTop: 8 }}>
                      <div>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          GL balance
                        </Text>
                        <Text weight="plus">{inr(account.glBalanceMinor)}</Text>
                      </div>
                      <div>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          Posted statements
                        </Text>
                        <Text weight="plus">{inr(account.postedStatementMinor)}</Text>
                      </div>
                      <div>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          Difference
                        </Text>
                        <Text weight="plus" className={account.differenceMinor !== 0 ? "text-ui-fg-error" : undefined}>
                          {inr(account.differenceMinor)}
                        </Text>
                      </div>
                    </div>
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      Direct GL {inr(account.directGlMinor)} · draft {inr(account.draftStatementMinor)} ·
                      unmatched {account.unmatchedPostedLineCount} line(s) ({inr(account.unmatchedPostedMinor)}) ·
                      draft lines {account.draftLineCount}
                    </Text>
                  </div>
                ))}
              </div>
            </div>

            {/* Exact match suggestions */}
            <div style={{ padding: "8px 24px 12px", display: "flex", flexDirection: "column", gap: 10 }}>
              <Text size="small" weight="plus">
                Exact-match suggestions for draft statements
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Matching is deterministic (exact company, party, account, currency and amount) with
                an optional date window. Ambiguous lines are never auto-matched; review unmatched
                lines on{" "}
                <Link to="/bank-statements" className="text-ui-fg-interactive">
                  Bank statements
                </Link>
                . Cheap rule-based/fuzzy auto-match is not implemented; use the date window to widen
                exact candidates.
              </Text>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <FieldBlock label="Statement company id" width={140}>
                  <Input value={companyId} onChange={(event) => setCompanyId(event.target.value)} placeholder="2" />
                </FieldBlock>
                <FieldBlock label="Lookback days (optional)" width={140}>
                  <Input value={lookbackDays} onChange={(event) => setLookbackDays(event.target.value)} placeholder="default" />
                </FieldBlock>
                <FieldBlock label="Future days (optional)" width={130}>
                  <Input value={futureDays} onChange={(event) => setFutureDays(event.target.value)} placeholder="0-30" />
                </FieldBlock>
                <Button
                  size="small"
                  variant="primary"
                  disabled={matchBusy || draftStatements.length === 0}
                  onClick={() => setConfirmMatch(true)}
                >
                  {matchBusy ? "Matching..." : `Run exact match on ${draftStatements.length} draft(s)`}
                </Button>
                {draftStatements.length === 0 ? (
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    No draft statements to match.
                  </Text>
                ) : null}
              </div>
              {actionError ? (
                <Notice tone="error" onDismiss={() => setActionError("")}>
                  {actionError}
                </Notice>
              ) : null}
              {actionNotice ? (
                <Notice tone="success" onDismiss={() => setActionNotice("")}>
                  {actionNotice}
                </Notice>
              ) : null}
              {matchResults.length > 0 ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
                  {matchResults.map((result) => (
                    <StatusBadge key={result.statementId} color={result.error ? "red" : result.unmatched > 0 ? "orange" : "green"}>
                      {result.statementName}: {result.error ? `error — ${result.error}` : `${result.matched} matched / ${result.unmatched} unmatched / ${result.alreadyMatched} already`}
                    </StatusBadge>
                  ))}
                </div>
              ) : null}
            </div>

            {/* Add bank fee / interest entry */}
            <div style={{ margin: "0 24px 14px", border: "1px solid #e5e7eb", borderRadius: 8, padding: 12, display: "flex", flexDirection: "column", gap: 10 }}>
              <Text size="small" weight="plus">
                Add bank fee / interest entry
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Creates a journal voucher request (maker-checker). Click an account card above to
                fill the bank account code; a different finance operator approves it on Journal vouchers.
              </Text>
              {entryError ? (
                <Notice tone="error" onDismiss={() => setEntryError("")}>
                  {entryError}
                </Notice>
              ) : null}
              {entryNotice ? (
                <Notice tone="success" onDismiss={() => setEntryNotice("")}>
                  {entryNotice}
                </Notice>
              ) : null}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                <Button
                  size="small"
                  variant={entryType === "fee" ? "primary" : "secondary"}
                  onClick={() => setEntryType("fee")}
                >
                  Bank charges (Dr expense / Cr bank)
                </Button>
                <Button
                  size="small"
                  variant={entryType === "interest" ? "primary" : "secondary"}
                  onClick={() => setEntryType("interest")}
                >
                  Interest credit (Dr bank / Cr income)
                </Button>
              </div>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <FieldBlock label="Bank account code" width={150}>
                  <Input value={entryAccount} onChange={(event) => setEntryAccount(event.target.value)} placeholder="1110 / bank code" />
                </FieldBlock>
                <FieldBlock label={entryType === "fee" ? "Expense account code" : "Income account code"} width={170}>
                  <Input value={entryContra} onChange={(event) => setEntryContra(event.target.value)} placeholder="from chart of accounts" />
                </FieldBlock>
                <FieldBlock label="Amount (INR)" width={120}>
                  <Input value={entryAmount} onChange={(event) => setEntryAmount(event.target.value)} placeholder="0.00" />
                </FieldBlock>
                <FieldBlock label="Entry date" width={130}>
                  <Input value={entryDate} onChange={(event) => setEntryDate(event.target.value)} placeholder="YYYY-MM-DD" />
                </FieldBlock>
                <FieldBlock label="Description" width={250}>
                  <Input
                    value={entryDescription}
                    onChange={(event) => setEntryDescription(event.target.value)}
                    placeholder="e.g. Quarterly account charges + GST"
                  />
                </FieldBlock>
                <Button size="small" variant="secondary" onClick={submitVoucherRequest} disabled={entryBusy}>
                  {entryBusy ? "Submitting..." : "Submit voucher request"}
                </Button>
              </div>
            </div>

            {/* Statements */}
            <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", padding: "12px 24px" }}>
              <Text size="small" weight="plus">
                Statements ({filteredStatements.length})
              </Text>
              {(
                [
                  ["all", "All"],
                  ["to_reconcile", "To reconcile"],
                  ["draft", "Draft"],
                  ["posted", "Posted"],
                ] as Array<[typeof statementFilter, string]>
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="small"
                  variant={statementFilter === value ? "primary" : "secondary"}
                  onClick={() => setStatementFilter(value)}
                >
                  {label}
                </Button>
              ))}
            </div>
            {filteredStatements.length === 0 ? (
              <div style={{ padding: "0 24px 16px" }}>
                <Text size="small" className="text-ui-fg-subtle">
                  No statements match this filter.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Statement</Table.HeaderCell>
                      <Table.HeaderCell>Date</Table.HeaderCell>
                      <Table.HeaderCell>State</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">GL movement</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Difference</Table.HeaderCell>
                      <Table.HeaderCell>Progress</Table.HeaderCell>
                      <Table.HeaderCell>To reconcile</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {filteredStatements.map((statement) => (
                      <Table.Row key={statement.id}>
                        <Table.Cell>
                          <Text weight="plus">{statement.name}</Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            #{statement.id}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>{statement.date || "-"}</Table.Cell>
                        <Table.Cell>
                          <StatusPill status={statement.state} />
                        </Table.Cell>
                        <Table.Cell className="text-right">{inr(statement.totalMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(statement.glMovementMinor)}</Table.Cell>
                        <Table.Cell className="text-right">
                          <Text weight="plus" className={statement.differenceMinor !== 0 ? "text-ui-fg-error" : undefined}>
                            {inr(statement.differenceMinor)}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          {statement.matchedCount}/{statement.lineCount} matched
                          {statement.unmatchedCount > 0 ? (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {statement.unmatchedCount} unmatched
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          {statement.toReconcile ? (
                            <StatusBadge color="orange">to reconcile</StatusBadge>
                          ) : (
                            <StatusBadge color="green">done</StatusBadge>
                          )}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}

            {/* Snapshot trail */}
            <div style={{ padding: "12px 24px 18px" }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <Text size="small" weight="plus">
                  Reconciliation checkpoints ({snapshots.length})
                </Text>
                <Button size="small" variant="secondary" onClick={recordSnapshot}>
                  Record snapshot
                </Button>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Snapshots are kept in this browser session for audit trail during review; they do
                  not lock the Tryton period.
                </Text>
              </div>
              {snapshots.length > 0 ? (
                <ul style={{ fontSize: 12, marginTop: 6, display: "flex", flexDirection: "column", gap: 2 }}>
                  {snapshots.map((snapshot, index) => (
                    <li key={index}>
                      {formatDateTime(snapshot.at)} · {snapshot.company} as of {snapshot.asOf} · GL{" "}
                      {inr(snapshot.glMinor)} vs statements {inr(snapshot.postedStatementMinor)} ·
                      difference {inr(snapshot.differenceMinor)} ({snapshot.reconciled ? "reconciled" : snapshot.explained ? "explained" : "unexplained"})
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </>
        ) : null}
      </Container>

      <ConfirmModal
        open={confirmMatch}
        title={`Run exact match on ${draftStatements.length} draft statement(s)?`}
        confirmLabel="Run exact match"
        busy={matchBusy}
        onCancel={() => setConfirmMatch(false)}
        onConfirm={() => void runExactMatch()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div>
            Draft statements:{" "}
            {draftStatements.map((statement) => `${statement.name} (#${statement.id}, ${statement.lineCount} lines)`).join("; ") || "none"}
          </div>
          <div>
            Matching uses company id {companyId || "(missing)"}
            {lookbackDays.trim() ? `, lookback ${lookbackDays} days` : ", default lookback"}
            {futureDays.trim() ? `, future ${futureDays} days` : ""}. Only exact matches are linked;
            unmatched lines stay for manual review.
          </div>
        </div>
      </ConfirmModal>
    </SingleColumnPage>
  );
}
