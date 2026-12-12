import { describe, expect, test } from "bun:test";
import { decidePickup, isPickupCoverageMode } from "./coverage-mode.js";
import type { PickupPoint, PickupResolution } from "../store/pickup-store.js";

const point: PickupPoint = {
  id: "pp_1",
  seller_id: "sel_1",
  code: "banswara-main",
  name: "BuildMaster Banswara",
  address_1: "12 Industrial Area",
  address_2: null,
  city: "Banswara",
  state: "Rajasthan",
  pincode: "327001",
  phone: null,
  hours: "10:00-19:00",
  active: true,
  created_at: "",
  updated_at: "",
};

const eligible = (
  source: "exact" | "pincode_default" | "seller_default",
  batch_id: string | null = "batch_1",
): PickupResolution => ({ eligible: true, point, source, batch_id });

const refused = (reason: "no_coverage" | "inactive" | "mixed_points"): PickupResolution => ({
  eligible: false,
  reason,
  message: `${reason} message`,
});

describe("pickup coverage mode", () => {
  test("accepts only the three known modes", () => {
    expect(isPickupCoverageMode("legacy")).toBe(true);
    expect(isPickupCoverageMode("pilot")).toBe(true);
    expect(isPickupCoverageMode("enforced")).toBe(true);
    expect(isPickupCoverageMode("on")).toBe(false);
    expect(isPickupCoverageMode("")).toBe(false);
  });

  test("legacy ignores coverage entirely", () => {
    expect(decidePickup({ mode: "legacy", resolution: eligible("exact") })).toEqual({
      action: "legacy",
    });
    expect(decidePickup({ mode: "legacy", resolution: null })).toEqual({ action: "legacy" });
  });

  test("a resolved point wins in pilot and enforced", () => {
    for (const mode of ["pilot", "enforced"] as const) {
      const decision = decidePickup({ mode, resolution: eligible("seller_default") });
      expect(decision.action).toBe("point");
      if (decision.action !== "point") throw new Error("expected a point");
      expect(decision.point.code).toBe("banswara-main");
      expect(decision.source).toBe("seller_default");
      expect(decision.batchId).toBe("batch_1");
    }
  });

  test("pilot falls back to the legacy location when nothing is configured", () => {
    expect(decidePickup({ mode: "pilot", resolution: refused("no_coverage") })).toEqual({
      action: "legacy",
    });
    expect(decidePickup({ mode: "pilot", resolution: null })).toEqual({ action: "legacy" });
  });

  test("pilot honours an operator's explicit off", () => {
    for (const reason of ["inactive", "mixed_points"] as const) {
      const decision = decidePickup({ mode: "pilot", resolution: refused(reason) });
      expect(decision.action).toBe("refuse");
      if (decision.action !== "refuse") throw new Error("expected a refusal");
      expect(decision.reason).toBe(reason);
    }
  });

  test("enforced refuses whenever coverage does not resolve", () => {
    for (const reason of ["no_coverage", "inactive", "mixed_points"] as const) {
      const decision = decidePickup({ mode: "enforced", resolution: refused(reason) });
      expect(decision.action).toBe("refuse");
      if (decision.action !== "refuse") throw new Error("expected a refusal");
      expect(decision.reason).toBe(reason);
    }
    const noResolution = decidePickup({ mode: "enforced", resolution: null });
    expect(noResolution.action).toBe("refuse");
    if (noResolution.action !== "refuse") throw new Error("expected a refusal");
    expect(noResolution.reason).toBe("no_coverage");
  });

  test("a coverage row with no batch reports a null batch id", () => {
    const decision = decidePickup({ mode: "pilot", resolution: eligible("exact", null) });
    expect(decision.action).toBe("point");
    if (decision.action !== "point") throw new Error("expected a point");
    expect(decision.batchId).toBeNull();
  });
});
