import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys, Modules } from "@medusajs/framework/utils";
import { MercurModules } from "@mercurjs/types";
import { hasPermission } from "../../../../../../lib/rbac";

type Scope = AuthenticatedMedusaRequest["scope"];

type SellerIdRow = { seller_id?: string | null };
type IdRow = { id: string };
type SellerRow = { id: string; name?: string | null };

/**
 * Which seller an order belongs to.
 *
 * Mercur writes the order→seller link while a cart completes, because that is the only path where
 * the seller is known: the cart carries the offer. An order created in the admin has no cart, so it
 * has no link — and the orders list, which counts sellers through that link, shows "0 stores".
 *
 * Nothing can infer the seller either: one variant can be offered by several sellers, and the order
 * does not record which one was meant. So the answer is to ask, once, and write the same link the
 * checkout path would have written.
 */

async function sellerIdsFor(scope: Scope, orderId: string): Promise<string[]> {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "order_seller",
    fields: ["seller_id"],
    filters: { order_id: orderId },
  });
  return ((data ?? []) as SellerIdRow[])
    .map((row) => row.seller_id)
    .filter((value): value is string => typeof value === "string" && value.length > 0);
}

async function orderExists(scope: Scope, orderId: string): Promise<boolean> {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "order",
    fields: ["id"],
    filters: { id: orderId },
  });
  return ((data ?? []) as IdRow[]).some((row) => row.id === orderId);
}

async function sellersById(scope: Scope, ids: string[]): Promise<SellerRow[]> {
  if (ids.length === 0) return [];
  const query = scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "seller",
    fields: ["id", "name", "deleted_at"],
    filters: { id: ids },
  });
  return ((data ?? []) as SellerRow[]).map((row) => ({
    id: row.id,
    name: row.name ?? row.id,
  }));
}

export async function GET(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "order.read")) {
    res.status(403).json({ message: "Missing permission: order.read." } as never);
    return;
  }
  const orderId = String(req.params.id ?? "");
  if (!orderId || !(await orderExists(req.scope, orderId))) {
    res.status(404).json({ message: `Order not found: ${orderId}` } as never);
    return;
  }
  const sellerIds = await sellerIdsFor(req.scope, orderId);
  res.json({
    order_id: orderId,
    seller_ids: sellerIds,
    sellers: await sellersById(req.scope, sellerIds),
  } as never);
}

export async function POST(
  req: AuthenticatedMedusaRequest<{ seller_id?: unknown }>,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "order.fulfil")) {
    res.status(403).json({ message: "Missing permission: order.fulfil." } as never);
    return;
  }
  const orderId = String(req.params.id ?? "");
  const sellerId = String((req.body ?? {}).seller_id ?? "").trim();
  if (!orderId || !(await orderExists(req.scope, orderId))) {
    res.status(404).json({ message: `Order not found: ${orderId}` } as never);
    return;
  }
  if (!sellerId) {
    res.status(400).json({ message: "A seller_id is required." } as never);
    return;
  }

  const [seller] = await sellersById(req.scope, [sellerId]);
  if (!seller) {
    // A typo must not create a link to a seller that does not exist: the orders list would then
    // report a store nobody can open.
    res.status(400).json({ message: `Unknown seller: ${sellerId}` } as never);
    return;
  }

  const existing = await sellerIdsFor(req.scope, orderId);
  if (existing.length === 1 && existing[0] === sellerId) {
    res.json({ order_id: orderId, seller_id: sellerId, replaced: [] } as never);
    return;
  }

  const remoteLink = req.scope.resolve(ContainerRegistrationKeys.REMOTE_LINK);
  if (existing.length > 0) {
    await remoteLink.dismiss(
      existing.map((id) => ({
        [Modules.ORDER]: { order_id: orderId },
        [MercurModules.SELLER]: { seller_id: id },
      })),
    );
  }
  await remoteLink.create([
    {
      [Modules.ORDER]: { order_id: orderId },
      [MercurModules.SELLER]: { seller_id: sellerId },
    },
  ]);

  res.json({
    order_id: orderId,
    seller_id: sellerId,
    replaced: existing.filter((id) => id !== sellerId),
  } as never);
}
