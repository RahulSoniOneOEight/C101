import { randomUUID } from "node:crypto";
import pg from "pg";
import type { BatchKind, LandedCostResult } from "../finance/inventory-depth.js";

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

export interface BatchRecord {
  id: string;
  seq: number;
  batchCode: string;
  barcode: string;
  sku: string;
  kind: BatchKind;
  mfgDate: string | null;
  expiryDate: string | null;
  quantity: number;
  supplierCode: string | null;
  grnNumber: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
}

export interface NewBatchInput {
  seq: number;
  batchCode: string;
  barcode: string;
  sku: string;
  kind: BatchKind;
  mfgDate: string | null;
  expiryDate: string | null;
  quantity: number;
  supplierCode: string | null;
  grnNumber: string | null;
  notes: string | null;
  createdBy: string | null;
}

function mapBatch(row: Row): BatchRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    batchCode: String(row.batch_code ?? ""),
    barcode: String(row.barcode ?? ""),
    sku: String(row.sku ?? ""),
    kind: String(row.kind ?? "batch") as BatchKind,
    mfgDate: dateOnly(row.mfg_date),
    expiryDate: dateOnly(row.expiry_date),
    quantity: Number(row.quantity ?? 0),
    supplierCode: typeof row.supplier_code === "string" ? row.supplier_code : null,
    grnNumber: typeof row.grn_number === "string" ? row.grn_number : null,
    notes: typeof row.notes === "string" ? row.notes : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
  };
}

export interface LandedCostRecord {
  id: string;
  seq: number;
  reference: string;
  purchaseId: number;
  costDate: string;
  charges: LandedCostResult["charges"];
  lines: LandedCostResult["lines"];
  totals: LandedCostResult["totals"];
  createdBy: string | null;
  createdAt: string | null;
}

export interface NewLandedCostInput {
  seq: number;
  reference: string;
  purchaseId: number;
  costDate: string;
  charges: LandedCostResult["charges"];
  lines: LandedCostResult["lines"];
  totals: LandedCostResult["totals"];
  createdBy: string | null;
}

function mapLandedCost(row: Row): LandedCostRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    reference: String(row.reference ?? ""),
    purchaseId: Number(row.purchase_id ?? 0),
    costDate: dateOnly(row.cost_date) ?? "",
    charges: jsonValue<LandedCostResult["charges"]>(row.charges, []),
    lines: jsonValue<LandedCostResult["lines"]>(row.lines, []),
    totals: jsonValue<LandedCostResult["totals"]>(row.totals, {
      baseValueMinor: 0,
      chargesTotalMinor: 0,
      allocatedMinor: 0,
      landedValueMinor: 0,
      lineCount: 0,
    }),
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
  };
}

export interface CycleLineRecord {
  sku: string;
  systemQty: number;
  countedQty: number | null;
  unitCostMinor: number;
  countedAt?: string | null;
  countedBy?: string | null;
}

export interface CountCycleRecord {
  id: string;
  seq: number;
  number: string;
  name: string;
  locationId: number;
  locationName: string;
  scheduledDate: string | null;
  status: "open" | "closed" | "cancelled";
  lines: CycleLineRecord[];
  notes: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  closedAt: string | null;
  closedBy: string | null;
}

export interface NewCycleInput {
  seq: number;
  number: string;
  name: string;
  locationId: number;
  locationName: string;
  scheduledDate: string | null;
  lines: CycleLineRecord[];
  notes: string | null;
  createdBy: string | null;
}

function mapCycle(row: Row): CountCycleRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    number: String(row.number ?? ""),
    name: String(row.name ?? ""),
    locationId: Number(row.location_id ?? 0),
    locationName: String(row.location_name ?? ""),
    scheduledDate: dateOnly(row.scheduled_date),
    status: String(row.status ?? "open") as CountCycleRecord["status"],
    lines: jsonValue<CycleLineRecord[]>(row.lines, []),
    notes: typeof row.notes === "string" ? row.notes : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    closedAt: iso(row.closed_at),
    closedBy: typeof row.closed_by === "string" ? row.closed_by : null,
  };
}

