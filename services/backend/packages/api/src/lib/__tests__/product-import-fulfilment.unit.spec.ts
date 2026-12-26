import {
  planFulfilmentRow,
  type ExistingFulfilmentSnapshot,
} from "../product-import-fulfilment";
import type { PickupPointRecord } from "../pickup-points";

const SELLER = "sel_arihant";

const coveredPoint: PickupPointRecord = {
  id: "pp_basanwada",
  seller_id: SELLER,
  code: "ARI-BAS",
  name: "Basanwada",
  address_1: "Near Govt School, Basanwada",
  address_2: null,
  city: "Jaipur",
  state: "Rajasthan",
  pincode: "302001",
  phone: "9876543210",
  hours: "10:00-19:00",
  active: true,
};

const rowWithAddress = (overrides: Record<string, string> = {}) => ({
  fulfilment_mode: "both",
  pickup_point_name: "Basanwada",
  pickup_address_1: "Near Govt School, Basanwada",
  pickup_address_2: "",
  pickup_city: "Jaipur",
  pickup_state: "Rajasthan",
  pickup_pincode: "302001",
  pickup_phone: "",
  pickup_hours: "",
  ...overrides,
});

const blankRow = () => ({
  fulfilment_mode: "",
  pickup_point_name: "",
  pickup_address_1: "",
  pickup_address_2: "",
  pickup_city: "",
  pickup_state: "",
  pickup_pincode: "",
  pickup_phone: "",
  pickup_hours: "",
});

const snapshotWithPin: ExistingFulfilmentSnapshot = {
  mode: "both",
  pickup_point_by_seller: { [SELLER]: "pp_legacy" },
  configuration_error: null,
};

const snapshotNoPin: ExistingFulfilmentSnapshot = {
  mode: "both",
  pickup_point_by_seller: {},
  configuration_error: null,
};

describe("planFulfilmentRow under pickup pincode routing", () => {
  it("R4: blank fulfilment cells on an existing product stay a no-op", () => {
    const plan = planFulfilmentRow({
      row: blankRow(),
      sellerId: SELLER,
      current: snapshotNoPin,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [coveredPoint],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.saveInput).toBeNull();
    expect(plan.informationalOnly).toBe(true);
    expect(plan.routingActive).toBe(true);
  });

  it("R2: address matching an active covered point is accepted without a pin", () => {
    const plan = planFulfilmentRow({
      row: rowWithAddress({ fulfilment_mode: "" }),
      sellerId: SELLER,
      current: snapshotNoPin,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [coveredPoint],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.pendingAddress).toBe(false);
    expect(plan.matchedPointId).toBeNull();
    expect(plan.effectivePinId).toBeNull();
    // Nothing to clear: the row must not write any fulfilment payload.
    expect(plan.saveInput).toBeNull();
    expect(plan.informationalOnly).toBe(true);
  });

  it("R2: a stated mode cell is kept while the covered address stays pin-free", () => {
    const plan = planFulfilmentRow({
      row: rowWithAddress(),
      sellerId: SELLER,
      current: snapshotNoPin,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [coveredPoint],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.saveInput).toEqual({ mode: "both" });
  });

  it("R2: a legacy single pin is cleared when routing governs the seller", () => {
    const plan = planFulfilmentRow({
      row: rowWithAddress({ fulfilment_mode: "" }),
      sellerId: SELLER,
      current: snapshotWithPin,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [coveredPoint],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.cleared).toBe(true);
    expect(plan.saveInput).toEqual({
      pickup_point_by_seller: { [SELLER]: null },
    });
  });

  it("R3: address outside the covered points fails at plan time (validate parity)", () => {
    const plan = planFulfilmentRow({
      row: rowWithAddress({ pickup_city: "Mumbai", pickup_pincode: "400001" }),
      sellerId: SELLER,
      current: snapshotNoPin,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [coveredPoint],
    });
    expect(plan.errors).toHaveLength(1);
    expect(plan.errors[0]).toContain("Pickup pincode routing is configured");
    expect(plan.errors[0]).toContain("Pickup pincode routing CSV");
    expect(plan.saveInput).toBeNull();
  });

  it("R3: inactive covered points do not satisfy the match", () => {
    const plan = planFulfilmentRow({
      row: rowWithAddress(),
      sellerId: SELLER,
      current: snapshotNoPin,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [{ ...coveredPoint, active: false }],
    });
    expect(plan.errors).toHaveLength(1);
    expect(plan.errors[0]).toContain("does not match an active covered pickup point");
  });

  it("R3: invalid address cells still report address validation errors first", () => {
    const plan = planFulfilmentRow({
      row: rowWithAddress({ pickup_pincode: "12" }),
      sellerId: SELLER,
      current: snapshotNoPin,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [coveredPoint],
    });
    expect(plan.errors.length).toBeGreaterThan(0);
    expect(plan.errors[0]).not.toContain("Pickup pincode routing is configured");
  });

  it("R5: new product rows with blank cells plan cleanly under routing (no pin)", () => {
    const plan = planFulfilmentRow({
      row: blankRow(),
      sellerId: SELLER,
      current: null,
      points: [],
      routingActive: true,
      routingSellerId: SELLER,
      coveredPoints: [coveredPoint],
    });
    expect(plan.errors).toEqual([]);
    expect(plan.saveInput).toBeNull();
    expect(plan.effectiveMode).toBe("both");
    expect(plan.effectivePinId).toBeNull();
  });

  it("R6: sellers without routing keep point reuse behaviour", () => {
    const plan = planFulfilmentRow({
      row: rowWithAddress(),
      sellerId: SELLER,
      current: snapshotNoPin,
      points: [coveredPoint],
      routingActive: false,
      routingSellerId: null,
    });
    expect(plan.errors).toEqual([]);
    expect(plan.matchedPointId).toBe(coveredPoint.id);
    expect(plan.pendingAddress).toBe(false);
  });
});
