/** Per-offer COD flag helpers. Missing metadata means COD allowed (default yes). */
export function offerAllowsCod(
  offer: { metadata?: Record<string, unknown> | null } | null | undefined,
): boolean {
  return offer?.metadata?.cod_allowed !== false;
}

/**
 * COD (including cash/UPI at pickup) is allowed only when every cart line's
 * seller offer allows it. A single cod_allowed=false line blocks the whole cart.
 */
export function cartAllowsCod(input: {
  items: Array<{
    variant_id?: string | null;
    seller_id?: string | null;
    metadata?: { offer_id?: string } | null;
  }>;
  offers: Array<{
    id?: string;
    variant_id?: string | null;
    seller_id?: string | null;
    metadata?: Record<string, unknown> | null;
  }>;
}): boolean {
  const byId = new Map(
    input.offers
      .filter((offer) => typeof offer.id === "string" && offer.id)
      .map((offer) => [offer.id as string, offer]),
  );
  for (const item of input.items) {
    const offerId =
      typeof item.metadata?.offer_id === "string" ? item.metadata.offer_id : "";
    const offer =
      (offerId ? byId.get(offerId) : undefined) ??
      input.offers.find(
        (candidate) =>
          candidate.variant_id === item.variant_id &&
          (!item.seller_id || candidate.seller_id === item.seller_id),
      );
    if (offer && !offerAllowsCod(offer)) return false;
  }
  return true;
}
