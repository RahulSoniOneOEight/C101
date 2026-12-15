import {
  duplicateSkuIndexes,
  parseImportStock,
  productHandlePreview,
  resolveImportChannels,
} from "../product-import-channels";

describe("resolveImportChannels", () => {
  it("falls back to the default storefront channel when nothing is named B2C", () => {
    // The production-shaped case: one channel, no B2C/B2B in its name.
    const result = resolveImportChannels({
      requested: "b2c",
      channels: [{ id: "sc_default", name: "Default Sales Channel" }],
    });
    expect(result).toEqual({ ok: true, ids: ["sc_default"] });
  });

  it("prefers a channel whose name mentions B2C", () => {
    const result = resolveImportChannels({
      requested: "b2c",
      channels: [
        { id: "sc_default", name: "Default Sales Channel" },
        { id: "sc_b2c", name: "B2C Storefront" },
      ],
    });
    expect(result).toEqual({ ok: true, ids: ["sc_b2c"] });
  });

  it("honours the configured storefront channel id", () => {
    const result = resolveImportChannels({
      requested: "",
      channels: [
        { id: "sc_a", name: "B2C Storefront" },
        { id: "sc_b", name: "Default Sales Channel" },
      ],
      configuredStorefrontId: "sc_b",
    });
    expect(result).toEqual({ ok: true, ids: ["sc_b"] });
  });

  it("keeps a b2b row visible when no B2B channel exists", () => {
    const result = resolveImportChannels({
      requested: "b2b",
      channels: [{ id: "sc_default", name: "Default Sales Channel" }],
    });
    expect(result).toEqual({ ok: true, ids: ["sc_default"] });
  });

  it("uses a dedicated B2B channel when one is configured", () => {
    const channels = [
      { id: "sc_b2c", name: "B2C Storefront" },
      { id: "sc_b2b", name: "B2B Trade" },
    ];
    expect(resolveImportChannels({ requested: "b2b", channels })).toEqual({
      ok: true,
      ids: ["sc_b2b"],
    });
    expect(resolveImportChannels({ requested: "both", channels })).toEqual({
      ok: true,
      ids: ["sc_b2c", "sc_b2b"],
    });
  });

  it("does not duplicate a channel that matches both names", () => {
    const result = resolveImportChannels({
      requested: "both",
      channels: [{ id: "sc_both", name: "B2C and B2B" }],
    });
    expect(result).toEqual({ ok: true, ids: ["sc_both"] });
  });

  it("rejects an unknown channel value instead of guessing", () => {
    const result = resolveImportChannels({
      requested: "retail",
      channels: [{ id: "sc_default", name: "Default Sales Channel" }],
    });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("not recognised");
  });

  it("resolves exact channel names and multiple exact names for master round-trips", () => {
    const channels = [
      { id: "sc_default", name: "Default Sales Channel" },
      { id: "sc_custom", name: "Contractors" },
      { id: "sc_b2b", name: "B2B Trade" },
    ];
    expect(
      resolveImportChannels({ requested: "Contractors", channels }),
    ).toEqual({ ok: true, ids: ["sc_custom"] });
    expect(
      resolveImportChannels({
        requested: "Contractors; B2B Trade",
        channels,
      }),
    ).toEqual({ ok: true, ids: ["sc_custom", "sc_b2b"] });
    expect(
      resolveImportChannels({ requested: "sc_custom", channels }),
    ).toEqual({ ok: true, ids: ["sc_custom"] });
  });

  it("rejects a disabled or unknown exact channel name", () => {
    const channels = [
      { id: "sc_off", name: "Old Channel", is_disabled: true },
      { id: "sc_on", name: "Contractors" },
    ];
    expect(
      resolveImportChannels({ requested: "Old Channel", channels }).ok,
    ).toBe(false);
    expect(
      resolveImportChannels({ requested: "Contractors; Missing", channels }).ok,
    ).toBe(false);
  });

  it("rejects a deployment with no sales channel", () => {
    const result = resolveImportChannels({ requested: "b2c", channels: [] });
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.error).toContain("no enabled sales channel");
  });

  it("skips a disabled channel instead of publishing into it", () => {
    const result = resolveImportChannels({
      requested: "b2c",
      channels: [
        { id: "sc_off", name: "B2C Storefront", is_disabled: true },
        { id: "sc_on", name: "Default Sales Channel", is_disabled: false },
      ],
    });
    expect(result).toEqual({ ok: true, ids: ["sc_on"] });
  });

  it("treats an all-disabled deployment as unimportable", () => {
    const result = resolveImportChannels({
      requested: "b2c",
      channels: [{ id: "sc_off", name: "Default Sales Channel", is_disabled: true }],
    });
    expect(result.ok).toBe(false);
  });

  it("ignores a configured id that does not exist", () => {
    const result = resolveImportChannels({
      requested: "b2c",
      channels: [{ id: "sc_default", name: "Default Sales Channel" }],
      configuredStorefrontId: "sc_missing",
    });
    expect(result).toEqual({ ok: true, ids: ["sc_default"] });
  });
});

