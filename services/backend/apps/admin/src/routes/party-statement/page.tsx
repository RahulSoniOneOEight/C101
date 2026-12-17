import { DocumentText } from "@medusajs/icons";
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
import { currentPeriod, erpFetch, inr } from "../../lib/erp-finance";

type StatementLine = {
  lineId: number;
  moveId: number;
  moveNumber: string | null;
  date: string;
  journalCode: string;
  journalName: string;
  accountCode: string;
  accountName: string;
  documentType: string;
  reference: string | null;
  description: string | null;
  debitMinor: number;
  creditMinor: number;
  maturityDate: string | null;
  runningMinor: number;
};

type Statement = {
  party: { code: string; name: string | null };
  company: string;
  from: string;
  to: string;
  openingMinor: number;
  lines: StatementLine[];
  totals: {
    debitMinor: number;
    creditMinor: number;
    closingMinor: number;
    count: number;
  };
};

type StatementResponse = {
  statement: Statement;
  party: { id: number; code: string; name: string | null };
  company: string;
  control_accounts: number;
};

type Voucher = {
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
  label: "Party statement",
  icon: DocumentText,
  rank: 18,
  nested: "/payouts",
};

function balanceText(minor: number): string {
  if (minor === 0) return inr(0);
  return minor > 0 ? `${inr(minor)} Dr` : `${inr(-minor)} Cr`;
}

function docColor(type: string): "blue" | "green" | "orange" | "grey" {
  if (type === "credit_note") return "orange";
  if (type === "debit_note") return "orange";
  if (type === "payment") return "green";
  if (type === "sale") return "blue";
  return "grey";
}

