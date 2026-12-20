import { Button, Input, Text } from "@medusajs/ui";
import { useEffect, useMemo, useState } from "react";

declare const __BACKEND_URL__: string;

export type FulfilmentMode = "both" | "delivery_only" | "pickup_only";

export type PickupAddressDraft = {
  seller_id: string;
  point_name: string;
  address_1: string;
  address_2: string;
  city: string;
  state: string;
  pincode: string;
  phone: string;
  hours: string;
};

export type FulfilmentFormValue = {
  mode: FulfilmentMode;
  pickup_point_by_seller: Record<string, string>;
  pickup_address: PickupAddressDraft | null;
};

export type PickupPointOption = {
  id: string;
  seller_id: string;
  code: string;
  name: string;
  address_1: string;
  address_2?: string | null;
  city: string;
  state: string;
  pincode: string;
  phone?: string | null;
  hours: string;
  active: boolean;
};

export type PickupRoutingRowOption = {
  id: string;
  seller_id: string;
  sku: string | null;
  customer_pincode: string | null;
  pickup_point_id: string;
  active: boolean;
  point?: PickupPointOption | null;
};

export type PickupContextView = {
  available?: boolean;
  coverage_mode?: "legacy" | "pilot" | "enforced" | null;
  by_seller?: Record<string, PickupPointOption[]>;
  routing_by_seller?: Record<string, PickupRoutingRowOption[]>;
  viewer_seller_id?: string | null;
  error?: string | null;
};

export function compressRoutingPincodes(pincodes: string[]): string {
  const unique = [...new Set(pincodes.filter((p) => /^\d{6}$/.test(p)))].sort();
  if (unique.length === 0) return "";
  const parts: string[] = [];
  let start = unique[0];
  let previous = unique[0];
  const flush = () => {
    parts.push(start === previous ? start : `${start}-${previous}`);
  };
  for (let index = 1; index < unique.length; index += 1) {
    const current = unique[index];
    if (Number(current) === Number(previous) + 1) {
      previous = current;
      continue;
    }
    flush();
    start = current;
    previous = current;
  }
  flush();
  return parts.join(",");
}

export function filterRoutingRowsForProduct(
  rows: PickupRoutingRowOption[],
  productSkus: string[],
): PickupRoutingRowOption[] {
  const wanted = new Set(
    productSkus.map((sku) => sku.trim().toUpperCase()).filter(Boolean),
  );
  return rows.filter(
    (row) => !row.sku || wanted.has(row.sku.trim().toUpperCase()),
  );
}

export type PickupRoutingGroup = {
  sku: string;
  pointId: string;
  pointName: string;
  city: string;
  pincode: string;
  active: boolean;
  hasDefault: boolean;
  servicePincodes: string;
};

export function groupPickupRoutingRows(
  rows: PickupRoutingRowOption[],
): PickupRoutingGroup[] {
  const groups = new Map<
    string,
    {
      sku: string;
      pointId: string;
      pointName: string;
      city: string;
      pincode: string;
      active: boolean;
      pincodes: Set<string>;
      hasDefault: boolean;
    }
  >();
  for (const row of rows) {
    const sku = row.sku ? row.sku.trim().toUpperCase() : "";
    const key = `${sku}|${row.pickup_point_id}|${row.active ? "1" : "0"}`;
    const group =
      groups.get(key) ??
      {
        sku,
        pointId: row.pickup_point_id,
        pointName: row.point?.name ?? row.pickup_point_id,
        city: row.point?.city ?? "",
        pincode: row.point?.pincode ?? "",
        active: row.active === true,
        pincodes: new Set<string>(),
        hasDefault: false,
      };
    if (row.customer_pincode) {
      if (/^\d{6}$/.test(row.customer_pincode)) {
        group.pincodes.add(row.customer_pincode);
      }
    } else {
      group.hasDefault = true;
    }
    groups.set(key, group);
  }
  return [...groups.values()]
    .sort((left, right) => {
      const skuCompare = left.sku.localeCompare(right.sku);
      if (skuCompare !== 0) return skuCompare;
      return left.pointName.localeCompare(right.pointName);
    })
    .map((group) => {
      const pincodeText = compressRoutingPincodes([...group.pincodes]);
      const servicePincodes =
        pincodeText && group.hasDefault
          ? `${pincodeText} + default fallback`
          : pincodeText || "Default fallback (unmapped pincodes)";
      return {
        sku: group.sku,
        pointId: group.pointId,
        pointName: group.pointName,
        city: group.city,
        pincode: group.pincode,
        active: group.active,
        hasDefault: group.hasDefault,
        servicePincodes,
      };
    });
}

