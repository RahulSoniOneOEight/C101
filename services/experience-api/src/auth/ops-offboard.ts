import { RedisClient } from "bun";
import pg from "pg";
import type { OpsStaff, OpsStaffStore } from "./ops-staff.js";
import type { CloudflareAccessGroupSync } from "./ops-cloudflare-sync.js";
import type { MedusaAdminInvites } from "./medusa-invites.js";

/**
 * Removing a person's access, as one action.
 *
 * Disabling the directory row is the control that closes the door — the gate re-reads the row on
 * every request — but it leaves four other things that also grant access: a Mercur password, a
 * pending set-password link, the enrolled authenticator, and any live session. Doing those by hand
 * is how ex-staff keep working logins.
 *
 * Steps run in this order on purpose: close the door first, then destroy what could re-open it.
 * Every step is reported individually, so a partial run is visible rather than reported as done.
 */

export interface OffboardStep {
  label: string;
  ok: boolean;
  detail: string;
}

export interface OpsOffboardOptions {
  staff: Pick<OpsStaffStore, "setStatus" | "resetEnrollment" | "get" | "list" | "recordEvent">;
  groupSync: CloudflareAccessGroupSync | null;
  invites: MedusaAdminInvites | null;
  commerceDatabaseUrl: string;
  redisUrl: string;
  log?: (event: Record<string, unknown>) => void;
}

/** Decides whether a removal may proceed. Returns a refusal message, or null to allow it. */
export type OpsRemovalGuard = (staff: readonly OpsStaff[]) => string | null;

const OPS_SESSION_PREFIX = "bazarbee:ops-realm:session:";
const MEDUSA_SESSION_PREFIX = "sess:";

export class OpsOffboard {
  private readonly pool: pg.Pool;
  private readonly redis: RedisClient;
  private ready: Promise<void> | null = null;

  /** Redis is only needed to purge live sessions, so connect on first use. */
  private async ensureRedis(): Promise<void> {
    if (!this.ready) this.ready = this.redis.connect();
    await this.ready;
  }
  private readonly log: (event: Record<string, unknown>) => void;

  constructor(private readonly options: OpsOffboardOptions) {
    this.pool = new pg.Pool({ connectionString: options.commerceDatabaseUrl, max: 2 });
    this.redis = new RedisClient(options.redisUrl, {
      connectionTimeout: 5000,
      maxRetries: 3,
      enableOfflineQueue: false,
    });
    this.log = options.log ?? ((event) => console.info(JSON.stringify(event)));
  }

  private async revokeInvites(email: string): Promise<OffboardStep> {
    if (!this.options.invites) {
      return { label: "pending invites", ok: false, detail: "invite automation is not configured" };
    }
    const result = await this.pool.query(
      "SELECT id FROM invite WHERE lower(email) = lower($1) AND accepted = false AND deleted_at IS NULL",
      [email],
    );
    const ids = result.rows.map((row) => (row as { id: string }).id);
    const failures: string[] = [];
    for (const id of ids) {
      try {
        await this.options.invites.revokeInvite(id);
      } catch (error) {
        failures.push((error as Error).message);
      }
    }
    const remaining = await this.pool.query(
      "SELECT count(*)::int AS n FROM invite WHERE lower(email) = lower($1) AND accepted = false AND deleted_at IS NULL",
      [email],
    );
    const left = (remaining.rows[0] as { n: number }).n;
    return {
      label: "pending invites",
      ok: left === 0,
      detail: left === 0 ? `revoked ${ids.length}` : `${left} still pending: ${failures.join("; ")}`,
    };
  }

