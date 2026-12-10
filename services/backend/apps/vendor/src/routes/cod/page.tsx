import { CreditCard } from "@medusajs/icons";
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
import { useEffect, useMemo, useState } from "react";
import { Link } from "react-router-dom";
import { CopyableId } from "../../components/seller-ui";
import { shortReference, titleCaseLabel } from "../../lib/format";

declare const __BACKEND_URL__: string;

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "COD & dues",
  icon: CreditCard,
  rank: 55,
};

type Collection = {
  id: string;
  shipment_id: string | null;
  shipment_status: string;
  order_group_id: string;
  status: "pending" | "collected" | "short" | "refused";
  expected_minor: number;
  collected_minor: number;
  currency: string;
  proof_ref: string | null;
  collected_at: string | null;
  created_at: string;
  order_total_minor: number;
};

type DuesEntry = {
  id: string;
  period: string;
  kind: string;
  amount_minor: number;
  currency: string;
  source_ref: string | null;
  note: string | null;
};

type DuesResponse = {
  entries?: DuesEntry[];
  receipts?: Array<{
    id: string;
    amount_minor: number;
    reference: string;
    note: string | null;
    received_at: string;
  }>;
  total_due_minor?: number;
  paid_minor?: number;
  balance_minor?: number;
  tcs_pending?: boolean;
  tcs_default_rate_applied?: boolean;
};

