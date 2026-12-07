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
import { client } from "../../lib/client";

declare const __BACKEND_URL__: string;

// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "COD collections",
  icon: CreditCard,
  rank: 11,
  nested: "/payouts",
};

type Policy = {
  seller_id: string;
  enabled: boolean;
  pincodes: string[];
  blocked_category_ids: string[];
  max_order_minor: number | null;
  buyer_daily_cap_minor: number | null;
  seller_daily_cap_minor: number | null;
  cod_fee_minor: number;
  commission_bps: number;
};

type Collection = {
  id: string;
  order_group_id: string;
  status: "pending" | "collected" | "short" | "refused";
  expected_minor: number;
  collected_minor: number;
  currency: string;
  collector_kind: string | null;
  collected_at: string | null;
  proof_ref: string | null;
  reason: string | null;
  version: number;
  created_at: string;
};

type DuesEntry = {
  id: string;
  seller_id: string;
  period: string;
  kind: string;
  amount_minor: number;
  source_ref: string | null;
  note: string | null;
};

type Statement = {
  seller_id: string;
  total_due_minor: number;
  tcs_pending: boolean;
  tcs_default_rate_applied: boolean;
  entries: DuesEntry[];
};

type Approval = {
  id: string;
  action_type: "cash_correction" | "commission_override";
  order_group_id: string;
  seller_id: string | null;
  payload: Record<string, unknown>;
  requested_by: string;
  requested_at: string;
  status: string;
};

type GroupInfo = {
  display: string;
  orderIds: string;
  customer: string;
  sellerIds: string[];
  sellerNames: string[];
  created_at: string;
  total_minor: number;
};

type CashForm = {
  status: "collected" | "short" | "refused";
  amount: string;
  proof: string;
  reason: string;
};

const money = (minor: number, currency = "INR") =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency,
    maximumFractionDigits: 2,
  }).format((Number(minor) || 0) / 100);

const ageInDays = (value: string) => {
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return `${Math.max(0, Math.floor((Date.now() - date.getTime()) / 86_400_000))}d`;
};

const statusTone = (status: Collection["status"]) => {
  if (status === "collected") return "green" as const;
  if (status === "pending") return "orange" as const;
  return "red" as const;
};

async function api<T>(path: string, init?: RequestInit): Promise<T> {
  const response = await fetch(`${__BACKEND_URL__}${path}`, {
    credentials: "include",
    ...init,
    headers: { "content-type": "application/json", ...(init?.headers ?? {}) },
  });
  const body = (await response.json()) as T & { message?: string };
  if (!response.ok) throw new Error(body.message ?? `Request failed (${response.status})`);
  return body;
}