describe("parseImportStock", () => {
  it("leaves the starter stock alone when the cell is blank", () => {
    expect(parseImportStock("")).toEqual({ value: null, error: null });
    expect(parseImportStock(undefined)).toEqual({ value: null, error: null });
  });

  it("accepts an explicit whole number, including zero", () => {
    expect(parseImportStock("7")).toEqual({ value: 7, error: null });
    expect(parseImportStock("0")).toEqual({ value: 0, error: null });
    expect(parseImportStock(" 72 ")).toEqual({ value: 72, error: null });
  });

  it("rejects negative and non-numeric quantities", () => {
    expect(parseImportStock("-5").value).toBeNull();
    expect(parseImportStock("-5").error).toContain("whole number");
    expect(parseImportStock("abc").error).toContain("whole number");
    expect(parseImportStock("1.5").error).toContain("whole number");
    // Number() alone would read these as 1000 and 16.
    expect(parseImportStock("1e3").error).toContain("whole number");
    expect(parseImportStock("0x10").error).toContain("whole number");
    expect(parseImportStock("999999999999999999999999").error).toContain("too large");
  });
});

describe("productHandlePreview", () => {
  it("matches handles the catalogue already carries", () => {
    expect(productHandlePreview("Bioseed 2001 Wheat Seeds – 20 kg Bag")).toBe(
      "bioseed-2001-wheat-seeds-20-kg-bag",
    );
    expect(
      productHandlePreview(
        "GM 3257 OOOH 4+1 Extension Board | Power Strip with Safety Shutters – 2 Meters",
      ),
    ).toBe(
      "gm-3257-oooh-41-extension-board-power-strip-with-safety-shutters-2-meters",
    );
    expect(
      productHandlePreview(
        "CERA Chevron Dual Flush Concealed Cistern with Full Frame (Without Knob), B1110111",
      ),
    ).toBe(
      "cera-chevron-dual-flush-concealed-cistern-with-full-frame-without-knob-b1110111",
    );
  });

  it("collides 2.5 µF with 25 µF, the case that failed in production", () => {
    expect(
      productHandlePreview("EPCOS (TDK) 2.5 µF 440 V AC Motor Run Capacitor"),
    ).toBe(
      productHandlePreview("EPCOS (TDK) 25 µF 440 V AC Motor Run Capacitor"),
    );
  });
});

describe("duplicateSkuIndexes", () => {
  it("flags every repeat after the first occurrence", () => {
    expect(
      duplicateSkuIndexes([
        { variant_sku: "A" },
        { variant_sku: "B" },
        { variant_sku: "A" },
        { variant_sku: "A" },
      ]),
    ).toEqual([2, 3]);
  });

  it("ignores blank SKUs, which are rejected by their own rule", () => {
    expect(
      duplicateSkuIndexes([{ variant_sku: "" }, { variant_sku: "  " }, {}]),
    ).toEqual([]);
  });
});
