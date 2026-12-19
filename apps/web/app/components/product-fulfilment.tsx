"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_DELIVERY,
  deliveryChangeEventName,
  readDeliveryAddress,
  type DeliveryAddress,
} from "@/lib/delivery";
import {
  defaultFulfilmentMethod,
  pickupAvailabilityMessage,
  productFulfilmentSummary,
  type ProductFulfilmentSummary,
} from "@/lib/fulfilment";

type Mode = "delivery" | "pickup";
type PromiseState =
  | { status: "loading" }
  | { status: "ready"; serviceable: boolean; etaDays: number }
  | { status: "error" };

type PickupPointView = {
  name: string;
  city: string;
  state: string;
  pincode: string;
  hours: string;
};

type PickupState =
  | { status: "loading" }
  | {
      status: "ready";
      available: boolean;
      point: PickupPointView | null;
      message: string | null;
      needsPincode?: boolean;
    }
  | { status: "error" };

export function ProductFulfilment({
  sku,
  sellerId,
  fulfilment,
}: {
  sku?: string | null;
  sellerId?: string | null;
  fulfilment?: Partial<ProductFulfilmentSummary> | null;
} = {}) {
  const policy = productFulfilmentSummary(fulfilment);
  const misconfigured = Boolean(policy.configuration_error);
  const deliveryAllowed = policy.allows_delivery;
  const pickupAllowed = policy.allows_pickup;
  const [address, setAddress] = useState<DeliveryAddress>(DEFAULT_DELIVERY);
  const [mode, setMode] = useState<Mode>(() => defaultFulfilmentMethod(policy));
  const [promise, setPromise] = useState<PromiseState>({ status: "loading" });
  const [pickup, setPickup] = useState<PickupState>({ status: "loading" });

  useEffect(() => {
    const sync = () => setAddress(readDeliveryAddress());
    sync();
    const event = deliveryChangeEventName();
    window.addEventListener(event, sync);
    window.addEventListener("storage", sync);
    return () => {
      window.removeEventListener(event, sync);
      window.removeEventListener("storage", sync);
    };
  }, []);

  // A product with only one permitted fulfilment mode always shows that mode.
  useEffect(() => {
    if (misconfigured) return;
    if (!deliveryAllowed && pickupAllowed) setMode("pickup");
    else if (!pickupAllowed && deliveryAllowed) setMode("delivery");
  }, [deliveryAllowed, pickupAllowed, misconfigured]);

  useEffect(() => {
    if (!deliveryAllowed || mode !== "delivery") return;
    const controller = new AbortController();
    setPromise({ status: "loading" });
    fetch(`/api/serviceability?postcode=${encodeURIComponent(address.pincode)}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const data = (await response.json()) as {
          serviceable?: boolean;
          eta_days?: number;
          error?: string;
        };
        if (!response.ok) throw new Error(data.error ?? "Delivery could not be checked.");
        setPromise({
          status: "ready",
          serviceable: data.serviceable === true,
          etaDays: Number(data.eta_days) || 0,
        });
      })
      .catch((error) => {
        if ((error as Error).name === "AbortError") return;
        setPromise({ status: "error" });
      });
    return () => controller.abort();
  }, [address.pincode, deliveryAllowed, mode]);

  // Pickup coverage is resolved against the buyer's pincode, so it only runs
  // when the pickup tab is open. A failure never blocks the product page.
  useEffect(() => {
    if (!pickupAllowed || mode !== "pickup") return;
    if (!/^\d{6}$/.test(address.pincode)) {
      setPickup({
        status: "ready",
        available: false,
        point: null,
        message: "Enter a six-digit delivery pincode to check pickup availability.",
        needsPincode: true,
      });
      return;
    }
    if (!sku && !sellerId) {
      setPickup({
        status: "ready",
        available: false,
        point: null,
        message: "Pickup availability is not available for this product.",
      });
      return;
    }
    const controller = new AbortController();
    setPickup({ status: "loading" });
    const params = new URLSearchParams({ pincode: address.pincode });
    if (sku) params.set("sku", sku);
    if (sellerId) params.set("seller", sellerId);
    fetch(`/api/pickup/availability?${params.toString()}`, {
      signal: controller.signal,
      cache: "no-store",
    })
      .then(async (response) => {
        const data = (await response.json()) as {
          available?: boolean;
          reason?: string | null;
          message?: string | null;
          point?: {
            name?: string;
            city?: string;
            state?: string;
            pincode?: string;
            hours?: string;
          } | null;
        };
        if (!response.ok) {
          if (response.status === 400) {
            setPickup({
              status: "ready",
              available: false,
              point: null,
              message: data.message ?? "Enter a six-digit pincode to check pickup.",
              needsPincode: true,
            });
            return;
          }
          throw new Error(data.message ?? "Pickup could not be checked.");
        }
        const point = data.available && data.point ? data.point : null;
        setPickup({
          status: "ready",
          available: Boolean(point),
          point: point
            ? {
                name: typeof point.name === "string" ? point.name : "",
                city: typeof point.city === "string" ? point.city : "",
                state: typeof point.state === "string" ? point.state : "",
                pincode: typeof point.pincode === "string" ? point.pincode : "",
                hours: typeof point.hours === "string" ? point.hours : "",
              }
            : null,
          message: point
            ? null
            : (typeof data.message === "string" && data.message.trim()
                ? data.message
                : pickupAvailabilityMessage(data.reason, address.pincode)),
        });
      })
      .catch((error) => {
        if ((error as Error).name === "AbortError") return;
        setPickup({ status: "error" });
      });
    return () => controller.abort();
  }, [address.pincode, pickupAllowed, mode, sku, sellerId]);

  if (misconfigured) {
    return (
      <div className="fulfilment-card" data-testid="product-fulfilment-misconfigured">
        <div className="fulfilment-body">
          <div>
            <span className="eyebrow">Fulfilment</span>
            <p className="fulfilment-note">
              Fulfilment options are not available for this product right now. Please check back
              later or contact support.
            </p>
          </div>
        </div>
      </div>
    );
  }

  const onlyOneMode = deliveryAllowed !== pickupAllowed;

  return (
    <div className="fulfilment-card" data-testid="product-fulfilment">
      <div className="fulfilment-tabs" role="tablist" aria-label="Fulfilment method">
        {deliveryAllowed ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === "delivery"}
            className={mode === "delivery" ? "fulfilment-tab active" : "fulfilment-tab"}
            onClick={() => setMode("delivery")}
          >
            Delivery
          </button>
        ) : null}
        {pickupAllowed ? (
          <button
            type="button"
            role="tab"
            aria-selected={mode === "pickup"}
            className={mode === "pickup" ? "fulfilment-tab active" : "fulfilment-tab"}
            onClick={() => setMode("pickup")}
          >
            Pickup
          </button>
        ) : null}
        {onlyOneMode ? (
          <span className="eyebrow" style={{ marginLeft: "auto", alignSelf: "center" }}>
            {pickupAllowed ? "Pickup only" : "Delivery only"}
          </span>
        ) : null}
      </div>

      {mode === "delivery" && deliveryAllowed ? (
        <div className="fulfilment-body">
          <div>
            <span className="eyebrow">Deliver to</span>
            <strong>
              {address.city}
              {address.pincode ? ` ${address.pincode}` : ""}
            </strong>
            <p className="fulfilment-note">
              {promise.status === "loading"
                ? "Checking delivery�?�"
                : promise.status === "error"
                  ? "Delivery check unavailable. Confirm at checkout."
                  : promise.serviceable
                    ? `Estimated in ${promise.etaDays} days A� simulated staging promise`
                    : "Delivery is not available for this pincode."}
            </p>
          </div>
          <button
            type="button"
            className="text-button"
            onClick={() => window.dispatchEvent(new Event("bazarbee:open-address"))}
          >
            Change
          </button>
        </div>
      ) : (
        <div className="fulfilment-body">
          <div>
            <span className="eyebrow">Pickup point</span>
            {pickup.status === "loading" ? (
              <p className="fulfilment-note">Checking pickup for {address.pincode}�?�</p>
            ) : pickup.status === "ready" && pickup.available && pickup.point ? (
              <>
                <strong>{pickup.point.name || address.city}</strong>
                <p className="fulfilment-note">
                  {pickup.point.city}, {pickup.point.state} {pickup.point.pincode} A�{" "}
                  {pickup.point.hours}. The seller shares the exact street address after
                  order confirmation. Pay cash or UPI at pickup.
                </p>
              </>
            ) : pickup.status === "error" ? (
              <p className="fulfilment-note">
                Pickup check unavailable. Confirm at checkout or choose delivery.
              </p>
            ) : (
              <p className="fulfilment-note" data-testid="pickup-unavailable-reason">
                {pickup.status === "ready" && pickup.message
                  ? pickup.message
                  : `Pickup is not available for ${address.pincode || "this pincode"}.`}
              </p>
            )}
          </div>
          <button
            type="button"
            className="text-button"
            onClick={() => window.dispatchEvent(new Event("bazarbee:open-address"))}
          >
            Change
          </button>
        </div>
      )}
    </div>
  );
}
