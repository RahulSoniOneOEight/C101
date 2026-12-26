import { describe, expect, test } from "bun:test";
import {
  generateVariantCombinations,
  isPlaceholderVariantName,
  variantLockInfo,
  variantNameError,
  variantRowStatus,
} from "../src/routes/product-studio/variant-model";

describe("product variant model helpers", () => {
  test("placeholder variant names are rejected", () => {
    expect(isPlaceholderVariantName("")).toBe(true);
    expect(isPlaceholderVariantName("Default")).toBe(true);
    expect(isPlaceholderVariantName("Variant 2")).toBe(true);
    expect(variantNameError("Default")).toContain("placeholder");
    expect(variantNameError("50 kg bag")).toBeNull();
  });

  test("lock info names published + offers and allows the audited live add", () => {
    const locked = variantLockInfo({
      status: "published",
      offerCount: 1,
      studioManaged: true,
      optionsEditable: true,
      optionsCount: 0,
    });
    expect(locked.structuralLocked).toBe(true);
    expect(locked.canAddLiveVariant).toBe(true);
    expect(locked.canEditStructure).toBe(false);
    expect(locked.canSelectRows).toBe(false);
    expect(locked.lockMessage).toContain("published and has 1 seller offer");
    expect(locked.lockMessage).toContain("Use Add variant");
    expect(locked.lockMessage).toContain("Remove variant");
    expect(locked.lockMessage).toContain("in an active cart");
    expect(locked.lockMessage).toContain(
      "Unpublishing does not remove seller offers",
    );
    expect(locked.addDisabledReason).toBeNull();
  });

  test("offers alone lock existing variants; draft without offers stays editable", () => {
    const offered = variantLockInfo({
      status: "draft",
      offerCount: 2,
      studioManaged: true,
      optionsEditable: true,
      optionsCount: 0,
    });
    expect(offered.structuralLocked).toBe(true);
    expect(offered.canAddLiveVariant).toBe(true);
    expect(offered.lockMessage).toContain("2 seller offers");

    const draft = variantLockInfo({
      status: "draft",
      offerCount: 0,
      studioManaged: true,
      optionsEditable: true,
      optionsCount: 0,
    });
    expect(draft.structuralLocked).toBe(false);
    expect(draft.canEditStructure).toBe(true);
    expect(draft.canSelectRows).toBe(true);
    expect(draft.canAddLiveVariant).toBe(false);
    expect(draft.lockMessage).toBeNull();

    const optionDraft = variantLockInfo({
      status: "draft",
      offerCount: 0,
      studioManaged: true,
      optionsEditable: true,
      optionsCount: 2,
    });
    expect(optionDraft.structuralLocked).toBe(false);
    expect(optionDraft.canSelectRows).toBe(true);
    expect(optionDraft.addDisabledReason).toContain("variant options");
  });

  test("imported and option-axis products cannot use single live add", () => {
    const imported = variantLockInfo({
      status: "published",
      offerCount: 1,
      studioManaged: false,
      optionsEditable: false,
      optionsCount: 1,
    });
    expect(imported.canAddLiveVariant).toBe(false);
    expect(imported.addDisabledReason).toContain("Imported");

    const optioned = variantLockInfo({
      status: "published",
      offerCount: 1,
      studioManaged: true,
      optionsEditable: true,
      optionsCount: 2,
    });
    expect(optioned.canAddLiveVariant).toBe(false);
    expect(optioned.canSelectRows).toBe(false);
    expect(optioned.addDisabledReason).toContain("variant options");
    expect(optioned.lockMessage).toContain("Variant options and SKUs are locked");
  });

  test("row status distinguishes incomplete, priced and unpriced variants", () => {
    expect(
      variantRowStatus({
        title: "Default",
        details: "",
        sku: "",
        sellerId: "",
        hasOffer: false,
        hasBasePrice: false,
      }).key,
    ).toBe("incomplete");
    expect(
      variantRowStatus({
        title: "50 kg bag",
        details: "Premium blended cement",
        sku: "SKU-1",
        sellerId: "sel_1",
        hasOffer: true,
        hasBasePrice: true,
      }),
    ).toMatchObject({ key: "priced", label: "Priced" });
    expect(
      variantRowStatus({
        title: "50 kg bag",
        details: "Premium blended cement",
        sku: "SKU-1",
        sellerId: "sel_1",
        hasOffer: true,
        hasBasePrice: false,
      }),
    ).toMatchObject({ key: "unpriced", label: "Needs price" });
  });

  test("option generator produces combinations with readable names", () => {
    const combos = generateVariantCombinations([
      { name: "Pack size", values: ["25 kg", "50 kg"] },
      { name: "Grade", values: ["OPC 43", "OPC 53"] },
    ]);
    expect(combos).toHaveLength(4);
    expect(combos[0]).toEqual({
      title: "25 kg / OPC 43",
      options: { "Pack size": "25 kg", Grade: "OPC 43" },
    });
    expect(combos.map((row) => row.title)).toEqual([
      "25 kg / OPC 43",
      "25 kg / OPC 53",
      "50 kg / OPC 43",
      "50 kg / OPC 53",
    ]);
  });

  test("option generator rejects incomplete, duplicate or oversized axes", () => {
    expect(() => generateVariantCombinations([])).toThrow("at least one option");
    expect(() =>
      generateVariantCombinations([{ name: "", values: ["A"] }]),
    ).toThrow("needs a name");
    expect(() =>
      generateVariantCombinations([{ name: "Size", values: [] }]),
    ).toThrow("at least one value");
    expect(() =>
      generateVariantCombinations([
        { name: "Size", values: ["S"] },
        { name: "size", values: ["M"] },
      ]),
    ).toThrow("unique");
    expect(() =>
      generateVariantCombinations([
        { name: "A", values: ["1", "2", "3", "4", "5"] },
        { name: "B", values: ["1", "2", "3", "4", "5"] },
        { name: "C", values: ["1", "2", "3", "4", "5"] },
      ]),
    ).toThrow("limit is 100");
  });
});
