import { TrytonClient } from "./client.js";
import { TrytonPostingService } from "./posting.js";
import { decimalToMinor } from "./bank-matching.js";
import type { PoLineContext, ThreeWayBillLine, ThreeWayMatchInput } from "../finance/grn.js";
import type {
  PurchaseOrderAnalytics,
  PurchaseOrderLineAnalytics,
} from "../finance/purchase-analytics.js";

/**
 * Staging ERP integration: maps Medusa variants to Tryton products and models the
 * reservation lifecycle (reserve → commit/release) as Tryton stock moves. All records are
 * test data; accounting is projected only (test-clearing), never bank receipt.
 */

export interface ErpReference {
  system: "tryton";
  entity_type: string;
  entity_id: string | null;
  environment: string;
  test_data: boolean;
  status: string;
  observed_at: string;
}

export interface PurchaseLineSummary {
  id: number;
  productId: number | null;
  sku: string;
  productName: string;
  quantity: string;
  unit: string;
  unitPrice: string;
  amount: string;
}

export interface PurchaseInvoiceSummary {
  id: number;
  number: string | null;
  state: string;
  invoiceDate: string;
  amountToPay: string;
  totalAmount: string;
}

export interface PurchaseSummary {
  id: number;
  number: string | null;
  reference: string | null;
  partyId: number | null;
  partyName: string;
  state: string;
  shipmentState: string;
  invoiceState: string;
  purchaseDate: string;
  totalAmount: string;
  currencyId: number | null;
  lines: PurchaseLineSummary[];
  moves: Array<{ id: number; state: string; quantity: string }>;
  invoices: PurchaseInvoiceSummary[];
}

export interface CreatePurchaseInput {
  supplierCode: string;
  sku: string;
  quantity: number;
  unitPrice: string;
  date?: string;
  reference?: string | null;
}

export interface PurchaseGrnLine {
  lineId: number;
  productId: number | null;
  sku: string;
  productName: string;
  orderedQty: number;
  unit: string;
  unitId: number | null;
  unitPrice: string;
  unitPriceMinor: number;
  previouslyAcceptedQty: number;
  pendingMoveQty: number;
  moveIds: number[];
  doneMoveIds: number[];
  pendingMoveIds: number[];
}

export interface PurchaseGrnContext {
  purchaseId: number;
  number: string | null;
  reference: string | null;
  supplierCode: string | null;
  supplierName: string;
  partyId: number | null;
  company: number;
  state: string;
  shipmentState: string;
  invoiceState: string;
  currencyId: number | null;
  lines: PurchaseGrnLine[];
}

function round3(value: number): number {
  return Math.round(value * 1000) / 1000;
}

export interface SupplierBillSummary {
  invoiceId: number;
  number: string | null;
  state: string;
  supplierCode: string;
  supplierName: string | null;
  partyId: number | null;
  invoiceDate: string;
  paymentTermDate: string | null;
  totalMinor: number;
  untaxedMinor: number;
  taxMinor: number;
  amountToPayMinor: number;
  purchaseIds: number[];
  companyId: number | null;
}

export interface StockMovementSnapshot {
  onHandBySku: Map<string, number>;
  inTransitBySku: Map<string, number>;
  onOrderBySku: Map<string, number>;
  productNames: Map<string, string>;
}

export interface SupplierPaymentResult {
  invoiceId: number | null;
  invoiceNumber: string | null;
  amountMinor: number;
  moveId: number;
  moveNumber: string | null;
  payableLineId: number;
  bankLineId: number | null;
  paymentLines: number[];
  invoiceState: string | null;
  amountToPayMinor: number | null;
  reconciled: boolean;
}

function idOf(value: unknown): number | null {
  if (typeof value === "number" && Number.isSafeInteger(value) && value > 0) return value;
  if (typeof value === "string" && /^\d+$/.test(value)) return Number(value);
  if (Array.isArray(value) && value.length > 0) return idOf(value[0]);
  if (value && typeof value === "object" && "id" in value) {
    return idOf((value as { id: unknown }).id);
  }
  return null;
}

function decimalOf(value: unknown): string {
  if (value && typeof value === "object" && "decimal" in value) {
    return String((value as { decimal: unknown }).decimal);
  }
  return String(value ?? "0");
}

function dateOf(value: unknown): string {
  if (typeof value === "string" && /^\d{4}-\d{2}-\d{2}$/.test(value)) return value;
  if (value && typeof value === "object") {
    const date = value as { year?: unknown; month?: unknown; day?: unknown };
    if (
      Number.isInteger(date.year) &&
      Number.isInteger(date.month) &&
      Number.isInteger(date.day)
    ) {
      return `${date.year}-${String(date.month).padStart(2, "0")}-${String(date.day).padStart(2, "0")}`;
    }
  }
  return "";
}

export class TrytonErp {
  private productBySku = new Map<string, number>();
  private moveByRef = new Map<string, number>();
  private storageLocations?: Array<{ id: number; name: string }>;
  private sellerLocations = new Map<string, number>();
  private companyIdCache?: number;

  constructor(
    private readonly client: TrytonClient,
    private readonly username = "admin",
    /**
     * Fixes every operation to one company. Dedicated service users are
     * provisioned with a single-company scope, so the rule cache cannot flip.
     */
    private readonly defaultCompanyName?: string,
  ) {}

  private async uomId(): Promise<number> {
    const ids = await this.client.search("product.uom", [["name", "=", "Unit"]], 1);
    if (ids.length) return ids[0];
    const any = await this.client.search("product.uom", [], 1);
    if (!any.length) throw new Error("No unit of measure configured in Tryton");
    return any[0];
  }

  private async warehouseLocationId(): Promise<number> {
    const ids = await this.client.search("stock.location", [["type", "=", "warehouse"]], 1);
    if (!ids.length) throw new Error("No warehouse location in Tryton");
    return ids[0];
  }

  private async storageLocationId(): Promise<number> {
    const ids = await this.client.search(
      "stock.location",
      [["type", "=", "storage"], ["parent", "!=", null]],
      1,
    );
    if (ids.length) return ids[0];
    // Fall back to any non-warehouse storage location.
    const any = await this.client.search("stock.location", [["type", "=", "storage"]], 1);
    if (!any.length) throw new Error("No storage location in Tryton");
    return any[0];
  }

  private async companyId(): Promise<number> {
    if (this.companyIdCache) return this.companyIdCache;
    if (this.defaultCompanyName) {
      const companyId = await this.companyByName(this.defaultCompanyName);
      await this.setCompanyContext(companyId);
      this.companyIdCache = companyId;
      return companyId;
    }
    let companyId: number;
    const existing = await this.client.search("company.company", [], 1);
    if (existing.length) {
      companyId = existing[0];
    } else {
      // Minimal company setup: currency + party + company.
      let currency = await this.client.search("currency.currency", [["code", "=", "INR"]], 1);
      if (!currency.length) {
        const id = await this.client.create("currency.currency", {
          name: "Indian Rupee",
          code: "INR",
          symbol: "\u20b9",
          numeric_code: "356",
          digits: 2,
        });
        currency = [id];
      }
      const partyId = await this.client.create("party.party", { name: "BazarBee India" });
      companyId = await this.client.create("company.company", {
        party: partyId,
        currency: currency[0],
      });
    }

    // Bind the admin user to the company so record rules (e.g. "User in companies") pass.
    // Dedicated service users are provisioned with their company scope and cannot
    // write res.user, so this is best-effort.
    try {
      const users = await this.client.search("res.user", [["login", "=", this.username]], 1);
      if (users.length) {
        // many2many write uses [["add", [ids]]] command format.
        await this.client.write("res.user", users, {
          companies: [["add", [companyId]]],
        });
      }
    } catch {
      // Service users keep the scope set by provision-service-users.py.
    }
    // Record rules evaluate against the context company; set it globally.
    await this.setCompanyContext(companyId);
    this.companyIdCache = companyId;
    return companyId;
  }

  private async customerLocationId(): Promise<number> {
    const ids = await this.client.search("stock.location", [["type", "=", "customer"]], 1);
    if (ids.length) return ids[0];
    // Fall back to the warehouse storage location.
    return this.warehouseLocationId();
  }

  /** Resolve company, UoM and locations once at startup so concurrent reserves don't race setup. */
  async warmup(): Promise<void> {
    await this.companyId();
    await this.uomId();
    await this.storageLocationId();
    await this.customerLocationId();
  }

  async syncVariant(sku: string, name: string, priceMinor: number): Promise<number> {
    if (this.productBySku.has(sku)) return this.productBySku.get(sku)!;

    const existing = await this.client.search(
      "product.template",
      [["code", "=", sku]],
      1,
    );
    if (existing.length) {
      const products = await this.client.search(
        "product.product",
        [["template", "=", existing[0]]],
        1,
      );
      const productId = products.length ? products[0] : await this.createProduct(existing[0]);
      this.productBySku.set(sku, productId);
      return productId;
    }

    const uom = await this.uomId();
    const templateId = await this.client.create("product.template", {
      name,
      type: "goods",
      default_uom: uom,
      code: sku,
    });
    const productId = await this.createProduct(templateId);
    this.productBySku.set(sku, productId);
    return productId;
  }

  private async createProduct(templateId: number): Promise<number> {
    // `code` on product.product is read-only (derived from template); set only the template link.
    return this.client.create("product.product", { template: templateId });
  }

  private async findProductBySku(sku: string): Promise<number> {
    if (this.productBySku.has(sku)) return this.productBySku.get(sku)!;
    const templates = await this.client.search("product.template", [["code", "=", sku]], 1);
    if (!templates.length) {
      throw new Error(`Tryton product not found for SKU ${sku}`);
    }
    const products = await this.client.search(
      "product.product",
      [["template", "=", templates[0]]],
      1,
    );
    if (!products.length) {
      throw new Error(`Tryton variant not found for template ${templates[0]}`);
    }
    return products[0];
  }

  async reserve(checkoutRef: string, sku: string, quantity: number, sellerId?: string): Promise<number> {
    const reference = `reserve:${checkoutRef}:${sku}`;
    const existing = await this.client.search(
      "stock.move",
      [["bazarbee_reference", "=", reference]],
      1,
    );
    if (existing.length) return existing[0];

    const product = await this.findProductBySku(sku);
    const fromLocation = sellerId
      ? await this.sellerLocation(sellerId)
      : await this.storageLocationId();
    const toLocation = await this.customerLocationId();
    const company = await this.companyId();
    const unit = await this.uomId();
    const currencies = await this.client.search("currency.currency", [["code", "=", "INR"]], 1);
    const currency = currencies.length ? currencies[0] : 1;

    const moveId = await this.client.create("stock.move", {
      product,
      from_location: fromLocation,
      to_location: toLocation,
      quantity,
      unit,
      company,
      currency,
      unit_price: 0,
      bazarbee_reference: reference,
    });
    this.moveByRef.set(checkoutRef, moveId);
    return moveId;
  }

  /** Seller-owned stock is tracked in a dedicated storage location per seller. */
  async sellerLocation(sellerId: string): Promise<number> {
    const cached = this.sellerLocations.get(sellerId);
    if (cached) return cached;
    const code = `SELLER-${sellerId}`;
    const existing = await this.client.search("stock.location", [["code", "=", code]], 1);
    if (existing.length) {
      this.sellerLocations.set(sellerId, existing[0]);
      return existing[0];
    }
    const parent = await this.warehouseLocationId();
    const id = await this.client.create("stock.location", {
      name: `Seller ${sellerId}`,
      code,
      type: "storage",
      parent,
    });
    this.sellerLocations.set(sellerId, id);
    return id;
  }

