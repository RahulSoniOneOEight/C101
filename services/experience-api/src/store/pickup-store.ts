import { randomUUID } from "node:crypto";
import pg from "pg";
import { samePickupLocation } from "./pickup-location.js";

export type PickupPoint = {
  id: string;
  seller_id: string;
  code: string;
  name: string;
  address_1: string;
  address_2: string | null;
  city: string;
  state: string;
  pincode: string;
  phone: string | null;
  hours: string;
  active: boolean;
  /** `ops` = pickup coverage register; `studio` = Product Studio replacement point. */
  origin?: "ops" | "studio";
  created_at: string;
  updated_at: string;
};

export type StudioPickupPointInput = {
  sellerId: string;
  idempotencyKey: string;
  name: string;
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  pincode: string;
  phone: string | null;
  hours: string;
  createdBy?: string | null;
};

export type PickupCoverage = {
  id: string;
  seller_id: string;
  /** null means the seller+pincode (or seller global) default. */
  sku: string | null;
  /** null means the seller global default. */
  customer_pincode: string | null;
  pickup_point_id: string;
  active: boolean;
  batch_id: string | null;
};

export type PickupPointInput = {
  sellerId: string;
  sellerCode: string;
  code: string;
  name: string;
  address1: string;
  address2: string | null;
  city: string;
  state: string;
  pincode: string;
  phone: string | null;
  hours: string;
  active: boolean;
};

export type PickupCoverageInput = {
  sellerId: string;
  sellerCode: string;
  sku: string | null;
  customerPincode: string | null;
  pointCode: string;
  active: boolean;
};

export type PickupImportPlan = {
  points: PickupPointInput[];
  coverage: PickupCoverageInput[];
  sellers: string[];
};

export type PickupImportError = {
  line: number;
  column: string;
  value: string;
  message: string;
};

export type PickupImportPreview = {
  sellers: string[];
  points: number;
  coverage: number;
  pointsToUpsert: number;
  coverageToUpsert: number;
  coverageToRemove: number;
  warnings: string[];
  errors: PickupImportError[];
};

export type PickupImportBatch = {
  id: string;
  filename: string | null;
  sha256: string | null;
  mode: "replace" | "merge";
  status: "preview" | "committed" | "failed" | "rolled_back";
  sellers: string[];
  rows_total: number;
  rows_valid: number;
  rows_error: number;
  points_upserted: number;
  coverage_upserted: number;
  coverage_removed: number;
  uploaded_by: string | null;
  uploaded_at: string;
  committed_at: string | null;
  metadata: Record<string, unknown> | null;
};

export type PickupResolution =
  | {
      eligible: true;
      point: PickupPoint;
      source: "exact" | "pincode_default" | "seller_default";
      /** Upload batch that created the winning coverage row, when it has one. */
      batch_id: string | null;
    }
  | {
      eligible: false;
      reason:
        | "no_coverage"
        | "inactive"
        | "mixed_points"
        | "seller_missing"
        | "pincode_missing";
      message: string;
    };

const SNAPSHOT_OPERATION = "snapshot";

function minorId(prefix: string): string {
  return `${prefix}_${randomUUID().replace(/-/g, "")}`;
}

function text(value: unknown): string {
  return typeof value === "string" ? value : "";
}