export const EMPTY_FULFILMENT: FulfilmentFormValue = {
  mode: "both",
  pickup_point_by_seller: {},
  pickup_address: null,
};

export function normalizeFulfilmentDraft(value: unknown): FulfilmentFormValue {
  if (!value || typeof value !== "object" || Array.isArray(value)) {
    return EMPTY_FULFILMENT;
  }
  const raw = value as Record<string, unknown>;
  const mode: FulfilmentMode =
    raw.mode === "delivery_only" || raw.mode === "pickup_only"
      ? raw.mode
      : "both";
  const pins: Record<string, string> = {};
  if (
    raw.pickup_point_by_seller &&
    typeof raw.pickup_point_by_seller === "object" &&
    !Array.isArray(raw.pickup_point_by_seller)
  ) {
    for (const [sellerId, pointId] of Object.entries(
      raw.pickup_point_by_seller as Record<string, unknown>,
    )) {
      if (typeof pointId === "string" && pointId) pins[sellerId] = pointId;
    }
  }
  const rawAddress = raw.pickup_address as Record<string, unknown> | null | undefined;
  const pickup_address =
    rawAddress && typeof rawAddress === "object" && !Array.isArray(rawAddress)
      ? {
          seller_id: typeof rawAddress.seller_id === "string" ? rawAddress.seller_id : "",
          point_name:
            typeof rawAddress.point_name === "string" ? rawAddress.point_name : "",
          address_1:
            typeof rawAddress.address_1 === "string" ? rawAddress.address_1 : "",
          address_2:
            typeof rawAddress.address_2 === "string" ? rawAddress.address_2 : "",
          city: typeof rawAddress.city === "string" ? rawAddress.city : "",
          state:
            typeof rawAddress.state === "string" ? rawAddress.state : "Rajasthan",
          pincode:
            typeof rawAddress.pincode === "string" ? rawAddress.pincode : "",
          phone: typeof rawAddress.phone === "string" ? rawAddress.phone : "",
          hours:
            typeof rawAddress.hours === "string" && rawAddress.hours
              ? rawAddress.hours
              : "10:00-19:00",
        }
      : null;
  return { mode, pickup_point_by_seller: pins, pickup_address };
}

export const INDIAN_STATES_AND_UTS = [
  "Andhra Pradesh",
  "Arunachal Pradesh",
  "Assam",
  "Bihar",
  "Chhattisgarh",
  "Goa",
  "Gujarat",
  "Haryana",
  "Himachal Pradesh",
  "Jharkhand",
  "Karnataka",
  "Kerala",
  "Madhya Pradesh",
  "Maharashtra",
  "Manipur",
  "Meghalaya",
  "Mizoram",
  "Nagaland",
  "Odisha",
  "Punjab",
  "Rajasthan",
  "Sikkim",
  "Tamil Nadu",
  "Telangana",
  "Tripura",
  "Uttar Pradesh",
  "Uttarakhand",
  "West Bengal",
  "Andaman and Nicobar Islands",
  "Chandigarh",
  "Dadra and Nagar Haveli and Daman and Diu",
  "Delhi",
  "Jammu and Kashmir",
  "Ladakh",
  "Lakshadweep",
  "Puducherry",
];

