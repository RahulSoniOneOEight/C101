import { describe, expect, test } from "bun:test";
import { nearDuplicateStaffEmails, nearDuplicateWarning } from "./ops-staff.js";

describe("nearDuplicateStaffEmails", () => {
  const existing = [
    "gobazarbee@gmail.com",
    "anubhavdangara11@gmail.com",
    "rs.jgd108@gmail.com",
  ];

  test("flags a missing letter as a near duplicate", () => {
    expect(nearDuplicateStaffEmails("anubhavdangra11@gmail.com", existing)).toEqual([
      "anubhavdangara11@gmail.com",
    ]);
  });

  test("flags a gmail dot-variant even though the raw strings differ by more than one edit", () => {
    expect(nearDuplicateStaffEmails("r.s.jgd108@gmail.com", existing)).toEqual([
      "rs.jgd108@gmail.com",
    ]);
  });

  test("flags a transposed-letter typo", () => {
    expect(nearDuplicateStaffEmails("gobazarbee@gmial.com", existing)).toEqual([]);
    expect(nearDuplicateStaffEmails("gobazarebe@gmail.com", existing)).toEqual([
      "gobazarbee@gmail.com",
    ]);
  });

  test("ignores an exact match, other domains and unrelated addresses", () => {
    expect(nearDuplicateStaffEmails("gobazarbee@gmail.com", existing)).toEqual([]);
    expect(nearDuplicateStaffEmails("gobazarbee@yahoo.com", existing)).toEqual([]);
    expect(nearDuplicateStaffEmails("someone.else@gmail.com", existing)).toEqual([]);
  });

  test("warning text names the lookalike address", () => {
    const warning = nearDuplicateWarning("gobazarebe@gmail.com", existing);
    expect(warning).toContain("gobazarbee@gmail.com");
    expect(nearDuplicateWarning("fresh.person@example.com", existing)).toBeNull();
  });
});
