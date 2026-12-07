import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { hasPermission } from "../../../../lib/rbac";

type OrderRow = {
  id: string;
  display_id?: number | string | null;
  email?: string | null;
  total?: number | string | null;
  currency_code?: string | null;
  status?: string | null;
};

type ProductRow = { id: string; title?: string | null; handle?: string | null };
type CustomerRow = {
  id: string;
  email?: string | null;
  first_name?: string | null;
  last_name?: string | null;
};

/**
 * Record search for the console's ⌘K dialog.
 *
 * The palette shipped with Mercur lists destinations only, so typing an order number there finds
 * nothing — the operator has to know which page to open first, then use that page's own search. This
 * endpoint answers the question they are actually asking: what is this number, email or name?
 *
 * It is deliberately small and read-only: five results per type, the fields needed to recognise the
 * record, and the id to open it. Permissions are checked per type, so a support role without
 * catalogue access does not get product titles back.
 */
const LIMIT = 5;

function text(value: unknown): string | null {
  return typeof value === "string" && value.length > 0 ? value : null;
}

function money(value: unknown): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (typeof value === "string" && value.trim() !== "") {
    const parsed = Number(value);
    return Number.isFinite(parsed) ? parsed : null;
  }
  return null;
}

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  const q = String(req.query.q ?? "").trim();
  // Below two characters the query matches nearly everything and tells the operator nothing.
  if (q.length < 2) {
    res.json({ query: q, orders: [], products: [], customers: [] } as never);
    return;
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const canReadOrders = hasPermission(req, "order.read");
  const canReadCatalogue = hasPermission(req, "catalogue.read") || hasPermission(req, "listing.update");
  const canReadCustomers =
    hasPermission(req, "order.read") || hasPermission(req, "activity.read");

  const orders: Array<Record<string, unknown>> = [];
  if (canReadOrders) {
    const { data } = await query.graph({
      entity: "order",
      fields: ["id", "display_id", "email", "total", "currency_code", "status"],
      filters: { q } as never,
      pagination: { take: LIMIT, skip: 0 },
    });
    for (const row of (data ?? []) as OrderRow[]) {
      orders.push({
        id: row.id,
        display_id: row.display_id ?? null,
        email: text(row.email),
        total: money(row.total),
        currency_code: text(row.currency_code) ?? "inr",
        status: text(row.status),
      });
    }
  }

  const products: Array<Record<string, unknown>> = [];
  if (canReadCatalogue) {
    const { data } = await query.graph({
      entity: "product",
      fields: ["id", "title", "handle"],
      filters: { q } as never,
      pagination: { take: LIMIT, skip: 0 },
    });
    for (const row of (data ?? []) as ProductRow[]) {
      products.push({ id: row.id, title: text(row.title), handle: text(row.handle) });
    }
  }

  const customers: Array<Record<string, unknown>> = [];
  if (canReadCustomers) {
    const { data } = await query.graph({
      entity: "customer",
      fields: ["id", "email", "first_name", "last_name"],
      filters: { q } as never,
      pagination: { take: LIMIT, skip: 0 },
    });
    for (const row of (data ?? []) as CustomerRow[]) {
      const name = [text(row.first_name), text(row.last_name)].filter(Boolean).join(" ");
      customers.push({ id: row.id, email: text(row.email), name: name || null });
    }
  }

  res.json({ query: q, orders, products, customers } as never);
}
