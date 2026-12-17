import type {
  MedusaNextFunction,
  MedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import {
  adminCategoryTree,
  validateCategoryCreate,
  validateCategoryUpdate,
  type CategoryIssue,
  type CategoryNode,
  type CategoryUpdateInput,
} from "./category-admin";
import { loadCategoryRows, normalizeCategoryPath } from "./category-admin-data";
import { recordCategoryAudit, type CategoryAuditEntry } from "./category-audit";

type JsonPayload = Record<string, unknown> | undefined;

function sendIssue(res: MedusaResponse, issue: CategoryIssue): void {
  res.status(issue.status).json({
    type: issue.code,
    code: issue.code,
    message: issue.message,
    ...(issue.field ? { field: issue.field } : {}),
    ...(issue.conflict
      ? {
          existing_category_id: issue.conflict.id,
          existing_category_name: issue.conflict.name,
          conflict: issue.conflict,
        }
      : {}),
  } as never);
}

/**
 * Wraps res.json so a successful category write can normalize the materialized path and
 * append audit rows before the response is flushed. Both hooks are best-effort and never
 * block or fail the response.
 */
function wrapWriteResponse(
  req: MedusaRequest,
  res: MedusaResponse,
  hooks: {
    audit?: (payload: JsonPayload) => CategoryAuditEntry | CategoryAuditEntry[] | null;
    onSuccess?: (payload: JsonPayload) => Promise<void> | void;
  },
): void {
  const original = res.json.bind(res);
  let wrapped = false;
  (res as unknown as { json: (payload: unknown) => MedusaResponse }).json = (payload: unknown) => {
    if (wrapped) return res;
    wrapped = true;
    const flush = () => {
      try {
        original(payload as never);
      } catch (error) {
        console.error("[category-write] response flush failed:", (error as Error).message);
      }
    };
    if (res.statusCode >= 400) {
      flush();
      return res;
    }
    const typed = payload as JsonPayload;
    const tasks: Promise<unknown>[] = [];
    if (hooks.onSuccess) {
      tasks.push(
        Promise.resolve()
          .then(() => hooks.onSuccess!(typed))
          .catch((error) => console.error("[category-write] post-write hook failed:", (error as Error).message)),
      );
    }
    const entries = hooks.audit?.(typed) ?? null;
    const list = Array.isArray(entries) ? entries : entries ? [entries] : [];
    if (list.length) tasks.push(recordCategoryAudit(req.scope, list));
    if (!tasks.length) {
      flush();
      return res;
    }
    void Promise.allSettled(tasks).finally(flush);
    return res;
  };
}

type RequestWithAuth = MedusaRequest & {
  auth_context?: { actor_id?: string | null } | null;
  validatedBody?: Record<string, unknown>;
};

/**
 * Medusa's core `validateAndTransformBody` middleware runs before project middlewares and
 * stores the parsed payload on `req.validatedBody`; the core category handlers read that
 * property (not `req.body`). Apply the normalized values to both so the authoritative
 * name/handle/description/parent/rank are what actually reaches the handler.
 */
function applyNormalizedBody(req: MedusaRequest, normalized: Record<string, unknown>): void {
  const typed = req as RequestWithAuth;
  if (typed.validatedBody && typeof typed.validatedBody === "object" && !Array.isArray(typed.validatedBody)) {
    Object.assign(typed.validatedBody, normalized);
  } else {
    typed.validatedBody = { ...normalized };
  }
}

function actorIdOf(req: MedusaRequest): string | null {
  const actorId = (req as RequestWithAuth).auth_context?.actor_id;
  return actorId ? String(actorId) : null;
}

function createdCategory(payload: JsonPayload): { id?: string; name?: string } | null {
  if (!payload) return null;
  const nested = payload.product_category;
  const source = (nested && typeof nested === "object" ? nested : payload) as Record<string, unknown>;
  return typeof source.id === "string" ? { id: source.id, name: typeof source.name === "string" ? source.name : undefined } : null;
}

/**
 * Enforces the category rules on POST /admin/product-categories before the core handler:
 * friendly validation, two-level hierarchy, duplicate name/handle checks, server-side
 * append rank, and an audit row on success.
 */
export async function categoryCreateGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): Promise<void> {
  try {
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const rows = await loadCategoryRows(req.scope);
    const roots = adminCategoryTree(rows) as unknown as CategoryNode[];
    const result = validateCategoryCreate(body, roots);
    if (!result.ok) {
      sendIssue(res, result.issue);
      return;
    }
    // Hand the normalized values (including the authoritative append rank) to the core
    // route validator/handler.
    Object.assign(body, result.normalized);
    req.body = body;
    applyNormalizedBody(req, result.normalized as unknown as Record<string, unknown>);
    const parentName = result.normalized.parent_category_id
      ? rows.find((row) => row.id === result.normalized.parent_category_id)?.name
      : null;
    // A legacy root may carry an empty mpath; repair it before the core handler derives
    // the new child's mpath from the parent.
    if (result.normalized.parent_category_id) {
      await normalizeCategoryPath(req.scope, result.normalized.parent_category_id);
    }
    wrapWriteResponse(req, res, {
      onSuccess: async (payload) => {
        const created = createdCategory(payload);
        if (created?.id) await normalizeCategoryPath(req.scope, created.id);
      },
      audit: (payload) => {
        const created = createdCategory(payload);
        if (!created?.id) return null;
        return {
          categoryId: created.id,
          categoryName: created.name ?? result.normalized.name,
          action: "created",
          actorId: actorIdOf(req),
          summary: parentName
            ? `Created subcategory “${result.normalized.name}” under “${parentName}”`
            : `Created category “${result.normalized.name}”`,
          detail: { ...result.normalized, parent_name: parentName },
        };
      },
    });
    next();
  } catch (error) {
    next(error as Error);
  }
}

