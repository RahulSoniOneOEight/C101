import { CreditCard } from "@medusajs/icons";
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
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useMemo, useState } from "react";
import {
  ConfirmModal,
  DetailGrid,
  DetailItem,
  FieldBlock,
  Notice,
  StatCard,
  StatRow,
  StatusPill,
  formatDateTime,
} from "../../components/erp-ui";
import { erpFetch, inr, todayIso } from "../../lib/erp-finance";

type ScheduleRow = {
  invoiceId: number;
  invoiceNumber: string | null;
  supplierCode: string;
  supplierName: string | null;
  invoiceDate: string;
  dueDate: string;
  dueDateSource: string;
  totalMinor: number;
  amountToPayMinor: number;
  scheduledMinor: number;
  availableMinor: number;
  overdueDays: number;
  daysUntilDue: number;
  status: "paid" | "scheduled" | "overdue" | "due" | "not_due";
  bucket: string;
};

type ScheduleBoard = {
  asOf: string;
  rows: ScheduleRow[];
  totals: {
    billCount: number;
    openBillCount: number;
    outstandingMinor: number;
    scheduledMinor: number;
    overdueMinor: number;
    dueTodayMinor: number;
    buckets: Record<string, number>;
  };
};

type BillScheduleRecord = {
  invoiceId: number;
  dueDate: string | null;
  creditDays: number | null;
  notes: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
};

type VendorPayment = {
  id: string;
  seq: number;
  reference: string;
  kind: "invoice_payment" | "advance";
  supplierCode: string;
  supplierName: string | null;
  invoiceId: number | null;
  invoiceNumber: string | null;
  purchaseId: number | null;
  amountMinor: number;
  currency: string;
  dueDate: string | null;
  paymentDate: string;
  mode: string;
  bankAccount: string;
  status: "scheduled" | "paid" | "failed" | "cancelled";
  runId: string | null;
  trytonMoveId: number | null;
  moveNumber: string | null;
  payableLineId: number | null;
  appliedInvoiceId: number | null;
  appliedAt: string | null;
  error: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  paidAt: string | null;
};

type PaymentRun = {
  id: string;
  seq: number;
  number: string;
  asOf: string;
  status: "open" | "executed" | "partial" | "cancelled";
  request: Record<string, unknown>;
  totals: Record<string, unknown>;
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  executedAt: string | null;
  executedBy: string | null;
};

type PaymentActionResponse = {
  payment: VendorPayment;
  posted?: boolean;
  result?: unknown;
  error?: string;
};

type RunExecuteResponse = {
  run: PaymentRun;
  payments: VendorPayment[];
  processed: number;
  paid: number;
  failed: Array<{ id: string; reference: string; error: string | null }>;
  message?: string;
};

export const config: RouteConfig = {
  label: "Vendor payments",
  icon: CreditCard,
  rank: 24,
  nested: "/payouts",
};

const PAYMENT_MODES = ["bank_transfer", "neft", "upi", "cheque", "cash", "other"];

function rupeesToMinor(value: string): number | null {
  const trimmed = value.trim();
  if (!trimmed) return null;
  const number = Number(trimmed);
  if (!Number.isFinite(number) || number <= 0) return null;
  const minor = Math.round(number * 100);
  if (Math.abs(number * 100 - minor) > 1e-6) return null;
  return minor;
}

