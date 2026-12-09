import { CheckCircle, DocumentText } from "@medusajs/icons";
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

type StatementLine = {
  id: number;
  number: string | null;
  date: string;
  amount: string;
  description: string;
  partyName: string;
  accountCode: string;
  matched: boolean;
  relatedTo: string | null;
};

type Statement = {
  id: number;
  name: string;
  state: string;
  date: string;
  totalAmount: string;
  lineCount: number;
  matchedCount: number;
  lines: StatementLine[];
};

type MatchResult = {
  statementId: number;
  statementName: string;
  matched: Array<{
    lineId: number;
    lineNumber: string | null;
    amount: string;
    invoiceNumber: string;
    reason: string;
  }>;
  unmatched: Array<{
    lineId: number;
    lineNumber: string | null;
    amount: string;
    reason: string;
    candidateInvoiceIds: number[];
  }>;
  alreadyMatchedLineIds: number[];
};

type ImportedStatement = {
  statementId: number;
  name: string;
  state: string;
  lineCount: number;
  totalAmount: string;
};

export const config: RouteConfig = {
  label: "Bank statements",
  icon: DocumentText,
  rank: 12,
  nested: "/payouts",
};

const backend = __BACKEND_URL__.replace(/\/$/, "");

async function fetchStatements(companyId: string): Promise<Statement[]> {
  const query = new URLSearchParams({ company_id: companyId, limit: "50" });
  const response = await fetch(
    `${backend}/admin/buildkart/finance/bank-statements?${query}`,
    { credentials: "include" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `Bank statements failed (${response.status}).`);
  }
  const body = (await response.json()) as { statements?: Statement[] };
  return body.statements ?? [];
}

async function matchStatement(id: number, companyId: string): Promise<MatchResult> {
  const response = await fetch(
    `${backend}/admin/buildkart/finance/bank-statements/${id}/match`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ company_id: Number(companyId) }),
    },
  );
  const body = (await response.json().catch(() => ({}))) as MatchResult & {
    message?: string;
  };
  if (!response.ok) {
    throw new Error(body.message ?? `Matching failed (${response.status}).`);
  }
  return body;
}

async function importStatement(input: {
  companyId: string;
  journalId: string;
  format: "csv" | "mt940";
  content: string;
  name: string;
}): Promise<ImportedStatement> {
  const response = await fetch(
    `${backend}/admin/buildkart/finance/bank-statements/import`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({
        company_id: Number(input.companyId),
        statement_journal_id: Number(input.journalId),
        format: input.format,
        content: input.content,
        ...(input.name.trim() ? { name: input.name.trim() } : {}),
      }),
    },
  );
  const body = (await response.json().catch(() => ({}))) as {
    statement?: ImportedStatement;
    message?: string;
  };
  if (!response.ok || !body.statement) {
    throw new Error(body.message ?? `Import failed (${response.status}).`);
  }
  return body.statement;
}

const money = (value: string) => `₹${Number(value || 0).toFixed(2)}`;
const statusColor = (state: string) =>
  state === "posted" ? "green" : state === "draft" ? "orange" : "grey";

