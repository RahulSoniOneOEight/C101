import { randomUUID } from "node:crypto";
import pg from "pg";

type Row = Record<string, unknown>;

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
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

export type VoucherKind = "journal" | "credit_note" | "debit_note";
export type VoucherStatus = "pending_approval" | "approved" | "rejected" | "posted" | "failed";

export interface VoucherRecord {
  id: string;
  seq: number;
  number: string;
  kind: VoucherKind;
  status: VoucherStatus;
  postingReference: string;
  payload: Record<string, unknown>;
  summary: Record<string, unknown>;
  requestedBy: string;
  requestedAt: string | null;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNote: string | null;
  postedAt: string | null;
  outboxReference: string | null;
  moveId: number | null;
  moveNumber: string | null;
  lastError: string | null;
  history: Array<Record<string, unknown>>;
  attachmentCount: number;
  createdAt: string | null;
  updatedAt: string | null;
}

export interface NewVoucherInput {
  seq: number;
  number: string;
  kind: VoucherKind;
  postingReference: string;
  payload: Record<string, unknown>;
  summary: Record<string, unknown>;
  requestedBy: string;
  history: Array<Record<string, unknown>>;
}

export interface VoucherPatch {
  status?: VoucherStatus;
  decidedBy?: string | null;
  decidedAt?: string | null;
  decisionNote?: string | null;
  postedAt?: string | null;
  outboxReference?: string | null;
  moveId?: number | null;
  moveNumber?: string | null;
  lastError?: string | null;
  historyEntry?: Record<string, unknown>;
}

export interface AttachmentRecord {
  id: string;
  voucherId: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  sha256: string;
  uploadedBy: string | null;
  createdAt: string | null;
}

export interface AttachmentWithData extends AttachmentRecord {
  data: Buffer;
}

function mapVoucher(row: Row): VoucherRecord {
  return {
    id: String(row.id),
    seq: Number(row.seq ?? 0),
    number: String(row.number ?? ""),
    kind: String(row.kind ?? "journal") as VoucherKind,
    status: String(row.status ?? "pending_approval") as VoucherStatus,
    postingReference: String(row.posting_reference ?? ""),
    payload: jsonObject(row.payload),
    summary: jsonObject(row.summary),
    requestedBy: String(row.requested_by ?? ""),
    requestedAt: iso(row.requested_at),
    decidedBy: typeof row.decided_by === "string" ? row.decided_by : null,
    decidedAt: iso(row.decided_at),
    decisionNote: typeof row.decision_note === "string" ? row.decision_note : null,
    postedAt: iso(row.posted_at),
    outboxReference: typeof row.outbox_reference === "string" ? row.outbox_reference : null,
    moveId: row.move_id === null || row.move_id === undefined ? null : Number(row.move_id),
    moveNumber: typeof row.move_number === "string" ? row.move_number : null,
    lastError: typeof row.last_error === "string" ? row.last_error : null,
    history: jsonArray(row.history),
    attachmentCount: Number(row.attachment_count ?? 0),
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
  };
}

function mapAttachment(row: Row): AttachmentRecord {
  return {
    id: String(row.id),
    voucherId: String(row.voucher_id ?? ""),
    filename: String(row.filename ?? ""),
    contentType: String(row.content_type ?? ""),
    sizeBytes: Number(row.size_bytes ?? 0),
    sha256: String(row.sha256 ?? ""),
    uploadedBy: typeof row.uploaded_by === "string" ? row.uploaded_by : null,
    createdAt: iso(row.created_at),
  };
}

