import type {
  AuthenticatedMedusaRequest,
  MedusaResponse,
} from "@medusajs/framework/http";
import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import {
  deleteProductsWorkflow,
  updateInventoryLevelsWorkflow,
} from "@medusajs/core-flows";
import {
  StudioError,
  saveStudioProduct,
  studioErrorResponse,
  type StudioSaveInput,
} from "../../../../lib/product-studio";
import { updateOfferPricing } from "../../../../lib/offer-pricing";
import { isB2bPricingConfigured, saveB2bPricing } from "../../../../lib/b2b-pricing";
import { parseImportB2bPricing } from "../../../../lib/product-import-b2b";
import {
  duplicateSkuIndexes,
  parseImportStock,
  productHandlePreview,
  resolveImportChannels,
  type SalesChannelOption,
} from "../../../../lib/product-import-channels";
import { hasPermission } from "../../../../lib/rbac";

type ImportRow = {
  product_title?: string;
  card_subtitle?: string;
  description?: string;
  category?: string;
  brand?: string;
  manufacturer?: string;
  model_number?: string;
  product_type?: string;
  hsn_code?: string;
  unit_of_measure?: string;
  image_url?: string;
  tags?: string;
  specifications?: string;
  variant_name?: string;
  variant_sku?: string;
  variant_description?: string;
  variant_image_url?: string;
  seller?: string;
  b2c_list_price?: string;
  b2c_selling_price?: string;
  b2b_list_price?: string;
  b2b_selling_price?: string;
  b2b_moq?: string;
  b2b_tiers?: string;
  stock_quantity?: string;
  channel?: string;
  image_file?: string;
  variant_image_file?: string;
};

type ImportBody = {
  mode?: "validate" | "apply";
  rows?: ImportRow[];
};

type RowResult = {
  row: number;
  sku: string;
  status: "ready" | "created" | "failed";
  product_id?: string;
  errors: string[];
};

const clean = (value: unknown) => String(value ?? "").trim();
const moneyMinor = (value: string) => {
  const amount = Number(value);
  return Number.isFinite(amount) && amount > 0 ? Math.round(amount * 100) : null;
};

function parseSpecs(raw: string) {
  return raw
    .split("|")
    .map((entry) => entry.trim())
    .filter(Boolean)
    .map((entry) => {
      const [name, value, unit] = entry.split("=");
      return {
        name: clean(name),
        value: clean(value),
        unit: clean(unit),
      };
    })
    .filter((spec) => spec.name && spec.value);
}

/**
 * CSV import for Product Studio. One row = one product with one variant.
 * The imported product travels through the same save path as the studio, so publication,
 * channel assignment, offer provisioning, starter stock and audit are identical.
 */
