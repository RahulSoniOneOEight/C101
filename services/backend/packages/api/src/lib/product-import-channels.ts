/**
 * Row-level rules for the CSV product import that do not belong in the HTTP
 * handler: which sales channel a product joins, what a blank stock cell means,
 * and whether a file repeats a SKU.
 *
 * These are pure functions so the preflight (validate) and the write (apply)
 * cannot drift apart. The import writes exactly what validate approved.
 */

export type SalesChannelOption = {
  id: string;
  name?: string | null;
  is_disabled?: boolean | null;
};

export type ChannelResolution =
  | { ok: true; ids: string[] }
  | { ok: false; error: string };

const CHANNEL_CHOICES = new Set(["b2c", "b2b", "both"]);

const nameContains = (channel: SalesChannelOption, needle: string) =>
  String(channel.name ?? "")
    .toLowerCase()
    .includes(needle);

/**
 * Resolve the sales channels for one row.
 *
 * The first version of the import looked only for channels literally named
 * "B2C"/"B2B". A deployment whose single channel is called "Default Sales
 * Channel" therefore attached no channel at all: the product was created and
 * published, the import reported success, and every product page 404'd with
 * "The product is not available in this channel". Publishing a product that
 * nobody can open is the worst possible outcome, so the default storefront
 * channel is now the fallback instead of an empty list.
 *
 * A dedicated B2B channel stays optional: on this deployment B2B pricing is a
 * customer-group price list, not a separate channel, and a b2b row must remain
 * visible on the same storefront.
 */
export function resolveImportChannels(input: {
  requested?: unknown;
  channels?: SalesChannelOption[] | null;
  configuredStorefrontId?: string | null;
}): ChannelResolution {
  const requestedRaw = String(input.requested ?? "").trim();
  const requested = requestedRaw.toLowerCase();
  const wanted = requested || "b2c";
  // A disabled channel is invisible to the storefront, so choosing one would
  // reproduce the exact bug this resolver exists to prevent.
  const channels = (input.channels ?? []).filter(
    (channel): channel is SalesChannelOption =>
      Boolean(channel?.id) && channel?.is_disabled !== true,
  );
  if (channels.length === 0) {
    return {
      ok: false,
      error:
        "no enabled sales channel is configured, so this product would be invisible on the storefront",
    };
  }
  if (!CHANNEL_CHOICES.has(wanted)) {
    // Master export writes exact channel names (joined by ';') so custom and multiple
    // channel assignments survive a round-trip instead of collapsing to b2c.
    const tokens = requestedRaw
      .split(";")
      .map((token) => token.trim())
      .filter(Boolean);
    const ids: string[] = [];
    for (const token of tokens) {
      const lower = token.toLowerCase();
      const match = channels.find(
        (channel) =>
          String(channel.id ?? "").toLowerCase() === lower ||
          String(channel.name ?? "").trim().toLowerCase() === lower,
      );
      if (!match) {
        return {
          ok: false,
          error: `channel "${token}" is not recognised - use b2c, b2b or both`,
        };
      }
      if (!ids.includes(match.id)) ids.push(match.id);
    }
    if (ids.length > 0) return { ok: true, ids };
    return {
      ok: false,
      error: `channel "${requestedRaw}" is not recognised - use b2c, b2b or both`,
    };
  }

  const configuredId = String(input.configuredStorefrontId ?? "").trim();
  const storefront =
    (configuredId
      ? channels.find((channel) => channel.id === configuredId)
      : undefined) ??
    channels.find((channel) => nameContains(channel, "b2c")) ??
    channels[0];
  const b2b = channels.find((channel) => nameContains(channel, "b2b"));

  const ids = new Set<string>();
  if (wanted === "b2b") {
    ids.add((b2b ?? storefront).id);
  } else {
    ids.add(storefront.id);
    if (wanted === "both" && b2b) ids.add(b2b.id);
  }
  return { ok: true, ids: Array.from(ids) };
}

export type StockResolution = { value: number | null; error: string | null };

/**
 * Read the optional stock_quantity cell.
 *
 * `Number("")` is 0, so the old code turned a blank cell into an explicit
 * "set stock to zero" instruction, overriding the starter stock every new
 * offer receives. A blank now means "leave the default", and anything that is
 * not a whole number is a row error instead of being silently ignored.
 */
export function parseImportStock(raw: unknown): StockResolution {
  const text = String(raw ?? "").trim();
  if (!text) return { value: null, error: null };
  // Digits only: Number() would also accept "1e3", "0x10" and "1.0", none of
  // which a person typing a stock count means.
  if (!/^\d+$/.test(text)) {
    return {
      value: null,
      error: `stock_quantity "${text}" must be a whole number of 0 or more`,
    };
  }
  const value = Number(text);
  if (!Number.isSafeInteger(value)) {
    return {
      value: null,
      error: `stock_quantity "${text}" is too large to store`,
    };
  }
  return { value, error: null };
}

/**
 * Preview of the product handle Medusa generates from a title.
 *
 * Derived from the handles the catalogue already carries: lowercase, punctuation and
 * symbols stripped, Unicode letters and numbers kept (so "µF" and "½" survive), spaces
 * collapsed to hyphens. This is what makes "2.5 µF" and "25 µF" collide: the dot is a
 * symbol, so both become "25".
 */
export function productHandlePreview(title: string): string {
  return String(title ?? "")
    .toLowerCase()
    .replace(/[^\p{L}\p{N}\s-]/gu, "")
    .trim()
    .replace(/\s+/g, "-")
    .replace(/-+/g, "-")
    .replace(/^-+|-+$/g, "");
}

/**
 * Indexes of rows whose SKU already appeared earlier in the same file.
 * Validate used to mark both copies "ready" and apply then failed the second
 * one, so the button promised more products than the file could produce.
 */
export function duplicateSkuIndexes(
  rows: Array<{ variant_sku?: unknown }>,
): number[] {
  const seen = new Set<string>();
  const duplicates: number[] = [];
  rows.forEach((row, index) => {
    const sku = String(row?.variant_sku ?? "").trim();
    if (!sku) return;
    if (seen.has(sku)) {
      duplicates.push(index);
      return;
    }
    seen.add(sku);
  });
  return duplicates;
}
