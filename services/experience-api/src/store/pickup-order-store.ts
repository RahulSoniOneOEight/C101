import pg from "pg";
import type { PickupLifecycleStatus } from "../pickup/lifecycle.js";

export type PickupOrderSeed = {
  orderGroupId: string;
  orderId: string | null;
  orderNumber: string | null;
  sellerId: string;
  buyerName: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  totalMinor: number;
  currency: string;
  pickup: Record<string, unknown> | null;
  items: Array<Record<string, unknown>>;
};

export type PickupOrder = {
  orderGroupId: string;
  orderId: string | null;
  orderNumber: string | null;
  sellerId: string;
  buyerName: string | null;
  buyerEmail: string | null;
  buyerPhone: string | null;
  totalMinor: number;
  currency: string;
  pickup: Record<string, unknown> | null;
  items: Array<Record<string, unknown>>;
  status: PickupLifecycleStatus;
  readyAt: string | null;
  otpExpiresAt: string | null;
  otpAttempts: number;
  collectedAt: string | null;
  collectedBy: string | null;
  collectionMethod: "cash" | "upi" | null;
  version: number;
  createdAt: string;
  updatedAt: string;
};

export type PickupOrderSecret = {
  status: PickupLifecycleStatus;
  otpHash: string | null;
  otpExpiresAt: string | null;
  otpAttempts: number;
};

type Row = Record<string, unknown>;

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function mapRow(row: Row): PickupOrder {
  return {
    orderGroupId: String(row.order_group_id),
    orderId: text(row.order_id),
    orderNumber: text(row.order_number),
    sellerId: String(row.seller_id),
    buyerName: text(row.buyer_name),
    buyerEmail: text(row.buyer_email),
    buyerPhone: text(row.buyer_phone),
    totalMinor: Number(row.total_minor ?? 0),
    currency: typeof row.currency === "string" ? row.currency : "INR",
    pickup: row.pickup && typeof row.pickup === "object" ? (row.pickup as Record<string, unknown>) : null,
    items: Array.isArray(row.items) ? (row.items as Array<Record<string, unknown>>) : [],
    status: row.status as PickupLifecycleStatus,
    readyAt: iso(row.ready_at),
    otpExpiresAt: iso(row.otp_expires_at),
    otpAttempts: Number(row.otp_attempts ?? 0),
    collectedAt: iso(row.collected_at),
    collectedBy: text(row.collected_by),
    collectionMethod:
      row.collection_method === "cash" || row.collection_method === "upi"
        ? row.collection_method
        : null,
    version: Number(row.version ?? 0),
    createdAt: iso(row.created_at) ?? "",
    updatedAt: iso(row.updated_at) ?? "",
  };
}

/**
 * Durable lifecycle state for pickup orders (Phase 3).
 *
 * Lives in the Experience API database next to the correlation records rather than in Medusa
 * order metadata: the seller queue, the collection OTP and the buyer-facing status all read one
 * row, and transitions are single conditional UPDATEs (no lost updates between two seller tabs).
 */
