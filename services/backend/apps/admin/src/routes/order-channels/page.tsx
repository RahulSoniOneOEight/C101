import { Tag } from "@medusajs/icons";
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
import { useQuery } from "@tanstack/react-query";
import { Link, useSearchParams } from "react-router-dom";
import {
  fetchOrderChannels,
  type OrderChannel,
  type OrderChannelItem,
  type OrderView,
} from "../../lib/order-channels";

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Order channels",
  icon: Tag,
  rank: 70,
  nested: "orders",
};

const CHANNELS: Array<{ value: OrderChannel; label: string }> = [
  { value: "all", label: "All orders" },
  { value: "b2c", label: "B2C" },
  { value: "b2b", label: "B2B" },
];

const VIEWS: Array<{ value: OrderView; label: string; empty: string }> = [
  { value: "all", label: "Everything", empty: "orders yet." },
  { value: "unfulfilled", label: "Unfulfilled", empty: "orders waiting to be packed." },
  { value: "cod-pending", label: "COD pending", empty: "cash still to be collected." },
];

const label = (value: string | null) =>
  value
    ? value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase())
    : "—";

const money = (amount: number | null, currency: string) =>
  amount === null
    ? "—"
    : new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency: currency.toUpperCase(),
        maximumFractionDigits: 0,
      }).format(amount);

const channelBadge = (channel: OrderChannelItem["channel"]) => {
  if (channel === "b2b") return <StatusBadge color="blue">B2B</StatusBadge>;
  if (channel === "b2c") return <StatusBadge color="green">B2C</StatusBadge>;
  return <StatusBadge color="grey">Unknown</StatusBadge>;
};

const paymentBadge = (status: string | null) => {
  if (status === "captured") return <StatusBadge color="green">Captured</StatusBadge>;
  if (status === "refunded") return <StatusBadge color="orange">Refunded</StatusBadge>;
  if (status === "canceled") return <StatusBadge color="grey">Canceled</StatusBadge>;
  return <StatusBadge color="orange">Not collected</StatusBadge>;
};

const fulfillmentBadge = (status: string | null) => {
  if (status === "fulfilled" || status === "delivered")
    return <StatusBadge color="green">{label(status)}</StatusBadge>;
  if (status === "partially_fulfilled" || status === "partially_delivered")
    return <StatusBadge color="orange">{label(status)}</StatusBadge>;
  if (status === "canceled") return <StatusBadge color="grey">Canceled</StatusBadge>;
  return <StatusBadge color="orange">Unfulfilled</StatusBadge>;
};

function ChannelFilter({
  active,
  view,
  counts,
}: {
  active: OrderChannel;
  view: OrderView;
  counts: { all: number; b2b: number; b2c: number };
}) {
  return (
    <div className="flex flex-wrap items-center gap-2">
      {CHANNELS.map((channel) => {
        const count =
          channel.value === "all"
            ? counts.all
            : channel.value === "b2b"
              ? counts.b2b
              : counts.b2c;
        return (
          <Button
            key={channel.value}
            size="small"
            variant={active === channel.value ? "primary" : "secondary"}
            asChild
          >
            <Link to={`/order-channels?channel=${channel.value}&view=${view}`}>
              {channel.label}
              <span className="text-ui-fg-muted ml-1 tabular-nums">
                {count}
              </span>
            </Link>
          </Button>
        );
      })}
    </div>
  );
}

/**
 * Saved views over the same list.
 *
 * The native orders table has no place to keep these: its filters are transient and a stray
 * `fulfillment_status` query parameter is rejected as an unrecognised field. These two are the
 * questions the desk asks daily — what still needs packing, and what cash has not come back.
 */
