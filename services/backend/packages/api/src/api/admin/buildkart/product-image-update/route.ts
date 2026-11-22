import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { updateProductsWorkflow } from "@medusajs/core-flows";
import { hasPermission } from "../../../../lib/rbac";

type ImageRow = {
  sku?: string;
  image_url?: string;
};

type ImageUpdateBody = {
  rows?: ImageRow[];
};

type ImageUpdateResult = {
  row: number;
  sku: string;
  status: "updated" | "failed";
  product_id?: string;
  errors: string[];
};

const MAX_ROWS = 500;

const clean = (value: unknown) => String(value ?? "").trim();

/**
 * Bulk image update for existing products, keyed by variant SKU.
 *
 * Only the product thumbnail changes: price, stock, status, channel and the
 * seller offer are untouched. Rows are validated before any write, and the
 * update runs as one workflow call so a bad row cannot half-apply.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "master-product.create")) {
    res.status(403).json({ message: "Missing permission: product.create." } as never);
    return;
  }

  const body = (req.body ?? {}) as ImageUpdateBody;
  const rows = Array.isArray(body.rows) ? body.rows : [];
  if (rows.length === 0) {
    res.status(422).json({ message: "No rows supplied." } as never);
    return;
  }
  if (rows.length > MAX_ROWS) {
    res.status(422).json({
      message: `Update at most ${MAX_ROWS} rows per file; split this file and run the rest separately.`,
    } as never);
    return;
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const results: ImageUpdateResult[] = [];
  const updates = new Map<string, { sku: string; row: number }>();

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2;
    const sku = clean(row.sku);
    const imageUrl = clean(row.image_url);
    const errors: string[] = [];

    if (!sku) errors.push("sku is required");
    if (!imageUrl) {
      errors.push("image_url is required");
    } else if (!/^https?:\/\//i.test(imageUrl)) {
      errors.push("image_url must be an http(s) URL");
    }

    if (errors.length > 0) {
      results.push({ row: rowNumber, sku, status: "failed", errors });
      continue;
    }

    const { data: variants } = await query.graph({
      entity: "variant",
      fields: ["id", "sku", "product_id"],
      filters: { sku },
      pagination: { take: 1, skip: 0 },
    });
    const variant = (variants ?? [])[0] as
      | { product_id?: string }
      | undefined;
    if (!variant?.product_id) {
      results.push({
        row: rowNumber,
        sku,
        status: "failed",
        errors: [`SKU "${sku}" was not found`],
      });
      continue;
    }

    updates.set(variant.product_id, { sku, row: rowNumber });
    results.push({
      row: rowNumber,
      sku,
      status: "updated",
      product_id: variant.product_id,
      errors: [],
    });
  }

  if (updates.size > 0) {
    try {
      await updateProductsWorkflow(req.scope).run({
        input: {
          products: [...updates.entries()].map(([id, value]) => ({
            id,
            thumbnail: clean(rows[value.row - 2]?.image_url),
          })),
        },
      });
    } catch (error) {
      res.status(500).json({
        message: `Image update failed: ${(error as Error).message}`,
        results: results.map((row) =>
          row.status === "updated"
            ? { ...row, status: "failed", errors: ["Update did not commit"] }
            : row,
        ),
      } as never);
      return;
    }
  }

  const updated = results.filter((row) => row.status === "updated").length;
  res.json({
    totals: { rows: results.length, updated, failed: results.length - updated },
    results,
  } as never);
}
