import { Clock } from "@medusajs/icons";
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
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { erpFetch, todayIso } from "../../lib/erp-finance";

type OutboxEntry = {
  id: number;
  reference: string;
  status: "pending" | "posting" | "posted" | "failed";
  attempts: number;
  lastError: string | null;
  moveId: number | null;
  moveNumber: string | null;
  updatedAt: string | null;
};

type OutboxResponse = {
  items: OutboxEntry[];
  counts: { pending: number; posting: number; posted: number; failed: number };
};

type DrainResult = {
  processed: number;
  posted: number;
  failed: OutboxEntry[];
};

type TcsHistoryRow = {
  rateBps: number;
  effectiveFrom: string;
  reason: string;
  updatedBy: string | null;
  createdAt: string | null;
};

type TaxConfig = {
  tcs: {
    code: string;
    statutory_default_bps: number;
    effective_rate_bps: number;
    effective_rate_percent: string;
    history: TcsHistoryRow[];
  };
};

export const config: RouteConfig = {
  label: "Outbox & TCS config",
  icon: Clock,
  rank: 22,
  nested: "/payouts",
};

function statusColor(status: string): "green" | "red" | "blue" | "orange" | "grey" {
  if (status === "posted") return "green";
  if (status === "failed") return "red";
  if (status === "pending" || status === "posting") return "orange";
  return "grey";
}

