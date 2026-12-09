import { CheckCircle, XCircle } from "@medusajs/icons";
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
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";

declare const __BACKEND_URL__: string;

type InventoryRequest = {
  id: string;
  sku: string;
  offer_id: string | null;
  product_id: string | null;
  seller_id: string | null;
  quantity_delta: number;
  reason: string;
  status: "requested" | "approved" | "rejected";
  requested_by: string;
  requested_at: string;
  request_kind: "adjustment" | "stock_count";
  counted_quantity: number | null;
  on_hand_before: number | null;
  company_name: string | null;
  location_id: number | null;
  decided_by: string | null;
  decided_at: string | null;
  decision_note: string | null;
};

type Posting = {
  status: string;
  tryton_move_id: number | null;
  movement_ref: string | null;
  attempts: number;
  last_error: string | null;
  reconciliation_status: string | null;
};

export const config: RouteConfig = {
  label: "Inventory requests",
  icon: CheckCircle,
  rank: 10,
  nested: "/inventory",
};

const backend = __BACKEND_URL__.replace(/\/$/, "");

async function fetchRequests(): Promise<InventoryRequest[]> {
  const response = await fetch(
    `${backend}/admin/buildkart/inventory/requests?limit=200`,
    { credentials: "include" },
  );
  if (!response.ok) {
    throw new Error(`Inventory requests failed (${response.status}).`);
  }
  const body = (await response.json()) as { items?: InventoryRequest[] };
  return body.items ?? [];
}

async function decide(
  id: string,
  action: "approve" | "reject",
  note: string,
): Promise<void> {
  const response = await fetch(
    `${backend}/admin/buildkart/inventory/requests/${id}/${action}`,
    {
      method: "POST",
      credentials: "include",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ note: note.trim() || null }),
    },
  );
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as {
      message?: string;
    };
    throw new Error(body.message ?? `Decision failed (${response.status}).`);
  }
}

async function createStockCount(input: {
  sku: string;
  countedQuantity: number;
  companyName: string;
  sellerId: string;
  reason: string;
}): Promise<void> {
  const response = await fetch(`${backend}/admin/buildkart/inventory/counts`, {
    method: "POST",
    credentials: "include",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({
      sku: input.sku,
      counted_quantity: input.countedQuantity,
      company_name: input.companyName,
      seller_id: input.sellerId.trim() || null,
      reason: input.reason,
    }),
  });
  if (!response.ok) {
    const body = (await response.json().catch(() => ({}))) as { message?: string };
    throw new Error(body.message ?? `Stock count request failed (${response.status}).`);
  }
}

const statusColor = (status: InventoryRequest["status"]) =>
  status === "approved" ? "green" : status === "rejected" ? "red" : "orange";