export class PickupOrderStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 5 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS pickup_order (
        order_group_id     text PRIMARY KEY,
        order_id           text,
        order_number       text,
        seller_id          text NOT NULL,
        buyer_name         text,
        buyer_email        text,
        buyer_phone        text,
        total_minor        integer NOT NULL DEFAULT 0,
        currency           text NOT NULL DEFAULT 'INR',
        pickup             jsonb,
        items              jsonb NOT NULL DEFAULT '[]'::jsonb,
        status             text NOT NULL DEFAULT 'awaiting_pickup'
                           CHECK (status IN ('awaiting_pickup','ready_for_pickup','collected','cancelled')),
        otp_hash           text,
        otp_expires_at     timestamptz,
        otp_attempts       integer NOT NULL DEFAULT 0,
        ready_at           timestamptz,
        collected_at       timestamptz,
        collected_by       text,
        collection_method  text CHECK (collection_method IN ('cash','upi')),
        version            integer NOT NULL DEFAULT 0,
        created_at         timestamptz NOT NULL DEFAULT now(),
        updated_at         timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS pickup_order_seller_idx
        ON pickup_order (seller_id, status, created_at DESC);
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  /** Insert a pickup order row from the order snapshot if it does not exist yet. */
  async ensure(seed: PickupOrderSeed): Promise<void> {
    await this.ensureReady();
    await this.pool.query(
      `INSERT INTO pickup_order
         (order_group_id, order_id, order_number, seller_id, buyer_name, buyer_email, buyer_phone,
          total_minor, currency, pickup, items)
       VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11)
       ON CONFLICT (order_group_id) DO NOTHING`,
      [
        seed.orderGroupId,
        seed.orderId,
        seed.orderNumber,
        seed.sellerId,
        seed.buyerName,
        seed.buyerEmail,
        seed.buyerPhone,
        seed.totalMinor,
        seed.currency,
        seed.pickup === null ? null : JSON.stringify(seed.pickup),
        JSON.stringify(seed.items),
      ],
    );
  }

  async get(orderGroupId: string): Promise<PickupOrder | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_order WHERE order_group_id = $1",
      [orderGroupId],
    );
    return result.rows[0] ? mapRow(result.rows[0] as Row) : null;
  }

  async getSecret(orderGroupId: string, sellerId: string): Promise<PickupOrderSecret | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT status, otp_hash, otp_expires_at, otp_attempts
         FROM pickup_order WHERE order_group_id = $1 AND seller_id = $2`,
      [orderGroupId, sellerId],
    );
    const row = result.rows[0] as Row | undefined;
    if (!row) return null;
    return {
      status: row.status as PickupLifecycleStatus,
      otpHash: text(row.otp_hash),
      otpExpiresAt: iso(row.otp_expires_at),
      otpAttempts: Number(row.otp_attempts ?? 0),
    };
  }

  async listForSeller(sellerId: string, limit = 100): Promise<PickupOrder[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      `SELECT * FROM pickup_order WHERE seller_id = $1
        ORDER BY (status = 'ready_for_pickup') DESC, created_at DESC LIMIT $2`,
      [sellerId, Math.max(1, Math.min(limit, 500))],
    );
    return result.rows.map((row) => mapRow(row as Row));
  }

  /** awaiting_pickup → ready_for_pickup, or re-issue the code while already ready. */
  async markReady(input: {
    orderGroupId: string;
    sellerId: string;
    otpHash: string;
    otpExpiresAt: string;
  }): Promise<PickupOrder | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `UPDATE pickup_order
          SET status = 'ready_for_pickup',
              otp_hash = $3,
              otp_expires_at = $4,
              otp_attempts = 0,
              ready_at = now(),
              version = version + 1,
              updated_at = now()
        WHERE order_group_id = $1
          AND seller_id = $2
          AND status IN ('awaiting_pickup','ready_for_pickup')
        RETURNING *`,
      [input.orderGroupId, input.sellerId, input.otpHash, input.otpExpiresAt],
    );
    return result.rows[0] ? mapRow(result.rows[0] as Row) : null;
  }

  async recordOtpFailure(orderGroupId: string, sellerId: string): Promise<number> {
    await this.ensureReady();
    const result = await this.pool.query(
      `UPDATE pickup_order
          SET otp_attempts = otp_attempts + 1, updated_at = now()
        WHERE order_group_id = $1 AND seller_id = $2 AND status = 'ready_for_pickup'
        RETURNING otp_attempts`,
      [orderGroupId, sellerId],
    );
    return Number((result.rows[0] as Row | undefined)?.otp_attempts ?? 0);
  }

  /** ready_for_pickup → collected. `expectedVersion` guards against a double click. */
  async markCollected(input: {
    orderGroupId: string;
    sellerId: string;
    method: "cash" | "upi";
    collectedBy: string | null;
  }): Promise<PickupOrder | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `UPDATE pickup_order
          SET status = 'collected',
              collected_at = now(),
              collected_by = $3,
              collection_method = $4,
              otp_hash = NULL,
              otp_expires_at = NULL,
              version = version + 1,
              updated_at = now()
        WHERE order_group_id = $1 AND seller_id = $2 AND status = 'ready_for_pickup'
        RETURNING *`,
      [input.orderGroupId, input.sellerId, input.collectedBy, input.method],
    );
    return result.rows[0] ? mapRow(result.rows[0] as Row) : null;
  }

  async markCancelled(orderGroupId: string, sellerId: string): Promise<PickupOrder | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      `UPDATE pickup_order
          SET status = 'cancelled', otp_hash = NULL, otp_expires_at = NULL,
              version = version + 1, updated_at = now()
        WHERE order_group_id = $1 AND seller_id = $2
          AND status IN ('awaiting_pickup','ready_for_pickup')
        RETURNING *`,
      [orderGroupId, sellerId],
    );
    return result.rows[0] ? mapRow(result.rows[0] as Row) : null;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
