/** Per-offer COD flag helpers. Missing metadata means COD allowed (default yes). */
export type CodOfferLike = {
  id?: string;
  variant_id?: string | null;
  seller_id?: string | null;
  metadata?: Record<string, unknown> | null;
};

export type CodCartItemLike = {
  variant_id?: string | null;
  seller_id?: string | null;
  metadata?: { offer_id?: string } | null;
};

export function offerAllowsCod(
  offer: { metadata?: Record<string, unknown> | null } | null | undefined,
): boolean {
  return offer?.metadata?.cod_allowed !== false;
}

/**
 * Resolve the seller offer for one cart line. Fails closed: an unknown offer id,
 * a mismatched variant/seller, or an ambiguous fallback returns null.
 */
export function findCartItemOffer<T extends CodOfferLike>(
  item: CodCartItemLike,
  offers: T[],
): T | null {
  const offerId =
    typeof item.metadata?.offer_id === "string" ? item.metadata.offer_id : "";
  if (offerId) {
    const offer = offers.find((candidate) => candidate.id === offerId);
    if (!offer) return null;
    if (
      item.variant_id &&
      offer.variant_id &&
      offer.variant_id !== item.variant_id
    ) {
      return null;
    }
    if (item.seller_id && offer.seller_id && offer.seller_id !== item.seller_id) {
      return null;
    }
    return offer;
  }
  if (!item.variant_id) return null;
  const candidates = offers.filter(
    (candidate) =>
      candidate.variant_id === item.variant_id &&
      (!item.seller_id || candidate.seller_id === item.seller_id),
  );
  return candidates.length === 1 ? candidates[0] : null;
}

/**
 * COD (including cash/UPI at pickup) is allowed only when every cart line resolves
 * to a seller offer and that offer allows it. A single disallowed or unresolved line
 * blocks the whole cart.
 */
export function cartAllowsCod(input: {
  items: CodCartItemLike[];
  offers: CodOfferLike[];
}): boolean {
  if (input.items.length === 0) return true;
  for (const item of input.items) {
    const offer = findCartItemOffer(item, input.offers);
    if (!offer || !offerAllowsCod(offer)) return false;
  }
  return true;
}
