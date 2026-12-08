import { TrytonClient } from "./client.js";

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

export class TrytonErp {
  private productBySku = new Map<string, number>();
  private moveByRef = new Map<string, number>();
  private storageLocations?: Array<{ id: number; name: string }>;
  private sellerLocations = new Map<string, number>();

  constructor(
    private readonly client: TrytonClient,
    private readonly username = "admin",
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
    const users = await this.client.search("res.user", [["login", "=", this.username]], 1);
    if (users.length) {
      // many2many write uses [["add", [ids]]] command format.
      await this.client.write("res.user", users, {
        companies: [["add", [companyId]]],
      });
    }
    // Record rules evaluate against the context company; set it globally.
    this.client.setContext({ company: companyId });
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
    const storage = input.sellerId
      ? await this.sellerLocation(input.sellerId)
      : await this.storageLocationId();
    const quantity = Math.abs(input.quantity);
    const positive = input.quantity > 0;
    const fromLocation = positive ? await this.supplierLocationId() : storage;
    const toLocation = positive ? storage : await this.customerLocationId();
    const company = await this.companyId();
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

  getMoveIdByRef(checkoutRef: string): number | undefined {
    return this.moveByRef.get(checkoutRef);
  }
}
