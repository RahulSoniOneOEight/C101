import { TruckFast } from "@medusajs/icons";
import {
  Button,
  Container,
  Heading,
  Input,
  Select,
  StatusBadge,
  Table,
  Text,
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import { useCallback, useEffect, useMemo, useState } from "react";
import { shortReference } from "../../lib/format";

declare const __BACKEND_URL__: string;

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Pickup",
  icon: TruckFast,
  rank: 52,
};

type PickupStatus = "awaiting_pickup" | "ready_for_pickup" | "collected" | "cancelled";

type PickupOrder = {
  orderGroupId: string;
  orderNumber: string | null;
  buyerName: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  totalMinor: number;
  currency: string;
  pickup: {
    city?: string;
    state?: string;
    postal_code?: string;
    hours?: string;
    point_name?: string | null;
    seller_name?: string | null;
  } | null;
  items: Array<{ title?: string; sku?: string | null; quantity?: number }>;
  status: PickupStatus;
  readyAt: string | null;
  otpExpiresAt: string | null;
  otpAttempts: number;
  collectedAt: string | null;
  collectionMethod: "cash" | "upi" | null;
  version: number;
  createdAt: string;
};

type ActionState = {
  orderGroupId: string;
  mode: "ready" | "collect";
} | null;

async function requestJson<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${__BACKEND_URL__}${path}`, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await response.json().catch(() => ({}))) as T & {
    message?: string;
    detail?: string;
  };
  if (!response.ok) {
    throw new Error(body.message ?? body.detail ?? `Request failed (${response.status}).`);
  }
  return body;
}

function money(minor: number, currency: string): string {
  try {
    return new Intl.NumberFormat("en-IN", {
      style: "currency",
      currency: currency || "INR",
      maximumFractionDigits: 0,
    }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(0)}`;
  }
}

function when(value: string | null): string {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return value;
  return date.toLocaleString("en-IN", { dateStyle: "medium", timeStyle: "short" });
}

const STATUS_LABEL: Record<PickupStatus, string> = {
  awaiting_pickup: "Awaiting pickup",
  ready_for_pickup: "Ready for pickup",
  collected: "Collected",
  cancelled: "Cancelled",
};

const STATUS_COLOR: Record<PickupStatus, "orange" | "blue" | "green" | "grey"> = {
  awaiting_pickup: "orange",
  ready_for_pickup: "blue",
  collected: "green",
  cancelled: "grey",
};

