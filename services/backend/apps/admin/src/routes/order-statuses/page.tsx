import { ArchiveBox, EllipsisHorizontal } from "@medusajs/icons";
import {
  Button,
  Checkbox,
  Container,
  DropdownMenu,
  Select,
  StatusBadge,
  Table,
  Text,
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import type { InferClientOutput } from "@mercurjs/client";
import { useEffect, useMemo, useState } from "react";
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
import {
  formatDateTime,
  formatMoneyMinor,
  formatNumber,
  formatRelativeDateTime,
  pluralize,
  titleCaseLabel,
} from "../../lib/format";
import {
  deliveryStatus,
  fulfillmentStatus,
  paymentStatus,
  returnStatus,
} from "../../lib/status";

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Fulfillment",
  icon: ArchiveBox,
  rank: 10,
  nested: "/orders",
};

type OrderStatusList = InferClientOutput<
  typeof client.admin.buildkart.orderStatuses.query
>;
type OrderStatus = OrderStatusList["items"][number];
type OrderView =
  | "all"
  | "needs_action"
  | "in_transit"
  | "delivered"
  | "returns"
  | "exceptions"
  | "unlinked";

const VIEWS: Array<{ value: OrderView; label: string; key: keyof OrderStatusList["summary"] }> = [
  { value: "all", label: "All", key: "all" },
  { value: "needs_action", label: "Needs action", key: "needs_action" },
  { value: "in_transit", label: "In transit", key: "in_transit" },
  { value: "delivered", label: "Delivered", key: "delivered" },
  { value: "returns", label: "Returns", key: "returns" },
  { value: "exceptions", label: "Exceptions", key: "exceptions" },
  { value: "unlinked", label: "Unlinked", key: "unlinked" },
];

const FULFILLMENT_OPTIONS = [
  ["all", "All fulfillment"],
  ["unfulfilled", "Unfulfilled"],
  ["in_progress", "In progress"],
  ["partially_fulfilled", "Partially fulfilled"],
  ["fulfilled", "Fulfilled"],
  ["exception", "Exception"],
  ["returned", "Returned"],
] as const;

const DELIVERY_OPTIONS = [
  ["all", "All delivery"],
  ["not_booked", "Not booked"],
  ["in_transit", "In transit"],
  ["out_for_delivery", "Out for delivery"],
  ["partially_delivered", "Partially delivered"],
  ["delivered", "Delivered"],
  ["exception", "Exception"],
  ["returned", "Returned"],
] as const;

const RETURN_OPTIONS = [
  ["all", "All returns"],
  ["none", "No return"],
  ["requested", "Requested"],
  ["in_progress", "In progress"],
  ["closed", "Closed"],
  ["rejected", "Rejected"],
  ["cancelled", "Cancelled"],
] as const;

const PAYMENT_OPTIONS = [
  ["all", "All payments"],
  ["cod", "COD"],
  ["prepaid", "Prepaid"],
  ["pending", "Pending"],
  ["authorized", "Authorized"],
  ["captured", "Paid"],
  ["refunded", "Refunded"],
] as const;

const SORT_OPTIONS = [
  ["latest_update_desc", "Last update"],
  ["created_at_desc", "Newest order"],
  ["total_desc", "Highest total"],
  ["order_number_asc", "Order number"],
  ["customer_asc", "Customer"],
] as const;

const PAGE_SIZE = 25;

function statusLabel(value: string): string {
  return titleCaseLabel(value);
}

function orderLink(row: OrderStatus): string | null {
  if (row.medusa_order_group_id) {
    return `/shipments?orderGroup=${encodeURIComponent(row.medusa_order_group_id)}`;
  }
  return null;
}

function shortCheckoutRef(orderId: string): string {
  const suffix = orderId.replace(/^cart_/, "").slice(-6).toUpperCase();
  return `Checkout #${suffix}`;
}

function returnLink(row: OrderStatus): string {
  return row.medusa_order_group_id
    ? `/returns?orderGroup=${encodeURIComponent(row.medusa_order_group_id)}`
    : `/returns?order=${encodeURIComponent(row.order_id)}`;
}