  /**
   * Soft-deletes the Mercur account: the row and its identities get `deleted_at`, so they stop
   * authenticating while orders and audit entries they created keep a valid author reference.
   */
  private async softDeleteUser(email: string): Promise<{ step: OffboardStep; userId: string | null }> {
    const found = await this.pool.query(
      'SELECT id FROM "user" WHERE lower(email) = lower($1) AND deleted_at IS NULL',
      [email],
    );
    const userId = (found.rows[0] as { id: string } | undefined)?.id ?? null;
    if (!userId) {
      return { step: { label: "mercur account", ok: true, detail: "no active account" }, userId: null };
    }
    const identities = await this.pool.query(
      "SELECT auth_identity_id FROM provider_identity WHERE lower(entity_id) = lower($1) AND deleted_at IS NULL",
      [email],
    );
    const authIds = identities.rows.map((row) => (row as { auth_identity_id: string }).auth_identity_id);

    await this.pool.query('UPDATE "user" SET deleted_at = now() WHERE id = $1', [userId]);
    await this.pool.query(
      "UPDATE provider_identity SET deleted_at = now() WHERE lower(entity_id) = lower($1) AND deleted_at IS NULL",
      [email],
    );
    if (authIds.length > 0) {
      await this.pool.query("UPDATE auth_identity SET deleted_at = now() WHERE id = ANY($1::text[])", [
        authIds,
      ]);
    }
    return {
      step: {
        label: "mercur account",
        ok: true,
        detail: `soft-deleted (${authIds.length} identity)`,
      },
      userId,
    };
  }

  private async purgeSessions(email: string, userId: string | null): Promise<OffboardStep> {
    await this.ensureRedis();
    let removed = 0;
    const opsKeys = await this.redis.keys(`${OPS_SESSION_PREFIX}*`);
    for (const key of opsKeys) {
      const raw = await this.redis.get(key);
      if (!raw) continue;
      try {
        const parsed = JSON.parse(raw) as { email?: string };
        if ((parsed.email ?? "").toLowerCase() === email) {
          await this.redis.del(key);
          removed += 1;
        }
      } catch {
        // A malformed session is not this person's; leave it for the session store to expire.
      }
    }
    if (userId) {
      const medusaKeys = await this.redis.keys(`${MEDUSA_SESSION_PREFIX}*`);
      for (const key of medusaKeys) {
        const raw = await this.redis.get(key);
        if (!raw) continue;
        try {
          const parsed = JSON.parse(raw) as { auth_context?: { actor_id?: string } };
          if (parsed.auth_context?.actor_id === userId) {
            await this.redis.del(key);
            removed += 1;
          }
        } catch {
          // ignore non-session values under the prefix
        }
      }
    }
    return { label: "live sessions", ok: true, detail: `removed ${removed}` };
  }

  /** Runs the full removal and returns one line per step, for display and for the audit record. */
  async run(
    email: string,
    actorEmail: string,
    reason: string,
    guard?: OpsRemovalGuard,
  ): Promise<OffboardStep[]> {
    const target = email.trim().toLowerCase();

    // Removal is the destructive twin of "disable", so it obeys the same rules: nobody removes
    // themselves, and the last active superadmin cannot be removed. The guard runs inside the
    // store's locked transaction, so two concurrent removals cannot both pass a check that was
    // true before either wrote.
    const disabled = await this.options.staff.setStatus(
      target,
      "disabled",
      actorEmail,
      reason,
      guard,
    );
    if (!disabled.ok) {
      return [
        {
          label: disabled.reason === "refused" ? "lockout guard" : "directory",
          ok: false,
          detail: disabled.message,
        },
      ];
    }

    const steps: OffboardStep[] = [
      { label: "directory", ok: true, detail: "disabled" },
    ];

    if (this.options.groupSync) {
      const synced = await this.options.groupSync.syncUser({
        email: target,
        roles: [],
        status: "disabled",
      });
      steps.push({
        label: "cloudflare groups",
        ok: synced.ok,
        detail: synced.ok ? `removed from ${synced.changed.length} group(s)` : synced.errors.join("; "),
      });
    } else {
      steps.push({ label: "cloudflare groups", ok: false, detail: "group sync is not configured" });
    }

    steps.push(await this.revokeInvites(target));

    let userId: string | null = null;
    try {
      const deleted = await this.softDeleteUser(target);
      steps.push(deleted.step);
      userId = deleted.userId;
    } catch (error) {
      steps.push({ label: "mercur account", ok: false, detail: (error as Error).message });
    }

    const reset = await this.options.staff.resetEnrollment(target, actorEmail, reason);
    steps.push({
      label: "authenticator",
      ok: Boolean(reset) && !reset?.totpEnrolled,
      detail: reset ? "secret and recovery codes cleared" : "could not clear enrolment",
    });

    try {
      steps.push(await this.purgeSessions(target, userId));
    } catch (error) {
      steps.push({ label: "live sessions", ok: false, detail: (error as Error).message });
    }

    await this.options.staff.recordEvent(target, actorEmail, "staff.offboarded", reason, {
      steps: steps.map((step) => ({ label: step.label, ok: step.ok, detail: step.detail })),
    });

    this.log({ event: "ops.offboard", email: target, actor: actorEmail, ok: steps.every((s) => s.ok) });
    return steps;
  }

