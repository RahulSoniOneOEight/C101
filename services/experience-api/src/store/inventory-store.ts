import { randomUUID } from "node:crypto";
import pg from "pg";

type Row = Record<string, unknown>;

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function numberOrNull(value: unknown): number | null {
  if (value === null || value === undefined) return null;
  const number = Number(value);
  return Number.isFinite(number) ? number : null;
}

export type TransferStatus = "pending" | "in_transit" | "received" | "cancelled";

export interface StockTransferRecord {
  id: string;
  seq: number;
  reference: string;
  sku: string;
  quantity: number;
  fromLocationId: number;
  fromLocationName: string;
  toLocationId: number;
  toLocationName: string;
  transitLocationId: number | null;
  status: TransferStatus;
  notes: string | null;
  trytonOutMoveId: number | null;
  trytonInMoveId: number | null;
  error: string | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
  dispatchedAt: string | null;
  receivedAt: string | null;
}

export interface NewStockTransferInput {
  seq: number;
  reference: string;
  sku: string;
  quantity: number;
  fromLocationId: number;
  fromLocationName: string;
  toLocationId: number;
  toLocationName: string;
  transitLocationId: number | null;
  notes: string | null;
  createdBy: string | null;
}

export interface StockTransferPatch {
  status?: TransferStatus;
  transitLocationId?: number | null;
  trytonOutMoveId?: number | null;
  trytonInMoveId?: number | null;
  dispatchedAt?: string | null;
  receivedAt?: string | null;
  error?: string | null;
}

export interface ReorderLevelRecord {
  sku: string;
  reorderPoint: number;
  reorderQty: number;
  supplierCode: string | null;
  leadTimeDays: number | null;
  active: boolean;
  updatedBy: string | null;
  updatedAt: string | null;
}

export interface UpsertReorderLevelInput {
  sku: string;
  reorderPoint: number;
  reorderQty: number;
  supplierCode: string | null;
  leadTimeDays: number | null;
  active: boolean;
  updatedBy: string | null;
}

function mapTransfer(row: Row): StockTransferRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    reference: String(row.reference ?? ""),
    sku: String(row.sku ?? ""),
    quantity: Number(row.quantity ?? 0),
    fromLocationId: Number(row.from_location_id ?? 0),
    fromLocationName: String(row.from_location_name ?? ""),
    toLocationId: Number(row.to_location_id ?? 0),
    toLocationName: String(row.to_location_name ?? ""),
    transitLocationId: numberOrNull(row.transit_location_id),
    status: String(row.status ?? "pending") as TransferStatus,
    notes: typeof row.notes === "string" ? row.notes : null,
    trytonOutMoveId: numberOrNull(row.tryton_out_move_id),
    trytonInMoveId: numberOrNull(row.tryton_in_move_id),
    error: typeof row.error === "string" ? row.error : null,
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    dispatchedAt: iso(row.dispatched_at),
    receivedAt: iso(row.received_at),
  };
}

function mapReorder(row: Row): ReorderLevelRecord {
  return {
    sku: String(row.sku ?? ""),
    reorderPoint: Number(row.reorder_point ?? 0),
    reorderQty: Number(row.reorder_qty ?? 0),
    supplierCode: typeof row.supplier_code === "string" ? row.supplier_code : null,
    leadTimeDays: numberOrNull(row.lead_time_days),
    active: row.active !== false,
    updatedBy: typeof row.updated_by === "string" ? row.updated_by : null,
    updatedAt: iso(row.updated_at),
  };
}

