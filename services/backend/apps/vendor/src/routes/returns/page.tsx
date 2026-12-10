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
import type { InferClientOutput } from "@mercurjs/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { client } from "../../lib/client";
import {
  CopyableId,
  DemoDataBanner,
  SellerEmptyState,
  SellerErrorState,
} from "../../components/seller-ui";
import {
  formatDateTime,
  shortReference,
  titleCaseLabel,
} from "../../lib/format";

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Returns",
  icon: DocumentText,
  rank: 61,
};

type ReturnList = InferClientOutput<
  typeof client.vendor.buildkart.returns.query
>;
type ReturnCase = ReturnList["items"][number];

const statusColor = (status: string) => {
  if (status === "approved" || status === "closed") return "green" as const;
  if (status === "rejected" || status === "cancelled") return "red" as const;
  return "orange" as const;
};

export default function VendorReturnsPage() {
  const returns = useQuery({
    queryKey: ["buildkart", "seller-returns"],
    queryFn: () => client.vendor.buildkart.returns.query(),
    refetchInterval: 15_000,
  });
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const allReturns = returns.data?.items ?? [];
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const record of allReturns) {
      result.set(record.status, (result.get(record.status) ?? 0) + 1);
    }
    return result;
  }, [allReturns]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allReturns.filter((record) => {
      if (statusFilter !== "all" && record.status !== statusFilter) return false;
      if (!term) return true;
      return [
        shortReference("RET", record.id),
        record.id,
        shortReference("ORD", record.orderId),
        record.orderId,
        titleCaseLabel(record.status),
        titleCaseLabel(record.resolution),
      ]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [allReturns, search, statusFilter]);
  const filtersActive = Boolean(search) || statusFilter !== "all";

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Returns</Heading>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Return cases for your shipments. Operator review remains the
              decision authority in Phase 1; this view shows the current status.
            </Text>
          </div>
          <StatusBadge color="grey">
            {allReturns.length} {allReturns.length === 1 ? "case" : "cases"}
          </StatusBadge>
        </div>
        <DemoDataBanner visible={Boolean(returns.data?.test_data)}>
          Seller return cases are simulated. Opening a case does not issue a refund
          or move stock.
        </DemoDataBanner>
        <div className="flex flex-col gap-2 px-6 py-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="search"
              className="w-full sm:max-w-xs"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search case, order or status"
              aria-label="Search seller returns"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="small"
                variant={statusFilter === "all" ? "primary" : "secondary"}
                onClick={() => setStatusFilter("all")}
              >
                All ({allReturns.length})
              </Button>
              {[...counts.keys()].sort().map((status) => (
                <Button
                  key={status}
                  size="small"
                  variant={statusFilter === status ? "primary" : "secondary"}
                  onClick={() => setStatusFilter(status)}
                >
                  {titleCaseLabel(status)} ({counts.get(status)})
                </Button>
              ))}
              {filtersActive ? (
                <Button
                  size="small"
                  variant="transparent"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              ) : null}
            </div>
          </div>
        </div>
        {returns.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading your returns…
          </Text>
        ) : returns.isError || !returns.data ? (
          <SellerErrorState
            message="Could not load your return cases."
            onRetry={() => returns.refetch()}
          />
        ) : visible.length === 0 ? (
          <SellerEmptyState
            title={filtersActive ? "No returns match" : "No returns yet"}
            description={
              filtersActive
                ? "Clear the search or choose another status."
                : "Return cases for your shipments appear here."
            }
            action={
              filtersActive ? (
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                  }}
                >
                  Clear filters
                </Button>
              ) : null
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <Table aria-label="Seller returns">
              <caption className="sr-only">Seller returns</caption>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Case</Table.HeaderCell>
                  <Table.HeaderCell>Order</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Resolution</Table.HeaderCell>
                  <Table.HeaderCell>Requested</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {visible.map((record: ReturnCase) => (
                  <Table.Row key={record.id}>
                    <Table.Cell className="min-w-[150px]">
                      <CopyableId
                        value={record.id}
                        label="return case ID"
                        display={shortReference("RET", record.id)}
                      />
                    </Table.Cell>
                    <Table.Cell className="min-w-[150px]">
                      <CopyableId
                        value={record.orderId}
                        label="order reference"
                        display={shortReference("ORD", record.orderId)}
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge
                        className="whitespace-nowrap"
                        color={statusColor(record.status)}
                      >
                        {titleCaseLabel(record.status)}
                      </StatusBadge>
                    </Table.Cell>
                    <Table.Cell>{titleCaseLabel(record.resolution)}</Table.Cell>
                    <Table.Cell>{formatDateTime(record.requestedAt)}</Table.Cell>
                    <Table.Cell>
                      <Button asChild size="small" variant="secondary">
                        <Link to={`/returns/${record.id}`}>Open</Link>
                      </Button>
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
