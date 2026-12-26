import {
  importedVariantStructureMismatch,
  sellerProvisionReasonRequired,
  variantNameIssue,
  variantOptionsEqual,
  variantRemovalError,
  vendorSellerAssignmentConflict,
} from "../product-studio-guard";

describe("variantNameIssue", () => {
  it("rejects empty and placeholder variant names", () => {
    expect(variantNameIssue("")).toContain("customer-facing name");
    expect(variantNameIssue("   ")).toContain("customer-facing name");
    expect(variantNameIssue("Default")).toContain("placeholder");
    expect(variantNameIssue("default")).toContain("placeholder");
    expect(variantNameIssue("Variant 2")).toContain("placeholder");
    expect(variantNameIssue("Unnamed variant")).toContain("placeholder");
  });

  it("accepts meaningful customer-facing variant names", () => {
    expect(variantNameIssue("50 kg bag")).toBeNull();
    expect(variantNameIssue("OPC 43 Grade")).toBeNull();
    expect(variantNameIssue("Standard")).toBeNull();
  });
});

describe("variantOptionsEqual", () => {
  it("detects changed option mappings even when axes are unchanged", () => {
    expect(variantOptionsEqual({ Size: "M" }, { Size: "L" })).toBe(false);
    expect(variantOptionsEqual({ Size: "M" }, { Size: "m" })).toBe(true);
    expect(variantOptionsEqual({ Size: "M" }, { Size: "M", Color: "Red" })).toBe(false);
    expect(variantOptionsEqual({}, {})).toBe(true);
  });
});

describe("vendorSellerAssignmentConflict", () => {
  it("rejects a vendor payload that assigns a variant to another seller", () => {
    expect(vendorSellerAssignmentConflict("sel_other", "sel_auth")).toBe(true);
  });

  it("allows the authenticated seller or an omitted seller id", () => {
    expect(vendorSellerAssignmentConflict("sel_auth", "sel_auth")).toBe(false);
    expect(vendorSellerAssignmentConflict("", "sel_auth")).toBe(false);
    expect(vendorSellerAssignmentConflict(null, "sel_auth")).toBe(false);
  });
});

describe("importedVariantStructureMismatch", () => {
  it("rejects adding a new id-less variant to an imported locked product", () => {
    expect(
      importedVariantStructureMismatch(["var_1"], [{ id: "var_1" }, { id: null }]),
    ).toBe(true);
  });

  it("rejects duplicates, missing ids and swapped ids", () => {
    expect(
      importedVariantStructureMismatch(
        ["var_1", "var_2"],
        [{ id: "var_1" }, { id: "var_1" }],
      ),
    ).toBe(true);
    expect(importedVariantStructureMismatch(["var_1"], [{ id: null }])).toBe(true);
    expect(importedVariantStructureMismatch(["var_1"], [{ id: "var_2" }])).toBe(true);
  });

  it("accepts an exact one-to-one existing variant set regardless of order", () => {
    expect(
      importedVariantStructureMismatch(
        ["var_1", "var_2"],
        [{ id: "var_2" }, { id: "var_1" }],
      ),
    ).toBe(false);
  });
});

describe("variantRemovalError", () => {
  const base = {
    studioManaged: true,
    optionsCount: 0,
    variantExists: true,
    variantCount: 2,
    orderReferenceCount: 0,
    mode: "admin" as const,
    actorSellerId: null as string | null,
    offerSellerIds: ["sel_1"],
  };

  it("allows removing an unoffered or order-free variant on a studio product", () => {
    expect(variantRemovalError(base)).toBeNull();
    expect(variantRemovalError({ ...base, variantCount: 3 })).toBeNull();
    expect(
      variantRemovalError({ ...base, mode: "vendor", actorSellerId: "sel_1" }),
    ).toBeNull();
  });

  it("blocks imported, option-based, missing and last variants", () => {
    expect(variantRemovalError({ ...base, studioManaged: false })).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("Imported catalogue variants"),
    });
    expect(variantRemovalError({ ...base, optionsCount: 2 })).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("variant options"),
    });
    expect(variantRemovalError({ ...base, variantExists: false })).toMatchObject({
      statusCode: 404,
      message: expect.stringContaining("not found"),
    });
    expect(variantRemovalError({ ...base, variantCount: 1 })).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("At least one variant"),
    });
  });

  it("blocks order-referenced variants and cross-seller vendor removal", () => {
    expect(variantRemovalError({ ...base, orderReferenceCount: 1 })).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("existing orders"),
    });
    expect(
      variantRemovalError({
        ...base,
        mode: "vendor",
        actorSellerId: "sel_1",
        offerSellerIds: ["sel_1", "sel_other"],
      }),
    ).toMatchObject({
      statusCode: 403,
      message: expect.stringContaining("own seller account"),
    });
    expect(
      variantRemovalError({
        ...base,
        mode: "vendor",
        actorSellerId: "sel_1",
        offerSellerIds: [],
      }),
    ).toMatchObject({
      statusCode: 403,
      message: expect.stringContaining("active seller offer"),
    });
    expect(
      variantRemovalError({
        ...base,
        mode: "vendor",
        actorSellerId: "",
        offerSellerIds: ["sel_1"],
      }),
    ).toMatchObject({ statusCode: 403, message: "Seller authentication required." });
    // Admin may remove an unoffered variant or one whose offers span sellers.
    expect(variantRemovalError({ ...base, offerSellerIds: [] })).toBeNull();
    expect(
      variantRemovalError({ ...base, offerSellerIds: ["sel_1", "sel_other"] }),
    ).toBeNull();
  });
});

describe("sellerProvisionReasonRequired", () => {
  it("requires a reason when an admin provisions a seller's offer", () => {
    expect(sellerProvisionReasonRequired("admin", "sel_123")).toBe(true);
  });

  it("does not require a reason when a seller saves their own product", () => {
    expect(sellerProvisionReasonRequired("vendor", "sel_123")).toBe(false);
  });

  it("does not require a reason when no seller is selected", () => {
    expect(sellerProvisionReasonRequired("admin", null)).toBe(false);
    expect(sellerProvisionReasonRequired("admin", "  ")).toBe(false);
  });
});