export default function BankStatementsPage() {
  const queryClient = useQueryClient();
  const [companyId, setCompanyId] = useState("2");
  const [journalId, setJournalId] = useState("1");
  const [importFormat, setImportFormat] = useState<"csv" | "mt940">("csv");
  const [importContent, setImportContent] = useState("");
  const [importName, setImportName] = useState("");
  const [importing, setImporting] = useState(false);
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<MatchResult | null>(null);
  const statements = useQuery({
    queryKey: ["buildkart", "bank-statements", companyId],
    queryFn: () => fetchStatements(companyId),
    refetchInterval: 30_000,
  });

  const chooseFile = async (file: File | undefined) => {
    if (!file) {
      setImportContent("");
      setImportName("");
      return;
    }
    const text = await file.text();
    setImportContent(text);
    setImportName(file.name);
    setImportFormat(text.trimStart().startsWith(":") ? "mt940" : "csv");
  };

  const runImport = async () => {
    if (!importContent.trim()) {
      setError("Choose a CSV or MT940 file first.");
      return;
    }
    setImporting(true);
    setError("");
    setNotice("");
    setResult(null);
    try {
      const statement = await importStatement({
        companyId,
        journalId,
        format: importFormat,
        content: importContent,
        name: importName,
      });
      setNotice(
        `Imported ${statement.name}: ${statement.lineCount} lines, ${money(statement.totalAmount)}.`,
      );
      setImportContent("");
      setImportName("");
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "bank-statements"],
      });
    } catch (importError) {
      setError((importError as Error).message);
    } finally {
      setImporting(false);
    }
  };

  const runMatch = async (statement: Statement) => {
    setBusyId(statement.id);
    setError("");
    setNotice("");
    setResult(null);
    try {
      const matched = await matchStatement(statement.id, companyId);
      setResult(matched);
      setNotice(
        `${statement.name}: ${matched.matched.length} matched, ${matched.unmatched.length} unmatched, ${matched.alreadyMatchedLineIds.length} already matched.`,
      );
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "bank-statements"],
      });
    } catch (matchError) {
      setError((matchError as Error).message);
    } finally {
      setBusyId(null);
    }
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Bank statements</Heading>
              <StatusBadge color="blue">Tryton</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Draft statements are matched to posted invoices by exact company, party,
              account, currency and amount. Ambiguous lines stay untouched for review.
            </Text>
          </div>
          <div className="flex items-end gap-2">
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Company ID
              </Text>
              <Input
                className="w-24"
                value={companyId}
                onChange={(event) => setCompanyId(event.target.value)}
              />
            </div>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({
                  queryKey: ["buildkart", "bank-statements"],
                })
              }
            >
              Refresh
            </Button>
          </div>
        </div>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 12,
            alignItems: "flex-end",
            padding: "16px 24px",
          }}
        >
          <div style={{ minWidth: 140 }}>
            <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
              Statement journal ID
            </Text>
            <Input
              value={journalId}
              onChange={(event) => setJournalId(event.target.value)}
            />
          </div>
          <div style={{ minWidth: 120 }}>
            <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
              Format
            </Text>
            <select
              value={importFormat}
              onChange={(event) =>
                setImportFormat(event.target.value === "mt940" ? "mt940" : "csv")
              }
              className="h-8 w-full rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm"
            >
              <option value="csv">CSV</option>
              <option value="mt940">MT940</option>
            </select>
          </div>
          <div style={{ minWidth: 260, flex: "1 1 260px" }}>
            <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
              Statement file
            </Text>
            <input
              type="file"
              accept=".csv,.txt,.mt940,.sta"
              onChange={(event) => {
                void chooseFile(event.target.files?.[0]);
              }}
              className="block w-full text-sm text-ui-fg-subtle file:mr-3 file:rounded-md file:border-0 file:bg-ui-bg-base file:px-3 file:py-1.5 file:text-sm"
            />
          </div>
          <div style={{ minWidth: 150 }}>
            <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
              Import
            </Text>
            <Button
              size="small"
              isLoading={importing}
              onClick={() => void runImport()}
            >
              Import statement
            </Button>
          </div>
          <div style={{ flex: "1 1 120px" }}>
            <Text size="xsmall" className="text-ui-fg-subtle">
              {importName ? `${importName} · ${importFormat.toUpperCase()}` : "CSV / MT940"}
            </Text>
          </div>
        </div>

        {error ? (
          <Text size="small" className="px-6 py-3 text-ui-fg-error">
            {error}
          </Text>
        ) : null}
        {notice ? (
          <Text size="small" className="px-6 py-3 text-ui-fg-subtle">
            {notice}
          </Text>
        ) : null}

        {result ? (
          <div className="px-6 py-4">
            <Text size="small" weight="plus">
              Match result
            </Text>
            {result.matched.length ? (
              <div className="mt-2 flex flex-col gap-1">
                {result.matched.map((match) => (
                  <Text key={match.lineId} size="small">
                    <CheckCircle className="mr-1 inline" />
                    Line {match.lineNumber ?? match.lineId} · {money(match.amount)} →{" "}
                    {match.invoiceNumber} ({match.reason})
                  </Text>
                ))}
              </div>
            ) : null}
            {result.unmatched.length ? (
              <div className="mt-2 flex flex-col gap-1">
                {result.unmatched.map((line) => (
                  <Text key={line.lineId} size="small" className="text-ui-fg-subtle">
                    Line {line.lineNumber ?? line.lineId} · {money(line.amount)} ·{" "}
                    {line.reason}
                    {line.candidateInvoiceIds.length
                      ? ` (candidates ${line.candidateInvoiceIds.join(", ")})`
                      : ""}
                  </Text>
                ))}
              </div>
            ) : null}
          </div>
        ) : null}

        {statements.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading bank statements…
          </Text>
        ) : statements.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            Could not load bank statements.
          </Text>
        ) : (statements.data?.length ?? 0) === 0 ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            No bank statements for company {companyId}.
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Statement</Table.HeaderCell>
                  <Table.HeaderCell>Date</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Lines</Table.HeaderCell>
                  <Table.HeaderCell>Total</Table.HeaderCell>
                  <Table.HeaderCell>Action</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {statements.data?.map((statement) => {
                  const unmatched = statement.lines.filter((line) => !line.matched);
                  return (
                    <Table.Row key={statement.id}>
                      <Table.Cell>
                        <Text size="small" weight="plus">
                          {statement.name}
                        </Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          #{statement.id}
                          {unmatched.length
                            ? ` · ${unmatched.length} unmatched: ${unmatched
                                .slice(0, 2)
                                .map((line) => line.description || line.amount)
                                .join("; ")}`
                            : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">{statement.date || "—"}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <StatusBadge color={statusColor(statement.state)}>
                          {statement.state}
                        </StatusBadge>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">
                          {statement.matchedCount}/{statement.lineCount} matched
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">{money(statement.totalAmount)}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Button
                          size="small"
                          variant="secondary"
                          disabled={statement.state !== "draft"}
                          isLoading={busyId === statement.id}
                          onClick={() => runMatch(statement)}
                        >
                          Match invoices
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  );
                })}
              </Table.Body>
            </Table>
          </div>
        )}
      </Container>
    </SingleColumnPage>
  );
}
