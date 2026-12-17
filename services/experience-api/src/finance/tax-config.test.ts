import { describe, expect, test } from "bun:test";
import {
  DEFAULT_TCS_RATE_BPS,
  formatRatePercent,
  indiaDate,
  pickTcsRateBps,
  validateTcsRateInput,
} from "./tax-config.js";

describe("TCS rate picker", () => {
  const rows = [
    { rateBps: 50, effectiveFrom: "2026-10-01" },
    { rateBps: 75, effectiveFrom: "2026-12-01" },
    { rateBps: 100, effectiveFrom: "2027-04-01" },
  ];

  test("uses the latest effective row on or before the date", () => {
    expect(pickTcsRateBps(rows, "2026-09-30")).toBe(DEFAULT_TCS_RATE_BPS);
    expect(pickTcsRateBps(rows, "2026-10-01")).toBe(50);
    expect(pickTcsRateBps(rows, "2026-12-15")).toBe(75);
    expect(pickTcsRateBps(rows, "2027-04-01")).toBe(100);
  });

  test("falls back to the statutory default when there is no configuration", () => {
    expect(pickTcsRateBps([], "2026-12-18")).toBe(50);
    expect(pickTcsRateBps([{ rateBps: 80, effectiveFrom: "2027-01-01" }], "2026-12-18")).toBe(50);
  });

  test("0 bps is honoured (TCS disabled by configuration)", () => {
    expect(pickTcsRateBps([{ rateBps: 0, effectiveFrom: "2026-01-01" }], "2026-12-18")).toBe(0);
  });
});

describe("TCS rate validation", () => {
  test("accepts a valid row", () => {
    expect(
      validateTcsRateInput({ rateBps: 50, effectiveFrom: "2026-12-18", reason: "statutory rate" }),
    ).toBeNull();
  });

  test("rejects bad rate, date or missing reason", () => {
    expect(validateTcsRateInput({ rateBps: 1001, effectiveFrom: "2026-12-18", reason: "x" })).toContain("rate_bps");
    expect(validateTcsRateInput({ rateBps: -1, effectiveFrom: "2026-12-18", reason: "x" })).toContain("rate_bps");
    expect(validateTcsRateInput({ rateBps: 50.5, effectiveFrom: "2026-12-18", reason: "x" })).toContain("rate_bps");
    expect(validateTcsRateInput({ rateBps: 50, effectiveFrom: "18-12-2026", reason: "x" })).toContain("effective_from");
    expect(validateTcsRateInput({ rateBps: 50, effectiveFrom: "2026-02-31", reason: "x" })).toContain("valid calendar");
    expect(validateTcsRateInput({ rateBps: 50, effectiveFrom: "2026-12-18", reason: "  " })).toContain("reason");
  });
});

describe("formatting", () => {
  test("formats basis points as a percentage", () => {
    expect(formatRatePercent(50)).toBe("0.5%");
    expect(formatRatePercent(75)).toBe("0.75%");
    expect(formatRatePercent(100)).toBe("1%");
    expect(formatRatePercent(0)).toBe("0%");
  });

  test("indiaDate shifts UTC to the IST calendar date", () => {
    expect(indiaDate(new Date("2026-12-18T20:00:00Z"))).toBe("2026-12-19");
    expect(indiaDate(new Date("2026-12-18T10:00:00Z"))).toBe("2026-12-18");
  });
});