/** Stock transfers (Phase 2.1) and reorder levels (Phase 2.4) store. */
export class InventoryStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE SEQUENCE IF NOT EXISTS stock_transfer_number_seq;

      CREATE TABLE IF NOT EXISTS stock_transfer (
        id                   text PRIMARY KEY,
        seq                  bigint NOT NULL,
        reference            text NOT NULL UNIQUE,
        sku                  text NOT NULL,
        quantity             numeric(14,3) NOT NULL CHECK (quantity > 0),
        from_location_id     integer NOT NULL,
        from_location_name   text NOT NULL,
        to_location_id       integer NOT NULL,
        to_location_name     text NOT NULL,
        transit_location_id  integer,
        status               text NOT NULL DEFAULT 'pending'
                             CHECK (status IN ('pending','in_transit','received','cancelled')),
        notes                text,
        tryton_out_move_id   bigint,
        tryton_in_move_id    bigint,
        error                text,
        created_by           text,
        created_at           timestamptz NOT NULL DEFAULT now(),
        updated_at           timestamptz NOT NULL DEFAULT now(),
        dispatched_at        timestamptz,
        received_at          timestamptz
      );
      CREATE INDEX IF NOT EXISTS stock_transfer_status_idx ON stock_transfer (status, seq DESC);
      CREATE INDEX IF NOT EXISTS stock_transfer_sku_idx ON stock_transfer (sku);

      CREATE TABLE IF NOT EXISTS inventory_reorder_level (
        sku              text PRIMARY KEY,
        reorder_point    numeric(14,3) NOT NULL CHECK (reorder_point > 0),
        reorder_qty      numeric(14,3) NOT NULL CHECK (reorder_qty > 0),
        supplier_code    text,
        lead_time_days   integer,
        active           boolean NOT NULL DEFAULT true,
        updated_by       text,
        updated_at       timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async nextTransferNumber(): Promise<{ seq: number; reference: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('stock_transfer_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, reference: `TRF-${String(seq).padStart(6, "0")}` };
  }

  async insertTransfer(input: NewStockTransferInput): Promise<StockTransferRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO stock_transfer
         (id, seq, reference, sku, quantity, from_location_id, from_location_name,
          to_location_id, to_location_name, transit_location_id, notes, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12)
       RETURNING *`,
      [
        `trf_${randomUUID()}`,
        input.seq,
        input.reference,
        input.sku,
        input.quantity,
        input.fromLocationId,
        input.fromLocationName,
        input.toLocationId,
        input.toLocationName,
        input.transitLocationId,
        input.notes,
        input.createdBy,
      ],
    );
    return mapTransfer(result.rows[0] as Row);
  }

  async getTransfer(idOrReference: string): Promise<StockTransferRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM stock_transfer WHERE id = $1 OR reference = $1 LIMIT 1",
      [idOrReference],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapTransfer(row) : null;
  }

  async listTransfers(filter: {
    status?: TransferStatus;
    sku?: string;
    limit?: number;
  } = {}): Promise<StockTransferRecord[]> {
    await this.ensureReady();
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      params.push(filter.status);
      where.push(`status = $${params.length}`);
    }
    if (filter.sku) {
      params.push(filter.sku);
      where.push(`sku = $${params.length}`);
    }
    params.push(Math.max(1, Math.min(filter.limit ?? 100, 500)));
    const result = await this.pool.query(
      `SELECT * FROM stock_transfer
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY seq DESC LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((row) => mapTransfer(row as Row));
  }

  async updateTransfer(
    id: string,
    patch: StockTransferPatch,
  ): Promise<StockTransferRecord | null> {
    await this.ensureReady();
    const columns: Record<keyof StockTransferPatch, string> = {
      status: "status",
      transitLocationId: "transit_location_id",
      trytonOutMoveId: "tryton_out_move_id",
      trytonInMoveId: "tryton_in_move_id",
      dispatchedAt: "dispatched_at",
      receivedAt: "received_at",
      error: "error",
    };
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [key, column] of Object.entries(columns) as Array<[keyof StockTransferPatch, string]>) {
      if (patch[key] === undefined) continue;
      params.push(patch[key]);
      const cast = key === "dispatchedAt" || key === "receivedAt" ? "::timestamptz" : "";
      sets.push(`${column} = $${params.length}${cast}`);
    }
    if (!sets.length) return this.getTransfer(id);
    sets.push("updated_at = now()");
    const result = await this.pool.query(
      `UPDATE stock_transfer SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      params,
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapTransfer(row) : null;
  }

  async listReorderLevels(activeOnly = false): Promise<ReorderLevelRecord[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT * FROM inventory_reorder_level
       ${activeOnly ? "WHERE active = true" : ""}
       ORDER BY sku ASC`,
    );
    return result.rows.map((row) => mapReorder(row as Row));
  }

  async getReorderLevel(sku: string): Promise<ReorderLevelRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM inventory_reorder_level WHERE sku = $1",
      [sku],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapReorder(row) : null;
  }

  async upsertReorderLevel(input: UpsertReorderLevelInput): Promise<ReorderLevelRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO inventory_reorder_level
         (sku, reorder_point, reorder_qty, supplier_code, lead_time_days, active, updated_by, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, now())
       ON CONFLICT (sku) DO UPDATE SET
         reorder_point = EXCLUDED.reorder_point,
         reorder_qty = EXCLUDED.reorder_qty,
         supplier_code = EXCLUDED.supplier_code,
         lead_time_days = EXCLUDED.lead_time_days,
         active = EXCLUDED.active,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()
       RETURNING *`,
      [
        input.sku,
        input.reorderPoint,
        input.reorderQty,
        input.supplierCode,
        input.leadTimeDays,
        input.active,
        input.updatedBy,
      ],
    );
    return mapReorder(result.rows[0] as Row);
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
