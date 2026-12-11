import type { CartItem } from "@/lib/cart";
import type { StorefrontLocale } from "@/lib/locale-shared";

/**
 * Server contract for cart related deals.
 *
 * Ranking, labels and savings are computed by the experience API so the web
 * and Flutter clients cannot disagree. Amounts are whole rupees.
 */
export type RelatedDealRelation = "cheaper" | "same_spec" | "upgrade" | "addon";

export interface RelatedDeal {
  offerId: string;
  productId: string;
  sku: string;
  relation: RelatedDealRelation;
  relationLabel: string;
  title: string;
  seller: string;
  imageUrl: string | null;
  price: number;
  mrp: number;
  saving: number;
  discountPct: number;
  inStock: boolean;
}

export interface RelatedDealsResponse {
  lineId: string;
  maxSaving: number;
  autoExpand: boolean;
  deals: RelatedDeal[];
}

export function inr(value: number): string {
  return `₹${value.toLocaleString("en-IN")}`;
}

export async function fetchRelatedDeals(
  item: CartItem,
  options: {
    cartSize: number;
    cartProductIds: Set<string>;
    locale: StorefrontLocale;
  },
): Promise<RelatedDealsResponse | null> {
  const params = new URLSearchParams({
    product_id: item.productId,
    offer_id: item.offerId,
    cart_size: String(options.cartSize),
    locale: options.locale,
    limit: "6",
    channel: item.channel === "b2b" ? "b2b" : "b2c",
  });
  if (options.cartProductIds.size > 0) {
    params.set("exclude", [...options.cartProductIds].join(","));
  }
  try {
    const response = await fetch(
      `/api/cart/lines/${encodeURIComponent(item.offerId)}/related-deals?${params.toString()}`,
      { cache: "no-store" },
    );
    if (!response.ok) return null;
    const data = (await response.json()) as RelatedDealsResponse;
    if (!Array.isArray(data.deals) || data.deals.length < 2) return null;
    return data;
  } catch {
    return null;
  }
}
