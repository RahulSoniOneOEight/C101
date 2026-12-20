/** Normalised pickup location identity: name, phone and hours are deliberately ignored. */
export type PickupLocationParts = {
  address_1: string;
  address_2?: string | null;
  city: string;
  state: string;
  pincode: string;
};

export function normalizePickupLocationPart(value: string | null | undefined): string {
  return String(value ?? "").trim().replace(/\s+/g, " ").toLowerCase();
}

export function samePickupLocation(
  left: PickupLocationParts,
  right: PickupLocationParts,
): boolean {
  return (
    normalizePickupLocationPart(left.address_1) ===
      normalizePickupLocationPart(right.address_1) &&
    normalizePickupLocationPart(left.address_2) ===
      normalizePickupLocationPart(right.address_2) &&
    normalizePickupLocationPart(left.city) === normalizePickupLocationPart(right.city) &&
    normalizePickupLocationPart(left.state) === normalizePickupLocationPart(right.state) &&
    normalizePickupLocationPart(left.pincode) === normalizePickupLocationPart(right.pincode)
  );
}
