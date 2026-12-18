/**
 * Seller and admin share one Product Studio save path. The provisioning reason exists to justify an
 * admin placing a product under a seller's ownership; a seller saving their own product provisions
 * their own offer implicitly and has no reason to enter.
 */
export function sellerProvisionReasonRequired(
  mode: "admin" | "vendor",
  sellerId: string | null | undefined,
): boolean {
  return mode === "admin" && Boolean(sellerId?.trim());
}

/**
 * Vendor saves must never provision or manage another seller's offers. A payload seller id is
 * allowed only when it matches the authenticated seller; omitted ids inherit the authenticated
 * seller server-side.
 */
export function vendorSellerAssignmentConflict(
  assignedSellerId: string | null | undefined,
  authenticatedSellerId: string,
): boolean {
  const assigned = String(assignedSellerId ?? "").trim();
  return Boolean(assigned && assigned !== authenticatedSellerId);
}

/**
 * Imported catalogue products may keep their presentation fields but cannot change the variant
 * structure. Every submitted variant must be an existing variant, with no missing, extra, blank or
 * duplicate ids (a new variant without an id used to slip past the set comparison).
 */
export function importedVariantStructureMismatch(
  currentIds: string[],
  variants: Array<{ id?: string | null }>,
): boolean {
  const existing = new Set(currentIds.filter(Boolean));
  if (variants.length !== existing.size) return true;
  const seen = new Set<string>();
  for (const variant of variants) {
    const id = String(variant.id ?? "").trim();
    if (!id || !existing.has(id) || seen.has(id)) return true;
    seen.add(id);
  }
  return seen.size !== existing.size;
}

/**
 * Customer-facing variant names must be meaningful. "Default" / "Variant 1" are placeholders that
 * used to leak onto the storefront; a live or new variant needs a real label (e.g., "50 kg bag").
 */
export function variantNameIssue(title: string | null | undefined): string | null {
  const value = String(title ?? "").trim();
  if (!value) {
    return "Give the variant a customer-facing name (for example, “50 kg bag”).";
  }
  if (/^(default|unnamed variant|variant\s*\d+)$/i.test(value)) {
    return "Use a customer-facing variant name such as “50 kg bag” instead of a placeholder.";
  }
  return null;
}

/** Canonical comparison of variant option mappings (axis title -> selected value). */
export function variantOptionsEqual(
  left: Record<string, string> | null | undefined,
  right: Record<string, string> | null | undefined,
): boolean {
  const normalize = (value: Record<string, string> | null | undefined) =>
    Object.entries(value ?? {})
      .map(([name, optionValue]) => [
        String(name).trim().toLowerCase(),
        String(optionValue).trim().toLowerCase(),
      ] as const)
      .filter(([name, optionValue]) => Boolean(name && optionValue))
      .sort(([leftName], [rightName]) => leftName.localeCompare(rightName))
      .map(([name, optionValue]) => `${name}=${optionValue}`)
      .join("|");
  return normalize(left) === normalize(right);
}
