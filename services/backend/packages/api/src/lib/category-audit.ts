import { ContainerRegistrationKeys } from "@medusajs/framework/utils";

type ResolvableScope = {
  resolve: (key: string | symbol) => unknown;
};

type KnexLike = {
  raw: (sql: string, bindings?: unknown[]) => Promise<unknown>;
};

export type CategoryAuditAction =
  | "created"
  | "updated"
  | "deleted"
  | "reordered"
  | "bulk_updated";

export type CategoryAuditEntry = {
  categoryId: string;
  categoryName?: string | null;
  action: CategoryAuditAction;
  actorId?: string | null;
  actorEmail?: string | null;
  summary: string;
  detail?: unknown;
};

export type CategoryAuditRow = {
  id: number | string;
  at: string;
  category_id: string;
  category_name: string | null;
  action: CategoryAuditAction;
  actor_id: string | null;
  actor_email: string | null;
  summary: string;
  detail: unknown;
};

const AUDIT_TABLE = "buildkart_category_audit";
let tableReady = false;

function pg(scope: ResolvableScope): KnexLike {
  return scope.resolve(ContainerRegistrationKeys.PG_CONNECTION) as KnexLike;
}

/**
 * Creates the append-only audit table on first use. The DDL is idempotent and kept here
 * (instead of a migration) so the category change history works on every deployment
 * without a separate migration step.
 */
export async function ensureCategoryAuditTable(scope: ResolvableScope): Promise<void> {
  if (tableReady) return;
  const db = pg(scope);
  await db.raw(`
    CREATE TABLE IF NOT EXISTS ${AUDIT_TABLE} (
      id bigserial PRIMARY KEY,
      at timestamptz NOT NULL DEFAULT now(),
      category_id text NOT NULL,
      category_name text,
      action text NOT NULL,
      actor_id text,
      actor_email text,
      summary text NOT NULL,
      detail jsonb
    )
  `);
  await db.raw(
    `CREATE INDEX IF NOT EXISTS ${AUDIT_TABLE}_category_at_idx ON ${AUDIT_TABLE} (category_id, at DESC, id DESC)`,
  );
  tableReady = true;
}

async function lookupActorEmail(scope: ResolvableScope, actorId: string | null | undefined): Promise<string | null> {
  if (!actorId) return null;
  try {
    const result = (await pg(scope).raw(
      'SELECT email FROM "user" WHERE id = ? AND deleted_at IS NULL LIMIT 1',
      [actorId],
    )) as { rows?: Array<{ email?: string }> } | Array<{ email?: string }>;
    const rows = Array.isArray(result) ? result : result.rows ?? [];
    return rows[0]?.email ?? null;
  } catch {
    return null;
  }
}

/**
 * Appends audit rows. Failures are logged and swallowed: a history write must never
 * block or roll back the category change itself.
 */
export async function recordCategoryAudit(
  scope: ResolvableScope,
  entries: CategoryAuditEntry[],
): Promise<void> {
  if (!entries.length) return;
  try {
    await ensureCategoryAuditTable(scope);
    const db = pg(scope);
    for (const entry of entries) {
      const actorEmail = entry.actorEmail ?? (await lookupActorEmail(scope, entry.actorId));
      await db.raw(
        `INSERT INTO ${AUDIT_TABLE}
           (category_id, category_name, action, actor_id, actor_email, summary, detail)
         VALUES (?, ?, ?, ?, ?, ?, ?::jsonb)`,
        [
          entry.categoryId,
          entry.categoryName ?? null,
          entry.action,
          entry.actorId ?? null,
          actorEmail,
          entry.summary,
          entry.detail === undefined ? null : JSON.stringify(entry.detail),
        ],
      );
    }
  } catch (error) {
    console.error("[category-audit] write failed:", (error as Error).message);
  }
}

export async function listCategoryAudit(
  scope: ResolvableScope,
  options: { categoryId?: string | null; limit?: number } = {},
): Promise<CategoryAuditRow[]> {
  await ensureCategoryAuditTable(scope);
  const limit = Math.max(1, Math.min(100, Math.trunc(options.limit ?? 20)));
  const db = pg(scope);
  const result = options.categoryId
    ? await db.raw(
        `SELECT id, at, category_id, category_name, action, actor_id, actor_email, summary, detail
           FROM ${AUDIT_TABLE}
          WHERE category_id = ?
          ORDER BY at DESC, id DESC
          LIMIT ?`,
        [options.categoryId, limit],
      )
    : await db.raw(
        `SELECT id, at, category_id, category_name, action, actor_id, actor_email, summary, detail
           FROM ${AUDIT_TABLE}
          ORDER BY at DESC, id DESC
          LIMIT ?`,
        [limit],
      );
  const rows = ((result as { rows?: CategoryAuditRow[] }).rows ?? []) as CategoryAuditRow[];
  return rows.map((row) => {
    const rawAt: unknown = (row as { at?: unknown }).at;
    return { ...row, at: rawAt instanceof Date ? rawAt.toISOString() : String(rawAt ?? "") };
  });
}
