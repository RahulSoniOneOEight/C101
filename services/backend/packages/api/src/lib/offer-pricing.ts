import type { MedusaContainer } from "@medusajs/framework";
import { ContainerRegistrationKeys, MedusaError } from "@medusajs/framework/utils";
import { updateOffersWorkflow } from "@mercurjs/core/workflows";

export interface OfferPriceInput {
  id?: string;
  /** Positive amount in minor units (paise). */
  amount: number;
  currency_code: string;
  min_quantity?: number | null;
  max_quantity?: number | null;
  rules?: Record<string, string>;
}

const MINOR_UNITS_PER_MAJOR = 100;

/**
 * Whether Medusa's money columns hold major units.
 *
 * The platform historically wrote paise into Medusa. The cutover flips this
 * flag, migrates the data, and from then on writes must convert minor -> major
 * at this boundary.
 */
const storesMajorUnits =
  (process.env.MEDUSA_MONEY_UNITS ?? "minor").trim().toLowerCase() === "major";

/** Medusa stores major units; this API speaks minor units at its boundary. */
export function majorToMinor(amount: number): number {
  const minor = Math.round(Number(amount) * MINOR_UNITS_PER_MAJOR);
  return Number.isFinite(minor) ? minor : 0;
}

export function minorToMajor(amount: number): number {
  return Number(amount) / MINOR_UNITS_PER_MAJOR;
}

/** Convert a Medusa price row amount to the API's minor-unit contract. */
export function medusaPriceToMinor(
  amount: number,
  majorUnits: boolean = storesMajorUnits,
): number {
  return majorUnits ? majorToMinor(Number(amount)) : Number(amount);
}

/** Convert an API minor-unit price amount to the amount Medusa stores. */
export function minorToMedusaPrice(
  amount: number,
  majorUnits: boolean = storesMajorUnits,
): number {
  return majorUnits ? minorToMajor(Number(amount)) : Number(amount);
}

export interface OfferPriceRow extends OfferPriceInput {
  id: string;
}

export interface OfferPricing {
  offer_id: string;
  seller_id: string;
  product_id: string | null;
  variant_id: string;
  sku: string;
  metadata: Record<string, unknown>;
  list_price_minor: number | null;
  gst_inclusive: boolean;
  /** Whether cash on delivery (including pay at pickup) is allowed for this seller offer. */
  cod_allowed: boolean;
  /** Optional B2C schedule; absent means the price is live immediately. */
  b2c_starts_at: string | null;
  b2c_ends_at: string | null;
  prices: OfferPriceRow[];
}

export interface OfferPricingPolicy {
  list_price_minor?: number | null;
  gst_inclusive?: boolean;
  cod_allowed?: boolean;
  starts_at?: string | null;
  ends_at?: string | null;
  reason?: string | null;
  enforce_policy?: boolean;
}

const MAX_TIERS = 10;

/**
 * Validates the offer price ladder before it reaches the canonical Mercur
 * update workflow. This is deliberately a guard around the existing engine,
 * not a second pricing evaluator.
 */