  async commit(moveId: number): Promise<void> {
    // "assigned" commits the reservation (allocates stock) without requiring cost-price
    // valuation; "done" would require product cost prices which the seed does not set.
    const [move] = await this.client.read("stock.move", [moveId], ["state"]);
    const state = String(move?.state ?? "");
    if (state === "assigned" || state === "done") return;
    if (state === "cancelled") throw new Error(`Stock move ${moveId} was cancelled`);
    await this.client.write("stock.move", [moveId], { state: "assigned" });
  }

  async release(moveId: number): Promise<void> {
    const [move] = await this.client.read("stock.move", [moveId], ["state"]);
    const state = String(move?.state ?? "");
    if (state === "cancelled") return;
    if (state === "done") throw new Error(`Stock move ${moveId} is already done`);
    await this.client.write("stock.move", [moveId], { state: "cancelled" });
  }

  async locations(): Promise<Array<{ id: number; name: string }>> {
    if (this.storageLocations) return this.storageLocations;
    const ids = await this.client.search(
      "stock.location",
      [["type", "=", "storage"]],
      50,
    );
    const rows = ids.length
      ? await this.client.read("stock.location", ids, ["id", "name"])
      : [];
    this.storageLocations = rows.map((row) => ({
      id: Number(row.id),
      name: String(row.name ?? ""),
    }));
    return this.storageLocations;
  }

  /**
   * On-hand quantity at one location, used when a stock count is drafted. The
   * location is the seller location, an explicit location, or the company's
   * storage location.
   */
  async stockOnHand(input: {
    sku: string;
    sellerId?: string;
    locationId?: number;
    companyName?: string;
  }): Promise<{ found: boolean; locationId: number; onHand: number }> {
    await this.stockCompany(input.companyName);
    const locationId = input.locationId
      ? input.locationId
      : input.sellerId
        ? await this.sellerLocation(input.sellerId)
        : await this.storageLocationId();
    const summary = await this.stockSummary(input.sku);
    return {
      found: summary.found,
      locationId,
      onHand: summary.locations.find(location => location.id === locationId)?.on_hand ?? 0,
    };
  }

  async stockSummary(sku: string): Promise<{
    found: boolean;
    product_id: number | null;
    on_hand: number;
    reserved: number;
    draft: number;
    atp: number;
    locations: Array<{
      id: number;
      name: string;
      on_hand: number;
      reserved: number;
      draft: number;
      atp: number;
    }>;
  }> {
    const empty = {
      found: false,
      product_id: null,
      on_hand: 0,
      reserved: 0,
      draft: 0,
      atp: 0,
      locations: [] as Array<{
        id: number;
        name: string;
        on_hand: number;
        reserved: number;
        draft: number;
        atp: number;
      }>,
    };

    let productId: number;
    try {
      productId = await this.findProductBySku(sku);
    } catch {
      return empty;
    }

    const locations = await this.locations();
    const locationIds = new Set(locations.map((location) => location.id));
    const moveIds = await this.client.search(
      "stock.move",
      [["product", "=", productId]],
      5000,
    );
    const moves = moveIds.length
      ? await this.client.read("stock.move", moveIds, [
          "id",
          "quantity",
          "state",
          "from_location",
          "to_location",
        ])
      : [];

    const byLocation = new Map<
      number,
      { on_hand: number; reserved: number; draft: number }
    >();
    const record = (id: number) => {
      const current = byLocation.get(id) ?? {
        on_hand: 0,
        reserved: 0,
        draft: 0,
      };
      byLocation.set(id, current);
      return current;
    };
    let onHand = 0;
    let reserved = 0;
    let draft = 0;

    for (const move of moves) {
      const quantity = Number(move.quantity ?? 0);
      const state = String(move.state ?? "");
      const from = Number(move.from_location ?? 0);
      const to = Number(move.to_location ?? 0);
      if (state === "done") {
        if (locationIds.has(to) && to) {
          onHand += quantity;
          record(to).on_hand += quantity;
        }
        if (locationIds.has(from) && from) {
          onHand -= quantity;
          record(from).on_hand -= quantity;
        }
      } else if (state === "assigned" && locationIds.has(from) && from) {
        reserved += quantity;
        record(from).reserved += quantity;
      } else if (state === "draft" && locationIds.has(from) && from) {
        draft += quantity;
        record(from).draft += quantity;
      }
    }

    const round = (value: number) =>
      Math.round((value + Number.EPSILON) * 1000) / 1000;

    return {
      found: true,
      product_id: productId,
      on_hand: round(onHand),
      reserved: round(reserved),
      draft: round(draft),
      atp: round(onHand - reserved),
      locations: locations.map((location) => {
        const values = byLocation.get(location.id) ?? {
          on_hand: 0,
          reserved: 0,
          draft: 0,
        };
        return {
          id: location.id,
          name: location.name,
          on_hand: round(values.on_hand),
          reserved: round(values.reserved),
          draft: round(values.draft),
          atp: round(values.on_hand - values.reserved),
        };
      }),
    };
  }

  /** Transit (in-transit) storage location used between dispatch and receipt of transfers. */
  async transitLocationId(): Promise<number> {
    await this.stockCompany();
    const existing = await this.client.search("stock.location", [["name", "=", "Transit"]], 1);
    if (existing.length) return existing[0];
    const warehouseIds = await this.client.search(
      "stock.location",
      [["type", "=", "warehouse"]],
      1,
    );
    return this.client.create("stock.location", {
      name: "Transit",
      code: "TRANSIT",
      type: "storage",
      ...(warehouseIds.length ? { parent: warehouseIds[0] } : {}),
    });
  }

  /**
   * Move stock between two storage locations (e.g. source -> Transit on dispatch, Transit ->
   * destination on receipt). Checks on-hand at the source location and posts a done stock move;
   * `reference` is stored on the move for idempotent retries.
   */
  async transferStock(input: {
    sku: string;
    quantity: number;
    fromLocationId: number;
    toLocationId: number;
    reference: string;
  }): Promise<{
    moveId: number;
    state: string;
    quantity: number;
    sku: string;
    fromLocationId: number;
    toLocationId: number;
    reference: string;
  }> {
    const company = await this.stockCompany();
    const quantity = round3(input.quantity);
    if (!Number.isFinite(quantity) || quantity <= 0) {
      throw new Error("quantity must be a positive number");
    }
    if (input.fromLocationId === input.toLocationId) {
      throw new Error("from and to locations must be different");
    }
    const locations = await this.locations();
    const locationById = new Map(locations.map((location) => [location.id, location]));
    const from = locationById.get(input.fromLocationId);
    const to = locationById.get(input.toLocationId);
    if (!from) throw new Error(`Unknown storage location ${input.fromLocationId}`);
    if (!to) throw new Error(`Unknown storage location ${input.toLocationId}`);
    const existing = await this.client.search(
      "stock.move",
      [["bazarbee_reference", "=", input.reference]],
      1,
    );
    if (existing.length) {
      const [move] = await this.client.read("stock.move", existing, ["id", "state", "quantity"]);
      return {
        moveId: Number(move.id),
        state: String(move.state ?? "done"),
        quantity: Number(decimalOf(move.quantity ?? quantity)),
        sku: input.sku,
        fromLocationId: input.fromLocationId,
        toLocationId: input.toLocationId,
        reference: input.reference,
      };
    }
    const product = await this.findProductBySku(input.sku);
    const summary = await this.stockSummary(input.sku);
    const available = summary.locations.find((location) => location.id === input.fromLocationId)?.on_hand ?? 0;
    if (available + 1e-9 < quantity) {
      throw new Error(
        `Insufficient stock for ${input.sku} at ${from.name}: available ${available}, requested ${quantity}`,
      );
    }
    // Internal storage-to-storage moves do not require a cost price (Tryton domain).
    const move = await this.createDoneMove({
      operationKey: input.reference,
      product,
      fromLocation: input.fromLocationId,
      toLocation: input.toLocationId,
      quantity,
      company,
      postValuation: true,
      includePricing: false,
    });
    return {
      moveId: move.moveId,
      state: move.state,
      quantity: move.quantity,
      sku: input.sku,
      fromLocationId: input.fromLocationId,
      toLocationId: input.toLocationId,
      reference: input.reference,
    };
  }

  /**
   * Aggregate stock positions by SKU from Tryton stock moves: on hand at storage locations
   * (excluding Transit), in-transit quantity sitting in Transit, and on-order quantity from
   * pending purchase moves (supplier -> storage).
   */
  async stockMovementSnapshot(): Promise<StockMovementSnapshot> {
    await this.stockCompany();
    const locationIds = await this.client.search("stock.location", [], 500);
    const locations = locationIds.length
      ? await this.client.read("stock.location", locationIds, ["id", "name", "type"])
      : [];
    const storageIds = new Set<number>();
    const supplierIds = new Set<number>();
    let transitId: number | null = null;
    for (const location of locations) {
      const id = Number(location.id);
      const type = String(location.type ?? "");
      if (type === "storage") {
        if (String(location.name ?? "").trim().toLowerCase() === "transit") transitId = id;
        else storageIds.add(id);
      } else if (type === "supplier") {
        supplierIds.add(id);
      }
    }
    const moveIds = await this.client.search("stock.move", [], 10000);
    const moves = moveIds.length
      ? await this.client.read("stock.move", moveIds, [
          "id",
          "product",
          "quantity",
          "state",
          "from_location",
          "to_location",
        ])
      : [];
    const productIds = [
      ...new Set(
        moves.map((move) => idOf(move.product)).filter((id): id is number => id !== null),
      ),
    ];
    const products = productIds.length
      ? await this.client.read("product.product", productIds, ["id", "template"])
      : [];
    const templateIds = [
      ...new Set(
        products
          .map((product) => idOf(product.template))
          .filter((id): id is number => id !== null),
      ),
    ];
    const templates = templateIds.length
      ? await this.client.read("product.template", templateIds, ["id", "code", "name"])
      : [];
    const templateById = new Map(templates.map((template) => [Number(template.id), template]));
    const skuByProduct = new Map<number, string>();
    const productNames = new Map<string, string>();
    for (const product of products) {
      const template = templateById.get(idOf(product.template) ?? -1);
      if (template?.code) {
        const sku = String(template.code);
        skuByProduct.set(Number(product.id), sku);
        productNames.set(sku, String(template.name ?? ""));
      }
    }
    const onHandBySku = new Map<string, number>();
    const inTransitBySku = new Map<string, number>();
    const onOrderBySku = new Map<string, number>();
    const add = (map: Map<string, number>, sku: string, qty: number) => {
      map.set(sku, round3((map.get(sku) ?? 0) + qty));
    };
    for (const move of moves) {
      const sku = skuByProduct.get(idOf(move.product) ?? -1);
      if (!sku) continue;
      const qty = round3(Number(decimalOf(move.quantity)));
      const state = String(move.state ?? "");
      const from = idOf(move.from_location) ?? 0;
      const to = idOf(move.to_location) ?? 0;
      if (state === "done") {
        if (storageIds.has(to)) add(onHandBySku, sku, qty);
        if (storageIds.has(from)) add(onHandBySku, sku, -qty);
        if (transitId !== null) {
          if (to === transitId) add(inTransitBySku, sku, qty);
          if (from === transitId) add(inTransitBySku, sku, -qty);
        }
      } else if (state === "draft" || state === "assigned") {
        if (supplierIds.has(from) && (storageIds.has(to) || to === transitId)) {
          add(onOrderBySku, sku, qty);
        }
      }
    }
    return { onHandBySku, inTransitBySku, onOrderBySku, productNames };
  }

