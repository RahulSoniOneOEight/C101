import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { experienceAdminFetch } from "../../../../../../lib/experience-admin";
import { hasPermission } from "../../../../../../lib/rbac";
import {
  loadSellerNames,
  sellerDisplayName,
} from "../../../../../../lib/seller-names";

/** Admin-vs-Tryton COD dues/receipts reconciliation monitor. */
export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "reconciliation.read")) {
    res.status(403).json({ message: "Missing permission: reconciliation.read." } as never);
    return;
  }
  const query = new URLSearchParams();
  for (const key of ["period", "company", "seller_id"]) {
    const value = req.query[key];
    if (typeof value === "string" && value) query.set(key, value);
  }
  const result = await experienceAdminFetch("/v1/admin/finance/reconciliation/cod", {
    method: "GET",
    actorId: req.auth_context?.actor_id,
    query: query.toString() || undefined,
  });
  if (result.status >= 400) {
    res.status(result.status).json(result.body as never);
    return;
  }
  const body = result.body as {
    rows?: Array<Record<string, unknown> & { sellerId?: string }>;
    [key: string]: unknown;
  };
  const rows = Array.isArray(body.rows) ? body.rows : [];
  const sellerNames = await loadSellerNames(
    req.scope,
    rows.map((row) => row.sellerId),
  );
  res.status(result.status).json({
    ...body,
    rows: rows.map((row) => ({
      ...row,
      seller_name: row.sellerId
        ? sellerDisplayName(sellerNames, row.sellerId)
        : null,
    })),
  });
}