export default function OutboxTaxConfigPage() {
  const queryClient = useQueryClient();
  const [statusFilter, setStatusFilter] = useState("");
  const [outboxMessage, setOutboxMessage] = useState("");
  const [outboxError, setOutboxError] = useState("");
  const [draining, setDraining] = useState(false);
  const [retrying, setRetrying] = useState<string | null>(null);

  const [ratePercent, setRatePercent] = useState("0.5");
  const [effectiveFrom, setEffectiveFrom] = useState(todayIso());
  const [reason, setReason] = useState("");
  const [savingRate, setSavingRate] = useState(false);
  const [rateError, setRateError] = useState("");
  const [rateMessage, setRateMessage] = useState("");

  const outbox = useQuery({
    queryKey: ["buildkart", "outbox", statusFilter],
    queryFn: () => {
      const query = new URLSearchParams({ limit: "100" });
      if (statusFilter) query.set("status", statusFilter);
      return erpFetch<OutboxResponse>(`/admin/buildkart/finance/outbox?${query}`);
    },
  });

  const taxConfig = useQuery({
    queryKey: ["buildkart", "tax-config"],
    queryFn: () => erpFetch<TaxConfig>("/admin/buildkart/finance/tax-config"),
  });

  const drain = async () => {
    setDraining(true);
    setOutboxError("");
    setOutboxMessage("");
    try {
      const result = await erpFetch<DrainResult>("/admin/buildkart/finance/outbox/drain", {
        method: "POST",
        body: JSON.stringify({}),
      });
      setOutboxMessage(
        `Processed ${result.processed} pending entries: ${result.posted} posted, ${result.failed.length} failed.`,
      );
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "outbox"] });
    } catch (error) {
      setOutboxError((error as Error).message);
    } finally {
      setDraining(false);
    }
  };

  const retry = async (reference: string) => {
    setRetrying(reference);
    setOutboxError("");
    setOutboxMessage("");
    try {
      await erpFetch("/admin/buildkart/finance/outbox/retry", {
        method: "POST",
        body: JSON.stringify({ reference }),
      });
      setOutboxMessage(`Queued ${reference} for retry. Run Drain pending to post it.`);
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "outbox"] });
    } catch (error) {
      setOutboxError((error as Error).message);
    } finally {
      setRetrying(null);
    }
  };

  const saveRate = async () => {
    setSavingRate(true);
    setRateError("");
    setRateMessage("");
    try {
      const percent = Number(ratePercent);
      if (!Number.isFinite(percent) || percent < 0 || percent > 10) {
        throw new Error("Rate percent must be between 0 and 10.");
      }
      await erpFetch("/admin/buildkart/finance/tax-config/tcs", {
        method: "POST",
        body: JSON.stringify({
          rate_bps: Math.round(percent * 100),
          effective_from: effectiveFrom.trim(),
          reason: reason.trim(),
        }),
      });
      setRateMessage("TCS rate saved.");
      setReason("");
      await queryClient.invalidateQueries({ queryKey: ["buildkart", "tax-config"] });
    } catch (error) {
      setRateError((error as Error).message);
    } finally {
      setSavingRate(false);
    }
  };

  const counts = outbox.data?.counts;

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <Heading level="h1">Outbox &amp; TCS config</Heading>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Monitor Tryton posting outbox entries, retry failed postings, and manage the
              dated TCS 194-O rate configuration.
            </Text>
          </div>
          <div className="flex flex-wrap items-center gap-2">
            {counts ? (
              <>
                <StatusBadge color="orange">pending: {counts.pending}</StatusBadge>
                <StatusBadge color="orange">posting: {counts.posting}</StatusBadge>
                <StatusBadge color="green">posted: {counts.posted}</StatusBadge>
                <StatusBadge color={counts.failed ? "red" : "grey"}>
                  failed: {counts.failed}
                </StatusBadge>
              </>
            ) : null}
          </div>
        </div>

        <div className="flex flex-wrap items-end gap-2 px-6 py-4">
          <div>
            <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
              Status filter
            </Text>
            <select
              className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm"
              value={statusFilter}
              onChange={(event) => setStatusFilter(event.target.value)}
            >
              <option value="">All</option>
              <option value="pending">pending</option>
              <option value="failed">failed</option>
              <option value="posted">posted</option>
            </select>
          </div>
          <Button
            size="small"
            variant="secondary"
            onClick={() =>
              queryClient.invalidateQueries({ queryKey: ["buildkart", "outbox"] })
            }
          >
            Refresh
          </Button>
          <Button size="small" isLoading={draining} onClick={() => drain()}>
            Drain pending
          </Button>
        </div>
        {outboxMessage ? (
          <Text size="small" className="px-6 pb-3 text-ui-fg-subtle">
            {outboxMessage}
          </Text>
        ) : null}
        {outboxError ? (
          <Text size="small" className="px-6 pb-3 text-ui-fg-error">
            {outboxError}
          </Text>
        ) : null}

        {outbox.isPending ? (
          <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
            Loading outbox...
          </Text>
        ) : outbox.isError ? (
          <div className="flex items-center gap-3 px-6 py-4">
            <Text size="small" className="text-ui-fg-error">
              {(outbox.error as Error).message}
            </Text>
            <Button size="small" variant="secondary" onClick={() => outbox.refetch()}>
              Retry
            </Button>
          </div>
        ) : (outbox.data?.items.length ?? 0) === 0 ? (
          <Text size="small" className="px-6 py-6 text-ui-fg-subtle">
            No outbox entries for this filter.
          </Text>
        ) : (
          <div className="overflow-x-auto">
            <Table>
              <Table.Header>
                <Table.Row>
                  <Table.HeaderCell>Reference</Table.HeaderCell>
                  <Table.HeaderCell>Status</Table.HeaderCell>
                  <Table.HeaderCell>Attempts</Table.HeaderCell>
                  <Table.HeaderCell>Move</Table.HeaderCell>
                  <Table.HeaderCell>Last error</Table.HeaderCell>
                  <Table.HeaderCell>Updated</Table.HeaderCell>
                  <Table.HeaderCell />
                </Table.Row>
              </Table.Header>
              <Table.Body>
                {outbox.data?.items.map((entry) => (
                  <Table.Row key={entry.id}>
                    <Table.Cell>{entry.reference}</Table.Cell>
                    <Table.Cell>
                      <StatusBadge color={statusColor(entry.status)}>
                        {entry.status}
                      </StatusBadge>
                    </Table.Cell>
                    <Table.Cell>{entry.attempts}</Table.Cell>
                    <Table.Cell>{entry.moveNumber ?? "-"}</Table.Cell>
                    <Table.Cell>
                      <div style={{ maxWidth: 320 }}>{entry.lastError ?? "-"}</div>
                    </Table.Cell>
                    <Table.Cell>
                      <Text size="xsmall" className="text-ui-fg-subtle">
                        {entry.updatedAt ?? "-"}
                      </Text>
                    </Table.Cell>
                    <Table.Cell>
                      {entry.status === "failed" ? (
                        <Button
                          size="small"
                          variant="secondary"
                          isLoading={retrying === entry.reference}
                          onClick={() => retry(entry.reference)}
                        >
                          Retry
                        </Button>
                      ) : null}
                    </Table.Cell>
                  </Table.Row>
                ))}
              </Table.Body>
            </Table>
          </div>
        )}

        <div style={{ padding: "16px 24px" }}>
          <div className="flex flex-wrap items-center gap-2">
            <Text size="small" weight="plus">
              TCS 194-O configuration
            </Text>
            {taxConfig.data ? (
              <StatusBadge color="blue">
                effective {taxConfig.data.tcs.effective_rate_percent} (
                {taxConfig.data.tcs.effective_rate_bps} bps)
              </StatusBadge>
            ) : null}
            {taxConfig.data ? (
              <Text size="xsmall" className="text-ui-fg-subtle">
                statutory default {(taxConfig.data.tcs.statutory_default_bps / 100).toFixed(2)}%
              </Text>
            ) : null}
          </div>
          <div className="mt-3 flex flex-wrap items-end gap-3">
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Rate percent
              </Text>
              <Input
                className="w-24"
                value={ratePercent}
                onChange={(event) => setRatePercent(event.target.value)}
              />
            </div>
            <div>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Effective from
              </Text>
              <Input
                className="w-32"
                value={effectiveFrom}
                onChange={(event) => setEffectiveFrom(event.target.value)}
              />
            </div>
            <div style={{ flex: "1 1 280px", minWidth: 220 }}>
              <Text size="xsmall" className="mb-1 text-ui-fg-subtle">
                Reason
              </Text>
              <Input
                value={reason}
                placeholder="Statutory rate change / finance approval reference"
                onChange={(event) => setReason(event.target.value)}
              />
            </div>
            <Button size="small" isLoading={savingRate} onClick={() => saveRate()}>
              Save TCS rate
            </Button>
          </div>
          {rateMessage ? (
            <Text size="small" className="mt-2 text-ui-fg-subtle">
              {rateMessage}
            </Text>
          ) : null}
          {rateError ? (
            <Text size="small" className="mt-2 text-ui-fg-error">
              {rateError}
            </Text>
          ) : null}
          {taxConfig.isError ? (
            <Text size="small" className="mt-2 text-ui-fg-error">
              {(taxConfig.error as Error).message}
            </Text>
          ) : null}
          {(taxConfig.data?.tcs.history.length ?? 0) > 0 ? (
            <div className="mt-3 overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Effective from</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Rate bps</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Rate %</Table.HeaderCell>
                    <Table.HeaderCell>Reason</Table.HeaderCell>
                    <Table.HeaderCell>Updated by</Table.HeaderCell>
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {taxConfig.data?.tcs.history.map((row) => (
                    <Table.Row key={`${row.effectiveFrom}-${row.rateBps}`}>
                      <Table.Cell>{row.effectiveFrom}</Table.Cell>
                      <Table.Cell className="text-right">{row.rateBps}</Table.Cell>
                      <Table.Cell className="text-right">
                        {(row.rateBps / 100).toFixed(2)}%
                      </Table.Cell>
                      <Table.Cell>{row.reason}</Table.Cell>
                      <Table.Cell>{row.updatedBy ?? "-"}</Table.Cell>
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          ) : (
            <Text size="xsmall" className="mt-3 text-ui-fg-subtle">
              No dated TCS rate overrides yet; the statutory 0.50% default applies.
            </Text>
          )}
        </div>
      </Container>
    </SingleColumnPage>
  );
}
