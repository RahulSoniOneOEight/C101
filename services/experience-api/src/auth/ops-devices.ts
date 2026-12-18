import { createHash, randomBytes, randomUUID } from "node:crypto";
import pg from "pg";

/**
 * Trusted devices for "Remember this device for 30 days".
 *
 * The browser holds an opaque random token in an HttpOnly cookie; only its SHA-256 hash is
 * stored in `ops_trusted_device`. A device is bound to the staff email and to the current
 * `totp_confirmed_at` snapshot, so a TOTP reset / re-enrolment (which changes or clears that
 * timestamp) immediately invalidates every remembered device for the account. Disabled or
 * locked staff are rejected by the login handler before this store is consulted.
 */

export const OPS_DEVICE_COOKIE = "bz_ops_device";
export const OPS_DEVICE_TTL_SECONDS = 30 * 24 * 60 * 60;

export interface TrustedDeviceRecord {
  id: string;
  email: string;
  totpConfirmedAt: string | null;
  expiresAt: string;
  createdAt: string;
  lastUsedAt: string | null;
}

function iso(value: unknown): string | null {
  if (value instanceof Date) return value.toISOString();
  return typeof value === "string" ? value : null;
}

function mapRow(row: Record<string, unknown>): TrustedDeviceRecord {
  return {
    id: String(row.id ?? ""),
    email: String(row.email ?? ""),
    totpConfirmedAt: iso(row.totp_confirmed_at),
    expiresAt: iso(row.expires_at) ?? "",
    createdAt: iso(row.created_at) ?? "",
    lastUsedAt: iso(row.last_used_at),
  };
}

export function hashOpsDeviceToken(token: string): string {
  return createHash("sha256").update(token).digest("hex");
}

export function rememberDeviceRequested(value: unknown): boolean {
  const text = String(value ?? "").trim().toLowerCase();
  return text === "1" || text === "on" || text === "true" || text === "yes";
}

/** True only when the device was trusted under the staff member's current TOTP enrolment. */
export function trustedDeviceBindingMatches(
  deviceTotpConfirmedAt: string | null | undefined,
  staffTotpConfirmedAt: string | null | undefined,
): boolean {
  if (!deviceTotpConfirmedAt || !staffTotpConfirmedAt) return false;
  const device = new Date(deviceTotpConfirmedAt).getTime();
  const staff = new Date(staffTotpConfirmedAt).getTime();
  return Number.isFinite(device) && Number.isFinite(staff) && device === staff;
}

export class OpsTrustedDeviceStore {
  private readonly pool: pg.Pool;
  private readonly ready: Promise<void>;

  constructor(connectionString: string) {
    this.pool = new pg.Pool({ connectionString, max: 3 });
    this.ready = this.ensureSchema();
  }

  private async ensureSchema(): Promise<void> {
    await this.pool.query(`
      CREATE TABLE IF NOT EXISTS ops_trusted_device (
        id                text PRIMARY KEY,
        email             text NOT NULL,
        token_hash        text NOT NULL UNIQUE,
        totp_confirmed_at timestamptz NOT NULL,
        user_agent        text,
        created_at        timestamptz NOT NULL DEFAULT now(),
        last_used_at      timestamptz,
        expires_at        timestamptz NOT NULL,
        revoked_at        timestamptz
      );
      CREATE INDEX IF NOT EXISTS ops_trusted_device_email_idx
        ON ops_trusted_device (lower(email), expires_at DESC);
      CREATE INDEX IF NOT EXISTS ops_trusted_device_token_idx
        ON ops_trusted_device (token_hash);
    `);
  }

  async issue(input: {
    email: string;
    totpConfirmedAt: string;
    userAgent?: string | null;
    ttlSeconds?: number;
  }): Promise<{ token: string; device: TrustedDeviceRecord }> {
    await this.ready;
    const ttlSeconds =
      Number.isFinite(input.ttlSeconds) && (input.ttlSeconds ?? 0) > 0
        ? Number(input.ttlSeconds)
        : OPS_DEVICE_TTL_SECONDS;
    const token = randomBytes(32).toString("base64url");
    const id = `opsdev_${randomUUID()}`;
    const expiresAt = new Date(Date.now() + ttlSeconds * 1000).toISOString();
    const result = await this.pool.query(
      `INSERT INTO ops_trusted_device
         (id, email, token_hash, totp_confirmed_at, user_agent, expires_at)
       VALUES ($1, lower($2), $3, $4::timestamptz, $5, $6::timestamptz)
       RETURNING *`,
      [
        id,
        input.email.trim(),
        hashOpsDeviceToken(token),
        input.totpConfirmedAt,
        input.userAgent ? input.userAgent.slice(0, 200) : null,
        expiresAt,
      ],
    );
    return { token, device: mapRow(result.rows[0] as Record<string, unknown>) };
  }

  /** Resolve an active trusted device for this email and refresh its last-used timestamp. */
  async verify(token: string, email: string): Promise<TrustedDeviceRecord | null> {
    if (!token || !email) return null;
    await this.ready;
    const result = await this.pool.query(
      `UPDATE ops_trusted_device
          SET last_used_at = now()
        WHERE token_hash = $1
          AND lower(email) = lower($2)
          AND revoked_at IS NULL
          AND expires_at > now()
        RETURNING *`,
      [hashOpsDeviceToken(token), email.trim()],
    );
    const row = result.rows[0] as Record<string, unknown> | undefined;
    return row ? mapRow(row) : null;
  }

  async revokeByToken(token: string): Promise<boolean> {
    if (!token) return false;
    await this.ready;
    const result = await this.pool.query(
      `UPDATE ops_trusted_device
          SET revoked_at = now()
        WHERE token_hash = $1 AND revoked_at IS NULL`,
      [hashOpsDeviceToken(token)],
    );
    return (result as { rowCount?: number | null }).rowCount !== 0;
  }

  /** Revoke every remembered device for an account (e.g. staff offboarding/TOTP reset). */
  async revokeForEmail(email: string): Promise<number> {
    await this.ready;
    const result = await this.pool.query(
      `UPDATE ops_trusted_device
          SET revoked_at = now()
        WHERE lower(email) = lower($1) AND revoked_at IS NULL`,
      [email.trim()],
    );
    return (result as { rowCount?: number | null }).rowCount ?? 0;
  }

  async close(): Promise<void> {
    await this.pool.end();
  }
}
