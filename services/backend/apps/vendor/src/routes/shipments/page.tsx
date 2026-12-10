import { ArchiveBox } from "@medusajs/icons";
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
  label: "Shipments",
  icon: ArchiveBox,
  rank: 60,
};

type ShipmentList = InferClientOutput<
  typeof client.vendor.buildkart.shipments.query
>;
type Shipment = ShipmentList["items"][number];

const statusColor = (status: string) => {
  if (status === "delivered" || status === "rto_delivered") return "green" as const;
  if (["delivery_failed", "damaged", "lost"].includes(status)) return "red" as const;
  if (["in_transit", "out_for_delivery", "picked_up"].includes(status)) return "blue" as const;
  return "orange" as const;
};

export default function VendorShipmentsPage() {
  const shipments = useQuery({
    queryKey: ["buildkart", "seller-shipments"],
    queryFn: () => client.vendor.buildkart.shipments.query(),
    refetchInterval: 15_000,
  });
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const allShipments = shipments.data?.items ?? [];
  const counts = useMemo(() => {
    const result = new Map<string, number>();
    for (const shipment of allShipments) {
      result.set(shipment.status, (result.get(shipment.status) ?? 0) + 1);
    }
    return result;
  }, [allShipments]);
  const visible = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allShipments.filter((shipment) => {
      if (statusFilter !== "all" && shipment.status !== statusFilter) return false;
      if (!term) return true;
      return [
        shortReference("SHP", shipment.id),
        shipment.id,
        shortReference("ORD", shipment.orderGroupId),
        shipment.orderGroupId,
        shipment.trackingNumber,
        titleCaseLabel(shipment.status),
      ]
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [allShipments, search, statusFilter]);
  const filtersActive = Boolean(search) || statusFilter !== "all";

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Shipments</Heading>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Only your seller shipments are shown. Update pickup, transit,
              failed-attempt or delivered status here.
            </Text>
          </div>
          <StatusBadge color="grey">
            {allShipments.length} {allShipments.length === 1 ? "shipment" : "shipments"}
          </StatusBadge>
        </div>
        <DemoDataBanner visible={Boolean(shipments.data?.test_data)}>
          Seller shipments are simulated. No carrier is called and no money or stock
          moves from this page.
        </DemoDataBanner>
        <div className="flex flex-col gap-2 px-6 py-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <Input
              type="search"
              className="w-full sm:max-w-xs"
              value={search}
              onChange={(event) => setSearch(event.target.value)}
              placeholder="Search shipment or tracking"
              aria-label="Search seller shipments"
            />
            <div className="flex flex-wrap items-center gap-2">
              <Button
                size="small"
                variant={statusFilter === "all" ? "primary" : "secondary"}
                onClick={() => setStatusFilter("all")}
              >
                All ({allShipments.length})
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
        {shipments.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading your shipments…
          </Text>
        ) : shipments.isError || !shipments.data ? (
          <SellerErrorState
            message="Could not load your shipments."
            onRetry={() => shipments.refetch()}
          />
        ) : visible.length === 0 ? (
          <SellerEmptyState
            title={filtersActive ? "No shipments match" : "No shipments yet"}
            description={
              filtersActive
                ? "Clear the search or choose another status."
                : "Your shipments appear here when an allocation is booked."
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
            <Table aria-label="Seller shipments">
              <caption className="sr-only">Seller shipments</caption>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Shipment</Table.HeaderCell>
                  <Table.HeaderCell>Order</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Tracking</Table.HeaderCell>
                  <Table.HeaderCell>Updated</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {visible.map((shipment: Shipment) => (
                  <Table.Row key={shipment.id}>
                    <Table.Cell className="min-w-[150px]">
                      <CopyableId
                        value={shipment.id}
                        label="shipment ID"
                        display={shortReference("SHP", shipment.id)}
                      />
                    </Table.Cell>
                    <Table.Cell className="min-w-[150px]">
                      <CopyableId
                        value={shipment.orderGroupId}
                        label="order group"
                        display={shortReference("ORD", shipment.orderGroupId)}
                      />
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge
                        className="whitespace-nowrap"
                        color={statusColor(shipment.status)}
                      >
                        {titleCaseLabel(shipment.status)}
                      </StatusBadge>
                    </Table.Cell>
                    <Table.Cell>{shipment.trackingNumber || "—"}</Table.Cell>
                    <Table.Cell>{formatDateTime(shipment.updatedAt)}</Table.Cell>
                    <Table.Cell>
                      <Button asChild size="small" variant="secondary">
                        <Link to={`/shipments/${shipment.id}`}>Update</Link>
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