export default function PartyStatementPage() {
  const queryClient = useQueryClient();
  const [party, setParty] = useState("SUP-001");
  const [company, setCompany] = useState("BazarBee Trading");
  const [period, setPeriod] = useState(currentPeriod());
  const [selectedMoveId, setSelectedMoveId] = useState<number | null>(null);

  const statement = useQuery({
    queryKey: ["buildkart", "party-statement", party, company, period],
    queryFn: () => {
      const query = new URLSearchParams({ party, company, period });
      return erpFetch<StatementResponse>(
        `/admin/buildkart/finance/reports/party-statement?${query}`,
      );
    },
  });
  const data = statement.data;

  const voucher = useQuery({
    queryKey: ["buildkart", "voucher", company, selectedMoveId],
    enabled: selectedMoveId !== null,
    queryFn: () => {
      const query = new URLSearchParams({ company });
      return erpFetch<{ voucher: Voucher }>(
        `/admin/buildkart/finance/moves/${selectedMoveId}?${query}`,
      );
    },
  });

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Party statement</Heading>
              {data ? (
                <StatusBadge color="blue">
                  {data.party.code} · {data.party.name ?? "Unnamed"}
                </StatusBadge>
              ) : null}
              {data ? <StatusBadge color="grey">{data.company}</StatusBadge> : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Posted receivable/payable movements with opening balance, running balance and
              drill-down to the Tryton voucher. Debit-positive: Dr = party owes us, Cr = we
              owe the party.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Party code
              </Text>
              <Input
                className="w-32"
                value={party}
                onChange={(event) => {
                  setParty(event.target.value);
                  setSelectedMoveId(null);
                }}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Company
              </Text>
              <Input
                className="w-44"
                value={company}
                onChange={(event) => {
                  setCompany(event.target.value);
                  setSelectedMoveId(null);
                }}
              />
            </div>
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
            <Button
              size="small"
              variant="secondary"
              onClick={() =>
                queryClient.invalidateQueries({ queryKey: ["buildkart", "party-statement"] })
              }
            >
              Refresh
            </Button>
          </div>
        </div>

        {statement.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading party statement...
          </Text>
        ) : statement.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(statement.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => statement.refetch()}>
              Retry
            </Button>
          </div>
        ) : !data ? null : (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 12,
                padding: "16px 24px",
              }}
            >
              {[
                ["Opening balance", data.statement.openingMinor],
                ["Debits", data.statement.totals.debitMinor],
                ["Credits", data.statement.totals.creditMinor],
                ["Closing balance", data.statement.totals.closingMinor],
              ].map(([label, value]) => (
                <div
                  key={String(label)}
                  style={{
                    minWidth: 150,
                    flex: "1 1 150px",
                    border: "1px solid #e5e7eb",
                    borderRadius: 8,
                    padding: "10px 12px",
                  }}
                >
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {label}
                  </Text>
                  <Text size="large" weight="plus">
                    {balanceText(Number(value))}
                  </Text>
                </div>
              ))}
              <div
                style={{
                  minWidth: 150,
                  flex: "1 1 150px",
                  border: "1px solid #e5e7eb",
                  borderRadius: 8,
                  padding: "10px 12px",
                }}
              >
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Period
                </Text>
                <Text size="small" weight="plus">
                  {data.statement.from} to {data.statement.to}
                </Text>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {data.statement.totals.count} movements
                </Text>
              </div>
            </div>

            {data.statement.lines.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No posted {data.party.code} movements in {period} for {data.company}.
                </Text>
                <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                  Try another period, party code or company (credit/debit notes and invoices
                  appear here once posted).
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Date</Table.HeaderCell>
                      <Table.HeaderCell>Document</Table.HeaderCell>
                      <Table.HeaderCell>Move</Table.HeaderCell>
                      <Table.HeaderCell>Reference / description</Table.HeaderCell>
                      <Table.HeaderCell>Account</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Debit</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Credit</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Running</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {data.statement.lines.map((line) => (
                      <Table.Row key={line.lineId}>
                        <Table.Cell>{line.date}</Table.Cell>
                        <Table.Cell>
                          <StatusBadge color={docColor(line.documentType)}>
                            {line.documentType}
                          </StatusBadge>
                        </Table.Cell>
                        <Table.Cell>
                          <div>{line.moveNumber ?? "-"}</div>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {line.journalCode}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <div style={{ maxWidth: 280 }}>{line.description ?? "-"}</div>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {line.reference ?? "-"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          {line.accountCode} {line.accountName}
                        </Table.Cell>
                        <Table.Cell className="text-right">{inr(line.debitMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(line.creditMinor)}</Table.Cell>
                        <Table.Cell className="text-right">
                          {balanceText(line.runningMinor)}
                        </Table.Cell>
                        <Table.Cell>
                          <Button
                            size="small"
                            variant="secondary"
                            onClick={() =>
                              setSelectedMoveId(
                                selectedMoveId === line.moveId ? null : line.moveId,
                              )
                            }
                          >
                            {selectedMoveId === line.moveId ? "Hide" : "Voucher"}
                          </Button>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}

            {selectedMoveId !== null ? (
              <div style={{ padding: "16px 24px" }}>
                <div className="mb-2 flex flex-wrap items-center gap-2">
                  <Text size="small" weight="plus">
                    Voucher {voucher.data?.voucher.number ?? `#${selectedMoveId}`}
                  </Text>
                  {voucher.data ? (
                    <StatusBadge
                      color={voucher.data.voucher.totals.balanced ? "green" : "red"}
                    >
                      {voucher.data.voucher.totals.balanced ? "balanced" : "unbalanced"}
                    </StatusBadge>
                  ) : null}
                  {voucher.data ? (
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {voucher.data.voucher.date} · {voucher.data.voucher.journalCode}{" "}
                      {voucher.data.voucher.journalName} · {voucher.data.voucher.state}
                    </Text>
                  ) : null}
                </div>
                {voucher.isPending ? (
                  <Text size="small" className="text-ui-fg-subtle">
                    Loading voucher...
                  </Text>
                ) : voucher.isError ? (
                  <Text size="small" className="text-ui-fg-error">
                    {(voucher.error as Error).message}
                  </Text>
                ) : voucher.data ? (
                  <div className="overflow-x-auto">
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
                              {line.accountCode} {line.accountName}
                            </Table.Cell>
                            <Table.Cell>
                              {line.partyCode ? `${line.partyCode} ${line.partyName ?? ""}` : "-"}
                            </Table.Cell>
                            <Table.Cell>{line.description ?? "-"}</Table.Cell>
                            <Table.Cell className="text-right">
                              {inr(line.debitMinor)}
                            </Table.Cell>
                            <Table.Cell className="text-right">
                              {inr(line.creditMinor)}
                            </Table.Cell>
                          </Table.Row>
                        ))}
                        <Table.Row>
                          <Table.Cell>
                            <Text weight="plus">Total</Text>
                          </Table.Cell>
                          <Table.Cell />
                          <Table.Cell>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              Ref {voucher.data.voucher.reference ?? "-"}
                            </Text>
                          </Table.Cell>
                          <Table.Cell className="text-right">
                            <Text weight="plus">
                              {inr(voucher.data.voucher.totals.debitMinor)}
                            </Text>
                          </Table.Cell>
                          <Table.Cell className="text-right">
                            <Text weight="plus">
                              {inr(voucher.data.voucher.totals.creditMinor)}
                            </Text>
                          </Table.Cell>
                        </Table.Row>
                      </Table.Body>
                    </Table>
                  </div>
                ) : null}
              </div>
            ) : null}
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
