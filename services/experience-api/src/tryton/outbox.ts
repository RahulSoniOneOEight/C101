import type { JournalPosting, PostingResult } from "./posting.js";
import { TrytonPostingService } from "./posting.js";

export const TRYTON_OUTBOX_SCHEMA = `
CREATE TABLE IF NOT EXISTS tryton_posting_outbox (
  id bigserial PRIMARY KEY,
  reference text NOT NULL UNIQUE,
  payload jsonb NOT NULL,
  status text NOT NULL DEFAULT 'pending'
    CHECK (status IN ('pending', 'posting', 'posted', 'failed')),
  attempts integer NOT NULL DEFAULT 0,
  last_error text,
  move_id bigint,
  move_number text,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  posted_at timestamptz
);
CREATE INDEX IF NOT EXISTS tryton_posting_outbox_status_idx
  ON tryton_posting_outbox (status, id);
`;

export interface Queryable {
  query(text: string, values?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface OutboxEntry {
  id: number;
  reference: string;
  status: "pending" | "posting" | "posted" | "failed";
  attempts: number;
  lastError: string | null;
  moveId: number | null;
  moveNumber: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  postedAt?: string | null;
}

export interface OutboxCounts {
  pending: number;
  posting: number;
  posted: number;
  failed: number;
}

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function toEntry(row: Record<string, unknown>): OutboxEntry {
  return {
    id: Number(row.id),
    reference: String(row.reference),
    status: String(row.status) as OutboxEntry["status"],
    attempts: Number(row.attempts ?? 0),
    lastError: row.last_error ? String(row.last_error) : null,
    moveId: row.move_id === null || row.move_id === undefined ? null : Number(row.move_id),
    moveNumber: row.move_number ? String(row.move_number) : null,
    createdAt: iso(row.created_at),
    updatedAt: iso(row.updated_at),
    postedAt: iso(row.posted_at),
  };
}

/**
 * Durable posting queue. A journal is written once to the outbox and can be
 * retried safely because Tryton enforces the same reference via
 * account.move.bazarbee_reference.
 */
export class TrytonPostingOutbox {
  constructor(
    private readonly db: Queryable,
    private readonly service: Pick<TrytonPostingService, "postJournal">,
  ) {}

  async ensureSchema(): Promise<void> {
    await this.db.query(TRYTON_OUTBOX_SCHEMA);
  }

  async enqueue(posting: JournalPosting): Promise<OutboxEntry> {
    await this.db.query(
      `INSERT INTO tryton_posting_outbox (reference, payload)
       VALUES ($1, $2::jsonb)
       ON CONFLICT (reference) DO NOTHING`,
      [posting.reference, JSON.stringify(posting)],
    );
    const row = await this.get(posting.reference);
    if (!row) throw new Error(`Outbox entry ${posting.reference} was not created`);
    return row;
  }

  async get(reference: string): Promise<OutboxEntry | null> {
    const result = await this.db.query(
      "SELECT * FROM tryton_posting_outbox WHERE reference = $1",
      [reference],
    );
    return result.rows[0] ? toEntry(result.rows[0]) : null;
  }

  /** Retry a failed entry without changing its reference. */
  async retry(reference: string): Promise<OutboxEntry | null> {
    await this.db.query(
      `UPDATE tryton_posting_outbox
       SET status = 'pending', last_error = NULL, updated_at = now()
       WHERE reference = $1 AND status = 'failed'`,
      [reference],
    );
    return this.get(reference);
  }

  /** Operator view: newest first, optionally filtered by status (failed / pending / posted). */
  async list(options: { limit?: number; status?: OutboxEntry["status"] | null } = {}): Promise<OutboxEntry[]> {
    const limit = Math.max(1, Math.min(options.limit ?? 100, 500));
    const result = options.status
      ? await this.db.query(
          `SELECT id, reference, status, attempts, last_error, move_id, move_number,
                  created_at, updated_at, posted_at
             FROM tryton_posting_outbox
            WHERE status = $1
            ORDER BY id DESC LIMIT $2`,
          [options.status, limit],
        )
      : await this.db.query(
          `SELECT id, reference, status, attempts, last_error, move_id, move_number,
                  created_at, updated_at, posted_at
             FROM tryton_posting_outbox
            ORDER BY id DESC LIMIT $1`,
          [limit],
        );
    return result.rows.map((row) => toEntry(row));
  }

  /** List outbox entries whose reference starts with `prefix` (e.g. "CN:" or "DN:"). */
  async listByReferencePrefix(prefix: string, limit = 100): Promise<OutboxEntry[]> {
    const capped = Math.max(1, Math.min(limit, 500));
    const result = await this.db.query(
      `SELECT id, reference, status, attempts, last_error, move_id, move_number,
              created_at, updated_at, posted_at
         FROM tryton_posting_outbox
        WHERE reference LIKE $1
        ORDER BY id DESC LIMIT $2`,
      [`${prefix}%`, capped],
    );
    return result.rows.map((row) => toEntry(row));
  }

  async counts(): Promise<OutboxCounts> {
    const result = await this.db.query(
      `SELECT status, count(*)::int AS total FROM tryton_posting_outbox GROUP BY status`,
    );
    const counts: OutboxCounts = { pending: 0, posting: 0, posted: 0, failed: 0 };
    for (const row of result.rows) {
      const status = String(row.status);
      if (status in counts) counts[status as keyof OutboxCounts] = Number(row.total ?? 0);
    }
    return counts;
  }

  async postPending(limit = 10): Promise<OutboxEntry[]> {
    const result = await this.db.query(
      `SELECT id, reference, payload
       FROM tryton_posting_outbox
       WHERE status = 'pending'
       ORDER BY id
       LIMIT $1`,
      [limit],
    );
    const posted: OutboxEntry[] = [];
    for (const row of result.rows) {
      const claimed = await this.db.query(
        `UPDATE tryton_posting_outbox
         SET status = 'posting', attempts = attempts + 1, updated_at = now()
         WHERE id = $1 AND status = 'pending'
         RETURNING id`,
        [row.id],
      );
      if (!claimed.rows.length) continue;
      try {
        const payload = typeof row.payload === "string"
          ? JSON.parse(row.payload) as JournalPosting
          : row.payload as JournalPosting;
        const outcome: PostingResult = await this.service.postJournal(payload);
        await this.db.query(
          `UPDATE tryton_posting_outbox
           SET status = 'posted', move_id = $2, move_number = $3,
               last_error = NULL, posted_at = now(), updated_at = now()
           WHERE id = $1`,
          [row.id, outcome.moveId, outcome.number],
        );
      } catch (error) {
        await this.db.query(
          `UPDATE tryton_posting_outbox
           SET status = 'failed', last_error = $2, updated_at = now()
           WHERE id = $1`,
          [row.id, (error as Error).message.slice(0, 1000)],
        );
      }
      const entry = await this.get(String(row.reference));
      if (entry) posted.push(entry);
    }
    return posted;
  }
}