export default function CodPage() {
  const [tab, setTab] = useState<"collections" | "policies" | "statements" | "approvals">("collections");
  const [collections, setCollections] = useState<Collection[]>([]);
  const [approvals, setApprovals] = useState<Approval[]>([]);
  const [policies, setPolicies] = useState<Policy[]>([]);
  const [statements, setStatements] = useState<Statement[]>([]);
  const [sellers, setSellers] = useState<Array<{ id: string; name: string }>>([]);
  const [groups, setGroups] = useState<Record<string, GroupInfo>>({});
  const [globalCommissionZero, setGlobalCommissionZero] = useState(false);
  const [statusFilter, setStatusFilter] = useState("all");
  const [search, setSearch] = useState("");
  const [period, setPeriod] = useState(new Date().toISOString().slice(0, 7));
  const [editing, setEditing] = useState<Policy | null>(null);
  const [creating, setCreating] = useState(false);
  const [form, setForm] = useState<Record<string, string>>({});
  const [cashTarget, setCashTarget] = useState<Collection | null>(null);
  const [cashEvents, setCashEvents] = useState<
    Array<{ id: string; event_type: string; actor_user_id: string; created_at: string; payload: Record<string, unknown> }>
  >([]);
  const [cashForm, setCashForm] = useState<CashForm>({
    status: "collected",
    amount: "",
    proof: "",
    reason: "",
  });
  const [overrideForm, setOverrideForm] = useState({
    order: "",
    seller: "",
    commission: "",
    reason: "",
  });
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(true);

  const sellerName = (sellerId: string) =>
    sellers.find((seller) => seller.id === sellerId)?.name ?? sellerId;

  const loadCollections = async () => {
    const data = await api<{ collections: Collection[] }>("/admin/buildkart/cod/collections");
    setCollections(data.collections ?? []);
  };
  const loadPolicies = async () => {
    const data = await api<{ policies: Policy[] }>("/admin/buildkart/cod/policies");
    setPolicies(data.policies ?? []);
  };
  const loadApprovals = async () => {
    const data = await api<{ approvals: Approval[] }>("/admin/buildkart/cod/approvals");
    setApprovals(data.approvals ?? []);
  };
  const loadStatements = async (nextPeriod = period) => {
    const data = await api<{ statements: Statement[] }>(
      `/admin/buildkart/cod/statements?period=${encodeURIComponent(nextPeriod)}`,
    );
    setStatements(data.statements ?? []);
  };
  const loadReference = async () => {
    const [sellerResult, groupResult, commissionResult] = await Promise.all([
      api<{ sellers?: Array<{ id: string; name: string }> }>(
        "/admin/sellers?limit=200&fields=id,name",
      ).catch(() => ({ sellers: [] })),
      api<{ order_groups?: Array<Record<string, unknown>> }>(
        "/admin/order-groups?limit=100&fields=id,display_id,total,created_at,currency_code,orders.id,orders.display_id,orders.email,orders.seller.id,orders.seller.name",
      ).catch(() => ({ order_groups: [] })),
      api<{ commission_rates?: Array<{ type?: string; value?: number | string }> }>(
        "/admin/commission-rates?is_default=true&fields=id,type,value",
      ).catch(() => ({ commission_rates: [] })),
    ]);
    setSellers(sellerResult.sellers ?? []);
    const mapped: Record<string, GroupInfo> = {};
    for (const group of groupResult.order_groups ?? []) {
      const orders = Array.isArray(group.orders)
        ? (group.orders as Array<Record<string, unknown>>)
        : [];
      const sellerIds = [
        ...new Set(
          orders
            .map((order) =>
              String((order.seller as { id?: string } | undefined)?.id ?? ""),
            )
            .filter(Boolean),
        ),
      ];
      mapped[String(group.id)] = {
        display: `#G${String(group.display_id ?? "")}`,
        orderIds: orders.map((order) => `#${String(order.display_id ?? "")}`).join(", "),
        customer: String(orders[0]?.email ?? "—"),
        sellerIds,
        sellerNames: orders
          .map((order) => String((order.seller as { name?: string } | undefined)?.name ?? ""))
          .filter(Boolean),
        created_at: String(group.created_at ?? ""),
        total_minor: Number(group.total ?? 0),
      };
    }
    setGroups(mapped);
    const rate = commissionResult.commission_rates?.[0];
    setGlobalCommissionZero(
      !rate || (rate.type === "percentage" && Number(rate.value ?? 0) === 0),
    );
  };

  useEffect(() => {
    setError("");
    Promise.all([loadCollections(), loadPolicies(), loadStatements(), loadReference(), loadApprovals()])
      .catch((caught) => setError((caught as Error).message))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const refresh = async () => {
    setError("");
    try {
      await Promise.all([loadCollections(), loadPolicies(), loadStatements(), loadApprovals()]);
      setNotice("COD ledger refreshed.");
    } catch (caught) {
      setError((caught as Error).message);
    }
  };

  const visibleCollections = useMemo(() => {
    const needle = search.trim().toLowerCase();
    return collections.filter((collection) => {
      if (statusFilter !== "all" && collection.status !== statusFilter) return false;
      if (!needle) return true;
      const group = groups[collection.order_group_id];
      const haystack = [
        group?.display,
        group?.orderIds,
        group?.customer,
        ...(group?.sellerIds ?? []),
        ...(group?.sellerNames ?? []),
      ]
        .filter(Boolean)
        .join(" ")
        .toLowerCase();
      return (
        collection.order_group_id.toLowerCase() === needle || haystack.includes(needle)
      );
    });
  }, [collections, groups, search, statusFilter]);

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

  const openCash = async (collection: Collection) => {
    setCashTarget(collection);
    setCashEvents([]);
    setCashForm({
      status: collection.status === "pending" ? "collected" : collection.status,
      amount: String(
        (collection.collected_minor || collection.expected_minor || 0) / 100,
      ),
      proof: collection.proof_ref ?? "",
      reason: collection.reason ?? "",
    });
    setError("");
    setNotice("");
    try {
      const detail = (await client.admin.buildkart.orderGroups.$id.cod.query({
        $id: collection.order_group_id,
      })) as {
        events?: Array<{
          id: string;
          event_type: string;
          actor_user_id: string;
          created_at: string;
          payload: Record<string, unknown>;
        }>;
      };
      setCashEvents(detail.events ?? []);
    } catch {
      setCashEvents([]);
    }
  };

  const saveCash = async () => {
    if (!cashTarget) return;
    setError("");
    try {
      if (cashForm.reason.trim().length < 3) {
        throw new Error("A reason is required for every admin cash entry.");
      }
      const expected = cashTarget.expected_minor;
      const amount =
        cashForm.status === "collected"
          ? expected
          : cashForm.status === "refused"
            ? 0
            : Math.round(Number(cashForm.amount) * 100);
      const result = (await client.admin.buildkart.orderGroups.$id.cod.mutate({
        $id: cashTarget.order_group_id,
        status: cashForm.status,
        amount_minor: amount,
        proof_ref: cashForm.proof.trim() || null,
        reason: cashForm.reason.trim() || null,
        expected_version: cashTarget.version,
      } as never)) as { approval_required?: boolean; threshold_minor?: number };
      if (result.approval_required) {
        setNotice(
          `Cash correction above ${money(result.threshold_minor ?? 0)} sent for a second finance approval.`,
        );
        setCashTarget(null);
        await loadApprovals();
        return;
      }
      setNotice(`Cash entry saved for ${cashTarget.order_group_id}.`);
      setCashTarget(null);
      await Promise.all([loadCollections(), loadStatements()]);
    } catch (caught) {
      setError((caught as Error).message);
    }
  };

  const startEdit = (policy: Policy | null) => {
    setCreating(!policy);
    setEditing(policy ?? { seller_id: "", enabled: true, pincodes: [], blocked_category_ids: [], max_order_minor: null, buyer_daily_cap_minor: null, seller_daily_cap_minor: null, cod_fee_minor: 0, commission_bps: 300 });
    setForm({
      seller: policy?.seller_id ?? "",
      enabled: policy ? String(policy.enabled) : "true",
      commission: String((policy?.commission_bps ?? 300) / 100),
      pincodes: (policy?.pincodes ?? []).join(", "),
      blocked: (policy?.blocked_category_ids ?? []).join(", "),
      maxOrder: policy?.max_order_minor ? String(policy.max_order_minor / 100) : "",
      buyerCap: policy?.buyer_daily_cap_minor ? String(policy.buyer_daily_cap_minor / 100) : "",
      sellerCap: policy?.seller_daily_cap_minor ? String(policy.seller_daily_cap_minor / 100) : "",
      fee: String((policy?.cod_fee_minor ?? 0) / 100),
    });
    setNotice("");
  };

  const savePolicy = async () => {
    setError("");
    try {
      const minor = (value: string) => {
        if (!value.trim()) return null;
        const parsed = Math.round(Number(value) * 100);
        return Number.isFinite(parsed) && parsed >= 0 ? parsed : null;
      };
      const sellerId = creating ? form.seller.trim() : editing?.seller_id ?? "";
      if (!sellerId) throw new Error("Choose a seller before saving the policy.");
      await client.admin.buildkart.cod.policies.mutate({
        seller_id: sellerId,
        enabled: form.enabled === "true",
        commission_bps: Math.round(Number(form.commission || "3") * 100),
        pincodes: form.pincodes.split(",").map((value) => value.replace(/\D/g, "")).filter(Boolean),
        blocked_category_ids: form.blocked.split(",").map((value) => value.trim()).filter(Boolean),
        max_order_minor: minor(form.maxOrder),
        buyer_daily_cap_minor: minor(form.buyerCap),
        seller_daily_cap_minor: minor(form.sellerCap),
        cod_fee_minor: minor(form.fee) ?? 0,
      } as never);
      setNotice(`COD policy saved for ${sellerName(sellerId)}.`);
      setEditing(null);
      setCreating(false);
      await loadPolicies();
    } catch (caught) {
      setError((caught as Error).message);
    }
  };

  const saveCommissionOverride = async () => {
    setError("");
    setNotice("");
    try {
      const data = (await client.admin.buildkart.cod.commission.mutate({
        order_group_id: overrideForm.order.trim(),
        seller_id: overrideForm.seller.trim(),
        commission_bps: Math.round(Number(overrideForm.commission || "0") * 100),
        reason: overrideForm.reason.trim(),
      } as never)) as {
        approval_required?: boolean;
        recomputed?: boolean;
        due?: { commission_bps: number } | null;
      };
      if (data.approval_required) {
        setNotice("Commission override sent for a second finance approval.");
      } else {
        setNotice(
          data.recomputed && data.due
            ? `Override saved; order repriced at ${(data.due.commission_bps / 100).toFixed(2)}%.`
            : "Override saved; it applies when cash is captured.",
        );
      }
      setOverrideForm({ order: "", seller: "", commission: "", reason: "" });
      await Promise.all([loadStatements(), loadApprovals()]);
    } catch (caught) {
      setError((caught as Error).message);
    }
  };

  const decideApproval = async (approval: Approval, decision: "approve" | "reject") => {
    setError("");
    setNotice("");
    try {
      const note =
        decision === "reject"
          ? window.prompt("Reason for rejecting this finance action?") ?? ""
          : "Approved from COD approvals queue";
      if (decision === "reject" && note.trim().length < 3) {
        throw new Error("A rejection reason is required.");
      }
      await client.admin.buildkart.cod.approvals.$id[decision].mutate({
        $id: approval.id,
        note,
      } as never);
      setNotice(`Approval ${decision === "approve" ? "executed" : "rejected"}.`);
      await Promise.all([loadApprovals(), loadCollections(), loadStatements()]);
    } catch (caught) {
      setError((caught as Error).message);
    }
  };

  const downloadCsv = (filename: string, rows: Array<Record<string, unknown>>) => {
    if (!rows.length) return;
    const header = Object.keys(rows[0]);
    const csv = [
      header.join(","),
      ...rows.map((row) =>
        header.map((key) => `"${String(row[key] ?? "").replaceAll('"', '""')}"`).join(","),
      ),
    ].join("\n");
    const url = URL.createObjectURL(new Blob([csv], { type: "text/csv" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = filename;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportCollections = () =>
    downloadCsv(
      `bazarbee-cod-collections-${new Date().toISOString().slice(0, 10)}.csv`,
      visibleCollections.map((collection) => {
        const group = groups[collection.order_group_id];
        return {
          order_group_id: collection.order_group_id,
          order_number: group?.display ?? "",
          customer: group?.customer ?? "",
          sellers: (group?.sellerIds ?? []).map(sellerName).join(" | "),
          status: collection.status,
          expected_minor: collection.expected_minor,
          collected_minor: collection.collected_minor,
          currency: collection.currency,
          age_days: group?.created_at ? ageInDays(group.created_at) : "",
          proof_ref: collection.proof_ref ?? "",
          collected_at: collection.collected_at ?? "",
        };
      }),
    );

  const exportDues = () => {
    const rows = statements.flatMap((statement) =>
      statement.entries.map((entry) => ({
        seller: sellerName(statement.seller_id),
        seller_id: statement.seller_id,
        period: entry.period,
        kind: entry.kind,
        amount_minor: entry.amount_minor,
        source_ref: entry.source_ref ?? "",
        note: entry.note ?? "",
      })),
    );
    downloadCsv(`bazarbee-cod-dues-${period}.csv`, rows);
  };

  return (
    <SingleColumnPage>
      <div className="flex flex-col gap-y-3">
        <Container className="p-0">
          <div className="flex flex-wrap items-center justify-between gap-3 px-6 py-5">
            <div>
              <Heading level="h1">COD collections</Heading>
              <Text size="small" className="text-ui-fg-subtle">
                Cash taken at the door, the seller opt-in policy, and the dues it
                creates. Settlements explain each period; payouts move the money.
              </Text>
            </div>
            <div className="flex flex-wrap gap-2">
              <Button size="small" variant={tab === "collections" ? "primary" : "secondary"} onClick={() => setTab("collections")}>
                Collections ({collections.length})
              </Button>
              <Button size="small" variant={tab === "policies" ? "primary" : "secondary"} onClick={() => setTab("policies")}>
                Policies ({policies.length})
              </Button>
              <Button size="small" variant={tab === "statements" ? "primary" : "secondary"} onClick={() => setTab("statements")}>
                Dues
              </Button>
              <Button size="small" variant={tab === "approvals" ? "primary" : "secondary"} onClick={() => setTab("approvals")}>
                Approvals ({approvals.length})
              </Button>
              <Button size="small" variant="secondary" onClick={() => void refresh()} isLoading={loading}>
                Refresh
              </Button>
            </div>
          </div>
          {globalCommissionZero ? (
            <div className="mx-6 mb-4 rounded-lg border border-ui-border-error bg-ui-bg-base px-4 py-3">
              <Text size="small" weight="plus" className="text-ui-fg-error">
                Global commission is 0% or unset.
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                COD policies use their own rate, but prepaid orders will earn no platform commission
                until Settings → Commissions is configured.
              </Text>
            </div>
          ) : null}
          {error ? <Text size="small" className="px-6 pb-4 text-ui-fg-error">{error}</Text> : null}
          {notice ? <Text size="small" className="px-6 pb-4 text-ui-fg-subtle">{notice}</Text> : null}
        </Container>

        {tab === "collections" ? (
          <>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <Container className="p-4">
                <Text size="xsmall" className="text-ui-fg-subtle">Pending cash</Text>
                <Text size="large" weight="plus">{money(totals.pending)}</Text>
                <Text size="xsmall" className="text-ui-fg-muted">{collections.filter((item) => item.status === "pending").length} orders</Text>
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
              <div className="flex flex-wrap items-end gap-3 border-b border-ui-border-base px-6 py-4">
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Search</Text>
                  <Input value={search} onChange={(event) => setSearch(event.target.value)} placeholder="Order, customer, seller or group id" />
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Status</Text>
                  <select className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm" value={statusFilter} onChange={(event) => setStatusFilter(event.target.value)}>
                    <option value="all">All statuses</option>
                    <option value="pending">Pending</option>
                    <option value="collected">Collected</option>
                    <option value="short">Short</option>
                    <option value="refused">Refused</option>
                  </select>
                </label>
                <Button size="small" variant="secondary" onClick={exportCollections}>Export CSV</Button>
              </div>

              {cashTarget ? (
                <div className="border-b border-ui-border-base bg-ui-bg-subtle px-6 py-5">
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div>
                      <Text size="small" weight="plus">Record cash · {cashTarget.order_group_id}</Text>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        Expected {money(cashTarget.expected_minor, cashTarget.currency)}. The entry is audited with your operator id.
                      </Text>
                    </div>
                    <Button size="small" variant="secondary" onClick={() => setCashTarget(null)}>Cancel</Button>
                  </div>
                  <div className="mt-4 grid grid-cols-1 gap-3 fin-grid-4">
                    <label className="flex flex-col gap-1">
                      <Text size="xsmall">Result</Text>
                      <select className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm" value={cashForm.status} onChange={(event) => setCashForm({ ...cashForm, status: event.target.value as CashForm["status"] })}>
                        <option value="collected">Collected in full</option>
                        <option value="short">Short collection</option>
                        <option value="refused">Refused · no cash</option>
                      </select>
                    </label>
                    <label className="flex flex-col gap-1">
                      <Text size="xsmall">Cash collected ₹</Text>
                      <Input value={cashForm.status === "collected" ? String(cashTarget.expected_minor / 100) : cashForm.amount} disabled={cashForm.status !== "short"} onChange={(event) => setCashForm({ ...cashForm, amount: event.target.value })} />
                    </label>
                    <label className="flex flex-col gap-1">
                      <Text size="xsmall">Proof reference</Text>
                      <Input value={cashForm.proof} onChange={(event) => setCashForm({ ...cashForm, proof: event.target.value })} placeholder="Receipt / UPI / photo ref" />
                    </label>
                    <label className="flex flex-col gap-1">
                      <Text size="xsmall">Reason (required)</Text>
                      <Input value={cashForm.reason} onChange={(event) => setCashForm({ ...cashForm, reason: event.target.value })} placeholder="Collection or correction reason" />
                    </label>
                  </div>
                  <div className="mt-3 flex flex-wrap items-center gap-3">
                    <Button size="small" onClick={() => void saveCash()}>Save cash entry</Button>
                    <Text size="xsmall" className="text-ui-fg-subtle">
                      {cashEvents.length} audit event{cashEvents.length === 1 ? "" : "s"}
                    </Text>
                  </div>
                  {cashEvents.length > 0 ? (
                    <div className="mt-3 rounded-lg border border-ui-border-base bg-ui-bg-base px-3 py-2">
                      {cashEvents.slice(-4).map((event) => (
                        <div key={event.id} className="flex flex-wrap justify-between gap-2 py-1 text-xs">
                          <Text size="xsmall" weight="plus">{event.event_type}</Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {event.actor_user_id} · {new Date(event.created_at).toLocaleString("en-IN")}
                          </Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {String(event.payload?.status ?? "")}
                            {event.payload?.reason ? ` · ${String(event.payload.reason)}` : ""}
                          </Text>
                        </div>
                      ))}
                    </div>
                  ) : null}
                </div>
              ) : null}

              <div style={{ overflowX: "auto" }}>
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Order</Table.HeaderCell>
                      <Table.HeaderCell>Seller</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Expected</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Collected</Table.HeaderCell>
                      <Table.HeaderCell>Age</Table.HeaderCell>
                      <Table.HeaderCell>Proof</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {visibleCollections.map((collection) => {
                      const group = groups[collection.order_group_id];
                      return (
                        <Table.Row key={collection.id}>
                          <Table.Cell>
                            <Link
                              className="text-sm font-medium text-ui-fg-interactive hover:underline"
                              to={`/orders?search=${encodeURIComponent(
                                group?.orderIds?.split(",")[0]?.trim().replace("#", "") ||
                                  collection.order_group_id,
                              )}`}
                            >
                              {group?.display ?? collection.order_group_id}
                            </Link>
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {group?.orderIds ?? collection.order_group_id} · {group?.customer ?? "—"}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            <Text size="small">
                              {(group?.sellerIds ?? []).map(sellerName).join(", ") || "—"}
                            </Text>
                          </Table.Cell>
                          <Table.Cell>
                            <StatusBadge color={statusTone(collection.status)}>{collection.status}</StatusBadge>
                          </Table.Cell>
                          <Table.Cell className="text-right">{money(collection.expected_minor, collection.currency)}</Table.Cell>
                          <Table.Cell className="text-right">{money(collection.collected_minor, collection.currency)}</Table.Cell>
                          <Table.Cell>{ageInDays(group?.created_at ?? collection.created_at)}</Table.Cell>
                          <Table.Cell>{collection.proof_ref ?? "—"}</Table.Cell>
                          <Table.Cell className="text-right">
                            <Button size="small" variant="secondary" disabled={collection.status === "refused"} onClick={() => void openCash(collection)}>
                              {collection.status === "pending" ? "Record cash" : "Correct"}
                            </Button>
                          </Table.Cell>
                        </Table.Row>
                      );
                    })}
                    {visibleCollections.length === 0 ? (
                      <Table.Row>
                        <Table.Cell>
                          <Text size="small" className="text-ui-fg-subtle">No COD collections match this filter.</Text>
                        </Table.Cell>
                      </Table.Row>
                    ) : null}
                  </Table.Body>
                </Table>
              </div>
            </Container>

            <Container className="p-0">
              <div className="border-b border-ui-border-base px-6 py-5">
                <Text size="small" weight="plus">Per-order commission override</Text>
                <Text size="xsmall" className="mt-1 text-ui-fg-subtle">
                  Applies to one seller on one COD order. Without an override the seller policy rate is used.
                </Text>
                <div className="mt-3 grid grid-cols-1 gap-3 fin-grid-4">
                  <Input value={overrideForm.order} onChange={(event) => setOverrideForm({ ...overrideForm, order: event.target.value })} placeholder="Order group id" />
                  <Input value={overrideForm.seller} onChange={(event) => setOverrideForm({ ...overrideForm, seller: event.target.value })} placeholder="Seller id" />
                  <Input value={overrideForm.commission} onChange={(event) => setOverrideForm({ ...overrideForm, commission: event.target.value })} placeholder="Commission %" />
                  <Input value={overrideForm.reason} onChange={(event) => setOverrideForm({ ...overrideForm, reason: event.target.value })} placeholder="Reason (required)" />
                </div>
                <div className="mt-3">
                  <Button size="small" onClick={() => void saveCommissionOverride()}>Set override</Button>
                </div>
              </div>
            </Container>
          </>
        ) : null}

        {tab === "policies" ? (
          <Container className="p-0">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-ui-border-base px-6 py-4">
              <div>
                <Text size="small" weight="plus">Seller COD policies</Text>
                <Text size="xsmall" className="text-ui-fg-subtle">Opt-in, caps, pincodes, fee and commission.</Text>
              </div>
              <Button size="small" onClick={() => startEdit(null)}>New policy</Button>
            </div>
            <div style={{ overflowX: "auto" }}>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Seller</Table.HeaderCell>
                    <Table.HeaderCell>Enabled</Table.HeaderCell>
                    <Table.HeaderCell>Commission</Table.HeaderCell>
                    <Table.HeaderCell>Per order cap</Table.HeaderCell>
                    <Table.HeaderCell>Pincodes</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {policies.map((policy) => (
                    <Table.Row key={policy.seller_id}>
                      <Table.Cell>{sellerName(policy.seller_id)}</Table.Cell>
                      <Table.Cell><StatusBadge color={policy.enabled ? "green" : "grey"}>{policy.enabled ? "On" : "Off"}</StatusBadge></Table.Cell>
                      <Table.Cell>{(policy.commission_bps / 100).toFixed(2)}%</Table.Cell>
                      <Table.Cell>{policy.max_order_minor ? money(policy.max_order_minor) : "Global cap"}</Table.Cell>
                      <Table.Cell>{policy.pincodes.length ? policy.pincodes.join(", ") : "All"}</Table.Cell>
                      <Table.Cell className="text-right"><Button size="small" variant="secondary" onClick={() => startEdit(policy)}>Edit</Button></Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
            {editing ? (
              <div className="grid grid-cols-1 gap-4 border-t border-ui-border-base px-6 py-5 md:grid-cols-3">
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Seller</Text>
                  {sellers.length > 0 ? (
                    <select className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm" value={form.seller} disabled={!creating} onChange={(event) => setForm({ ...form, seller: event.target.value })}>
                      <option value="">Choose seller</option>
                      {sellers.map((seller) => <option key={seller.id} value={seller.id}>{seller.name}</option>)}
                    </select>
                  ) : (
                    <Input value={form.seller} disabled={!creating} onChange={(event) => setForm({ ...form, seller: event.target.value })} placeholder="Seller id" />
                  )}
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Enabled</Text>
                  <select className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm" value={form.enabled} onChange={(event) => setForm({ ...form, enabled: event.target.value })}>
                    <option value="true">On</option>
                    <option value="false">Off</option>
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Commission %</Text>
                  <Input type="number" step="0.01" value={form.commission} onChange={(event) => setForm({ ...form, commission: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">COD fee ₹</Text>
                  <Input type="number" step="0.01" value={form.fee} onChange={(event) => setForm({ ...form, fee: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Per-order cap ₹</Text>
                  <Input type="number" value={form.maxOrder} onChange={(event) => setForm({ ...form, maxOrder: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Buyer daily cap ₹</Text>
                  <Input type="number" value={form.buyerCap} onChange={(event) => setForm({ ...form, buyerCap: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Seller daily cap ₹</Text>
                  <Input type="number" value={form.sellerCap} onChange={(event) => setForm({ ...form, sellerCap: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1 md:col-span-2">
                  <Text size="xsmall">Pincodes (comma separated, blank = all)</Text>
                  <Input value={form.pincodes} onChange={(event) => setForm({ ...form, pincodes: event.target.value })} />
                </label>
                <label className="flex flex-col gap-1 md:col-span-3">
                  <Text size="xsmall">Blocked category ids (comma separated)</Text>
                  <Input value={form.blocked} onChange={(event) => setForm({ ...form, blocked: event.target.value })} />
                </label>
                <div className="flex gap-2 md:col-span-3">
                  <Button size="small" onClick={() => void savePolicy()}>Save policy</Button>
                  <Button size="small" variant="secondary" onClick={() => { setEditing(null); setCreating(false); }}>Cancel</Button>
                </div>
              </div>
            ) : null}
          </Container>
        ) : null}

        {tab === "statements" ? (
          <Container className="p-0">
            <div className="flex flex-wrap items-end gap-3 border-b border-ui-border-base px-6 py-4">
              <label className="flex flex-col gap-1">
                <Text size="xsmall">Period</Text>
                <Input value={period} onChange={(event) => setPeriod(event.target.value)} placeholder="2026-11" />
              </label>
              <Button size="small" onClick={() => void loadStatements(period)}>Load</Button>
              <Button size="small" variant="secondary" onClick={exportDues}>Export CSV</Button>
              <Link className="text-xs font-medium text-ui-fg-interactive hover:underline" to={`/settlement-statements?period=${encodeURIComponent(period)}`}>
                Open settlements for {period}
              </Link>
            </div>
            <div style={{ overflowX: "auto" }}>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Seller</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Commission</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">GST on commission</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">TCS</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Total due</Table.HeaderCell>
                    <Table.HeaderCell>TCS source</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {statements.map((statement) => {
                    const sum = (kind: string) =>
                      statement.entries
                        .filter((entry) => entry.kind === kind)
                        .reduce((total, entry) => total + entry.amount_minor, 0);
                    return (
                      <Table.Row key={statement.seller_id}>
                        <Table.Cell>{sellerName(statement.seller_id)}</Table.Cell>
                        <Table.Cell className="text-right">{money(sum("commission"))}</Table.Cell>
                        <Table.Cell className="text-right">{money(sum("gst_on_commission"))}</Table.Cell>
                        <Table.Cell className="text-right">{money(sum("tcs"))}</Table.Cell>
                        <Table.Cell className="text-right">{money(statement.total_due_minor)}</Table.Cell>
                        <Table.Cell>{statement.tcs_pending ? "Pending product rate" : statement.tcs_default_rate_applied ? "18% default" : "Product rate"}</Table.Cell>
                      </Table.Row>
                    );
                  })}
                  {statements.length === 0 ? (
                    <Table.Row><Table.Cell><Text size="small" className="text-ui-fg-subtle">No dues for this period. Dues appear after cash is recorded.</Text></Table.Cell></Table.Row>
                  ) : null}
                </Table.Body>
              </Table>
            </div>
          </Container>
        ) : null}

        {tab === "approvals" ? (
          <Container className="p-0">
            <div className="border-b border-ui-border-base px-6 py-4">
              <Text size="small" weight="plus">Pending finance approvals</Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Cash corrections above the threshold and every commission override require a
                different finance operator to approve. The requester cannot approve their own action.
              </Text>
            </div>
            <div style={{ overflowX: "auto" }}>
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Action</Table.HeaderCell>
                    <Table.HeaderCell>Order</Table.HeaderCell>
                    <Table.HeaderCell>Detail</Table.HeaderCell>
                    <Table.HeaderCell>Requested by</Table.HeaderCell>
                    <Table.HeaderCell>Requested</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {approvals.map((approval) => (
                    <Table.Row key={approval.id}>
                      <Table.Cell>
                        <StatusBadge color="orange">
                          {approval.action_type === "cash_correction"
                            ? "Cash correction"
                            : "Commission override"}
                        </StatusBadge>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small" weight="plus">
                          {groups[approval.order_group_id]?.display ?? approval.order_group_id}
                        </Text>
                        <Text size="xsmall" className="text-ui-fg-subtle">
                          {groups[approval.order_group_id]?.orderIds ?? ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        {approval.action_type === "cash_correction" ? (
                          <Text size="small">
                            {String(approval.payload.status ?? "")} ·{" "}
                            {money(Number(approval.payload.amount_minor ?? 0))}
                            {approval.payload.reason ? (
                              <Text size="xsmall" className="text-ui-fg-subtle">
                                {String(approval.payload.reason)}
                              </Text>
                            ) : null}
                          </Text>
                        ) : (
                          <Text size="small">
                            {Number(approval.payload.commission_bps ?? 0) / 100}% ·{" "}
                            {String(approval.payload.reason ?? "")}
                          </Text>
                        )}
                      </Table.Cell>
                      <Table.Cell>{approval.requested_by}</Table.Cell>
                      <Table.Cell>{new Date(approval.requested_at).toLocaleString("en-IN")}</Table.Cell>
                      <Table.Cell className="text-right">
                        <div className="flex justify-end gap-2">
                          <Button size="small" onClick={() => void decideApproval(approval, "approve")}>
                            Approve
                          </Button>
                          <Button size="small" variant="secondary" onClick={() => void decideApproval(approval, "reject")}>
                            Reject
                          </Button>
                        </div>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                  {approvals.length === 0 ? (
                    <Table.Row>
                      <Table.Cell>
                        <Text size="small" className="text-ui-fg-subtle">No pending approvals.</Text>
                      </Table.Cell>
                    </Table.Row>
                  ) : null}
                </Table.Body>
              </Table>
            </div>
          </Container>
        ) : null}
      </div>
    </SingleColumnPage>
  );
}
