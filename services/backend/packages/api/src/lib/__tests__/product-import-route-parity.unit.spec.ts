import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { POST } from "../../api/admin/buildkart/product-import/route";
import { planFulfilmentRow } from "../product-import-fulfilment";
import * as pickup from "../pickup-points";
import * as bulk from "../product-bulk-update";
import * as b2b from "../b2b-pricing";
import * as rbac from "../rbac";
import type {
  PickupCoverageRowRecord,
  PickupPointRecord,
} from "../pickup-points";

jest.mock("../rbac", () => ({
  ...jest.requireActual("../rbac"),
  hasPermission: jest.fn(),
}));
jest.mock("../b2b-pricing", () => ({
  ...jest.requireActual("../b2b-pricing"),
  isB2bPricingConfigured: jest.fn(),
}));
jest.mock("../pickup-points", () => ({
  ...jest.requireActual("../pickup-points"),
  fetchPickupCoverage: jest.fn(),
  fetchPickupPointsForSeller: jest.fn(),
  checkPickupFulfilment: jest.fn(),
  bulkUpsertPickupRouting: jest.fn(),
  rollbackPickupRoutingBatch: jest.fn(),
}));
jest.mock("../product-bulk-update", () => ({
  ...jest.requireActual("../product-bulk-update"),
  loadExistingUpdateSnapshot: jest.fn(),
  planExistingSkuUpdate: jest.fn(),
  applyPlannedSkuUpdate: jest.fn(),
}));

const sellerId = "sel_arihant";
const point: PickupPointRecord = {
  id: "pp_basanwada",
  seller_id: sellerId,
  code: "ARI-BAS",
  name: "Arihant Basanwada",
  address_1: "Main Market, Basanwada",
  address_2: "Near Bus Stand",
  city: "Basanwada",
  state: "Rajasthan",
  pincode: "303302",
  phone: null,
  hours: "",
  active: true,
};
const coverage: PickupCoverageRowRecord[] = [
  {
    id: "pc_1",
    seller_id: sellerId,
    sku: null,
    customer_pincode: "303302",
    pickup_point_id: point.id,
    active: true,
    batch_id: null,
    point,
  },
];
const skus = ["Minigold_3.00-18_Rear_MG44", "Minigold_3.00-18_Rear_MG49"];
const row = (sku: string, address?: string) => ({
  variant_sku: sku,
  seller: "Arihant Trader",
  fulfilment_mode: address ? "both" : "",
  pickup_point_name: address ? "Arihant Basanwada" : "",
  pickup_address_1: address ?? "",
  pickup_address_2: address ? "Near Bus Stand" : "",
  pickup_city: address ? "Basanwada" : "",
  pickup_state: address ? "Rajasthan" : "",
  pickup_pincode: address ? "303302" : "",
});