  private async supplierLocationId(): Promise<number> {
    const ids = await this.client.search("stock.location", [["type", "=", "supplier"]], 1);
    if (ids.length) return ids[0];
    throw new Error("No supplier location configured in Tryton");
  }

  /**
   * Explicit ERP-operator posting of an approved inventory adjustment.
   * The operation key is stored as the stock-move origin and is the
   * idempotency guard for retries.
   */
  async postStockAdjustment(input: {
    operationKey: string;
    sku: string;
    quantity: number;
    sellerId?: string;
    locationId?: number;
    companyName?: string;
    costPrice?: string;
  }): Promise<{
    moveId: number;
    state: string;
    quantity: number;
    operationKey: string;
  }> {
    const existing = await this.client.search(
      "stock.move",
      [["bazarbee_reference", "=", input.operationKey]],
      1,
    );
    if (existing.length) {
      const [move] = await this.client.read("stock.move", existing, [
        "id",
        "state",
        "quantity",
      ]);
      return {
        moveId: Number(move.id),
        state: String(move.state ?? ""),
        quantity: Number(move.quantity ?? input.quantity),
        operationKey: input.operationKey,
      };
    }

    const product = await this.findProductBySku(input.sku);
    const storage = input.locationId
      ? input.locationId
      : input.sellerId
        ? await this.sellerLocation(input.sellerId)
        : await this.storageLocationId();
    const quantity = Math.abs(input.quantity);
    const positive = input.quantity > 0;
    const fromLocation = positive ? await this.supplierLocationId() : storage;
    const toLocation = positive ? storage : await this.customerLocationId();
    const company = await this.stockCompany(input.companyName);
    const unit = await this.uomId();
    const currencies = await this.client.search(
      "currency.currency",
      [["code", "=", "INR"]],
      1,
    );
    const currency = currencies.length ? currencies[0] : 1;
    const moveId = await this.client.create("stock.move", {
      product,
      from_location: fromLocation,
      to_location: toLocation,
      quantity,
      unit,
      company,
      currency,
      unit_price: 0,
      cost_price: input.costPrice ?? "0",
      effective_date: new Date().toISOString().slice(0, 10),
      planned_date: new Date().toISOString().slice(0, 10),
      bazarbee_reference: input.operationKey,
    });
    await this.client.write("stock.move", [moveId], { state: "done" });
    const rows = await this.client.read("stock.move", [moveId], [
      "id",
      "state",
      "quantity",
    ]);
    return {
      moveId,
      state: String(rows[0]?.state ?? "done"),
      quantity: Number(rows[0]?.quantity ?? quantity),
      operationKey: input.operationKey,
    };
  }

  async readStockMove(moveId: number): Promise<{
    moveId: number;
    state: string;
    quantity: number;
  } | null> {
    const rows = await this.client.read("stock.move", [moveId], [
      "id",
      "state",
      "quantity",
    ]);
    if (!rows.length) return null;
    return {
      moveId: Number(rows[0].id),
      state: String(rows[0].state ?? ""),
      quantity: Number(rows[0].quantity ?? 0),
    };
  }

  private async inventoryLossLocationId(): Promise<number> {
    const lost = await this.client.search(
      "stock.location",
      [["type", "=", "lost"]],
      1,
    );
    return lost.length ? lost[0] : this.customerLocationId();
  }

  private async stockCompany(companyName?: string): Promise<number> {
    const company = this.defaultCompanyName
      ? await this.companyByName(this.defaultCompanyName)
      : companyName
        ? await this.companyByName(companyName)
        : await this.companyId();
    await this.setCompanyContext(company);
    return company;
  }

  private async createDoneMove(input: {
    operationKey: string;
    product: number;
    fromLocation: number;
    toLocation: number;
    quantity: number;
    company: number;
    costPrice?: string;
    postValuation?: boolean;
    originMoveId?: number;
    includePricing?: boolean;
  }): Promise<{ moveId: number; state: string; quantity: number }> {
    const unit = await this.uomId();
    const currencies = await this.client.search(
      "currency.currency",
      [["code", "=", "INR"]],
      1,
    );
    const currency = currencies.length ? currencies[0] : 1;
    const today = new Date().toISOString().slice(0, 10);
    const includePricing = input.includePricing !== false;
    const moveId = await this.client.create("stock.move", {
      product: input.product,
      from_location: input.fromLocation,
      to_location: input.toLocation,
      quantity: Math.abs(input.quantity),
      unit,
      company: input.company,
      ...(includePricing ? { currency, unit_price: 0 } : {}),
      ...(includePricing && input.costPrice !== undefined && input.costPrice !== ""
        ? { cost_price: input.costPrice }
        : {}),
      effective_date: today,
      planned_date: today,
      bazarbee_reference: input.operationKey,
      ...(input.originMoveId
        ? { origin: `stock.move,${input.originMoveId}` }
        : {}),
    });
    if (input.postValuation) {
      await this.client.write("stock.move", [moveId], { state: "assigned" });
      await this.client.execute("stock.move", "do", [[moveId]]);
    } else {
      await this.client.write("stock.move", [moveId], { state: "done" });
    }
    const rows = await this.client.read("stock.move", [moveId], [
      "id",
      "state",
      "quantity",
    ]);
    return {
      moveId,
      state: String(rows[0]?.state ?? "done"),
      quantity: Number(rows[0]?.quantity ?? Math.abs(input.quantity)),
    };
  }

