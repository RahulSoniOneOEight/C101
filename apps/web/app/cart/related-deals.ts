import type { ComposedProduct, OfferView } from "@/lib/experience-api";
import type { CartItem } from "@/lib/cart";
import type { StorefrontLocale } from "@/lib/locale-shared";

/**
 * Client projection of the related-deals contract.
 *
 * The cart is browser-local today, so the experience API cannot resolve a line
 * id to an offer. This module applies the same ranking and labelling rules the
 * server contract describes, from the server-composed catalogue the cart page
 * already receives. Moving it behind `/api/cart/lines/{id}/related-deals` is a
 * follow-up; the response shape below is the contract either implementation
 * must return.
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
  priceMinor: number;
  mrpMinor: number;
  savingMinor: number;
  discountPct: number;
  inStock: boolean;
}

export interface RelatedDealsResponse {
  lineId: string;
  maxSavingMinor: number;
  autoExpand: boolean;
  deals: RelatedDeal[];
}

const RELATION_LABELS: Record<
  RelatedDealRelation,
  { en: string; hi: string }
> = {
  cheaper: { en: "Cheaper option", hi: "सस्ता विकल्प" },
  same_spec: { en: "Similar option", hi: "समान विकल्प" },
  upgrade: { en: "Upgrade option", hi: "अपग्रेड विकल्प" },
  addon: { en: "Completes the job", hi: "काम पूरा करें" },
};

const MAX_CARDS = 6;
const CHEAPER_AUTO_EXPAND_MINOR = 100_000; // ₹1,000 in paise.

function brandOf(product: ComposedProduct | undefined, fallback: string): string {
  const metadataBrand = product?.metadata?.brand;
  const value =
    typeof metadataBrand === "string" && metadataBrand.trim()
      ? metadataBrand
      : (fallback.split(" ")[0] ?? "");
  return value.trim().toLowerCase();
}

function rootsOf(product: ComposedProduct | undefined): Set<string> {
  return new Set(
    (product?.categories ?? []).map(
      (category) => category.parent_category_id ?? category.id,
    ),
  );
}

function offerOf(product: ComposedProduct): OfferView | null {
  return product.best_price ?? null;
}

function relationFor(
  sameAisle: boolean,
  linePriceMinor: number,
  candidatePriceMinor: number,
): RelatedDealRelation {
  if (!sameAisle) return "addon";
  if (candidatePriceMinor < linePriceMinor * 0.95) return "cheaper";
  if (candidatePriceMinor > linePriceMinor * 1.05) return "upgrade";
  return "same_spec";
}

export function relatedDealsForLine(
  item: CartItem,
  catalogue: ComposedProduct[],
  options: {
    cartSize: number;
    cartProductIds?: Set<string>;
    locale?: StorefrontLocale;
  },
): RelatedDealsResponse | null {
  const lineProduct = catalogue.find((product) => product.id === item.productId);
  const lineOffer = lineProduct ? offerOf(lineProduct) : null;
  const linePriceMinor = lineOffer?.unit_amount_minor ?? item.priceMinor;
  const lineRoots = rootsOf(lineProduct);
  const lineBrand = brandOf(lineProduct, item.title);
  const cartIds = options.cartProductIds ?? new Set<string>();
  const locale = options.locale ?? "en-IN";

  const candidates = catalogue
    .filter((product) => {
      const offer = offerOf(product);
      return (
        Boolean(offer) &&
        product.id !== item.productId &&
        !cartIds.has(product.id)
      );
    })
    .map((product) => {
      const offer = offerOf(product)!;
      const roots = rootsOf(product);
      const sameAisle = roots.size > 0
        ? [...roots].some((root) => lineRoots.has(root))
        : false;
      const sameBrand = Boolean(lineBrand) && brandOf(product, product.title) === lineBrand;
      const relation = relationFor(
        sameAisle,
        linePriceMinor,
        offer.unit_amount_minor,
      );
      const mrpMinor = Math.max(
        offer.list_amount_minor ?? offer.unit_amount_minor,
        offer.unit_amount_minor,
      );
      const savingMinor = Math.max(mrpMinor - offer.unit_amount_minor, 0);
      const discountPct =
        mrpMinor > offer.unit_amount_minor
          ? Math.round((savingMinor / mrpMinor) * 100)
          : Math.max(0, Math.round(offer.discount_percent ?? 0));
      return {
        product,
        offer,
        relation,
        sameAisle,
        sameBrand,
        savingMinor,
        discountPct,
        mrpMinor,
      };
    })
    .sort((left, right) => {
      const leftRank = relationRank(left.relation);
      const rightRank = relationRank(right.relation);
      if (leftRank !== rightRank) return leftRank - rightRank;
      if (left.sameAisle !== right.sameAisle) return left.sameAisle ? -1 : 1;
      if (left.sameBrand !== right.sameBrand) return left.sameBrand ? -1 : 1;
      return right.savingMinor - left.savingMinor;
    })
    .slice(0, MAX_CARDS);

  if (candidates.length < 2) return null;

  const deals: RelatedDeal[] = candidates.map((entry) => ({
    offerId: entry.offer.id,
    productId: entry.product.id,
    sku: entry.offer.sku,
    relation: entry.relation,
    relationLabel: RELATION_LABELS[entry.relation][locale === "hi-IN" ? "hi" : "en"],
    title: entry.product.title,
    seller: entry.offer.seller_name ?? "",
    imageUrl: entry.product.thumbnail ?? null,
    priceMinor: entry.offer.unit_amount_minor,
    mrpMinor: entry.mrpMinor,
    savingMinor: entry.savingMinor,
    discountPct: entry.discountPct,
    inStock: entry.offer.in_stock !== false &&
      (entry.offer.inventory_quantity ?? 1) > 0,
  }));

  const autoExpand =
    options.cartSize === 1 ||
    deals.some(
      (deal) =>
        deal.relation === "cheaper" &&
        linePriceMinor - deal.priceMinor >= CHEAPER_AUTO_EXPAND_MINOR,
    );

  return {
    lineId: item.offerId,
    maxSavingMinor: deals.reduce(
      (max, deal) => Math.max(max, deal.savingMinor),
      0,
    ),
    autoExpand,
    deals,
  };
}

function relationRank(relation: RelatedDealRelation): number {
  switch (relation) {
    case "cheaper":
      return 0;
    case "same_spec":
      return 1;
    case "upgrade":
      return 2;
    case "addon":
      return 3;
  }
}

export { MAX_CARDS };
