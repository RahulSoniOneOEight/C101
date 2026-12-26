import {
  cartLineRemovalError,
  importedVariantStructureMismatch,
  isVariantAvailabilityTriggerError,
  reservationRemovalError,
  sellerProvisionReasonRequired,
  variantCommitGuardError,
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

describe("cartLineRemovalError", () => {
  it("allows removal when no cart line references the variant", () => {
    expect(cartLineRemovalError([])).toBeNull();
  });

  it("blocks an active cart line", () => {
    expect(
      cartLineRemovalError([
        { cart_id: "cart_1", completed_at: null },
        { cart_id: "cart_2", completed_at: null },
      ]),
    ).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("currently in an active cart"),
    });
  });

  it("blocks completed carts with the order-specific message", () => {
    expect(
      cartLineRemovalError([
        { cart_id: "cart_1", completed_at: null },
        { cart_id: "cart_2", completed_at: "2026-12-26T00:00:00Z" },
      ]),
    ).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("completed cart or order"),
    });
  });
});

describe("isVariantAvailabilityTriggerError", () => {
  const cartError = Object.assign(
    new Error(
      "Cannot add a cart line for a variant that is no longer available",
    ),
    { code: "23514" },
  );
  const reservationError = Object.assign(
    new Error(
      "Cannot reserve inventory for a variant that is no longer available",
    ),
    { code: "23514" },
  );

  it("recognizes direct PostgreSQL trigger errors", () => {
    expect(isVariantAvailabilityTriggerError(cartError)).toBe(true);
    expect(isVariantAvailabilityTriggerError(reservationError)).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(
          new Error(
            "Cannot create an offer for a variant that is no longer available",
          ),
          { code: "23514" },
        ),
      ),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(
          new Error(
            "Cannot link an offer to an inventory item that is no longer available",
          ),
          { code: "23514" },
        ),
      ),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(
          new Error(
            "Cannot link a variant to an inventory item that is no longer available",
          ),
          { code: "23514" },
        ),
      ),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(
          new Error(
            "Cannot add an order line for a variant that is no longer available",
          ),
          { code: "23514" },
        ),
      ),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(
          new Error(
            "Cannot link an order line to an offer that is no longer available",
          ),
          { code: "23514" },
        ),
      ),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(
          new Error(
            "Cannot move an offer from a variant that is no longer available",
          ),
          { code: "23514" },
        ),
      ),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(new Error("Cannot move a deleted offer to another variant"), {
          code: "23514",
        }),
      ),
    ).toBe(true);
  });

  it("recognizes errors wrapped by workflow/HTTP layers", () => {
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(new Error("Workflow failed"), {
          cause: { originalError: cartError },
        }),
      ),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError({
        errors: [{ data: { message: reservationError.message } }],
      }),
    ).toBe(true);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(new Error(cartError.message), { code: "ERR_WORKFLOW" }),
      ),
    ).toBe(true);
  });

  it("ignores unrelated errors and conflicting SQLSTATEs", () => {
    expect(isVariantAvailabilityTriggerError(null)).toBe(false);
    expect(isVariantAvailabilityTriggerError(new Error("boom"))).toBe(false);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(new Error("duplicate key"), { code: "23505" }),
      ),
    ).toBe(false);
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(new Error("check constraint violated"), { code: "23514" }),
      ),
    ).toBe(false);
    // A conflicting SQLSTATE must not be overridden by message text alone.
    expect(
      isVariantAvailabilityTriggerError(
        Object.assign(new Error(cartError.message), { code: "23505" }),
      ),
    ).toBe(false);
    expect(
      isVariantAvailabilityTriggerError({
        cause: Object.assign(new Error(reservationError.message), {
          code: "42P01",
        }),
      }),
    ).toBe(false);
    // A code-free wrapper message must not win when a nested cause has a conflicting SQLSTATE.
    expect(
      isVariantAvailabilityTriggerError({
        message: cartError.message,
        cause: Object.assign(new Error("duplicate key"), { code: "23505" }),
      }),
    ).toBe(false);
    const cyclic: Record<string, unknown> = { message: "nested" };
    cyclic.cause = cyclic;
    expect(isVariantAvailabilityTriggerError(cyclic)).toBe(false);
  });
});

describe("reservationRemovalError", () => {
  it("names the SKU and tells the operator to release reservations", () => {
    expect(reservationRemovalError("SKU-1")).toEqual({
      statusCode: 409,
      message: expect.stringContaining("inventory for SKU SKU-1 has reserved stock"),
    });
    expect(reservationRemovalError("")).toEqual({
      statusCode: 409,
      message: expect.stringContaining("inventory for SKU unknown has reserved stock"),
    });
  });
});

describe("variantCommitGuardError", () => {
  const ok = {
    variantAvailable: true,
    cartRows: [],
    orderReferenceCount: 0,
    reservationCount: 0,
    sku: "SKU-1",
  };

  it("allows the soft delete when the final re-check is clean", () => {
    expect(variantCommitGuardError(ok)).toBeNull();
  });

  it("rejects a variant that was removed concurrently", () => {
    expect(
      variantCommitGuardError({ ...ok, variantAvailable: false }),
    ).toMatchObject({ statusCode: 404 });
  });

  it("rejects a cart line that committed after preflight", () => {
    expect(
      variantCommitGuardError({
        ...ok,
        cartRows: [{ cart_id: "cart_race", completed_at: null }],
      }),
    ).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("currently in an active cart"),
    });
  });

  it("rejects orders and reservations created after preflight", () => {
    expect(
      variantCommitGuardError({ ...ok, orderReferenceCount: 1 }),
    ).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("existing orders"),
    });
    expect(
      variantCommitGuardError({ ...ok, reservationCount: 1 }),
    ).toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("SKU-1 has reserved stock"),
    });
  });

  it("checks cart lines before orders/reservations", () => {
    expect(
      variantCommitGuardError({
        ...ok,
        cartRows: [{ cart_id: "cart_race", completed_at: null }],
        orderReferenceCount: 1,
        reservationCount: 1,
      }),
    ).toMatchObject({
      message: expect.stringContaining("currently in an active cart"),
    });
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