function csvEscape(value: string | number | null): string {
  const text = value === null ? "" : String(value);
  return `"${text.replace(/"/g, '""')}"`;
}

function downloadCsv(rows: OrderStatus[]) {
  const header = [
    "Order",
    "Checkout reference",
    "Customer",
    "Fulfillment",
    "Delivery",
    "Return",
    "Payment",
    "Total",
    "Destination",
    "Last update",
  ];
  const lines = rows.map((row) =>
    [
      row.order_number,
      shortCheckoutRef(row.order_id),
      row.customer.name ?? "",
      fulfillmentStatus(row.fulfillment_status).label,
      deliveryStatus(row.delivery_status).label,
      returnStatus(row.return_status).label,
      paymentStatus(row.payment.status).label,
      formatMoneyMinor(row.total_minor, row.currency_code),
      [row.destination?.city, row.destination?.region].filter(Boolean).join(", "),
      formatDateTime(row.latest_update),
    ]
      .map(csvEscape)
      .join(","),
  );
  const blob = new Blob([[header.map(csvEscape).join(","), ...lines].join("\n")], {
    type: "text/csv;charset=utf-8",
  });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement("a");
  anchor.href = url;
  anchor.download = `fulfillment-${new Date().toISOString().slice(0, 10)}.csv`;
  anchor.click();
  URL.revokeObjectURL(url);
}

function StatusSelect({
  value,
  onChange,
  label,
  options,
}: {
  value: string;
  onChange: (value: string) => void;
  label: string;
  options: readonly (readonly [string, string])[];
}) {
  return (
    <Select value={value} onValueChange={onChange}>
      <Select.Trigger className="w-full sm:w-44" aria-label={label}>
        <Select.Value />
      </Select.Trigger>
      <Select.Content>
        {options.map(([optionValue, optionLabel]) => (
          <Select.Item key={optionValue} value={optionValue}>
            {optionLabel}
          </Select.Item>
        ))}
      </Select.Content>
    </Select>
  );
}

function OrderCard({
  row,
  selected,
  onSelect,
}: {
  row: OrderStatus;
  selected: boolean;
  onSelect: (checked: boolean) => void;
}) {
  const fulfill = fulfillmentStatus(row.fulfillment_status);
  const delivery = deliveryStatus(row.delivery_status);
  const returns = returnStatus(row.return_status);
  const payment = paymentStatus(row.payment.status);
  return (
    <div
      data-testid="order-card"
      className="rounded-lg border border-ui-border-base bg-ui-bg-base p-4"
    >
      <div className="flex items-start justify-between gap-3">
        <div className="flex min-w-0 items-start gap-3">
          <Checkbox
            checked={selected}
            onCheckedChange={(checked) => onSelect(checked === true)}
            aria-label={`Select order ${row.order_number}`}
          />
          <div className="min-w-0">
            <Text size="small" weight="plus" className="truncate whitespace-nowrap">
              {row.order_number}
            </Text>
            <Text size="xsmall" className="text-ui-fg-subtle">
              {row.customer.name ?? "Customer identity pending"}
            </Text>
            {row.order_number === "Unlinked checkout" ? (
              <Text size="xsmall" className="text-ui-fg-subtle">
                {shortCheckoutRef(row.order_id)}
              </Text>
            ) : null}
          </div>
        </div>
        <DropdownMenu>
          <DropdownMenu.Trigger asChild>
            <Button
              size="small"
              variant="transparent"
              aria-label={`Actions for ${row.order_number}`}
            >
              <EllipsisHorizontal />
            </Button>
          </DropdownMenu.Trigger>
          <DropdownMenu.Content>
            {orderLink(row) ? (
              <DropdownMenu.Item asChild>
                <Link to={orderLink(row)!}>Open shipments</Link>
              </DropdownMenu.Item>
            ) : null}
            <DropdownMenu.Item asChild>
              <Link to={returnLink(row)}>Open returns</Link>
            </DropdownMenu.Item>
            <DropdownMenu.Separator />
            <DropdownMenu.Item onSelect={() => void navigator.clipboard.writeText(row.order_number)}>
              Copy order number
            </DropdownMenu.Item>
            <DropdownMenu.Item onSelect={() => void navigator.clipboard.writeText(row.order_id)}>
              Copy checkout reference
            </DropdownMenu.Item>
          </DropdownMenu.Content>
        </DropdownMenu>
      </div>
      <div className="mt-3 flex flex-wrap gap-1">
        <StatusBadge className="whitespace-nowrap" color={fulfill.color}>{fulfill.label}</StatusBadge>
        <StatusBadge className="whitespace-nowrap" color={delivery.color}>{delivery.label}</StatusBadge>
        <StatusBadge className="whitespace-nowrap" color={returns.color}>{returns.label}</StatusBadge>
        <StatusBadge className="whitespace-nowrap" color={payment.color}>{payment.label}</StatusBadge>
      </div>
      <div className="mt-3 grid grid-cols-2 gap-2 text-xs">
        <div>
          <Text size="xsmall" className="text-ui-fg-subtle">Total</Text>
          <Text size="small" weight="plus">{formatMoneyMinor(row.total_minor, row.currency_code)}</Text>
        </div>
        <div>
          <Text size="xsmall" className="text-ui-fg-subtle">Destination</Text>
          <Text size="small">
            {[row.destination?.city, row.destination?.region].filter(Boolean).join(", ") || "—"}
          </Text>
        </div>
        <div>
          <Text size="xsmall" className="text-ui-fg-subtle">Items / sellers</Text>
          <Text size="small">{pluralize(row.item_count, "item")} · {pluralize(row.seller_count, "seller")}</Text>
        </div>
        <div>
          <Text size="xsmall" className="text-ui-fg-subtle">Updated</Text>
          <Text size="small" title={formatDateTime(row.latest_update)}>{formatRelativeDateTime(row.latest_update)}</Text>
        </div>
      </div>
    </div>
  );
}

