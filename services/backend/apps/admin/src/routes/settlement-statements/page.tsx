import { ChartBar } from "@medusajs/icons";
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
import { useEffect, useState } from "react";
import { Link, useSearchParams } from "react-router-dom";
import { client } from "../../lib/client";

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

const money = (minor: number, currencyCode: string) =>
  new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: (currencyCode || "inr").toUpperCase(),
    maximumFractionDigits: 2,
  }).format(minor / 100);

export default function SettlementStatementsPage() {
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

  const saveReceipt = async () => {
    setActionError("");
    setNotice("");
    try {
      const amountMinor = Math.round(Number(receiptForm.amount) * 100);
      const selected = statements.find(
        (statement) => statement.seller_id === receiptForm.seller,
      );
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
      await client.admin.buildkart.cod.receipts.mutate({
        seller_id: receiptForm.seller,
        period: loadedPeriod,
        amount_minor: amountMinor,
        reference: receiptForm.reference.trim(),
        note: receiptForm.note.trim() || null,
      } as never);
      setNotice(`Receipt saved for ${receiptForm.seller}.`);
      setReceiptForm({ seller: "", amount: "", reference: "", note: "" });
      await refreshStatements();
    } catch (caught) {
      setActionError((caught as Error).message);
    }
  };

  const closePeriod = async () => {
    setActionError("");
    setNotice("");
    if (!window.confirm(`Close COD dues for ${loadedPeriod}? Receipts will be blocked for this period.`)) {
      return;
    }
    try {
      await client.admin.buildkart.cod.periodClose.mutate({
        period: loadedPeriod,
        note: "Closed from Settlements",
      } as never);
      setNotice(`COD dues for ${loadedPeriod} are closed.`);
      await refreshStatements();
    } catch (caught) {
      setActionError((caught as Error).message);
    }
  };

  const postToTryton = async () => {
    setActionError("");
    setNotice("");
    if (!window.confirm(`Post ${loadedPeriod} COD dues and receipts to Tryton? This creates accounting entries.`)) {
      return;
    }
    setPosting(true);
    try {
      const response = await fetch(
        `${__BACKEND_URL__}/admin/buildkart/cod/statements/post`,
        {
          method: "POST",
          credentials: "include",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({ period: loadedPeriod }),
        },
      );
      const body = (await response.json()) as {
        message?: string;
        queued?: number;
        posted?: number;
        failed?: Array<{ reference: string; lastError?: string | null }>;
      };
      if (!response.ok) {
        throw new Error(body.message ?? `Tryton posting failed (${response.status}).`);
      }
      if (body.failed?.length) {
        throw new Error(
          `${body.failed.length} journal(s) failed: ${body.failed[0].lastError ?? "unknown error"}`,
        );
      }
      setNotice(`Posted ${body.posted ?? 0} of ${body.queued ?? 0} journal(s) to Tryton.`);
      await refreshStatements();
    } catch (caught) {
      setActionError((caught as Error).message);
    } finally {
      setPosting(false);
    }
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
    const url = URL.createObjectURL(
      new Blob([JSON.stringify(payload, null, 2)], { type: "application/json" }),
    );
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
  const currency = statements[0]?.currency ?? "INR";
  const totals = statements.reduce(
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
    {
      orders: 0,
      goods: 0,
      commission: 0,
      gst: 0,
      tcs: 0,
      due: 0,
      carry: 0,
      paid: 0,
      balance: 0,
    },
  );

  return (
    <SingleColumnPage>
      <div className="flex flex-col gap-y-3">
        <Container className="divide-y p-0">
          <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
            <div>
              <div className="flex flex-wrap items-center gap-2">
                <Heading level="h1">Settlements</Heading>
                <StatusBadge color="orange">Simulated ledger</StatusBadge>
                <StatusBadge color="grey">No payout execution</StatusBadge>
              </div>
              <Text size="small" className="mt-1 max-w-3xl text-ui-fg-subtle">
                Built from the seller dues ledger written when cash was collected.
                Each line is one COD order: goods value, the commission rate that
                applied, GST on commission, TCS and any COD fee. Amounts are due
                from the seller; Bazarbee never holds the goods money.
              </Text>
              <Text size="small" className="mt-2 max-w-3xl text-ui-fg-subtle">
                A settlement is a statement, not a payment: it explains a period and
                what each seller owes. Moving the money is a payout, and that is not
                run from this console.
              </Text>
            </div>
          </div>
          <div className="grid grid-cols-1 gap-4 px-6 py-4 fin-grid-4">
            <div>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Statements
              </Text>
              <Text size="large" weight="plus">
                {statements.length}
              </Text>
              <Text size="xsmall" className="text-ui-fg-muted">
                {totals.orders} collected order{totals.orders === 1 ? "" : "s"}
              </Text>
            </div>
            <div>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Goods value
              </Text>
              <Text size="large" weight="plus">
                {money(totals.goods, currency)}
              </Text>
              <Text size="xsmall" className="text-ui-fg-muted">
                Commission base
              </Text>
            </div>
            <div>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Commission
              </Text>
              <Text size="large" weight="plus">
                {money(totals.commission, currency)}
              </Text>
              <Text size="xsmall" className="text-ui-fg-muted">
                GST {money(totals.gst, currency)} · TCS {money(totals.tcs, currency)}
              </Text>
            </div>
            <div>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Due this period
              </Text>
              <Text size="large" weight="plus">
                {money(totals.due, currency)}
              </Text>
              <Text size="xsmall" className="text-ui-fg-muted">
                Paid {money(totals.paid, currency)} · Balance {money(totals.balance, currency)}
              </Text>
              <Text size="xsmall" className="text-ui-fg-muted">
                Carry-forward {money(totals.carry, currency)}
              </Text>
            </div>
          </div>
          <div className="flex flex-wrap items-end gap-3 px-6 py-4">
            <label className="flex flex-col gap-1">
              <Text size="xsmall">Period</Text>
              <Input
                value={period}
                onChange={(event) => setPeriod(event.target.value)}
                placeholder="2026-11"
              />
            </label>
            <Button
              size="small"
              onClick={() => setLoadedPeriod(period)}
              disabled={!/^\d{4}-\d{2}$/.test(period)}
            >
              Load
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
            <Button size="small" variant="secondary" onClick={() => void closePeriod()}>
              Close period
            </Button>
            <Button
              size="small"
              variant="primary"
              onClick={() => void postToTryton()}
              disabled={posting || !statements.length}
            >
              {posting ? "Posting…" : "Post to Tryton"}
            </Button>
            <Text size="xsmall" className="pb-2 text-ui-fg-subtle">
              One row per seller per period. Open each statement for per-order lines.
            </Text>
          </div>
          {actionError ? (
            <Text size="small" className="px-6 pb-3 text-ui-fg-error">{actionError}</Text>
          ) : null}
          {notice ? (
            <Text size="small" className="px-6 pb-3 text-ui-fg-subtle">{notice}</Text>
          ) : null}
        </Container>

        {statements.length > 0 ? (
          <Container className="p-0">
            <div className="border-b border-ui-border-base px-6 py-4">
              <Text size="small" weight="plus">Record seller dues receipt</Text>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Allocate a UPI, NEFT or cash receipt to this seller's {loadedPeriod} statement.
                The receipt is blocked after the period is closed.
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
                        {sellerLabel(statement.seller_id)}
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
                  onClick={() => void saveReceipt()}
                  disabled={!receiptForm.seller || !receiptForm.amount || !receiptForm.reference.trim()}
                >
                  Save receipt
                </Button>
              </div>
            </div>
          </Container>
        ) : null}

        <Container className="overflow-hidden p-0">
          {query.isPending ? (
            <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
              Loading statements…
            </Text>
          ) : query.isError ? (
            <Text size="small" className="px-6 py-8 text-ui-fg-error">
              Could not load the COD dues statements.
            </Text>
          ) : statements.length === 0 ? (
            <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
              No COD dues were posted for {loadedPeriod}.
            </Text>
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
                  </Table.Row>
                </Table.Header>
                <Table.Body>
                  {statements.map((statement: SettlementStatement) => (
                    <Table.Row
                      key={statement.id}
                      data-testid={`statement-${statement.statement_number}`}
                    >
                      <Table.Cell>
                        <Link to={`/settlement-statements/${statement.id}`}>
                          <Text
                            size="small"
                            weight="plus"
                            className="text-ui-fg-interactive"
                          >
                            {statement.statement_number}
                          </Text>
                        </Link>
                        <Text size="xsmall" className="text-ui-fg-muted">
                          COD · {statement.period}
                          {statement.tcs_default_rate_applied
                            ? " · TCS at 18% default"
                            : ""}
                        </Text>
                      </Table.Cell>
                      <Table.Cell>
                        <Text size="small">{sellerLabel(statement.seller_id)}</Text>
                      </Table.Cell>
                      <Table.Cell>
                        <StatusBadge
                          color={
                            statement.status === "paid"
                              ? "green"
                              : statement.status === "overdue"
                                ? "red"
                                : statement.status === "part-paid"
                                  ? "orange"
                                  : "grey"
                          }
                        >
                          {statement.status}
                        </StatusBadge>
                        {statement.period_closed ? (
                          <Text size="xsmall" className="text-ui-fg-muted">Closed</Text>
                        ) : null}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        {statement.order_count}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        {money(statement.goods_minor, statement.currency)}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        {money(statement.commission_minor, statement.currency)}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        {money(
                          statement.gst_on_commission_minor,
                          statement.currency,
                        )}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        {money(statement.tcs_minor, statement.currency)}
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        <Text size="small" weight="plus">
                          {money(statement.amount_due_minor, statement.currency)}
                        </Text>
                      </Table.Cell>
                      <Table.Cell className="text-right">
                        {money(statement.paid_minor, statement.currency)}
                      </Table.Cell>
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
                    </Table.Row>
                  ))}
                </Table.Body>
              </Table>
            </div>
          )}
        </Container>
      </div>
    </SingleColumnPage>
  );
}
