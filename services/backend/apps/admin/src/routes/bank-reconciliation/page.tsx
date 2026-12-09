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

export const config: RouteConfig = {
  label: "Bank reconciliation",
  icon: ChartBar,
  rank: 15,
  nested: "/payouts",
};

const backend = __BACKEND_URL__.replace(/\/$/, "");
const now = new Date();
const defaultAsOf = new Date(
  Date.UTC(now.getUTCFullYear(), now.getUTCMonth() + 1, 0),
)
  .toISOString()
  .slice(0, 10);

async function fetchReport(company: string, asOf: string): Promise<Report> {
  const query = new URLSearchParams({ company, as_of: asOf });
  const response = await fetch(
    `${backend}/admin/buildkart/finance/reconciliation/bank?${query}`,
    { credentials: "include" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `Bank reconciliation failed (${response.status}).`);
  }
  return (await response.json()) as Report;
}

const money = (minor: number) =>
  `₹${(minor / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;

const statusColor = (status: Account["status"]) =>
  status === "reconciled" ? "green" : status === "explained" ? "orange" : "red";

export default function BankReconciliationPage() {
  const queryClient = useQueryClient();
  const [company, setCompany] = useState("BazarBee Trading");
  const [asOf, setAsOf] = useState(defaultAsOf);
  const report = useQuery({
    queryKey: ["buildkart", "bank-reconciliation", company, asOf],
    queryFn: () => fetchReport(company, asOf),
    refetchInterval: 60_000,
  });
  const data = report.data;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Bank reconciliation</Heading>
              <StatusBadge color="blue">Tryton GL</StatusBadge>
              {data ? (
                <StatusBadge color={data.reconciled ? "green" : "orange"}>
                  {data.reconciled
                    ? "reconciled"
                    : data.explained
                      ? "explained difference"
                      : "unexplained"}
                </StatusBadge>
              ) : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Posted bank statements compared with the bank account in the Tryton
              general ledger. Direct GL entries and draft statements are shown
              separately.
            </Text>
          </div>
          <div className="flex items-end gap-2">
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
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                As of
              </Text>
              <Input
                className="w-32"
                value={asOf}
                onChange={(event) => setAsOf(event.target.value)}
              />
            </div>
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({
                  queryKey: ["buildkart", "bank-reconciliation"],
                })
              }
            >
              Refresh
            </Button>
          </div>
        </div>

        {data ? (
          <div className="flex flex-wrap gap-3 px-6 py-4">
            {[
              ["GL bank", data.glMinor],
              ["Posted statements", data.postedStatementMinor],
              ["Difference", data.differenceMinor],
              ["Direct GL", data.directGlMinor],
              ["Draft statements", data.draftStatementMinor],
            ].map(([label, value]) => (
              <div
                key={String(label)}
                style={{
                  minWidth: 150,
                  flex: "1 1 150px",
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

        {report.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading bank reconciliation…
          </Text>
        ) : report.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            {(report.error as Error).message}
          </Text>
        ) : (
          <>
            <div className="px-6 py-4">
              <Text size="small" weight="plus">
                Bank accounts
              </Text>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Code</Table.HeaderCell>
                    <Table.HeaderCell>Account</Table.HeaderCell>
                    <Table.HeaderCell>GL</Table.HeaderCell>
                    <Table.HeaderCell>Statements</Table.HeaderCell>
                    <Table.HeaderCell>Difference</Table.HeaderCell>
                    <Table.HeaderCell>Direct GL</Table.HeaderCell>
                    <Table.HeaderCell>Unmatched</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data?.accounts.map((account) => (
                    <Table.Row key={account.accountId}>
                      <Table.Cell>{account.code}</Table.Cell>
                      <Table.Cell>{account.name}</Table.Cell>
                      <Table.Cell>{money(account.glBalanceMinor)}</Table.Cell>
                      <Table.Cell>{money(account.postedStatementMinor)}</Table.Cell>
                      <Table.Cell>{money(account.differenceMinor)}</Table.Cell>
                      <Table.Cell>{money(account.directGlMinor)}</Table.Cell>
                      <Table.Cell>
                        {account.unmatchedPostedLineCount} lines ·{" "}
                        {money(account.unmatchedPostedMinor)}
                      </Table.Cell>
                      <Table.Cell>
                        <StatusBadge color={statusColor(account.status)}>
                          {account.status}
                        </StatusBadge>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>

            <div className="px-6 py-4">
              <Text size="small" weight="plus">
                Statements
              </Text>
            </div>
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Statement</Table.HeaderCell>
                    <Table.HeaderCell>Date</Table.HeaderCell>
                    <Table.HeaderCell>State</Table.HeaderCell>
                    <Table.HeaderCell>Total</Table.HeaderCell>
                    <Table.HeaderCell>GL movement</Table.HeaderCell>
                    <Table.HeaderCell>Difference</Table.HeaderCell>
                    <Table.HeaderCell>Lines</Table.HeaderCell>
                    <Table.HeaderCell>To reconcile</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {data?.statements.map((statement) => (
                    <Table.Row key={statement.id}>
                      <Table.Cell>{statement.name}</Table.Cell>
                      <Table.Cell>{statement.date}</Table.Cell>
                      <Table.Cell>
                        <StatusBadge
                          color={statement.state === "posted" ? "green" : "orange"}
                        >
                          {statement.state}
                        </StatusBadge>
                      </Table.Cell>
                      <Table.Cell>{money(statement.totalMinor)}</Table.Cell>
                      <Table.Cell>{money(statement.glMovementMinor)}</Table.Cell>
                      <Table.Cell>{money(statement.differenceMinor)}</Table.Cell>
                      <Table.Cell>
                        {statement.matchedCount}/{statement.lineCount} matched
                      </Table.Cell>
                      <Table.Cell>{statement.toReconcile ? "yes" : "no"}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
