import { randomUUID } from "node:crypto";
import pg from "pg";
import type { RfqLine, RfqQuoteLine, RfqQuoteView } from "../finance/rfq.js";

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

export type RfqStatus = "open" | "quoted" | "awarded" | "cancelled";

export interface RfqRecord {
  id: string;
  seq: number;
  number: string;
  title: string;
  notes: string | null;
  requiredBy: string | null;
  status: RfqStatus;
  lines: RfqLine[];
  awardedQuoteId: string | null;
  awardResult: Record<string, unknown> | null;
  createdBy: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface RfqQuoteRecord extends RfqQuoteView {
  rfqId: string;
  supplierName: string | null;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface NewRfqInput {
  seq: number;
  number: string;
  title: string;
  notes: string | null;
  requiredBy: string | null;
  lines: RfqLine[];
  createdBy: string | null;
}

export interface NewQuoteInput {
  rfqId: string;
  supplierCode: string;
  supplierName: string | null;
  leadTimeDays: number | null;
  validUntil: string | null;
  notes: string | null;
  lines: RfqQuoteLine[];
  totalMinor: number;
  createdBy: string | null;
}

function mapRfq(row: Row): RfqRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    number: String(row.rfq_number ?? ""),
    title: String(row.title ?? ""),
    notes: typeof row.notes === "string" ? row.notes : null,
    requiredBy: dateOnly(row.required_by),
    status: String(row.status) as RfqStatus,
    lines: jsonValue<RfqLine[]>(row.lines, []),
    awardedQuoteId: typeof row.awarded_quote_id === "string" ? row.awarded_quote_id : null,
    awardResult:
      row.award_result && typeof row.award_result === "object"
        ? (row.award_result as Record<string, unknown>)
        : jsonValue<Record<string, unknown> | null>(row.award_result, null),
    createdBy: typeof row.created_by === "string" ? row.created_by : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapQuote(row: Row): RfqQuoteRecord {
  return {
    id: String(row.id),
    rfqId: String(row.rfq_id),
    supplierCode: String(row.supplier_code),
    supplierName: typeof row.supplier_name === "string" ? row.supplier_name : null,
    leadTimeDays:
      row.lead_time_days === null || row.lead_time_days === undefined
        ? null
        : Number(row.lead_time_days),
    validUntil: dateOnly(row.valid_until),
    notes: typeof row.notes === "string" ? row.notes : null,
    lines: jsonValue<RfqQuoteLine[]>(row.lines, []),
    totalMinor: Number(row.total_minor ?? 0),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

/** RFQ, supplier quotes and award state (Phase 3.4), stored in the experience database. */
export class RfqStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE SEQUENCE IF NOT EXISTS rfq_number_seq;
      CREATE TABLE IF NOT EXISTS rfq (
        id                text PRIMARY KEY,
        seq               bigint NOT NULL,
        rfq_number        text NOT NULL UNIQUE,
        title             text NOT NULL,
        notes             text,
        required_by       date,
        status            text NOT NULL DEFAULT 'open'
                          CHECK (status IN ('open','quoted','awarded','cancelled')),
        lines             jsonb NOT NULL,
        awarded_quote_id  text,
        award_result      jsonb,
        created_by        text,
        created_at        timestamptz NOT NULL DEFAULT now(),
        updated_at        timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS rfq_status_idx ON rfq (status, created_at DESC);

      CREATE TABLE IF NOT EXISTS rfq_quote (
        id              text PRIMARY KEY,
        rfq_id          text NOT NULL REFERENCES rfq(id) ON DELETE CASCADE,
        supplier_code   text NOT NULL,
        supplier_name   text,
        lead_time_days  integer,
        valid_until     date,
        notes           text,
        lines           jsonb NOT NULL,
        total_minor     bigint NOT NULL,
        created_by      text,
        created_at      timestamptz NOT NULL DEFAULT now(),
        updated_at      timestamptz NOT NULL DEFAULT now(),
        UNIQUE (rfq_id, supplier_code)
      );
      CREATE INDEX IF NOT EXISTS rfq_quote_rfq_idx ON rfq_quote (rfq_id, total_minor);
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async nextNumber(): Promise<{ seq: number; number: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('rfq_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, number: `RFQ-${String(seq).padStart(6, "0")}` };
  }

  async insert(input: NewRfqInput): Promise<RfqRecord> {
    await this.ensureReady();
    const id = `rfq_${randomUUID()}`;
    const result = await this.pool.query(
      `INSERT INTO rfq (id, seq, rfq_number, title, notes, required_by, lines, created_by)
       VALUES ($1, $2, $3, $4, $5, $6::date, $7::jsonb, $8)
       RETURNING *`,
      [
        id,
        input.seq,
        input.number,
        input.title,
        input.notes,
        input.requiredBy,
        JSON.stringify(input.lines),
        input.createdBy,
      ],
    );
    return mapRfq(result.rows[0] as Row);
  }

  async list(status?: RfqStatus | null, limit = 100): Promise<RfqRecord[]> {
    await this.ensureReady();
    const capped = Math.max(1, Math.min(limit, 500));
    const result = status
      ? await this.pool.query(
          "SELECT * FROM rfq WHERE status = $1 ORDER BY seq DESC LIMIT $2",
          [status, capped],
        )
      : await this.pool.query("SELECT * FROM rfq ORDER BY seq DESC LIMIT $1", [capped]);
    return result.rows.map((row) => mapRfq(row as Row));
  }

  /** Find an RFQ by id or by human number (RFQ-000001). */
  async get(idOrNumber: string): Promise<RfqRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM rfq WHERE id = $1 OR rfq_number = $1 LIMIT 1",
      [idOrNumber],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapRfq(row) : null;
  }

  /** Insert or replace a supplier's quote for an RFQ; moves an open RFQ to `quoted`. */
  async upsertQuote(
    input: NewQuoteInput,
  ): Promise<{ quote: RfqQuoteRecord; created: boolean }> {
    await this.ensureReady();
    const existing = await this.pool.query(
      "SELECT * FROM rfq_quote WHERE rfq_id = $1 AND supplier_code = $2",
      [input.rfqId, input.supplierCode],
    );
    let row: Row;
    let created: boolean;
    if (existing.rows[0]) {
      const result = await this.pool.query(
        `UPDATE rfq_quote SET
           supplier_name = $2,
           lead_time_days = $3,
           valid_until = $4::date,
           notes = $5,
           lines = $6::jsonb,
           total_minor = $7,
           updated_at = now()
         WHERE id = $1
         RETURNING *`,
        [
          (existing.rows[0] as Row).id,
          input.supplierName,
          input.leadTimeDays,
          input.validUntil,
          input.notes,
          JSON.stringify(input.lines),
          input.totalMinor,
        ],
      );
      row = result.rows[0] as Row;
      created = false;
    } else {
      const result = await this.pool.query(
        `INSERT INTO rfq_quote
           (id, rfq_id, supplier_code, supplier_name, lead_time_days, valid_until, notes, lines, total_minor, created_by)
         VALUES ($1, $2, $3, $4, $5, $6::date, $7, $8::jsonb, $9, $10)
         RETURNING *`,
        [
          `rfqq_${randomUUID()}`,
          input.rfqId,
          input.supplierCode,
          input.supplierName,
          input.leadTimeDays,
          input.validUntil,
          input.notes,
          JSON.stringify(input.lines),
          input.totalMinor,
          input.createdBy,
        ],
      );
      row = result.rows[0] as Row;
      created = true;
    }
    await this.pool.query(
      `UPDATE rfq SET status = 'quoted', updated_at = now()
       WHERE id = $1 AND status = 'open'`,
      [input.rfqId],
    );
    return { quote: mapQuote(row), created };
  }

  async listQuotes(rfqId: string): Promise<RfqQuoteRecord[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM rfq_quote WHERE rfq_id = $1 ORDER BY total_minor ASC, supplier_code ASC",
      [rfqId],
    );
    return result.rows.map((row) => mapQuote(row as Row));
  }

  async getQuote(id: string): Promise<RfqQuoteRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query("SELECT * FROM rfq_quote WHERE id = $1", [id]);
    const row = result.rows[0] as Row | undefined;
    return row ? mapQuote(row) : null;
  }

  /** Mark an open/quoted RFQ awarded; returns null if it is no longer awardable. */
  async award(
    rfqId: string,
    quoteId: string,
    awardResult: Record<string, unknown>,
  ): Promise<RfqRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `UPDATE rfq SET
         status = 'awarded',
         awarded_quote_id = $2,
         award_result = $3::jsonb,
         updated_at = now()
       WHERE id = $1 AND status IN ('open', 'quoted')
       RETURNING *`,
      [rfqId, quoteId, JSON.stringify(awardResult)],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapRfq(row) : null;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
