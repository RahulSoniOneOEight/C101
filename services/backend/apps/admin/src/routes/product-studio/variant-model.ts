export type VariantOptionLike = {
  id?: string;
  name: string;
  values: string[];
};

/**
 * Placeholder labels must not leak to shoppers. "Default" (and "Variant 1" / "Unnamed variant")
 * are treated as missing customer-facing names.
 */
export function isPlaceholderVariantName(title: string | null | undefined): boolean {
  const value = String(title ?? "").trim();
  return !value || /^(default|unnamed variant|variant\s*\d+)$/i.test(value);
}

export function variantNameError(title: string | null | undefined): string | null {
  const value = String(title ?? "").trim();
  if (!value) {
    return "Give the variant a customer-facing name (for example, “50 kg bag”).";
  }
  if (isPlaceholderVariantName(value)) {
    return "Use a customer-facing variant name such as “50 kg bag” instead of a placeholder.";
  }
  return null;
}

export type VariantLockInfo = {
  /** Published or offered: existing variant structure/SKU/options cannot be edited inline. */
  structuralLocked: boolean;
  published: boolean;
  offerCount: number;
  /** Existing product can still gain new variants through the audited add-variant flow. */
  canAddLiveVariant: boolean;
  /** Inline add/duplicate/remove/seller edits are allowed while this is true. */
  canEditStructure: boolean;
  canSelectRows: boolean;
  /** Why Add variant is unavailable, when it is. */
  addDisabledReason: string | null;
  /** Explanation shown when the product is locked or imported. */
  lockMessage: string | null;
};

export function variantLockInfo(input: {
  status: string;
  offerCount: number;
  studioManaged: boolean;
  optionsEditable: boolean;
  optionsCount: number;
  canEdit?: boolean;
}): VariantLockInfo {
  const published = input.status === "published";
  const offerCount = Math.max(0, Math.trunc(input.offerCount));
  const structuralLocked = published || offerCount > 0;
  const canEdit = input.canEdit !== false;
  const directVariants = input.optionsCount === 0;

  if (!input.studioManaged) {
    return {
      structuralLocked,
      published,
      offerCount,
      canAddLiveVariant: false,
      canEditStructure: false,
      canSelectRows: false,
      addDisabledReason:
        "Imported catalogue variants are structural read-only. Existing variant names, details and images remain editable.",
      lockMessage:
        "Imported catalogue variants are structural read-only; names, details and images remain editable per variant.",
    };
  }

  const canAddLiveVariant =
    structuralLocked &&
    canEdit &&
    input.optionsEditable &&
    directVariants;
  const canEditStructure =
    !structuralLocked && canEdit && input.optionsEditable;

  let lockMessage: string | null = null;
  if (structuralLocked) {
    const offerLabel = `${offerCount} seller offer${offerCount === 1 ? "" : "s"}`;
    const reason =
      published && offerCount > 0
        ? `This product is published and has ${offerLabel}.`
        : published
          ? "This product is published."
          : `This product has ${offerLabel}.`;
    const unpublishNote =
      published && offerCount > 0
        ? " Unpublishing does not remove seller offers, so existing SKUs stay locked."
        : "";
    lockMessage = directVariants
      ? `${reason} Use Add variant to create a new SKU and seller offer, or Remove variant to delete an unwanted variant (blocked when it is in an active cart, has existing orders or reserved stock). Existing SKUs and options stay locked to inline edits; names, details and images remain editable.${unpublishNote}`
      : `${reason} Variant options and SKUs are locked; names, details and images remain editable.${unpublishNote}`;
  }

  let addDisabledReason: string | null = null;
  if (!input.optionsEditable) {
    addDisabledReason =
      "This variant structure is read-only; you cannot add variants here.";
  } else if (!directVariants) {
    addDisabledReason =
      "This product uses variant options, so single variants cannot be added here. Create a new product with the option values instead.";
  } else if (!canEdit) {
    addDisabledReason = "You do not have permission to edit this product.";
  }

  return {
    structuralLocked,
    published,
    offerCount,
    canAddLiveVariant,
    canEditStructure,
    canSelectRows: canEditStructure,
    addDisabledReason,
    lockMessage,
  };
}

export type VariantRowStatusKey = "incomplete" | "unpriced" | "priced";

export type VariantRowStatus = {
  key: VariantRowStatusKey;
  label: string;
  color: "red" | "orange" | "green" | "grey";
  detail: string;
};

export function variantRowStatus(input: {
  title: string;
  details: string;
  sku: string;
  sellerId: string;
  hasOffer: boolean;
  hasBasePrice: boolean;
}): VariantRowStatus {
  const missing: string[] = [];
  if (isPlaceholderVariantName(input.title)) missing.push("name");
  if (!input.details.trim()) missing.push("details");
  if (!input.sku.trim()) missing.push("SKU");
  if (!input.sellerId.trim() && !input.hasOffer) missing.push("seller");
  if (missing.length > 0) {
    return {
      key: "incomplete",
      label: "Incomplete",
      color: "red",
      detail: `Missing: ${missing.join(", ")}`,
    };
  }
  if (input.hasOffer && input.hasBasePrice) {
    return {
      key: "priced",
      label: "Priced",
      color: "green",
      detail: "SKU, seller and B2C price are set.",
    };
  }
  return {
    key: "unpriced",
    label: "Needs price",
    color: "orange",
    detail: "Set a B2C price in Pricing to make it sellable.",
  };
}

/**
 * Generates direct variant rows from 1-3 option axes (Shopify-style options/values, but the
 * resulting rows stay one-row-per-SKU and fully editable). Throws a user-facing message when the
 * axes are incomplete, duplicated or exceed the backend limit of 100 combinations.
 */
export function generateVariantCombinations(
  options: VariantOptionLike[],
  limit = 100,
): Array<{ title: string; options: Record<string, string> }> {
  const usable = options
    .map((option) => ({
      name: option.name.trim(),
      values: Array.from(
        new Set(
          option.values
            .map((value) => value.trim())
            .filter(Boolean),
        ),
      ),
    }))
    .filter((option) => option.name || option.values.length > 0);
  if (usable.length === 0) {
    throw new Error("Add at least one option with a name and at least one value.");
  }
  if (usable.length > 3) {
    throw new Error("A product can have at most 3 options.");
  }
  for (const option of usable) {
    if (!option.name) throw new Error("Every option needs a name.");
    if (option.values.length === 0) {
      throw new Error(`Add at least one value for “${option.name}”.`);
    }
  }
  const lowerNames = usable.map((option) => option.name.toLowerCase());
  if (new Set(lowerNames).size !== lowerNames.length) {
    throw new Error("Option names must be unique.");
  }

  let combinations: Array<Record<string, string>> = [{}];
  for (const option of usable) {
    const next: Array<Record<string, string>> = [];
    for (const combination of combinations) {
      for (const value of option.values) {
        next.push({ ...combination, [option.name]: value });
      }
    }
    combinations = next;
  }
  if (combinations.length > limit) {
    throw new Error(
      `That would generate ${combinations.length} variants; the limit is ${limit}.`,
    );
  }
  return combinations.map((combination) => ({
    title: usable.map((option) => combination[option.name]).join(" / "),
    options: combination,
  }));
}
