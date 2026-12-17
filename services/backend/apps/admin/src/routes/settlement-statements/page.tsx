import { ChartBar } from "@medusajs/icons";
import {
  Button,
  Checkbox,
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
import { useEffect, useMemo, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import {
  ConfirmModal,
  FieldBlock,
  Notice,
  PermissionNotice,
  StatCard,
  StatRow,
  formatDateTime,
} from "../../components/erp-ui";
import { client } from "../../lib/client";
import { erpFetch } from "../../lib/erp-finance";
import { useErpPermissions } from "../../lib/erp-permissions";

declare const __BACKEND_URL__: string;

// The dashboard SDK requires route metadata beside the page component.
// eslint-disable-next-line react-refresh/only-export-components
export const config: RouteConfig = {
  label: "Settlements",
  icon: ChartBar,
  rank: 10,
  nested: "/payouts",
};

type SettlementResponse = InferClientOutput<
  typeof client.admin.buildkart.settlementStatements.query
>;
type SettlementStatement = SettlementResponse["statements"][number];

type ReceiptResponse = {
  receipt?: { id: string };
  requires_approval?: boolean;
  approval?: { id: string; status?: string };
  threshold_minor?: number;
  message?: string;
};

const money = (minor: number, currencyCode: string) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: (currencyCode || "inr").toUpperCase(),
    maximumFractionDigits: 2,
  }).format(minor / 100);

function statementTone(status: string): "green" | "red" | "orange" | "blue" | "grey" {
  if (status === "paid") return "green";
  if (status === "overdue") return "red";
  if (status === "part-paid") return "orange";
  if (status === "due") return "blue";
  return "grey";
}

