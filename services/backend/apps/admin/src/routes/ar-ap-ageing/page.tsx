import { Clock } from "@medusajs/icons";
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
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";

type Bucket = "current" | "1-30" | "31-60" | "61-90" | "90+";

const BUCKETS: Bucket[] = ["current", "1-30", "31-60", "61-90", "90+"];

type PartyRow = {
  party: string;
  name: string | null;
  buckets: Record<Bucket, number>;
  totalMinor: number;
};

type AgeingResponse = {
  report: {
    asOf: string;
    kind: "receivable" | "payable" | "both";
    buckets: Record<Bucket, number>;
    totalMinor: number;
    parties: PartyRow[];
  };
  company: string;
  open_lines_scanned: number;
  control_accounts?: { receivable: number; payable: number };
};

export const config: RouteConfig = {
  label: "AR / AP ageing",
  icon: Clock,
  rank: 19,
  nested: "/payouts",
};

export default function AgeingPage() {
  const queryClient = useQueryClient();
  const [company, setCompany] = useState("BazarBee Trading");
  const [kind, setKind] = useState<"both" | "receivable" | "payable">("both");
  const [asOf, setAsOf] = useState(todayIso());

  const ageing = useQuery({
    queryKey: ["buildkart", "ageing", company, kind, asOf],
    queryFn: () => {
      const query = new URLSearchParams({ company, kind, as_of: asOf });
      return erpFetch<AgeingResponse>(
        `/admin/buildkart/finance/reports/ageing?${query}`,
      );
    },
  });
  const data = ageing.data;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">AR / AP ageing</Heading>
              {data ? <StatusBadge color="blue">{data.company}</StatusBadge> : null}
              {data ? <StatusBadge color="grey">as of {data.report.asOf}</StatusBadge> : null}
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Open posted receivable/payable lines bucketed by days past due. Party codes link
              to the party statement page.
            </Text>
          </div>
          <div className="flex flex-wrap items-end gap-2">
            <div className="flex items-end gap-1">
              {(
                [
                  ["both", "Both"],
                  ["receivable", "Receivable"],
                  ["payable", "Payable"],
                ] as Array<[typeof kind, string]>
              ).map(([value, label]) => (
                <Button
                  key={value}
                  size="small"
                  variant={kind === value ? "primary" : "secondary"}
                  onClick={() => setKind(value)}
                >
                  {label}
                </Button>
              ))}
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
                queryClient.invalidateQueries({ queryKey: ["buildkart", "ageing"] })
              }
            >
              Refresh
            </Button>
          </div>
        </div>

        {ageing.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading ageing...
          </Text>
        ) : ageing.isError ? (
          <div className="flex items-center gap-3 px-6 py-6">
            <Text size="small" className="text-ui-fg-error">
              {(ageing.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => ageing.refetch()}>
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
              {([...BUCKETS, "total"] as Array<Bucket | "total">).map((bucket) => (
                <div
                  key={bucket}
                  style={{
                    minWidth: 125,
                    flex: "1 1 125px",
                    border: "1px solid #e5e7eb",
                    borderRadius: 8,
                    padding: "10px 12px",
                  }}
                >
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    {bucket === "total" ? "Total open" : bucket === "current" ? "Current" : `${bucket} days`}
                  </Text>
                  <Text size="large" weight="plus">
                    {inr(bucket === "total" ? data.report.totalMinor : data.report.buckets[bucket])}
                  </Text>
                </div>
              ))}
            </div>

            {data.report.parties.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No open {kind === "both" ? "receivable/payable" : kind} items as of{" "}
                  {data.report.asOf} for {data.company}.
                </Text>
                <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                  Scanned {data.open_lines_scanned} unreconciled posted lines across{" "}
                  {data.control_accounts
                    ? `${data.control_accounts.receivable} receivable / ${data.control_accounts.payable} payable control accounts`
                    : "control accounts"}
                  .
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Party</Table.HeaderCell>
                      <Table.HeaderCell>Name</Table.HeaderCell>
                      {BUCKETS.map((bucket) => (
                        <Table.HeaderCell key={bucket} className="text-right">
                          {bucket === "current" ? "Current" : `${bucket} days`}
                        </Table.HeaderCell>
                      ))}
                      <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {data.report.parties.map((party) => (
                      <Table.Row key={party.party}>
                        <Table.Cell>
                          <Text weight="plus">{party.party}</Text>
                        </Table.Cell>
                        <Table.Cell>{party.name ?? "-"}</Table.Cell>
                        {BUCKETS.map((bucket) => (
                          <Table.Cell key={bucket} className="text-right">
                            {party.buckets[bucket] ? inr(party.buckets[bucket]) : "-"}
                          </Table.Cell>
                        ))}
                        <Table.Cell className="text-right">
                          <Text weight="plus">{inr(party.totalMinor)}</Text>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
            <div className="px-6 py-4">
              <Text size="xsmall" className="text-ui-fg-subtle">
                Scanned {data.open_lines_scanned} unreconciled posted lines
                {data.control_accounts
                  ? ` · control accounts: ${data.control_accounts.receivable} receivable, ${data.control_accounts.payable} payable`
                  : ""}
                . Only positive open balances are aged; open party statements are on the Party
                statement screen.
              </Text>
            </div>
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
