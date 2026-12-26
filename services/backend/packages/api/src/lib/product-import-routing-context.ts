import type {
  BulkRoutingEntryInput,
  PickupCoverageRowRecord,
  PickupPointRecord,
} from "./pickup-points";
import { sellerHasPickupRouting } from "./product-studio";

export type CoveredPickupAddress = Pick<
  PickupPointRecord,
  | "seller_id"
  | "active"
  | "address_1"
  | "address_2"
  | "city"
  | "state"
  | "pincode"
>;

/** Mirror the routing batch's merge/replace effect before it is written. */
export function resolveImportRoutingContext(input: {
  sellerId: string;
  sku: string;
  coverage: PickupCoverageRowRecord[];
  entries: BulkRoutingEntryInput[];
  mode: "merge" | "replace";
  points?: PickupPointRecord[];
}): { active: boolean; coveredPoints: CoveredPickupAddress[] } {
  const { sellerId, coverage, entries, mode } = input;
  const sku = input.sku.trim().toUpperCase();
  const sellerEntries = entries.filter((entry) => entry.seller_id === sellerId);
  const touchedKeys = new Set(
    sellerEntries.flatMap((entry) =>
      (entry.pincodes.length ? entry.pincodes : [null]).map(
        (pincode) =>
          `${entry.sku?.trim().toUpperCase() ?? "*"}|${pincode ?? "*"}`,
      ),
    ),
  );
  const existing = coverage.filter(
    (row) =>
      row.seller_id === sellerId &&
      !(mode === "replace" && sellerEntries.length > 0) &&
      !touchedKeys.has(
        `${row.sku?.trim().toUpperCase() ?? "*"}|${row.customer_pincode ?? "*"}`,
      ),
  );
  const relevant = (rowSku: string | null) =>
    !rowSku || rowSku.trim().toUpperCase() === sku;
  const planned = sellerEntries.filter((entry) => relevant(entry.sku));
  const active = sellerHasPickupRouting(existing, [sku]) || planned.length > 0;
  const coveredPoints: CoveredPickupAddress[] = existing
    .filter((row) => relevant(row.sku) && row.active && row.point?.active)
    .map((row) => row.point as PickupPointRecord);
  const byId = new Map(
    [
      ...(input.points ?? []),
      ...coverage
        .map((row) => row.point)
        .filter((point): point is PickupPointRecord => point !== null),
    ].map((point) => [point.id, point]),
  );
  for (const entry of planned) {
    if (!entry.active) continue;
    if (entry.address) {
      coveredPoints.push({
        seller_id: sellerId,
        active: true,
        address_1: entry.address.address_1,
        address_2: entry.address.address_2 ?? null,
        city: entry.address.city,
        state: entry.address.state,
        pincode: entry.address.pincode,
      });
    } else if (entry.point_id) {
      const point = byId.get(entry.point_id);
      if (point?.active && point.seller_id === sellerId)
        coveredPoints.push(point);
    }
  }
  return { active, coveredPoints };
}