  /**
   * Puts a removed person back. A soft-deleted account is restored with its identities, so their
   * orders and history keep their author; someone who never had an account gets a fresh invite.
   *
   * This is the other half of removal: without it, a re-hire has no path back through the UI.
   */
  async reinstate(
    email: string,
    actorEmail: string,
    reason: string,
  ): Promise<{ steps: OffboardStep[]; inviteUrl: string | null }> {
    const target = email.trim().toLowerCase();
    const steps: OffboardStep[] = [];
    let inviteUrl: string | null = null;

    const active = await this.pool.query(
      'SELECT id FROM "user" WHERE lower(email) = lower($1) AND deleted_at IS NULL LIMIT 1',
      [target],
    );
    const softDeleted = await this.pool.query(
      'SELECT id FROM "user" WHERE lower(email) = lower($1) AND deleted_at IS NOT NULL LIMIT 1',
      [target],
    );

    if ((active.rowCount ?? 0) > 0) {
      steps.push({ label: "mercur account", ok: true, detail: "already active" });
    } else if ((softDeleted.rowCount ?? 0) > 0) {
      const userId = (softDeleted.rows[0] as { id: string }).id;
      const identities = await this.pool.query(
        "SELECT auth_identity_id AS id FROM provider_identity WHERE lower(entity_id) = lower($1)",
        [target],
      );
      const authIds = identities.rows.map((row) => (row as { id: string }).id);
      await this.pool.query('UPDATE "user" SET deleted_at = NULL WHERE id = $1', [userId]);
      await this.pool.query(
        "UPDATE provider_identity SET deleted_at = NULL WHERE lower(entity_id) = lower($1)",
        [target],
      );
      if (authIds.length > 0) {
        await this.pool.query("UPDATE auth_identity SET deleted_at = NULL WHERE id = ANY($1::text[])", [
          authIds,
        ]);
      }
      steps.push({ label: "mercur account", ok: true, detail: `restored (${authIds.length} identity)` });
    } else if (this.options.invites) {
      try {
        const invite = await this.options.invites.createInvite(target);
        inviteUrl = invite.url;
        steps.push({ label: "mercur account", ok: true, detail: `invite created (${invite.id})` });
      } catch (error) {
        const message = (error as Error).message;
        // Restoring is a button a person can press twice, and Mercur refuses a second pending invite
        // for the same address. An invite that already exists is the desired end state, not a
        // failure — reporting it as one would send the operator hunting for a duplicate account.
        if (/already exists/i.test(message)) {
          steps.push({
            label: "mercur account",
            ok: true,
            detail: "invite already pending",
          });
        } else {
          steps.push({ label: "mercur account", ok: false, detail: message });
        }
      }
    } else {
      steps.push({ label: "mercur account", ok: false, detail: "invite automation is not configured" });
    }

    await this.options.staff.recordEvent(target, actorEmail, "staff.reinstated", reason, { steps });
    return { steps, inviteUrl };
  }
}
