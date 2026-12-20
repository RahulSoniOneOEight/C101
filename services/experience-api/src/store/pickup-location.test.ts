import { describe, expect, it } from "bun:test";
import { samePickupLocation } from "./pickup-location.js";

const base = {
  address_1: "12 Industrial Area",
  address_2: null as string | null,
  city: "Banswara",
  state: "Rajasthan",
  pincode: "327001",
};

describe("pickup location identity", () => {
  it("ignores case, extra whitespace and blank address_2", () => {
    expect(
      samePickupLocation(base, {
        address_1: "  12   industrial area ",
        address_2: "",
        city: "banswara",
        state: "RAJASTHAN",
        pincode: "327001",
      }),
    ).toBe(true);
  });

  it("treats different address, city, state or pincode as different locations", () => {
    expect(samePickupLocation(base, { ...base, address_1: "13 Industrial Area" })).toBe(false);
    expect(samePickupLocation(base, { ...base, address_2: "Floor 2" })).toBe(false);
    expect(samePickupLocation(base, { ...base, city: "Jaipur" })).toBe(false);
    expect(samePickupLocation(base, { ...base, state: "Gujarat" })).toBe(false);
    expect(samePickupLocation(base, { ...base, pincode: "302001" })).toBe(false);
  });
});