describe("POST product import: route-level Validate/Apply pickup parity", () => {
  const coverageRead = jest.mocked(pickup.fetchPickupCoverage);
  const routingWrite = jest.mocked(pickup.bulkUpsertPickupRouting);
  const routingRollback = jest.mocked(pickup.rollbackPickupRoutingBatch);
  const pickupCheck = jest.mocked(pickup.checkPickupFulfilment);
  const update = jest.mocked(bulk.applyPlannedSkuUpdate);

  beforeEach(() => {
    jest.resetAllMocks();
    jest.mocked(rbac.hasPermission).mockReturnValue(true);
    jest.mocked(b2b.isB2bPricingConfigured).mockResolvedValue(true);
    coverageRead.mockResolvedValue({
      coverage_mode: "enforced",
      rows: coverage,
    });
    jest.mocked(pickup.fetchPickupPointsForSeller).mockResolvedValue({
      coverage_mode: "enforced",
      points: [point],
    });
    pickupCheck.mockResolvedValue({
      ok: true,
      blockers: [],
      warnings: [],
      coverage_mode: "enforced",
      mode: "pickup_only",
    });
    routingWrite.mockResolvedValue({
      batch_id: "batch_1",
      points_created: 0,
      points_reused: 1,
      coverage_upserted: 1,
      coverage_removed: 0,
      sellers: [sellerId],
      coverage_mode: "enforced",
    });
    routingRollback.mockResolvedValue({
      batch_id: "batch_1",
      status: "rolled_back",
    });
    jest.mocked(bulk.loadExistingUpdateSnapshot).mockImplementation(
      async (_scope, input) =>
        ({
          productId: input.productId,
          variantId: input.variantId,
          title: "Minigold tyre",
          fulfilment: {
            mode: "both",
            pickup_point_by_seller: {},
            configuration_error: null,
          },
          variantOffers: [
            {
              offerId: "offer_1",
              sellerId,
              sku: input.sku,
            },
          ],
          variants: [
            {
              id: input.variantId,
              sellerId,
              sku: input.sku,
            },
          ],
        }) as Awaited<ReturnType<typeof bulk.loadExistingUpdateSnapshot>>,
    );
    jest
      .mocked(bulk.planExistingSkuUpdate)
      .mockImplementation((source, snapshot, context) => {
        const fulfilmentPlan = planFulfilmentRow({
          row: source,
          sellerId,
          current: snapshot.fulfilment ?? null,
          points: snapshot.pickupPoints ?? [],
          routingActive: context.routingActive,
          routingSellerId: context.routingSellerId,
          coveredPoints: context.routingCoveredPoints,
          routingExplicit: context.routingExplicit,
        });
        return {
          errors: fulfilmentPlan.errors,
          fulfilmentPlan,
          matchedOfferId: "offer_1",
          sellerChange: null,
          stockQuantity: null,
        } as ReturnType<typeof bulk.planExistingSkuUpdate>;
      });
    update.mockResolvedValue({ productId: "prod_1" });
  });

  const invoke = async (
    body: Record<string, unknown>,
    options: { products?: Array<Record<string, unknown>> } = {},
  ) => {
    const graph = jest.fn(
      async ({
        entity,
        filters,
      }: {
        entity: string;
        filters?: { sku?: string };
      }) => {
        if (entity === "seller")
          return {
            data: [
              {
                id: sellerId,
                name: "Arihant Trader",
                handle: "arihant",
                stock_locations: [{ id: "loc_1" }],
              },
            ],
          };
        if (entity === "product_category" || entity === "sales_channel")
          return { data: [] };
        if (entity === "product") return { data: options.products ?? [] };
        if (entity === "variant")
          return {
            data: filters?.sku
              ? [
                  {
                    id: `variant_${filters.sku}`,
                    product_id: "prod_1",
                    sku: filters.sku,
                  },
                ]
              : [],
          };
        if (entity === "offer")
          return {
            data: filters?.sku
              ? [
                  {
                    sku: filters.sku,
                    seller_id: sellerId,
                    product_id: "prod_1",
                  },
                ]
              : [{ sku: skus[0], seller_id: sellerId, product_id: "prod_1" }],
          };
        return { data: [] };
      },
    );
    let response: Record<string, unknown> = {};
    let status = 200;
    const requestBody =
      body.mode === "apply" &&
      !Array.isArray(body.approved_rows) &&
      Array.isArray(body.rows)
        ? {
            ...body,
            approved_rows: (body.rows as unknown[]).map((_, index) => index + 2),
          }
        : body;
    await POST(
      {
        body: requestBody,
        auth_context: { actor_id: "admin_1" },
        scope: {
          resolve: (key: string) =>
            key === ContainerRegistrationKeys.QUERY ? { graph } : null,
        },
      } as Parameters<typeof POST>[0],
      {
        status: (value: number) => {
          status = value;
          return {
            json: (data: unknown) => {
              response = data as Record<string, unknown>;
            },
          };
        },
        json: (data: unknown) => {
          response = data as Record<string, unknown>;
        },
      } as Parameters<typeof POST>[1],
    );
    return {
      status,
      response: response as {
        totals?: { ready: number; updated: number; failed: number };
        results?: Array<{
          status: string;
          action: string;
          errors: string[];
          routing_governed?: boolean;
          routing_note?: string;
        }>;
        message?: string;
        routing?: {
          provided: boolean;
          totals: { valid: number; invalid: number };
          applied: { coverage_upserted: number } | null;
          warnings: string[];
        };
      },
    };
  };

  it("matches two corrected SKUs to covered points on Validate and Apply without a pin", async () => {
    const rows = skus.map((sku) => row(sku, point.address_1));
    const validated = await invoke({ mode: "validate", rows });
    const applied = await invoke({ mode: "apply", rows });
    expect(validated.response.totals).toMatchObject({ ready: 2, failed: 0 });
    expect(applied.response.totals).toMatchObject({ updated: 2, failed: 0 });
    expect(
      validated.response.results?.map((result) => result.routing_governed),
    ).toEqual([true, true]);
    expect(
      applied.response.results?.map((result) => result.routing_governed),
    ).toEqual([true, true]);
    expect(validated.response.results?.[0].routing_note).toContain(
      "matched an active covered point",
    );
    expect(update).toHaveBeenCalledTimes(2);
    expect(routingWrite).not.toHaveBeenCalled();
  });

  it("rejects uncovered addresses in both modes before product writes", async () => {
    const rows = skus.map((sku) => row(sku, "55 Not Covered"));
    const validated = await invoke({ mode: "validate", rows });
    const applied = await invoke({ mode: "apply", rows });
    for (const result of [validated, applied]) {
      expect(result.response.totals).toMatchObject({ failed: 2 });
      expect(result.response.results?.[0].errors[0]).toContain(
        "active covered pickup point",
      );
    }
    expect(update).not.toHaveBeenCalled();
  });

  it("keeps a master-style blank row informational and ready", async () => {
    const validated = await invoke({
      mode: "validate",
      rows: skus.map((sku) => row(sku)),
    });
    expect(validated.response.totals).toMatchObject({ ready: 2, failed: 0 });
    expect(
      validated.response.results?.every((result) => result.routing_governed),
    ).toBe(true);
  });

  it("does not turn a coverage outage into a ready/apply result or routing write", async () => {
    coverageRead.mockRejectedValue(new Error("register timed out"));
    const rows = [row(skus[0], point.address_1)];
    for (const mode of ["validate", "apply"]) {
      const result = await invoke({ mode, rows });
      expect(result.status).toBe(502);
      expect(result.response.message).toContain("register timed out");
    }
    expect(update).not.toHaveBeenCalled();
    expect(routingWrite).not.toHaveBeenCalled();
  });

  it("checks pickup-only readiness during Validate for existing coverage", async () => {
    pickupCheck.mockResolvedValue({
      ok: false,
      blockers: [
        { code: "pickup_coverage_missing", message: "No active route" },
      ],
      warnings: [],
      coverage_mode: "enforced",
      mode: "pickup_only",
    });
    const result = await invoke({
      mode: "validate",
      rows: [
        { ...row(skus[0], point.address_1), fulfilment_mode: "pickup_only" },
      ],
    });
    expect(pickupCheck).toHaveBeenCalled();
    expect(result.response.results?.[0].errors[0]).toContain("No active route");
  });

  it("recognizes a new covered point supplied by a companion routing CSV in both modes", async () => {
    const address = "55 New Street";
    const rows = [row(skus[0], address)];
    const routing_rows = [
      {
        seller: "Arihant Trader",
        variant_sku: "",
        pickup_service_pincodes: "302001",
        pickup_point_name: "New",
        pickup_address_1: address,
        pickup_address_2: "Near Bus Stand",
        pickup_city: "Basanwada",
        pickup_state: "Rajasthan",
        pickup_pincode: "303302",
        active: "yes",
      },
    ];
    for (const mode of ["validate", "apply"]) {
      const result = await invoke({
        mode,
        rows,
        routing_rows,
        routing_mode: "replace",
      });
      expect(result.response.results?.[0]).toMatchObject({
        status: mode === "apply" ? "updated" : "ready",
        routing_governed: true,
        errors: [],
      });
    }
    expect(routingWrite).toHaveBeenCalledTimes(1);
    expect(routingWrite.mock.calls[0][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: null,
        pincodes: ["302001"],
        active: true,
        address: expect.objectContaining({ address_1: address }),
      }),
    ]);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("does not synthesize a SKU default from a product row alongside a seller-wide route", async () => {
    const rows = [row(skus[0], point.address_1)];
    const routing_rows = [
      {
        seller: "Arihant Trader",
        variant_sku: "",
        pickup_service_pincodes: "302001",
        pickup_point_name: "New",
        pickup_address_1: "55 New Street",
        pickup_city: "Basanwada",
        pickup_state: "Rajasthan",
        pickup_pincode: "303302",
        active: "yes",
      },
    ];
    for (const mode of ["validate", "apply"]) {
      const result = await invoke({ mode, rows, routing_rows });
      expect(result.status).toBe(200);
      expect(result.response.results?.[0]).toMatchObject({
        status: mode === "apply" ? "updated" : "ready",
        routing_governed: true,
        errors: [],
      });
    }
    expect(routingWrite).toHaveBeenCalledTimes(1);
    const entries = routingWrite.mock.calls[0][0].entries;
    expect(entries).toHaveLength(1);
    expect(entries[0]).toMatchObject({
      seller_id: sellerId,
      sku: null,
      pincodes: ["302001"],
      active: true,
    });
    expect(
      entries.some(
        (entry) => entry.sku === skus[0] && entry.pincodes.length === 0,
      ),
    ).toBe(false);
  });

  it("writes an explicit SKU default only when the routing CSV supplies one", async () => {
    const rows = [row(skus[0], point.address_1)];
    const routing_rows = [
      {
        seller: "Arihant Trader",
        variant_sku: skus[0],
        pickup_service_pincodes: "",
        pickup_point_name: "Arihant Basanwada",
        pickup_address_1: point.address_1,
        pickup_address_2: point.address_2 ?? "",
        pickup_city: point.city,
        pickup_state: point.state,
        pickup_pincode: point.pincode,
        active: "yes",
      },
    ];
    for (const mode of ["validate", "apply"]) {
      const result = await invoke({ mode, rows, routing_rows });
      expect(result.status).toBe(200);
      expect(result.response.results?.[0]).toMatchObject({
        status: mode === "apply" ? "updated" : "ready",
        errors: [],
      });
    }
    expect(routingWrite).toHaveBeenCalledTimes(1);
    expect(routingWrite.mock.calls[0][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: [],
        active: true,
        address: expect.objectContaining({ address_1: point.address_1 }),
      }),
    ]);
  });

  it("fails closed when pickup points are unavailable during pin preservation", async () => {
    jest
      .mocked(pickup.fetchPickupPointsForSeller)
      .mockRejectedValue(new Error("points register timed out"));
    const rows = [row(skus[0])];
    const routing_rows = [
      {
        seller: "Arihant Trader",
        variant_sku: "",
        pickup_service_pincodes: "302001",
        pickup_point_name: "New",
        pickup_address_1: "55 New Street",
        pickup_city: "Basanwada",
        pickup_state: "Rajasthan",
        pickup_pincode: "303302",
        active: "yes",
      },
    ];
    const products = [
      {
        id: "prod_1",
        metadata: {
          buildkart_fulfilment: {
            version: 1,
            mode: "both",
            pickup_point_by_seller: { [sellerId]: point.id },
          },
        },
      },
    ];
    for (const mode of ["validate", "apply"]) {
      const result = await invoke({ mode, rows, routing_rows }, { products });
      expect(result.status).toBe(502);
      expect(result.response.message).toContain("points register timed out");
    }
    expect(routingWrite).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("carries an existing active pin into a SKU default only after confirming it is active", async () => {
    const rows = [row(skus[0])];
    const routing_rows = [
      {
        seller: "Arihant Trader",
        variant_sku: "",
        pickup_service_pincodes: "302001",
        pickup_point_name: "New",
        pickup_address_1: "55 New Street",
        pickup_city: "Basanwada",
        pickup_state: "Rajasthan",
        pickup_pincode: "303302",
        active: "yes",
      },
    ];
    const products = [
      {
        id: "prod_1",
        metadata: {
          buildkart_fulfilment: {
            version: 1,
            mode: "both",
            pickup_point_by_seller: { [sellerId]: point.id },
          },
        },
      },
    ];
    const validated = await invoke(
      { mode: "validate", rows, routing_rows },
      { products },
    );
    const applied = await invoke(
      { mode: "apply", rows, routing_rows },
      { products },
    );
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 0 });
    expect(applied.response.totals).toMatchObject({ updated: 1, failed: 0 });
    expect(routingWrite).toHaveBeenCalledTimes(1);
    expect(routingWrite.mock.calls[0][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: null,
        pincodes: ["302001"],
      }),
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: [],
        point_id: point.id,
        active: true,
      }),
    ]);
  });

  it("updates SKU pickup routing from the product CSV with no companion routing rows", async () => {
    const address = "55 New Street";
    const rows = [
      {
        ...row(skus[0], address),
        pickup_service_pincodes: "302001,302002",
        pickup_routing_active: "yes",
      },
    ];
    for (const mode of ["validate", "apply"]) {
      const result = await invoke({ mode, rows });
      expect(result.status).toBe(200);
      expect(result.response.results?.[0]).toMatchObject({
        status: mode === "apply" ? "updated" : "ready",
        action: "update",
        routing_governed: true,
        errors: [],
      });
    }
    expect(routingWrite).toHaveBeenCalledTimes(1);
    const routingInput = routingWrite.mock.calls[0][0];
    expect(routingInput.mode).toBe("merge");
    expect(routingInput.source).toBe("product_import");
    expect(routingInput.entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: ["302001", "302002"],
        active: true,
        address: expect.objectContaining({ address_1: address }),
      }),
    ]);
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("supports multiple pickup points for one SKU with pickup-routing-only repeat rows", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "303302",
        pickup_routing_active: "yes",
      },
      {
        ...row(skus[0], "55 New Street"),
        fulfilment_mode: "",
        pickup_service_pincodes: "302001",
        pickup_routing_active: "yes",
      },
      {
        ...row(skus[0], "77 Third Street"),
        fulfilment_mode: "",
        pickup_service_pincodes: "302002",
        pickup_routing_active: "yes",
      },
    ];
    for (const mode of ["validate", "apply"]) {
      const result = await invoke({ mode, rows });
      expect(result.status).toBe(200);
      expect(result.response.totals).toMatchObject(
        mode === "apply"
          ? { ready: 0, updated: 3, failed: 0 }
          : { ready: 3, updated: 0, failed: 0 },
      );
      expect(result.response.results?.map((item) => item.action)).toEqual([
        "update",
        "route",
        "route",
      ]);
      expect(
        result.response.results?.every((item) => item.errors.length === 0),
      ).toBe(true);
    }
    expect(routingWrite).toHaveBeenCalledTimes(1);
    expect(routingWrite.mock.calls[0][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: ["303302"],
        address: expect.objectContaining({ address_1: point.address_1 }),
      }),
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: ["302001"],
        address: expect.objectContaining({ address_1: "55 New Street" }),
      }),
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: ["302002"],
        address: expect.objectContaining({ address_1: "77 Third Street" }),
      }),
    ]);
    // Only the first row updates the product; the repeats are routing-only.
    expect(update).toHaveBeenCalledTimes(1);
  });

  it("writes an explicit ALL default from a product CSV row", async () => {
    const rows = [
      {
        ...row(skus[0], "55 New Street"),
        pickup_service_pincodes: "ALL",
        pickup_routing_active: "yes",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    const applied = await invoke({ mode: "apply", rows });
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 0 });
    expect(applied.response.totals).toMatchObject({ updated: 1, failed: 0 });
    expect(routingWrite.mock.calls[0][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: [],
        active: true,
        address: expect.objectContaining({ address_1: "55 New Street" }),
      }),
    ]);
  });

  it("rejects invalid service pincodes at Validate and blocks Apply before any write", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "30200",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.status).toBe(200);
    expect(validated.response.totals).toMatchObject({ ready: 0, failed: 1 });
    expect(validated.response.results?.[0].errors.join(" ")).toContain(
      "six-digit",
    );
    const applied = await invoke({ mode: "apply", rows });
    expect(applied.status).toBe(422);
    expect(applied.response.message).toContain("product CSV");
    expect(routingWrite).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects product/commerce fields on a repeat pickup-routing row", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "303302",
      },
      {
        ...row(skus[0], "55 New Street"),
        b2c_selling_price: "99",
        pickup_service_pincodes: "302001",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.status).toBe(200);
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 1 });
    expect(validated.response.results?.[1].errors.join(" ")).toContain(
      "appears more than once",
    );
    expect(routingWrite).not.toHaveBeenCalled();
  });

  it("adds pickup rows for a SKU without removing its existing seller/SKU routes", async () => {
    coverageRead.mockResolvedValue({
      coverage_mode: "enforced",
      rows: [
        ...coverage,
        {
          id: "pc_existing_sku",
          seller_id: sellerId,
          sku: skus[0].toUpperCase(),
          customer_pincode: "302010",
          pickup_point_id: point.id,
          active: true,
          batch_id: null,
          point,
        },
      ],
    });
    const rows = [
      {
        ...row(skus[0], "55 New Street"),
        pickup_service_pincodes: "302011",
      },
      {
        ...row(skus[0], "77 Third Street"),
        fulfilment_mode: "",
        pickup_service_pincodes: "302012",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.response.totals).toMatchObject({ ready: 2, failed: 0 });
    const applied = await invoke({ mode: "apply", rows });
    expect(applied.response.totals).toMatchObject({ updated: 2, failed: 0 });
    expect(routingWrite).toHaveBeenCalledTimes(1);
    const write = routingWrite.mock.calls[0][0];
    expect(write.mode).toBe("merge");
    expect(write.entries.map((entry) => entry.pincodes).flat()).toEqual([
      "302011",
      "302012",
    ]);
    expect(
      write.entries.some((entry) => entry.pincodes.includes("302010")),
    ).toBe(false);
  });

  it("rejects legacy pickup_routing_active=no from a product CSV row", async () => {
    const rows = [
      {
        ...row(skus[0], "55 New Street"),
        pickup_service_pincodes: "302001",
        pickup_routing_active: "no",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.response.totals).toMatchObject({ ready: 0, failed: 1 });
    expect(validated.response.results?.[0].errors.join(" ")).toContain(
      "pickup_routing_active is no longer supported",
    );
    expect(validated.response.routing?.provided).toBeFalsy();
    const applied = await invoke({ mode: "apply", rows });
    expect(applied.response.totals).toMatchObject({ updated: 0, failed: 1 });
    expect(routingWrite).not.toHaveBeenCalled();
  });

  it("never turns a blank-SKU product row into a seller-wide route", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "303302",
      },
      {
        seller: "Arihant Trader",
        fulfilment_mode: "both",
        pickup_point_name: "Blank SKU Point",
        pickup_address_1: "55 Blank SKU Street",
        pickup_address_2: "",
        pickup_city: "Basanwada",
        pickup_state: "Rajasthan",
        pickup_pincode: "303302",
        pickup_service_pincodes: "327001",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 1 });
    expect(validated.response.routing?.totals).toMatchObject({
      rows: 1,
      valid: 1,
      invalid: 0,
    });
    const applied = await invoke({
      mode: "apply",
      rows,
      approved_rows: [2],
    });
    expect(applied.response.totals).toMatchObject({ updated: 1, failed: 1 });
    expect(routingWrite).toHaveBeenCalledTimes(1);
    expect(routingWrite.mock.calls[0][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: ["303302"],
      }),
    ]);
    expect(
      routingWrite.mock.calls[0][0].entries.some((entry) => entry.sku === null),
    ).toBe(false);
  });

  it("does not write routing for a failed row when another row is approved", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "303302",
      },
      {
        ...row(skus[1], "55 New Street"),
        fulfilment_mode: "not-a-mode",
        pickup_service_pincodes: "302002",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 1 });
    expect(validated.response.routing?.totals).toMatchObject({
      rows: 2,
      valid: 2,
    });
    const applied = await invoke({
      mode: "apply",
      rows,
      approved_rows: [2],
    });
    expect(applied.response.totals).toMatchObject({ updated: 1, failed: 1 });
    expect(routingWrite).toHaveBeenCalledTimes(1);
    expect(routingWrite.mock.calls[0][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: ["303302"],
      }),
    ]);
  });

  it("rolls back and re-applies routing when an approved product row fails during Apply", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "303302",
      },
      {
        ...row(skus[1], "55 New Street"),
        pickup_service_pincodes: "302002",
      },
    ];
    update
      .mockResolvedValueOnce({ productId: "prod_1" })
      .mockRejectedValueOnce(new Error("product write failed"));
    const applied = await invoke({ mode: "apply", rows });
    expect(applied.response.totals).toMatchObject({ updated: 1, failed: 1 });
    expect(routingRollback).toHaveBeenCalledWith("batch_1", "admin_1");
    expect(routingWrite).toHaveBeenCalledTimes(2);
    expect(routingWrite.mock.calls[0][0].entries).toHaveLength(2);
    expect(routingWrite.mock.calls[1][0].entries).toEqual([
      expect.objectContaining({
        seller_id: sellerId,
        sku: skus[0].toUpperCase(),
        pincodes: ["303302"],
      }),
    ]);
  });

  it("rejects legacy routing_mode=replace when product rows supply pickup routing", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "302001",
      },
    ];
    const result = await invoke({
      mode: "validate",
      rows,
      routing_mode: "replace",
    });
    expect(result.status).toBe(422);
    expect(result.response.message).toContain("replace is not supported");
    expect(routingWrite).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });

  it("rejects pickup routing when the existing product's effective mode is delivery_only", async () => {
    jest.mocked(bulk.loadExistingUpdateSnapshot).mockImplementationOnce(
      async (_scope, input) =>
        ({
          productId: input.productId,
          variantId: input.variantId,
          title: "Minigold tyre",
          fulfilment: {
            mode: "delivery_only",
            pickup_point_by_seller: {},
            configuration_error: null,
          },
          variantOffers: [{ offerId: "offer_1", sellerId, sku: input.sku }],
          variants: [{ id: input.variantId, sellerId, sku: input.sku }],
        }) as Awaited<ReturnType<typeof bulk.loadExistingUpdateSnapshot>>,
    );
    const validated = await invoke({
      mode: "validate",
      rows: [
        {
          ...row(skus[0], point.address_1),
          fulfilment_mode: "",
          pickup_service_pincodes: "303302",
        },
      ],
    });
    expect(validated.response.totals).toMatchObject({ ready: 0, failed: 1 });
    expect(validated.response.results?.[0].errors.join(" ")).toContain(
      "requires fulfilment_mode both or pickup_only",
    );
  });

  it("rejects a route-only repeat when the primary row switches the same SKU to delivery_only", async () => {
    const rows = [
      {
        variant_sku: skus[0],
        seller: "Arihant Trader",
        fulfilment_mode: "delivery_only",
      },
      {
        ...row(skus[0], "55 New Street"),
        fulfilment_mode: "",
        pickup_service_pincodes: "302001",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 1 });
    expect(validated.response.results?.[1].errors.join(" ")).toContain(
      "requires fulfilment_mode both or pickup_only",
    );
  });

  it("does not mark pickup-only ready from routing owned by a failed duplicate row", async () => {
    coverageRead.mockResolvedValue({ coverage_mode: "enforced", rows: [] });
    pickupCheck.mockResolvedValue({
      ok: false,
      blockers: [
        { code: "pickup_coverage_missing", message: "No active pickup route" },
      ],
      warnings: [],
      coverage_mode: "enforced",
      mode: "pickup_only",
    });
    const rows = [
      {
        variant_sku: skus[0],
        seller: "Arihant Trader",
        fulfilment_mode: "pickup_only",
      },
      {
        ...row(skus[0], "55 New Street"),
        fulfilment_mode: "both",
        product_title: "Duplicate product row",
        pickup_service_pincodes: "302001",
      },
    ];
    const validated = await invoke({ mode: "validate", rows });
    expect(validated.response.totals).toMatchObject({ ready: 0, failed: 2 });
    expect(validated.response.results?.[0].status).toBe("failed");
    expect(validated.response.results?.[0].errors.join(" ")).toContain(
      "No active pickup route",
    );
    expect(validated.response.results?.[1].errors.join(" ")).toContain(
      "appears more than once",
    );
  });

  it("accepts an exported delivery_only product row without pickup routing cells", async () => {
    jest.mocked(bulk.loadExistingUpdateSnapshot).mockImplementationOnce(
      async (_scope, input) =>
        ({
          productId: input.productId,
          variantId: input.variantId,
          title: "Delivery product",
          fulfilment: {
            mode: "delivery_only",
            pickup_point_by_seller: {},
            configuration_error: null,
          },
          variantOffers: [{ offerId: "offer_1", sellerId, sku: input.sku }],
          variants: [{ id: input.variantId, sellerId, sku: input.sku }],
        }) as Awaited<ReturnType<typeof bulk.loadExistingUpdateSnapshot>>,
    );
    const validated = await invoke({
      mode: "validate",
      rows: [
        {
          variant_sku: skus[0],
          seller: "Arihant Trader",
          fulfilment_mode: "delivery_only",
        },
      ],
    });
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 0 });
    expect(validated.response.routing?.provided).toBeFalsy();
  });

  it("surfaces a rollback failure warning when a failed approved row cannot be removed", async () => {
    const rows = [
      {
        ...row(skus[0], point.address_1),
        pickup_service_pincodes: "303302",
      },
      {
        ...row(skus[1], "55 New Street"),
        pickup_service_pincodes: "302002",
      },
    ];
    update
      .mockResolvedValueOnce({ productId: "prod_1" })
      .mockRejectedValueOnce(new Error("product write failed"));
    routingRollback.mockRejectedValueOnce(new Error("later routing batch touched seller"));
    const applied = await invoke({ mode: "apply", rows });
    expect(applied.response.totals).toMatchObject({ updated: 1, failed: 1 });
    expect(applied.response.routing?.warnings.join(" ")).toContain(
      "could not be rolled back/re-applied",
    );
  });

  it("does not promise pickup-only when replace would leave only inactive coverage", async () => {
    const result = await invoke({
      mode: "validate",
      rows: [{ ...row(skus[0]), fulfilment_mode: "pickup_only" }],
      routing_mode: "replace",
      routing_rows: [
        {
          seller: "Arihant Trader",
          variant_sku: "",
          pickup_service_pincodes: "302001",
          pickup_point_name: "Closed",
          pickup_address_1: "55 Closed Street",
          pickup_city: "Basanwada",
          pickup_state: "Rajasthan",
          pickup_pincode: "303302",
          active: "no",
        },
      ],
    });
    expect(result.response.totals).toMatchObject({ ready: 0, failed: 1 });
    expect(result.response.results?.[0].errors[0]).toContain(
      "no active pickup route",
    );
    expect(routingWrite).not.toHaveBeenCalled();
  });

  it("accepts pickup-only after a companion adds active coverage before Apply", async () => {
    coverageRead.mockResolvedValue({ coverage_mode: "enforced", rows: [] });
    const address = "55 New Street";
    const rows = [{ ...row(skus[0], address), fulfilment_mode: "pickup_only" }];
    const routing_rows = [
      {
        seller: "Arihant Trader",
        variant_sku: "",
        pickup_service_pincodes: "302001",
        pickup_point_name: "New",
        pickup_address_1: address,
        pickup_address_2: "Near Bus Stand",
        pickup_city: "Basanwada",
        pickup_state: "Rajasthan",
        pickup_pincode: "303302",
        active: "yes",
      },
    ];
    const validated = await invoke({ mode: "validate", rows, routing_rows });
    const applied = await invoke({ mode: "apply", rows, routing_rows });
    expect(validated.response.totals).toMatchObject({ ready: 1, failed: 0 });
    expect(applied.response.totals).toMatchObject({ updated: 1, failed: 0 });
    expect(pickupCheck).toHaveBeenCalledTimes(1);
  });

  it("does not promise pickup-only when replacement removes this SKU's inherited seller route", async () => {
    jest.mocked(bulk.loadExistingUpdateSnapshot).mockImplementationOnce(
      async (_scope, input) =>
        ({
          productId: input.productId,
          variantId: input.variantId,
          title: "Minigold tyre",
          fulfilment: {
            mode: "pickup_only",
            pickup_point_by_seller: {},
            configuration_error: null,
          },
          variantOffers: [{ offerId: "offer_1", sellerId, sku: input.sku }],
          variants: [{ id: input.variantId, sellerId, sku: input.sku }],
        }) as Awaited<ReturnType<typeof bulk.loadExistingUpdateSnapshot>>,
    );
    const result = await invoke({
      mode: "validate",
      rows: [row(skus[1])],
      routing_mode: "replace",
      routing_rows: [
        {
          seller: "Arihant Trader",
          variant_sku: skus[0],
          pickup_service_pincodes: "302001",
          pickup_point_name: "New",
          pickup_address_1: "55 New Street",
          pickup_city: "Basanwada",
          pickup_state: "Rajasthan",
          pickup_pincode: "303302",
          active: "yes",
        },
      ],
    });
    expect(result.response.totals).toMatchObject({ ready: 0, failed: 1 });
    expect(result.response.results?.[0].errors[0]).toContain(
      "replacement routing leaves seller",
    );
    expect(routingWrite).not.toHaveBeenCalled();
  });
});