export function validateOfferPrices(prices: OfferPriceInput[]): string[] {
  const errors: string[] = [];
  if (!Array.isArray(prices) || prices.length === 0) {
    return ["At least one price is required."];
  }

  const ids = new Set<string>();
  const byCurrency = new Map<string, OfferPriceInput[]>();
  for (const [index, price] of prices.entries()) {
    if (!price || typeof price !== "object") {
      errors.push(`Price row ${index + 1} is invalid.`);
      continue;
    }
    if (price.id) {
      if (ids.has(price.id)) errors.push(`Price row ${index + 1} is duplicated.`);
      ids.add(price.id);
    }
    if (!Number.isFinite(price.amount) || !Number.isInteger(price.amount) || price.amount <= 0) {
      errors.push(`Price row ${index + 1} must be a positive amount in minor units.`);
    }
    if (typeof price.currency_code !== "string" || !/^[a-z]{3}$/.test(price.currency_code)) {
      errors.push(`Price row ${index + 1} must have a three-letter currency code.`);
      continue;
    }
    const list = byCurrency.get(price.currency_code) ?? [];
    list.push(price);
    byCurrency.set(price.currency_code, list);
  }

  for (const [currency, rows] of byCurrency) {
    const base = rows.filter(
      (row) => row.min_quantity === undefined || row.min_quantity === null,
    );
    if (base.length !== 1) {
      errors.push(`${currency.toUpperCase()} must have exactly one base price.`);
    }
    const baseAmount = base[0]?.amount ?? 0;
    const tiers = rows
      .filter((row) => row.min_quantity !== undefined && row.min_quantity !== null)
      .map((row) => ({
        min: Number(row.min_quantity),
        max:
          row.max_quantity === undefined || row.max_quantity === null
            ? null
            : Number(row.max_quantity),
        amount: Number(row.amount),
        index: rows.indexOf(row) + 1,
      }))
      .sort((left, right) => left.min - right.min);

    if (tiers.length > MAX_TIERS) {
      errors.push(`${currency.toUpperCase()} supports at most ${MAX_TIERS} quantity tiers.`);
    }

    for (const [index, tier] of tiers.entries()) {
      if (!Number.isInteger(tier.min) || tier.min < 2) {
        errors.push(`${currency.toUpperCase()} tier ${index + 1} must start at quantity 2 or more.`);
      }
      if (tier.max !== null && (!Number.isInteger(tier.max) || tier.max < tier.min)) {
        errors.push(`${currency.toUpperCase()} tier ${index + 1} has an invalid maximum quantity.`);
      }
      if (!Number.isFinite(tier.amount) || tier.amount > baseAmount) {
        errors.push(`${currency.toUpperCase()} tier ${index + 1} cannot cost more than the base price.`);
      }
      if (index > 0) {
        const previous = tiers[index - 1];
        if (previous.max === null || tier.min <= previous.max) {
          errors.push(`${currency.toUpperCase()} tier ${index + 1} overlaps the previous tier.`);
        }
        if (tier.amount > previous.amount) {
          errors.push(`${currency.toUpperCase()} tier ${index + 1} cannot cost more than a lower quantity tier.`);
        }
      }
    }
  }

  return [...new Set(errors)];
}

export async function loadOfferPricing(
  scope: MedusaContainer,
  offerId: string,
): Promise<OfferPricing> {
  const query = scope.resolve(ContainerRegistrationKeys.QUERY);
  const { data } = await query.graph({
    entity: "offer",
    fields: [
      "id",
      "seller_id",
      "product_id",
      "variant_id",
      "sku",
      "metadata",
      "prices.id",
      "prices.amount",
      "prices.currency_code",
      "prices.min_quantity",
      "prices.max_quantity",
      "prices.price_rules.attribute",
      "prices.price_rules.value",
    ],
    filters: { id: offerId },
  });
  const offer = data[0] as
    | {
        id: string;
        seller_id: string;
        product_id?: string | null;
        variant_id: string;
        sku: string;
        metadata?: Record<string, unknown> | null;
        prices?: Array<{
          id: string;
          amount: number;
          currency_code: string;
          min_quantity?: number | null;
          max_quantity?: number | null;
          price_rules?: Array<{ attribute: string; value: string }>;
        }>;
      }
    | undefined;
  if (!offer) {
    throw new MedusaError(MedusaError.Types.NOT_FOUND, `Offer ${offerId} was not found.`);
  }
  const metadata = (offer.metadata ?? {}) as Record<string, unknown>;
  const listCandidate = Number(metadata.list_price_minor);
  return {
    offer_id: offer.id,
    seller_id: offer.seller_id,
    product_id: offer.product_id ?? null,
    variant_id: offer.variant_id,
    sku: offer.sku,
    metadata,
    list_price_minor:
      Number.isInteger(listCandidate) && listCandidate > 0
        ? listCandidate
        : null,
    gst_inclusive: metadata.gst_inclusive !== false,
    cod_allowed: metadata.cod_allowed !== false,
    b2c_starts_at:
      typeof metadata.b2c_starts_at === "string" ? metadata.b2c_starts_at : null,
    b2c_ends_at:
      typeof metadata.b2c_ends_at === "string" ? metadata.b2c_ends_at : null,
    prices: (offer.prices ?? [])
      // A failed offer create can leave a link whose price row was rolled
      // back. Skip the hole instead of throwing while reading `id`.
      .filter((price) => Boolean(price))
      .map((price) => ({
        id: price.id,
        // Mirror the write boundary: only convert when Medusa stores major
        // units. With MEDUSA_MONEY_UNITS=minor the row is already paise, and
        // multiplying here made the admin show 100x the real price.
        amount: medusaPriceToMinor(Number(price.amount)),
        currency_code: price.currency_code,
        min_quantity: price.min_quantity ?? null,
        max_quantity: price.max_quantity ?? null,
        rules: Object.fromEntries(
          (price.price_rules ?? [])
            .filter((rule) => rule.attribute !== "offer_id")
            .map((rule) => [rule.attribute, rule.value]),
        ),
      })),
  };
}