  async shipStock(input: {
    operationKey: string;
    sku: string;
    quantity: number;
    sellerId?: string;
    locationId?: number;
    companyName?: string;
    costPrice?: string;
    valuation?: boolean;
    originMoveId?: number;
  }): Promise<{
    moveId: number;
    state: string;
    quantity: number;
    operationKey: string;
  }> {
    const reference = `SHIP:${input.operationKey}`;
    const existing = await this.client.search(
      "stock.move",
      [["bazarbee_reference", "=", reference]],
      1,
    );
    if (existing.length) {
      const move = await this.readStockMove(existing[0]);
      if (!move) throw new Error(`Shipment move ${existing[0]} could not be read`);
      return { ...move, operationKey: input.operationKey };
    }
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new Error("quantity must be a positive integer");
    }
    const product = await this.findProductBySku(input.sku);
    const storage = input.locationId
      ? input.locationId
      : input.sellerId
        ? await this.sellerLocation(input.sellerId)
        : await this.storageLocationId();
    const company = await this.stockCompany(input.companyName);
    const summary = await this.stockSummary(input.sku);
    const available = summary.locations.find(location => location.id === storage)?.on_hand ?? 0;
    if (available < input.quantity) {
      throw new Error(`Insufficient stock at location ${storage}: ${available} available`);
    }
    const move = await this.createDoneMove({
      operationKey: reference,
      product,
      fromLocation: storage,
      toLocation: await this.customerLocationId(),
      quantity: input.quantity,
      company,
      ...(input.costPrice ? { costPrice: input.costPrice } : {}),
      ...(input.valuation ? { postValuation: true } : {}),
      ...(input.originMoveId ? { originMoveId: input.originMoveId } : {}),
    });
    return { ...move, operationKey: input.operationKey };
  }

  async returnStock(input: {
    operationKey: string;
    sku: string;
    quantity: number;
    sellerId?: string;
    locationId?: number;
    companyName?: string;
    costPrice?: string;
  }): Promise<{
    moveId: number;
    state: string;
    quantity: number;
    operationKey: string;
  }> {
    const reference = `RETURN:${input.operationKey}`;
    const existing = await this.client.search(
      "stock.move",
      [["bazarbee_reference", "=", reference]],
      1,
    );
    if (existing.length) {
      const move = await this.readStockMove(existing[0]);
      if (!move) throw new Error(`Return move ${existing[0]} could not be read`);
      return { ...move, operationKey: input.operationKey };
    }
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new Error("quantity must be a positive integer");
    }
    const product = await this.findProductBySku(input.sku);
    const storage = input.locationId
      ? input.locationId
      : input.sellerId
        ? await this.sellerLocation(input.sellerId)
        : await this.storageLocationId();
    const company = await this.stockCompany(input.companyName);
    const move = await this.createDoneMove({
      operationKey: reference,
      product,
      fromLocation: await this.customerLocationId(),
      toLocation: storage,
      quantity: input.quantity,
      company,
      ...(input.costPrice ? { costPrice: input.costPrice } : {}),
    });
    return { ...move, operationKey: input.operationKey };
  }

  async returnToSupplier(input: {
    operationKey: string;
    sku: string;
    quantity: number;
    sellerId?: string;
    locationId?: number;
    companyName?: string;
    costPrice?: string;
    valuation?: boolean;
    originMoveId?: number;
  }): Promise<{
    moveId: number;
    state: string;
    quantity: number;
    operationKey: string;
  }> {
    const reference = `SUPPLIER-RETURN:${input.operationKey}`;
    const existing = await this.client.search(
      "stock.move",
      [["bazarbee_reference", "=", reference]],
      1,
    );
    if (existing.length) {
      const move = await this.readStockMove(existing[0]);
      if (!move) throw new Error(`Supplier return move ${existing[0]} could not be read`);
      return { ...move, operationKey: input.operationKey };
    }
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new Error("quantity must be a positive integer");
    }
    const product = await this.findProductBySku(input.sku);
    const storage = input.locationId
      ? input.locationId
      : input.sellerId
        ? await this.sellerLocation(input.sellerId)
        : await this.storageLocationId();
    const company = await this.stockCompany(input.companyName);
    const summary = await this.stockSummary(input.sku);
    const available = summary.locations.find(location => location.id === storage)?.on_hand ?? 0;
    if (available < input.quantity) {
      throw new Error(`Insufficient stock at location ${storage}: ${available} available`);
    }
    const move = await this.createDoneMove({
      operationKey: reference,
      product,
      fromLocation: storage,
      toLocation: await this.supplierLocationId(),
      quantity: input.quantity,
      company,
      ...(input.costPrice ? { costPrice: input.costPrice } : {}),
      ...(input.valuation ? { postValuation: true } : {}),
      ...(input.originMoveId ? { originMoveId: input.originMoveId } : {}),
    });
    return { ...move, operationKey: input.operationKey };
  }

  async stockCount(input: {
    operationKey: string;
    sku: string;
    countedQuantity: number;
    sellerId?: string;
    locationId?: number;
    companyName?: string;
    costPrice?: string;
  }): Promise<{
    moveId: number | null;
    state: string;
    quantity: number;
    operationKey: string;
    onHandBefore: number;
    countedQuantity: number;
    delta: number;
  }> {
    const reference = `COUNT:${input.operationKey}`;
    const existing = await this.client.search(
      "stock.move",
      [["bazarbee_reference", "=", reference]],
      1,
    );
    if (existing.length) {
      const move = await this.readStockMove(existing[0]);
      if (!move) throw new Error(`Count move ${existing[0]} could not be read`);
      return {
        ...move,
        operationKey: input.operationKey,
        onHandBefore: 0,
        countedQuantity: input.countedQuantity,
        delta: move.quantity,
      };
    }
    if (!Number.isInteger(input.countedQuantity) || input.countedQuantity < 0) {
      throw new Error("countedQuantity must be a non-negative integer");
    }
    const product = await this.findProductBySku(input.sku);
    const storage = input.locationId
      ? input.locationId
      : input.sellerId
        ? await this.sellerLocation(input.sellerId)
        : await this.storageLocationId();
    const company = await this.stockCompany(input.companyName);
    const summary = await this.stockSummary(input.sku);
    const onHandBefore = summary.locations.find(location => location.id === storage)?.on_hand ?? 0;
    const delta = input.countedQuantity - onHandBefore;
    if (delta === 0) {
      return {
        moveId: null,
        state: "unchanged",
        quantity: 0,
        operationKey: input.operationKey,
        onHandBefore,
        countedQuantity: input.countedQuantity,
        delta: 0,
      };
    }
    const move = await this.createDoneMove({
      operationKey: reference,
      product,
      fromLocation: delta > 0
        ? await this.supplierLocationId()
        : storage,
      toLocation: delta > 0 ? storage : await this.inventoryLossLocationId(),
      quantity: Math.abs(delta),
      company,
      ...(input.costPrice ? { costPrice: input.costPrice } : {}),
    });
    return {
      ...move,
      operationKey: input.operationKey,
      onHandBefore,
      countedQuantity: input.countedQuantity,
      delta,
    };
  }

  private async companyByName(name: string): Promise<number> {
    const parties = await this.client.search("party.party", [["name", "=", name]], 5);
    for (const party of parties) {
      const companies = await this.client.search(
        "company.company",
        [["party", "=", party]],
        1,
      );
      if (companies.length) return companies[0];
    }
    throw new Error(`Unknown Tryton company: ${name}`);
  }

  private async procurementCompanyId(): Promise<number> {
    return this.companyByName(
      this.defaultCompanyName ??
        process.env.TRYTON_PROCUREMENT_COMPANY ??
        "BazarBee Trading",
    );
  }

  private async setCompanyContext(company: number): Promise<void> {
    if (!this.defaultCompanyName) {
      try {
        await this.client.clearRuleCache();
      } catch {
        // Older images without the helper still work for a single company.
      }
    }
    this.client.setContext({ company, companies: [company] });
  }

  private async accountIdByCode(company: number, code: string): Promise<number> {
    const ids = await this.client.search(
      "account.account",
      [["code", "=", code], ["company", "=", company]],
      1,
    );
    if (!ids.length) throw new Error(`Missing account ${code} for company ${company}`);
    return ids[0];
  }

  private async readPurchases(ids: number[]): Promise<PurchaseSummary[]> {
    if (!ids.length) return [];
    const purchases = await this.client.read("purchase.purchase", ids, [
      "id",
      "number",
      "reference",
      "party",
      "state",
      "shipment_state",
      "invoice_state",
      "purchase_date",
      "total_amount",
      "currency",
      "lines",
      "moves",
      "invoices",
    ]);

    const partyIds = [
      ...new Set(
        purchases.map(purchase => idOf(purchase.party)).filter((id): id is number => id !== null),
      ),
    ];
    const parties = partyIds.length
      ? await this.client.read("party.party", partyIds, ["id", "name"])
      : [];
    const partyNames = new Map(parties.map(party => [Number(party.id), String(party.name ?? "")]));

    const lineIds = purchases.flatMap(purchase =>
      Array.isArray(purchase.lines)
        ? purchase.lines.map(idOf).filter((id): id is number => id !== null)
        : [],
    );
    const lines = lineIds.length
      ? await this.client.read("purchase.line", lineIds, [
          "id",
          "product",
          "quantity",
          "unit",
          "unit_price",
          "amount",
        ])
      : [];
    const productIds = [
      ...new Set(
        lines.map(line => idOf(line.product)).filter((id): id is number => id !== null),
      ),
    ];
    const products = productIds.length
      ? await this.client.read("product.product", productIds, ["id", "template"])
      : [];
    const templateIds = [
      ...new Set(
        products.map(product => idOf(product.template)).filter((id): id is number => id !== null),
      ),
    ];
    const templates = templateIds.length
      ? await this.client.read("product.template", templateIds, ["id", "code", "name"])
      : [];
    const templateById = new Map(templates.map(template => [Number(template.id), template]));
    const productInfo = new Map(
      products.map(product => [
        Number(product.id),
        templateById.get(idOf(product.template) ?? 0),
      ]),
    );
    const unitIds = [
      ...new Set(
        lines.map(line => idOf(line.unit)).filter((id): id is number => id !== null),
      ),
    ];
    const units = unitIds.length
      ? await this.client.read("product.uom", unitIds, ["id", "name"])
      : [];
    const unitNames = new Map(units.map(unit => [Number(unit.id), String(unit.name ?? "")]));

    const moveIds = purchases.flatMap(purchase =>
      Array.isArray(purchase.moves)
        ? purchase.moves.map(idOf).filter((id): id is number => id !== null)
        : [],
    );
    const moves = moveIds.length
      ? await this.client.read("stock.move", moveIds, ["id", "state", "quantity"])
      : [];
    const moveById = new Map(moves.map(move => [Number(move.id), move]));

    const invoiceIds = purchases.flatMap(purchase =>
      Array.isArray(purchase.invoices)
        ? purchase.invoices.map(idOf).filter((id): id is number => id !== null)
        : [],
    );
    const invoices = invoiceIds.length
      ? await this.client.read("account.invoice", invoiceIds, [
          "id",
          "number",
          "state",
          "invoice_date",
          "amount_to_pay",
          "total_amount",
        ])
      : [];
    const invoiceById = new Map(invoices.map(invoice => [Number(invoice.id), invoice]));

    return purchases.map(purchase => {
      const purchaseId = Number(purchase.id);
      const purchaseLines = lines.filter(line =>
        Array.isArray(purchase.lines)
          ? purchase.lines.map(Number).includes(Number(line.id))
          : false,
      );
      const purchaseMoves = (Array.isArray(purchase.moves) ? purchase.moves : [])
        .map(idOf)
        .filter((id): id is number => id !== null)
        .map(id => moveById.get(id))
        .filter((move): move is Record<string, unknown> => move !== undefined)
        .map(move => ({
          id: Number(move.id),
          state: String(move.state ?? ""),
          quantity: decimalOf(move.quantity),
        }));
      const purchaseInvoices = (Array.isArray(purchase.invoices) ? purchase.invoices : [])
        .map(idOf)
        .filter((id): id is number => id !== null)
        .map(id => invoiceById.get(id))
        .filter((invoice): invoice is Record<string, unknown> => invoice !== undefined)
        .map(invoice => ({
          id: Number(invoice.id),
          number: invoice.number ? String(invoice.number) : null,
          state: String(invoice.state ?? ""),
          invoiceDate: dateOf(invoice.invoice_date),
          amountToPay: decimalOf(invoice.amount_to_pay),
          totalAmount: decimalOf(invoice.total_amount),
        }));

      return {
        id: purchaseId,
        number: purchase.number ? String(purchase.number) : null,
        reference: purchase.reference ? String(purchase.reference) : null,
        partyId: idOf(purchase.party),
        partyName: partyNames.get(idOf(purchase.party) ?? 0) ?? "",
        state: String(purchase.state ?? ""),
        shipmentState: String(purchase.shipment_state ?? ""),
        invoiceState: String(purchase.invoice_state ?? ""),
        purchaseDate: dateOf(purchase.purchase_date),
        totalAmount: decimalOf(purchase.total_amount),
        currencyId: idOf(purchase.currency),
        lines: purchaseLines.map(line => {
          const info = productInfo.get(idOf(line.product) ?? 0);
          return {
            id: Number(line.id),
            productId: idOf(line.product),
            sku: String(info?.code ?? ""),
            productName: String(info?.name ?? ""),
            quantity: decimalOf(line.quantity),
            unit: unitNames.get(idOf(line.unit) ?? 0) ?? "",
            unitPrice: decimalOf(line.unit_price),
            amount: decimalOf(line.amount),
          };
        }),
        moves: purchaseMoves,
        invoices: purchaseInvoices,
      };
    });
  }

  async listPurchases(limit = 100): Promise<PurchaseSummary[]> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    const ids = await this.client.search("purchase.purchase", [], 200);
    const latest = [...ids].sort((a, b) => b - a).slice(0, Math.max(1, Math.min(limit, 200)));
    return this.readPurchases(latest);
  }

  async getPurchase(purchaseId: number): Promise<PurchaseSummary> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    const [purchase] = await this.readPurchases([purchaseId]);
    if (!purchase) throw new Error(`Purchase ${purchaseId} was not found`);
    return purchase;
  }

  async createPurchase(input: CreatePurchaseInput): Promise<PurchaseSummary> {
    const supplierCode = input.supplierCode.trim();
    const sku = input.sku.trim();
    if (!supplierCode) throw new Error("supplierCode is required");
    if (!sku) throw new Error("sku is required");
    if (!Number.isInteger(input.quantity) || input.quantity <= 0) {
      throw new Error("quantity must be a positive integer");
    }
    if (!/^\d+(?:\.\d{1,2})?$/.test(input.unitPrice)) {
      throw new Error("unitPrice must be a positive amount with at most two decimals");
    }
    const date = input.date?.trim() || new Date().toISOString().slice(0, 10);
    if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) throw new Error("date must be YYYY-MM-DD");

    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);

    const supplierIds = await this.client.search(
      "party.party",
      [["code", "=", supplierCode]],
      1,
    );
    if (!supplierIds.length) throw new Error(`Unknown supplier code: ${supplierCode}`);
    const supplierId = supplierIds[0];
    const [supplier] = await this.client.read("party.party", [supplierId], [
      "id",
      "name",
      "addresses",
      "account_payable",
    ]);
    const addressIds = Array.isArray(supplier.addresses) ? supplier.addresses : [];
    const addressId = idOf(addressIds[0]);
    if (!addressId) throw new Error(`Supplier ${supplierCode} has no address`);
    const payableId = await this.accountIdByCode(company, "2000");
    if (!idOf(supplier.account_payable)) {
      await this.client.write("party.party", [supplierId], { account_payable: payableId });
    }

    const templateIds = await this.client.search(
      "product.template",
      [["code", "=", sku]],
      1,
    );
    if (!templateIds.length) throw new Error(`Unknown SKU: ${sku}`);
    const templateId = templateIds[0];
    const [template] = await this.client.read("product.template", [templateId], [
      "id",
      "name",
      "purchasable",
      "purchase_uom",
      "default_uom",
      "account_category",
    ]);
    let unitId = idOf(template.purchase_uom) ?? idOf(template.default_uom);
    if (!unitId) {
      const units = await this.client.search("product.uom", [["name", "=", "Unit"]], 1);
      if (!units.length) throw new Error("No unit of measure configured");
      unitId = units[0];
    }
    if (!template.purchasable || !idOf(template.purchase_uom)) {
      await this.client.write("product.template", [templateId], {
        purchasable: true,
        purchase_uom: unitId,
      });
    }
    const productIds = await this.client.search(
      "product.product",
      [["template", "=", templateId]],
      1,
    );
    if (!productIds.length) throw new Error(`SKU ${sku} has no product variant`);

    const categoryId = idOf(template.account_category);
    if (!categoryId) {
      throw new Error(`SKU ${sku} has no account category; configure it in Tryton`);
    }
    const [category] = await this.client.read("product.category", [categoryId], [
      "id",
      "account_expense",
      "account_revenue",
    ]);
    const categoryValues: Record<string, unknown> = {};
    if (!idOf(category.account_expense)) {
      categoryValues.account_expense = await this.accountIdByCode(company, "5000");
    }
    if (!idOf(category.account_revenue)) {
      categoryValues.account_revenue = await this.accountIdByCode(company, "4000");
    }
    if (Object.keys(categoryValues).length) {
      await this.client.write("product.category", [categoryId], categoryValues);
    }

    if (input.reference?.trim()) {
      const existing = await this.client.search(
        "purchase.purchase",
        [["reference", "=", input.reference.trim()]],
        1,
      );
      if (existing.length) return this.getPurchase(existing[0]);
    }

    const [companyRow] = await this.client.read("company.company", [company], ["id", "currency"]);
    const currencyId = idOf(companyRow.currency);
    if (!currencyId) throw new Error(`Company ${company} has no currency`);
    const warehouseIds = await this.client.search(
      "stock.location",
      [["type", "=", "warehouse"]],
      1,
    );
    if (!warehouseIds.length) throw new Error("No warehouse location configured");

    const values: Record<string, unknown> = {
      party: supplierId,
      company,
      currency: currencyId,
      warehouse: warehouseIds[0],
      purchase_date: date,
      invoice_method: "order",
      invoice_address: addressId,
      description: `Admin procurement for ${sku}`,
    };
    if (input.reference?.trim()) values.reference = input.reference.trim();
    const purchaseId = await this.client.create("purchase.purchase", values);
    await this.client.create("purchase.line", {
      purchase: purchaseId,
      product: productIds[0],
      quantity: input.quantity,
      unit: unitId,
      unit_price: input.unitPrice,
      description: `Admin procurement ${sku}`,
    });
    await this.client.execute("purchase.purchase", "quote", [[purchaseId]]);
    await this.client.execute("purchase.purchase", "confirm", [[purchaseId]]);
    await this.client.execute("purchase.purchase", "process", [[purchaseId]]);
    return this.getPurchase(purchaseId);
  }

  /**
   * Create one confirmed/processed purchase order per line (used when awarding an RFQ quote).
   * Validates the supplier and every SKU before creating anything; references make retries
   * idempotent (an existing purchase with the same reference is returned instead of duplicated).
   */
  async createPurchaseOrders(input: {
    supplierCode: string;
    date?: string;
    references?: string[];
    lines: Array<{ sku: string; quantity: number; unitPrice: string }>;
  }): Promise<PurchaseSummary[]> {
    if (!input.lines.length) throw new Error("At least one purchase line is required");
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    const supplierCode = input.supplierCode.trim();
    const supplierIds = await this.client.search("party.party", [["code", "=", supplierCode]], 1);
    if (!supplierIds.length) throw new Error(`Unknown supplier code: ${supplierCode}`);
    const missing: string[] = [];
    const incomplete: string[] = [];
    for (const line of input.lines) {
      const ids = await this.client.search("product.template", [["code", "=", line.sku.trim()]], 1);
      if (!ids.length) {
        missing.push(line.sku);
        continue;
      }
      const [template] = await this.client.read("product.template", [ids[0]], [
        "id",
        "account_category",
      ]);
      if (!idOf(template?.account_category)) incomplete.push(line.sku);
    }
    if (missing.length) throw new Error(`Unknown SKU(s): ${missing.join(", ")}`);
    if (incomplete.length) {
      throw new Error(
        `SKU(s) without a product account category: ${incomplete.join(", ")} (configure them in Tryton before awarding)`,
      );
    }
    const purchases: PurchaseSummary[] = [];
    for (let index = 0; index < input.lines.length; index += 1) {
      const line = input.lines[index];
      const purchase = await this.createPurchase({
        supplierCode,
        sku: line.sku.trim(),
        quantity: line.quantity,
        unitPrice: line.unitPrice,
        ...(input.date ? { date: input.date } : {}),
        ...(input.references?.[index] ? { reference: input.references[index] } : {}),
      });
      purchases.push(purchase);
    }
    return purchases;
  }

  async receivePurchase(purchaseId: number): Promise<PurchaseSummary> {
    const purchase = await this.getPurchase(purchaseId);
    const pending = purchase.moves
      .filter(move => move.state !== "done" && move.state !== "cancelled")
      .map(move => move.id);
    if (pending.length) {
      await this.client.execute("stock.move", "do", [pending]);
    }
    return this.getPurchase(purchaseId);
  }

  /** Read purchase order lines with their Tryton moves (done = received, draft/assigned = pending). */
  async getPurchaseForGrn(purchaseId: number): Promise<PurchaseGrnContext> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    let purchase: Record<string, unknown>;
    try {
      const [row] = await this.client.read("purchase.purchase", [purchaseId], [
        "id",
        "number",
        "reference",
        "party",
        "state",
        "shipment_state",
        "invoice_state",
        "lines",
        "moves",
        "invoices",
        "currency",
        "warehouse",
      ]);
      if (!row) throw new Error(`Purchase order ${purchaseId} not found`);
      purchase = row;
    } catch (error) {
      const message = (error as Error).message;
      if (/trying to read record|not found|doesn.t exist|does not exist/i.test(message)) {
        throw new Error(`Purchase order ${purchaseId} not found`);
      }
      throw error;
    }

    const partyId = idOf(purchase.party);
    let supplierCode: string | null = null;
    let supplierName = "";
    if (partyId) {
      const [party] = await this.client.read("party.party", [partyId], ["code", "name"]);
      supplierCode = typeof party?.code === "string" ? party.code : null;
      supplierName = String(party?.name ?? "");
    }

    const lineIds = Array.isArray(purchase.lines)
      ? purchase.lines.map(idOf).filter((id): id is number => id !== null)
      : [];
    const lines = lineIds.length
      ? await this.client.read("purchase.line", lineIds, [
          "id",
          "product",
          "quantity",
          "unit",
          "unit_price",
          "moves",
        ])
      : [];
    const moveIds = Array.isArray(purchase.moves)
      ? purchase.moves.map(idOf).filter((id): id is number => id !== null)
      : [];
    const moves = moveIds.length
      ? await this.client.read("stock.move", moveIds, [
          "id",
          "product",
          "quantity",
          "state",
          "origin",
          "from_location",
          "to_location",
          "unit",
          "unit_price",
          "currency",
          "company",
          "purchase",
        ])
      : [];

    const productIds = [
      ...new Set(
        lines.map((line) => idOf(line.product)).filter((id): id is number => id !== null),
      ),
    ];
    const products = productIds.length
      ? await this.client.read("product.product", productIds, ["id", "template"])
      : [];
    const templateIds = [
      ...new Set(
        products
          .map((product) => idOf(product.template))
          .filter((id): id is number => id !== null),
      ),
    ];
    const templates = templateIds.length
      ? await this.client.read("product.template", templateIds, ["id", "code", "name"])
      : [];
    const templateById = new Map(templates.map((template) => [Number(template.id), template]));
    const productById = new Map(products.map((product) => [Number(product.id), product]));
    const unitIds = [
      ...new Set(
        lines.map((line) => idOf(line.unit)).filter((id): id is number => id !== null),
      ),
    ];
    const units = unitIds.length
      ? await this.client.read("product.uom", unitIds, ["id", "name"])
      : [];
    const unitNames = new Map(units.map((unit) => [Number(unit.id), String(unit.name ?? "")]));
    const moveById = new Map(moves.map((move) => [Number(move.id), move]));

    const lineContexts: PurchaseGrnLine[] = lines.map((line) => {
      const lineId = Number(line.id);
      const lineMoveIds = Array.isArray(line.moves)
        ? line.moves.map(idOf).filter((id): id is number => id !== null)
        : [];
      const relatedIds = new Set<number>(lineMoveIds);
      for (const move of moves) {
        if (String(move.origin ?? "") === `purchase.line,${lineId}`) {
          relatedIds.add(Number(move.id));
        }
      }
      const related = [...relatedIds]
        .map((id) => moveById.get(id))
        .filter((move): move is Record<string, unknown> => move !== undefined);
      const done = related.filter((move) => String(move.state) === "done");
      const pending = related.filter(
        (move) => String(move.state) === "draft" || String(move.state) === "assigned",
      );
      const previouslyAcceptedQty = round3(
        done.reduce((sum, move) => sum + Number(decimalOf(move.quantity)), 0),
      );
      const pendingMoveQty = round3(
        pending.reduce((sum, move) => sum + Number(decimalOf(move.quantity)), 0),
      );
      const productId = idOf(line.product);
      const product = productId !== null ? productById.get(productId) : undefined;
      const template = product ? templateById.get(idOf(product.template) ?? 0) : undefined;
      const unitPrice = decimalOf(line.unit_price);
      const unitId = idOf(line.unit);
      return {
        lineId,
        productId,
        sku: String(template?.code ?? ""),
        productName: String(template?.name ?? ""),
        orderedQty: Number(decimalOf(line.quantity)),
        unit: unitNames.get(unitId ?? 0) ?? "",
        unitId,
        unitPrice,
        unitPriceMinor: Number(decimalToMinor(unitPrice)),
        previouslyAcceptedQty,
        pendingMoveQty,
        moveIds: related.map((move) => Number(move.id)),
        doneMoveIds: done.map((move) => Number(move.id)),
        pendingMoveIds: pending.map((move) => Number(move.id)),
      };
    });

    return {
      purchaseId: Number(purchase.id),
      number: typeof purchase.number === "string" ? purchase.number : null,
      reference: typeof purchase.reference === "string" ? purchase.reference : null,
      supplierCode,
      supplierName,
      partyId,
      company,
      state: String(purchase.state ?? ""),
      shipmentState: String(purchase.shipment_state ?? ""),
      invoiceState: String(purchase.invoice_state ?? ""),
      currencyId: idOf(purchase.currency),
      lines: lineContexts,
    };
  }

  /** PO line context for the pure GRN planner. */
  poLinesForGrn(context: PurchaseGrnContext): PoLineContext[] {
    return context.lines.map((line) => ({
      lineId: line.lineId,
      sku: line.sku,
      productName: line.productName,
      orderedQty: line.orderedQty,
      unit: line.unit,
      unitPrice: line.unitPrice,
      unitPriceMinor: line.unitPriceMinor,
      previouslyAcceptedQty: line.previouslyAcceptedQty,
    }));
  }

  /**
   * Post accepted GRN quantities into Tryton: consume/split the pending purchase move(s) and
   * complete them so stock increases by the accepted quantity only. Over-receipt (within the
   * caller-validated tolerance) creates an extra incoming move linked to the purchase line.
   */
  async postGrnReceipt(input: {
    purchaseId: number;
    grnNumber: string;
    date: string;
    lines: Array<{ purchaseLineId: number; acceptedQty: number }>;
  }): Promise<{ moveIds: number[]; remainderMoveIds: number[] }> {
    const context = await this.getPurchaseForGrn(input.purchaseId);
    const lineById = new Map(context.lines.map((line) => [line.lineId, line]));
    const moveIds: number[] = [];
    const remainderMoveIds: number[] = [];
    for (const item of input.lines) {
      if (item.acceptedQty <= 0) continue;
      const line = lineById.get(item.purchaseLineId);
      if (!line) throw new Error(`Unknown purchase line ${item.purchaseLineId}`);
      const pendingMoves = line.pendingMoveIds.length
        ? await this.client.read("stock.move", line.pendingMoveIds, [
            "id",
            "product",
            "quantity",
            "state",
            "from_location",
            "to_location",
            "unit",
            "unit_price",
            "currency",
            "company",
            "origin",
            "purchase",
          ])
        : [];
      let template: Record<string, unknown> | null = pendingMoves[0] ?? null;
      if (!template && line.moveIds.length) {
        const [anyMove] = await this.client.read("stock.move", [line.moveIds[0]], [
          "id",
          "product",
          "from_location",
          "to_location",
          "unit",
          "unit_price",
          "currency",
          "company",
        ]);
        template = anyMove ?? null;
      }
      if (!template) {
        throw new Error(`No stock move template for purchase line ${line.lineId} (${line.sku})`);
      }
      let remaining = round3(item.acceptedQty);
      const sortedPending = [...pendingMoves].sort((a, b) => Number(a.id) - Number(b.id));
      for (const move of sortedPending) {
        if (remaining <= 1e-9) break;
        const moveId = Number(move.id);
        const moveQty = round3(Number(decimalOf(move.quantity)));
        const take = round3(Math.min(moveQty, remaining));
        if (take <= 0) continue;
        if (take < moveQty - 1e-9) {
          const remainderId = await this.client.create("stock.move", {
            product: idOf(move.product) ?? line.productId,
            from_location: idOf(move.from_location),
            to_location: idOf(move.to_location),
            quantity: round3(moveQty - take),
            unit: idOf(move.unit) ?? line.unitId,
            company: idOf(move.company) ?? context.company,
            currency: idOf(move.currency) ?? context.currencyId,
            unit_price: decimalOf(move.unit_price),
            origin: `purchase.line,${line.lineId}`,
            bazarbee_reference: `${input.grnNumber}:rem:${line.lineId}`,
          });
          await this.client.write("stock.move", [moveId], {
            quantity: take,
            bazarbee_reference: `${input.grnNumber}:${line.lineId}`,
          });
          remainderMoveIds.push(remainderId);
        } else {
          await this.client.write("stock.move", [moveId], {
            bazarbee_reference: `${input.grnNumber}:${line.lineId}`,
          });
        }
        if (String(move.state) === "draft") {
          await this.client.write("stock.move", [moveId], { state: "assigned" });
        }
        await this.client.execute("stock.move", "do", [[moveId]]);
        moveIds.push(moveId);
        remaining = round3(remaining - take);
      }
      if (remaining > 1e-9) {
        const extraId = await this.client.create("stock.move", {
          product: idOf(template.product) ?? line.productId,
          from_location: idOf(template.from_location),
          to_location: idOf(template.to_location),
          quantity: remaining,
          unit: idOf(template.unit) ?? line.unitId,
          company: idOf(template.company) ?? context.company,
          currency: idOf(template.currency) ?? context.currencyId,
          unit_price: decimalOf(template.unit_price),
          origin: `purchase.line,${line.lineId}`,
          bazarbee_reference: `${input.grnNumber}:over:${line.lineId}`,
        });
        await this.client.write("stock.move", [extraId], { state: "assigned" });
        await this.client.execute("stock.move", "do", [[extraId]]);
        moveIds.push(extraId);
      }
    }
    return { moveIds, remainderMoveIds };
  }

  /** Input for the pure PO ↔ GRN ↔ vendor bill 3-way match (uses the draft bill if present). */
  async getThreeWayMatchInput(
    purchaseId: number,
    options: { qtyTolerancePercent?: number; priceTolerancePercent?: number } = {},
  ): Promise<ThreeWayMatchInput> {
    const context = await this.getPurchaseForGrn(purchaseId);
    const [purchaseRow] = await this.client.read("purchase.purchase", [purchaseId], ["invoices"]);
    const invoiceIds = Array.isArray(purchaseRow?.invoices)
      ? purchaseRow.invoices.map(idOf).filter((id): id is number => id !== null)
      : [];
    let bill: ThreeWayMatchInput["bill"] = null;
    if (invoiceIds.length) {
      const invoices = await this.client.read("account.invoice", invoiceIds, [
        "id",
        "number",
        "state",
        "untaxed_amount",
        "total_amount",
        "lines",
      ]);
      const chosen =
        invoices.find((invoice) => String(invoice.state) === "draft") ??
        invoices.find((invoice) => String(invoice.state) !== "cancelled") ??
        invoices[0];
      const invLineIds = Array.isArray(chosen.lines)
        ? chosen.lines.map(idOf).filter((id): id is number => id !== null)
        : [];
      const invLines = invLineIds.length
        ? await this.client.read("account.invoice.line", invLineIds, [
            "id",
            "product",
            "quantity",
            "unit_price",
            "amount",
            "origin",
            "description",
          ])
        : [];
      const productToPoLine = new Map<number, number>();
      for (const line of context.lines) {
        if (line.productId !== null) productToPoLine.set(line.productId, line.lineId);
      }
      const billLines: ThreeWayBillLine[] = invLines.map((row) => {
        let purchaseLineId: number | null = null;
        const origin = typeof row.origin === "string" ? row.origin : "";
        const originMatch = /^purchase\.line,(\d+)$/.exec(origin);
        if (originMatch) purchaseLineId = Number(originMatch[1]);
        if (purchaseLineId === null) {
          const productId = idOf(row.product);
          if (productId !== null && productToPoLine.has(productId)) {
            purchaseLineId = productToPoLine.get(productId) ?? null;
          }
        }
        const poLine =
          purchaseLineId !== null
            ? context.lines.find((line) => line.lineId === purchaseLineId)
            : undefined;
        const unitPrice = decimalOf(row.unit_price);
        const amount = decimalOf(row.amount);
        return {
          invoiceLineId: Number(row.id),
          purchaseLineId,
          sku: poLine?.sku ?? null,
          productName:
            typeof row.description === "string" && row.description
              ? row.description
              : poLine?.productName ?? "",
          quantity: Number(decimalOf(row.quantity)),
          unitPriceMinor: Number(decimalToMinor(unitPrice)),
          amountMinor: Number(decimalToMinor(amount)),
        };
      });
      bill = {
        invoiceId: Number(chosen.id),
        number: typeof chosen.number === "string" ? chosen.number : null,
        state: String(chosen.state ?? ""),
        totalMinor: Number(decimalToMinor(decimalOf(chosen.total_amount))),
        untaxedMinor: Number(decimalToMinor(decimalOf(chosen.untaxed_amount))),
        lines: billLines,
      };
    }
    return {
      purchaseId: context.purchaseId,
      purchaseNumber: context.number,
      supplierCode: context.supplierCode,
      supplierName: context.supplierName,
      poState: context.state,
      shipmentState: context.shipmentState,
      invoiceState: context.invoiceState,
      poLines: context.lines.map((line) => ({
        lineId: line.lineId,
        sku: line.sku,
        productName: line.productName,
        orderedQty: line.orderedQty,
        acceptedQty: line.previouslyAcceptedQty,
        unitPriceMinor: line.unitPriceMinor,
        unit: line.unit,
      })),
      bill,
      qtyTolerancePercent: options.qtyTolerancePercent,
      priceTolerancePercent: options.priceTolerancePercent,
    };
  }

  async postPurchaseBill(purchaseId: number): Promise<PurchaseSummary> {
    const purchase = await this.getPurchase(purchaseId);
    const drafts = purchase.invoices.filter(invoice => invoice.state === "draft");
    for (const invoice of drafts) {
      if (!invoice.invoiceDate) {
        await this.client.write("account.invoice", [invoice.id], {
          invoice_date: new Date().toISOString().slice(0, 10),
        });
      }
    }
    if (drafts.length) {
      await this.client.execute("account.invoice", "post", [drafts.map(invoice => invoice.id)]);
    }
    return this.getPurchase(purchaseId);
  }

  private async readSupplierBills(invoiceIds: number[]): Promise<SupplierBillSummary[]> {
    if (!invoiceIds.length) return [];
    const rows = await this.client.read("account.invoice", invoiceIds, [
      "id",
      "number",
      "state",
      "type",
      "party",
      "invoice_date",
      "payment_term_date",
      "total_amount",
      "untaxed_amount",
      "tax_amount",
      "amount_to_pay",
      "purchases",
      "company",
    ]);
    const partyIds = [
      ...new Set(rows.map((row) => idOf(row.party)).filter((id): id is number => id !== null)),
    ];
    const parties = partyIds.length
      ? await this.client.read("party.party", partyIds, ["id", "code", "name"])
      : [];
    const partyById = new Map(parties.map((party) => [Number(party.id), party]));
    return rows.map((row) => {
      const party = partyById.get(idOf(row.party) ?? -1);
      const purchaseIds = Array.isArray(row.purchases)
        ? row.purchases.map(idOf).filter((id): id is number => id !== null)
        : [];
      return {
        invoiceId: Number(row.id),
        number: typeof row.number === "string" ? row.number : null,
        state: String(row.state ?? ""),
        supplierCode: String(party?.code ?? "").trim(),
        supplierName: party?.name ? String(party.name) : null,
        partyId: idOf(row.party),
        invoiceDate: dateOf(row.invoice_date),
        paymentTermDate: dateOf(row.payment_term_date) || null,
        totalMinor: Number(decimalToMinor(decimalOf(row.total_amount ?? "0"))),
        untaxedMinor: Number(decimalToMinor(decimalOf(row.untaxed_amount ?? "0"))),
        taxMinor: Number(decimalToMinor(decimalOf(row.tax_amount ?? "0"))),
        amountToPayMinor: Number(decimalToMinor(decimalOf(row.amount_to_pay ?? "0"))),
        purchaseIds,
        companyId: idOf(row.company),
      };
    });
  }

  /** Posted supplier bills (account.invoice type `in`) with amount to pay and term date. */
  async listSupplierBills(options: {
    supplierCode?: string;
    includePaid?: boolean;
  } = {}): Promise<SupplierBillSummary[]> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    const domain: unknown[] = [
      ["type", "=", "in"],
      ["state", "in", options.includePaid ? ["posted", "paid"] : ["posted"]],
    ];
    if (options.supplierCode?.trim()) {
      const parties = await this.client.search(
        "party.party",
        [["code", "=", options.supplierCode.trim()]],
        1,
      );
      if (!parties.length) return [];
      domain.push(["party", "=", parties[0]]);
    }
    const ids = await this.client.search("account.invoice", domain, 500);
    const bills = await this.readSupplierBills(ids);
    return bills.sort(
      (a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || a.invoiceId - b.invoiceId,
    );
  }

  /** Supplier bills for the purchase register/scorecard (posted/paid, optionally drafts). */
  async listSupplierBillsForAnalytics(options: {
    includeDraft?: boolean;
    supplierCode?: string;
  } = {}): Promise<SupplierBillSummary[]> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    const states = options.includeDraft
      ? ["posted", "paid", "draft"]
      : ["posted", "paid"];
    const domain: unknown[] = [
      ["type", "=", "in"],
      ["state", "in", states],
    ];
    if (options.supplierCode?.trim()) {
      const parties = await this.client.search(
        "party.party",
        [["code", "=", options.supplierCode.trim()]],
        1,
      );
      if (!parties.length) return [];
      domain.push(["party", "=", parties[0]]);
    }
    const ids = await this.client.search("account.invoice", domain, 500);
    const bills = await this.readSupplierBills(ids);
    return bills.sort(
      (a, b) => b.invoiceDate.localeCompare(a.invoiceDate) || a.invoiceId - b.invoiceId,
    );
  }

  /** Purchase orders with lines for purchase register / vendor scorecard analytics. */
  async listPurchaseOrdersForAnalytics(): Promise<PurchaseOrderAnalytics[]> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    const ids = await this.client.search("purchase.purchase", [], 500);
    if (!ids.length) return [];
    const rows = await this.client.read("purchase.purchase", ids, [
      "id",
      "number",
      "party",
      "state",
      "shipment_state",
      "invoice_state",
      "purchase_date",
      "delivery_date",
      "total_amount",
      "lines",
      "invoices",
    ]);
    const partyIds = [
      ...new Set(rows.map((row) => idOf(row.party)).filter((id): id is number => id !== null)),
    ];
    const parties = partyIds.length
      ? await this.client.read("party.party", partyIds, ["id", "code", "name"])
      : [];
    const partyById = new Map(parties.map((party) => [Number(party.id), party]));
    const lineIds = rows.flatMap((row) =>
      Array.isArray(row.lines) ? row.lines.map(idOf).filter((id): id is number => id !== null) : [],
    );
    const lines = lineIds.length
      ? await this.client.read("purchase.line", lineIds, [
          "id",
          "product",
          "quantity",
          "unit",
          "unit_price",
        ])
      : [];
    const productIds = [
      ...new Set(
        lines.map((line) => idOf(line.product)).filter((id): id is number => id !== null),
      ),
    ];
    const products = productIds.length
      ? await this.client.read("product.product", productIds, ["id", "template"])
      : [];
    const templateIds = [
      ...new Set(
        products
          .map((product) => idOf(product.template))
          .filter((id): id is number => id !== null),
      ),
    ];
    const templates = templateIds.length
      ? await this.client.read("product.template", templateIds, ["id", "code", "name"])
      : [];
    const templateById = new Map(templates.map((template) => [Number(template.id), template]));
    const productById = new Map(products.map((product) => [Number(product.id), product]));
    const unitIds = [
      ...new Set(
        lines.map((line) => idOf(line.unit)).filter((id): id is number => id !== null),
      ),
    ];
    const units = unitIds.length
      ? await this.client.read("product.uom", unitIds, ["id", "name"])
      : [];
    const unitNames = new Map(units.map((unit) => [Number(unit.id), String(unit.name ?? "")]));
    const lineById = new Map(lines.map((line) => [Number(line.id), line]));
    return rows.map((row) => {
      const party = partyById.get(idOf(row.party) ?? -1);
      const orderLineIds = Array.isArray(row.lines)
        ? row.lines.map(idOf).filter((id): id is number => id !== null)
        : [];
      const orderLines: PurchaseOrderLineAnalytics[] = orderLineIds
        .map((lineId) => lineById.get(lineId))
        .filter((line): line is Record<string, unknown> => line !== undefined)
        .map((line) => {
          const productId = idOf(line.product);
          const product = productId !== null ? productById.get(productId) : undefined;
          const template = product ? templateById.get(idOf(product.template) ?? -1) : undefined;
          const unitPrice = decimalOf(line.unit_price);
          return {
            lineId: Number(line.id),
            sku: String(template?.code ?? ""),
            productName: String(template?.name ?? ""),
            quantity: Number(decimalOf(line.quantity)),
            unit: unitNames.get(idOf(line.unit) ?? -1) ?? "",
            unitPrice,
            unitPriceMinor: Number(decimalToMinor(unitPrice)),
          };
        });
      return {
        orderId: Number(row.id),
        number: typeof row.number === "string" ? row.number : null,
        supplierCode: String(party?.code ?? "").trim(),
        supplierName: party?.name ? String(party.name) : null,
        purchaseDate: dateOf(row.purchase_date),
        deliveryDate: dateOf(row.delivery_date) || null,
        state: String(row.state ?? ""),
        shipmentState: String(row.shipment_state ?? ""),
        invoiceState: String(row.invoice_state ?? ""),
        totalMinor: Number(decimalToMinor(decimalOf(row.total_amount ?? "0"))),
        invoiceIds: Array.isArray(row.invoices)
          ? row.invoices.map(idOf).filter((id): id is number => id !== null)
          : [],
        lines: orderLines,
      };
    });
  }

  async getSupplierBill(invoiceId: number): Promise<SupplierBillSummary> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    let row: Record<string, unknown>;
    try {
      const [found] = await this.client.read("account.invoice", [invoiceId], ["type", "state"]);
      if (!found) throw new Error(`Supplier bill ${invoiceId} not found`);
      row = found;
    } catch (error) {
      const message = (error as Error).message;
      if (/trying to read record|not found|doesn.t exist|does not exist/i.test(message)) {
        throw new Error(`Supplier bill ${invoiceId} not found`);
      }
      throw error;
    }
    if (String(row.type) !== "in") throw new Error(`Invoice ${invoiceId} is not a supplier bill`);
    const [bill] = await this.readSupplierBills([invoiceId]);
    if (!bill) throw new Error(`Supplier bill ${invoiceId} not found`);
    return bill;
  }

  /** Link an unreconciled supplier payable payment line to an invoice (partial payment link). */
  private async linkPaymentLineToInvoice(paymentLineId: number, invoiceId: number): Promise<boolean> {
    const isLinked = async (): Promise<boolean> => {
      const [invoice] = await this.client.read("account.invoice", [invoiceId], ["payment_lines"]);
      const ids = Array.isArray(invoice?.payment_lines)
        ? invoice.payment_lines.map(Number)
        : [];
      return ids.includes(paymentLineId);
    };
    if (await isLinked()) return true;
    try {
      await this.client.write("account.move.line", [paymentLineId], {
        invoice_payment: invoiceId,
      });
    } catch {
      // Fall through to the explicit many2many write below.
    }
    if (await isLinked()) return true;
    try {
      await this.client.write("account.invoice", [invoiceId], {
        payment_lines: [["add", [paymentLineId]]],
      });
    } catch {
      // Report failure after the verification read.
    }
    return isLinked();
  }

  /** Reconcile unpaid/payment lines of an invoice when the net amount to pay reaches zero. */
  private async reconcileInvoiceIfSettled(
    invoiceId: number,
    date: string,
  ): Promise<{ state: string; amountToPayMinor: number; reconciled: boolean; paymentLines: number[] }> {
    const [invoice] = await this.client.read("account.invoice", [invoiceId], [
      "state",
      "amount_to_pay",
      "lines_to_pay",
      "payment_lines",
    ]);
    const state = String(invoice?.state ?? "");
    const amountToPayMinor = Number(decimalToMinor(decimalOf(invoice?.amount_to_pay ?? "0")));
    const lineIds = [
      ...new Set([
        ...(Array.isArray(invoice?.lines_to_pay)
          ? invoice.lines_to_pay.map((value) => Number(value))
          : []),
        ...(Array.isArray(invoice?.payment_lines)
          ? invoice.payment_lines.map((value) => Number(value))
          : []),
      ]),
    ];
    let reconciled = false;
    if (lineIds.length && amountToPayMinor <= 0) {
      const rows = await this.client.read("account.move.line", lineIds, [
        "id",
        "account",
        "reconciliation",
        "debit",
        "credit",
      ]);
      const company = await this.procurementCompanyId();
      const payableAccountId = await this.accountIdByCode(company, "2000");
      const open = rows.filter(
        (row) => !row.reconciliation && idOf(row.account) === payableAccountId,
      );
      const net = open.reduce(
        (sum, row) =>
          sum +
          Number(decimalToMinor(decimalOf(row.debit))) -
          Number(decimalToMinor(decimalOf(row.credit))),
        0,
      );
      if (open.length >= 2 && net === 0) {
        await this.client.create("account.move.reconciliation", {
          date,
          lines: [["add", open.map((row) => Number(row.id))]],
        });
        reconciled = true;
      }
    }
    const [after] = await this.client.read("account.invoice", [invoiceId], [
      "state",
      "amount_to_pay",
      "payment_lines",
    ]);
    return {
      state: String(after?.state ?? state),
      amountToPayMinor: Number(decimalToMinor(decimalOf(after?.amount_to_pay ?? amountToPayMinor))),
      reconciled,
      paymentLines: Array.isArray(after?.payment_lines)
        ? after.payment_lines.map(Number)
        : [],
    };
  }

  /**
   * Post a supplier payment (invoice payment or advance) to Tryton: Dr Trade Payables (party) /
   * Cr bank account in the PAYOUT journal. Invoice payments are linked via `invoice_payment` so
   * partial payments reduce amount_to_pay; once net is zero the lines are reconciled (invoice paid).
   */
  async postSupplierPayment(input: {
    invoiceId?: number | null;
    supplierCode?: string | null;
    amountMinor: number;
    date: string;
    reference: string;
    description: string;
    bankAccount?: string;
  }): Promise<SupplierPaymentResult> {
    if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
      throw new Error("Payment amount must be a positive integer");
    }
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    let partyId: number | null = null;
    let invoiceNumber: string | null = null;
    let invoiceId: number | null = null;
    if (input.invoiceId !== undefined && input.invoiceId !== null) {
      invoiceId = input.invoiceId;
      let invoiceRow: Record<string, unknown>;
      try {
        const [row] = await this.client.read("account.invoice", [invoiceId], [
          "id",
          "number",
          "type",
          "state",
          "party",
          "amount_to_pay",
        ]);
        if (!row) throw new Error(`Supplier bill ${invoiceId} not found`);
        invoiceRow = row;
      } catch (error) {
        const message = (error as Error).message;
        if (/trying to read record|not found|doesn.t exist|does not exist/i.test(message)) {
          throw new Error(`Supplier bill ${invoiceId} not found`);
        }
        throw error;
      }
      if (String(invoiceRow.type) !== "in") throw new Error(`Invoice ${invoiceId} is not a supplier bill`);
      if (String(invoiceRow.state) !== "posted") {
        throw new Error(`Supplier bill ${invoiceId} is ${String(invoiceRow.state)}, not posted`);
      }
      const currentToPay = Number(decimalToMinor(decimalOf(invoiceRow.amount_to_pay ?? "0")));
      if (input.amountMinor > currentToPay) {
        throw new Error(
          `Payment ${input.amountMinor} exceeds bill ${invoiceId} amount to pay ${currentToPay}`,
        );
      }
      partyId = idOf(invoiceRow.party);
      invoiceNumber = typeof invoiceRow.number === "string" ? invoiceRow.number : null;
    }
    if (!partyId && input.supplierCode?.trim()) {
      const found = await this.client.search(
        "party.party",
        [["code", "=", input.supplierCode.trim()]],
        1,
      );
      if (!found.length) throw new Error(`Unknown supplier code: ${input.supplierCode}`);
      partyId = found[0];
    }
    if (!partyId) {
      throw new Error(`Supplier party missing for payment ${input.reference}`);
    }
    const [party] = await this.client.read("party.party", [partyId], ["code", "name"]);
    const partyCode = String(party?.code ?? "").trim();
    if (!partyCode) throw new Error(`Supplier party ${partyId} has no party code`);
    const posting = new TrytonPostingService(this.client);
    const posted = await posting.postJournal({
      company: this.defaultCompanyName ?? process.env.TRYTON_PROCUREMENT_COMPANY ?? "BazarBee Trading",
      journal: "PAYOUT",
      date: input.date,
      description: input.description,
      reference: input.reference,
      amountUnit: "minor",
      lines: [
        { account: "2000", debit: input.amountMinor, party: partyCode },
        { account: input.bankAccount?.trim() || "1320", credit: input.amountMinor },
      ],
    });
    const [move] = await this.client.read("account.move", [posted.moveId], ["lines", "number"]);
    const lineIds = Array.isArray(move?.lines) ? move.lines.map(Number) : [];
    const lines = lineIds.length
      ? await this.client.read("account.move.line", lineIds, [
          "id",
          "account",
          "debit",
          "credit",
          "reconciliation",
        ])
      : [];
    const payableAccountId = await this.accountIdByCode(company, "2000");
    const bankAccountId = await this.accountIdByCode(
      company,
      input.bankAccount?.trim() || "1320",
    ).catch(() => null);
    const payableLine = lines.find(
      (line) =>
        idOf(line.account) === payableAccountId &&
        Number(decimalToMinor(decimalOf(line.debit))) > 0,
    );
    if (!payableLine) throw new Error(`Payment move ${posted.moveId} has no payable debit line`);
    const bankLine = bankAccountId
      ? lines.find(
          (line) =>
            idOf(line.account) === bankAccountId &&
            Number(decimalToMinor(decimalOf(line.credit))) > 0,
        )
      : undefined;
    const payableLineId = Number(payableLine.id);
    if (invoiceId !== null) {
      const linked = await this.linkPaymentLineToInvoice(payableLineId, invoiceId);
      if (!linked) {
        throw new Error(
          `Payment line ${payableLineId} could not be linked to invoice ${invoiceId}`,
        );
      }
      const settled = await this.reconcileInvoiceIfSettled(invoiceId, input.date);
      return {
        invoiceId,
        invoiceNumber,
        amountMinor: input.amountMinor,
        moveId: posted.moveId,
        moveNumber: posted.number ?? (move?.number ? String(move.number) : null),
        payableLineId,
        bankLineId: bankLine ? Number(bankLine.id) : null,
        paymentLines: settled.paymentLines,
        invoiceState: settled.state,
        amountToPayMinor: settled.amountToPayMinor,
        reconciled: settled.reconciled,
      };
    }
    return {
      invoiceId: null,
      invoiceNumber: null,
      amountMinor: input.amountMinor,
      moveId: posted.moveId,
      moveNumber: posted.number ?? (move?.number ? String(move.number) : null),
      payableLineId,
      bankLineId: bankLine ? Number(bankLine.id) : null,
      paymentLines: [],
      invoiceState: null,
      amountToPayMinor: null,
      reconciled: false,
    };
  }

  /** Apply an unreconciled paid supplier advance (debit on 2000) to an open supplier bill. */
  async applySupplierAdvanceToInvoice(input: {
    payableLineId: number;
    invoiceId: number;
    date: string;
  }): Promise<{
    invoiceId: number;
    invoiceNumber: string | null;
    advanceAmountMinor: number;
    payableLineId: number;
    invoiceState: string;
    amountToPayMinor: number;
    reconciled: boolean;
    paymentLines: number[];
  }> {
    const company = await this.procurementCompanyId();
    await this.setCompanyContext(company);
    const payableAccountId = await this.accountIdByCode(company, "2000");
    let line: Record<string, unknown>;
    try {
      const [row] = await this.client.read("account.move.line", [input.payableLineId], [
        "id",
        "account",
        "party",
        "debit",
        "credit",
        "reconciliation",
        "move_state",
      ]);
      if (!row) throw new Error(`Payment line ${input.payableLineId} not found`);
      line = row;
    } catch (error) {
      const message = (error as Error).message;
      if (/trying to read record|not found|doesn.t exist|does not exist/i.test(message)) {
        throw new Error(`Payment line ${input.payableLineId} not found`);
      }
      throw error;
    }
    if (idOf(line.account) !== payableAccountId) {
      throw new Error(`Payment line ${input.payableLineId} is not on the supplier payable account`);
    }
    if (line.reconciliation) throw new Error(`Payment line ${input.payableLineId} is already reconciled`);
    const advanceAmountMinor = Number(decimalToMinor(decimalOf(line.debit)));
    if (advanceAmountMinor <= 0 || Number(decimalToMinor(decimalOf(line.credit))) !== 0) {
      throw new Error(`Payment line ${input.payableLineId} is not a supplier payment debit`);
    }
    let invoiceRow: Record<string, unknown>;
    try {
      const [row] = await this.client.read("account.invoice", [input.invoiceId], [
        "id",
        "number",
        "type",
        "state",
        "party",
        "amount_to_pay",
      ]);
      if (!row) throw new Error(`Supplier bill ${input.invoiceId} not found`);
      invoiceRow = row;
    } catch (error) {
      const message = (error as Error).message;
      if (/trying to read record|not found|doesn.t exist|does not exist/i.test(message)) {
        throw new Error(`Supplier bill ${input.invoiceId} not found`);
      }
      throw error;
    }
    if (String(invoiceRow.type) !== "in") throw new Error(`Invoice ${input.invoiceId} is not a supplier bill`);
    if (String(invoiceRow.state) !== "posted") {
      throw new Error(`Supplier bill ${input.invoiceId} is ${String(invoiceRow.state)}, not posted`);
    }
    const invoicePartyId = idOf(invoiceRow.party);
    if (idOf(line.party) !== null && invoicePartyId !== null && idOf(line.party) !== invoicePartyId) {
      throw new Error("Advance party does not match the supplier bill party");
    }
    const currentToPay = Number(decimalToMinor(decimalOf(invoiceRow.amount_to_pay ?? "0")));
    if (advanceAmountMinor > currentToPay) {
      throw new Error(
        `Advance ${advanceAmountMinor} exceeds bill ${input.invoiceId} amount to pay ${currentToPay}`,
      );
    }
    const linked = await this.linkPaymentLineToInvoice(input.payableLineId, input.invoiceId);
    if (!linked) {
      throw new Error(
        `Advance line ${input.payableLineId} could not be linked to invoice ${input.invoiceId}`,
      );
    }
    const settled = await this.reconcileInvoiceIfSettled(input.invoiceId, input.date);
    return {
      invoiceId: input.invoiceId,
      invoiceNumber: typeof invoiceRow.number === "string" ? invoiceRow.number : null,
      advanceAmountMinor,
      payableLineId: input.payableLineId,
      invoiceState: settled.state,
      amountToPayMinor: settled.amountToPayMinor,
      reconciled: settled.reconciled,
      paymentLines: settled.paymentLines,
    };
  }

  async payPurchaseBill(purchaseId: number): Promise<{
    purchaseId: number;
    invoiceId: number;
    invoiceNumber: string | null;
    amountMinor: number;
    paymentMoveId: number | null;
    paymentNumber: string | null;
    invoiceState: string;
    amountToPay: string;
    reconciled: boolean;
  }> {
    const purchase = await this.getPurchase(purchaseId);
    const invoice = purchase.invoices.find(
      candidate => candidate.state !== "paid" && Number(candidate.amountToPay) > 0,
    );
    if (!invoice) {
      const existing = purchase.invoices[0];
      let paymentMoveId: number | null = null;
      let paymentNumber: string | null = null;
      if (existing) {
        const moves = await this.client.search(
          "account.move",
          [["bazarbee_reference", "=", `PAY-BILL:${existing.id}`]],
          1,
        );
        if (moves.length) {
          const [move] = await this.client.read("account.move", moves, ["id", "number"]);
          paymentMoveId = Number(move.id);
          paymentNumber = move.number ? String(move.number) : null;
        }
      }
      return {
        purchaseId,
        invoiceId: existing?.id ?? 0,
        invoiceNumber: existing?.number ?? null,
        amountMinor: 0,
        paymentMoveId,
        paymentNumber,
        invoiceState: existing?.state ?? "paid",
        amountToPay: existing?.amountToPay ?? "0",
        reconciled: true,
      };
    }

    const amountMinor = Number(decimalToMinor(invoice.amountToPay));
    if (amountMinor <= 0) throw new Error("Supplier bill has no amount to pay");
    const [invoiceRow] = await this.client.read("account.invoice", [invoice.id], [
      "lines_to_pay",
      "party",
      "state",
    ]);
    const invoiceLineIds = Array.isArray(invoiceRow?.lines_to_pay)
      ? invoiceRow.lines_to_pay.map(Number)
      : [];
    const invoiceLineId = invoiceLineIds[0];
    if (!invoiceLineId) throw new Error(`Supplier bill ${invoice.id} has no payable line`);
    const partyId = idOf(invoiceRow?.party);
    if (!partyId) throw new Error(`Supplier bill ${invoice.id} has no party`);
    const [party] = await this.client.read("party.party", [partyId], ["code", "name"]);
    const partyCode = String(party?.code ?? "").trim();
    if (!partyCode) {
      throw new Error(`Supplier ${partyId} has no party code for payment posting`);
    }

    const [invoiceLine] = await this.client.read("account.move.line", [invoiceLineId], [
      "reconciliation",
    ]);
    if (invoiceLine?.reconciliation) {
      return {
        purchaseId,
        invoiceId: invoice.id,
        invoiceNumber: invoice.number,
        amountMinor,
        paymentMoveId: null,
        paymentNumber: null,
        invoiceState: invoice.state,
        amountToPay: invoice.amountToPay,
        reconciled: true,
      };
    }

    const companyName =
      this.defaultCompanyName ??
      process.env.TRYTON_PROCUREMENT_COMPANY ??
      "BazarBee Trading";
    const posting = new TrytonPostingService(this.client);
    const result = await posting.postJournal({
      company: companyName,
      journal: "PAYOUT",
      date: invoice.invoiceDate || new Date().toISOString().slice(0, 10),
      description: `Supplier bill payment ${invoice.number ?? invoice.id}`,
      reference: `PAY-BILL:${invoice.id}`,
      amountUnit: "minor",
      lines: [
        { account: "2000", debit: amountMinor, party: partyCode },
        { account: "1320", credit: amountMinor },
      ],
    });

    const [paymentMove] = await this.client.read("account.move", [result.moveId], ["lines"]);
    const paymentLineIds = Array.isArray(paymentMove?.lines)
      ? paymentMove.lines.map(Number)
      : [];
    const paymentLines = paymentLineIds.length
      ? await this.client.read("account.move.line", paymentLineIds, [
        "id",
        "account",
        "debit",
        "credit",
      ])
      : [];
    const payableAccount = await this.accountIdByCode(
      await this.companyByName(companyName),
      "2000",
    );
    const paymentLine = paymentLines.find(
      line =>
        idOf(line.account) === payableAccount &&
        Number(decimalToMinor(line.debit)) > 0,
    );
    if (!paymentLine) {
      throw new Error(`Payment move ${result.moveId} has no payable debit line`);
    }
    const [currentInvoiceLine] = await this.client.read(
      "account.move.line",
      [invoiceLineId],
      ["reconciliation"],
    );
    if (!currentInvoiceLine?.reconciliation) {
      await this.client.create("account.move.reconciliation", {
        date: new Date().toISOString().slice(0, 10),
        lines: [["add", [invoiceLineId, Number(paymentLine.id)]]],
      });
    }

    const [updated] = await this.client.read("account.invoice", [invoice.id], [
      "state",
      "amount_to_pay",
      "number",
    ]);
    return {
      purchaseId,
      invoiceId: invoice.id,
      invoiceNumber: updated?.number ? String(updated.number) : invoice.number,
      amountMinor,
      paymentMoveId: result.moveId,
      paymentNumber: result.number,
      invoiceState: String(updated?.state ?? invoice.state),
      amountToPay: decimalOf(updated?.amount_to_pay ?? invoice.amountToPay),
      reconciled: true,
    };
  }

  getMoveIdByRef(checkoutRef: string): number | undefined {
    return this.moveByRef.get(checkoutRef);
  }
}