function nullableText(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function bool(value: unknown): boolean {
  return value === true;
}

function timestamp(value: unknown): string {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : "";
}

function normalizePoint(row: Record<string, unknown>): PickupPoint {
  return {
    id: text(row.id),
    seller_id: text(row.seller_id),
    code: text(row.code),
    name: text(row.name),
    address_1: text(row.address_1),
    address_2: nullableText(row.address_2),
    city: text(row.city),
    state: text(row.state),
    pincode: text(row.pincode),
    phone: nullableText(row.phone),
    hours: text(row.hours),
    active: bool(row.active),
    origin: row.origin === "studio" ? "studio" : "ops",
    created_at: timestamp(row.created_at),
    updated_at: timestamp(row.updated_at),
  };
}

function normalizeCoverage(row: Record<string, unknown>): PickupCoverage {
  return {
    id: text(row.id),
    seller_id: text(row.seller_id),
    sku: nullableText(row.sku),
    customer_pincode: nullableText(row.customer_pincode),
    pickup_point_id: text(row.pickup_point_id),
    active: bool(row.active),
    batch_id: nullableText(row.batch_id),
  };
}

function normalizeBatch(row: Record<string, unknown>): PickupImportBatch {
  return {
    id: text(row.id),
    filename: nullableText(row.filename),
    sha256: nullableText(row.sha256),
    mode: row.mode === "merge" ? "merge" : "replace",
    status:
      row.status === "committed" ||
      row.status === "failed" ||
      row.status === "rolled_back"
        ? row.status
        : "preview",
    sellers: Array.isArray(row.sellers)
      ? row.sellers.filter((value): value is string => typeof value === "string")
      : [],
    rows_total: Number(row.rows_total ?? 0),
    rows_valid: Number(row.rows_valid ?? 0),
    rows_error: Number(row.rows_error ?? 0),
    points_upserted: Number(row.points_upserted ?? 0),
    coverage_upserted: Number(row.coverage_upserted ?? 0),
    coverage_removed: Number(row.coverage_removed ?? 0),
    uploaded_by: nullableText(row.uploaded_by),
    uploaded_at: timestamp(row.uploaded_at),
    committed_at: row.committed_at ? timestamp(row.committed_at) : null,
    metadata:
      row.metadata && typeof row.metadata === "object" && !Array.isArray(row.metadata)
        ? (row.metadata as Record<string, unknown>)
        : null,
  };
}

export class PickupStore {
  private pool: pg.Pool;
  private ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 5 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS pickup_point (
        id            text PRIMARY KEY,
        seller_id     text NOT NULL,
        code          text NOT NULL,
        name          text NOT NULL,
        address_1     text NOT NULL,
        address_2     text,
        city          text NOT NULL,
        state         text NOT NULL,
        pincode       text NOT NULL CHECK (pincode ~ '^[0-9]{6}$'),
        phone         text,
        hours         text NOT NULL,
        active        boolean NOT NULL DEFAULT true,
        created_at    timestamptz NOT NULL DEFAULT now(),
        updated_at    timestamptz NOT NULL DEFAULT now(),
        UNIQUE (seller_id, code)
      );
      CREATE INDEX IF NOT EXISTS pickup_point_seller_idx
        ON pickup_point (seller_id, pincode);

      -- Additive, idempotent columns for Product Studio replacement points.
      ALTER TABLE pickup_point ADD COLUMN IF NOT EXISTS origin text NOT NULL DEFAULT 'ops';
      ALTER TABLE pickup_point ADD COLUMN IF NOT EXISTS idempotency_key text;
      ALTER TABLE pickup_point ADD COLUMN IF NOT EXISTS created_by text;
      CREATE UNIQUE INDEX IF NOT EXISTS pickup_point_studio_idem_uidx
        ON pickup_point (seller_id, idempotency_key)
        WHERE idempotency_key IS NOT NULL;

      CREATE TABLE IF NOT EXISTS pickup_coverage (
        id                text PRIMARY KEY,
        seller_id         text NOT NULL,
        sku               text,
        customer_pincode  text,
        pickup_point_id   text NOT NULL REFERENCES pickup_point(id),
        active            boolean NOT NULL DEFAULT true,
        batch_id          text,
        created_at        timestamptz NOT NULL DEFAULT now(),
        updated_at        timestamptz NOT NULL DEFAULT now()
      );
      CREATE UNIQUE INDEX IF NOT EXISTS pickup_coverage_exact_uidx
        ON pickup_coverage (seller_id, sku, customer_pincode)
        WHERE sku IS NOT NULL AND customer_pincode IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS pickup_coverage_pincode_default_uidx
        ON pickup_coverage (seller_id, customer_pincode)
        WHERE sku IS NULL AND customer_pincode IS NOT NULL;
      CREATE UNIQUE INDEX IF NOT EXISTS pickup_coverage_seller_default_uidx
        ON pickup_coverage (seller_id)
        WHERE sku IS NULL AND customer_pincode IS NULL;
      CREATE INDEX IF NOT EXISTS pickup_coverage_lookup_idx
        ON pickup_coverage (seller_id, customer_pincode);

      CREATE TABLE IF NOT EXISTS pickup_upload_batch (
        id                text PRIMARY KEY,
        filename          text,
        sha256            text,
        mode              text NOT NULL CHECK (mode IN ('replace','merge')),
        status            text NOT NULL CHECK (status IN ('preview','committed','failed','rolled_back')),
        sellers           text[] NOT NULL DEFAULT '{}',
        rows_total        integer NOT NULL DEFAULT 0,
        rows_valid        integer NOT NULL DEFAULT 0,
        rows_error        integer NOT NULL DEFAULT 0,
        points_upserted   integer NOT NULL DEFAULT 0,
        coverage_upserted integer NOT NULL DEFAULT 0,
        coverage_removed  integer NOT NULL DEFAULT 0,
        uploaded_by       text,
        uploaded_at       timestamptz NOT NULL DEFAULT now(),
        committed_at      timestamptz,
        metadata          jsonb
      );

      CREATE TABLE IF NOT EXISTS pickup_upload_error (
        id          text PRIMARY KEY,
        batch_id    text NOT NULL REFERENCES pickup_upload_batch(id) ON DELETE CASCADE,
        line        integer NOT NULL,
        column_name text,
        value       text,
        message     text NOT NULL
      );

      CREATE TABLE IF NOT EXISTS pickup_coverage_history (
        id               text PRIMARY KEY,
        batch_id         text NOT NULL,
        operation        text NOT NULL,
        seller_id        text NOT NULL,
        sku              text,
        customer_pincode text,
        pickup_point_id  text,
        active           boolean,
        created_at       timestamptz NOT NULL DEFAULT now()
      );
      CREATE INDEX IF NOT EXISTS pickup_coverage_history_batch_idx
        ON pickup_coverage_history (batch_id);
    `);
  }

  private async ensureReady(): Promise<void> {
    await this.ready;
  }

  async listPoints(): Promise<PickupPoint[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_point ORDER BY seller_id, code",
    );
    return result.rows.map((row) => normalizePoint(row as Record<string, unknown>));
  }

  async getPointById(id: string): Promise<PickupPoint | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_point WHERE id = $1",
      [id],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row ? normalizePoint(row) : null;
  }

  async listPointsForSeller(sellerId: string): Promise<PickupPoint[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_point WHERE seller_id = $1 ORDER BY active DESC, code",
      [sellerId],
    );
    return result.rows.map((row) => normalizePoint(row as Record<string, unknown>));
  }

  /**
   * Create a new seller-scoped pickup point for Product Studio / CSV address edits.
   *
   * Idempotent per (seller_id, idempotency_key): the key is derived from location
   * identity (address, city, state, pincode), not name/phone/hours. A retry or
   * concurrent request for the same seller location returns the existing active
   * point. Inactive points are never reused or reactivated: the inactive row's key
   * is retired and a distinct active seller-scoped point is created instead. A
   * different location for the same key is a conflict. Never edits a shared
   * ops-imported point in place.
   */
  async createStudioPoint(
    input: StudioPickupPointInput,
  ): Promise<{ point: PickupPoint; created: boolean }> {
    await this.ensureReady();
    const client = await this.pool.connect();
    const sameLocation = (row: Record<string, unknown>): boolean =>
      samePickupLocation(
        {
          address_1: text(row.address_1),
          address_2: nullableText(row.address_2),
          city: text(row.city),
          state: text(row.state),
          pincode: text(row.pincode),
        },
        {
          address_1: input.address1,
          address_2: input.address2,
          city: input.city,
          state: input.state,
          pincode: input.pincode,
        },
      );
    const conflict = () =>
      Object.assign(
        new Error(
          "This pickup point request was already used with different address details.",
        ),
        { code: "pickup-point-conflict" },
      );
    const retireInactiveKey = async (row: Record<string, unknown>) => {
      await client.query(
        `UPDATE pickup_point
            SET idempotency_key = NULL
          WHERE id = $1`,
        [row.id],
      );
    };
    try {
      await client.query("BEGIN");
      const existing = await client.query(
        `SELECT * FROM pickup_point
          WHERE seller_id = $1 AND idempotency_key = $2
          FOR UPDATE`,
        [input.sellerId, input.idempotencyKey],
      );
      const existingRow = existing.rows[0] as Record<string, unknown> | undefined;
      if (existingRow) {
        if (!sameLocation(existingRow)) throw conflict();
        if (existingRow.active === true) {
          await client.query("COMMIT");
          return { point: normalizePoint(existingRow), created: false };
        }
        // Leave the inactive point untouched (never reactivate or overwrite it)
        // and free the location key for a distinct active seller-scoped point.
        await retireInactiveKey(existingRow);
      }

      let inserted: Record<string, unknown> | undefined;
      for (let attempt = 0; attempt < 5 && !inserted; attempt += 1) {
        const id = minorId("pp");
        const code = `studio-${randomUUID().replace(/-/g, "").slice(0, 10)}`;
        // ON CONFLICT DO NOTHING covers both the idempotency key (concurrent
        // retry after our initial SELECT missed an uncommitted row) and the
        // vanishingly unlikely generated-code collision, without aborting the
        // transaction.
        const result = await client.query(
          `INSERT INTO pickup_point
             (id, seller_id, code, name, address_1, address_2, city, state,
              pincode, phone, hours, active, origin, idempotency_key, created_by)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,true,'studio',$12,$13)
           ON CONFLICT DO NOTHING
           RETURNING *`,
          [
            id,
            input.sellerId,
            code,
            input.name,
            input.address1,
            input.address2,
            input.city,
            input.state,
            input.pincode,
            input.phone,
            input.hours,
            input.idempotencyKey,
            input.createdBy ?? null,
          ],
        );
        inserted = result.rows[0] as Record<string, unknown> | undefined;
        if (inserted) break;
        // A concurrent retry may have committed the idempotency key while our
        // insert waited; re-read it. Otherwise the generated code collided and
        // the loop retries with a fresh code.
        const raced = await client.query(
          `SELECT * FROM pickup_point
            WHERE seller_id = $1 AND idempotency_key = $2 AND idempotency_key IS NOT NULL`,
          [input.sellerId, input.idempotencyKey],
        );
        const racedRow = raced.rows[0] as Record<string, unknown> | undefined;
        if (racedRow) {
          if (!sameLocation(racedRow)) throw conflict();
          if (racedRow.active === true) {
            await client.query("COMMIT");
            return { point: normalizePoint(racedRow), created: false };
          }
          await retireInactiveKey(racedRow);
        }
      }
      if (!inserted) {
        throw new Error("Pickup point code could not be generated.");
      }
      await client.query("COMMIT");
      return { point: normalizePoint(inserted), created: true };
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async listCoverage(): Promise<PickupCoverage[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_coverage ORDER BY seller_id, customer_pincode NULLS LAST, sku NULLS LAST",
    );
    return result.rows.map((row) =>
      normalizeCoverage(row as Record<string, unknown>),
    );
  }

  async listCoverageForSeller(sellerId: string): Promise<PickupCoverage[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_coverage WHERE seller_id = $1 ORDER BY customer_pincode NULLS LAST, sku NULLS LAST",
      [sellerId],
    );
    return result.rows.map((row) =>
      normalizeCoverage(row as Record<string, unknown>),
    );
  }

  async listBatches(limit = 50): Promise<PickupImportBatch[]> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_upload_batch ORDER BY uploaded_at DESC LIMIT $1",
      [Math.max(1, Math.min(limit, 200))],
    );
    return result.rows.map((row) =>
      normalizeBatch(row as Record<string, unknown>),
    );
  }

  async getBatch(batchId: string): Promise<PickupImportBatch | null> {
    await this.ensureReady();
    const result = await this.pool.query(
      "SELECT * FROM pickup_upload_batch WHERE id = $1",
      [batchId],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row ? normalizeBatch(row) : null;
  }

  async preview(
    plan: PickupImportPlan,
    mode: "replace" | "merge",
  ): Promise<PickupImportPreview> {
    await this.ensureReady();
    const [points, coverage] = await Promise.all([
      this.listPoints(),
      this.listCoverage(),
    ]);
    const sellerSet = new Set(plan.sellers);
    const existingCoverage = coverage.filter((row) =>
      sellerSet.has(row.seller_id),
    );
    const existingPoints = new Map(
      points
        .filter((point) => sellerSet.has(point.seller_id))
        .map((point) => [`${point.seller_id}|${point.code}`, point]),
    );

    const planCoverageKeys = new Set(
      plan.coverage.map((row) =>
        `${row.sellerId}|${row.sku ?? "*"}|${row.customerPincode ?? "*"}`,
      ),
    );
    const coverageToRemove =
      mode === "replace" && plan.coverage.length > 0
        ? existingCoverage.filter(
            (row) =>
              !planCoverageKeys.has(
                `${row.seller_id}|${row.sku ?? "*"}|${row.customer_pincode ?? "*"}`,
              ),
          ).length
        : 0;

    const warnings: string[] = [];
    const pointBySellerPincode = new Map<string, Set<string>>();
    for (const row of plan.coverage) {
      if (row.customerPincode === null) continue;
      const key = `${row.sellerId}|${row.customerPincode}`;
      const set = pointBySellerPincode.get(key) ?? new Set<string>();
      set.add(row.pointCode);
      pointBySellerPincode.set(key, set);
    }
    for (const [key, options] of pointBySellerPincode) {
      if (options.size > 1) {
        const [sellerId, pincode] = key.split("|");
        warnings.push(
          `Seller ${sellerId} has ${options.size} pickup points for customer pincode ${pincode}. A multi-SKU cart may resolve to different points and will stay delivery-only.`,
        );
      }
    }

    return {
      sellers: plan.sellers,
      points: plan.points.length,
      coverage: plan.coverage.length,
      pointsToUpsert: plan.points.filter((point) => {
        const existing = existingPoints.get(`${point.sellerId}|${point.code}`);
        return (
          !existing ||
          existing.name !== point.name ||
          existing.address_1 !== point.address1 ||
          existing.address_2 !== point.address2 ||
          existing.city !== point.city ||
          existing.state !== point.state ||
          existing.pincode !== point.pincode ||
          existing.phone !== point.phone ||
          existing.hours !== point.hours ||
          existing.active !== point.active
        );
      }).length,
      coverageToUpsert: plan.coverage.length,
      coverageToRemove,
      warnings,
      errors: [],
    };
  }

  async commit(input: {
    plan: PickupImportPlan;
    mode: "replace" | "merge";
    filename?: string | null;
    sha256?: string | null;
    uploadedBy?: string | null;
    rowsTotal: number;
    rowsError: number;
  }): Promise<PickupImportBatch> {
    await this.ensureReady();
    const batchId = minorId("pcb");
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      await client.query(
        `INSERT INTO pickup_upload_batch
           (id, filename, sha256, mode, status, sellers, rows_total, rows_valid,
            rows_error, points_upserted, coverage_upserted, coverage_removed,
            uploaded_by, metadata)
         VALUES ($1,$2,$3,$4,'committed',$5,$6,$7,$8,0,0,0,$9,$10)`,
        [
          batchId,
          input.filename ?? null,
          input.sha256 ?? null,
          input.mode,
          input.plan.sellers,
          input.rowsTotal,
          input.plan.coverage.length,
          input.rowsError,
          input.uploadedBy ?? null,
          JSON.stringify({}),
        ],
      );

      const pointIds = new Map<string, string>();
      for (const point of input.plan.points) {
        const id = minorId("pp");
        const result = await client.query(
          `INSERT INTO pickup_point
             (id, seller_id, code, name, address_1, address_2, city, state,
              pincode, phone, hours, active)
           VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12)
           ON CONFLICT (seller_id, code) DO UPDATE SET
             name = EXCLUDED.name,
             address_1 = EXCLUDED.address_1,
             address_2 = EXCLUDED.address_2,
             city = EXCLUDED.city,
             state = EXCLUDED.state,
             pincode = EXCLUDED.pincode,
             phone = EXCLUDED.phone,
             hours = EXCLUDED.hours,
             active = EXCLUDED.active,
             updated_at = now()
           RETURNING id`,
          [
            id,
            point.sellerId,
            point.code,
            point.name,
            point.address1,
            point.address2,
            point.city,
            point.state,
            point.pincode,
            point.phone,
            point.hours,
            point.active,
          ],
        );
        pointIds.set(
          `${point.sellerId}|${point.code}`,
          text((result.rows[0] as Record<string, unknown>)?.id),
        );
      }

      // Existing point codes may be used by coverage rows without being in this
      // upload. Load them once.
      const existingPoints = await client.query(
        "SELECT id, seller_id, code FROM pickup_point WHERE seller_id = ANY($1::text[])",
        [input.plan.sellers],
      );
      for (const row of existingPoints.rows as Array<Record<string, unknown>>) {
        pointIds.set(
          `${text(row.seller_id)}|${text(row.code)}`,
          text(row.id),
        );
      }

      const coverageRows: Array<{
        sellerId: string;
        sku: string | null;
        customerPincode: string | null;
        pointId: string;
        active: boolean;
      }> = [];
      for (const row of input.plan.coverage) {
        const pointId = pointIds.get(`${row.sellerId}|${row.pointCode}`);
        if (!pointId) {
          throw new Error(
            `Pickup point ${row.pointCode} was not found for seller ${row.sellerId}.`,
          );
        }
        coverageRows.push({
          sellerId: row.sellerId,
          sku: row.sku,
          customerPincode: row.customerPincode,
          pointId,
          active: row.active,
        });
      }

      // Snapshot existing coverage for the sellers in this upload so the batch
      // can be rolled back without guessing the previous state. A points-only
      // upload must not touch coverage.
      let coverageRemoved = 0;
      if (coverageRows.length > 0) {
        await client.query(
          `INSERT INTO pickup_coverage_history
             (id, batch_id, operation, seller_id, sku, customer_pincode,
              pickup_point_id, active)
           SELECT 'pch_' || replace(gen_random_uuid()::text, '-', ''),
                  $1, $2, seller_id, sku, customer_pincode, pickup_point_id, active
             FROM pickup_coverage
            WHERE seller_id = ANY($3::text[])`,
          [batchId, SNAPSHOT_OPERATION, input.plan.sellers],
        );

        if (input.mode === "replace") {
          const removed = await client.query(
            "DELETE FROM pickup_coverage WHERE seller_id = ANY($1::text[])",
            [input.plan.sellers],
          );
          coverageRemoved = removed.rowCount ?? 0;
        } else {
          await client.query(
            `DELETE FROM pickup_coverage c
              USING (SELECT unnest($1::text[]) AS seller_id,
                            unnest($2::text[]) AS sku,
                            unnest($3::text[]) AS customer_pincode) k
              WHERE c.seller_id = k.seller_id
                AND c.sku IS NOT DISTINCT FROM k.sku
                AND c.customer_pincode IS NOT DISTINCT FROM k.customer_pincode`,
            [
              coverageRows.map((row) => row.sellerId),
              coverageRows.map((row) => row.sku),
              coverageRows.map((row) => row.customerPincode),
            ],
          );
        }
      }

      for (let index = 0; index < coverageRows.length; index += 500) {
        const chunk = coverageRows.slice(index, index + 500);
        const values: string[] = [];
        const params: unknown[] = [];
        for (const row of chunk) {
          const offset = params.length;
          values.push(
            `($${offset + 1},$${offset + 2},$${offset + 3},$${offset + 4},$${offset + 5},$${offset + 6},$${offset + 7})`,
          );
          params.push(
            minorId("pc"),
            row.sellerId,
            row.sku,
            row.customerPincode,
            row.pointId,
            row.active,
            batchId,
          );
        }
        await client.query(
          `INSERT INTO pickup_coverage
             (id, seller_id, sku, customer_pincode, pickup_point_id, active, batch_id)
           VALUES ${values.join(",")}`,
          params,
        );
      }

      await client.query(
        `UPDATE pickup_upload_batch
            SET status = 'committed',
                committed_at = now(),
                points_upserted = $2,
                coverage_upserted = $3,
                coverage_removed = $4
          WHERE id = $1`,
        [
          batchId,
          input.plan.points.length,
          coverageRows.length,
          coverageRemoved,
        ],
      );
      await client.query("COMMIT");
      const batch = await this.getBatch(batchId);
      if (!batch) throw new Error("Pickup upload batch was not persisted.");
      return batch;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  async rollback(input: {
    batchId: string;
    actor: string;
  }): Promise<PickupImportBatch> {
    await this.ensureReady();
    const client = await this.pool.connect();
    try {
      await client.query("BEGIN");
      const batchResult = await client.query(
        "SELECT * FROM pickup_upload_batch WHERE id = $1 FOR UPDATE",
        [input.batchId],
      );
      const row = batchResult.rows[0] as Record<string, unknown> | undefined;
      if (!row) throw new Error("Pickup upload batch not found.");
      const batch = normalizeBatch(row);
      if (batch.status !== "committed") {
        throw new Error("Only a committed batch can be rolled back.");
      }
      const later = await client.query(
        `SELECT 1 FROM pickup_upload_batch
          WHERE status = 'committed'
            AND id <> $3
            AND committed_at > $1
            AND sellers && $2::text[]
          LIMIT 1`,
        [batch.committed_at, batch.sellers, input.batchId],
      );
      if (later.rowCount) {
        throw new Error(
          "A later committed batch touches these sellers; roll that batch back first.",
        );
      }

      await client.query(
        "DELETE FROM pickup_coverage WHERE seller_id = ANY($1::text[])",
        [batch.sellers],
      );
      await client.query(
        `INSERT INTO pickup_coverage
           (id, seller_id, sku, customer_pincode, pickup_point_id, active, batch_id)
         SELECT 'pc_' || replace(gen_random_uuid()::text, '-', ''),
                seller_id, sku, customer_pincode, pickup_point_id, active, $1
           FROM pickup_coverage_history
          WHERE batch_id = $1 AND operation = $2::text`,
        [input.batchId, SNAPSHOT_OPERATION],
      );
      await client.query(
        `UPDATE pickup_upload_batch
            SET status = 'rolled_back',
                metadata = coalesce(metadata, '{}'::jsonb)
                  || jsonb_build_object('rolled_back_by', $2::text, 'rolled_back_at', now())
          WHERE id = $1`,
        [input.batchId, input.actor],
      );
      await client.query("COMMIT");
      const restored = await this.getBatch(input.batchId);
      if (!restored) throw new Error("Rolled-back batch could not be read.");
      return restored;
    } catch (error) {
      await client.query("ROLLBACK").catch(() => undefined);
      throw error;
    } finally {
      client.release();
    }
  }

  /**
   * Resolve one seller's cart against the buyer's pincode.
   *
   * Exact coverage wins. An inactive exact row blocks fallback. If no exact row
   * exists, the seller+pincode default wins; if that exists but is inactive it
   * blocks the global default. Only a missing pincode default falls through to
   * the seller global default.
   */
  async resolveForCart(input: {
    sellerId: string;
    customerPincode: string;
    lines: Array<{ sku: string | null }>;
  }): Promise<PickupResolution> {
    await this.ensureReady();
    if (!/^\d{6}$/.test(input.customerPincode)) {
      return {
        eligible: false,
        reason: "pincode_missing",
        message: "A six-digit customer pincode is required for pickup.",
      };
    }
    if (!input.sellerId) {
      return {
        eligible: false,
        reason: "seller_missing",
        message: "Pickup requires a seller.",
      };
    }
    const result = await this.pool.query(
      `SELECT c.*, p.code AS point_code, p.name AS point_name,
              p.address_1, p.address_2, p.city, p.state, p.pincode AS point_pincode,
              p.phone, p.hours, p.active AS point_active,
              p.created_at AS point_created_at, p.updated_at AS point_updated_at
         FROM pickup_coverage c
         JOIN pickup_point p ON p.id = c.pickup_point_id
        WHERE c.seller_id = $1
          AND (c.customer_pincode = $2 OR c.customer_pincode IS NULL)`,
      [input.sellerId, input.customerPincode],
    );

    const exact = new Map<string, Record<string, unknown>>();
    const pincodeDefault = new Map<string, Record<string, unknown>>();
    let sellerDefault: Record<string, unknown> | null = null;
    for (const raw of result.rows as Array<Record<string, unknown>>) {
      const sku = nullableText(raw.sku);
      const customerPincode = nullableText(raw.customer_pincode);
      if (sku && customerPincode) {
        exact.set(`${sku.toUpperCase()}|${customerPincode}`, raw);
      } else if (!sku && customerPincode) {
        pincodeDefault.set(customerPincode, raw);
      } else if (!sku && !customerPincode) {
        sellerDefault = raw;
      }
    }

    const resolved: Array<{
      point: PickupPoint;
      source: "exact" | "pincode_default" | "seller_default";
      batchId: string | null;
    }> = [];
    for (const line of input.lines) {
      const sku = line.sku?.trim().toUpperCase() ?? "";
      const exactRow = sku
        ? exact.get(`${sku}|${input.customerPincode}`)
        : undefined;
      let row: Record<string, unknown> | undefined = exactRow;
      let source: "exact" | "pincode_default" | "seller_default" = "exact";
      if (!row) {
        row = pincodeDefault.get(input.customerPincode);
        source = "pincode_default";
      }
      if (!row) {
        row = sellerDefault ?? undefined;
        source = "seller_default";
      }
      if (!row) {
        return {
          eligible: false,
          reason: "no_coverage",
          message: "Pickup is not available for this pincode.",
        };
      }
      if (row.active !== true || row.point_active !== true) {
        return {
          eligible: false,
          reason: "inactive",
          message: "Pickup is not currently available for this item or pincode.",
        };
      }
      resolved.push({
        source,
        batchId: nullableText(row.batch_id),
        point: {
          id: text(row.pickup_point_id),
          seller_id: input.sellerId,
          code: text(row.point_code),
          name: text(row.point_name),
          address_1: text(row.address_1),
          address_2: nullableText(row.address_2),
          city: text(row.city),
          state: text(row.state),
          pincode: text(row.point_pincode),
          phone: nullableText(row.phone),
          hours: text(row.hours),
          active: true,
          created_at: timestamp(row.point_created_at),
          updated_at: timestamp(row.point_updated_at),
        },
      });
    }

    if (resolved.length === 0) {
      return {
        eligible: false,
        reason: "no_coverage",
        message: "Pickup is not available for this cart.",
      };
    }
    const first = resolved[0];
    if (resolved.some((entry) => entry.point.id !== first.point.id)) {
      return {
        eligible: false,
        reason: "mixed_points",
        message:
          "Items in this cart resolve to different pickup points. Choose delivery or split the order.",
      };
    }
    return {
      eligible: true,
      point: first.point,
      source: first.source,
      batch_id: first.batchId,
    };
  }

  async availability(input: {
    sellerId: string;
    sku: string;
    customerPincode: string;
  }): Promise<PickupResolution> {
    return this.resolveForCart({
      sellerId: input.sellerId,
      customerPincode: input.customerPincode,
      lines: [{ sku: input.sku }],
    });
  }
}