export async function updateOfferPricing(
  scope: MedusaContainer,
  offerId: string,
  prices: OfferPriceInput[],
  policy: OfferPricingPolicy = {},
): Promise<OfferPricing> {
  const errors = validateOfferPrices(prices);
  if (errors.length > 0) {
    throw new MedusaError(MedusaError.Types.INVALID_DATA, errors.join(" "));
  }

  const current = await loadOfferPricing(scope, offerId);
  const enforcePolicy =
    policy.enforce_policy === true ||
    policy.list_price_minor !== undefined ||
    policy.gst_inclusive !== undefined;
  const effectiveList =
    policy.list_price_minor !== undefined
      ? policy.list_price_minor
      : current.list_price_minor;
  if (enforcePolicy) {
    if (
      policy.list_price_minor !== undefined &&
      (!Number.isInteger(policy.list_price_minor) ||
        Number(policy.list_price_minor) <= 0)
    ) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "List price must be a positive amount in minor units.",
      );
    }
    if (!effectiveList) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "List price is required for B2C pricing.",
      );
    }
    const base = prices.find(
      (price) =>
        price.currency_code === "inr" &&
        (price.min_quantity === undefined || price.min_quantity === null),
    );
    if (base && base.amount > effectiveList) {
      throw new MedusaError(
        MedusaError.Types.INVALID_DATA,
        "Selling price cannot exceed the list price.",
      );
    }
  }

  const metadata: Record<string, unknown> = {
    ...current.metadata,
    ...(policy.list_price_minor !== undefined && effectiveList
      ? { list_price_minor: effectiveList }
      : {}),
    ...(policy.gst_inclusive !== undefined
      ? { gst_inclusive: policy.gst_inclusive }
      : {}),
    ...(policy.cod_allowed !== undefined ? { cod_allowed: policy.cod_allowed } : {}),
    ...(policy.starts_at !== undefined
      ? { b2c_starts_at: policy.starts_at }
      : {}),
    ...(policy.ends_at !== undefined ? { b2c_ends_at: policy.ends_at } : {}),
  };
  const metadataChanged =
    enforcePolicy ||
    policy.cod_allowed !== undefined ||
    policy.starts_at !== undefined ||
    policy.ends_at !== undefined;

  await updateOffersWorkflow(scope as never).run({
    input: {
      offers: [
        {
          id: offerId,
          prices: prices.map((price) => ({
            ...(price.id ? { id: price.id } : {}),
            // Medusa money contract. Before the cutover this deployment wrote
            // paise straight into Medusa; afterwards the flag converts at this
            // boundary so the admin and the storefront agree.
            amount: minorToMedusaPrice(Number(price.amount)),
            currency_code: price.currency_code,
            min_quantity: price.min_quantity ?? null,
            max_quantity: price.max_quantity ?? null,
            ...(price.rules && Object.keys(price.rules).length > 0
              ? { rules: price.rules }
              : {}),
          })),
          ...(metadataChanged ? { metadata } : {}),
        },
      ],
    },
  });
  return loadOfferPricing(scope, offerId);
}

/** Update only the per-offer COD-allowed flag, preserving prices and schedule metadata. */
export async function updateOfferCodAllowed(
  scope: MedusaContainer,
  offerId: string,
  codAllowed: boolean,
): Promise<OfferPricing> {
  const current = await loadOfferPricing(scope, offerId);
  return updateOfferPricing(
    scope,
    offerId,
    current.prices.map((price) => ({
      ...(price.id ? { id: price.id } : {}),
      amount: price.amount,
      currency_code: price.currency_code,
      min_quantity: price.min_quantity ?? null,
      max_quantity: price.max_quantity ?? null,
      ...(price.rules && Object.keys(price.rules).length > 0
        ? { rules: price.rules }
        : {}),
    })),
    { cod_allowed: codAllowed },
  );
}
