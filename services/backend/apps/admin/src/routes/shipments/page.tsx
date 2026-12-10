import { ArchiveBox } from "@medusajs/icons";
import {
  Button,
  Container,
  Heading,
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
import { formatDateTime, formatNumber, pluralize } from "../../lib/format";
import { shipmentStatus } from "../../lib/status";

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Shipments",
  icon: ArchiveBox,
  rank: 11,
  nested: "/orders",
};

type ShipmentList = InferClientOutput<
  typeof client.admin.buildkart.shipments.query
>;
type Shipment = ShipmentList["items"][number];

const PAGE_SIZE = 25;

export default function ShipmentsPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const orderGroup = searchParams.get("orderGroup");
  const shipments = useQuery({
    queryKey: ["buildkart", "staging-shipments"],
    queryFn: () => client.admin.buildkart.shipments.query(),
    refetchInterval: 15_000,
  });
  const exceptions = useQuery({
    queryKey: ["buildkart", "staging-shipment-exceptions"],
    queryFn: () => client.admin.buildkart.shipmentExceptions.query(),
    refetchInterval: 15_000,
  });
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [page, setPage] = useState(1);

  const allShipments = useMemo(
    () => shipments.data?.items ?? [],
    [shipments.data?.items],
  );
  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const shipment of allShipments) {
      counts.set(shipment.status, (counts.get(shipment.status) ?? 0) + 1);
    }
    return counts;
  }, [allShipments]);
  const filteredShipments = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allShipments.filter((shipment) => {
      if (orderGroup && shipment.orderGroupId !== orderGroup) return false;
      if (statusFilter !== "all" && shipment.status !== statusFilter) return false;
      if (!term) return true;
      return [
        shipment.order_number,
        shipment.customer_name,
        shipment.seller_name,
        shipment.trackingNumber,
        shipment.id,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [allShipments, orderGroup, search, statusFilter]);

  const pageCount = Math.max(1, Math.ceil(filteredShipments.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleShipments = filteredShipments.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );

  return (
    <SingleColumnPage>
      <div className="flex flex-col gap-y-3">
        <Container className="divide-y p-0">
          <PageHeader
            title="Shipments"
            description="Shipments are seller-scoped and persisted with an append-only timeline. No real carrier is called and no money or stock is moved here."
            count={`${formatNumber(allShipments.length)} ${allShipments.length === 1 ? "shipment" : "shipments"}`}
          />
          <TestDataBanner visible={Boolean(shipments.data?.test_data)}>
            Shipments are simulated. Open a shipment to inspect the provider
            timeline; no carrier is called.
          </TestDataBanner>
          {orderGroup ? (
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-ui-border-base px-6 py-3">
              <div className="flex min-w-0 flex-wrap items-center gap-2">
                <Text size="small" weight="plus">
                  Showing one order group
                </Text>
                <CopyableId value={orderGroup} label="order group" />
              </div>
              <Button
                size="small"
                variant="secondary"
                onClick={() => {
                  const next = new URLSearchParams(searchParams);
                  next.delete("orderGroup");
                  setSearchParams(next, { replace: true });
                }}
              >
                Show all shipments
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
                label="Search shipments"
                placeholder="Search order, customer, seller or tracking"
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
                  All ({allShipments.length})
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
                    {shipmentStatus(status).label} ({statusCounts.get(status)})
                  </Button>
                ))}
              </div>
            </div>
          </div>
          {shipments.isPending ? (
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Order</Table.HeaderCell>
                  <Table.HeaderCell>Seller</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Delivery</Table.HeaderCell>
                  <Table.HeaderCell>Tracking</Table.HeaderCell>
                  <Table.HeaderCell>Updated</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <TableSkeleton rows={6} columns={7} />
            </Table>
          ) : shipments.isError || !shipments.data ? (
            <ErrorState
              message="Could not load the shipment queue."
              onRetry={() => shipments.refetch()}
            />
          ) : visibleShipments.length === 0 ? (
            <EmptyState
              title={search || statusFilter !== "all" ? "No shipments match" : "No shipments yet"}
              description={
                search || statusFilter !== "all"
                  ? "Clear the search or choose another status."
                  : "Booking starts when a marketplace allocation is consumed."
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
                <Table aria-label="Shipments">
                  <caption className="sr-only">Shipments</caption>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Order</Table.HeaderCell>
                      <Table.HeaderCell>Seller</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell>Delivery</Table.HeaderCell>
                      <Table.HeaderCell>Tracking</Table.HeaderCell>
                      <Table.HeaderCell>Updated</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {visibleShipments.map((shipment: Shipment) => {
                      const delivered = shipment.lines.reduce(
                        (total, line) => total + line.deliveredQty,
                        0,
                      );
                      const ordered = shipment.lines.reduce(
                        (total, line) => total + line.orderedQty,
                        0,
                      );
                      const badge = shipmentStatus(shipment.status);
                      return (
                        <Table.Row key={shipment.id}>
                          <Table.Cell className="min-w-[210px]">
                            <Text size="small" weight="plus" className="whitespace-nowrap">
                              {shipment.order_number ?? shipment.id}
                            </Text>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {shipment.customer_name ?? "Customer not recorded"}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            <span title={shipment.sellerId}>
                              {shipment.seller_name || shipment.sellerId}
                            </span>
                          </Table.Cell>
                          <Table.Cell>
                            <StatusBadge className="whitespace-nowrap" color={badge.color}>{badge.label}</StatusBadge>
                          </Table.Cell>
                          <Table.Cell>
                            <Text size="small" weight="plus">
                              {delivered}/{ordered} units
                            </Text>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {shipment.proofRef ? "Proof captured" : "No proof"}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>{shipment.trackingNumber || "—"}</Table.Cell>
                          <Table.Cell>{formatDateTime(shipment.updatedAt)}</Table.Cell>
                          <Table.Cell>
                            <Button asChild size="small" variant="secondary">
                              <Link to={`/shipments/${shipment.id}`}>Open</Link>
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
                total={filteredShipments.length}
                onPrevious={() => setPage((value) => Math.max(1, value - 1))}
                onNext={() => setPage((value) => Math.min(pageCount, value + 1))}
              />
            </>
          )}
        </Container>

        <Container className="divide-y p-0">
          <div className="flex items-center justify-between px-6 py-5">
            <div>
              <Heading level="h2">Exceptions</Heading>
              <Text size="small" className="mt-1 text-ui-fg-subtle">
                Failed, damaged, lost, RTO and stale shipments. Reconcile from
                the shipment detail.
              </Text>
            </div>
            <StatusBadge color="red">
              {pluralize(exceptions.data?.items.length ?? 0, "open exception")}
            </StatusBadge>
          </div>
          {exceptions.isPending ? (
            <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
              Loading exceptions…
            </Text>
          ) : exceptions.isError ? (
            <ErrorState
              message="Could not load the exception queue."
              onRetry={() => exceptions.refetch()}
            />
          ) : (exceptions.data?.items.length ?? 0) === 0 ? (
            <EmptyState
              title="No shipment exceptions"
              description="Failed, damaged, lost and RTO shipments appear here."
            />
          ) : (
            <div className="overflow-x-auto">
              <Table aria-label="Shipment exceptions">
                <caption className="sr-only">Shipment exceptions</caption>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Order</Table.HeaderCell>
                    <Table.HeaderCell>Customer</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                    <Table.HeaderCell>Updated</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {exceptions.data?.items.map((shipment: Shipment) => {
                    const badge = shipmentStatus(shipment.status);
                    return (
                      <Table.Row key={shipment.id}>
                        <Table.Cell className="min-w-[200px]">
                          <Text size="small" weight="plus" className="whitespace-nowrap">
                            {shipment.order_number ?? shipment.id}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {shipment.customer_name ?? "Customer not recorded"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          {shipment.destination_city ?? "—"}
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge color={badge.color}>{badge.label}</StatusBadge>
                        </Table.Cell>
                        <Table.Cell>{formatDateTime(shipment.updatedAt)}</Table.Cell>
                        <Table.Cell>
                          <Button asChild size="small" variant="secondary">
                            <Link to={`/shipments/${shipment.id}`}>Inspect</Link>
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
      </div>
    </SingleColumnPage>
  );
}