export async function POST(
  req: AuthenticatedMedusaRequest,
  res: MedusaResponse,
): Promise<void> {
  if (!hasPermission(req, "master-product.create")) {
    res.status(403).json({ message: "Missing permission: product.create." } as never);
    return;
  }
  const body = (req.body ?? {}) as ImportBody;
  const mode = body.mode === "apply" ? "apply" : "validate";
  const incomingRows = Array.isArray(body.rows) ? body.rows : [];
  const MAX_IMPORT_ROWS = 500;
  if (incomingRows.length > MAX_IMPORT_ROWS) {
    res.status(422).json({
      message: `Import at most ${MAX_IMPORT_ROWS} rows per file; split this file and import the rest separately.`,
    } as never);
    return;
  }
  const rows = incomingRows;
  if (rows.length === 0) {
    res.status(422).json({ message: "No rows supplied." } as never);
    return;
  }

  const query = req.scope.resolve(ContainerRegistrationKeys.QUERY);
  const [{ data: categories }, { data: sellers }, { data: channels }] =
    await Promise.all([
      query.graph({
        entity: "product_category",
        fields: ["id", "name"],
        pagination: { take: 500, skip: 0 },
      }),
      query.graph({
        entity: "seller",
        fields: ["id", "name"],
        pagination: { take: 200, skip: 0 },
      }),
      query.graph({
        entity: "sales_channel",
        fields: ["id", "name", "is_disabled"],
        pagination: { take: 50, skip: 0 },
      }),
    ]);

  const categoryIdByName = new Map<string, string>(
    (categories ?? []).map((row: any) => [
      String(row.name ?? "").trim().toLowerCase(),
      String(row.id),
    ]),
  );
  const sellerIdByName = new Map<string, string>(
    (sellers ?? []).map((row: any) => [
      String(row.name ?? "").trim().toLowerCase(),
      String(row.id),
    ]),
  );
  const actorId =
    (req.auth_context as { actor_id?: string } | undefined)?.actor_id ??
    "admin_console";

  const results: RowResult[] = [];
  // Validate used to mark both copies of a repeated SKU "ready"; apply then
  // failed the second one, so the button promised more than the file could make.
  const duplicateRows = new Set(duplicateSkuIndexes(rows));

  // Medusa derives the product handle from the title and rejects a duplicate. Titles that
  // differ only by punctuation ("2.5 µF" vs "25 µF") collide, which used to surface only
  // at apply. Check the same preview here, against the catalogue and within the file.
  const { data: handleRows } = await query.graph({
    entity: "product",
    fields: ["id", "handle", "title"],
    pagination: { take: 2000, skip: 0 },
  });
  const handleOwners = new Map<string, string>(
    (handleRows ?? []).map((row: any) => [
      String(row.handle ?? "").toLowerCase(),
      String(row.title ?? row.handle ?? ""),
    ]),
  );
  const fileHandles = new Map<string, number>();

  // Configuration preflight: a missing B2B group is a batch-level problem, so
  // fail the rows that need it before anything is written. Otherwise the error
  // surfaces only after the product has been created and published.
  const b2bConfigured = await isB2bPricingConfigured(req.scope);

  for (const [index, row] of rows.entries()) {
    const rowNumber = index + 2; // header is line 1
    const sku = clean(row.variant_sku);
    const errors: string[] = [];

    const title = clean(row.product_title);
    const previewHandle = title ? productHandlePreview(title) : "";
    if (previewHandle) {
      const owner = handleOwners.get(previewHandle);
      if (owner) {
        errors.push(
          `product title produces the handle "${previewHandle}", already used by "${owner}" - change the title`,
        );
      }
      const previousRow = fileHandles.get(previewHandle);
      if (previousRow) {
        errors.push(
          `product title produces the same handle as row ${previousRow} ("${previewHandle}")`,
        );
      } else {
        fileHandles.set(previewHandle, rowNumber);
      }
    }
    const variantName = clean(row.variant_name) || "Default";
    const categoryName = clean(row.category);
    const sellerName = clean(row.seller);
    const listMajor = clean(row.b2c_list_price);
    const sellingMajor = clean(row.b2c_selling_price);

    if (!title) errors.push("product_title is required");
    if (!sku) errors.push("variant_sku is required");
    if (!variantName) errors.push("variant_name is required");
    if (!categoryName) errors.push("category is required");
    if (!sellerName) errors.push("seller is required");
    if (!listMajor) errors.push("b2c_list_price is required");
    if (!sellingMajor) errors.push("b2c_selling_price is required");
    if (duplicateRows.has(index)) {
      errors.push(
        `SKU "${sku}" appears more than once in this file - keep one row per SKU`,
      );
    }

    const categoryId = categoryIdByName.get(categoryName.toLowerCase());
    const sellerId =
      sellerIdByName.get(sellerName.toLowerCase()) ??
      ((sellers ?? []).find(
        (row: any) => String(row.id).toLowerCase() === sellerName.toLowerCase(),
      )?.id as string | undefined);
    const listMinor = moneyMinor(listMajor);
    const sellingMinor = moneyMinor(sellingMajor);

    if (categoryName && !categoryId) {
      errors.push(`category "${categoryName}" was not found`);
    }
    if (sellerName && !sellerId) {
      errors.push(`seller "${sellerName}" was not found`);
    }
    if (listMajor && listMinor === null) {
      errors.push("b2c_list_price must be a positive number");
    }
    if (sellingMajor && sellingMinor === null) {
      errors.push("b2c_selling_price must be a positive number");
    }
    // Prices below one paisa round to zero minor units and are rejected later
    // by the pricing guard, after the product exists. Fail them in preflight.
    if (listMinor !== null && listMinor < 1) {
      errors.push("b2c_list_price must be at least 0.01");
    }
    if (sellingMinor !== null && sellingMinor < 1) {
      errors.push("b2c_selling_price must be at least 0.01");
    }
    if (listMinor !== null && sellingMinor !== null && sellingMinor > listMinor) {
      errors.push("b2c_selling_price cannot exceed b2c_list_price");
    }

    // Resolve the channel in preflight (apply reuses the same answer). A row
    // that cannot be placed in a channel must fail here: creating it anyway
    // publishes a product that no storefront page can open.
    const channelPlan = resolveImportChannels({
      requested: row.channel,
      channels: (channels ?? []) as SalesChannelOption[],
      configuredStorefrontId:
        process.env.MEDUSA_B2C_SALES_CHANNEL_ID?.trim() || null,
    });
    if (!channelPlan.ok) errors.push(channelPlan.error);

    // A blank cell means "keep the starter stock"; only an explicit number
    // overrides it. Reading a blank as 0 imported every product as out of
    // stock while the row still reported success.
    const stock = parseImportStock(row.stock_quantity);
    if (stock.error) errors.push(stock.error);

    // Local image references are resolved by the admin page before import. A
    // raw filename reaching the API means the upload step was skipped; storing
    // it as a URL would produce a broken product image.
    const imageFile = clean(row.image_file);
    const variantImageFile = clean(row.variant_image_file);
    if (imageFile) {
      errors.push(
        `image_file "${imageFile}" must be uploaded before import; select it in the Images step.`,
      );
    }
    if (variantImageFile) {
      errors.push(
        `variant_image_file "${variantImageFile}" must be uploaded before import; select it in the Images step.`,
      );
    }

    // Validate B2B columns before any write. Apply mode must fail here too, or a bad tier would
    // throw after the product and B2C price were already created.
    const b2b = parseImportB2bPricing(row);
    errors.push(...b2b.errors);
    if (b2b.pricing && !b2bConfigured) {
      errors.push(
        "B2B Trade Customers group is not configured. Create it under Settings -> Customer groups before importing B2B pricing.",
      );
    }

    if (sku) {
      const { data: existing } = await query.graph({
        entity: "variant",
        fields: ["id", "sku"],
        filters: { sku },
        pagination: { take: 1, skip: 0 },
      });
      if ((existing ?? []).length > 0) {
        errors.push(`SKU "${sku}" already exists - edit that product in the studio`);
      }

      // Soft-deleted products keep their inventory item and offer. A new variant
      // can pass the check above and still fail during offer provisioning on the
      // unique inventory SKU, leaving a created product behind.
      const { data: inventoryRows } = await query.graph({
        entity: "inventory_item",
        fields: ["id", "sku"],
        filters: { sku },
        pagination: { take: 1, skip: 0 },
      });
      if ((inventoryRows ?? []).length > 0) {
        errors.push(
          `SKU "${sku}" is still held by an existing inventory item - remove the old offer or use a new SKU`,
        );
      }

      if (sellerId) {
        const { data: offerRows } = await query.graph({
          entity: "offer",
          fields: ["id", "sku"],
          filters: { sku, seller_id: sellerId },
          pagination: { take: 1, skip: 0 },
        });
        if ((offerRows ?? []).length > 0) {
          errors.push(`SKU "${sku}" is already listed by this seller`);
        }
      }
    }

    if (errors.length > 0) {
      results.push({ row: rowNumber, sku, status: "failed", errors });
      continue;
    }
    if (mode === "validate") {
      results.push({ row: rowNumber, sku, status: "ready", errors: [] });
      continue;
    }

    let createdProductId: string | null = null;
    try {
      const input: StudioSaveInput = {
        title,
        subtitle: clean(row.card_subtitle) || null,
        description: clean(row.description) || null,
        category_id: categoryId ?? null,
        brand: clean(row.brand) || null,
        manufacturer: clean(row.manufacturer) || null,
        model_number: clean(row.model_number) || null,
        product_type: clean(row.product_type) || null,
        hsn_code: clean(row.hsn_code) || null,
        unit_of_measure: clean(row.unit_of_measure) || null,
        thumbnail: clean(row.image_url) || null,
        // A seller-created product is linked at product level, so the seller portal can find it.
        // CSV import is admin-run and must set the same link explicitly, with an audit reason.
        seller_id: sellerId,
        seller_provision_reason: `CSV import (${sku})`,
        tags: clean(row.tags)
          ? clean(row.tags)
              .split(";")
              .map((tag) => tag.trim())
              .filter(Boolean)
          : [],
        specifications: parseSpecs(clean(row.specifications)),
        variants: [
          {
            title: variantName,
            sku,
            details: clean(row.variant_description) || variantName,
            image_url: clean(row.variant_image_url) || null,
            seller_id: sellerId,
          },
        ],
        // Resolved in preflight so validate and apply agree. Never empty:
        // a product with no channel is published but invisible.
        sales_channel_ids: channelPlan.ok ? channelPlan.ids : [],
      };

      const saved = await saveStudioProduct(
        req.scope,
        "admin",
        actorId,
        null,
        null,
        input,
      );
      const productId = saved.product.id;
      createdProductId = productId;
      const offer = (saved.product.offers ?? []).find(
        (candidate: { sku?: string; id?: string }) =>
          candidate.sku === sku && candidate.id,
      );

      if (!offer?.id) {
        throw new StudioError(
          500,
          "Product was created but its seller offer was not provisioned.",
        );
      }

      // Price rows store major units (Medusa money contract); this API's boundary
      // is minor units, so pass the paise value and let updateOfferPricing convert.
      await updateOfferPricing(req.scope, offer.id, [
        { amount: sellingMinor!, currency_code: "inr" },
      ], {
        list_price_minor: listMinor!,
        gst_inclusive: true,
        enforce_policy: true,
        starts_at: null,
        ends_at: null,
      });

      if (b2b.pricing) {
        await saveB2bPricing(req.scope, offer.id, {
          ...b2b.pricing,
          starts_at: null,
          ends_at: null,
          gst_inclusive: true,
          reason: `CSV import (${sku})`,
        });
      }

      if (stock.value !== null) {
        const requestedStock = stock.value;
        try {
          const { data: sellerRows } = await query.graph({
            entity: "seller",
            fields: ["id", "stock_locations.id"],
            filters: { id: sellerId },
            pagination: { take: 1, skip: 0 },
          });
          const locationId =
            ((sellerRows?.[0] as { stock_locations?: Array<{ id?: string }> })
              ?.stock_locations ?? [])[0]?.id ?? null;
          const { data: items } = await query.graph({
            entity: "inventory_item",
            fields: ["id"],
            filters: { sku },
            pagination: { take: 1, skip: 0 },
          });
          const inventoryItemId = (items?.[0] as { id?: string } | undefined)?.id;
          if (locationId && inventoryItemId) {
            const { data: levels } = await query.graph({
              entity: "inventory_level",
              fields: ["id"],
              filters: {
                inventory_item_id: inventoryItemId,
                location_id: locationId,
              },
              pagination: { take: 1, skip: 0 },
            });
            const levelId = (levels?.[0] as { id?: string } | undefined)?.id;
            if (levelId) {
              await updateInventoryLevelsWorkflow(req.scope).run({
                input: {
                  updates: [
                    {
                      inventory_item_id: inventoryItemId,
                      location_id: locationId,
                      stocked_quantity: requestedStock,
                    },
                  ],
                } as never,
              });
            }
          }
        } catch (stockError) {
          console.warn("[product-import] stock override skipped:", (stockError as Error).message);
        }
      }

      results.push({ row: rowNumber, sku, status: "created", product_id: productId, errors: [] });
    } catch (error) {
      const { body: failure } = studioErrorResponse(error);
      // A row that reports "failed" must not leave a published product behind.
      // Delete the partial product so the operator can correct the row and
      // retry with the same SKU instead of hunting for an orphan in the studio.
      let rollbackNote = "";
      if (createdProductId) {
        const createdId = createdProductId;
        try {
          await deleteProductsWorkflow(req.scope).run({
            input: { ids: [createdId] },
          } as never);
          createdProductId = null;
          rollbackNote =
            " The partially created product was unpublished and removed from the storefront. Its variant, offer and inventory item remain, so the SKU is still reserved - use a new SKU to retry this row.";
        } catch (rollbackError) {
          console.warn(
            "[product-import] rollback failed:",
            (rollbackError as Error).message,
          );
          rollbackNote = ` The product ${createdId} was created before this step failed and could not be rolled back - review it in Product Studio.`;
        }
      }
      results.push({
        row: rowNumber,
        sku,
        status: "failed",
        ...(createdProductId ? { product_id: createdProductId } : {}),
        errors: [`${failure.message}${rollbackNote}`],
      });
    }
  }

  const created = results.filter((row) => row.status === "created").length;
  const ready = results.filter((row) => row.status === "ready").length;
  const failed = results.filter((row) => row.status === "failed").length;
  res.json({
    mode,
    totals: { rows: results.length, created, ready, failed },
    results,
  } as never);
}
