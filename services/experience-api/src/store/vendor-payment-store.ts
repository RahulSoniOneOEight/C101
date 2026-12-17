import { randomUUID } from "node:crypto";
import pg from "pg";
import type { PaymentMode } from "../finance/vendor-payments.js";

type Row = Record<string, unknown>;

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function dateOnly(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" ? value.slice(0, 10) : null;
}

function jsonValue<T>(value: unknown, fallback: T): T {
  if (typeof value === "string") {
    try {
      return JSON.parse(value) as T;
    } catch {
      return fallback;
    }
  }
  return (value as T) ?? fallback;
}

export type VendorPaymentStatus = "scheduled" | "paid" | "failed" | "cancelled";
export type VendorPaymentKind = "invoice_payment" | "advance";
export type PaymentRunStatus = "open" | "executed" | "partial" | "cancelled";

export interface VendorPaymentRecord {
  id: string;
  seq: number;
  reference: string;
  kind: VendorPaymentKind;
  supplierCode: string;
  supplierName: string | null;
  invoiceId: number | null;
  invoiceNumber: string | null;
  purchaseId: number | null;
  amountMinor: number;
  currency: string;
  dueDate: string | null;
  paymentDate: string;
  mode: PaymentMode;
  bankAccount: string;
  status: VendorPaymentStatus;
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
}

export interface NewVendorPaymentInput {
  seq: number;
  reference: string;
  kind: VendorPaymentKind;
  supplierCode: string;
  supplierName: string | null;
  invoiceId: number | null;
  invoiceNumber: string | null;
  purchaseId: number | null;
  amountMinor: number;
  dueDate: string | null;
  paymentDate: string;
  mode: PaymentMode;
  bankAccount: string;
  runId: string | null;
  notes: string | null;
  createdBy: string | null;
}

export interface VendorPaymentPatch {
  status?: VendorPaymentStatus;
  trytonMoveId?: number | null;
  moveNumber?: string | null;
  payableLineId?: number | null;
  appliedInvoiceId?: number | null;
  appliedAt?: string | null;
  error?: string | null;
  notes?: string | null;
  paidAt?: string | null;
}

export interface PaymentRunRecord {
  id: string;
  seq: number;
  number: string;
  asOf: string;
  status: PaymentRunStatus;
  request: Record<string, unknown>;
  totals: Record<string, unknown>;
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  executedAt: string | null;
  executedBy: string | null;
}

export interface NewPaymentRunInput {
  seq: number;
  number: string;
  asOf: string;
  request: Record<string, unknown>;
  totals: Record<string, unknown>;
  notes: string | null;
  createdBy: string | null;
}

export interface BillScheduleRecord {
  invoiceId: number;
  dueDate: string | null;
  creditDays: number | null;
  notes: string | null;
  updatedBy: string | null;
  updatedAt: string | null;
}

function mapPayment(row: Row): VendorPaymentRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    reference: String(row.reference ?? ""),
    kind: String(row.kind) as VendorPaymentKind,
    supplierCode: String(row.supplier_code ?? ""),
    supplierName: typeof row.supplier_name === "string" ? row.supplier_name : null,
    invoiceId:
      row.invoice_id === null || row.invoice_id === undefined ? null : Number(row.invoice_id),
    invoiceNumber: typeof row.invoice_number === "string" ? row.invoice_number : null,
    purchaseId:
      row.purchase_id === null || row.purchase_id === undefined ? null : Number(row.purchase_id),
    amountMinor: Number(row.amount_minor ?? 0),
    currency: String(row.currency ?? "INR"),
    dueDate: dateOnly(row.due_date),
    paymentDate: dateOnly(row.payment_date) ?? "",
    mode: String(row.mode ?? "bank_transfer") as PaymentMode,
    bankAccount: String(row.bank_account ?? "1320"),
    status: String(row.status ?? "scheduled") as VendorPaymentStatus,
    runId: typeof row.run_id === "string" ? row.run_id : null,
    trytonMoveId:
      row.tryton_move_id === null || row.tryton_move_id === undefined
        ? null
        : Number(row.tryton_move_id),
    moveNumber: typeof row.move_number === "string" ? row.move_number : null,
    payableLineId:
      row.payable_line_id === null || row.payable_line_id === undefined
        ? null
        : Number(row.payable_line_id),
    appliedInvoiceId:
      row.applied_invoice_id === null || row.applied_invoice_id === undefined
        ? null
        : Number(row.applied_invoice_id),
    appliedAt: iso(row.applied_at),
    error: typeof row.error === "string" ? row.error : null,
    notes: typeof row.notes === "string" ? row.notes : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    paidAt: iso(row.paid_at),
  };
}