export default function VendorPaymentsPage() {
  const queryClient = useQueryClient();
  const [tab, setTab] = useState<"bills" | "payments" | "runs">("bills");

  // Bill schedule state
  const [supplierFilter, setSupplierFilter] = useState("");
  const [asOf, setAsOf] = useState(todayIso());
  const [includePaid, setIncludePaid] = useState(false);
  const [scheduleTarget, setScheduleTarget] = useState<ScheduleRow | null>(null);
  const [scheduleDueDate, setScheduleDueDate] = useState("");
  const [scheduleCreditDays, setScheduleCreditDays] = useState("");
  const [scheduleNotes, setScheduleNotes] = useState("");
  const [scheduleBusy, setScheduleBusy] = useState(false);
  const [billMessage, setBillMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );

  // Payment form (modal)
  const [payTarget, setPayTarget] = useState<
    | { mode: "bill"; row: ScheduleRow }
    | { mode: "advance" }
    | null
  >(null);
  const [paySupplier, setPaySupplier] = useState("");
  const [payInvoiceId, setPayInvoiceId] = useState("");
  const [payAmount, setPayAmount] = useState("");
  const [payDate, setPayDate] = useState(todayIso());
  const [payMode, setPayMode] = useState("bank_transfer");
  const [payBank, setPayBank] = useState("1320");
  const [payNotes, setPayNotes] = useState("");
  const [payNow, setPayNow] = useState(true);
  const [payBusy, setPayBusy] = useState(false);

  // Payments tab state
  const [paymentStatusFilter, setPaymentStatusFilter] = useState("all");
  const [paymentKindFilter, setPaymentKindFilter] = useState("all");
  const [paymentActionError, setPaymentActionError] = useState("");
  const [paymentActionMessage, setPaymentActionMessage] = useState("");
  const [confirmPay, setConfirmPay] = useState<VendorPayment | null>(null);
  const [confirmCancel, setConfirmCancel] = useState<VendorPayment | null>(null);
  const [applyAdvance, setApplyAdvance] = useState<VendorPayment | null>(null);
  const [applyInvoiceId, setApplyInvoiceId] = useState("");
  const [applyDate, setApplyDate] = useState(todayIso());
  const [actionBusy, setActionBusy] = useState(false);

  // Runs state
  const [runAsOf, setRunAsOf] = useState(todayIso());
  const [runSupplier, setRunSupplier] = useState("");
  const [runIncludeNotDue, setRunIncludeNotDue] = useState(false);
  const [runMaxTotal, setRunMaxTotal] = useState("");
  const [runNotes, setRunNotes] = useState("");
  const [runBusy, setRunBusy] = useState(false);
  const [runMessage, setRunMessage] = useState<{ tone: "error" | "success"; text: string } | null>(
    null,
  );
  const [selectedRunId, setSelectedRunId] = useState<string | null>(null);
  const [confirmExecuteRun, setConfirmExecuteRun] = useState<PaymentRun | null>(null);

  const bills = useQuery({
    queryKey: ["buildkart", "vendor-bills", supplierFilter, asOf, includePaid],
    queryFn: () => {
      const query = new URLSearchParams({ as_of: asOf });
      if (supplierFilter.trim()) query.set("supplier_code", supplierFilter.trim());
      if (includePaid) query.set("include_paid", "true");
      return erpFetch<{ as_of: string; board: ScheduleBoard }>(
        `/admin/buildkart/finance/vendor-payments/bills?${query}`,
      );
    },
  });

  const payments = useQuery({
    queryKey: ["buildkart", "vendor-payments", paymentStatusFilter, paymentKindFilter],
    queryFn: () => {
      const query = new URLSearchParams({ limit: "300" });
      if (paymentStatusFilter !== "all") query.set("status", paymentStatusFilter);
      if (paymentKindFilter !== "all") query.set("kind", paymentKindFilter);
      if (supplierFilter.trim()) query.set("supplier_code", supplierFilter.trim());
      return erpFetch<{ items: VendorPayment[]; count: number }>(
        `/admin/buildkart/finance/vendor-payments?${query}`,
      );
    },
    refetchInterval: 45_000,
  });

  const runs = useQuery({
    queryKey: ["buildkart", "payment-runs"],
    queryFn: () =>
      erpFetch<{ items: PaymentRun[]; count: number }>(
        "/admin/buildkart/finance/vendor-payments/runs",
      ),
    refetchInterval: 45_000,
  });

  const runDetail = useQuery({
    queryKey: ["buildkart", "payment-run", selectedRunId],
    queryFn: () =>
      erpFetch<{ run: PaymentRun; payments: VendorPayment[] }>(
        `/admin/buildkart/finance/vendor-payments/runs/${encodeURIComponent(String(selectedRunId))}`,
      ),
    enabled: Boolean(selectedRunId),
  });

  const board = bills.data?.board ?? null;
  const rows = board?.rows ?? [];
  const paymentItems = payments.data?.items ?? [];
  const runItems = runs.data?.items ?? [];

  const paymentTotals = useMemo(() => {
    const result = {
      scheduledCount: 0,
      scheduledMinor: 0,
      paidCount: 0,
      paidMinor: 0,
      failedCount: 0,
      advanceUnapplied: 0,
    };
    for (const payment of paymentItems) {
      if (payment.status === "scheduled") {
        result.scheduledCount += 1;
        result.scheduledMinor += payment.amountMinor;
      } else if (payment.status === "paid") {
        result.paidCount += 1;
        result.paidMinor += payment.amountMinor;
        if (payment.kind === "advance" && payment.appliedInvoiceId === null) result.advanceUnapplied += 1;
      } else if (payment.status === "failed") {
        result.failedCount += 1;
      }
    }
    return result;
  }, [paymentItems]);

  const refreshPayments = async () => {
    await Promise.all([
      queryClient.invalidateQueries({ queryKey: ["buildkart", "vendor-bills"] }),
      queryClient.invalidateQueries({ queryKey: ["buildkart", "vendor-payments"] }),
      queryClient.invalidateQueries({ queryKey: ["buildkart", "payment-runs"] }),
    ]);
  };

  const openBillPayment = (row: ScheduleRow) => {
    setBillMessage(null);
    setPayTarget({ mode: "bill", row });
    setPaySupplier(row.supplierCode);
    setPayInvoiceId(String(row.invoiceId));
    setPayAmount(((row.availableMinor || row.amountToPayMinor) / 100).toFixed(2));
    setPayDate(asOf);
    setPayMode("bank_transfer");
    setPayBank("1320");
    setPayNotes("");
    setPayNow(true);
  };

  const openAdvance = () => {
    setBillMessage(null);
    setPayTarget({ mode: "advance" });
    setPaySupplier(supplierFilter.trim() || "SUP-001");
    setPayInvoiceId("");
    setPayAmount("");
    setPayDate(asOf);
    setPayMode("bank_transfer");
    setPayBank("1320");
    setPayNotes("");
    setPayNow(true);
  };

  const submitPayment = async () => {
    setBillMessage(null);
    const amountMinor = rupeesToMinor(payAmount);
    if (!paySupplier.trim()) {
      setBillMessage({ tone: "error", text: "Supplier code is required." });
      setPayTarget(null);
      return;
    }
    if (amountMinor === null) {
      setBillMessage({ tone: "error", text: "Amount must be positive rupees with at most 2 decimals." });
      setPayTarget(null);
      return;
    }
    const body: Record<string, unknown> = {
      supplier_code: paySupplier.trim(),
      amount_minor: amountMinor,
      payment_date: payDate,
      mode: payMode,
      bank_account: payBank.trim() || "1320",
      pay_now: payNow,
    };
    if (payTarget?.mode === "bill") {
      const invoiceId = Number(payInvoiceId);
      if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
        setBillMessage({ tone: "error", text: "Invoice id must be a positive integer." });
        setPayTarget(null);
        return;
      }
      body.invoice_id = invoiceId;
    }
    if (payNotes.trim()) body.notes = payNotes.trim();
    setPayBusy(true);
    try {
      const response = await erpFetch<PaymentActionResponse>("/admin/buildkart/finance/vendor-payments", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setBillMessage({
        tone: "success",
        text:
          response.posted === true
            ? `Payment ${response.payment.reference} posted: ${inr(response.payment.amountMinor)} to ${response.payment.supplierCode}${response.payment.moveNumber ? ` (Tryton move ${response.payment.moveNumber})` : ""}${response.payment.kind === "invoice_payment" ? ` against invoice ${response.payment.invoiceNumber ?? response.payment.invoiceId}` : " as a supplier advance"}.`
            : `Payment ${response.payment.reference} scheduled (${response.payment.status}) for ${inr(response.payment.amountMinor)}; pay it later from the Payments tab.`,
      });
      await refreshPayments();
    } catch (error) {
      setBillMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setPayBusy(false);
      setPayTarget(null);
    }
  };

  const saveSchedule = async () => {
    if (!scheduleTarget) return;
    setBillMessage(null);
    setScheduleBusy(true);
    try {
      const body: Record<string, unknown> = {};
      if (scheduleDueDate.trim()) body.due_date = scheduleDueDate.trim();
      if (scheduleCreditDays.trim()) body.credit_days = Number(scheduleCreditDays.trim());
      if (scheduleNotes.trim()) body.notes = scheduleNotes.trim();
      if (!body.due_date && body.credit_days === undefined) {
        throw new Error("Provide a due date and/or credit days.");
      }
      const response = await erpFetch<{ schedule: BillScheduleRecord }>(
        `/admin/buildkart/finance/vendor-payments/bills/${scheduleTarget.invoiceId}/schedule`,
        { method: "PUT", body: JSON.stringify(body) },
      );
      setBillMessage({
        tone: "success",
        text: `Schedule saved for invoice ${scheduleTarget.invoiceNumber ?? scheduleTarget.invoiceId}: due ${response.schedule.dueDate ?? "-"}${response.schedule.creditDays !== null ? `, credit ${response.schedule.creditDays} days` : ""}.`,
      });
      setScheduleTarget(null);
      setScheduleDueDate("");
      setScheduleCreditDays("");
      setScheduleNotes("");
      await refreshPayments();
    } catch (error) {
      setBillMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setScheduleBusy(false);
    }
  };

  const executePay = async () => {
    if (!confirmPay) return;
    setActionBusy(true);
    setPaymentActionError("");
    setPaymentActionMessage("");
    try {
      const response = await erpFetch<PaymentActionResponse>(
        `/admin/buildkart/finance/vendor-payments/${confirmPay.id}/pay`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setPaymentActionMessage(
        `Payment ${response.payment.reference} posted: ${inr(response.payment.amountMinor)}${response.payment.moveNumber ? ` (Tryton move ${response.payment.moveNumber})` : ""}${response.payment.kind === "invoice_payment" ? `; invoice ${response.payment.invoiceNumber ?? response.payment.invoiceId} updated` : ""}.`,
      );
      await refreshPayments();
    } catch (error) {
      setPaymentActionError((error as Error).message);
      await refreshPayments();
    } finally {
      setActionBusy(false);
      setConfirmPay(null);
    }
  };

  const cancelPayment = async () => {
    if (!confirmCancel) return;
    setActionBusy(true);
    setPaymentActionError("");
    setPaymentActionMessage("");
    try {
      await erpFetch<PaymentActionResponse>(
        `/admin/buildkart/finance/vendor-payments/${confirmCancel.id}/cancel`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setPaymentActionMessage(`Payment ${confirmCancel.reference} cancelled.`);
      await refreshPayments();
    } catch (error) {
      setPaymentActionError((error as Error).message);
    } finally {
      setActionBusy(false);
      setConfirmCancel(null);
    }
  };

  const submitApplyAdvance = async () => {
    if (!applyAdvance) return;
    setActionBusy(true);
    setPaymentActionError("");
    setPaymentActionMessage("");
    try {
      const invoiceId = Number(applyInvoiceId);
      if (!Number.isInteger(invoiceId) || invoiceId <= 0) {
        throw new Error("Invoice id must be a positive integer.");
      }
      await erpFetch(`/admin/buildkart/finance/vendor-payments/advances/${applyAdvance.id}/apply`, {
        method: "POST",
        body: JSON.stringify({ invoice_id: invoiceId, date: applyDate }),
      });
      setPaymentActionMessage(
        `Advance ${applyAdvance.reference} (${inr(applyAdvance.amountMinor)}) applied to invoice #${invoiceId}.`,
      );
      setApplyAdvance(null);
      setApplyInvoiceId("");
      await refreshPayments();
    } catch (error) {
      setPaymentActionError((error as Error).message);
    } finally {
      setActionBusy(false);
    }
  };

  const createRun = async () => {
    setRunMessage(null);
    const body: Record<string, unknown> = { as_of: runAsOf };
    if (runSupplier.trim()) body.supplier_code = runSupplier.trim();
    if (runIncludeNotDue) body.include_not_due = true;
    if (runMaxTotal.trim()) {
      const cap = rupeesToMinor(runMaxTotal);
      if (cap === null) {
        setRunMessage({ tone: "error", text: "Max total must be positive rupees with at most 2 decimals." });
        return;
      }
      body.max_total_minor = cap;
    }
    if (runNotes.trim()) body.notes = runNotes.trim();
    setRunBusy(true);
    try {
      const response = await erpFetch<{
        run: PaymentRun;
        payments: VendorPayment[];
        plan: { totals: { totalMinor: number; billCount: number; partialCount: number; capApplied: boolean } };
      }>("/admin/buildkart/finance/vendor-payments/runs", {
        method: "POST",
        body: JSON.stringify(body),
      });
      setRunMessage({
        tone: "success",
        text: `Run ${response.run.number} created with ${response.payments.length} scheduled payment(s) totaling ${inr(response.plan.totals.totalMinor)}${response.plan.totals.partialCount ? ` (${response.plan.totals.partialCount} partial)` : ""}${response.plan.totals.capApplied ? " — capped by max total" : ""}. Execute the run to post payments to Tryton.`,
      });
      setSelectedRunId(response.run.id);
      setRunNotes("");
      await refreshPayments();
    } catch (error) {
      setRunMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setRunBusy(false);
    }
  };

  const executeRun = async () => {
    if (!confirmExecuteRun) return;
    setRunBusy(true);
    setRunMessage(null);
    try {
      const response = await erpFetch<RunExecuteResponse>(
        `/admin/buildkart/finance/vendor-payments/runs/${confirmExecuteRun.id}/execute`,
        { method: "POST", body: JSON.stringify({}) },
      );
      setRunMessage({
        tone: response.failed.length ? "error" : "success",
        text: response.message
          ? response.message
          : `Run ${response.run.number}: processed ${response.processed}, paid ${response.paid}, failed ${response.failed.length}${response.failed.length ? ` (${response.failed.map((item) => `${item.reference}: ${item.error}`).join("; ")})` : ""}.`,
      });
      setSelectedRunId(response.run.id);
      await refreshPayments();
    } catch (error) {
      setRunMessage({ tone: "error", text: (error as Error).message });
    } finally {
      setRunBusy(false);
      setConfirmExecuteRun(null);
    }
  };

  const openSchedule = (row: ScheduleRow) => {
    setBillMessage(null);
    setScheduleTarget(row);
    setScheduleDueDate(row.dueDate);
    setScheduleCreditDays("");
    setScheduleNotes("");
  };

  return (
    <SingleColumnPage>
      <Container className="divide-y p-0">
        <div className="flex flex-col gap-3 px-6 py-5 md:flex-row md:items-start md:justify-between">
          <div>
            <div className="flex flex-wrap items-center gap-2">
              <Heading level="h1">Vendor payments</Heading>
              <StatusBadge color="blue">Scheduling · partial payments · advances · runs</StatusBadge>
            </div>
            <Text size="small" className="mt-1 text-ui-fg-subtle">
              Track supplier bills due dates and ageing, pay bills in full or partially, record and
              apply supplier advances, and batch scheduled payments into executable payment runs.
            </Text>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "flex-end" }}>
            <FieldBlock label="Supplier filter" width={150}>
              <Input
                value={supplierFilter}
                onChange={(event) => setSupplierFilter(event.target.value)}
                placeholder="SUP-001"
              />
            </FieldBlock>
            <Button size="small" variant="secondary" onClick={() => void refreshPayments()}>
              Refresh
            </Button>
          </div>
        </div>

        <StatRow>
          <StatCard label="Open bills" value={board?.totals.openBillCount ?? "-"} />
          <StatCard label="Outstanding" value={board ? inr(board.totals.outstandingMinor) : "-"} />
          <StatCard label="Scheduled" value={board ? inr(board.totals.scheduledMinor) : "-"} />
          <StatCard
            label="Overdue"
            value={board ? inr(board.totals.overdueMinor) : "-"}
            tone={(board?.totals.overdueMinor ?? 0) > 0 ? "danger" : "default"}
          />
          <StatCard label="Due today" value={board ? inr(board.totals.dueTodayMinor) : "-"} />
          <StatCard
            label="Unapplied advances"
            value={paymentTotals.advanceUnapplied}
            tone={paymentTotals.advanceUnapplied > 0 ? "warning" : "default"}
          />
        </StatRow>

        <div
          style={{
            display: "flex",
            flexWrap: "wrap",
            gap: 8,
            alignItems: "center",
            padding: "12px 24px",
          }}
        >
          <Button size="small" variant={tab === "bills" ? "primary" : "secondary"} onClick={() => setTab("bills")}>
            Bill schedule
          </Button>
          <Button
            size="small"
            variant={tab === "payments" ? "primary" : "secondary"}
            onClick={() => setTab("payments")}
          >
            Payments &amp; advances ({paymentTotals.scheduledCount + paymentTotals.paidCount})
          </Button>
          <Button size="small" variant={tab === "runs" ? "primary" : "secondary"} onClick={() => setTab("runs")}>
            Payment runs ({runItems.length})
          </Button>
        </div>

        {billMessage ? (
          <Notice tone={billMessage.tone} onDismiss={() => setBillMessage(null)}>
            {billMessage.text}
          </Notice>
        ) : null}

        {/* ---------------- Bills tab ---------------- */}
        {tab === "bills" ? (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                alignItems: "flex-end",
                padding: "12px 24px",
              }}
            >
              <FieldBlock label="As of" width={140}>
                <Input value={asOf} onChange={(event) => setAsOf(event.target.value)} placeholder="YYYY-MM-DD" />
              </FieldBlock>
              <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, paddingBottom: 8 }}>
                <Checkbox checked={includePaid} onCheckedChange={(checked) => setIncludePaid(checked === true)} />
                Include paid bills
              </label>
              <Button size="small" variant="secondary" onClick={openAdvance}>
                Record supplier advance
              </Button>
            </div>

            {scheduleTarget ? (
              <div
                style={{
                  margin: "0 24px 12px",
                  border: "1px solid #e5e7eb",
                  borderRadius: 8,
                  padding: 12,
                  display: "flex",
                  flexDirection: "column",
                  gap: 10,
                }}
              >
                <Text size="small" weight="plus">
                  Payment schedule for {scheduleTarget.invoiceNumber ?? `invoice #${scheduleTarget.invoiceId}`} (
                  {scheduleTarget.supplierCode})
                </Text>
                <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                  <FieldBlock label="Due date" width={150}>
                    <Input
                      value={scheduleDueDate}
                      onChange={(event) => setScheduleDueDate(event.target.value)}
                      placeholder="YYYY-MM-DD"
                    />
                  </FieldBlock>
                  <FieldBlock label="Credit days (optional)" width={150}>
                    <Input
                      value={scheduleCreditDays}
                      onChange={(event) => setScheduleCreditDays(event.target.value)}
                      placeholder="e.g. 30"
                    />
                  </FieldBlock>
                  <FieldBlock label="Notes (optional)" width={260}>
                    <Input value={scheduleNotes} onChange={(event) => setScheduleNotes(event.target.value)} />
                  </FieldBlock>
                  <Button size="small" variant="primary" onClick={saveSchedule} disabled={scheduleBusy}>
                    {scheduleBusy ? "Saving..." : "Save schedule"}
                  </Button>
                  <Button size="small" variant="secondary" onClick={() => setScheduleTarget(null)}>
                    Cancel
                  </Button>
                </div>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Due-date priority: explicit override &gt; credit days from invoice date &gt; Tryton
                  payment term date &gt; invoice date.
                </Text>
              </div>
            ) : null}

            {bills.isPending ? (
              <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                Loading supplier bills...
              </Text>
            ) : bills.isError ? (
              <div className="flex items-center gap-3 px-6 py-6">
                <Text size="small" className="text-ui-fg-error">
                  {(bills.error as Error).message}
                </Text>
                <Button size="small" variant="secondary" onClick={() => bills.refetch()}>
                  Retry
                </Button>
              </div>
            ) : rows.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No supplier bills found. Receive a purchase order and post its vendor bill (Goods
                  receipts screen) to see it here.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Invoice</Table.HeaderCell>
                      <Table.HeaderCell>Supplier</Table.HeaderCell>
                      <Table.HeaderCell>Invoice date</Table.HeaderCell>
                      <Table.HeaderCell>Due date</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Amount to pay</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Scheduled</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Available</Table.HeaderCell>
                      <Table.HeaderCell>Ageing</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {rows.map((row) => (
                      <Table.Row key={row.invoiceId}>
                        <Table.Cell>
                          <Text weight="plus">{row.invoiceNumber ?? `#${row.invoiceId}`}</Text>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            id {row.invoiceId}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          {row.supplierCode}
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {row.supplierName ?? "-"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>{row.invoiceDate}</Table.Cell>
                        <Table.Cell>
                          {row.dueDate}
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {row.dueDateSource.replace(/_/g, " ")}
                          </Text>
                        </Table.Cell>
                        <Table.Cell className="text-right">{inr(row.totalMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.amountToPayMinor)}</Table.Cell>
                        <Table.Cell className="text-right">{inr(row.scheduledMinor)}</Table.Cell>
                        <Table.Cell className="text-right">
                          <Text weight="plus">{inr(row.availableMinor)}</Text>
                        </Table.Cell>
                        <Table.Cell>
                          {row.overdueDays > 0 ? (
                            <StatusBadge color="red">overdue {row.overdueDays}d</StatusBadge>
                          ) : row.daysUntilDue === 0 ? (
                            <StatusBadge color="orange">due today</StatusBadge>
                          ) : row.daysUntilDue > 0 ? (
                            <Text size="small">in {row.daysUntilDue}d</Text>
                          ) : (
                            "-"
                          )}
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            bucket {row.bucket}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusPill status={row.status} />
                        </Table.Cell>
                        <Table.Cell>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
                            {row.status !== "paid" ? (
                              <>
                                <Button
                                  size="small"
                                  variant="primary"
                                  disabled={row.availableMinor <= 0}
                                  onClick={() => openBillPayment(row)}
                                >
                                  Pay
                                </Button>
                                <Button size="small" variant="secondary" onClick={() => openSchedule(row)}>
                                  Due date
                                </Button>
                              </>
                            ) : null}
                          </div>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
            {board ? (
              <div style={{ padding: "12px 24px" }}>
                <Text size="xsmall" className="text-ui-fg-subtle">
                  Schedule as of {board.asOf} · {board.totals.billCount} bill(s),{" "}
                  {board.totals.openBillCount} open · buckets:{" "}
                  {Object.entries(board.totals.buckets)
                    .map(([bucket, amount]) => `${bucket} ${inr(amount)}`)
                    .join(" · ")}
                </Text>
              </div>
            ) : null}
          </>
        ) : null}

        {/* ---------------- Payments tab ---------------- */}
        {tab === "payments" ? (
          <>
            <div
              style={{
                display: "flex",
                flexWrap: "wrap",
                gap: 10,
                alignItems: "flex-end",
                padding: "12px 24px",
              }}
            >
              <FieldBlock label="Status" width={150}>
                <select
                  value={paymentStatusFilter}
                  onChange={(event) => setPaymentStatusFilter(event.target.value)}
                  style={{
                    height: 32,
                    border: "1px solid #d1d5db",
                    borderRadius: 6,
                    padding: "0 8px",
                    background: "transparent",
                    fontSize: 13,
                    width: "100%",
                  }}
                >
                  <option value="all">All statuses</option>
                  <option value="scheduled">Scheduled</option>
                  <option value="paid">Paid</option>
                  <option value="failed">Failed</option>
                  <option value="cancelled">Cancelled</option>
                </select>
              </FieldBlock>
              <FieldBlock label="Kind" width={150}>
                <select
                  value={paymentKindFilter}
                  onChange={(event) => setPaymentKindFilter(event.target.value)}
                  style={{
                    height: 32,
                    border: "1px solid #d1d5db",
                    borderRadius: 6,
                    padding: "0 8px",
                    background: "transparent",
                    fontSize: 13,
                    width: "100%",
                  }}
                >
                  <option value="all">All kinds</option>
                  <option value="invoice_payment">Invoice payment</option>
                  <option value="advance">Advance</option>
                </select>
              </FieldBlock>
              <Button size="small" variant="secondary" onClick={openAdvance}>
                New advance
              </Button>
              <Button
                size="small"
                variant="secondary"
                onClick={() => queryClient.invalidateQueries({ queryKey: ["buildkart", "vendor-payments"] })}
              >
                Refresh payments
              </Button>
            </div>

            <StatRow>
              <StatCard label="Scheduled payments" value={paymentTotals.scheduledCount} hint={inr(paymentTotals.scheduledMinor)} tone="warning" />
              <StatCard label="Paid payments" value={paymentTotals.paidCount} hint={inr(paymentTotals.paidMinor)} tone="success" />
              <StatCard label="Failed" value={paymentTotals.failedCount} tone={paymentTotals.failedCount ? "danger" : "default"} />
            </StatRow>

            {paymentActionMessage ? (
              <Notice tone="success" onDismiss={() => setPaymentActionMessage("")}>
                {paymentActionMessage}
              </Notice>
            ) : null}
            {paymentActionError ? (
              <Notice tone="error" onDismiss={() => setPaymentActionError("")}>
                {paymentActionError}
              </Notice>
            ) : null}

            {payments.isPending ? (
              <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                Loading payments...
              </Text>
            ) : payments.isError ? (
              <div className="flex items-center gap-3 px-6 py-6">
                <Text size="small" className="text-ui-fg-error">
                  {(payments.error as Error).message}
                </Text>
                <Button size="small" variant="secondary" onClick={() => payments.refetch()}>
                  Retry
                </Button>
              </div>
            ) : paymentItems.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No vendor payments match the filters. Record a payment or advance from the Bill
                  schedule tab, or create a payment run.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Reference</Table.HeaderCell>
                      <Table.HeaderCell>Kind / supplier</Table.HeaderCell>
                      <Table.HeaderCell>Invoice</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                      <Table.HeaderCell>Payment date</Table.HeaderCell>
                      <Table.HeaderCell>Mode / account</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell>Tryton</Table.HeaderCell>
                      <Table.HeaderCell>Run / applied</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {paymentItems.map((payment) => (
                      <Table.Row key={payment.id}>
                        <Table.Cell>
                          <Text weight="plus">{payment.reference}</Text>
                          {payment.notes ? (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {payment.notes}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          <StatusBadge color={payment.kind === "advance" ? "purple" : "grey"}>
                            {payment.kind === "advance" ? "advance" : "bill payment"}
                          </StatusBadge>
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            {payment.supplierCode} · {payment.supplierName ?? "-"}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          {payment.invoiceId ? (
                            <>
                              {payment.invoiceNumber ?? `#${payment.invoiceId}`}
                              <Text size="xsmall" className="text-ui-fg-subtle">
                                id {payment.invoiceId}
                              </Text>
                            </>
                          ) : (
                            "-"
                          )}
                        </Table.Cell>
                        <Table.Cell className="text-right">
                          <Text weight="plus">{inr(payment.amountMinor)}</Text>
                          {payment.dueDate ? (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              due {payment.dueDate}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>{payment.paymentDate}</Table.Cell>
                        <Table.Cell>
                          {payment.mode}
                          <Text size="xsmall" className="text-ui-fg-subtle">
                            acct {payment.bankAccount}
                          </Text>
                        </Table.Cell>
                        <Table.Cell>
                          <StatusPill status={payment.status} />
                          {payment.error ? (
                            <Text size="xsmall" className="text-ui-fg-error">
                              {payment.error}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          {payment.moveNumber ?? (payment.trytonMoveId ? `move ${payment.trytonMoveId}` : "-")}
                          {payment.payableLineId ? (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              payable line {payment.payableLineId}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          {payment.runId ? "in run" : "-"}
                          {payment.appliedInvoiceId ? (
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              applied to invoice #{payment.appliedInvoiceId}
                            </Text>
                          ) : null}
                        </Table.Cell>
                        <Table.Cell>
                          <div style={{ display: "flex", flexWrap: "wrap", gap: 6, justifyContent: "flex-end" }}>
                            {payment.status === "scheduled" || payment.status === "failed" ? (
                              <>
                                <Button
                                  size="small"
                                  variant="primary"
                                  disabled={actionBusy}
                                  onClick={() => {
                                    setPaymentActionError("");
                                    setConfirmPay(payment);
                                  }}
                                >
                                  Pay now
                                </Button>
                                <Button
                                  size="small"
                                  variant="secondary"
                                  disabled={actionBusy}
                                  onClick={() => {
                                    setPaymentActionError("");
                                    setConfirmCancel(payment);
                                  }}
                                >
                                  Cancel
                                </Button>
                              </>
                            ) : null}
                            {payment.kind === "advance" &&
                            payment.status === "paid" &&
                            payment.appliedInvoiceId === null ? (
                              <Button
                                size="small"
                                variant="secondary"
                                onClick={() => {
                                  setPaymentActionError("");
                                  setApplyInvoiceId("");
                                  setApplyDate(todayIso());
                                  setApplyAdvance(payment);
                                }}
                              >
                                Apply to bill
                              </Button>
                            ) : null}
                          </div>
                        </Table.Cell>
                      </Table.Row>
                    ))}
                  </Table.Body>
                </Table>
              </div>
            )}
          </>
        ) : null}

        {/* ---------------- Runs tab ---------------- */}
        {tab === "runs" ? (
          <>
            <div style={{ padding: "16px 24px", display: "flex", flexDirection: "column", gap: 12 }}>
              <Text size="small" weight="plus">
                New payment run
              </Text>
              {runMessage ? (
                <Notice tone={runMessage.tone} onDismiss={() => setRunMessage(null)}>
                  {runMessage.text}
                </Notice>
              ) : null}
              <div style={{ display: "flex", flexWrap: "wrap", gap: 10, alignItems: "flex-end" }}>
                <FieldBlock label="As of" width={140}>
                  <Input value={runAsOf} onChange={(event) => setRunAsOf(event.target.value)} placeholder="YYYY-MM-DD" />
                </FieldBlock>
                <FieldBlock label="Supplier (optional)" width={140}>
                  <Input value={runSupplier} onChange={(event) => setRunSupplier(event.target.value)} placeholder="SUP-001" />
                </FieldBlock>
                <FieldBlock label="Max total (INR, optional)" width={160}>
                  <Input value={runMaxTotal} onChange={(event) => setRunMaxTotal(event.target.value)} placeholder="1000.00" />
                </FieldBlock>
                <FieldBlock label="Notes (optional)" width={240}>
                  <Input value={runNotes} onChange={(event) => setRunNotes(event.target.value)} placeholder="Weekly payables batch" />
                </FieldBlock>
                <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13, paddingBottom: 8 }}>
                  <Checkbox
                    checked={runIncludeNotDue}
                    onCheckedChange={(checked) => setRunIncludeNotDue(checked === true)}
                  />
                  Include bills not yet due
                </label>
                <Button size="small" variant="primary" onClick={createRun} disabled={runBusy}>
                  {runBusy ? "Working..." : "Create payment run"}
                </Button>
              </div>
              <Text size="xsmall" className="text-ui-fg-subtle">
                Creating a run schedules payments for due bills (respecting the optional max total,
                partially paying the last bill if needed). Nothing posts to Tryton until you execute
                the run.
              </Text>
            </div>

            {runs.isPending ? (
              <Text size="small" className="px-6 py-8 text-ui-fg-subtle">
                Loading payment runs...
              </Text>
            ) : runs.isError ? (
              <Text size="small" className="px-6 py-6 text-ui-fg-error">
                {(runs.error as Error).message}
              </Text>
            ) : runItems.length === 0 ? (
              <div className="px-6 py-8">
                <Text size="small" className="text-ui-fg-subtle">
                  No payment runs yet. Create one above from due supplier bills.
                </Text>
              </div>
            ) : (
              <div className="overflow-x-auto">
                <Table>
                  <Table.Header>
                    <Table.Row>
                      <Table.HeaderCell>Run</Table.HeaderCell>
                      <Table.HeaderCell>As of</Table.HeaderCell>
                      <Table.HeaderCell>Status</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Bills</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Total</Table.HeaderCell>
                      <Table.HeaderCell className="text-right">Executed / failed</Table.HeaderCell>
                      <Table.HeaderCell>Created</Table.HeaderCell>
                      <Table.HeaderCell />
                    </Table.Row>
                  </Table.Header>
                  <Table.Body>
                    {runItems.map((run) => {
                      const totals = run.totals as Record<string, unknown>;
                      return (
                        <Table.Row
                          key={run.id}
                          style={{
                            cursor: "pointer",
                            background: run.id === selectedRunId ? "#f8fafc" : undefined,
                          }}
                          onClick={() => setSelectedRunId(run.id === selectedRunId ? null : run.id)}
                        >
                          <Table.Cell>
                            <Text weight="plus">{run.number}</Text>
                            {run.notes ? (
                              <Text size="xsmall" className="text-ui-fg-subtle">
                                {run.notes}
                              </Text>
                            ) : null}
                          </Table.Cell>
                          <Table.Cell>{run.asOf}</Table.Cell>
                          <Table.Cell>
                            <StatusPill status={run.status} />
                          </Table.Cell>
                          <Table.Cell className="text-right">{String(totals.billCount ?? "-")}</Table.Cell>
                          <Table.Cell className="text-right">
                            {typeof totals.totalMinor === "number" ? inr(totals.totalMinor) : "-"}
                          </Table.Cell>
                          <Table.Cell className="text-right">
                            {String(totals.executedPayments ?? 0)} / {String(totals.failedPayments ?? 0)}
                          </Table.Cell>
                          <Table.Cell>
                            {run.createdBy ?? "-"}
                            <Text size="xsmall" className="text-ui-fg-subtle">
                              {formatDateTime(run.createdAt)}
                            </Text>
                            {run.executedAt ? (
                              <Text size="xsmall" className="text-ui-fg-subtle">
                                executed {formatDateTime(run.executedAt)} by {run.executedBy ?? "-"}
                              </Text>
                            ) : null}
                          </Table.Cell>
                          <Table.Cell>
                            <div
                              style={{ display: "flex", gap: 6, justifyContent: "flex-end" }}
                              onClick={(event) => event.stopPropagation()}
                            >
                              {run.status !== "executed" && run.status !== "cancelled" ? (
                                <Button
                                  size="small"
                                  variant="primary"
                                  disabled={runBusy}
                                  onClick={() => {
                                    setRunMessage(null);
                                    setConfirmExecuteRun(run);
                                  }}
                                >
                                  Execute
                                </Button>
                              ) : null}
                            </div>
                          </Table.Cell>
                        </Table.Row>
                      );
                    })}
                  </Table.Body>
                </Table>
              </div>
            )}

            {selectedRunId ? (
              <div style={{ borderTop: "1px solid #e5e7eb", padding: "12px 24px 18px" }}>
                {runDetail.isPending ? (
                  <Text size="small" className="text-ui-fg-subtle">
                    Loading run details...
                  </Text>
                ) : runDetail.isError ? (
                  <Notice tone="error">{(runDetail.error as Error).message}</Notice>
                ) : runDetail.data ? (
                  <>
                    <div style={{ display: "flex", flexWrap: "wrap", gap: 8, alignItems: "center" }}>
                      <Text size="large" weight="plus">
                        {runDetail.data.run.number}
                      </Text>
                      <StatusPill status={runDetail.data.run.status} />
                      <Button size="small" variant="transparent" onClick={() => setSelectedRunId(null)}>
                        Close run detail
                      </Button>
                    </div>
                    <DetailGrid>
                      <DetailItem label="Run id">{runDetail.data.run.id}</DetailItem>
                      <DetailItem label="As of">{runDetail.data.run.asOf}</DetailItem>
                      <DetailItem label="Request">
                        {JSON.stringify(runDetail.data.run.request)}
                      </DetailItem>
                      <DetailItem label="Totals">{JSON.stringify(runDetail.data.run.totals)}</DetailItem>
                    </DetailGrid>
                    <div className="overflow-x-auto">
                      <Table>
                        <Table.Header>
                          <Table.Row>
                            <Table.HeaderCell>Payment</Table.HeaderCell>
                            <Table.HeaderCell>Supplier</Table.HeaderCell>
                            <Table.HeaderCell>Invoice</Table.HeaderCell>
                            <Table.HeaderCell className="text-right">Amount</Table.HeaderCell>
                            <Table.HeaderCell>Status</Table.HeaderCell>
                            <Table.HeaderCell>Tryton move</Table.HeaderCell>
                            <Table.HeaderCell>Error</Table.HeaderCell>
                          </Table.Row>
                        </Table.Header>
                        <Table.Body>
                          {runDetail.data.payments.map((payment) => (
                            <Table.Row key={payment.id}>
                              <Table.Cell>
                                <Text weight="plus">{payment.reference}</Text>
                              </Table.Cell>
                              <Table.Cell>{payment.supplierCode}</Table.Cell>
                              <Table.Cell>
                                {payment.invoiceNumber ?? (payment.invoiceId ? `#${payment.invoiceId}` : "-")}
                              </Table.Cell>
                              <Table.Cell className="text-right">{inr(payment.amountMinor)}</Table.Cell>
                              <Table.Cell>
                                <StatusPill status={payment.status} />
                              </Table.Cell>
                              <Table.Cell>{payment.moveNumber ?? "-"}</Table.Cell>
                              <Table.Cell>{payment.error ?? "-"}</Table.Cell>
                            </Table.Row>
                          ))}
                        </Table.Body>
                      </Table>
                    </div>
                  </>
                ) : null}
              </div>
            ) : null}
          </>
        ) : null}
      </Container>

      {/* Payment modal (bill / advance) */}
      <ConfirmModal
        open={payTarget !== null}
        title={
          payTarget?.mode === "bill"
            ? `Pay invoice ${payTarget.row.invoiceNumber ?? `#${payTarget.row.invoiceId}`}`
            : "Record supplier advance"
        }
        confirmLabel={payNow ? "Post payment" : "Schedule payment"}
        busy={payBusy}
        onCancel={() => setPayTarget(null)}
        onConfirm={() => void submitPayment()}
      >
        <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
          {payTarget?.mode === "bill" ? (
            <Text size="small">
              Supplier {payTarget.row.supplierCode} · amount to pay {inr(payTarget.row.amountToPayMinor)} ·
              already scheduled {inr(payTarget.row.scheduledMinor)} · available{" "}
              <strong>{inr(payTarget.row.availableMinor)}</strong>. Partial payments are allowed and
              linked back to the invoice.
            </Text>
          ) : (
            <Text size="small">
              An advance posts to the supplier payable account without a bill; apply it later to a
              vendor bill from the Payments tab.
            </Text>
          )}
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <FieldBlock label="Supplier code" width={130}>
              <Input
                value={paySupplier}
                onChange={(event) => setPaySupplier(event.target.value)}
                disabled={payTarget?.mode === "bill"}
              />
            </FieldBlock>
            {payTarget?.mode === "bill" ? (
              <FieldBlock label="Invoice id" width={110}>
                <Input
                  value={payInvoiceId}
                  onChange={(event) => setPayInvoiceId(event.target.value)}
                  disabled
                />
              </FieldBlock>
            ) : null}
            <FieldBlock label="Amount (INR)" width={130}>
              <Input value={payAmount} onChange={(event) => setPayAmount(event.target.value)} placeholder="100.00" />
            </FieldBlock>
            <FieldBlock label="Payment date" width={140}>
              <Input value={payDate} onChange={(event) => setPayDate(event.target.value)} placeholder="YYYY-MM-DD" />
            </FieldBlock>
          </div>
          <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
            <FieldBlock label="Mode" width={140}>
              <select
                value={payMode}
                onChange={(event) => setPayMode(event.target.value)}
                style={{
                  height: 32,
                  border: "1px solid #d1d5db",
                  borderRadius: 6,
                  padding: "0 8px",
                  background: "transparent",
                  fontSize: 13,
                  width: "100%",
                }}
              >
                {PAYMENT_MODES.map((mode) => (
                  <option key={mode} value={mode}>
                    {mode}
                  </option>
                ))}
              </select>
            </FieldBlock>
            <FieldBlock label="Bank / cash account" width={130}>
              <Input value={payBank} onChange={(event) => setPayBank(event.target.value)} placeholder="1320" />
            </FieldBlock>
            <FieldBlock label="Notes (optional)" width={220}>
              <Input value={payNotes} onChange={(event) => setPayNotes(event.target.value)} placeholder="UTR / cheque no." />
            </FieldBlock>
          </div>
          <label style={{ display: "flex", alignItems: "center", gap: 6, fontSize: 13 }}>
            <Checkbox checked={payNow} onCheckedChange={(checked) => setPayNow(checked === true)} />
            Post to Tryton now (unchecked = schedule for later execution)
          </label>
          <Text size="xsmall" className="text-ui-fg-subtle">
            Posting creates a balanced journal (Dr supplier control 2000 / Cr bank account) through
            the Tryton outbox and reconciles the invoice if the balance reaches zero.
          </Text>
        </div>
      </ConfirmModal>

      <ConfirmModal
        open={confirmPay !== null}
        title={`Post payment ${confirmPay?.reference ?? ""}?`}
        confirmLabel="Post payment"
        busy={actionBusy}
        onCancel={() => setConfirmPay(null)}
        onConfirm={() => void executePay()}
      >
        {confirmPay ? (
          <div>
            {inr(confirmPay.amountMinor)} to {confirmPay.supplierCode}
            {confirmPay.invoiceId ? ` against invoice ${confirmPay.invoiceNumber ?? `#${confirmPay.invoiceId}`}` : " (supplier advance)"}.
            The payment posts Dr 2000 / Cr {confirmPay.bankAccount} and cannot be edited afterwards.
          </div>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={confirmCancel !== null}
        title={`Cancel payment ${confirmCancel?.reference ?? ""}?`}
        confirmLabel="Cancel payment"
        danger
        busy={actionBusy}
        onCancel={() => setConfirmCancel(null)}
        onConfirm={() => void cancelPayment()}
      >
        {confirmCancel ? (
          <div>
            Cancel scheduled payment {confirmCancel.reference} ({inr(confirmCancel.amountMinor)})? The
            reserved amount becomes available again for the bill.
          </div>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={applyAdvance !== null}
        title={`Apply advance ${applyAdvance?.reference ?? ""}`}
        confirmLabel="Apply advance"
        busy={actionBusy}
        onCancel={() => {
          setApplyAdvance(null);
          setPaymentActionError("");
        }}
        onConfirm={() => void submitApplyAdvance()}
      >
        {applyAdvance ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 10 }}>
            <Text size="small">
              Advance {applyAdvance.reference} · {applyAdvance.supplierCode} ·{" "}
              {inr(applyAdvance.amountMinor)} (already posted). Applying links it to a supplier bill
              of the same supplier and date.
            </Text>
            <div style={{ display: "flex", flexWrap: "wrap", gap: 10 }}>
              <FieldBlock label="Invoice id" width={120}>
                <Input
                  value={applyInvoiceId}
                  onChange={(event) => setApplyInvoiceId(event.target.value)}
                  placeholder="6"
                />
              </FieldBlock>
              <FieldBlock label="Application date" width={140}>
                <Input value={applyDate} onChange={(event) => setApplyDate(event.target.value)} placeholder="YYYY-MM-DD" />
              </FieldBlock>
            </div>
          </div>
        ) : null}
      </ConfirmModal>

      <ConfirmModal
        open={confirmExecuteRun !== null}
        title={`Execute payment run ${confirmExecuteRun?.number ?? ""}?`}
        confirmLabel="Execute run"
        busy={runBusy}
        onCancel={() => setConfirmExecuteRun(null)}
        onConfirm={() => void executeRun()}
      >
        {confirmExecuteRun ? (
          <div style={{ display: "flex", flexDirection: "column", gap: 6 }}>
            <div>
              All scheduled/failed payments in run {confirmExecuteRun.number} will be posted to
              Tryton (Dr 2000 / Cr 1320) and matched to their invoices; invoices with zero balance
              are marked paid.
            </div>
            <div>Run totals: {JSON.stringify(confirmExecuteRun.totals)}</div>
            <div>As of {confirmExecuteRun.asOf}. Payments that fail remain failed with the error shown.</div>
          </div>
        ) : null}
      </ConfirmModal>
    </SingleColumnPage>
  );
}
