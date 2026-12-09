import { decimalToMinor } from "./bank-matching.js";

export interface StockValuationRpc {
  search(model: string, domain: unknown[], limit?: number): Promise<number[]>;
  read(model: string, ids: number[], fields: string[]): Promise<Record<string, unknown>[]>;
  setContext?(context: Record<string, unknown>): void;
  clearRuleCache?(): Promise<void>;
}

export interface StockValuationLocationRow {
  locationId: number;
  locationName: string;
  quantity: number;
  valueMinor: number;
}

export interface StockValuationProductRow {
  productId: number;
  sku: string;
  name: string;
  quantity: number;
  valueMinor: number;
  averageCostMinor: number | null;
  locations: StockValuationLocationRow[];
}

export interface StockValuationReport {
  companyName: string;
  asOf: string;
  currency: "INR";
  method: "weighted_average_gl_backed";
  products: StockValuationProductRow[];
  totalQuantity: number;
  totalValueMinor: number;
  glInventoryMinor: number;
  unallocatedGlMinor: number;
  differenceMinor: number;
  tied: boolean;
  /** Diagnostic: value from each move's recorded cost_price, not the GL. */
  costLayerValueMinor: number;
  costLayerDifferenceMinor: number;
}

export interface LoadStockValuationInput {
  companyName: string;
  asOf?: string;
}

const INVENTORY_ACCOUNT_CODE = "1100";
const INTERNAL_LOCATION_TYPES = new Set(["storage", "warehouse"]);

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  if (Array.isArray(value) && value.length > 0) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

function decimalString(value: unknown): string {
  if (value && typeof value === "object" && "decimal" in value) {
    return String((value as { decimal: unknown }).decimal);
  }
  return String(value ?? "0");
}

async function resolveCompanyId(
  client: StockValuationRpc,
  companyName: string,
): Promise<number> {
  const parties = await client.search("party.party", [["name", "=", companyName]], 5);
  for (const party of parties) {
    const companies = await client.search("company.company", [["party", "=", party]], 1);
    if (companies.length) return companies[0];
  }
  throw new Error(`Unknown Tryton company: ${companyName}`);
}

