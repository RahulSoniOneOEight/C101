/**
 * Pure related-deals ranking for the cart merchandising contract.
 *
 * The experience API composes the catalogue into `RelatedDealCandidate`s and
 * this module applies the ranking, relation labels and savings rules from the
 * web/Flutter spec. Amounts are whole rupees so both clients render the same
 * numbers.
 */
export type RelatedDealRelation = "cheaper" | "same_spec" | "upgrade" | "addon";

export interface RelatedDealCandidate {
  productId: string;
  offerId: string;
  variantId: string;
  sku: string;
  title: string;
  seller: string;
  imageUrl: string | null;
  /** Whole rupees. */
  price: number;
  /** Whole rupees; equal to `price` when there is no compare-at price. */
  mrp: number;
  roots: string[];
  brand: string | null;
  inStock: boolean;
}

export interface RelatedDeal {
  offerId: string;
  productId: string;
  variantId: string;
  sku: string;
  relation: RelatedDealRelation;
  relationLabel: string;
  title: string;
  seller: string;
  imageUrl: string | null;
  /** Whole rupees. */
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

export interface RelatedDealsOptions {
  lineId: string;
  cartSize: number;
  excludeProductIds?: Set<string>;
  locale?: "en-IN" | "hi-IN";
  limit?: number;
}

export const RELATED_DEALS_MAX = 6;
const CHEAPER_AUTO_EXPAND_RUPEES = 1000;

const LABELS: Record<
  RelatedDealRelation,
  { en: string; hi: string }
> = {
  cheaper: { en: "Cheaper option", hi: "सस्ता विकल्प" },
  same_spec: { en: "Similar option", hi: "समान विकल्प" },
  upgrade: { en: "Upgrade option", hi: "अपग्रेड विकल्प" },
  addon: { en: "Completes the job", hi: "काम पूरा करें" },
};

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

function sameAisle(left: RelatedDealCandidate, right: RelatedDealCandidate): boolean {
  if (left.roots.length === 0 || right.roots.length === 0) return false;
  const roots = new Set(left.roots);
  return right.roots.some((root) => roots.has(root));
}

function relationFor(
  line: RelatedDealCandidate,
  candidate: RelatedDealCandidate,
  aisle: boolean,
): RelatedDealRelation {
  if (!aisle) return "addon";
  if (line.price <= 0) return "same_spec";
  if (candidate.price < line.price * 0.95) return "cheaper";
  if (candidate.price > line.price * 1.05) return "upgrade";
  return "same_spec";
}

function discountPct(price: number, mrp: number): number {
  if (mrp <= price) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}

export function buildRelatedDeals(
  line: RelatedDealCandidate,
  candidates: RelatedDealCandidate[],
  options: RelatedDealsOptions,
): RelatedDealsResponse {
  const excluded = options.excludeProductIds ?? new Set<string>();
  const locale = options.locale === "hi-IN" ? "hi" : "en";
  const limit = Math.min(
    Math.max(options.limit ?? RELATED_DEALS_MAX, 1),
    RELATED_DEALS_MAX,
  );
  const lineBrand = (line.brand ?? "").trim().toLowerCase();

  const ranked = candidates
    .filter(
      (candidate) =>
        candidate.productId !== line.productId &&
        !excluded.has(candidate.productId),
    )
    .map((candidate) => {
      const aisle = sameAisle(line, candidate);
      const relation = relationFor(line, candidate, aisle);
      const candidateBrand = (candidate.brand ?? "").trim().toLowerCase();
      return {
        candidate,
        relation,
        aisle,
        sameBrand: lineBrand.length > 0 && candidateBrand === lineBrand,
        saving: Math.max(candidate.mrp - candidate.price, 0),
      };
    })
    .sort((left, right) => {
      const rank = relationRank(left.relation) - relationRank(right.relation);
      if (rank !== 0) return rank;
      if (left.aisle !== right.aisle) return left.aisle ? -1 : 1;
      if (left.sameBrand !== right.sameBrand) return left.sameBrand ? -1 : 1;
      return right.saving - left.saving;
    })
    .slice(0, limit);

  const deals: RelatedDeal[] = ranked.map(({ candidate, relation, saving }) => ({
    offerId: candidate.offerId,
    productId: candidate.productId,
    variantId: candidate.variantId,
    sku: candidate.sku,
    relation,
    relationLabel: LABELS[relation][locale],
    title: candidate.title,
    seller: candidate.seller,
    imageUrl: candidate.imageUrl,
    price: candidate.price,
    mrp: candidate.mrp,
    saving,
    discountPct: discountPct(candidate.price, candidate.mrp),
    inStock: candidate.inStock,
  }));

  const autoExpand =
    options.cartSize === 1 ||
    deals.some(
      (deal) =>
        deal.relation === "cheaper" &&
        line.price - deal.price >= CHEAPER_AUTO_EXPAND_RUPEES,
    );

  return {
    lineId: options.lineId,
    maxSaving: deals.reduce((max, deal) => Math.max(max, deal.saving), 0),
    autoExpand: deals.length >= 2 && autoExpand,
    deals: deals.length >= 2 ? deals : [],
  };
}