function ViewFilter({
  active,
  channel,
  counts,
}: {
  active: OrderView;
  channel: OrderChannel;
  counts: { all: number; unfulfilled: number; codPending: number };
}) {
  return (
    <div className="flex flex-col gap-2">
      <div className="flex flex-wrap items-center gap-2">
        {VIEWS.map((view) => {
          const count =
            view.value === "all"
              ? counts.all
              : view.value === "unfulfilled"
                ? counts.unfulfilled
                : counts.codPending;
          return (
            <Button
              key={view.value}
              size="small"
              variant={active === view.value ? "primary" : "secondary"}
              asChild
            >
              <Link to={`/order-channels?channel=${channel}&view=${view.value}`}>
                {view.label}
                <span className="text-ui-fg-muted ml-1 tabular-nums">{count}</span>
              </Link>
            </Button>
          );
        })}
      </div>
      <Text size="xsmall" className="text-ui-fg-subtle">
        Unfulfilled means nothing has shipped yet. COD pending means the cash has not been
        collected — cancelled and refunded orders are excluded from both.
      </Text>
    </div>
  );
}

export default function OrderChannelsPage() {
  const [searchParams] = useSearchParams();
  const requestedChannel = searchParams.get("channel");
  const channel: OrderChannel =
    requestedChannel === "b2b" || requestedChannel === "b2c" ? requestedChannel : "all";
  const requestedView = searchParams.get("view");
  const view: OrderView =
    requestedView === "unfulfilled" || requestedView === "cod-pending" ? requestedView : "all";

  const orders = useQuery({
    queryKey: ["buildkart", "order-channels", channel, view],
    queryFn: () => fetchOrderChannels(channel, { limit: 200, view }),
    refetchInterval: 15_000,
  });

  const counts = orders.data?.summary ?? { all: 0, b2b: 0, b2c: 0 };
  const viewCounts = orders.data?.views ?? { all: 0, unfulfilled: 0, codPending: 0 };
  const activeView = VIEWS.find((entry) => entry.value === view) ?? VIEWS[0];

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-4 px-6 py-5">
          <div className="flex flex-col gap-3 md:flex-row md:items-start md:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Heading level="h1">Order channels</Heading>
                <StatusBadge color="orange">Simulated data</StatusBadge>
              </div>
              <Text size="small" className="mt-1 text-ui-fg-subtle">
                Canonical orders separated by the buyer channel stored on the
                order. Open an order to use the native order detail, shipment
                and return surfaces.
              </Text>
            </div>
            <StatusBadge color="grey">
              {orders.data?.count ?? 0} shown
            </StatusBadge>
          </div>
          <ChannelFilter active={channel} view={view} counts={counts} />
          <ViewFilter active={view} channel={channel} counts={viewCounts} />
        </div>

        {orders.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading orders…
          </Text>
        ) : orders.isError || !orders.data ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            Could not load order channels. Retry by reloading the page.
          </Text>
        ) : orders.data.items.length === 0 ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            No {activeView.value === "all" ? "" : `${activeView.label.toLowerCase()} `}
            {activeView.empty}
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Order</Table.HeaderCell>
                  <Table.HeaderCell>Channel</Table.HeaderCell>
                  <Table.HeaderCell>Customer</Table.HeaderCell>
                  <Table.HeaderCell>Placed</Table.HeaderCell>
                  <Table.HeaderCell>Total</Table.HeaderCell>
                  <Table.HeaderCell>Payment</Table.HeaderCell>
                  <Table.HeaderCell>Fulfilment</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {orders.data.items.map((order) => (
                  <Table.Row key={order.id}>
                    <Table.Cell>
                      <Link
                        to={`/orders/${order.id}`}
                        className="text-ui-fg-interactive text-sm font-medium underline underline-offset-2"
                      >
                        #{order.display_id ?? order.id}
                      </Link>
                      <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                        {order.id}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>{channelBadge(order.channel)}</Table.Cell>
                    <Table.Cell>
                      <Text size="small">{order.email ?? "—"}</Text>
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="small">
                        {order.created_at
                          ? new Date(order.created_at).toLocaleString("en-IN", {
                              day: "2-digit",
                              month: "short",
                              year: "numeric",
                              hour: "2-digit",
                              minute: "2-digit",
                            })
                          : "—"}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="small" weight="plus">
                        {money(order.total, order.currency_code)}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>{paymentBadge(order.payment_status)}</Table.Cell>
                    <Table.Cell>{fulfillmentBadge(order.fulfillment_status)}</Table.Cell>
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