const EMPTY_ADDRESS: Omit<PickupAddressDraft, "seller_id"> = {
  point_name: "",
  address_1: "",
  address_2: "",
  city: "",
  state: "Rajasthan",
  pincode: "",
  phone: "",
  hours: "10:00-19:00",
};

export function fulfilmentFromProduct(product: {
  fulfilment?: {
    mode?: string;
    pickup_point_by_seller?: Record<string, string>;
  } | null;
}): FulfilmentFormValue {
  const rawMode = product.fulfilment?.mode;
  const mode: FulfilmentMode =
    rawMode === "delivery_only" || rawMode === "pickup_only" ? rawMode : "both";
  const pins: Record<string, string> = {};
  for (const [sellerId, pointId] of Object.entries(
    product.fulfilment?.pickup_point_by_seller ?? {},
  )) {
    if (typeof pointId === "string" && pointId) pins[sellerId] = pointId;
  }
  return { mode, pickup_point_by_seller: pins, pickup_address: null };
}

async function apiRequest<T>(path: string): Promise<T> {
  const backend = __BACKEND_URL__.replace(/\/$/, "");
  const response = await fetch(`${backend}${path}`, {
    credentials: "include",
    headers: { "Content-Type": "application/json" },
  });
  const body = (await response.json().catch(() => ({}))) as { message?: string };
  if (!response.ok) {
    throw new Error(body.message ?? `Request failed (${response.status}).`);
  }
  return body as T;
}

