import { randomUUID } from "node:crypto";
import pg from "pg";
import type {
  QueueDocType,
  QueueStatus,
  SellerProfile,
} from "../finance/e-invoice.js";
import type { QueueActionPatch } from "../finance/e-invoice.js";

type Row = Record<string, unknown>;

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function dateOnly(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return typeof value === "string" ? value.slice(0, 10) : null;
}

function jsonObject(value: unknown): Record<string, unknown> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return parsed && typeof parsed === "object" ? (parsed as Record<string, unknown>) : {};
    } catch {
      return {};
    }
  }
  return value && typeof value === "object" ? (value as Record<string, unknown>) : {};
}

function jsonArray(value: unknown): Array<Record<string, unknown>> {
  if (typeof value === "string") {
    try {
      const parsed = JSON.parse(value);
      return Array.isArray(parsed) ? (parsed as Array<Record<string, unknown>>) : [];
    } catch {
      return [];
    }
  }
  return Array.isArray(value) ? (value as Array<Record<string, unknown>>) : [];
}

export interface QueueHistoryEntry {
  action: string;
  from: string;
  to: string;
  at: string;
  note: string | null;
  portalReference: string | null;
  by?: string | null;
}

export interface QueueEntry {
  id: string;
  period: string;
  orderRef: string;
  invoiceDate: string;
  docType: QueueDocType;
  status: QueueStatus;
  buyerGstin: string | null;
  posCode: string;
  taxableMinor: number;
  taxMinor: number;
  grossMinor: number;
  payload: Record<string, unknown>;
  portalReference: string | null;
  ackNumber: string | null;
  ackDate: string | null;
  validUntil: string | null;
  error: string | null;
  note: string | null;
  history: Array<Record<string, unknown>>;
  createdBy: string | null;
  updatedBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface NewQueueEntry {
  period: string;
  orderRef: string;
  invoiceDate: string;
  docType: QueueDocType;
  buyerGstin: string | null;
  posCode: string;
  taxableMinor: number;
  taxMinor: number;
  grossMinor: number;
  payload: Record<string, unknown>;
  createdBy: string | null;
}

function mapRow(row: Row): QueueEntry {
  return {
    id: String(row.id),
    period: String(row.period),
    orderRef: String(row.order_ref),
    invoiceDate: dateOnly(row.invoice_date) ?? "",
    docType: String(row.doc_type) as QueueDocType,
    status: String(row.status) as QueueStatus,
    buyerGstin: typeof row.buyer_gstin === "string" ? row.buyer_gstin : null,
    posCode: String(row.pos_code ?? ""),
    taxableMinor: Number(row.taxable_minor ?? 0),
    taxMinor: Number(row.tax_minor ?? 0),
    grossMinor: Number(row.gross_minor ?? 0),
    payload: jsonObject(row.payload),
    portalReference: typeof row.portal_reference === "string" ? row.portal_reference : null,
    ackNumber: typeof row.ack_number === "string" ? row.ack_number : null,
    ackDate: dateOnly(row.ack_date),
    validUntil: dateOnly(row.valid_until),
    error: typeof row.error === "string" ? row.error : null,
    note: typeof row.note === "string" ? row.note : null,
    history: jsonArray(row.history),
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    updatedBy: typeof row.updated_by === "string" ? row.updated_by : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/**
 * E-invoice / e-way bill queue store (Phase 1.2): persisted queue entries with frozen portal
 * payloads, status history, and the single-row seller profile used in payloads.
 */
export class EinvoiceStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS einvoice_queue (
        id               text PRIMARY KEY,
        period           text NOT NULL,
        order_ref        text NOT NULL,
        invoice_date     date NOT NULL,
        doc_type         text NOT NULL CHECK (doc_type IN ('einvoice','eway')),
        status           text NOT NULL CHECK (status IN ('queued','exported','uploaded','generated','failed','cancelled')),
        buyer_gstin      text,
        pos_code         text NOT NULL,
        taxable_minor    bigint NOT NULL,
        tax_minor        bigint NOT NULL,
        gross_minor      bigint NOT NULL,
        payload          jsonb NOT NULL,
        portal_reference text,
        ack_number       text,
        ack_date         date,
        valid_until      date,
        error            text,
        note             text,
        history          jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_by       text,
        updated_by       text,
        created_at       timestamptz NOT NULL DEFAULT now(),
        updated_at       timestamptz NOT NULL DEFAULT now(),
        UNIQUE (period, order_ref, doc_type)
      );
      CREATE INDEX IF NOT EXISTS einvoice_queue_period_idx ON einvoice_queue (period, doc_type, status);

      CREATE TABLE IF NOT EXISTS einvoice_seller_profile (
        id          smallint PRIMARY KEY CHECK (id = 1),
        gstin       text NOT NULL,
        legal_name  text NOT NULL,
        trade_name  text,
        address1    text NOT NULL,
        address2    text,
        city        text NOT NULL,
        pin         text NOT NULL,
        state_code  text NOT NULL,
        updated_by  text,
        updated_at  timestamptz NOT NULL DEFAULT now()
      );
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async getSellerProfile(): Promise<SellerProfile | null> {
    await this.ensureReady();
    const result = await this.pool.query("SELECT * FROM einvoice_seller_profile WHERE id = 1");
    const row = result.rows[0] as Row | undefined;
    if (!row) return null;
    return {
      gstin: String(row.gstin),
      legalName: String(row.legal_name),
      tradeName: typeof row.trade_name === "string" ? row.trade_name : null,
      address1: String(row.address1),
      address2: typeof row.address2 === "string" ? row.address2 : null,
      city: String(row.city),
      pin: String(row.pin),
      stateCode: String(row.state_code),
    };
  }

  async setSellerProfile(profile: SellerProfile, updatedBy: string | null): Promise<SellerProfile> {
    await this.ensureReady();
    await this.pool.query(
      `INSERT INTO einvoice_seller_profile
         (id, gstin, legal_name, trade_name, address1, address2, city, pin, state_code, updated_by, updated_at)
       VALUES (1, $1, $2, $3, $4, $5, $6, $7, $8, $9, now())
       ON CONFLICT (id) DO UPDATE SET
         gstin = EXCLUDED.gstin,
         legal_name = EXCLUDED.legal_name,
         trade_name = EXCLUDED.trade_name,
         address1 = EXCLUDED.address1,
         address2 = EXCLUDED.address2,
         city = EXCLUDED.city,
         pin = EXCLUDED.pin,
         state_code = EXCLUDED.state_code,
         updated_by = EXCLUDED.updated_by,
         updated_at = now()`,
      [
        profile.gstin,
        profile.legalName,
        profile.tradeName ?? null,
        profile.address1,
        profile.address2 ?? null,
        profile.city,
        profile.pin,
        profile.stateCode,
        updatedBy,
      ],
    );
    return profile;
  }

  async list(filter: {
    period?: string;
    docType?: QueueDocType;
    status?: QueueStatus;
    limit?: number;
  }): Promise<QueueEntry[]> {
    await this.ensureReady();
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.period) {
      params.push(filter.period);
      where.push(`period = $${params.length}`);
    }
    if (filter.docType) {
      params.push(filter.docType);
      where.push(`doc_type = $${params.length}`);
    }
    if (filter.status) {
      params.push(filter.status);
      where.push(`status = $${params.length}`);
    }
    params.push(Math.min(Math.max(filter.limit ?? 200, 1), 500));
    const result = await this.pool.query(
      `SELECT * FROM einvoice_queue
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY created_at DESC, id LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((row) => mapRow(row as Row));
  }

  async get(id: string): Promise<QueueEntry | null> {
    await this.ensureReady();
    const result = await this.pool.query("SELECT * FROM einvoice_queue WHERE id = $1", [id]);
    const row = result.rows[0] as Row | undefined;
    return row ? mapRow(row) : null;
  }

  async insertQueued(input: NewQueueEntry): Promise<{ entry: QueueEntry; created: boolean }> {
    await this.ensureReady();
    const id = `eiq_${randomUUID()}`;
    const inserted = await this.pool.query(
      `INSERT INTO einvoice_queue
         (id, period, order_ref, invoice_date, doc_type, status, buyer_gstin, pos_code,
          taxable_minor, tax_minor, gross_minor, payload, created_by, updated_by)
       VALUES ($1, $2, $3, $4::date, $5, 'queued', $6, $7, $8, $9, $10, $11::jsonb, $12, $12)
       ON CONFLICT (period, order_ref, doc_type) DO NOTHING
       RETURNING *`,
      [
        id,
        input.period,
        input.orderRef,
        input.invoiceDate,
        input.docType,
        input.buyerGstin,
        input.posCode,
        input.taxableMinor,
        input.taxMinor,
        input.grossMinor,
        JSON.stringify(input.payload),
        input.createdBy,
      ],
    );
    if (inserted.rows[0]) {
      return { entry: mapRow(inserted.rows[0] as Row), created: true };
    }
    const existing = await this.pool.query(
      "SELECT * FROM einvoice_queue WHERE period = $1 AND order_ref = $2 AND doc_type = $3",
      [input.period, input.orderRef, input.docType],
    );
    return { entry: mapRow(existing.rows[0] as Row), created: false };
  }

  async updateStatus(
    id: string,
    patch: QueueActionPatch,
    updatedBy: string | null,
  ): Promise<QueueEntry | null> {
    await this.ensureReady();
    const historyEntry = { ...patch.history, by: updatedBy };
    const result = await this.pool.query(
      `UPDATE einvoice_queue SET
         status = $2,
         portal_reference = COALESCE($3, portal_reference),
         ack_number = COALESCE($4, ack_number),
         ack_date = COALESCE($5::date, ack_date),
         valid_until = COALESCE($6::date, valid_until),
         error = $7,
         note = COALESCE($8, note),
         history = history || $9::jsonb,
         updated_by = $10,
         updated_at = now()
       WHERE id = $1
       RETURNING *`,
      [
        id,
        patch.status,
        patch.portalReference,
        patch.ackNumber,
        patch.ackDate,
        patch.validUntil,
        patch.error,
        patch.note,
        JSON.stringify([historyEntry]),
        updatedBy,
      ],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapRow(row) : null;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