export default function InventoryRequestsPage() {
  const queryClient = useQueryClient();
  const requests = useQuery({
    queryKey: ["buildkart", "inventory-requests"],
    queryFn: fetchRequests,
    refetchInterval: 15_000,
  });
  const [notes, setNotes] = useState<Record<string, string>>({});
  const [error, setError] = useState("");
  const [postings, setPostings] = useState<Record<string, Posting>>({});
  const [postingId, setPostingId] = useState<string | null>(null);
  const [count, setCount] = useState({
    sku: "",
    counted: "",
    company: "BazarBee India",
    seller: "",
    reason: "",
  });

  const createCount = useMutation({
    mutationFn: () =>
      createStockCount({
        sku: count.sku.trim(),
        countedQuantity: Number(count.counted),
        companyName: count.company.trim() || "BazarBee India",
        sellerId: count.seller,
        reason: count.reason.trim(),
      }),
    onSuccess: async () => {
      setError("");
      setCount({
        sku: "",
        counted: "",
        company: "BazarBee India",
        seller: "",
        reason: "",
      });
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "inventory-requests"],
      });
    },
    onError: (err) => setError((err as Error).message),
  });

  const postToTryton = async (id: string) => {
    setPostingId(id);
    setError("");
    try {
      const response = await fetch(
        `${backend}/admin/buildkart/inventory/requests/${id}/post`,
        {
          method: "POST",
          credentials: "include",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({}),
        },
      );
      const body = (await response.json().catch(() => ({}))) as {
        posting?: Posting;
        error?: string;
        message?: string;
      };
      if (!response.ok) {
        throw new Error(body.error ?? body.message ?? `Posting failed (${response.status}).`);
      }
      if (body.posting) {
        setPostings((current) => ({ ...current, [id]: body.posting! }));
      }
    } catch (postingError) {
      setError((postingError as Error).message);
    } finally {
      setPostingId(null);
    }
  };
  const decision = useMutation({
    mutationFn: ({
      id,
      action,
      note,
    }: {
      id: string;
      action: "approve" | "reject";
      note: string;
    }) => decide(id, action, note),
    onSuccess: async () => {
      setError("");
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "inventory-requests"],
      });
    },
    onError: (err) => setError((err as Error).message),
  });

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Inventory requests</Heading>
              <StatusBadge color="orange">Simulated data</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Seller and admin stock adjustments plus admin stock counts. Approval
              records a decision only; Tryton stock remains unchanged until an ERP
              operator posts the movement.
            </Text>
          </div>
          <StatusBadge color="grey">
            {requests.data?.length ?? 0} requests
          </StatusBadge>
        </div>

        <div className="px-6 py-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <Text size="small" weight="plus">
              New stock count
            </Text>
            <Text size="xsmall" className="text-ui-fg-subtle">
              Draft a physical count. A different operator must approve it before an ERP
              operator posts it to Tryton.
            </Text>
          </div>
          <div
            className="mt-3"
            style={{
              display: "grid",
              gridTemplateColumns: "repeat(auto-fit, minmax(160px, 1fr))",
              gap: 8,
            }}
          >
            <Input
              placeholder="SKU"
              value={count.sku}
              onChange={(event) =>
                setCount((current) => ({ ...current, sku: event.target.value }))
              }
            />
            <Input
              type="number"
              min={0}
              placeholder="Counted qty"
              value={count.counted}
              onChange={(event) =>
                setCount((current) => ({ ...current, counted: event.target.value }))
              }
            />
            <Input
              placeholder="Company"
              value={count.company}
              onChange={(event) =>
                setCount((current) => ({ ...current, company: event.target.value }))
              }
            />
            <Input
              placeholder="Seller id (optional)"
              value={count.seller}
              onChange={(event) =>
                setCount((current) => ({ ...current, seller: event.target.value }))
              }
            />
            <Input
              placeholder="Reason"
              value={count.reason}
              onChange={(event) =>
                setCount((current) => ({ ...current, reason: event.target.value }))
              }
            />
            <Button
              size="small"
              variant="secondary"
              isLoading={createCount.isPending}
              disabled={
                !count.sku.trim() ||
                count.counted === "" ||
                Number(count.counted) < 0 ||
                !count.reason.trim()
              }
              onClick={() => createCount.mutate()}
            >
              Request count
            </Button>
          </div>
        </div>

        {error ? (
          <Text size="small" className="px-6 py-4 text-ui-fg-error">
            {error}
          </Text>
        ) : null}

        {requests.isPending ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            Loading inventory requests…
          </Text>
        ) : requests.isError ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-error">
            Could not load inventory requests.
          </Text>
        ) : (requests.data?.length ?? 0) === 0 ? (
          <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
            No inventory requests recorded yet.
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>When</Table.HeaderCell>
                  <Table.HeaderCell>Kind</Table.HeaderCell>
                  <Table.HeaderCell>Seller / company</Table.HeaderCell>
                  <Table.HeaderCell>SKU</Table.HeaderCell>
                  <Table.HeaderCell>Count / delta</Table.HeaderCell>
                  <Table.HeaderCell>Reason</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Decision</Table.HeaderCell>
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {requests.data?.map((request) => (
                  <Table.Row key={request.id}>
                    <Table.Cell>
                      <Text size="small">
                        {new Date(request.requested_at).toLocaleString("en-IN", {
                          day: "2-digit",
                          month: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        })}
                      </Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {request.requested_by}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge
                        color={request.request_kind === "stock_count" ? "blue" : "grey"}
                      >
                        {request.request_kind === "stock_count"
                          ? "stock count"
                          : "adjustment"}
                      </StatusBadge>
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="small" weight="plus">
                        {request.seller_id ?? "—"}
                      </Text>
                      {request.company_name ? (
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {request.company_name}
                        </Text>
                      ) : null}
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="small">{request.sku}</Text>
                    </Table.Cell>
                    <Table.Cell>
                      {request.request_kind === "stock_count" ? (
                        <>
                          <Text size="small" weight="plus">
                            {request.counted_quantity ?? "—"} counted
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            on hand {request.on_hand_before ?? "—"} · delta{" "}
                            {request.quantity_delta > 0 ? "+" : ""}
                            {request.quantity_delta}
                          </Text>
                        </>
                      ) : (
                        <Text size="small">
                          {request.quantity_delta > 0 ? "+" : ""}
                          {request.quantity_delta}
                        </Text>
                      )}
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="small">{request.reason}</Text>
                    </Table.Cell>
                    <Table.Cell>
                      <StatusBadge color={statusColor(request.status)}>
                        {request.status}
                      </StatusBadge>
                    </Table.Cell>
                    <Table.Cell>
                      {request.status === "requested" ? (
                        <div className="flex min-w-[240px] flex-col gap-2">
                          <Input
                            placeholder="Decision note (optional)"
                            value={notes[request.id] ?? ""}
                            onChange={(event) =>
                              setNotes((current) => ({
                                ...current,
                                [request.id]: event.target.value,
                              }))
                            }
                          />
                          <div className="flex gap-2">
                            <Button
                              size="small"
                              variant="secondary"
                              isLoading={
                                decision.isPending &&
                                decision.variables?.id === request.id &&
                                decision.variables?.action === "approve"
                              }
                              onClick={() =>
                                decision.mutate({
                                  id: request.id,
                                  action: "approve",
                                  note: notes[request.id] ?? "",
                                })
                              }
                            >
                              <CheckCircle /> Approve
                            </Button>
                            <Button
                              size="small"
                              variant="danger"
                              isLoading={
                                decision.isPending &&
                                decision.variables?.id === request.id &&
                                decision.variables?.action === "reject"
                              }
                              onClick={() =>
                                decision.mutate({
                                  id: request.id,
                                  action: "reject",
                                  note: notes[request.id] ?? "",
                                })
                              }
                            >
                              <XCircle /> Reject
                            </Button>
                          </div>
                        </div>
                      ) : (
                        <div className="min-w-[220px]">
                          <Text size="small">
                            {request.decision_note ?? "—"}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {request.decided_by ?? "—"}
                            {request.decided_at
                              ? ` · ${new Date(
                                  request.decided_at,
                                ).toLocaleDateString("en-IN")}`
                              : ""}
                          </Text>
                          {request.status === "approved" ? (
                            <div className="mt-2 flex flex-col gap-1">
                              {postings[request.id] ? (
                                <Text size="xsmall" className="text-ui-fg-subtle">
                                  {postings[request.id].status} ·{" "}
                                  {postings[request.id].movement_ref ??
                                    postings[request.id].last_error ??
                                    "no reference"}
                                </Text>
                              ) : (
                                <Button
                                  size="small"
                                  variant="secondary"
                                  isLoading={postingId === request.id}
                                  onClick={() => postToTryton(request.id)}
                                >
                                  Post to Tryton
                                </Button>
                              )}
                            </div>
                          ) : null}
                        </div>
                      )}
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