export async function loadStockValuation(
  client: StockValuationRpc,
  input: LoadStockValuationInput,
): Promise<StockValuationReport> {
  const asOf = input.asOf ?? new Date().toISOString().slice(0, 10);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(asOf)) throw new Error("asOf must be YYYY-MM-DD");

  const companyId = await resolveCompanyId(client, input.companyName);
  client.setContext?.({ company: companyId, companies: [companyId] });
  await client.clearRuleCache?.();

  const moveIds = await client.search("stock.move", [
    ["company", "=", companyId],
    ["state", "=", "done"],
  ], 20000);
  const moves = moveIds.length
    ? await client.read("stock.move", moveIds, [
      "id",
      "product",
      "from_location",
      "to_location",
      "quantity",
      "cost_price",
    ])
    : [];

  const locationIds = [
    ...new Set(
      moves.flatMap(move =>
        [idOf(move.from_location), idOf(move.to_location)]
          .filter((id): id is number => id !== null),
      ),
    ),
  ];
  const locations = locationIds.length
    ? await client.read("stock.location", locationIds, ["id", "name", "type"])
    : [];
  const locationById = new Map(locations.map(location => [Number(location.id), location]));

  const productIds = [
    ...new Set(
      moves
        .map(move => idOf(move.product))
        .filter((id): id is number => id !== null),
    ),
  ];
  const products = productIds.length
    ? await client.read("product.product", productIds, ["id", "code", "template"])
    : [];
  const templateIds = [
    ...new Set(
      products
        .map(product => idOf(product.template))
        .filter((id): id is number => id !== null),
    ),
  ];
  const templates = templateIds.length
    ? await client.read("product.template", templateIds, ["id", "name"])
    : [];
  const templateNameById = new Map(
    templates.map(template => [Number(template.id), String(template.name ?? "")]),
  );
  const productById = new Map(products.map(product => [Number(product.id), product]));

  const quantityByProduct = new Map<number, number>();
  const quantityByProductLocation = new Map<number, Map<number, number>>();
  const costLayerByProduct = new Map<number, number>();

  for (const move of moves) {
    const productId = idOf(move.product);
    if (!productId) continue;
    const quantity = Number(decimalString(move.quantity));
    if (!Number.isFinite(quantity) || quantity === 0) continue;
    const costMinor = Math.round(Number(decimalString(move.cost_price)) * 100);
    const from = locationById.get(idOf(move.from_location) ?? 0);
    const to = locationById.get(idOf(move.to_location) ?? 0);
    const fromInternal = INTERNAL_LOCATION_TYPES.has(String(from?.type ?? ""));
    const toInternal = INTERNAL_LOCATION_TYPES.has(String(to?.type ?? ""));
    const locationsForProduct =
      quantityByProductLocation.get(productId) ?? new Map<number, number>();

    let signedQuantity = 0;
    if (toInternal) {
      signedQuantity += quantity;
      const locationId = Number(to!.id);
      locationsForProduct.set(locationId, (locationsForProduct.get(locationId) ?? 0) + quantity);
    }
    if (fromInternal) {
      signedQuantity -= quantity;
      const locationId = Number(from!.id);
      locationsForProduct.set(locationId, (locationsForProduct.get(locationId) ?? 0) - quantity);
    }
    if (signedQuantity === 0) continue;

    quantityByProduct.set(productId, (quantityByProduct.get(productId) ?? 0) + signedQuantity);
    quantityByProductLocation.set(productId, locationsForProduct);
    const costValue = Math.round(signedQuantity * costMinor);
    costLayerByProduct.set(
      productId,
      (costLayerByProduct.get(productId) ?? 0) + costValue,
    );
  }

  const accountMoveIds = await client.search("account.move", [
    ["company", "=", companyId],
    ["state", "=", "posted"],
    ["date", "<=", asOf],
  ], 20000);
  const accountMoves = accountMoveIds.length
    ? await client.read("account.move", accountMoveIds, ["id", "origin", "lines"])
    : [];
  const lineIds = [
    ...new Set(
      accountMoves.flatMap(move =>
        Array.isArray(move.lines) ? move.lines.map(Number).filter(Number.isSafeInteger) : [],
      ),
    ),
  ];
  const lines = lineIds.length
    ? await client.read("account.move.line", lineIds, ["id", "account", "debit", "credit"])
    : [];
  const lineById = new Map(lines.map(line => [Number(line.id), line]));
  const accountIds = [
    ...new Set(
      lines.map(line => idOf(line.account)).filter((id): id is number => id !== null),
    ),
  ];
  const accounts = accountIds.length
    ? await client.read("account.account", accountIds, ["id", "code"])
    : [];
  const accountCodeById = new Map(
    accounts.map(account => [Number(account.id), String(account.code ?? "")]),
  );

  const stockMoveProduct = new Map<number, number>();
  for (const move of moves) {
    const productId = idOf(move.product);
    if (productId) stockMoveProduct.set(Number(move.id), productId);
  }

  let glInventoryMinor = 0;
  const glByProduct = new Map<number, number>();
  for (const accountMove of accountMoves) {
    const origin = String(accountMove.origin ?? "");
    const stockMoveId = origin.startsWith("stock.move,")
      ? Number(origin.slice("stock.move,".length))
      : null;
    const productId = stockMoveId ? stockMoveProduct.get(stockMoveId) ?? null : null;
    for (const lineId of Array.isArray(accountMove.lines) ? accountMove.lines : []) {
      const line = lineById.get(Number(lineId));
      if (!line) continue;
      const code = accountCodeById.get(idOf(line.account) ?? 0) ?? "";
      if (code !== INVENTORY_ACCOUNT_CODE) continue;
      const amount =
        Number(decimalToMinor(line.debit)) - Number(decimalToMinor(line.credit));
      glInventoryMinor += amount;
      if (productId) {
        glByProduct.set(productId, (glByProduct.get(productId) ?? 0) + amount);
      }
    }
  }

  const allProductIds = [
    ...new Set([...quantityByProduct.keys(), ...glByProduct.keys()]),
  ];
  const productRows: StockValuationProductRow[] = allProductIds
    .map(productId => {
      const product = productById.get(productId);
      const templateId = idOf(product?.template);
      const quantity = quantityByProduct.get(productId) ?? 0;
      const valueMinor = glByProduct.get(productId) ?? 0;
      const averageCostMinor = quantity !== 0 ? Math.round(valueMinor / quantity) : null;
      const locationQuantities = quantityByProductLocation.get(productId) ?? new Map();
      const locationsForProduct: StockValuationLocationRow[] = Array.from(
        locationQuantities.entries(),
      )
        .filter(([, locationQuantity]) => locationQuantity !== 0)
        .map(([locationId, locationQuantity]) => ({
          locationId,
          locationName: String(locationById.get(locationId)?.name ?? ""),
          quantity: locationQuantity,
          valueMinor:
            averageCostMinor === null
              ? 0
              : Math.round(locationQuantity * averageCostMinor),
        }));

      if (locationsForProduct.length) {
        const allocated = locationsForProduct.reduce(
          (sum, location) => sum + location.valueMinor,
          0,
        );
        locationsForProduct[locationsForProduct.length - 1].valueMinor += valueMinor - allocated;
      } else if (valueMinor !== 0) {
        locationsForProduct.push({
          locationId: 0,
          locationName: "No on-hand location",
          quantity: 0,
          valueMinor,
        });
      }

      return {
        productId,
        sku: String(product?.code ?? productId),
        name: String(templateNameById.get(templateId ?? 0) ?? ""),
        quantity,
        valueMinor,
        averageCostMinor,
        locations: locationsForProduct,
      };
    })
    .sort((left, right) => left.sku.localeCompare(right.sku));

  const totalQuantity = productRows.reduce((sum, product) => sum + product.quantity, 0);
  const totalValueMinor = productRows.reduce((sum, product) => sum + product.valueMinor, 0);
  const costLayerValueMinor = Array.from(costLayerByProduct.values())
    .reduce((sum, value) => sum + value, 0);
  const differenceMinor = glInventoryMinor - totalValueMinor;

  return {
    companyName: input.companyName,
    asOf,
    currency: "INR",
    method: "weighted_average_gl_backed",
    products: productRows,
    totalQuantity,
    totalValueMinor,
    glInventoryMinor,
    unallocatedGlMinor: differenceMinor,
    differenceMinor,
    tied: differenceMinor === 0,
    costLayerValueMinor,
    costLayerDifferenceMinor: costLayerValueMinor - totalValueMinor,
  };
}