export default function PickupQueuePage() {
  const [orders, setOrders] = useState<PickupOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [action, setAction] = useState<ActionState>(null);
  const [busy, setBusy] = useState(false);
  const [otp, setOtp] = useState("");
  const [method, setMethod] = useState<"cash" | "upi">("cash");

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const data = await requestJson<{ items: PickupOrder[] }>(
        "/vendor/buildkart/pickup/orders",
      );
      setOrders(data.items ?? []);
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const value = { awaiting: 0, ready: 0, collected: 0 };
    for (const order of orders) {
      if (order.status === "awaiting_pickup") value.awaiting += 1;
      if (order.status === "ready_for_pickup") value.ready += 1;
      if (order.status === "collected") value.collected += 1;
    }
    return value;
  }, [orders]);

  const markReady = async (order: PickupOrder) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await requestJson<{
        email_sent?: boolean;
        email_warning?: string | null;
        order?: PickupOrder;
      }>(`/vendor/buildkart/pickup/orders/${encodeURIComponent(order.orderGroupId)}/ready`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setNotice(
        result.email_warning
          ? `Collection code issued for ${order.orderNumber ?? shortReference("OG", order.orderGroupId)}. ${result.email_warning}`
          : `Collection code issued and emailed to the buyer for ${order.orderNumber ?? shortReference("OG", order.orderGroupId)}.`,
      );
      await load();
    } catch (caught) {
      setError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const collect = async (order: PickupOrder) => {
    setBusy(true);
    setError(null);
    setNotice(null);
    try {
      const result = await requestJson<{
        cod_recorded?: boolean;
        cod_warning?: string | null;
      }>(`/vendor/buildkart/pickup/orders/${encodeURIComponent(order.orderGroupId)}/collect`, {
        method: "POST",
        body: JSON.stringify({ otp, payment_method: method }),
      });
      setNotice(
        result.cod_warning
          ? `Collected ${order.orderNumber ?? shortReference("OG", order.orderGroupId)}. Payment was taken, but the COD ledger did not record it: ${result.cod_warning}`
          : `Collected ${order.orderNumber ?? shortReference("OG", order.orderGroupId)} (${method.toUpperCase()}).`,
      );
      setAction(null);
      setOtp("");
      await load();
    } catch (caught) {
      setError((caught as Error).message);
      await load();
    } finally {
      setBusy(false);
    }
  };

  return (
    <SingleColumnPage>
      <div className="flex flex-col gap-y-3">
        <Container className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
            <div>
              <Heading level="h1">Pickup queue</Heading>
              <Text size="small" className="text-ui-fg-subtle">
                Mark orders ready to send the buyer a 6-digit collection code, then confirm the code
                and payment at hand-over.
              </Text>
            </div>
            <Button size="small" variant="secondary" onClick={() => void load()} disabled={loading}>
              Refresh
            </Button>
          </div>
          {error ? (
            <Text size="small" className="px-6 pb-4 text-ui-fg-error">{error}</Text>
          ) : null}
          {notice ? (
            <Text size="small" className="px-6 pb-4 text-ui-fg-subtle">{notice}</Text>
          ) : null}
        </Container>

        <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
          <Container className="p-4">
            <Text size="xsmall" className="text-ui-fg-subtle">Awaiting pickup</Text>
            <Text size="large" weight="plus">{counts.awaiting}</Text>
          </Container>
          <Container className="p-4">
            <Text size="xsmall" className="text-ui-fg-subtle">Ready for pickup</Text>
            <Text size="large" weight="plus">{counts.ready}</Text>
          </Container>
          <Container className="p-4">
            <Text size="xsmall" className="text-ui-fg-subtle">Collected</Text>
            <Text size="large" weight="plus">{counts.collected}</Text>
          </Container>
        </div>

        <Container className="p-0">
          {loading ? (
            <Text size="small" className="px-6 py-8 text-ui-fg-subtle">Loading pickup orders…</Text>
          ) : orders.length === 0 ? (
            <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
              No pickup orders yet. Orders placed with “Pickup from the seller” appear here.
            </Text>
          ) : (
            <div style={{ overflowX: "auto" }}>
              <Table aria-label="Pickup orders">
                <caption className="sr-only">Pickup orders</caption>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Order</Table.HeaderCell>
                    <Table.HeaderCell>Buyer</Table.HeaderCell>
                    <Table.HeaderCell>Items</Table.HeaderCell>
                    <Table.HeaderCell>Pay at pickup</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                    <Table.HeaderCell>Action</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {orders.map((order) => {
                    const open = action?.orderGroupId === order.orderGroupId;
                    return (
                      <Table.Row key={order.orderGroupId}>
                        <Table.Cell>
                          <Text size="small" weight="plus">
                            {order.orderNumber ?? shortReference("OG", order.orderGroupId)}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {when(order.createdAt ?? null)}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small">{order.buyerName ?? "Buyer"}</Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {order.buyerEmail ?? ""} {order.buyerPhone ?? ""}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          {order.items.map((item, index) => (
                            <Text key={index} size="xsmall" className="text-ui-fg-subtle">
                              {item.quantity ?? 1} × {item.title ?? item.sku ?? "Item"}
                            </Text>
                          ))}
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small" weight="plus">
                            {money(order.totalMinor, order.currency)}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {order.collectionMethod ? `Paid by ${order.collectionMethod.toUpperCase()}` : "Cash or UPI"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge color={STATUS_COLOR[order.status]}>
                            {STATUS_LABEL[order.status]}
                          </StatusBadge>
                          {order.status === "ready_for_pickup" ? (
                            <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                              Code valid until {when(order.otpExpiresAt)}
                            </Text>
                          ) : null}
                          {order.status === "collected" ? (
                            <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                              {when(order.collectedAt)}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          {order.status === "awaiting_pickup" ? (
                            <Button
                              size="small"
                              variant="primary"
                              disabled={busy}
                              onClick={() => void markReady(order)}
                            >
                              Mark ready
                            </Button>
                          ) : null}
                          {order.status === "ready_for_pickup" && !open ? (
                            <div className="flex gap-2">
                              <Button
                                size="small"
                                variant="primary"
                                disabled={busy}
                                onClick={() => {
                                  setAction({ orderGroupId: order.orderGroupId, mode: "collect" });
                                  setOtp("");
                                  setMethod("cash");
                                }}
                              >
                                Collect
                              </Button>
                              <Button
                                size="small"
                                variant="secondary"
                                disabled={busy}
                                onClick={() => void markReady(order)}
                              >
                                New code
                              </Button>
                            </div>
                          ) : null}
                          {order.status === "ready_for_pickup" && open ? (
                            <div className="flex flex-col gap-2 py-1">
                              <Input
                                size="small"
                                placeholder="6-digit code"
                                inputMode="numeric"
                                maxLength={6}
                                value={otp}
                                onChange={(event) =>
                                  setOtp(event.target.value.replace(/\D/g, "").slice(0, 6))
                                }
                                aria-label="Collection code"
                              />
                              <Select value={method} onValueChange={(value) => setMethod(value as "cash" | "upi")}>
                                <Select.Trigger>
                                  <Select.Value />
                                </Select.Trigger>
                                <Select.Content>
                                  <Select.Item value="cash">Cash</Select.Item>
                                  <Select.Item value="upi">UPI</Select.Item>
                                </Select.Content>
                              </Select>
                              <div className="flex gap-2">
                                <Button
                                  size="small"
                                  variant="primary"
                                  disabled={busy || otp.length !== 6}
                                  onClick={() => void collect(order)}
                                >
                                  Confirm collection
                                </Button>
                                <Button
                                  size="small"
                                  variant="secondary"
                                  disabled={busy}
                                  onClick={() => {
                                    setAction(null);
                                    setOtp("");
                                  }}
                                >
                                  Cancel
                                </Button>
                              </div>
                            </div>
                          ) : null}
                          {order.status === "collected" || order.status === "cancelled" ? (
                            <Text size="xsmall" className="text-ui-fg-subtle">—</Text>
                          ) : null}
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