export default function SettlementStatementsPage() {
  const { can, cannot } = useErpPermissions();
  const canReceipts = can("dues.reconcile");
  const canClosePeriod = can("period.close");
  const canPostLedger = can("finance.configure");
  const receiptDenied = cannot("dues.reconcile");
  const closeDenied = cannot("period.close");
  const postDenied = cannot("finance.configure");
  const [searchParams] = useSearchParams();
  const [period, setPeriod] = useState(
    searchParams.get("period") ?? new Date().toISOString().slice(0, 7),
  );
  const [loadedPeriod, setLoadedPeriod] = useState(period);
  const [reloadToken, setReloadToken] = useState(0);
  const [receiptForm, setReceiptForm] = useState({
    seller: "",
    amount: "",
    reference: "",
    note: "",
  });
  const [notice, setNotice] = useState("");
  const [actionError, setActionError] = useState("");
  const [posting, setPosting] = useState(false);
  const [sellers, setSellers] = useState<Array<{ id: string; name: string }>>([]);
  const [statusFilter, setStatusFilter] = useState("all");
  const [sellerSearch, setSellerSearch] = useState("");
  const [confirmClose, setConfirmClose] = useState(false);
  const [confirmPost, setConfirmPost] = useState(false);
  const [busy, setBusy] = useState(false);
  const [runSelected, setRunSelected] = useState<Set<string>>(new Set());
  const [runRefs, setRunRefs] = useState<Record<string, string>>({});
  const [runNote, setRunNote] = useState("");
  const [confirmRun, setConfirmRun] = useState(false);
  const [runResults, setRunResults] = useState<Array<{ seller: string; ok: boolean; message: string }>>(
    [],
  );

  useEffect(() => {
    let active = true;
    fetch(`${__BACKEND_URL__}/admin/sellers?limit=200&fields=id,name`, {
      credentials: "include",
    })
      .then((response) => (response.ok ? response.json() : null))
      .then((body: { sellers?: Array<{ id: string; name: string }> } | null) => {
        if (active) setSellers(body?.sellers ?? []);
      })
      .catch(() => undefined);
    return () => {
      active = false;
    };
  }, []);

  const sellerLabel = (sellerId: string) =>
    sellers.find((seller) => seller.id === sellerId)?.name ?? sellerId;

  const query = useQuery({
    queryKey: ["buildkart", "cod-settlement-statements", loadedPeriod, reloadToken],
    queryFn: () =>
      client.admin.buildkart.settlementStatements.query({
        period: loadedPeriod,
      }),
  });
  const statements = query.data?.statements ?? [];

  const refreshStatements = async (nextPeriod = loadedPeriod) => {
    setLoadedPeriod(nextPeriod);
    setReloadToken((value) => value + 1);
  };

  const statusCounts = useMemo(() => {
    const counts: Record<string, number> = { all: statements.length };
    for (const statement of statements) {
      counts[statement.status] = (counts[statement.status] ?? 0) + 1;
    }
    return counts;
  }, [statements]);

  const filteredStatements = useMemo(() => {
    const term = sellerSearch.trim().toLowerCase();
    return statements.filter((statement) => {
      if (statusFilter !== "all" && statement.status !== statusFilter) return false;
      if (!term) return true;
      return `${statement.seller_id} ${sellerLabel(statement.seller_id)} ${statement.statement_number}`
        .toLowerCase()
        .includes(term);
    });
  }, [statements, statusFilter, sellerSearch, sellers]);

  const currency = statements[0]?.currency ?? "INR";
  const totals = useMemo(
    () =>
      filteredStatements.reduce(
        (sum, statement) => ({
          orders: sum.orders + statement.order_count,
          goods: sum.goods + statement.goods_minor,
          commission: sum.commission + statement.commission_minor,
          gst: sum.gst + statement.gst_on_commission_minor,
          tcs: sum.tcs + statement.tcs_minor,
          due: sum.due + statement.amount_due_minor,
          carry: sum.carry + statement.carry_forward_minor,
          paid: sum.paid + statement.paid_minor,
          balance: sum.balance + statement.balance_minor,
        }),
        { orders: 0, goods: 0, commission: 0, gst: 0, tcs: 0, due: 0, carry: 0, paid: 0, balance: 0 },
      ),
    [filteredStatements],
  );

  const receivableStatements = statements.filter(
    (statement) => statement.balance_minor > 0 && !statement.period_closed,
  );
  const periodClosed = statements.some((statement) => statement.period_closed);

  const saveReceipt = async () => {
    setActionError("");
    setNotice("");
    try {
      const amountMinor = Math.round(Number(receiptForm.amount) * 100);
      const selected = statements.find((statement) => statement.seller_id === receiptForm.seller);
      if (!selected) throw new Error("Choose a seller with a COD statement.");
      if (!Number.isInteger(amountMinor) || amountMinor <= 0) {
        throw new Error("Enter a positive receipt amount.");
      }
      if (amountMinor > selected.balance_minor) {
        throw new Error(
          `Receipt exceeds the outstanding balance of ${money(selected.balance_minor, selected.currency)}.`,
        );
      }
      if (selected.period_closed) {
        throw new Error(`${selected.period} is closed; receipts cannot be added.`);
      }
      const response = await erpFetch<ReceiptResponse>("/admin/buildkart/cod/receipts", {
        method: "POST",
        body: JSON.stringify({
          seller_id: receiptForm.seller,
          period: loadedPeriod,
          amount_minor: amountMinor,
          reference: receiptForm.reference.trim(),
          note: receiptForm.note.trim() || null,
        }),
      });
      if (response.requires_approval) {
        setNotice(
          `Receipt for ${sellerLabel(receiptForm.seller)} (${money(amountMinor, selected.currency)}, ref ${receiptForm.reference.trim()}) is at or above the approval threshold and was queued for a second finance operator (request ${response.approval?.id ?? "pending"}). Approve it in COD collections → Approvals; the balance stays unchanged until approved.`,
        );
      } else {
        setNotice(`Receipt saved for ${sellerLabel(receiptForm.seller)} (${receiptForm.reference.trim()}).`);
      }
      setReceiptForm({ seller: "", amount: "", reference: "", note: "" });
      await refreshStatements();
    } catch (caught) {
      setActionError((caught as Error).message);
    }
  };

  const closePeriod = async () => {
    setConfirmClose(false);
    setActionError("");
    setNotice("");
    setBusy(true);
    try {
      await client.admin.buildkart.cod.periodClose.mutate({
        period: loadedPeriod,
        note: "Closed from Settlements",
      } as never);
      setNotice(`COD dues for ${loadedPeriod} are closed. Receipts are now blocked for this period.`);
      await refreshStatements();
    } catch (caught) {
      setActionError((caught as Error).message);
    } finally {
      setBusy(false);
    }
  };

  const postToTryton = async () => {
    setConfirmPost(false);
    setActionError("");
    setNotice("");
    setPosting(true);
    try {
      const body = await erpFetch<{
        message?: string;
        queued?: number;
        posted?: number;
        failed?: Array<{ reference: string; lastError?: string | null }>;
      }>("/admin/buildkart/cod/statements/post", {
        method: "POST",
        body: JSON.stringify({ period: loadedPeriod }),
      });
      if (body.failed?.length) {
        throw new Error(
          `${body.failed.length} journal(s) failed: ${body.failed[0].lastError ?? "unknown error"}`,
        );
      }
      setNotice(`Posted ${body.posted ?? 0} of ${body.queued ?? 0} journal(s) to the ledger for ${loadedPeriod}.`);
      await refreshStatements();
    } catch (caught) {
      setActionError((caught as Error).message);
    } finally {
      setPosting(false);
    }
  };

  const runReceipts = async () => {
    setConfirmRun(false);
    setActionError("");
    setNotice("");
    setBusy(true);
    const results: Array<{ seller: string; ok: boolean; message: string }> = [];
    for (const statement of receivableStatements) {
      if (!runSelected.has(statement.seller_id)) continue;
      const reference = (runRefs[statement.seller_id] ?? "").trim();
      if (!reference) {
        results.push({ seller: sellerLabel(statement.seller_id), ok: false, message: "Missing payment reference" });
        continue;
      }
      try {
        const response = await erpFetch<ReceiptResponse>("/admin/buildkart/cod/receipts", {
          method: "POST",
          body: JSON.stringify({
            seller_id: statement.seller_id,
            period: loadedPeriod,
            amount_minor: statement.balance_minor,
            reference,
            note: runNote.trim() || "Receipts run",
          }),
        });
        if (response.requires_approval) {
          results.push({
            seller: sellerLabel(statement.seller_id),
            ok: true,
            message: `Queued for second finance approval (request ${response.approval?.id ?? "pending"}) — ${money(statement.balance_minor, statement.currency)}, ref ${reference}. Not yet recorded; approve in COD collections → Approvals.`,
          });
        } else {
          results.push({
            seller: sellerLabel(statement.seller_id),
            ok: true,
            message: `Receipt ${reference} recorded for ${money(statement.balance_minor, statement.currency)}`,
          });
        }
      } catch (caught) {
        results.push({
          seller: sellerLabel(statement.seller_id),
          ok: false,
          message: (caught as Error).message,
        });
      }
    }
    setRunResults(results);
    setRunSelected(new Set());
    setRunRefs({});
    setRunNote("");
    const okCount = results.filter((item) => item.ok).length;
    setNotice(
      `Receipts run: ${okCount} of ${results.length} receipt(s) recorded or queued for second finance approval for ${loadedPeriod}.`,
    );
    if (results.some((item) => !item.ok)) setActionError("Some receipts could not be recorded — see results below.");
    await refreshStatements();
    setBusy(false);
  };

  const downloadCsv = (filename: string, rows: Array<Record<string, string | number>>) => {
    if (!rows.length) {
      setActionError("There is nothing to export for this period.");
      return;
    }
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

  const exportStatementsCsv = () => {
    downloadCsv(
      `bazarbee-settlements-${loadedPeriod}.csv`,
      statements.map((statement) => ({
        statement_number: statement.statement_number,
        period: statement.period,
        seller_id: statement.seller_id,
        seller_name: sellerLabel(statement.seller_id),
        status: statement.status,
        period_closed: statement.period_closed ? "yes" : "no",
        orders: statement.order_count,
        goods_minor: statement.goods_minor,
        commission_minor: statement.commission_minor,
        gst_on_commission_minor: statement.gst_on_commission_minor,
        tcs_minor: statement.tcs_minor,
        cod_fee_minor: statement.cod_fee_minor,
        adjustments_minor: statement.adjustments_minor,
        carry_forward_minor: statement.carry_forward_minor,
        amount_due_minor: statement.amount_due_minor,
        paid_minor: statement.paid_minor,
        balance_minor: statement.balance_minor,
        age_days: statement.age_days,
        receipts: statement.receipts
          .map((receipt) => `${receipt.received_at.slice(0, 10)} ${receipt.reference} ${receipt.amount_minor}`)
          .join(" | "),
      })),
    );
  };

  const exportJournalJson = () => {
    const lines: Array<Record<string, unknown>> = [];
    for (const statement of statements) {
      const party = `SELLER-${statement.seller_id}`;
      lines.push({
        account: "1200",
        party,
        debit: statement.amount_due_minor,
        credit: 0,
        description: `COD dues ${statement.period}`,
      });
      const credits: Array<[string, number]> = [
        ["4000", statement.commission_minor],
        ["2200", statement.gst_on_commission_minor],
        ["2210", statement.tcs_minor],
        ["4020", statement.cod_fee_minor],
        ["4100", statement.adjustments_minor],
      ];
      for (const [account, amount] of credits) {
        if (!amount) continue;
        lines.push({
          account,
          party,
          debit: amount < 0 ? Math.abs(amount) : 0,
          credit: amount > 0 ? amount : 0,
          description: "COD dues component",
        });
      }
      if (statement.carry_forward_minor > 0) {
        lines.push({ account: "1200", party, debit: statement.carry_forward_minor, credit: 0, description: "Opening COD dues" });
        lines.push({ account: "4100", party, debit: 0, credit: statement.carry_forward_minor, description: "Opening COD dues" });
      }
      for (const receipt of statement.receipts) {
        lines.push({ account: "1120", party, debit: receipt.amount_minor, credit: 0, description: `Receipt ${receipt.reference}` });
        lines.push({ account: "1200", party, debit: 0, credit: receipt.amount_minor, description: `Receipt ${receipt.reference}` });
      }
    }
    if (lines.length === 0) {
      setActionError("There is nothing to export for this period.");
      return;
    }
    const payload = {
      company: "BazarBee India",
      journal: "COD-DUES",
      date: `${loadedPeriod}-01`,
      description: `COD dues ${loadedPeriod}`,
      reference: `COD-${loadedPeriod}`,
      amount_unit: "minor",
      lines,
    };
    const url = URL.createObjectURL(new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }));
    const link = document.createElement("a");
    link.href = url;
    link.download = `bazarbee-cod-journal-${loadedPeriod}.json`;
    link.click();
    URL.revokeObjectURL(url);
  };

  const exportGstr8 = () => {
    const rows = statements.flatMap((statement) =>
      statement.lines.map((line) => ({
        period: statement.period,
        seller_id: statement.seller_id,
        order_group_id: line.order_group_id,
        invoice_ref: line.invoice_ref ?? "",
        goods_minor: line.goods_minor,
        tcs_minor: line.tcs_minor,
        currency: statement.currency,
      })),
    );
    downloadCsv(`bazarbee-gstr8-tcs-${loadedPeriod}.csv`, rows);
  };

  const exportJournal = () => {
    const rows: Array<Record<string, string | number>> = [];
    for (const statement of statements) {
      const amount = statement.amount_due_minor;
      rows.push({
        date: `${statement.period}-01`,
        reference: statement.statement_number,
        account: "Seller receivable",
        debit_minor: amount,
        credit_minor: 0,
        seller_id: statement.seller_id,
        memo: "COD dues raised",
      });
      const credits: Array<[string, number]> = [
        ["Commission revenue", statement.commission_minor],
        ["GST output on commission", statement.gst_on_commission_minor],
        ["TCS payable", statement.tcs_minor],
        ["COD fee revenue", statement.cod_fee_minor],
        ["Adjustments", statement.adjustments_minor],
      ];
      for (const [account, value] of credits) {
        if (value === 0) continue;
        rows.push({
          date: `${statement.period}-01`,
          reference: statement.statement_number,
          account,
          debit_minor: value < 0 ? Math.abs(value) : 0,
          credit_minor: value > 0 ? value : 0,
          seller_id: statement.seller_id,
          memo: "COD dues component",
        });
      }
      if (statement.carry_forward_minor > 0) {
        rows.push({
          date: `${statement.period}-01`,
          reference: statement.statement_number,
          account: "Seller receivable",
          debit_minor: statement.carry_forward_minor,
          credit_minor: 0,
          seller_id: statement.seller_id,
          memo: "Opening COD dues balance",
        });
        rows.push({
          date: `${statement.period}-01`,
          reference: statement.statement_number,
          account: "Opening COD dues",
          debit_minor: 0,
          credit_minor: statement.carry_forward_minor,
          seller_id: statement.seller_id,
          memo: "Opening COD dues balance",
        });
      }
      for (const receipt of statement.receipts) {
        rows.push({
          date: receipt.received_at.slice(0, 10),
          reference: receipt.reference,
          account: "Cash / UPI clearing",
          debit_minor: receipt.amount_minor,
          credit_minor: 0,
          seller_id: statement.seller_id,
          memo: "COD dues receipt",
        });
        rows.push({
          date: receipt.received_at.slice(0, 10),
          reference: receipt.reference,
          account: "Seller receivable",
          debit_minor: 0,
          credit_minor: receipt.amount_minor,
          seller_id: statement.seller_id,
          memo: "COD dues receipt",
        });
      }
    }
    downloadCsv(`bazarbee-cod-journal-${loadedPeriod}.csv`, rows);
  };

  const selectedSellers = receivableStatements.filter((statement) => runSelected.has(statement.seller_id));
  const selectedRunTotal = selectedSellers.reduce((sum, statement) => sum + statement.balance_minor, 0);
  const allSelected = receivableStatements.length > 0 && selectedSellers.length === receivableStatements.length;

  return (
    <SingleColumnPage>
      <div className="flex flex-col gap-y-3">
        <PermissionNotice show={receiptDenied} permissions={["dues.reconcile"]} />
        <PermissionNotice show={closeDenied} permissions={["period.close"]} />
        <PermissionNotice show={postDenied} permissions={["finance.configure"]} />
        <Container className="divide-y p-0">
          <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Heading level="h1">Settlements</Heading>
                <StatusBadge color="blue">Period {loadedPeriod}</StatusBadge>
                {periodClosed ? <StatusBadge color="grey">period closed</StatusBadge> : <StatusBadge color="orange">receipts open</StatusBadge>}
              </div>
              <Text size="small" className="mt-1 max-w-3xl text-ui-fg-subtle">
                Monthly COD dues statements: each line is one collected COD order with goods value,
                commission, GST on commission, TCS and COD fee. Statements explain what each seller
                owes for the period; receipts record money received (UPI/NEFT/ref) against the
                balance, and Post to Tryton sends the period journals to the ledger.
              </Text>
            </div>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <Link to="/cod" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                COD collections
              </Link>
              <Link to="/reconciliation" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                COD reconciliation
              </Link>
              <Link to="/journal-vouchers" className="text-ui-fg-interactive" style={{ fontSize: 13, alignSelf: "center" }}>
                Journal vouchers
              </Link>
            </div>
          </div>

          <StatRow>
            <StatCard label="Statements" value={statements.length} hint={`${totals.orders} collected order(s)`} />
            <StatCard label="Goods value" value={money(totals.goods, currency)} hint="commission base" />
            <StatCard
              label="Commission"
              value={money(totals.commission, currency)}
              hint={`GST ${money(totals.gst, currency)} · TCS ${money(totals.tcs, currency)}`}
            />
            <StatCard label="Due this period" value={money(totals.due, currency)} hint={`Carry-forward ${money(totals.carry, currency)}`} />
            <StatCard label="Paid" value={money(totals.paid, currency)} tone="success" />
            <StatCard
              label="Balance outstanding"
              value={money(totals.balance, currency)}
              tone={totals.balance > 0 ? "warning" : "success"}
            />
          </StatRow>

          <div className="flex flex-wrap items-end gap-2 px-6 py-4">
            <FieldBlock label="Period" width={130}>
              <Input
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
                placeholder="2026-11"
              />
            </FieldBlock>
            <Button
              size="small"
              variant="primary"
              onClick={() => setLoadedPeriod(period)}
              disabled={!/^\d{4}-\d{2}$/.test(period)}
            >
              Load period
            </Button>
            <Button size="small" variant="secondary" onClick={exportStatementsCsv} disabled={!statements.length}>
              Statements CSV
            </Button>
            <Button size="small" variant="secondary" onClick={exportJournal}>
              Journal CSV
            </Button>
            <Button size="small" variant="secondary" onClick={exportJournalJson}>
              Journal JSON
            </Button>
            <Button size="small" variant="secondary" onClick={exportGstr8}>
              GSTR-8 TCS
            </Button>
            <Button size="small" variant="secondary" onClick={() => window.print()}>
              Print
            </Button>
            <Button
              size="small"
              variant="secondary"
              disabled={busy || posting || periodClosed || !statements.length || !canClosePeriod}
              onClick={() => setConfirmClose(true)}
            >
              Close period
            </Button>
            <Button
              size="small"
              variant="primary"
              onClick={() => setConfirmPost(true)}
              disabled={posting || !statements.length || !canPostLedger}
            >
              {posting ? "Posting..." : "Post to Tryton"}
            </Button>
          </div>
          {actionError ? (
            <Notice tone="error" onDismiss={() => setActionError("")}>
              {actionError}
            </Notice>
          ) : null}
          {notice ? (
            <Notice tone="success" onDismiss={() => setNotice("")}>
              {notice}
            </Notice>
          ) : null}
        </Container>

        {/* Bulk receipts run */}
        {receivableStatements.length > 0 ? (
          <Container className="p-0">
            <div className="border-b border-ui-border-base px-6 py-4" style={{ display: "flex", flexDirection: "column", gap: 10 }}>
              <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center", justifyContent: "space-between" }}>
                <div>
                  <Text size="small" weight="plus">
                    Receipts run ({receivableStatements.length} seller(s) with balance due)
                  </Text>
                  <Text size="xsmall" className="text-ui-fg-subtle">
                    Select sellers, enter each payment reference (UTR / UPI / NEFT), and record full
                    balance receipts for {loadedPeriod}. Each receipt is written to the seller
                    statement; posting to the ledger happens via Post to Tryton. Manual receipt
                    entries require a finance role.
                  </Text>
                </div>
                <div style={{ display: "flex", gap: 8 }}>
                  <Button
                    size="small"
                    variant="secondary"
                    onClick={() =>
                      setRunSelected(allSelected ? new Set() : new Set(receivableStatements.map((statement) => statement.seller_id)))
                    }
                  >
                    {allSelected ? "Clear selection" : "Select all due"}
                  </Button>
                  <Button
                    size="small"
                    variant="primary"
                    disabled={busy || selectedSellers.length === 0 || !canReceipts}
                    onClick={() => setConfirmRun(true)}
                  >
                    Record receipts ({selectedSellers.length})
                  </Button>
                </div>
              </div>
              <FieldBlock label="Run note (optional)">
                <Input value={runNote} onChange={(event) => setRunNote(event.target.value)} placeholder="e.g. UPI settlement batch 18 Dec" />
              </FieldBlock>
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell />
                      <Table.HeaderCell>Seller</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Balance</Table.HeaderCell>
                      <Table.HeaderCell>Payment reference (required to record)</Table.HeaderCell>
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {receivableStatements.map((statement) => (
                      <Table.Row key={statement.seller_id}>
                        <Table.Cell>
                          <Checkbox
                            checked={runSelected.has(statement.seller_id)}
                            onCheckedChange={(checked) =>
                              setRunSelected((current) => {
                                const next = new Set(current);
                                if (checked === true) next.add(statement.seller_id);
                                else next.delete(statement.seller_id);
                                return next;
                              })
                            }
                            aria-label={`Select ${sellerLabel(statement.seller_id)}`}
                          />
                        </Table.Cell>
                        <Table.Cell>
                          <Text weight="plus">{sellerLabel(statement.seller_id)}</Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {statement.statement_number} · {statement.status} · age {statement.age_days}d
                          </Text>
                        </Table.Cell>
                        <Table.Cell className="text-right">
                          {money(statement.balance_minor, statement.currency)}
                        </Table.Cell>
                        <Table.Cell>
                          <Input
                            value={runRefs[statement.seller_id] ?? ""}
                            onChange={(event) =>
                              setRunRefs((current) => ({
                                ...current,
                                [statement.seller_id]: event.target.value,
                              }))
                            }
                            placeholder="UTR / UPI / NEFT ref"
                          />
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
              {runResults.length > 0 ? (
                <ul style={{ fontSize: 12, display: "flex", flexDirection: "column", gap: 2 }}>
                  {runResults.map((result, index) => (
                    <li key={index} style={{ color: result.ok ? "#166534" : "#991b1b" }}>
                      {result.ok ? "✓" : "✗"} {result.seller}: {result.message}
                    </li>
                  ))}
                </ul>
              ) : null}
            </div>
          </Container>
        ) : null}

        {/* Single receipt */}
        {statements.length > 0 ? (
          <Container className="p-0">
            <div className="border-b border-ui-border-base px-6 py-4">
              <Text size="small" weight="plus">
                Record seller dues receipt (single)
              </Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Allocate a partial or full UPI, NEFT or cash receipt to this seller&apos;s {loadedPeriod}{" "}
                statement. The receipt is blocked after the period is closed. Receipts at or
                above the configured threshold need a second finance operator&apos;s approval in{" "}
                <Link to="/cod" className="text-ui-fg-interactive">
                  COD collections → Approvals
                </Link>
                ; smaller receipts record immediately.
              </Text>
              <div className="mt-3 grid grid-cols-1 gap-3 fin-grid-4">
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Seller</Text>
                  <select
                    className="h-8 rounded-md border border-ui-border-base bg-ui-bg-field px-2 text-sm"
                    value={receiptForm.seller}
                    onChange={(event) => setReceiptForm({ ...receiptForm, seller: event.target.value })}
                  >
                    <option value="">Choose seller</option>
                    {statements.map((statement) => (
                      <option key={statement.seller_id} value={statement.seller_id}>
                        {sellerLabel(statement.seller_id)} · balance {money(statement.balance_minor, statement.currency)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Amount ₹</Text>
                  <Input
                    type="number"
                    step="0.01"
                    value={receiptForm.amount}
                    onChange={(event) => setReceiptForm({ ...receiptForm, amount: event.target.value })}
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Reference (required)</Text>
                  <Input
                    value={receiptForm.reference}
                    onChange={(event) => setReceiptForm({ ...receiptForm, reference: event.target.value })}
                    placeholder="UPI / NEFT reference"
                  />
                </label>
                <label className="flex flex-col gap-1">
                  <Text size="xsmall">Note</Text>
                  <Input
                    value={receiptForm.note}
                    onChange={(event) => setReceiptForm({ ...receiptForm, note: event.target.value })}
                  />
                </label>
              </div>
              <div className="mt-3">
                <Button
                  size="small"
                  variant="primary"
                  onClick={() => void saveReceipt()}
                  disabled={!canReceipts || !receiptForm.seller || !receiptForm.amount || !receiptForm.reference.trim()}
                >
                  Save receipt
                </Button>
              </div>
            </div>
          </Container>
        ) : null}

        {/* Filters */}
        <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "center", padding: "0 24px" }}>
          {(
            [
              ["all", `All (${statusCounts.all ?? 0})`],
              ["due", `Due (${statusCounts.due ?? 0})`],
              ["part-paid", `Part-paid (${statusCounts["part-paid"] ?? 0})`],
              ["paid", `Paid (${statusCounts.paid ?? 0})`],
              ["overdue", `Overdue (${statusCounts.overdue ?? 0})`],
            ] as Array<[string, string]>
          ).map(([value, label]) => (
            <Button
              key={value}
              size="small"
              variant={statusFilter === value ? "primary" : "secondary"}
              onClick={() => setStatusFilter(value)}
            >
              {label}
            </Button>
          ))}
          <Input
            className="w-56"
            value={sellerSearch}
            onChange={(event) => setSellerSearch(event.target.value)}
            placeholder="Filter seller or statement"
          />
        </div>

        <Container className="overflow-hidden p-0">
          {query.isPending ? (
            <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
              Loading statements...
            </Text>
          ) : query.isError ? (
            <div className="flex items-center gap-3 px-6 py-6">
              <Text size="small" className="text-ui-fg-error">
                Could not load the COD dues statements: {(query.error as Error).message}
              </Text>
              <Button size="small" variant="secondary" onClick={() => refreshStatements()}>
                Retry
              </Button>
            </div>
          ) : filteredStatements.length === 0 ? (
            <div className="px-6 py-8">
              <Text size="small" className="text-ui-fg-subtle">
                {statements.length === 0
                  ? `No COD dues were posted for ${loadedPeriod}.`
                  : "No statements match the current filter."}
              </Text>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <Table>
                <Table.Header>
                  <Table.Row>
                    <Table.HeaderCell>Statement</Table.HeaderCell>
                    <Table.HeaderCell>Seller</Table.HeaderCell>
                    <Table.HeaderCell>Status</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Orders</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Goods</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Commission</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">GST</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">TCS</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Amount due</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Paid</Table.HeaderCell>
                    <Table.HeaderCell className="text-right">Balance</Table.HeaderCell>
                    <Table.HeaderCell>Age</Table.HeaderCell>
                    <Table.HeaderCell />
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {filteredStatements.map((statement: SettlementStatement) => (
                    <Table.Row key={statement.id} data-testid={`statement-${statement.statement_number}`}>
                      <Table.Cell>
                        <Link to={`/settlement-statements/${statement.id}`}>
                          <Text size="small" weight="plus" className="text-ui-fg-interactive">
                            {statement.statement_number}
                          </Text>
                        </Link>
                        <Text size="xsmall" className="text-ui-fg-muted">
                          COD · {statement.period}
                          {statement.tcs_default_rate_applied ? " · TCS at 18% default" : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">{sellerLabel(statement.seller_id)}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <StatusBadge color={statementTone(statement.status)}>
                          {statement.status.replace(/-/g, " ")}
                        </StatusBadge>
                        {statement.period_closed ? (
                          <Text size="xsmall" className="text-ui-fg-muted">
                            Closed
                          </Text>
                        ) : null}
                      </Table.Cell>
                      <Table.Cell className="text-right">{statement.order_count}</Table.Cell>
                      <Table.Cell className="text-right">{money(statement.goods_minor, statement.currency)}</Table.Cell>
                      <Table.Cell className="text-right">{money(statement.commission_minor, statement.currency)}</Table.Cell>
                      <Table.Cell className="text-right">
                        {money(statement.gst_on_commission_minor, statement.currency)}
                      </Table.Cell>
                      <Table.Cell className="text-right">{money(statement.tcs_minor, statement.currency)}</Table.Cell>
                      <Table.Cell className="text-right">
                        <Text size="small" weight="plus">
                          {money(statement.amount_due_minor, statement.currency)}
                        </Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">{money(statement.paid_minor, statement.currency)}</Table.Cell>
                      <Table.Cell className="text-right">
                        <Text size="small" weight="plus">
                          {money(statement.balance_minor, statement.currency)}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        {statement.age_days}d
                        {statement.suspension !== "none" ? (
                          <Text size="xsmall" className="text-ui-fg-error">
                            {statement.suspension === "cod-disabled"
                              ? "14d+ · COD review"
                              : "30d+ · listings review"}
                          </Text>
                        ) : null}
                      </Table.Cell>
                      <Table.Cell>
                        <Link to={`/settlement-statements/${statement.id}`}>
                          <Button size="small" variant="secondary">
                            Open
                          </Button>
                        </Link>
                      </Table.Cell>
                    </Table.Row>
                  ))}
                  <Table.Row>
                    <Table.Cell>
                      <Text weight="plus">Total ({filteredStatements.length})</Text>
                    </Table.Cell>
                    <Table.Cell />
                    <Table.Cell />
                    <Table.Cell className="text-right">
                      <Text weight="plus">{totals.orders}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{money(totals.goods, currency)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{money(totals.commission, currency)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{money(totals.gst, currency)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{money(totals.tcs, currency)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{money(totals.due, currency)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{money(totals.paid, currency)}</Text>
                    </Table.Cell>
                    <Table.Cell className="text-right">
                      <Text weight="plus">{money(totals.balance, currency)}</Text>
                    </Table.Cell>
                    <Table.Cell />
                    <Table.Cell />
                  </Table.Row>
                </Table.Body>
              </Table>
            </div>
          )}
        </Container>
        <div className="px-6 pb-4">
          <Text size="xsmall" className="text-ui-fg-subtle">
            Statement detail pages include per-order lines, commission breakdown and receipts.
            Last refreshed {formatDateTime(new Date().toISOString())}.
          </Text>
        </div>
      </div>

      <ConfirmModal
        open={confirmClose}
        title={`Close COD dues period ${loadedPeriod}?`}
        confirmLabel="Close period"
        danger
        busy={busy}
        onCancel={() => setConfirmClose(false)}
        onConfirm={() => void closePeriod()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div>
            {statements.length} statement(s) with outstanding balance{" "}
            {money(statements.reduce((sum, statement) => sum + statement.balance_minor, 0), currency)}{" "}
            will be locked for {loadedPeriod}.
          </div>
          <div>Receipts can no longer be added for this period after closing.</div>
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={confirmPost}
        title={`Post ${loadedPeriod} COD dues and receipts to the ledger?`}
        confirmLabel="Post to ledger"
        busy={posting}
        onCancel={() => setConfirmPost(false)}
        onConfirm={() => void postToTryton()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div>
            Journals will be queued and posted to the ledger for {statements.length} statement(s):
            dues {money(statements.reduce((sum, statement) => sum + statement.amount_due_minor, 0), currency)},
            receipts {money(statements.reduce((sum, statement) => sum + statement.paid_minor, 0), currency)}.
          </div>
          <div>
            Posting is idempotent per period reference. Failed journals are reported with their
            last error and can be retried from the outbox monitor.
          </div>
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={confirmRun}
        title={`Record receipts for ${selectedSellers.length} seller(s)?`}
        confirmLabel="Record receipts"
        busy={busy}
        onCancel={() => setConfirmRun(false)}
        onConfirm={() => void runReceipts()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
          <div>
            Total receipts: <strong>{money(selectedRunTotal, currency)}</strong> for {loadedPeriod}
            {runNote.trim() ? ` · note: ${runNote.trim()}` : ""}.
          </div>
          <ul style={{ paddingLeft: 18, listStyle: "disc" }}>
            {selectedSellers.map((statement) => (
              <li key={statement.seller_id}>
                {sellerLabel(statement.seller_id)} — {money(statement.balance_minor, statement.currency)} · ref{" "}
                <strong>{(runRefs[statement.seller_id] ?? "").trim() || "(missing — will fail)"}</strong>
              </li>
            ))}
          </ul>
          <div>Each receipt clears the full outstanding balance for the seller for this period.</div>
        </div>
      </ConfirmModal>
    </SingleColumnPage>
  );
}