export default function OrderStatusesPage() {
  const [searchParams, setSearchParams] = useSearchParams();
  const view = (searchParams.get("view") ?? "all") as OrderView;
  const q = searchParams.get("q") ?? "";
  const fulfillment = searchParams.get("fulfillment") ?? "all";
  const delivery = searchParams.get("delivery") ?? "all";
  const returns = searchParams.get("returns") ?? "all";
  const payment = searchParams.get("payment") ?? "all";
  const sort = searchParams.get("sort") ?? "latest_update_desc";
  const page = Math.max(1, Number.parseInt(searchParams.get("page") ?? "1", 10) || 1);
  const [searchDraft, setSearchDraft] = useState(q);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [retryKey, setRetryKey] = useState(0);

  const setParam = (name: string, value: string) => {
    const next = new URLSearchParams(searchParams);
    if (!value || value === "all") next.delete(name);
    else next.set(name, value);
    if (name !== "page") next.delete("page");
    setSearchParams(next, { replace: true });
  };

  useEffect(() => {
    const timer = window.setTimeout(() => {
      if (searchDraft !== q) setParam("q", searchDraft);
    }, 300);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchDraft, q]);

  useEffect(() => {
    const timer = window.setInterval(() => setRetryKey((key) => key + 1), 15_000);
    return () => window.clearInterval(timer);
  }, []);

  const queryString = useMemo(() => {
    const params = new URLSearchParams({
      view,
      sort,
      page: String(page),
      limit: String(PAGE_SIZE),
    });
    if (q) params.set("q", q);
    if (fulfillment !== "all") params.set("fulfillment", fulfillment);
    if (delivery !== "all") params.set("delivery", delivery);
    if (returns !== "all") params.set("returns", returns);
    if (payment !== "all") params.set("payment", payment);
    return params.toString();
  }, [view, sort, page, q, fulfillment, delivery, returns, payment]);

  // The typed client does not yet infer query parameters; fetch the same proxy
  // endpoint directly so search/filter/page state reaches the server.
  const [response, setResponse] = useState<OrderStatusList | null>(null);
  const [fetchError, setFetchError] = useState<string | null>(null);
  useEffect(() => {
    let cancelled = false;
    const controller = new AbortController();
    fetch(`/admin/buildkart/order-statuses?${queryString}`, {
      credentials: "include",
      signal: controller.signal,
    })
      .then(async (res) => {
        if (!res.ok) throw new Error(`Order statuses failed (${res.status}).`);
        return (await res.json()) as OrderStatusList;
      })
      .then((body) => {
        if (!cancelled) {
          setFetchError(null);
          setResponse(body);
        }
      })
      .catch((error: Error) => {
        if (!cancelled && error.name !== "AbortError") {
          setFetchError(error.message);
        }
      });
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [queryString, retryKey]);

  const data = response;
  const rows = data?.items ?? [];
  const total = data?.total ?? 0;
  const summary = data?.summary ?? {
    all: 0,
    needs_action: 0,
    in_transit: 0,
    delivered: 0,
    returns: 0,
    exceptions: 0,
    unlinked: 0,
  };
  const filtersActive =
    Boolean(q) ||
    fulfillment !== "all" ||
    delivery !== "all" ||
    returns !== "all" ||
    payment !== "all" ||
    view !== "all";
  const allSelected = rows.length > 0 && rows.every((row) => selected.has(row.order_id));

  const toggleAll = (checked: boolean) => {
    const next = new Set(selected);
    if (checked) rows.forEach((row) => next.add(row.order_id));
    else rows.forEach((row) => next.delete(row.order_id));
    setSelected(next);
  };

  const clearFilters = () => {
    setSearchDraft("");
    setSearchParams(new URLSearchParams(), { replace: true });
    setSelected(new Set());
  };

  const statusQuery = !data && !fetchError;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <PageHeader
          title="Fulfillment"
          description="One row per order with its shipment, delivery and return state. Open a row's workbench for evidence and decisions."
          count={`${formatNumber(total)} ${total === 1 ? "order" : "orders"}`}
        />
        <TestDataBanner visible={Boolean(data?.test_data)}>
          Shipments and returns are simulated on this page. No carrier, stock or payment is
          moved by opening a row or exporting it.
        </TestDataBanner>

        <div className="flex flex-wrap items-center gap-2 px-6 py-3">
          {VIEWS.map((entry) => (
            <Button
              key={entry.value}
              size="small"
              variant={view === entry.value ? "primary" : "secondary"}
              onClick={() => setParam("view", entry.value)}
            >
              {entry.label}
              <span className="ml-1 tabular-nums text-ui-fg-muted">
                {formatNumber(summary[entry.key])}
              </span>
            </Button>
          ))}
        </div>

        <div className="flex flex-col gap-2 px-6 py-4">
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <SearchField
              value={searchDraft}
              onChange={setSearchDraft}
              label="Search orders"
              placeholder="Search order, customer, city or payment"
            />
            <StatusSelect
              value={fulfillment}
              onChange={(value) => setParam("fulfillment", value)}
              label="Filter by fulfillment status"
              options={FULFILLMENT_OPTIONS}
            />
            <StatusSelect
              value={delivery}
              onChange={(value) => setParam("delivery", value)}
              label="Filter by delivery status"
              options={DELIVERY_OPTIONS}
            />
            <StatusSelect
              value={returns}
              onChange={(value) => setParam("returns", value)}
              label="Filter by return status"
              options={RETURN_OPTIONS}
            />
            <StatusSelect
              value={payment}
              onChange={(value) => setParam("payment", value)}
              label="Filter by payment"
              options={PAYMENT_OPTIONS}
            />
            <StatusSelect
              value={sort}
              onChange={(value) => setParam("sort", value)}
              label="Sort orders"
              options={SORT_OPTIONS}
            />
            {filtersActive ? (
              <Button size="small" variant="transparent" onClick={clearFilters}>
                Clear filters
              </Button>
            ) : null}
          </div>

          {selected.size > 0 ? (
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-ui-border-base bg-ui-bg-subtle px-3 py-2">
              <Text size="small" weight="plus">
                {selected.size} selected
              </Text>
              <div className="flex gap-2">
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => {
                    downloadCsv(rows.filter((row) => selected.has(row.order_id)));
                  }}
                >
                  Export CSV
                </Button>
                <Button size="small" variant="transparent" onClick={() => setSelected(new Set())}>
                  Clear selection
                </Button>
              </div>
            </div>
          ) : null}
        </div>

        {statusQuery ? (
          <div className="hidden lg:block">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell className="w-10" />
                  <Table.HeaderCell>Order</Table.HeaderCell>
                  <Table.HeaderCell>Customer</Table.HeaderCell>
                  <Table.HeaderCell>Fulfillment</Table.HeaderCell>
                  <Table.HeaderCell>Delivery</Table.HeaderCell>
                  <Table.HeaderCell>Return</Table.HeaderCell>
                  <Table.HeaderCell>Payment</Table.HeaderCell>
                  <Table.HeaderCell>Total</Table.HeaderCell>
                  <Table.HeaderCell>Destination</Table.HeaderCell>
                  <Table.HeaderCell>Updated</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <TableSkeleton rows={8} columns={11} />
            </Table>
          </div>
        ) : fetchError ? (
          <ErrorState
            message="Could not load fulfillment orders."
            onRetry={() => {
              setFetchError(null);
              setRetryKey((key) => key + 1);
            }}
          />
        ) : rows.length === 0 ? (
          <EmptyState
            title={filtersActive ? "No orders match these filters" : "No orders yet"}
            description={
              filtersActive
                ? "Clear the search and filters to see the full fulfillment queue."
                : "Orders appear after checkout completion. The queue refreshes every 15 seconds."
            }
            action={
              filtersActive ? (
                <Button size="small" variant="secondary" onClick={clearFilters}>
                  Clear filters
                </Button>
              ) : null
            }
          />
        ) : (
          <>
            <div className="hidden lg:block">
              <Table aria-label="Fulfillment orders">
                <caption className="sr-only">Fulfillment orders</caption>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell className="w-10">
                      <Checkbox
                        checked={allSelected}
                        onCheckedChange={(checked) => toggleAll(checked === true)}
                        aria-label="Select all orders on this page"
                      />
                    </Table.HeaderCell>
                    <Table.HeaderCell>Order</Table.HeaderCell>
                    <Table.HeaderCell>Customer</Table.HeaderCell>
                    <Table.HeaderCell>Fulfillment</Table.HeaderCell>
                    <Table.HeaderCell>Delivery</Table.HeaderCell>
                    <Table.HeaderCell>Return</Table.HeaderCell>
                    <Table.HeaderCell>Payment</Table.HeaderCell>
                    <Table.HeaderCell>Total</Table.HeaderCell>
                    <Table.HeaderCell>Destination</Table.HeaderCell>
                    <Table.HeaderCell>Updated</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {rows.map((row) => {
                    const fulfill = fulfillmentStatus(row.fulfillment_status);
                    const deliveryBadge = deliveryStatus(row.delivery_status);
                    const returnBadge = returnStatus(row.return_status);
                    const paymentBadge = paymentStatus(row.payment.status);
                    const link = orderLink(row);
                    return (
                      <Table.Row key={row.order_id}>
                        <Table.Cell>
                          <Checkbox
                            checked={selected.has(row.order_id)}
                            onCheckedChange={(checked) => {
                              const next = new Set(selected);
                              if (checked === true) next.add(row.order_id);
                              else next.delete(row.order_id);
                              setSelected(next);
                            }}
                            aria-label={`Select order ${row.order_number}`}
                          />
                        </Table.Cell>
                        <Table.Cell className="min-w-[190px]">
                          {link ? (
                            <Link
                              to={link}
                              className="text-ui-fg-interactive whitespace-nowrap text-sm font-medium underline underline-offset-2"
                            >
                              {row.order_number}
                            </Link>
                          ) : (
                            <Text size="small" weight="plus" className="whitespace-nowrap">
                              {row.order_number}
                            </Text>
                          )}
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {row.order_number === "Unlinked checkout"
                              ? `${shortCheckoutRef(row.order_id)} · ${pluralize(row.item_count, "item")}`
                              : `${pluralize(row.item_count, "item")} · ${pluralize(row.seller_count, "seller")}`}
                          </Text>
                        </Table.Cell>
                        <Table.Cell className="min-w-[150px]">
                          <Text size="small" weight="plus">
                            {row.customer.name ?? "Customer identity pending"}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {row.customer.email ?? "No email on file"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge className="whitespace-nowrap" color={fulfill.color}>{fulfill.label}</StatusBadge>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge className="whitespace-nowrap" color={deliveryBadge.color}>{deliveryBadge.label}</StatusBadge>
                          {row.shipment_count > 0 ? (
                            <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                              {pluralize(row.shipment_count, "shipment")}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge className="whitespace-nowrap" color={returnBadge.color}>{returnBadge.label}</StatusBadge>
                          {row.return_count > 0 ? (
                            <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                              {pluralize(row.return_count, "case")}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge className="whitespace-nowrap" color={paymentBadge.color}>{paymentBadge.label}</StatusBadge>
                          <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                            {row.payment.mode ? paymentStatus(row.payment.mode).label : "—"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small" weight="plus">
                            {formatMoneyMinor(row.total_minor, row.currency_code)}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small">
                            {[row.destination?.city, row.destination?.region].filter(Boolean).join(", ") || "—"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <Text size="small" title={formatDateTime(row.latest_update)}>
                            {formatRelativeDateTime(row.latest_update)}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <DropdownMenu>
                            <DropdownMenu.Trigger asChild>
                              <Button
                                size="small"
                                variant="transparent"
                                aria-label={`Actions for ${row.order_number}`}
                              >
                                <EllipsisHorizontal />
                              </Button>
                            </DropdownMenu.Trigger>
                            <DropdownMenu.Content>
                              {link ? (
                                <DropdownMenu.Item asChild>
                                  <Link to={link}>Open shipments</Link>
                                </DropdownMenu.Item>
                              ) : null}
                              <DropdownMenu.Item asChild>
                                <Link to={returnLink(row)}>Open returns</Link>
                              </DropdownMenu.Item>
                              <DropdownMenu.Separator />
                              <DropdownMenu.Item
                                onSelect={() => void navigator.clipboard.writeText(row.order_number)}
                              >
                                Copy order number
                              </DropdownMenu.Item>
                              <DropdownMenu.Item
                                onSelect={() => void navigator.clipboard.writeText(row.order_id)}
                              >
                                Copy checkout reference
                              </DropdownMenu.Item>
                              {row.medusa_order_group_id ? (
                                <DropdownMenu.Item
                                  onSelect={() =>
                                    void navigator.clipboard.writeText(row.medusa_order_group_id!)
                                  }
                                >
                                  Copy order group
                                </DropdownMenu.Item>
                              ) : null}
                            </DropdownMenu.Content>
                          </DropdownMenu>
                        </Table.Cell>
                      </Table.Row>
                    );
                  })}
                </Table.Body>
              </Table>
            </div>

            <div data-testid="order-cards" className="grid gap-3 p-4 lg:hidden">
              {rows.map((row) => (
                <OrderCard
                  key={row.order_id}
                  row={row}
                  selected={selected.has(row.order_id)}
                  onSelect={(checked) => {
                    const next = new Set(selected);
                    if (checked) next.add(row.order_id);
                    else next.delete(row.order_id);
                    setSelected(next);
                  }}
                />
              ))}
            </div>

            <Pagination
              page={page}
              pageSize={PAGE_SIZE}
              total={total}
              onPrevious={() => setParam("page", String(page - 1))}
              onNext={() => setParam("page", String(page + 1))}
            />
          </>
        )}

        <div className="flex flex-wrap items-center gap-3 px-6 py-4 text-ui-fg-subtle">
          <Text size="xsmall">
            Showing {statusLabel(view)} · {formatNumber(summary.all)} orders ·{" "}
            {statusQuery ? "Loading…" : "Updated automatically every 15s"}
          </Text>
          {data?.correlation_id ? (
            <CopyableId value={data.correlation_id} label="correlation ID" />
          ) : null}
        </div>
      </Container>
    </SingleColumnPage>
  );
}
