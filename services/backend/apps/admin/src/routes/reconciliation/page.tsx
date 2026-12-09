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
  sellerId: string;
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
};

export const config: RouteConfig = {
  label: "Reconciliation",
  icon: ChartBar,
  rank: 13,
  nested: "/payouts",
};

const backend = __BACKEND_URL__.replace(/\/$/, "");
const currentPeriod = new Date().toISOString().slice(0, 7);

async function fetchReconciliation(
  period: string,
  company: string,
): Promise<Reconciliation> {
  const query = new URLSearchParams({ period, company });
  const response = await fetch(
    `${backend}/admin/buildkart/finance/reconciliation/cod?${query}`,
    { credentials: "include" },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `Reconciliation failed (${response.status}).`);
  }
  return (await response.json()) as Reconciliation;
}

const money = (minor: number) =>
  `₹${(minor / 100).toLocaleString("en-IN", {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  })}`;
const statusColor = (status: Row["status"]) => (status === "matched" ? "green" : "red");

export default function ReconciliationPage() {
  const queryClient = useQueryClient();
  const [period, setPeriod] = useState(currentPeriod);
  const [company, setCompany] = useState("BazarBee India");
  const reconciliation = useQuery({
    queryKey: ["buildkart", "reconciliation", period, company],
    queryFn: () => fetchReconciliation(period, company),
    refetchInterval: 30_000,
  });
  const data = reconciliation.data;
  const totalDifference = data
    ? Math.abs(data.adminDuesTotalMinor - data.trytonDuesTotalMinor)
      + Math.abs(data.adminReceiptsTotalMinor - data.trytonReceiptsTotalMinor)
    : 0;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Admin ↔ Tryton reconciliation</Heading>
              <StatusBadge color="blue">COD dues & receipts</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Compares the admin COD dues/receipt ledger with posted Tryton journals by
              seller and period. Unexplained difference should be zero before close.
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
                  queryKey: ["buildkart", "reconciliation"],
                })
              }
            >
              Refresh
            </Button>
          </div>
        </div>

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
              ["Admin dues", data.adminDuesTotalMinor],
              ["Tryton dues", data.trytonDuesTotalMinor],
              ["Admin receipts", data.adminReceiptsTotalMinor],
              ["Tryton receipts", data.trytonReceiptsTotalMinor],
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
            <div
              style={{
                minWidth: 170,
                flex: "1 1 170px",
                border: `1px solid ${totalDifference === 0 ? "#86efac" : "#fca5a5"}`,
                borderRadius: 8,
                padding: "10px 12px",
                background: totalDifference === 0 ? "#f0fdf4" : "#fef2f2",
              }}
            >
              <Text size="xsmall" className="text-ui-fg-subtle">
                Unexplained difference
              </Text>
              <Text size="large" weight="plus">
                {money(totalDifference)}
              </Text>
            </div>
          </div>
        ) : null}

        {reconciliation.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading reconciliation…
          </Text>
        ) : reconciliation.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            {(reconciliation.error as Error).message}
          </Text>
        ) : (data?.rows.length ?? 0) === 0 ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            No admin COD dues for {period}.
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Seller</Table.HeaderCell>
                  <Table.HeaderCell>Admin dues</Table.HeaderCell>
                  <Table.HeaderCell>Tryton dues</Table.HeaderCell>
                  <Table.HeaderCell>Dues Δ</Table.HeaderCell>
                  <Table.HeaderCell>Admin receipts</Table.HeaderCell>
                  <Table.HeaderCell>Tryton receipts</Table.HeaderCell>
                  <Table.HeaderCell>Receipts Δ</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {data?.rows.map((row) => (
                  <Table.Row key={row.sellerId}>
                    <Table.Cell>
                      <Text size="small" weight="plus">
                        {row.sellerId}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>{money(row.adminDuesMinor)}</Table.Cell>
                    <Table.Cell>{money(row.trytonDuesMinor)}</Table.Cell>
                    <Table.Cell>{money(row.duesDifferenceMinor)}</Table.Cell>
                    <Table.Cell>{money(row.adminReceiptsMinor)}</Table.Cell>
                    <Table.Cell>{money(row.trytonReceiptsMinor)}</Table.Cell>
                    <Table.Cell>{money(row.receiptsDifferenceMinor)}</Table.Cell>
                    <Table.Cell>
                      <StatusBadge color={statusColor(row.status)}>
                        {row.status}
                      </StatusBadge>
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}
      </Container>
    </SingleColumnPage>
  );
}