/** Batch/expiry, landed cost and count cycle store (Phase 2.2, 2.3, 2.5). */
export class InventoryDepthStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE SEQUENCE IF NOT EXISTS inventory_batch_number_seq;
      CREATE SEQUENCE IF NOT EXISTS landed_cost_number_seq;
      CREATE SEQUENCE IF NOT EXISTS stock_count_number_seq;

      CREATE TABLE IF NOT EXISTS inventory_batch (
        id             text PRIMARY KEY,
        seq            bigint NOT NULL,
        batch_code     text NOT NULL UNIQUE,
        barcode        text NOT NULL UNIQUE,
        sku            text NOT NULL,
        kind           text NOT NULL DEFAULT 'batch' CHECK (kind IN ('batch','serial')),
        mfg_date       date,
        expiry_date    date,
        quantity       numeric(14,3) NOT NULL CHECK (quantity > 0),
        supplier_code  text,
        grn_number     text,
        notes          text,
        created_by     text,
        created_at     timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS inventory_batch_sku_idx ON inventory_batch (sku, expiry_date);

      CREATE TABLE IF NOT EXISTS landed_cost (
        id           text PRIMARY KEY,
        seq          bigint NOT NULL,
        reference    text NOT NULL UNIQUE,
        purchase_id  integer NOT NULL,
        cost_date    date NOT NULL,
        charges      jsonb NOT NULL,
        lines        jsonb NOT NULL,
        totals       jsonb NOT NULL,
        created_by   text,
        created_at   timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS landed_cost_purchase_idx ON landed_cost (purchase_id, seq DESC);

      CREATE TABLE IF NOT EXISTS stock_count_cycle (
        id             text PRIMARY KEY,
        seq            bigint NOT NULL,
        number         text NOT NULL UNIQUE,
        name           text NOT NULL,
        location_id    integer NOT NULL,
        location_name  text NOT NULL,
        scheduled_date date,
        status         text NOT NULL DEFAULT 'open' CHECK (status IN ('open','closed','cancelled')),
        lines          jsonb NOT NULL,
        notes          text,
        created_by     text,
        created_at     timestamptz NOT NULL DEFAULT now(),
        updated_at     timestamptz NOT NULL DEFAULT now(),
        closed_at      timestamptz,
        closed_by      text
      );
      CREATE INDEX IF NOT EXISTS stock_count_status_idx ON stock_count_cycle (status, seq DESC);
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async nextBatchNumber(): Promise<{ seq: number; batchCode: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('inventory_batch_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, batchCode: `LOT-${String(seq).padStart(6, "0")}` };
  }

  async insertBatch(input: NewBatchInput): Promise<BatchRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO inventory_batch
         (id, seq, batch_code, barcode, sku, kind, mfg_date, expiry_date, quantity,
          supplier_code, grn_number, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::date, $9, $10, $11, $12, $13)
       RETURNING *`,
      [
        `bat_${randomUUID()}`,
        input.seq,
        input.batchCode,
        input.barcode,
        input.sku,
        input.kind,
        input.mfgDate,
        input.expiryDate,
        input.quantity,
        input.supplierCode,
        input.grnNumber,
        input.notes,
        input.createdBy,
      ],
    );
    return mapBatch(result.rows[0] as Row);
  }

  async listBatches(filter: { sku?: string; limit?: number } = {}): Promise<BatchRecord[]> {
    await this.ensureReady();
    const params: unknown[] = [];
    const where: string[] = [];
    if (filter.sku) {
      params.push(filter.sku);
      where.push(`sku = $${params.length}`);
    }
    params.push(Math.max(1, Math.min(filter.limit ?? 200, 1000)));
    const result = await this.pool.query(
      `SELECT * FROM inventory_batch
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY seq DESC LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((row) => mapBatch(row as Row));
  }

  async getBatch(idOrCode: string): Promise<BatchRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM inventory_batch WHERE id = $1 OR batch_code = $1 OR barcode = $1 LIMIT 1",
      [idOrCode],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapBatch(row) : null;
  }

  async nextLandedCostNumber(): Promise<{ seq: number; reference: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('landed_cost_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, reference: `LC-${String(seq).padStart(6, "0")}` };
  }

  async insertLandedCost(input: NewLandedCostInput): Promise<LandedCostRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO landed_cost
         (id, seq, reference, purchase_id, cost_date, charges, lines, totals, created_by)
       VALUES ($1, $2, $3, $4, $5::date, $6::jsonb, $7::jsonb, $8::jsonb, $9)
       RETURNING *`,
      [
        `lc_${randomUUID()}`,
        input.seq,
        input.reference,
        input.purchaseId,
        input.costDate,
        JSON.stringify(input.charges),
        JSON.stringify(input.lines),
        JSON.stringify(input.totals),
        input.createdBy,
      ],
    );
    return mapLandedCost(result.rows[0] as Row);
  }

  async getLandedCost(idOrRef: string): Promise<LandedCostRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM landed_cost WHERE id = $1 OR reference = $1 LIMIT 1",
      [idOrRef],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapLandedCost(row) : null;
  }

  async listLandedCosts(filter: { purchaseId?: number; limit?: number } = {}): Promise<LandedCostRecord[]> {
    await this.ensureReady();
    const params: unknown[] = [];
    const where: string[] = [];
    if (filter.purchaseId !== undefined) {
      params.push(filter.purchaseId);
      where.push(`purchase_id = $${params.length}`);
    }
    params.push(Math.max(1, Math.min(filter.limit ?? 100, 500)));
    const result = await this.pool.query(
      `SELECT * FROM landed_cost
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY seq DESC LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((row) => mapLandedCost(row as Row));
  }

  async nextCycleNumber(): Promise<{ seq: number; number: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('stock_count_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, number: `CNT-${String(seq).padStart(6, "0")}` };
  }

  async insertCycle(input: NewCycleInput): Promise<CountCycleRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO stock_count_cycle
         (id, seq, number, name, location_id, location_name, scheduled_date, lines, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7::date, $8::jsonb, $9, $10)
       RETURNING *`,
      [
        `cnt_${randomUUID()}`,
        input.seq,
        input.number,
        input.name,
        input.locationId,
        input.locationName,
        input.scheduledDate,
        JSON.stringify(input.lines),
        input.notes,
        input.createdBy,
      ],
    );
    return mapCycle(result.rows[0] as Row);
  }

  async getCycle(idOrNumber: string): Promise<CountCycleRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM stock_count_cycle WHERE id = $1 OR number = $1 LIMIT 1",
      [idOrNumber],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapCycle(row) : null;
  }

  async listCycles(filter: { status?: CountCycleRecord["status"]; limit?: number } = {}): Promise<CountCycleRecord[]> {
    await this.ensureReady();
    const params: unknown[] = [];
    const where: string[] = [];
    if (filter.status) {
      params.push(filter.status);
      where.push(`status = $${params.length}`);
    }
    params.push(Math.max(1, Math.min(filter.limit ?? 100, 500)));
    const result = await this.pool.query(
      `SELECT * FROM stock_count_cycle
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY seq DESC LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((row) => mapCycle(row as Row));
  }

  async updateCycleLines(id: string, lines: CycleLineRecord[]): Promise<CountCycleRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `UPDATE stock_count_cycle SET lines = $2::jsonb, updated_at = now()
       WHERE id = $1 AND status = 'open'
       RETURNING *`,
      [id, JSON.stringify(lines)],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapCycle(row) : null;
  }

  async closeCycle(id: string, closedBy: string | null): Promise<CountCycleRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `UPDATE stock_count_cycle SET status = 'closed', closed_at = now(), closed_by = $2, updated_at = now()
       WHERE id = $1 AND status = 'open'
       RETURNING *`,
      [id, closedBy],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapCycle(row) : null;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