export function FulfilmentEditor({
  mode,
  apiBase,
  sellerOptions,
  productSkus = [],
  value,
  onChange,
  pickupContext,
  configurationError,
  onSellerDiscovered,
}: {
  mode: "admin" | "vendor";
  apiBase: string;
  sellerOptions: Array<{ id: string; name: string }>;
  /** Current product SKUs, used to show only routing rows that apply to this product. */
  productSkus?: string[];
  value: FulfilmentFormValue;
  onChange: (next: FulfilmentFormValue) => void;
  pickupContext?: PickupContextView | null;
  configurationError?: string | null;
  onSellerDiscovered?: (sellerId: string) => void;
}) {
  const [pointsBySeller, setPointsBySeller] = useState<
    Record<string, PickupPointOption[]>
  >(pickupContext?.by_seller ?? {});
  const [routingBySeller, setRoutingBySeller] = useState<
    Record<string, PickupRoutingRowOption[]>
  >(pickupContext?.routing_by_seller ?? {});
  const [coverageMode, setCoverageMode] = useState<string | null>(
    pickupContext?.coverage_mode ?? null,
  );
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [editingSellerId, setEditingSellerId] = useState<string | null>(null);
  const [addressDraft, setAddressDraft] =
    useState<Omit<PickupAddressDraft, "seller_id">>(EMPTY_ADDRESS);
  const [addressError, setAddressError] = useState<string | null>(null);
  const [vendorSellerId, setVendorSellerId] = useState<string | null>(
    pickupContext?.viewer_seller_id ?? null,
  );

  const sellerIds = useMemo(
    () =>
      Array.from(
        new Set(
          sellerOptions
            .map((seller) => seller.id)
            .filter(Boolean)
            .concat(
              vendorSellerId && !sellerOptions.length ? [vendorSellerId] : [],
            ),
        ),
      ),
    [sellerOptions, vendorSellerId],
  );
  const sellerIdsKey = sellerIds.join(",");

  useEffect(() => {
    setPointsBySeller((current) => ({
      ...current,
      ...(pickupContext?.by_seller ?? {}),
    }));
    setRoutingBySeller((current) => ({
      ...current,
      ...(pickupContext?.routing_by_seller ?? {}),
    }));
    if (pickupContext?.coverage_mode) {
      setCoverageMode(pickupContext.coverage_mode);
    }
    if (pickupContext?.viewer_seller_id) {
      setVendorSellerId(pickupContext.viewer_seller_id);
    }
  }, [pickupContext]);

  useEffect(() => {
    let cancelled = false;
    async function load() {
      if (mode === "vendor") {
        setLoading(true);
        setLoadError(null);
        try {
          const result = await apiRequest<{
            coverage_mode?: string;
            seller_id?: string;
            points?: PickupPointOption[];
            routing?: PickupRoutingRowOption[];
          }>(apiBase);
          if (cancelled) return;
          if (result.coverage_mode) setCoverageMode(result.coverage_mode);
          const sellerId = result.seller_id ?? vendorSellerId ?? "";
          if (sellerId) {
            setVendorSellerId(sellerId);
            onSellerDiscovered?.(sellerId);
            setPointsBySeller((current) => ({
              ...current,
              [sellerId]: result.points ?? [],
            }));
            setRoutingBySeller((current) => ({
              ...current,
              [sellerId]: result.routing ?? [],
            }));
          }
        } catch (error) {
          if (!cancelled) {
            setLoadError((error as Error).message);
          }
        } finally {
          if (!cancelled) setLoading(false);
        }
        return;
      }
      const ids = sellerIdsKey ? sellerIdsKey.split(",").filter(Boolean) : [];
      if (ids.length === 0) return;
      setLoading(true);
      setLoadError(null);
      try {
        const results = await Promise.all(
          ids.map(async (sellerId) => {
            const result = await apiRequest<{
              coverage_mode?: string;
              points?: PickupPointOption[];
              routing?: PickupRoutingRowOption[];
            }>(`${apiBase}?seller_id=${encodeURIComponent(sellerId)}`);
            return [sellerId, result] as const;
          }),
        );
        if (cancelled) return;
        for (const [sellerId, result] of results) {
          if (result.coverage_mode) setCoverageMode(result.coverage_mode);
          setPointsBySeller((current) => ({
            ...current,
            [sellerId]: result.points ?? [],
          }));
          setRoutingBySeller((current) => ({
            ...current,
            [sellerId]: result.routing ?? [],
          }));
        }
      } catch (error) {
        if (!cancelled) setLoadError((error as Error).message);
      } finally {
        if (!cancelled) setLoading(false);
      }
    }
    void load();
    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [mode, apiBase, sellerIdsKey]);

  const pending = value.pickup_address;
  const legacyCoverage = coverageMode === "legacy";

  function selectExistingPoint(sellerId: string, pointId: string) {
    const nextPins = { ...value.pickup_point_by_seller };
    if (pointId) nextPins[sellerId] = pointId;
    else delete nextPins[sellerId];
    const nextPending =
      value.pickup_address?.seller_id === sellerId ? null : value.pickup_address;
    onChange({
      ...value,
      pickup_point_by_seller: nextPins,
      pickup_address: nextPending,
    });
  }

  function openAddressEditor(sellerId: string) {
    setEditingSellerId(sellerId);
    setAddressError(null);
    if (pending && pending.seller_id === sellerId) {
      const { seller_id: _sellerId, ...rest } = pending;
      setAddressDraft(rest);
    } else {
      setAddressDraft({
        ...EMPTY_ADDRESS,
        point_name: "",
        state: "Rajasthan",
      });
    }
  }

  function useAddress() {
    if (!editingSellerId) return;
    const errors: string[] = [];
    if (!addressDraft.point_name.trim()) errors.push("Point name is required.");
    if (!addressDraft.address_1.trim()) errors.push("Address line 1 is required.");
    if (!addressDraft.city.trim()) errors.push("City is required.");
    if (!addressDraft.state.trim()) errors.push("State is required.");
    if (!/^\d{6}$/.test(addressDraft.pincode.replace(/\D/g, ""))) {
      errors.push("A six-digit pincode is required.");
    }
    if (errors.length > 0) {
      setAddressError(errors.join(" "));
      return;
    }
    const nextPins = { ...value.pickup_point_by_seller };
    delete nextPins[editingSellerId];
    onChange({
      ...value,
      pickup_point_by_seller: nextPins,
      pickup_address: {
        seller_id: editingSellerId,
        point_name: addressDraft.point_name.trim(),
        address_1: addressDraft.address_1.trim(),
        address_2: addressDraft.address_2.trim(),
        city: addressDraft.city.trim(),
        state: addressDraft.state,
        pincode: addressDraft.pincode.replace(/\D/g, ""),
        phone: addressDraft.phone.trim(),
        hours: addressDraft.hours.trim() || "10:00-19:00",
      },
    });
    setEditingSellerId(null);
    setAddressError(null);
  }

  function sellerName(sellerId: string) {
    return (
      sellerOptions.find((seller) => seller.id === sellerId)?.name ?? sellerId
    );
  }

  return (
    <div
      className="flex flex-col gap-4 rounded-lg border border-ui-border-base p-4 md:col-span-2"
      data-testid="product-fulfilment-editor"
    >
      <div>
        <Text size="small" weight="plus" className="text-ui-fg-base">
          Fulfilment
        </Text>
        <Text size="small" className="mt-1 text-ui-fg-subtle">
          Choose how buyers can receive this product. Pickup is available in both
          Shop and Trade when a pickup point is resolved for the buyer&apos;s
          pincode. Pickup addresses stay in the pickup-point register; a new address
          creates a new seller-scoped point and never edits a shared point.
        </Text>
      </div>

      {configurationError ? (
        <div
          className="rounded-md border border-ui-tag-red-border bg-ui-tag-red-bg px-3 py-2 text-sm text-ui-tag-red-text"
          data-testid="product-fulfilment-config-error"
        >
          Fulfilment configuration error: {configurationError}
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className="flex flex-col gap-1 text-sm text-ui-fg-base">
          <span>Fulfilment mode</span>
          <select
            className="h-8 w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
            value={value.mode}
            data-testid="product-fulfilment-mode"
            onChange={(event) =>
              onChange({
                ...value,
                mode: event.target.value as FulfilmentMode,
              })
            }
          >
            <option value="both">Delivery and pickup</option>
            <option value="delivery_only">Delivery only</option>
            <option value="pickup_only">Pickup only</option>
          </select>
        </label>
        <div className="flex flex-col justify-end gap-1">
          <Text size="small" className="text-ui-fg-subtle">
            Coverage mode:{" "}
            <strong data-testid="product-fulfilment-coverage-mode">
              {coverageMode ?? "unknown"}
            </strong>
            {loading ? " · loading pickup points…" : ""}
          </Text>
          {legacyCoverage ? (
            <Text size="small" className="text-ui-fg-subtle">
              Pickup coverage is in legacy mode. Pickup-only products cannot be
              published until coverage is enabled; assigned pickup points are not
              used at checkout in legacy mode.
            </Text>
          ) : null}
        </div>
      </div>

      {value.mode === "delivery_only" ? (
        <Text size="small" className="text-ui-fg-subtle">
          Pickup is disabled for this product. Any assigned pickup point is kept
          for later reuse.
        </Text>
      ) : null}

      {loadError ? (
        <Text size="small" className="text-ui-fg-error">
          Pickup points could not be loaded: {loadError}
        </Text>
      ) : null}

      {sellerIds.length === 0 ? (
        <Text size="small" className="text-ui-fg-subtle">
          Select a seller for the product&apos;s variant before assigning a pickup
          point or address.
        </Text>
      ) : null}

      {sellerIds.map((sellerId) => {
        const points = pointsBySeller[sellerId] ?? [];
        const selectedPointId = value.pickup_point_by_seller[sellerId] ?? "";
        const pendingForSeller =
          value.pickup_address?.seller_id === sellerId ? value.pickup_address : null;
        const otherPending =
          Boolean(value.pickup_address) && value.pickup_address?.seller_id !== sellerId;
        const routingRows = filterRoutingRowsForProduct(
          routingBySeller[sellerId] ?? [],
          productSkus,
        );
        const routedSeller = routingRows.length > 0;
        const routingGroups = routedSeller
          ? groupPickupRoutingRows(routingRows)
          : [];
        return (
          <div
            key={sellerId}
            className="flex flex-col gap-2 rounded-md border border-ui-border-base p-3"
            data-testid={`pickup-seller-${sellerId}`}
          >
            <Text size="small" weight="plus" className="text-ui-fg-base">
              Pickup for {sellerName(sellerId)}
            </Text>
            {routedSeller ? (
              <>
                <div
                  className="rounded-md border border-ui-border-base bg-ui-bg-subtle px-3 py-2 text-xs text-ui-fg-base"
                  data-testid={`pickup-routing-note-${sellerId}`}
                >
                  Pickup pincode routing is configured for this seller. Buyer pincodes
                  resolve through the routing table below; a single pickup point pin is
                  not used and will be cleared on save. Edit routing from the bulk import
                  page (Pickup pincode routing CSV).
                </div>
                <div
                  className="overflow-x-auto rounded-md border border-ui-border-base"
                  data-testid={`pickup-routing-table-${sellerId}`}
                >
                  <table className="w-full text-left text-xs">
                    <thead className="bg-ui-bg-subtle text-ui-fg-subtle">
                      <tr>
                        <th className="px-2 py-1.5 font-medium">SKU</th>
                        <th className="px-2 py-1.5 font-medium">Service pincodes</th>
                        <th className="px-2 py-1.5 font-medium">Pickup point</th>
                        <th className="px-2 py-1.5 font-medium">Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {routingGroups.map((group, index) => (
                        <tr
                          key={`${group.sku}-${group.pointId}-${group.active}-${index}`}
                          className="border-t border-ui-border-base"
                        >
                          <td className="px-2 py-1.5">
                            {group.sku || "All SKUs (seller-level)"}
                          </td>
                          <td className="px-2 py-1.5">{group.servicePincodes}</td>
                          <td className="px-2 py-1.5">
                            {group.pointName}
                            {group.city ? ` — ${group.city} ${group.pincode}` : ""}
                          </td>
                          <td className="px-2 py-1.5">
                            {group.active ? "Active" : "Inactive"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            ) : null}
            {!routedSeller ? (
              <>
            <label className="flex flex-col gap-1 text-sm text-ui-fg-base">
              <span>Pickup point</span>
              <select
                className="h-8 w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
                value={selectedPointId}
                disabled={Boolean(pendingForSeller)}
                data-testid={`pickup-point-select-${sellerId}`}
                onChange={(event) =>
                  selectExistingPoint(sellerId, event.target.value)
                }
              >
                <option value="">
                  No assigned point (use seller pickup coverage)
                </option>
                {points.map((point) => (
                  <option key={point.id} value={point.id}>
                    {point.name} ({point.code}) — {point.city}, {point.pincode}
                    {point.active ? "" : " (inactive)"}
                  </option>
                ))}
              </select>
            </label>
            {pendingForSeller ? (
              <div
                className="rounded-md border border-ui-border-base bg-ui-bg-subtle px-3 py-2 text-xs text-ui-fg-base"
                data-testid="pickup-pending-address"
              >
                <div>
                  <strong>New address (saved with this product):</strong>{" "}
                  {pendingForSeller.point_name}, {pendingForSeller.address_1}
                  {pendingForSeller.address_2 ? `, ${pendingForSeller.address_2}` : ""},{" "}
                  {pendingForSeller.city}, {pendingForSeller.state}{" "}
                  {pendingForSeller.pincode}
                  {pendingForSeller.phone ? ` · ${pendingForSeller.phone}` : ""} ·{" "}
                  {pendingForSeller.hours}
                </div>
                <div className="mt-2 flex gap-2">
                  <Button
                    size="small"
                    type="button"
                    variant="secondary"
                    onClick={() => openAddressEditor(sellerId)}
                  >
                    Edit address
                  </Button>
                  <Button
                    size="small"
                    type="button"
                    variant="transparent"
                    data-testid="pickup-remove-pending-address"
                    onClick={() =>
                      onChange({ ...value, pickup_address: null })
                    }
                  >
                    Remove
                  </Button>
                </div>
              </div>
            ) : (
              <div className="flex items-center gap-2">
                <Button
                  size="small"
                  type="button"
                  variant="secondary"
                  disabled={otherPending}
                  data-testid={`pickup-new-address-${sellerId}`}
                  onClick={() => openAddressEditor(sellerId)}
                >
                  Enter a new pickup address
                </Button>
                {otherPending ? (
                  <Text size="small" className="text-ui-fg-subtle">
                    Save or remove the new address for the other seller first.
                  </Text>
                ) : null}
              </div>
            )}
            {editingSellerId === sellerId ? (
              <div
                className="mt-1 grid grid-cols-1 gap-3 rounded-md border border-ui-border-base p-3 md:grid-cols-2"
                data-testid="pickup-address-form"
              >
                <label className="flex flex-col gap-1 text-sm md:col-span-2">
                  <span>Pickup point name</span>
                  <Input
                    value={addressDraft.point_name}
                    data-testid="pickup-address-name"
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        point_name: event.target.value,
                      }))
                    }
                    placeholder="e.g. Banswara main store"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm md:col-span-2">
                  <span>Address line 1</span>
                  <Input
                    value={addressDraft.address_1}
                    data-testid="pickup-address-1"
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        address_1: event.target.value,
                      }))
                    }
                    placeholder="Street, building, landmark"
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm md:col-span-2">
                  <span>Address line 2 (optional)</span>
                  <Input
                    value={addressDraft.address_2}
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        address_2: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>City</span>
                  <Input
                    value={addressDraft.city}
                    data-testid="pickup-address-city"
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        city: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>State / UT</span>
                  <select
                    className="h-8 w-full rounded-md border border-ui-border-base bg-ui-bg-field px-3 text-sm text-ui-fg-base"
                    value={addressDraft.state}
                    data-testid="pickup-address-state"
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        state: event.target.value,
                      }))
                    }
                  >
                    {INDIAN_STATES_AND_UTS.map((state) => (
                      <option key={state} value={state}>
                        {state}
                      </option>
                    ))}
                  </select>
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Pincode</span>
                  <Input
                    value={addressDraft.pincode}
                    inputMode="numeric"
                    maxLength={6}
                    data-testid="pickup-address-pincode"
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        pincode: event.target.value.replace(/\D/g, "").slice(0, 6),
                      }))
                    }
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm">
                  <span>Phone (optional)</span>
                  <Input
                    value={addressDraft.phone}
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        phone: event.target.value,
                      }))
                    }
                  />
                </label>
                <label className="flex flex-col gap-1 text-sm md:col-span-2">
                  <span>Collection hours</span>
                  <Input
                    value={addressDraft.hours}
                    onChange={(event) =>
                      setAddressDraft((draft) => ({
                        ...draft,
                        hours: event.target.value,
                      }))
                    }
                    placeholder="10:00-19:00"
                  />
                </label>
                {addressError ? (
                  <Text size="small" className="text-ui-fg-error md:col-span-2">
                    {addressError}
                  </Text>
                ) : null}
                <div className="flex gap-2 md:col-span-2">
                  <Button
                    size="small"
                    type="button"
                    data-testid="pickup-address-apply"
                    onClick={useAddress}
                  >
                    Use this address
                  </Button>
                  <Button
                    size="small"
                    type="button"
                    variant="secondary"
                    onClick={() => {
                      setEditingSellerId(null);
                      setAddressError(null);
                    }}
                  >
                    Cancel
                  </Button>
                </div>
              </div>
            ) : null}
              </>
            ) : null}
          </div>
        );
      })}
    </div>
  );
}
