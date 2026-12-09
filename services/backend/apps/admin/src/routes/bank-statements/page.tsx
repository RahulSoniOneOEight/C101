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

const money = (value: string) => `₹${Number(value || 0).toFixed(2)}`;
const statusColor = (state: string) =>
  state === "posted" ? "green" : state === "draft" ? "orange" : "grey";

export default function BankStatementsPage() {
  const queryClient = useQueryClient();
  const [companyId, setCompanyId] = useState("2");
  const [busyId, setBusyId] = useState<number | null>(null);
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [result, setResult] = useState<MatchResult | null>(null);
  const statements = useQuery({
    queryKey: ["buildkart", "bank-statements", companyId],
    queryFn: () => fetchStatements(companyId),
    refetchInterval: 30_000,
  });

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
