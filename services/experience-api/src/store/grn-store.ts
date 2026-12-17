import { randomUUID } from "node:crypto";
import pg from "pg";
import type { GrnLinePlan, GrnPlan } from "../finance/grn.js";

type Row = Record<string, unknown>;

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function dateOnly(value: unknown): string {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" ? value.slice(0, 10) : "";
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

export interface GrnRecord {
  id: string;
  number: string;
  purchaseId: number;
  date: string;
  supplierCode: string | null;
  supplierName: string | null;
  company: string | null;
  tolerancePercent: number;
  totals: GrnPlan["totals"];
  lines: GrnLinePlan[];
  trytonMoveIds: number[];
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
}

export interface NewGrnRecord {
  seq: number;
  number: string;
  purchaseId: number;
  date: string;
  supplierCode: string | null;
  supplierName: string | null;
  company: string | null;
  tolerancePercent: number;
  totals: GrnPlan["totals"];
  lines: GrnLinePlan[];
  trytonMoveIds: number[];
  notes: string | null;
  createdBy: string | null;
}

function mapRow(row: Row): GrnRecord {
  return {
    id: String(row.id),
    number: String(row.grn_number ?? row.number ?? ""),
    purchaseId: Number(row.purchase_id ?? 0),
    date: dateOnly(row.received_date ?? row.date),
    supplierCode: typeof row.supplier_code === "string" ? row.supplier_code : null,
    supplierName: typeof row.supplier_name === "string" ? row.supplier_name : null,
    company: typeof row.company === "string" ? row.company : null,
    tolerancePercent: Number(row.tolerance_percent ?? 0),
    totals: jsonValue<GrnPlan["totals"]>(row.totals, {
      receivedQty: 0,
      acceptedQty: 0,
      rejectedQty: 0,
      acceptedValueMinor: 0,
      rejectedValueMinor: 0,
    }),
    lines: jsonValue<GrnLinePlan[]>(row.lines, []),
    trytonMoveIds: jsonValue<number[]>(row.tryton_move_ids ?? row.move_ids, []),
    notes: typeof row.notes === "string" ? row.notes : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
  };
}

/** Goods Receipt Notes (Phase 3.2) stored in the experience database; stock moves live in Tryton. */
export class GrnStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE SEQUENCE IF NOT EXISTS purchase_grn_number_seq;
      CREATE TABLE IF NOT EXISTS purchase_grn (
        id                text PRIMARY KEY,
        seq               bigint NOT NULL DEFAULT nextval('purchase_grn_number_seq'),
        grn_number        text NOT NULL UNIQUE,
        purchase_id       integer NOT NULL,
        received_date     date NOT NULL,
        supplier_code     text,
        supplier_name     text,
        company           text,
        tolerance_percent numeric(6,2) NOT NULL DEFAULT 0,
        totals            jsonb NOT NULL,
        lines             jsonb NOT NULL,
        tryton_move_ids   jsonb NOT NULL DEFAULT '[]'::jsonb,
        notes             text,
        created_by        text,
        created_at        timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS purchase_grn_purchase_idx ON purchase_grn (purchase_id, created_at DESC);
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  /** Reserve the next GRN sequence and number (`GRN-000001`, …). */
  async nextNumber(): Promise<{ seq: number; number: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('purchase_grn_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, number: `GRN-${String(seq).padStart(6, "0")}` };
  }

  async insert(input: NewGrnRecord): Promise<GrnRecord> {
    await this.ensureReady();
    const id = `grn_${randomUUID()}`;
    const result = await this.pool.query(
      `INSERT INTO purchase_grn
         (id, seq, grn_number, purchase_id, received_date, supplier_code, supplier_name, company,
          tolerance_percent, totals, lines, tryton_move_ids, notes, created_by)
       VALUES ($1, $2, $3, $4, $5::date, $6, $7, $8, $9, $10::jsonb, $11::jsonb, $12::jsonb, $13, $14)
       RETURNING *`,
      [
        id,
        input.seq,
        input.number,
        input.purchaseId,
        input.date,
        input.supplierCode,
        input.supplierName,
        input.company,
        input.tolerancePercent,
        JSON.stringify(input.totals),
        JSON.stringify(input.lines),
        JSON.stringify(input.trytonMoveIds),
        input.notes,
        input.createdBy,
      ],
    );
    return mapRow(result.rows[0] as Row);
  }

  async listByPurchase(purchaseId: number): Promise<GrnRecord[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM purchase_grn WHERE purchase_id = $1 ORDER BY seq ASC",
      [purchaseId],
    );
    return result.rows.map((row) => mapRow(row as Row));
  }

  async listAll(limit = 500): Promise<GrnRecord[]> {
    await this.ensureReady();
    const capped = Math.max(1, Math.min(limit, 2000));
    const result = await this.pool.query(
      "SELECT * FROM purchase_grn ORDER BY seq ASC LIMIT $1",
      [capped],
    );
    return result.rows.map((row) => mapRow(row as Row));
  }

  async get(id: string): Promise<GrnRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query("SELECT * FROM purchase_grn WHERE id = $1", [id]);
    const row = result.rows[0] as Row | undefined;
    return row ? mapRow(row) : null;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
