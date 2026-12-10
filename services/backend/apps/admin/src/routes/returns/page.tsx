import { DocumentText } from "@medusajs/icons";
import {
  Button,
  Container,
  StatusBadge,
  Table,
  Text,
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import type { InferClientOutput } from "@mercurjs/client";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { client } from "../../lib/client";
import {
  CopyableId,
  EmptyState,
  ErrorState,
  PageHeader,
  Pagination,
  SearchField,
  TableSkeleton,
  TestDataBanner,
} from "../../components/admin-primitives";
import { formatDateTime, formatNumber, pluralize, titleCaseLabel } from "../../lib/format";
import { returnCaseStatus } from "../../lib/status";

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Returns",
  icon: DocumentText,
  rank: 12,
  nested: "/orders",
};

type ReturnList = InferClientOutput<
  typeof client.admin.buildkart.returns.query
>;
type ReturnCase = ReturnList["items"][number];

const PAGE_SIZE = 25;

export default function ReturnsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const orderGroup = searchParams.get("orderGroup");
  const order = searchParams.get("order");
  const returns = useQuery({
    queryKey: ["buildkart", "staging-returns"],
    queryFn: () => client.admin.buildkart.returns.query(),
    refetchInterval: 15_000,
  });
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const allReturns = useMemo(
    () => returns.data?.items ?? [],
    [returns.data?.items],
  );
  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const record of allReturns) {
      counts.set(record.status, (counts.get(record.status) ?? 0) + 1);
    }
    return counts;
  }, [allReturns]);
  const filteredReturns = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allReturns.filter((record) => {
      if (orderGroup && record.orderGroupId !== orderGroup) return false;
      if (order && record.orderId !== order) return false;
      if (statusFilter !== "all" && record.status !== statusFilter) return false;
      if (!term) return true;
      return [
        record.order_number,
        record.orderId,
        record.customer_name,
        record.userId,
        record.reasonCode,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [allReturns, order, orderGroup, search, statusFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredReturns.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleReturns = filteredReturns.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <PageHeader
          title="Returns"
          description="Workflow evidence only. Approving or rejecting a return does not issue a refund, move money or move Tryton stock."
          count={`${formatNumber(allReturns.length)} ${allReturns.length === 1 ? "case" : "cases"}`}
        />
        <TestDataBanner visible={Boolean(returns.data?.test_data)}>
          Return cases are simulated. Decisions here record workflow evidence
          only; no refund or stock movement is posted.
        </TestDataBanner>
        {orderGroup || order ? (
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ui-border-base px-6 py-3">
            <div className="flex min-w-0 flex-wrap items-center gap-2">
              <Text size="small" weight="plus">
                Showing returns for one order
              </Text>
              <CopyableId value={orderGroup ?? order!} label="order reference" />
            </div>
            <Button
              size="small"
              variant="secondary"
              onClick={() => {
                const next = new URLSearchParams(searchParams);
                next.delete("orderGroup");
                next.delete("order");
                setSearchParams(next, { replace: true });
              }}
            >
              Show all returns
            </Button>
          </div>
        ) : null}
        <div className="flex flex-col gap-2 px-6 py-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <SearchField
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              label="Search returns"
              placeholder="Search order, customer or reason"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="small"
                variant={statusFilter === "all" ? "primary" : "secondary"}
                onClick={() => {
                  setStatusFilter("all");
                  setPage(1);
                }}
              >
                All ({allReturns.length})
              </Button>
              {[...statusCounts.keys()].sort().map((status) => (
                <Button
                  key={status}
                  size="small"
                  variant={statusFilter === status ? "primary" : "secondary"}
                  onClick={() => {
                    setStatusFilter(status);
                    setPage(1);
                  }}
                >
                  {returnCaseStatus(status).label} ({statusCounts.get(status)})
                </Button>
              ))}
            </div>
          </div>
        </div>
        {returns.isPending ? (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>Order</Table.HeaderCell>
                <Table.HeaderCell>Customer</Table.HeaderCell>
                <Table.HeaderCell>Status</Table.HeaderCell>
                <Table.HeaderCell>Reason / resolution</Table.HeaderCell>
                <Table.HeaderCell>Quantity</Table.HeaderCell>
                <Table.HeaderCell>Decision</Table.HeaderCell>
                <Table.HeaderCell>Requested</Table.HeaderCell>
                <Table.HeaderCell />
              </Table.Row>
            </Table.Header>
            <TableSkeleton rows={6} columns={8} />
          </Table>
        ) : returns.isError || !returns.data ? (
          <ErrorState
            message="Could not load simulated returns."
            onRetry={() => returns.refetch()}
          />
        ) : visibleReturns.length === 0 ? (
          <EmptyState
            title={search || statusFilter !== "all" ? "No returns match" : "No returns yet"}
            description={
              search || statusFilter !== "all"
                ? "Clear the search or choose another status."
                : "Return requests appear here after a buyer or seller opens a case."
            }
            action={
              search || statusFilter !== "all" ? (
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                    setPage(1);
                  }}
                >
                  Clear filters
                </Button>
              ) : null
            }
          />
        ) : (
          <>
            <div className="overflow-x-auto">
              <Table aria-label="Return cases">
                <caption className="sr-only">Return cases</caption>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Order</Table.HeaderCell>
                    <Table.HeaderCell>Customer</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                    <Table.HeaderCell>Reason / resolution</Table.HeaderCell>
                    <Table.HeaderCell>Quantity</Table.HeaderCell>
                    <Table.HeaderCell>Decision</Table.HeaderCell>
                    <Table.HeaderCell>Requested</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {visibleReturns.map((record: ReturnCase) => {
                    const requested = record.lines.reduce(
                      (total, line) => total + line.requestedQty,
                      0,
                    );
                    const approved = record.lines.reduce(
                      (total, line) => total + (line.approvedQty ?? 0),
                      0,
                    );
                    const badge = returnCaseStatus(record.status);
                    return (
                      <Table.Row key={record.id}>
                        <Table.Cell className="min-w-[200px]">
                          <Link
                            to={`/returns/${record.id}`}
                            className="text-ui-fg-interactive whitespace-nowrap text-sm font-medium underline underline-offset-2"
                          >
                            {record.order_number ?? record.orderId}
                          </Link>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {pluralize(record.lines.length, "line")}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small" weight="plus">
                            {record.customer_name ?? "Guest customer"}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {record.destination_city ?? "—"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge className="whitespace-nowrap" color={badge.color}>{badge.label}</StatusBadge>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small" weight="plus">
                            {titleCaseLabel(record.reasonCode)}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {titleCaseLabel(record.resolution)}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small" weight="plus">
                            {requested} requested
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {record.status === "approved"
                              ? `${approved} approved`
                              : `${record.lines.length} line(s)`}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small" weight="plus">
                            {record.decidedBy ?? "Awaiting operator"}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {record.decisionComment ?? "No decision note"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>{formatDateTime(record.requestedAt)}</Table.Cell>
                        <Table.Cell>
                          <Button asChild size="small" variant="secondary">
                            <Link to={`/returns/${record.id}`}>Open</Link>
                          </Button>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table>
            </div>
            <Pagination
              page={currentPage}
              pageSize={PAGE_SIZE}
              total={filteredReturns.length}
              onPrevious={() => setPage((value) => Math.max(1, value - 1))}
              onNext={() => setPage((value) => Math.min(pageCount, value + 1))}
            />
          </>
        )}
      </Container>
    </SingleColumnPage>
  );
}