function describeUpdate(before: { name: string; handle: string; description: string; parent_category_id: string | null; rank: number; is_active: boolean; is_internal: boolean }, update: CategoryUpdateInput, rows: Array<{ id: string; name: string }>): string[] {
  const changes: string[] = [];
  if (update.name !== before.name) changes.push(`name to “${update.name}”`);
  if (update.handle !== before.handle) changes.push(`handle to “${update.handle}”`);
  if (update.description !== before.description) changes.push("description");
  if (update.is_active !== undefined && update.is_active !== before.is_active) {
    changes.push(update.is_active ? "status to Active" : "status to Inactive");
  }
  if (update.is_internal !== undefined && update.is_internal !== before.is_internal) {
    changes.push(update.is_internal ? "visibility to Internal" : "visibility to Public");
  }
  if (update.parent_category_id !== undefined && update.parent_category_id !== before.parent_category_id) {
    const parentName = update.parent_category_id
      ? rows.find((row) => row.id === update.parent_category_id)?.name ?? update.parent_category_id
      : "Top level";
    changes.push(`parent to “${parentName}”`);
  }
  return changes;
}

/**
 * Enforces the same rules on POST /admin/product-categories/:id (edit, reorder, move),
 * normalizes the body and records a human-readable audit entry on success.
 */
export async function categoryUpdateGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): Promise<void> {
  try {
    const id = String((req.params as { id?: string } | undefined)?.id ?? "");
    const body = (req.body && typeof req.body === "object" ? req.body : {}) as Record<string, unknown>;
    const rows = await loadCategoryRows(req.scope);
    const roots = adminCategoryTree(rows) as unknown as CategoryNode[];
    const before = rows.find((row) => row.id === id);
    const result = validateCategoryUpdate(body, roots, id);
    if (!result.ok) {
      sendIssue(res, result.issue);
      return;
    }
    Object.assign(body, result.normalized);
    req.body = body;
    applyNormalizedBody(req, result.normalized as unknown as Record<string, unknown>);
    const changes = before ? describeUpdate(before, result.normalized, rows) : [];
    const targetParent = result.normalized.parent_category_id ?? null;
    wrapWriteResponse(req, res, {
      onSuccess: async () => {
        // Core move-to-top-level leaves mpath empty; repair the moved row (and its new
        // parent, if any) before the response is released.
        await normalizeCategoryPath(req.scope, id);
        if (targetParent) await normalizeCategoryPath(req.scope, targetParent);
      },
      audit: () => ({
        categoryId: id,
        categoryName: result.normalized.name,
        action: "updated",
        actorId: actorIdOf(req),
        summary: changes.length ? `Changed ${changes.join(", ")}` : "Saved category without changes",
        detail: { before: before ?? null, changes: result.normalized },
      }),
    });
    next();
  } catch (error) {
    next(error as Error);
  }
}

/**
 * Blocks deleting a parent category while it still has subcategories and records the
 * deletion in the audit trail.
 */
export async function categoryDeleteGuard(
  req: MedusaRequest,
  res: MedusaResponse,
  next: MedusaNextFunction,
): Promise<void> {
  try {
    const id = String((req.params as { id?: string } | undefined)?.id ?? "");
    const rows = await loadCategoryRows(req.scope);
    const existing = rows.find((row) => row.id === id);
    if (!existing) {
      res.status(404).json({ type: "category_not_found", code: "category_not_found", message: "Category not found." } as never);
      return;
    }
    const children = rows.filter((row) => row.parent_category_id === id);
    if (children.length > 0) {
      sendIssue(res, {
        status: 409,
        code: "category_has_children",
        message: `“${existing.name}” has ${children.length} subcategor${children.length === 1 ? "y" : "ies"}. Move or delete them first.`,
      });
      return;
    }
    wrapWriteResponse(req, res, {
      audit: () => ({
        categoryId: id,
        categoryName: existing.name,
        action: "deleted",
        actorId: actorIdOf(req),
        summary: `Deleted category “${existing.name}”`,
        detail: { before: existing, children_count: 0 },
      }),
    });
    next();
  } catch (error) {
    next(error as Error);
  }
}
