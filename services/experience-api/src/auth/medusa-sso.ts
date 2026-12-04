import { createHmac, randomBytes } from "node:crypto";
import { RedisClient } from "bun";
import pg from "pg";

/**
 * Passwordless entry into the Mercur admin console.
 *
 * The operator gate has already proven who the person is (Cloudflare identity + a TOTP session).
 * Asking for a Mercur password after that is a third credential for the same fact. This mints the
 * Medusa session that the admin console expects, so `/dashboard` opens without a login form.
 *
 * Medusa keeps its session server-side: a `connect.sid` cookie carrying a signed session id, with
 * the session document in Redis under `sess:<sid>` (express-session + connect-redis). We reproduce
 * both halves — the Redis document and the cookie signature — using Medusa's own cookie secret, so
 * Medusa accepts the result exactly as if the person had typed their password.
 *
 * The session is only ever minted after the ops gate has authenticated the request. If minting
 * fails (no Mercur account yet, no auth identity), the caller falls back to the normal login form —
 * this is an accelerator, not a replacement for the password path.
 */

const SESSION_KEY_PREFIX = "sess:";

export interface MedusaSsoOptions {
  /** Connection string for the commerce database (`buildkart`) that holds Medusa's users. */
  commerceDatabaseUrl: string;
  redisUrl: string;
  /** Medusa's COOKIE_SECRET — express-session signs `connect.sid` with it. */
  cookieSecret: string;
  /** Kept in step with the admin session lifetime. */
  sessionTtlSeconds?: number;
  now?: () => number;
  log?: (event: Record<string, unknown>) => void;
}

export interface MedusaSsoSession {
  email: string;
  userId: string;
  /** Ready-to-set `connect.sid` value. */
  cookieValue: string;
  expiresAt: string;
  expiresInSeconds: number;
}

interface MedusaUserRow {
  user_id: string;
  auth_identity_id: string;
}

export class MedusaSso {
  private readonly pool: pg.Pool;
  private readonly redis: RedisClient;
  private readonly ready: Promise<void>;
  private readonly ttlSeconds: number;
  private readonly now: () => number;
  private readonly log: (event: Record<string, unknown>) => void;

  constructor(private readonly options: MedusaSsoOptions) {
    this.pool = new pg.Pool({ connectionString: options.commerceDatabaseUrl, max: 2 });
    this.redis = new RedisClient(options.redisUrl, {
      connectionTimeout: 5000,
      maxRetries: 3,
      enableOfflineQueue: false,
    });
    this.ready = this.redis.connect();
    this.ttlSeconds = options.sessionTtlSeconds ?? 10 * 60 * 60;
    this.now = options.now ?? (() => Date.now());
    this.log = options.log ?? ((event) => console.info(JSON.stringify(event)));
  }

  private async lookup(email: string): Promise<MedusaUserRow | null> {
    const result = await this.pool.query(
      `SELECT u.id AS user_id, pi.auth_identity_id
         FROM "user" u
         JOIN provider_identity pi ON pi.entity_id = u.email
        WHERE lower(u.email) = lower($1)
          AND u.deleted_at IS NULL
          AND pi.deleted_at IS NULL
        ORDER BY pi.created_at ASC
        LIMIT 1`,
      [email.trim()],
    );
    const row = result.rows[0] as MedusaUserRow | undefined;
    return row ?? null;
  }

  private sign(sessionId: string): string {
    return createHmac("sha256", this.options.cookieSecret)
      .update(sessionId)
      .digest("base64")
      .replace(/=+$/, "");
  }

  /** Returns a usable invite token for this address, or null when there is none. */
  async pendingInviteToken(email: string): Promise<string | null> {
    const result = await this.pool.query(
      `SELECT token
         FROM invite
        WHERE lower(email) = lower($1)
          AND accepted = false
          AND deleted_at IS NULL
          AND (expires_at IS NULL OR expires_at > now())
        ORDER BY created_at DESC
        LIMIT 1`,
      [email.trim()],
    );
    const row = result.rows[0] as { token: string } | undefined;
    return row?.token ?? null;
  }

  /** Returns null when the person has no usable Mercur account yet. */
  async mintForEmail(email: string): Promise<MedusaSsoSession | null> {
    const user = await this.lookup(email);
    if (!user) {
      this.log({ event: "ops.sso.no_mercur_user", email });
      return null;
    }

    await this.ready;
    const issuedAt = Math.floor(this.now() / 1000);
    const expires = issuedAt + this.ttlSeconds;
    const sessionId = randomBytes(24).toString("base64url");

    const document = {
      cookie: {
        originalMaxAge: this.ttlSeconds * 1000,
        expires: new Date(expires * 1000).toISOString(),
        secure: true,
        httpOnly: true,
        path: "/",
        sameSite: "lax",
      },
      auth_context: {
        actor_id: user.user_id,
        actor_type: "user",
        auth_identity_id: user.auth_identity_id,
        auth_provider: "emailpass",
        mfa_enabled: false,
        mfa_challenge_completed_at: null,
        app_metadata: { user_id: user.user_id },
        user_metadata: {},
        iat: issuedAt,
        exp: expires,
      },
    };

    await this.redis.set(
      `${SESSION_KEY_PREFIX}${sessionId}`,
      JSON.stringify(document),
      "EX",
      this.ttlSeconds,
    );

    const cookieValue = `s:${sessionId}.${this.sign(sessionId)}`;
    this.log({
      event: "ops.sso.session_minted",
      email: email.trim().toLowerCase(),
      user_id: user.user_id,
      expires_at: document.cookie.expires,
    });

    return {
      email: email.trim().toLowerCase(),
      userId: user.user_id,
      cookieValue,
      expiresAt: document.cookie.expires,
      expiresInSeconds: this.ttlSeconds,
    };
  }
}
