/**
 * Phase 0 bootstrap — make the whole active catalogue purchasable in Tryton.
 *
 *   docker exec <experience-api> bun run src/scripts/tryton-bootstrap-catalogue.ts
 *
 * 1. Ensures the "Goods" product category exists and carries the Trading company's default
 *    expense (5000-…) and revenue (4000-…) accounts.
 * 2. Syncs every active SKU from the storefront catalogue into Tryton (product.template code = SKU).
 * 3. Marks each template purchasable with the Unit UoM and the Goods category so procurement
 *    purchase orders and supplier bills can be created for any live SKU.
 *
 * Runs with the primary Tryton account (TRYTON_USERNAME) because the scoped service users
 * cannot create product categories. Idempotent: existing templates are only updated when a
 * field is missing.
 */
import { loadConfig } from "../config.js";
import { TrytonClient } from "../tryton/client.js";

type CatalogueProduct = {
  title?: string;
  variants?: Array<{ sku?: string | null; best_price?: { unit_amount_minor?: number } | null }>;
  best_price?: { sku?: string; unit_amount_minor?: number } | null;
};

const config = loadConfig(process.env);
const tradingCompanyId = config.trytonTradingCompanyId;
const client = new TrytonClient(config);
client.setContext({ company: tradingCompanyId, companies: [tradingCompanyId] });
const API = "http://localhost:9020";

async function findAccount(companyId: number, exactCode: string, prefix: string): Promise<number> {
  const exact = await client.search(
    "account.account",
    [["code", "=", exactCode], ["company", "=", companyId]],
    1,
  );
  if (exact.length) return exact[0];
  const all = await client.search("account.account", [["company", "=", companyId]], 500);
  const rows = await client.read("account.account", all, ["id", "code"]);
  const candidates = rows
    .filter((row) => typeof row.code === "string" && row.code.startsWith(prefix))
    .sort((a, b) => String(a.code).localeCompare(String(b.code)));
  if (!candidates.length) {
    throw new Error(`No account with code ${exactCode} or prefix ${prefix} for company ${companyId}`);
  }
  return Number(candidates[0].id);
}

async function ensureCategory(expenseId: number, revenueId: number): Promise<number> {
  const ids = await client.search("product.category", [["code", "=", "GOODS"]], 1);
  let categoryId: number;
  if (ids.length) {
    categoryId = ids[0];
  } else {
    categoryId = await client.create("product.category", { name: "Goods", code: "GOODS" });
    console.log("created product.category GOODS id=", categoryId);
  }
  const [row] = await client
    .read("product.category", [categoryId], ["account_expense", "account_revenue"])
    .catch(() => [{} as Record<string, unknown>]);
  const needsExpense = !row?.account_expense;
  const needsRevenue = !row?.account_revenue;
  if (needsExpense || needsRevenue) {
    try {
      await client.write("product.category", [categoryId], {
        account_expense: expenseId,
        account_revenue: revenueId,
      });
      console.log("category accounts set via product.category write");
    } catch (error) {
      console.log("product.category write failed:", (error as Error).message.slice(0, 220));
      try {
        await client.create("product.category.account" as never, {
          category: categoryId,
          company: tradingCompanyId,
          account_expense: expenseId,
          account_revenue: revenueId,
        } as never);
        console.log("category accounts created via product.category.account");
      } catch (second) {
        console.log("product.category.account fallback failed:", (second as Error).message.slice(0, 220));
      }
    }
  } else {
    console.log("category GOODS already has accounts");
  }
  const [after] = await client
    .read("product.category", [categoryId], ["account_expense", "account_revenue"])
    .catch(() => [{} as Record<string, unknown>]);
  console.log("category state:", JSON.stringify({
    account_expense: after?.account_expense ?? null,
    account_revenue: after?.account_revenue ?? null,
  }));
  return categoryId;
}

async function fetchCatalogue(): Promise<Array<{ sku: string; name: string; priceMinor: number }>> {
  const out = new Map<string, { sku: string; name: string; priceMinor: number }>();
  let offset = 0;
  for (let page = 0; page < 20; page += 1) {
    const res = await fetch(`${API}/v1/products?limit=250&offset=${offset}`);
    if (!res.ok) throw new Error(`catalogue fetch failed ${res.status}`);
    const body = (await res.json()) as { products?: CatalogueProduct[] };
    const products = body.products ?? [];
    for (const product of products) {
      const title = product.title ?? "";
      let added = false;
      for (const variant of product.variants ?? []) {
        const sku = (variant.sku ?? "").trim();
        if (!sku) continue;
        out.set(sku.toUpperCase(), {
          sku,
          name: title || sku,
          priceMinor: Number(variant.best_price?.unit_amount_minor ?? 0),
        });
        added = true;
      }
      if (!added && product.best_price?.sku) {
        out.set(product.best_price.sku.toUpperCase(), {
          sku: product.best_price.sku,
          name: title || product.best_price.sku,
          priceMinor: Number(product.best_price.unit_amount_minor ?? 0),
        });
      }
    }
    if (products.length < 250) break;
    offset += 250;
  }
  return [...out.values()];
}

const expenseId = await findAccount(tradingCompanyId, "5000", "5");
const revenueId = await findAccount(tradingCompanyId, "4000", "4");
console.log("accounts:", { expenseId, revenueId });
const categoryId = await ensureCategory(expenseId, revenueId);
const uomIds = await client.search("product.uom", [["name", "=", "Unit"]], 1);
if (!uomIds.length) throw new Error("Unit UoM not found in Tryton");
const unitId = uomIds[0];

const catalogue = await fetchCatalogue();
console.log("active catalogue SKUs:", catalogue.length);

let created = 0;
let updated = 0;
let already = 0;
let failed = 0;
for (const item of catalogue) {
  try {
    const existing = await client.search("product.template", [["code", "=", item.sku]], 1);
    let templateId: number;
    if (existing.length) {
      templateId = existing[0];
    } else {
      templateId = await client.create("product.template", {
        name: item.name,
        type: "goods",
        default_uom: unitId,
        code: item.sku,
      });
      const productIds = await client.search("product.product", [["template", "=", templateId]], 1);
      if (!productIds.length) {
        await client.create("product.product", { template: templateId });
      }
      created += 1;
    }
    const [template] = await client.read("product.template", [templateId], [
      "purchasable",
      "purchase_uom",
      "account_category",
      "salable",
      "sale_uom",
    ]);
    const patch: Record<string, unknown> = {};
    if (!template.purchasable) patch.purchasable = true;
    if (!template.purchase_uom) patch.purchase_uom = unitId;
    if (!template.account_category) patch.account_category = categoryId;
    if (!template.salable) patch.salable = true;
    if (!template.sale_uom) patch.sale_uom = unitId;
    if (Object.keys(patch).length) {
      await client.write("product.template", [templateId], patch);
      updated += 1;
    } else {
      already += 1;
    }
  } catch (error) {
    failed += 1;
    console.log(`FAILED ${item.sku}: ${(error as Error).message.slice(0, 200)}`);
  }
}
console.log(JSON.stringify({ created, updated, already, failed, total: catalogue.length }));
const total = await client.search("product.template", [], 500);
console.log("product.template rows in Tryton:", total.length);
process.exit(failed > 0 ? 1 : 0);