/** Journal voucher workflow store: requests, approvals, history and binary attachments. */
export class FinanceVoucherStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE SEQUENCE IF NOT EXISTS finance_voucher_number_seq;

      CREATE TABLE IF NOT EXISTS finance_voucher (
        id                text PRIMARY KEY,
        seq               bigint NOT NULL,
        number            text NOT NULL UNIQUE,
        kind              text NOT NULL CHECK (kind IN ('journal','credit_note','debit_note')),
        status            text NOT NULL DEFAULT 'pending_approval'
                          CHECK (status IN ('pending_approval','approved','rejected','posted','failed')),
        posting_reference text NOT NULL UNIQUE,
        payload           jsonb NOT NULL,
        summary           jsonb NOT NULL,
        requested_by      text NOT NULL,
        requested_at      timestamptz NOT NULL DEFAULT now(),
        decided_by        text,
        decided_at        timestamptz,
        decision_note     text,
        posted_at         timestamptz,
        outbox_reference  text,
        move_id           bigint,
        move_number       text,
        last_error        text,
        history           jsonb NOT NULL DEFAULT '[]'::jsonb,
        created_at        timestamptz NOT NULL DEFAULT now(),
        updated_at        timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS finance_voucher_status_idx ON finance_voucher (status, seq DESC);

      CREATE TABLE IF NOT EXISTS finance_voucher_attachment (
        id            text PRIMARY KEY,
        voucher_id    text NOT NULL REFERENCES finance_voucher(id) ON DELETE CASCADE,
        filename      text NOT NULL,
        content_type  text NOT NULL,
        size_bytes    integer NOT NULL,
        sha256        text NOT NULL,
        data          bytea NOT NULL,
        uploaded_by   text,
        created_at    timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS finance_voucher_attachment_voucher_idx
        ON finance_voucher_attachment (voucher_id, created_at);
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async nextNumber(): Promise<{ seq: number; number: string }> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT nextval('finance_voucher_number_seq') AS seq",
    );
    const seq = Number((result.rows[0] as Row).seq);
    return { seq, number: `VCH-${String(seq).padStart(6, "0")}` };
  }

  async insert(input: NewVoucherInput): Promise<VoucherRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO finance_voucher
         (id, seq, number, kind, posting_reference, payload, summary, requested_by, history)
       VALUES ($1, $2, $3, $4, $5, $6::jsonb, $7::jsonb, $8, $9::jsonb)
       RETURNING *, 0 AS attachment_count`,
      [
        `vch_${randomUUID()}`,
        input.seq,
        input.number,
        input.kind,
        input.postingReference,
        JSON.stringify(input.payload),
        JSON.stringify(input.summary),
        input.requestedBy,
        JSON.stringify(input.history),
      ],
    );
    return mapVoucher(result.rows[0] as Row);
  }

  async get(idOrNumber: string): Promise<VoucherRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT v.*, (SELECT count(*) FROM finance_voucher_attachment a WHERE a.voucher_id = v.id)::int AS attachment_count
       FROM finance_voucher v
       WHERE v.id = $1 OR v.number = $1 OR v.posting_reference = $1
       LIMIT 1`,
      [idOrNumber],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapVoucher(row) : null;
  }

  async findByPostingReference(reference: string): Promise<VoucherRecord | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT v.*, (SELECT count(*) FROM finance_voucher_attachment a WHERE a.voucher_id = v.id)::int AS attachment_count
       FROM finance_voucher v WHERE v.posting_reference = $1 LIMIT 1`,
      [reference],
    );
    const row = result.rows[0] as Row | undefined;
    return row ? mapVoucher(row) : null;
  }

  async list(filter: {
    status?: VoucherStatus;
    kind?: VoucherKind;
    limit?: number;
  } = {}): Promise<VoucherRecord[]> {
    await this.ensureReady();
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter.status) {
      params.push(filter.status);
      where.push(`v.status = $${params.length}`);
    }
    if (filter.kind) {
      params.push(filter.kind);
      where.push(`v.kind = $${params.length}`);
    }
    params.push(Math.max(1, Math.min(filter.limit ?? 100, 500)));
    const result = await this.pool.query(
      `SELECT v.*, (SELECT count(*) FROM finance_voucher_attachment a WHERE a.voucher_id = v.id)::int AS attachment_count
       FROM finance_voucher v
       ${where.length ? `WHERE ${where.join(" AND ")}` : ""}
       ORDER BY v.seq DESC LIMIT $${params.length}`,
      params,
    );
    return result.rows.map((row) => mapVoucher(row as Row));
  }

  async update(id: string, patch: VoucherPatch): Promise<VoucherRecord | null> {
    await this.ensureReady();
    const columns: Record<Exclude<keyof VoucherPatch, "historyEntry">, string> = {
      status: "status",
      decidedBy: "decided_by",
      decidedAt: "decided_at",
      decisionNote: "decision_note",
      postedAt: "posted_at",
      outboxReference: "outbox_reference",
      moveId: "move_id",
      moveNumber: "move_number",
      lastError: "last_error",
    };
    const sets: string[] = [];
    const params: unknown[] = [id];
    for (const [key, column] of Object.entries(columns) as Array<
      [Exclude<keyof VoucherPatch, "historyEntry">, string]
    >) {
      if (patch[key] === undefined) continue;
      params.push(patch[key]);
      const cast = key === "decidedAt" || key === "postedAt" ? "::timestamptz" : "";
      sets.push(`${column} = $${params.length}${cast}`);
    }
    if (patch.historyEntry !== undefined) {
      params.push(JSON.stringify([patch.historyEntry]));
      sets.push(`history = history || $${params.length}::jsonb`);
    }
    if (!sets.length) return this.get(id);
    sets.push("updated_at = now()");
    const result = await this.pool.query(
      `UPDATE finance_voucher SET ${sets.join(", ")} WHERE id = $1 RETURNING *`,
      params,
    );
    const row = result.rows[0] as Row | undefined;
    if (!row) return null;
    return this.get(String(row.id));
  }

  async insertAttachment(input: {
    voucherId: string;
    filename: string;
    contentType: string;
    sizeBytes: number;
    sha256: string;
    data: Buffer;
    uploadedBy: string | null;
  }): Promise<AttachmentRecord> {
    await this.ensureReady();
    const result = await this.pool.query(
      `INSERT INTO finance_voucher_attachment
         (id, voucher_id, filename, content_type, size_bytes, sha256, data, uploaded_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
       RETURNING id, voucher_id, filename, content_type, size_bytes, sha256, uploaded_by, created_at`,
      [
        `att_${randomUUID()}`,
        input.voucherId,
        input.filename,
        input.contentType,
        input.sizeBytes,
        input.sha256,
        input.data,
        input.uploadedBy,
      ],
    );
    return mapAttachment(result.rows[0] as Row);
  }

  async listAttachments(voucherId: string): Promise<AttachmentRecord[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT id, voucher_id, filename, content_type, size_bytes, sha256, uploaded_by, created_at
       FROM finance_voucher_attachment WHERE voucher_id = $1 ORDER BY created_at ASC`,
      [voucherId],
    );
    return result.rows.map((row) => mapAttachment(row as Row));
  }

  async getAttachment(voucherId: string, attachmentId: string): Promise<AttachmentWithData | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT id, voucher_id, filename, content_type, size_bytes, sha256, uploaded_by, created_at, data
       FROM finance_voucher_attachment WHERE voucher_id = $1 AND id = $2 LIMIT 1`,
      [voucherId, attachmentId],
    );
    const row = result.rows[0] as Row | undefined;
    if (!row) return null;
    const data = row.data instanceof Uint8Array ? Buffer.from(row.data) : Buffer.from(String(row.data ?? ""));
    return { ...mapAttachment(row), data };
  }

  async deleteAttachment(voucherId: string, attachmentId: string): Promise<boolean> {
    await this.ensureReady();
    const result = await this.pool.query(
      "DELETE FROM finance_voucher_attachment WHERE voucher_id = $1 AND id = $2",
      [voucherId, attachmentId],
    );
    return (result as { rowCount?: number | null }).rowCount !== 0;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