const money = (minor: number, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format((Number(minor) || 0) / 100);

const label = (value: string) =>
  value.replaceAll("_", " ").replace(/\b\w/g, (character) => character.toUpperCase());

const age = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000))}d`;
};

const statusColor = (status: Collection["status"]) => {
  if (status === "collected") return "green" as const;
  if (status === "pending") return "orange" as const;
  return "red" as const;
};

async function fetchJson<T>(path: string): Promise<T> {
  const response = await fetch(`${__BACKEND_URL__}${path}`, {
    credentials: "include",
  });
  const body = (await response.json()) as T & { message?: string };
  if (!response.ok) throw new Error(body.message ?? `Request failed (${response.status})`);
  return body;
}

export default function SellerCodPage() {
  const [tab, setTab] = useState<"collections" | "dues">("collections");
  const [collections, setCollections] = useState<Collection[]>([]);
  const [dues, setDues] = useState<DuesResponse>({});
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");

  const loadCollections = async () => {
    const data = await fetchJson<{ items: Collection[] }>(
      "/vendor/buildkart/cod/collections",
    );
    setCollections(data.items ?? []);
  };
  const loadDues = async (nextPeriod = period) => {
    const data = await fetchJson<DuesResponse>(
      `/vendor/buildkart/dues?period=${encodeURIComponent(nextPeriod)}`,
    );
    setDues(data);
  };

  useEffect(() => {
    // Initial seller COD load; all state is populated from resolved requests.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    Promise.all([loadCollections(), loadDues()])
      .catch((caught) => setError((caught as Error).message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const totals = useMemo(
    () => ({
      pending: collections
        .filter((item) => item.status === "pending")
        .reduce((sum, item) => sum + item.expected_minor, 0),
      collected: collections
        .filter((item) => item.status === "collected" || item.status === "short")
        .reduce((sum, item) => sum + item.collected_minor, 0),
      exceptions: collections.filter(
        (item) => item.status === "short" || item.status === "refused",
      ).length,
    }),
    [collections],
  );

  const entries = dues.entries ?? [];
  const sum = (kind: string) =>
    entries
      .filter((entry) => entry.kind === kind)
      .reduce((total, entry) => total + entry.amount_minor, 0);

  return (
    <SingleColumnPage>
      <div className="flex flex-col gap-y-3">
        <Container className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
            <div>
              <Heading level="h1">COD & dues</Heading>
              <Text size="small" className="text-ui-fg-subtle">
                Collect cash at delivery and review the marketplace dues statement.
              </Text>
            </div>
            <div className="flex gap-2">
              <Button
                size="small"
                variant={tab === "collections" ? "primary" : "secondary"}
                onClick={() => setTab("collections")}
              >
                Collections ({collections.length})
              </Button>
              <Button
                size="small"
                variant={tab === "dues" ? "primary" : "secondary"}
                onClick={() => setTab("dues")}
              >
                Dues
              </Button>
            </div>
          </div>
          {error ? (
            <Text size="small" className="px-6 pb-4 text-ui-fg-error">{error}</Text>
          ) : null}
        </Container>

        {tab === "collections" ? (
          <>
            {collections.some((item) => !item.shipment_id) ? (
              <Container className="p-4">
                <Text size="small" weight="plus" className="text-ui-fg-error">
                  {collections.filter((item) => !item.shipment_id).length} COD order
                  {collections.filter((item) => !item.shipment_id).length === 1 ? "" : "s"} awaiting shipment booking.
                </Text>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Cash capture is disabled until a shipment is booked. Book the shipment from Orders or Shipments first.
                </Text>
              </Container>
            ) : null}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Container className="p-4">
                <Text size="xsmall" className="text-ui-fg-subtle">Cash due</Text>
                <Text size="large" weight="plus">{money(totals.pending)}</Text>
                <Text size="xsmall" className="text-ui-fg-muted">
                  {collections.filter((item) => item.status === "pending").length} COD order
                  {collections.filter((item) => item.status === "pending").length === 1 ? "" : "s"}
                </Text>
              </Container>
              <Container className="p-4">
                <Text size="xsmall" className="text-ui-fg-subtle">Cash recorded</Text>
                <Text size="large" weight="plus">{money(totals.collected)}</Text>
                <Text size="xsmall" className="text-ui-fg-muted">Collected or short</Text>
              </Container>
              <Container className="p-4">
                <Text size="xsmall" className="text-ui-fg-subtle">Exceptions</Text>
                <Text size="large" weight="plus">{totals.exceptions}</Text>
                <Text size="xsmall" className="text-ui-fg-muted">Short or refused</Text>
              </Container>
            </div>

            <Container className="p-0">
              {loading ? (
                <Text size="small" className="px-6 py-8 text-ui-fg-subtle">Loading COD collections…</Text>
              ) : collections.length === 0 ? (
                <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                  No COD shipments yet. COD cash controls appear after a COD shipment is booked.
                </Text>
              ) : (
                <div style={{ overflowX: "auto" }}>
                  <Table aria-label="COD collections">
                    <caption className="sr-only">COD collections</caption>
                    <Table.Header>
                      <Table.Row>
                        <Table.HeaderCell>Shipment</Table.HeaderCell>
                        <Table.HeaderCell>Status</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Expected</Table.HeaderCell>
                        <Table.HeaderCell className="text-right">Collected</Table.HeaderCell>
                        <Table.HeaderCell>Proof</Table.HeaderCell>
                        <Table.HeaderCell>Age</Table.HeaderCell>
                        <Table.HeaderCell />
                      </Table.Row>
                    </Table.Header>
                    <Table.Body>
                      {collections.map((collection) => (
                        <Table.Row key={collection.id}>
                          <Table.Cell className="min-w-[170px]">
                            {collection.shipment_id ? (
                              <CopyableId
                                value={collection.shipment_id}
                                label="shipment ID"
                                display={shortReference("SHP", collection.shipment_id)}
                              />
                            ) : (
                              <Text size="small" weight="plus">
                                Awaiting shipment booking
                              </Text>
                            )}
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {collection.order_group_id
                                ? shortReference("ORD", collection.order_group_id)
                                : "—"}{" "}
                              · {titleCaseLabel(collection.shipment_status)}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            <StatusBadge
                              className="whitespace-nowrap"
                              color={statusColor(collection.status)}
                            >
                              {titleCaseLabel(collection.status)}
                            </StatusBadge>
                          </Table.Cell>
                          <Table.Cell className="text-right">
                            {money(collection.expected_minor, collection.currency)}
                          </Table.Cell>
                          <Table.Cell className="text-right">
                            {money(collection.collected_minor, collection.currency)}
                          </Table.Cell>
                          <Table.Cell>{collection.proof_ref ?? "—"}</Table.Cell>
                          <Table.Cell>{age(collection.created_at)}</Table.Cell>
                          <Table.Cell className="text-right">
                            {collection.shipment_id ? (
                              <Button asChild size="small" variant="secondary">
                                <Link to={`/shipments/${collection.shipment_id}`}>Open</Link>
                              </Button>
                            ) : (
                              <Text size="xsmall" className="text-ui-fg-subtle">No shipment</Text>
                            )}
                          </Table.Cell>
                        </Table.Row>
                      ))}
                    </Table.Body>
                  </Table>
                </div>
              )}
            </Container>
          </>
        ) : (
          <Container className="p-0">
            <div className="flex flex-wrap items-end gap-3 border-b border-ui-border-base px-6 py-4">
              <label className="flex flex-col gap-1">
                <Text size="xsmall">Period</Text>
                <Input
                  value={period}
                  onChange={(event) => setPeriod(event.target.value)}
                  placeholder="2026-12"
                />
              </label>
              <Button size="small" onClick={() => void loadDues(period)}>Load</Button>
              <Text size="xsmall" className="pb-2 text-ui-fg-subtle">
                Dues are amounts payable to BazarBee; this is not a tax invoice.
              </Text>
            </div>
            <div className="grid grid-cols-2 gap-4 px-6 py-4 md:grid-cols-5">
              {[
                ["Commission", sum("commission")],
                ["GST on commission", sum("gst_on_commission")],
                ["TCS", sum("tcs")],
                ["COD fee", sum("cod_fee")],
                ["Adjustments", sum("adjustment")],
              ].map(([name, value]) => (
                <div key={String(name)}>
                  <Text size="xsmall" className="text-ui-fg-subtle">{name}</Text>
                  <Text size="small" weight="plus">{money(Number(value))}</Text>
                </div>
              ))}
            </div>
            <div className="flex flex-wrap items-center justify-between gap-3 border-t border-ui-border-base px-6 py-4">
              <div>
                <Text size="xsmall" className="text-ui-fg-subtle">Total due</Text>
                <Text size="large" weight="plus">{money(dues.total_due_minor ?? 0)}</Text>
                <Text size="xsmall" className="text-ui-fg-muted">
                  Paid {money(dues.paid_minor ?? 0)} · Balance {money(dues.balance_minor ?? 0)}
                </Text>
              </div>
              {entries.length > 0 ? (
                <Text size="xsmall" className="text-ui-fg-subtle">
                  {dues.tcs_pending
                    ? "TCS pending: one or more products have no GST rate."
                    : dues.tcs_default_rate_applied
                      ? "TCS used the governed 18% default GST rate."
                      : "TCS used the product GST rate."}
                </Text>
              ) : null}
            </div>
            {(dues.receipts ?? []).length > 0 ? (
              <div className="border-t border-ui-border-base px-6 py-4">
                <Text size="small" weight="plus">Receipts recorded by BazarBee</Text>
                {(dues.receipts ?? []).map((receipt) => (
                  <div key={receipt.id} className="mt-2 flex flex-wrap justify-between gap-2">
                    <Text size="xsmall">
                      {receipt.reference} · {new Date(receipt.received_at).toLocaleDateString("en-IN")}
                    </Text>
                    <Text size="xsmall" weight="plus">{money(receipt.amount_minor)}</Text>
                    <Text size="xsmall" className="text-ui-fg-subtle">{receipt.note ?? ""}</Text>
                  </div>
                ))}
              </div>
            ) : null}
            {entries.length === 0 ? (
              <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                No dues for this period.
              </Text>
            ) : (
              <div style={{ overflowX: "auto" }}>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Kind</Table.HeaderCell>
                      <Table.HeaderCell>Source</Table.HeaderCell>
                      <Table.HeaderCell>Note</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {entries.map((entry) => (
                      <Table.Row key={entry.id}>
                        <Table.Cell>{label(entry.kind)}</Table.Cell>
                        <Table.Cell>{entry.source_ref ?? "—"}</Table.Cell>
                        <Table.Cell>{entry.note ?? "—"}</Table.Cell>
                        <Table.Cell className="text-right">
                          {money(entry.amount_minor, entry.currency)}
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
          </Container>
        )}
      </div>
    </SingleColumnPage>
  );
}