function mapRun(row: Row): PaymentRunRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    number: String(row.run_number ?? ""),
    asOf: dateOnly(row.as_of) ?? "",
    status: String(row.status ?? "open") as PaymentRunStatus,
    request: jsonValue<Record<string, unknown>>(row.request, {}),
    totals: jsonValue<Record<string, unknown>>(row.totals, {}),
    notes: typeof row.notes === "string" ? row.notes : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    executedAt: iso(row.executed_at),
    executedBy: typeof row.executed_by === "string" ? row.executed_by : null,
  };
}

function mapSchedule(row: Row): BillScheduleRecord {
  return {
    invoiceId: Number(row.invoice_id ?? 0),
    dueDate: dateOnly(row.due_date),
    creditDays:
      row.credit_days === null || row.credit_days === undefined
        ? null
        : Number(row.credit_days),
    notes: typeof row.notes === "string" ? row.notes : null,
    updatedBy: typeof row.updated_by === "string" ? row.updated_by : null,
    updatedAt: iso(row.updated_at),
  };
}

/** Vendor payment schedules, records, advances and payment runs (Phase 3.5). */
export class VendorPaymentStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE SEQUENCE IF NOT EXISTS vendor_payment_number_seq;
      CREATE SEQUENCE IF NOT EXISTS vendor_payment_run_seq;

      CREATE TABLE IF NOT EXISTS vendor_payment (
        id                  text PRIMARY KEY,
        seq                 bigint NOT NULL,
        reference           text NOT NULL UNIQUE,
        kind                text NOT NULL CHECK (kind IN ('invoice_payment','advance')),
        supplier_code       text NOT NULL,
        supplier_name       text,
        invoice_id          integer,
        invoice_number      text,
        purchase_id         integer,
        amount_minor        bigint NOT NULL CHECK (amount_minor > 0),
        currency            text NOT NULL DEFAULT 'INR',
        due_date            date,
        payment_date        date NOT NULL,
        mode                text NOT NULL DEFAULT 'bank_transfer',
        bank_account        text NOT NULL DEFAULT '1320',
        status              text NOT NULL DEFAULT 'scheduled'
                            CHECK (status IN ('scheduled','paid','failed','cancelled')),
        run_id              text,
        tryton_move_id      bigint,
        move_number         text,
        payable_line_id     bigint,
        applied_invoice_id  integer,
        applied_at          timestamptz,
        error               text,
        notes               text,
        created_by          text,
        created_at          timestamptz NOT NULL DEFAULT now(),
        updated_at          timestamptz NOT NULL DEFAULT now(),
        paid_at             timestamptz
      );
      CREATE INDEX IF NOT EXISTS vendor_payment_status_idx ON vendor_payment (status, seq DESC);
      CREATE INDEX IF NOT EXISTS vendor_payment_invoice_idx ON vendor_payment (invoice_id);
      CREATE INDEX IF NOT EXISTS vendor_payment_run_idx ON vendor_payment (run_id);

      CREATE TABLE IF NOT EXISTS vendor_payment_run (
        id           text PRIMARY KEY,
        seq          bigint NOT NULL,
        run_number   text NOT NULL UNIQUE,
        as_of        date NOT NULL,
        status       text NOT NULL DEFAULT 'open'
                     CHECK (status IN ('open','executed','partial','cancelled')),
        request      jsonb NOT NULL DEFAULT '{}'::jsonb,
        totals       jsonb NOT NULL DEFAULT '{}'::jsonb,
        notes        text,
        created_by   text,
        created_at   timestamptz NOT NULL DEFAULT now(),
        updated_at   timestamptz NOT NULL DEFAULT now(),
        executed_at  timestamptz,
        executed_by  text
      );

      CREATE TABLE IF NOT EXISTS vendor_bill_schedule (
        invoice_id   integer PRIMARY KEY,
        due_date     date,
        credit_days  integer,
        notes        text,
        updated_by   text,
        updated_at   timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async nextPaymentNumber(): Promise<{ seq: number; reference: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('vendor_payment_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, reference: `VPAY-${String(seq).padStart(6, "0")}` };
  }

  async nextRunNumber(): Promise<{ seq: number; number: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('vendor_payment_run_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, number: `VPRUN-${String(seq).padStart(6, "0")}` };
  }

  async insertPayment(input: NewVendorPaymentInput): Promise<VendorPaymentRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO vendor_payment
         (id, seq, reference, kind, supplier_code, supplier_name, invoice_id, invoice_number,
          purchase_id, amount_minor, due_date, payment_date, mode, bank_account, run_id, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11::date, $12::date, $13, $14, $15, $16, $17)
       RETURNING *`,
      [
        `vpay_${randomUUID()}`,
        input.seq,
        input.reference,
        input.kind,
        input.supplierCode,
        input.supplierName,
        input.invoiceId,
        input.invoiceNumber,
        input.purchaseId,
        input.amountMinor,
        input.dueDate,
        input.paymentDate,
        input.mode,
        input.bankAccount,
        input.runId,
        input.notes,
        input.createdBy,
      ],
    );
    return mapPayment(result.rows[0] as Row);
  }

  async getPayment(idOrReference: string): Promise<VendorPaymentRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM vendor_payment WHERE id = $1 OR reference = $1 LIMIT 1",
      [idOrReference],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapPayment(row) : null;
  }

  async listPayments(filter: {
    status?: VendorPaymentStatus;
    supplierCode?: string;
    kind?: VendorPaymentKind;
    invoiceId?: number;
    runId?: string;
    limit?: number;
  } = {}): Promise<VendorPaymentRecord[]> {
    await this.ensureReady();
    const where: string[] = [];
    const params: unknown[] = [];
    const add = (sql: string, value: unknown) => {
      params.push(value);
      where.push(sql.replace("?", `$${params.length}`));
    };
    if (filter.status) add("status = ?", filter.status);
    if (filter.supplierCode) add("upper(supplier_code) = upper(?)", filter.supplierCode);
    if (filter.kind) add("kind = ?", filter.kind);
    if (filter.invoiceId !== undefined) add("invoice_id = ?", filter.invoiceId);
    if (filter.runId) add("run_id = ?", filter.runId);
    params.push(Math.max(1, Math.min(filter.limit ?? 100, 500)));
    const result = await this.pool.query(
      `SELECT * FROM vendor_payment
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY seq DESC LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((row) => mapPayment(row as Row));
  }

  async updatePayment(id: string, patch: VendorPaymentPatch): Promise<VendorPaymentRecord | null> {
    await this.ensureReady();
    const columns: Record<keyof VendorPaymentPatch, string> = {
      status: "status",
      trytonMoveId: "tryton_move_id",
      moveNumber: "move_number",
      payableLineId: "payable_line_id",
      appliedInvoiceId: "applied_invoice_id",
      appliedAt: "applied_at",
      error: "error",
      notes: "notes",
      paidAt: "paid_at",
    };
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [key, column] of Object.entries(columns) as Array<[keyof VendorPaymentPatch, string]>) {
      if (patch[key] === undefined) continue;
      params.push(patch[key]);
      const cast = key === "appliedAt" || key === "paidAt" ? "::timestamptz" : "";
      sets.push(`${column} = $${params.length}${cast}`);
    }
    if (!sets.length) return this.getPayment(id);
    sets.push("updated_at = now()");
    const result = await this.pool.query(
      `UPDATE vendor_payment SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      params,
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapPayment(row) : null;
  }

  /** Sum of unpaid (scheduled/failed) invoice payments per invoice id. */
  async scheduledMinorByInvoice(invoiceIds: readonly number[]): Promise<Map<number, number>> {
    await this.ensureReady();
    const map = new Map<number, number>();
    if (!invoiceIds.length) return map;
    const result = await this.pool.query(
      `SELECT invoice_id, COALESCE(SUM(amount_minor), 0)::bigint AS total
         FROM vendor_payment
        WHERE kind = 'invoice_payment'
          AND status IN ('scheduled','failed')
          AND invoice_id = ANY($1::int[])
        GROUP BY invoice_id`,
      [[...invoiceIds]],
    );
    for (const row of result.rows) {
      map.set(Number((row as Row).invoice_id), Number((row as Row).total ?? 0));
    }
    return map;
  }

  async insertRun(input: NewPaymentRunInput): Promise<PaymentRunRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO vendor_payment_run
         (id, seq, run_number, as_of, request, totals, notes, created_by)
       VALUES ($1, $2, $3, $4::date, $5::jsonb, $6::jsonb, $7, $8)
       RETURNING *`,
      [
        `vprun_${randomUUID()}`,
        input.seq,
        input.number,
        input.asOf,
        JSON.stringify(input.request),
        JSON.stringify(input.totals),
        input.notes,
        input.createdBy,
      ],
    );
    return mapRun(result.rows[0] as Row);
  }

  async getRun(idOrNumber: string): Promise<PaymentRunRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM vendor_payment_run WHERE id = $1 OR run_number = $1 LIMIT 1",
      [idOrNumber],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapRun(row) : null;
  }

  async listRuns(limit = 50): Promise<PaymentRunRecord[]> {
    await this.ensureReady();
    const capped = Math.max(1, Math.min(limit, 200));
    const result = await this.pool.query(
      "SELECT * FROM vendor_payment_run ORDER BY seq DESC LIMIT $1",
      [capped],
    );
    return result.rows.map((row) => mapRun(row as Row));
  }

  async updateRun(
    id: string,
    patch: {
      status?: PaymentRunStatus;
      totals?: Record<string, unknown>;
      executedAt?: string | null;
      executedBy?: string | null;
    },
  ): Promise<PaymentRunRecord | null> {
    await this.ensureReady();
    const sets: string[] = [];
    const params: unknown[] = [id];
    if (patch.status !== undefined) {
      params.push(patch.status);
      sets.push(`status = $${params.length}`);
    }
    if (patch.totals !== undefined) {
      params.push(JSON.stringify(patch.totals));
      sets.push(`totals = $${params.length}::jsonb`);
    }
    if (patch.executedAt !== undefined) {
      params.push(patch.executedAt);
      sets.push(`executed_at = $${params.length}::timestamptz`);
    }
    if (patch.executedBy !== undefined) {
      params.push(patch.executedBy);
      sets.push(`executed_by = $${params.length}`);
    }
    if (!sets.length) return this.getRun(id);
    sets.push("updated_at = now()");
    const result = await this.pool.query(
      `UPDATE vendor_payment_run SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      params,
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapRun(row) : null;
  }

  async listPaymentsByRun(runId: string): Promise<VendorPaymentRecord[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM vendor_payment WHERE run_id = $1 ORDER BY seq ASC",
      [runId],
    );
    return result.rows.map((row) => mapPayment(row as Row));
  }

  async getBillSchedule(invoiceId: number): Promise<BillScheduleRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM vendor_bill_schedule WHERE invoice_id = $1",
      [invoiceId],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapSchedule(row) : null;
  }

  async upsertBillSchedule(input: {
    invoiceId: number;
    dueDate: string | null;
    creditDays: number | null;
    notes: string | null;
    updatedBy: string | null;
  }): Promise<BillScheduleRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO vendor_bill_schedule (invoice_id, due_date, credit_days, notes, updated_by, updated_at)
       VALUES ($1, $2::date, $3, $4, $5, now())
       ON CONFLICT (invoice_id) DO UPDATE SET
         due_date = EXCLUDED.due_date,
         credit_days = EXCLUDED.credit_days,
         notes = EXCLUDED.notes,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING *`,
      [input.invoiceId, input.dueDate, input.creditDays, input.notes, input.updatedBy],
    );
    return mapSchedule(result.rows[0] as Row);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
