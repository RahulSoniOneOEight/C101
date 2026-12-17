import { describe, expect, test } from "bun:test";
import {
  bucketForDaysOverdue,
  buildAgeingReport,
  daysOverdue,
  parseTrytonDate,
  parseTrytonMinor,
  type AgeingSourceLine,
} from "./ageing.js";

describe("ageing buckets", () => {
  test("bucket boundaries", () => {
    expect(bucketForDaysOverdue(-5)).toBe("current");
    expect(bucketForDaysOverdue(0)).toBe("current");
    expect(bucketForDaysOverdue(1)).toBe("1-30");
    expect(bucketForDaysOverdue(30)).toBe("1-30");
    expect(bucketForDaysOverdue(31)).toBe("31-60");
    expect(bucketForDaysOverdue(60)).toBe("31-60");
    expect(bucketForDaysOverdue(61)).toBe("61-90");
    expect(bucketForDaysOverdue(90)).toBe("61-90");
    expect(bucketForDaysOverdue(91)).toBe("90+");
  });

  test("daysOverdue is calendar-day based", () => {
    expect(daysOverdue("2026-12-18", "2026-12-18")).toBe(0);
    expect(daysOverdue("2026-11-18", "2026-12-18")).toBe(30);
    expect(daysOverdue("2026-12-25", "2026-12-18")).toBe(-7);
  });

  test("Tryton decimals parse into minor units", () => {
    expect(parseTrytonMinor("1234.50")).toBe(123450);
    expect(parseTrytonMinor("100")).toBe(10000);
    expect(parseTrytonMinor("-12.34")).toBe(-1234);
    expect(parseTrytonMinor(10.5)).toBe(1050);
    expect(parseTrytonMinor("abc")).toBe(0);
    expect(parseTrytonMinor(null)).toBe(0);
    // Tryton JSON-RPC Decimal wrapper objects.
    expect(parseTrytonMinor({ __class__: "Decimal", decimal: "1234.50" })).toBe(123450);
    expect(parseTrytonMinor({ __class__: "Decimal", decimal: "-0.05" })).toBe(-5);
    expect(parseTrytonMinor({ __class__: "Decimal", decimal: "0.00" })).toBe(0);
  });

  test("Tryton dates parse from RPC date objects and ISO strings", () => {
    expect(parseTrytonDate({ __class__: "date", year: 2026, month: 12, day: 8 })).toBe("2026-12-08");
    expect(parseTrytonDate("2026-12-08")).toBe("2026-12-08");
    expect(parseTrytonDate("2026-12-08T10:00:00.000Z")).toBe("2026-12-08");
    expect(parseTrytonDate(null)).toBe("");
    expect(parseTrytonDate({ year: "x" })).toBe("");
  });
});

describe("ageing report", () => {
  const asOf = "2026-12-18";
  const lines: AgeingSourceLine[] = [
    { kind: "receivable", partyCode: "C1", partyName: "Customer One", accountCode: "1200", date: "2026-12-10", dueDate: "2026-12-10", amountMinor: 100000 }, // 8 days overdue -> 1-30
    { kind: "receivable", partyCode: "C1", partyName: "Customer One", accountCode: "1200", date: "2026-11-15", dueDate: "2026-11-15", amountMinor: 50000 }, // 33 -> 31-60
    { kind: "receivable", partyCode: "C2", partyName: "Customer Two", accountCode: "1200", date: "2026-12-16", dueDate: "2026-12-25", amountMinor: 25000 }, // not due -> current
    { kind: "payable", partyCode: "SUP-001", partyName: "Default Supplier", accountCode: "2000", date: "2026-08-01", dueDate: null, amountMinor: 70000 }, // 139 -> 90+
    { kind: "receivable", partyCode: "C3", partyName: "Settled", accountCode: "1200", date: "2026-12-01", dueDate: "2026-12-01", amountMinor: 0 }, // closed, ignored
    { kind: "receivable", partyCode: "C4", partyName: "Credit balance", accountCode: "1200", date: "2026-12-01", dueDate: "2026-12-01", amountMinor: -500 }, // ignored
  ];

  test("groups open items by party, bucket and kind", () => {
    const report = buildAgeingReport(lines, asOf, "both");
    expect(report.totalMinor).toBe(245000);
    expect(report.buckets).toEqual({ current: 25000, "1-30": 100000, "31-60": 50000, "61-90": 0, "90+": 70000 });
    expect(report.parties.map((p) => p.party)).toEqual(["C1", "SUP-001", "C2"]);
    const c1 = report.parties[0];
    expect(c1.totalMinor).toBe(150000);
    expect(c1.buckets["1-30"]).toBe(100000);
    expect(c1.buckets["31-60"]).toBe(50000);
  });

  test("filters by kind", () => {
    const ar = buildAgeingReport(lines, asOf, "receivable");
    expect(ar.totalMinor).toBe(175000);
    expect(ar.parties.some((p) => p.party === "SUP-001")).toBe(false);
    const ap = buildAgeingReport(lines, asOf, "payable");
    expect(ap.totalMinor).toBe(70000);
    expect(ap.parties).toHaveLength(1);
    expect(ap.buckets["90+"]).toBe(70000);
  });

  test("groups lines without a party code under UNALLOCATED", () => {
    const report = buildAgeingReport(
      [{ kind: "receivable", partyCode: null, partyName: null, accountCode: "1200", date: "2026-12-18", dueDate: "2026-12-18", amountMinor: 100 }],
      asOf,
      "receivable",
    );
    expect(report.parties[0].party).toBe("UNALLOCATED");
    expect(report.buckets.current).toBe(100);
  });
});
