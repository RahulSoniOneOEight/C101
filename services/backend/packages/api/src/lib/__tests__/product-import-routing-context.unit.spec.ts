import { resolveImportRoutingContext } from "../product-import-routing-context";
import { planFulfilmentRow } from "../product-import-fulfilment";
import type {
  BulkRoutingEntryInput,
  PickupCoverageRowRecord,
  PickupPointRecord,
} from "../pickup-points";

const sellerId = "sel_1";
const sku = "MINIGOLD-44";
const point = (id: string, address_1: string): PickupPointRecord => ({
  id,
  seller_id: sellerId,
  code: id,
  name: id,
  address_1,
  address_2: null,
  city: "Jaipur",
  state: "Rajasthan",
  pincode: "302001",
  phone: null,
  hours: "",
  active: true,
});
const oldPoint = point("pp_old", "12 Old Street");
const newPoint = point("pp_new", "55 New Street");
const coverage = (
  id: string,
  pointRecord: PickupPointRecord,
  rowSku: string | null = null,
  pincode = "302001",
  active = true,
): PickupCoverageRowRecord => ({
  id,
  seller_id: sellerId,
  sku: rowSku,
  customer_pincode: pincode,
  pickup_point_id: pointRecord.id,
  active,
  batch_id: null,
  point: pointRecord,
});
const entry = (
  address_1: string,
  overrides: Partial<BulkRoutingEntryInput> = {},
): BulkRoutingEntryInput => ({
  seller_id: sellerId,
  sku: null,
  pincodes: ["302001"],
  active: true,
  address: {
    point_name: "New",
    address_1,
    city: "Jaipur",
    state: "Rajasthan",
    pincode: "302001",
  },
  ...overrides,
});
const productRow = (address_1: string) => ({
  fulfilment_mode: "both",
  pickup_point_name: "New",
  pickup_address_1: address_1,
  pickup_city: "Jaipur",
  pickup_state: "Rajasthan",
  pickup_pincode: "302001",
});
const planWith = (
  address_1: string,
  context: ReturnType<typeof resolveImportRoutingContext>,
) =>
  planFulfilmentRow({
    row: productRow(address_1),
    sellerId,
    current: {
      mode: "both",
      pickup_point_by_seller: {},
      configuration_error: null,
    },
    points: [],
    routingActive: context.active,
    routingSellerId: sellerId,
    coveredPoints: context.coveredPoints,
  });

describe("product import routing context (Validate and Apply share this resolver)", () => {
  it("uses only coverage for this SKU or seller-wide coverage, never another SKU", () => {
    const context = resolveImportRoutingContext({
      sellerId,
      sku,
      coverage: [
        coverage("own", oldPoint, null),
        coverage("other", newPoint, "SOME-OTHER-SKU"),
      ],
      entries: [],
      mode: "merge",
    });
    expect(context.active).toBe(true);
    expect(planWith("12 Old Street", context).errors).toEqual([]);
    expect(planWith("55 New Street", context).errors[0]).toContain(
      "active covered pickup point",
    );
  });

  it("fails closed for a different seller's covered point", () => {
    const context = resolveImportRoutingContext({
      sellerId,
      sku,
      coverage: [coverage("own", oldPoint)],
      entries: [],
      mode: "merge",
    });
    const foreign = { ...oldPoint, seller_id: "sel_other" };
    expect(
      planWith("12 Old Street", {
        ...context,
        coveredPoints: [foreign],
      }).errors[0],
    ).toContain("active covered pickup point");
  });

  it("merge replaces the same route key with a new active point", () => {
    const context = resolveImportRoutingContext({
      sellerId,
      sku,
      coverage: [coverage("old", oldPoint)],
      entries: [entry("55 New Street")],
      mode: "merge",
    });
    expect(context.active).toBe(true);
    expect(planWith("55 New Street", context).errors).toEqual([]);
    expect(planWith("12 Old Street", context).errors).toHaveLength(1);
  });

  it("replace drops all previous seller coverage; planned rows remain covered", () => {
    const context = resolveImportRoutingContext({
      sellerId,
      sku,
      coverage: [coverage("old", oldPoint)],
      entries: [entry("55 New Street", { sku })],
      mode: "replace",
    });
    expect(planWith("55 New Street", context).errors).toEqual([]);
    expect(planWith("12 Old Street", context).errors).toHaveLength(1);
  });

  it("merge retains unrelated existing routes, and an inactive replacement does not cover", () => {
    const context = resolveImportRoutingContext({
      sellerId,
      sku,
      coverage: [
        coverage("old", oldPoint, sku, "302001"),
        coverage("new", newPoint, sku, "302002"),
      ],
      entries: [entry("12 Old Street", { sku, active: false })],
      mode: "merge",
    });
    expect(context.active).toBe(true);
    expect(planWith("12 Old Street", context).errors).toHaveLength(1);
    expect(planWith("55 New Street", context).errors).toEqual([]);
  });

  it("resolves an existing point ID used by a companion default", () => {
    const context = resolveImportRoutingContext({
      sellerId,
      sku,
      coverage: [],
      entries: [
        entry("", {
          sku,
          pincodes: [],
          address: undefined,
          point_id: newPoint.id,
        }),
      ],
      points: [newPoint],
      mode: "merge",
    });
    expect(context.active).toBe(true);
    expect(planWith("55 New Street", context).errors).toEqual([]);
  });
});
