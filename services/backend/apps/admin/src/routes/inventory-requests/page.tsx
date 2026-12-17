import { CheckCircle } from "@medusajs/icons";
import {
  Button,
  Container,
  Input,
  StatusBadge,
  Table,
  Text,
  Textarea,
} from "@medusajs/ui";
import type { RouteConfig } from "@mercurjs/dashboard-sdk";
import { SingleColumnPage } from "@mercurjs/dashboard-shared";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import { Link } from "react-router-dom";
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
  ConfirmModal,
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  PermissionNotice,
  StatCard,
  StatRow,
  StatusPill,
  formatDateTime,
  qty,
} from "../../components/erp-ui";
import { erpFetch } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";
import { formatNumber, titleCaseLabel } from "../../lib/format";

type InventoryRequest = {
  id: string;
  sku: string;
  offer_id: string | null;
  product_id: string | null;
  seller_id: string | null;
  seller_name?: string | null;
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

type InventoryResponse = {
  items: InventoryRequest[];
  test_data?: boolean;
};

type Posting = {
  status: string;
  tryton_move_id: number | null;
  movement_ref: string | null;
  attempts: number;
  last_error: string | null;
  reconciliation_status: string | null;
};

type StockLocation = { id: number; name: string; on_hand: number; reserved: number; draft: number; atp: number };

type LookupResponse = {
  found: boolean;
  kind: string;
  sku?: string;
  on_hand?: number;
  locations?: StockLocation[];
};

export const config: RouteConfig = {
  label: "Inventory requests",
  icon: CheckCircle,
  rank: 10,
  nested: "/inventory",
};

const PAGE_SIZE = 25;
const REASON_CHIPS = ["Damaged", "Lost", "Found", "Cycle count", "Data correction"];

function csvEscape(value: unknown): string {
  const text = value === null || value === undefined ? "" : String(value);
  if (/[",\n]/.test(text)) return `"${text.replace(/"/g, '""')}"`;
  return text;
}

export default function InventoryRequestsPage() {
  const queryClient = useQueryClient();
  const { can, cannot } = useErpPermissions();
  const canSubmit = can("inventory-adjustment.submit");
  const canDecide = can("inventory-adjustment.post");
  const canReconcile = can("inventory-reconciliation.resolve");
  const submitDenied = cannot("inventory-adjustment.submit");
  const decideDenied = cannot("inventory-adjustment.post");
  const reconcileDenied = cannot("inventory-reconciliation.resolve");
  const requests = useQuery({
    queryKey: ["buildkart", "inventory-requests"],
    queryFn: () =>
      erpFetch<InventoryResponse>("/admin/buildkart/inventory/requests?limit=200").then((body) => ({
        items: body.items ?? [],
        test_data: body.test_data,
      })),
    refetchInterval: 30_000,
  });
  const [decisionNote, setDecisionNote] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [postingBusy, setPostingBusy] = useState<string | null>(null);
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState("all");
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [page, setPage] = useState(1);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [decisionTarget, setDecisionTarget] = useState<{
    request: InventoryRequest;
    action: "approve" | "reject";
  } | null>(null);
  const [decisionBusy, setDecisionBusy] = useState(false);
  const [count, setCount] = useState({
    sku: "",
    counted: "",
    company: "BazarBee India",
    seller: "",
    reason: "",
  });
  const [countError, setCountError] = useState("");
  const [countNotice, setCountNotice] = useState("");

  const createCount = useMutation({
    mutationFn: async () => {
      const counted = Number(count.counted);
      if (!count.sku.trim()) throw new Error("SKU is required.");
      if (!Number.isFinite(counted) || counted < 0) throw new Error("Counted quantity must be a non-negative number.");
      if (!count.reason.trim()) throw new Error("Reason is required.");
      await erpFetch("/admin/buildkart/inventory/counts", {
        method: "POST",
        body: JSON.stringify({
          sku: count.sku.trim(),
          counted_quantity: counted,
          company_name: count.company.trim() || "BazarBee India",
          seller_id: count.seller.trim() || null,
          reason: count.reason.trim(),
        }),
      });
    },
    onSuccess: async () => {
      setCountError("");
      setCountNotice(
        `Stock count request created for ${count.sku.trim()} (counted ${count.counted}); awaiting approval.`,
      );
      setCount({ sku: "", counted: "", company: "BazarBee India", seller: "", reason: "" });
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "inventory-requests"] });
    },
    onError: (err) => {
      setCountNotice("");
      setCountError((err as Error).message);
    },
  });

  const allRequests = useMemo(() => requests.data?.items ?? [], [requests.data?.items]);
  const selected = useMemo(
    () => allRequests.find((request) => request.id === selectedId) ?? null,
    [allRequests, selectedId],
  );

  const posting = useQuery({
    queryKey: ["buildkart", "inventory-request-posting", selectedId],
    queryFn: async () => {
      try {
        const body = await erpFetch<{ posting?: Posting | null }>(
          `/admin/buildkart/inventory/requests/${encodeURIComponent(String(selectedId))}/posting`,
        );
        return body.posting ?? null;
      } catch {
        return null;
      }
    },
    enabled: Boolean(selectedId),
    refetchInterval: 20_000,
  });

  const stock = useQuery({
    queryKey: ["buildkart", "inventory-request-stock", selected?.sku],
    queryFn: async () => {
      try {
        return await erpFetch<LookupResponse>("/admin/buildkart/inventory/barcode/lookup", {
          method: "POST",
          body: JSON.stringify({ barcode: selected?.sku }),
        });
      } catch {
        return null;
      }
    },
    enabled: Boolean(selected?.sku),
  });

  const statusCounts = useMemo(() => {
    const counts = new Map<string, number>();
    for (const request of allRequests) {
      counts.set(request.status, (counts.get(request.status) ?? 0) + 1);
    }
    return counts;
  }, [allRequests]);

  const filteredRequests = useMemo(() => {
    const term = search.trim().toLowerCase();
    return allRequests.filter((request) => {
      if (statusFilter !== "all" && request.status !== statusFilter) return false;
      if (dateFrom && request.requested_at.slice(0, 10) < dateFrom) return false;
      if (dateTo && request.requested_at.slice(0, 10) > dateTo) return false;
      if (!term) return true;
      return [
        request.sku,
        request.seller_name,
        request.company_name,
        request.reason,
        request.requested_by,
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase()
        .includes(term);
    });
  }, [allRequests, search, statusFilter, dateFrom, dateTo]);

  const pageCount = Math.max(1, Math.ceil(filteredRequests.length / PAGE_SIZE));
  const currentPage = Math.min(page, pageCount);
  const visibleRequests = filteredRequests.slice(
    (currentPage - 1) * PAGE_SIZE,
    currentPage * PAGE_SIZE,
  );
  const filtersActive = Boolean(search) || statusFilter !== "all" || Boolean(dateFrom) || Boolean(dateTo);

  const refresh = async () => {
    await queryClient.invalidateQueries({ queryKey: ["buildkart", "inventory-requests"] });
    if (selectedId) {
      await queryClient.invalidateQueries({
        queryKey: ["buildkart", "inventory-request-posting", selectedId],
      });
    }
  };

  const runDecision = async () => {
    if (!decisionTarget) return;
    const { request, action } = decisionTarget;
    setDecisionBusy(true);
    setError("");
    setNotice("");
    try {
      if (action === "reject" && !decisionNote.trim()) {
        throw new Error("A rejection reason is required.");
      }
      await erpFetch(`/admin/buildkart/inventory/requests/${request.id}/${action}`, {
        method: "POST",
        body: JSON.stringify({ note: decisionNote.trim() || null }),
      });
      setNotice(
        action === "approve"
          ? `Request ${request.id.slice(0, 8)} approved. Tryton stock is unchanged until an ERP operator posts the movement.`
          : `Request ${request.id.slice(0, 8)} rejected: ${decisionNote.trim()}`,
      );
      setDecisionNote("");
      await refresh();
    } catch (decisionError) {
      setError((decisionError as Error).message);
    } finally {
      setDecisionBusy(false);
      setDecisionTarget(null);
    }
  };

  const postToTryton = async (id: string) => {
    setPostingBusy(id);
    setError("");
    setNotice("");
    try {
      const body = await erpFetch<{ posting?: Posting; error?: string; message?: string }>(
        `/admin/buildkart/inventory/requests/${id}/post`,
        { method: "POST", body: JSON.stringify({}) },
      );
      const p = body.posting;
      setNotice(
        p
          ? `Posted to Tryton: ${p.status}${p.movement_ref ? ` (${p.movement_ref})` : ""}${p.tryton_move_id ? `, move ${p.tryton_move_id}` : ""}${p.last_error ? ` — ${p.last_error}` : ""}.`
          : "Posting request submitted.",
      );
      await refresh();
    } catch (postingError) {
      setError((postingError as Error).message);
      await refresh();
    } finally {
      setPostingBusy(null);
    }
  };

  const reconcileRequest = async (id: string) => {
    setPostingBusy(id);
    setError("");
    setNotice("");
    try {
      const body = await erpFetch<{
        posting?: Posting;
        reconciled?: boolean;
        error?: string;
        message?: string;
      }>(`/admin/buildkart/inventory/requests/${id}/reconcile`, {
        method: "POST",
        body: JSON.stringify({}),
      });
      setNotice(
        body.posting
          ? `Reconciliation: ${body.posting.reconciliation_status ?? (body.reconciled ? "reconciled" : "checked")}.`
          : "Reconciliation checked.",
      );
      await refresh();
    } catch (reconcileError) {
      setError((reconcileError as Error).message);
      await refresh();
    } finally {
      setPostingBusy(null);
    }
  };

  const exportCsv = () => {
    const header = [
      "id",
      "requested_at",
      "kind",
      "sku",
      "company",
      "seller",
      "counted_qty",
      "on_hand_before",
      "quantity_delta",
      "reason",
      "status",
      "requested_by",
      "decided_by",
      "decided_at",
      "decision_note",
    ];
    const rows = filteredRequests.map((request) =>
      [
        request.id,
        request.requested_at,
        request.request_kind,
        request.sku,
        request.company_name ?? "",
        request.seller_name ?? request.seller_id ?? "",
        request.counted_quantity ?? "",
        request.on_hand_before ?? "",
        request.quantity_delta,
        request.reason,
        request.status,
        request.requested_by,
        request.decided_by ?? "",
        request.decided_at ?? "",
        request.decision_note ?? "",
      ]
        .map(csvEscape)
        .join(","),
    );
    const blob = new Blob([[header.join(","), ...rows].join("\n") + "\n"], {
      type: "text/csv;charset=utf-8",
    });
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = `inventory-requests-${new Date().toISOString().slice(0, 10)}.csv`;
    anchor.click();
    URL.revokeObjectURL(url);
  };

  const postingFor = selected ? posting.data ?? null : null;
  const stockLocations = (stock.data?.locations ?? []).filter(
    (location) => location.on_hand !== 0 || location.draft !== 0,
  );

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <PageHeader
          title="Inventory requests"
          description="Seller and admin stock adjustments plus admin stock counts. Master-detail view: approval records a decision only; Tryton stock remains unchanged until an ERP operator posts the movement and reconciles it."
          count={`${formatNumber(allRequests.length)} ${allRequests.length === 1 ? "request" : "requests"}`}
          actions={
            <div style={{ display: "flex", gap: 8 }}>
              <Link to="/stock-counts" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                Count cycles
              </Link>
              <Link to="/stock-valuation" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                Stock valuation
              </Link>
              <Button size="small" variant="secondary" onClick={exportCsv} disabled={filteredRequests.length === 0}>
                Export CSV ({filteredRequests.length})
              </Button>
            </div>
          }
        />
        <TestDataBanner visible={Boolean(requests.data?.test_data)}>
          Inventory requests are simulated. Approving records workflow evidence only; no stock
          moves until an ERP operator posts it.
        </TestDataBanner>

        <StatRow>
          <StatCard label="Requested (pending)" value={statusCounts.get("requested") ?? 0} tone="warning" />
          <StatCard label="Approved" value={statusCounts.get("approved") ?? 0} tone="success" />
          <StatCard label="Rejected" value={statusCounts.get("rejected") ?? 0} />
          <StatCard label="Total" value={allRequests.length} />
        </StatRow>
        <PermissionNotice show={submitDenied} permissions={["inventory-adjustment.submit"]} />
        <PermissionNotice show={decideDenied} permissions={["inventory-adjustment.post"]} />
        <PermissionNotice show={reconcileDenied} permissions={["inventory-reconciliation.resolve"]} />

        <div className="px-6 py-4">
          <div className="flex flex-wrap items-baseline gap-2">
            <Text size="small" weight="plus">
              New stock count
            </Text>
            <Text size="xsmall" className="text-ui-fg-subtle">
              Draft a physical count. A different operator must approve it before an ERP operator
              posts it to Tryton.
            </Text>
          </div>
          {countError ? (
            <Notice tone="error" onDismiss={() => setCountError("")}>
              {countError}
            </Notice>
          ) : null}
          {countNotice ? (
            <Notice tone="success" onDismiss={() => setCountNotice("")}>
              {countNotice}
            </Notice>
          ) : null}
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
              onChange={(event) => setCount((current) => ({ ...current, sku: event.target.value }))}
            />
            <Input
              type="number"
              min={0}
              step="0.001"
              placeholder="Counted qty"
              value={count.counted}
              onChange={(event) => setCount((current) => ({ ...current, counted: event.target.value }))}
            />
            <Input
              placeholder="Company"
              value={count.company}
              onChange={(event) => setCount((current) => ({ ...current, company: event.target.value }))}
              list="inventory-count-companies"
            />
            <datalist id="inventory-count-companies">
              <option value="BazarBee India" />
              <option value="BazarBee Trading" />
            </datalist>
            <Input
              placeholder="Seller id (optional)"
              value={count.seller}
              onChange={(event) => setCount((current) => ({ ...current, seller: event.target.value }))}
            />
            <Input
              placeholder="Reason"
              value={count.reason}
              onChange={(event) => setCount((current) => ({ ...current, reason: event.target.value }))}
            />
            <Button
              size="small"
              variant="secondary"
              isLoading={createCount.isPending}
              disabled={!canSubmit || !count.sku.trim() || count.counted === "" || Number(count.counted) < 0 || !count.reason.trim()}
              onClick={() => createCount.mutate()}
            >
              Request count
            </Button>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, marginTop: 8, alignItems: "center" }}>
            <Text size="xsmall" className="text-ui-fg-subtle">
              Reason chips:
            </Text>
            {REASON_CHIPS.map((reason) => (
              <Button
                key={reason}
                size="small"
                variant={count.reason === reason ? "primary" : "secondary"}
                onClick={() => setCount((current) => ({ ...current, reason }))}
              >
                {reason}
              </Button>
            ))}
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-col gap-2 px-6 py-3">
          <div className="flex flex-col gap-2 sm:flex-row sm:items-center">
            <SearchField
              value={search}
              onChange={(value) => {
                setSearch(value);
                setPage(1);
              }}
              label="Search inventory requests"
              placeholder="Search SKU, seller, company or reason"
            />
            <div style={{ display: "flex", flexWrap: "wrap", gap: 6 }}>
              <Button
                size="small"
                variant={statusFilter === "all" ? "primary" : "secondary"}
                onClick={() => {
                  setStatusFilter("all");
                  setPage(1);
                }}
              >
                All ({allRequests.length})
              </Button>
              {(["requested", "approved", "rejected"] as const).map((status) => (
                <Button
                  key={status}
                  size="small"
                  variant={statusFilter === status ? "primary" : "secondary"}
                  onClick={() => {
                    setStatusFilter(status);
                    setPage(1);
                  }}
                >
                  {titleCaseLabel(status)} ({statusCounts.get(status) ?? 0})
                </Button>
              ))}
            </div>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
            <FieldBlock label="Requested from">
              <Input
                className="w-36"
                value={dateFrom}
                onChange={(event) => {
                  setDateFrom(event.target.value);
                  setPage(1);
                }}
                placeholder="YYYY-MM-DD"
              />
            </FieldBlock>
            <FieldBlock label="Requested to">
              <Input
                className="w-36"
                value={dateTo}
                onChange={(event) => {
                  setDateTo(event.target.value);
                  setPage(1);
                }}
                placeholder="YYYY-MM-DD"
              />
            </FieldBlock>
            {filtersActive ? (
              <Button
                size="small"
                variant="transparent"
                onClick={() => {
                  setSearch("");
                  setStatusFilter("all");
                  setDateFrom("");
                  setDateTo("");
                  setPage(1);
                }}
              >
                Clear filters
              </Button>
            ) : null}
          </div>
        </div>

        {error ? (
          <Notice tone="error" onDismiss={() => setError("")}>
            {error}
          </Notice>
        ) : null}
        {notice ? (
          <Notice tone="success" onDismiss={() => setNotice("")}>
            {notice}
          </Notice>
        ) : null}

        {requests.isPending ? (
          <Table>
            <Table.Header>
              <Table.Row>
                <Table.HeaderCell>When</Table.HeaderCell>
                <Table.HeaderCell>Kind</Table.HeaderCell>
                <Table.HeaderCell>SKU</Table.HeaderCell>
                <Table.HeaderCell>Count / delta</Table.HeaderCell>
                <Table.HeaderCell>Reason</Table.HeaderCell>
                <Table.HeaderCell>Status</Table.HeaderCell>
              </Table.Row>
            </Table.Header>
            <TableSkeleton rows={6} columns={6} />
          </Table>
        ) : requests.isError || !requests.data ? (
          <ErrorState message="Could not load inventory requests." onRetry={() => requests.refetch()} />
        ) : visibleRequests.length === 0 ? (
          <EmptyState
            title={filtersActive ? "No inventory requests match" : "No inventory requests yet"}
            description={
              filtersActive
                ? "Clear the search or choose another status/date range."
                : "Seller and admin stock adjustments appear here after they are submitted."
            }
            action={
              filtersActive ? (
                <Button
                  size="small"
                  variant="secondary"
                  onClick={() => {
                    setSearch("");
                    setStatusFilter("all");
                    setDateFrom("");
                    setDateTo("");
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
              <Table aria-label="Inventory requests">
                <caption className="sr-only">Inventory requests</caption>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>When</Table.HeaderCell>
                    <Table.HeaderCell>Kind</Table.HeaderCell>
                    <Table.HeaderCell>Seller / company</Table.HeaderCell>
                    <Table.HeaderCell>SKU</Table.HeaderCell>
                    <Table.HeaderCell>Count / delta</Table.HeaderCell>
                    <Table.HeaderCell>Reason</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {visibleRequests.map((request) => (
                    <Table.Row
                      key={request.id}
                      style={{
                        cursor: "pointer",
                        background: request.id === selectedId ? "#f8fafc" : undefined,
                      }}
                      onClick={() => {
                        setSelectedId(request.id === selectedId ? null : request.id);
                        setDecisionNote("");
                        setError("");
                        setNotice("");
                      }}
                    >
                      <Table.Cell className="min-w-[170px]">
                        <Text size="small">{formatDateTime(request.requested_at)}</Text>
                        <div className="mt-1">
                          <CopyableId value={request.requested_by} label="requester" />
                        </div>
                      </Table.Cell>
                      <Table.Cell>
                        <StatusBadge
                          className="whitespace-nowrap"
                          color={request.request_kind === "stock_count" ? "blue" : "grey"}
                        >
                          {request.request_kind === "stock_count" ? "Stock count" : "Adjustment"}
                        </StatusBadge>
                      </Table.Cell>
                      <Table.Cell className="min-w-[180px]">
                        <Text size="small" weight="plus">
                          {request.seller_name ?? request.company_name ?? "Marketplace stock"}
                        </Text>
                        {request.seller_id ? (
                          <div className="mt-1">
                            <CopyableId value={request.seller_id} label="seller ID" />
                          </div>
                        ) : request.company_name && request.seller_name ? (
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {request.company_name}
                          </Text>
                        ) : null}
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small" className="whitespace-nowrap">
                          {request.sku}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        {request.request_kind === "stock_count" ? (
                          <>
                            <Text size="small" weight="plus">
                              {request.counted_quantity ?? "-"} counted
                            </Text>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              on hand {request.on_hand_before ?? "-"} · delta{" "}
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
                        <StatusPill status={request.status} />
                      </Table.Cell>
                      <Table.Cell>
                        <Button size="small" variant="secondary">
                          {request.id === selectedId ? "Selected" : "Review"}
                        </Button>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
            <Pagination
              page={currentPage}
              pageSize={PAGE_SIZE}
              total={filteredRequests.length}
              onPrevious={() => setPage((value) => Math.max(1, value - 1))}
              onNext={() => setPage((value) => Math.min(pageCount, value + 1))}
            />
          </>
        )}

        {/* Master-detail */}
        {selected ? (
          <div style={{ borderTop: "1px solid #e5e7eb" }}>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 8,
                alignItems: "center",
                justifyContent: "space-between",
                padding: "14px 24px 4px",
              }}
            >
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                <Text size="large" weight="plus">
                  {selected.request_kind === "stock_count" ? "Stock count" : "Adjustment"} ·{" "}
                  {selected.sku}
                </Text>
                <StatusPill status={selected.status} />
                <StatusBadge color="grey">{selected.id.slice(0, 8)}</StatusBadge>
              </div>
              <Button size="small" variant="transparent" onClick={() => setSelectedId(null)}>
                Close detail
              </Button>
            </div>

            {/* Before/after preview */}
            <div
              style={{
                margin: "8px 24px",
                border: "1px solid #e5e7eb",
                borderRadius: 8,
                padding: 12,
              }}
            >
              <Text size="small" weight="plus">
                Stock impact preview
              </Text>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 12, marginTop: 8 }}>
                <StatCard label="On hand before" value={selected.on_hand_before !== null ? qty(selected.on_hand_before) : "-"} />
                <StatCard
                  label={selected.request_kind === "stock_count" ? "Counted qty" : "Adjustment delta"}
                  value={
                    selected.request_kind === "stock_count"
                      ? selected.counted_quantity !== null
                        ? qty(selected.counted_quantity)
                        : "-"
                      : `${selected.quantity_delta > 0 ? "+" : ""}${qty(selected.quantity_delta)}`
                  }
                />
                <StatCard
                  label="Delta (after - before)"
                  value={`${selected.quantity_delta > 0 ? "+" : ""}${qty(selected.quantity_delta)}`}
                  tone={selected.quantity_delta > 0 ? "success" : selected.quantity_delta < 0 ? "danger" : "default"}
                  hint={selected.quantity_delta > 0 ? "stock increase" : selected.quantity_delta < 0 ? "stock decrease" : "no change"}
                />
                <StatCard
                  label="Current Tryton on hand (all locations)"
                  value={stock.data ? qty(stock.data.on_hand ?? 0) : stock.isPending ? "..." : "-"}
                  hint={
                    selected.location_id
                      ? `request location id ${selected.location_id}`
                      : "company default location at posting"
                  }
                />
              </div>
              {stockLocations.length > 0 ? (
                <div style={{ marginTop: 8 }}>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    By location:{" "}
                    {stockLocations
                      .map((location) => `${location.id} ${location.name}: ${qty(location.on_hand)} on hand`)
                      .join(" · ")}
                  </Text>
                </div>
              ) : null}
              <div style={{ marginTop: 6 }}>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Valuation impact (delta × weighted average cost) is shown on the{" "}
                  <Link to="/stock-valuation" className="text-ui-fg-interactive">
                    Stock valuation
                  </Link>{" "}
                  screen after posting.
                </Text>
              </div>
            </div>

            <DetailGrid>
              <DetailItem label="Request id">{selected.id}</DetailItem>
              <DetailItem label="SKU / product">
                <code>{selected.sku}</code> · {selected.product_id ?? "-"}
              </DetailItem>
              <DetailItem label="Company">{selected.company_name ?? "-"}</DetailItem>
              <DetailItem label="Seller">
                {selected.seller_name ?? selected.seller_id ?? "-"}
              </DetailItem>
              <DetailItem label="Offer">{selected.offer_id ?? "-"}</DetailItem>
              <DetailItem label="Reason">{selected.reason}</DetailItem>
              <DetailItem label="Requested by">
                {selected.requested_by} · {formatDateTime(selected.requested_at)}
              </DetailItem>
              <DetailItem label="Decided by">
                {selected.decided_by ? `${selected.decided_by} · ${formatDateTime(selected.decided_at)}` : "-"}
              </DetailItem>
              <DetailItem label="Decision note">{selected.decision_note ?? "-"}</DetailItem>
            </DetailGrid>

            {/* Timeline */}
            <div style={{ padding: "8px 24px 12px" }}>
              <Text size="small" weight="plus" className="mb-2">
                Posting timeline
              </Text>
              <ol style={{ display: "flex", flexDirection: "column", gap: 8, paddingLeft: 18, listStyle: "decimal", fontSize: 13 }}>
                <li>
                  <strong>Requested</strong> — {selected.requested_by}, {formatDateTime(selected.requested_at)}
                </li>
                <li>
                  <strong>Decision</strong> —{" "}
                  {selected.status === "requested" ? (
                    <StatusPill status="pending_approval" />
                  ) : selected.status === "approved" ? (
                    <>
                      <StatusPill status="approved" /> by {selected.decided_by ?? "-"} at{" "}
                      {formatDateTime(selected.decided_at)}
                      {selected.decision_note ? ` — ${selected.decision_note}` : ""}
                    </>
                  ) : (
                    <>
                      <StatusPill status="rejected" /> by {selected.decided_by ?? "-"} at{" "}
                      {formatDateTime(selected.decided_at)}
                      {selected.decision_note ? ` — ${selected.decision_note}` : ""}
                    </>
                  )}
                </li>
                <li>
                  <strong>Tryton posting</strong> —{" "}
                  {posting.isPending ? (
                    "loading..."
                  ) : postingFor ? (
                    <>
                      <StatusPill status={postingFor.status} />{" "}
                      {postingFor.movement_ref ?? "no reference"}
                      {postingFor.tryton_move_id ? ` · move ${postingFor.tryton_move_id}` : ""} ·
                      attempts {postingFor.attempts}
                      {postingFor.last_error ? ` · last error: ${postingFor.last_error}` : ""}
                    </>
                  ) : (
                    "not posted yet"
                  )}
                </li>
                <li>
                  <strong>Reconciliation</strong> —{" "}
                  {postingFor?.reconciliation_status ? (
                    <StatusPill status={postingFor.reconciliation_status} />
                  ) : (
                    "not reconciled yet"
                  )}
                </li>
              </ol>
            </div>

            {/* Actions */}
            <div style={{ padding: "4px 24px 20px", display: "flex", flexDirection: "column", gap: 10 }}>
              {selected.status === "requested" ? (
                <>
                  <FieldBlock label="Decision note (required to reject, optional to approve)">
                    <Textarea
                      rows={2}
                      value={decisionNote}
                      onChange={(event) => setDecisionNote(event.target.value)}
                      placeholder="Reason / evidence for the decision"
                    />
                  </FieldBlock>
                  <div style={{ display: "flex", flexWrap: "wrap", gap: 8 }}>
                    <Button
                      size="small"
                      variant="primary"
                      disabled={!canDecide}
                      onClick={() => setDecisionTarget({ request: selected, action: "approve" })}
                    >
                      Approve request
                    </Button>
                    <Button
                      size="small"
                      variant="danger"
                      disabled={!canDecide || !decisionNote.trim()}
                      onClick={() => setDecisionTarget({ request: selected, action: "reject" })}
                    >
                      Reject request
                    </Button>
                    {!decisionNote.trim() ? (
                      <div style={{ alignSelf: "center" }}>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          Enter a reason note to enable rejection.
                        </Text>
                      </div>
                    ) : null}
                  </div>
                </>
              ) : selected.status === "approved" ? (
                <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                  <Button
                    size="small"
                    variant="primary"
                    disabled={!canDecide || postingBusy === selected.id || postingFor?.status === "posted"}
                    onClick={() => void postToTryton(selected.id)}
                  >
                    {postingBusy === selected.id ? "Posting..." : "Post to Tryton"}
                  </Button>
                  <Button
                    size="small"
                    variant="secondary"
                    disabled={!canReconcile || postingBusy === selected.id || postingFor?.status !== "posted"}
                    onClick={() => void reconcileRequest(selected.id)}
                  >
                    Reconcile posting
                  </Button>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    Posting creates the Tryton stock move for delta{" "}
                    {selected.quantity_delta > 0 ? "+" : ""}
                    {qty(selected.quantity_delta)} (idempotent operation key). Reconcile checks the
                    move against the request.
                  </Text>
                </div>
              ) : (
                <Text size="xsmall" className="text-ui-fg-subtle">
                  This request was rejected and cannot be posted. Create a new count request if the
                  count was wrong.
                </Text>
              )}
            </div>
          </div>
        ) : null}
      </Container>

      <ConfirmModal
        open={decisionTarget !== null}
        title={
          decisionTarget?.action === "approve"
            ? `Approve ${decisionTarget.request.request_kind === "stock_count" ? "stock count" : "adjustment"} for ${decisionTarget.request.sku}?`
            : `Reject request for ${decisionTarget?.request.sku ?? ""}?`
        }
        confirmLabel={decisionTarget?.action === "approve" ? "Approve request" : "Reject request"}
        danger={decisionTarget?.action === "reject"}
        busy={decisionBusy}
        onCancel={() => setDecisionTarget(null)}
        onConfirm={() => void runDecision()}
      >
        {decisionTarget ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              <strong>{decisionTarget.request.sku}</strong> ·{" "}
              {decisionTarget.request.seller_name ?? decisionTarget.request.company_name ?? "Marketplace stock"} ·{" "}
              {decisionTarget.request.reason}
            </div>
            <div>
              Before: on hand {decisionTarget.request.on_hand_before ?? "-"}
              {decisionTarget.request.request_kind === "stock_count"
                ? ` · counted ${decisionTarget.request.counted_quantity ?? "-"}`
                : ""}{" "}
              · delta{" "}
              <strong>
                {decisionTarget.request.quantity_delta > 0 ? "+" : ""}
                {qty(decisionTarget.request.quantity_delta)}
              </strong>{" "}
              ({decisionTarget.request.quantity_delta > 0 ? "increase" : decisionTarget.request.quantity_delta < 0 ? "decrease" : "no change"})
            </div>
            {decisionTarget.action === "approve" ? (
              <div>
                Approval records your identity and the decision only. Stock does not change until
                an ERP operator clicks <strong>Post to Tryton</strong>, which creates the Tryton
                stock move and valuation entry (period locks may block posting).
              </div>
            ) : (
              <div>
                Rejection reason: <strong>{decisionNote.trim()}</strong>. Nothing will be posted to
                Tryton.
              </div>
            )}
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
