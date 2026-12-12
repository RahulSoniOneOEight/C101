"use client";

import { useEffect, useState } from "react";
import {
  DEFAULT_DELIVERY,
  deliveryChangeEventName,
  readDeliveryAddress,
  type DeliveryAddress,
} from "@/lib/delivery";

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
  | { status: "ready"; available: boolean; point: PickupPointView | null }
  | { status: "error" };

export function ProductFulfilment({
  sku,
  sellerId,
}: {
  sku?: string | null;
  sellerId?: string | null;
} = {}) {
  const [address, setAddress] = useState<DeliveryAddress>(DEFAULT_DELIVERY);
  const [mode, setMode] = useState<Mode>("delivery");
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

  useEffect(() => {
    if (mode !== "delivery") return;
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
  }, [address.pincode, mode]);

  // Pickup coverage is resolved against the buyer's pincode, so it only runs
  // when the pickup tab is open. A failure never blocks the product page.
  useEffect(() => {
    if (mode !== "pickup") return;
    if (!sku && !sellerId) {
      setPickup({ status: "ready", available: false, point: null });
      return;
    }
    if (!/^\d{6}$/.test(address.pincode)) {
      setPickup({ status: "ready", available: false, point: null });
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
          point?: {
            name?: string;
            city?: string;
            state?: string;
            pincode?: string;
            hours?: string;
          } | null;
          error?: string;
        };
        if (!response.ok) throw new Error(data.error ?? "Pickup could not be checked.");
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
        });
      })
      .catch((error) => {
        if ((error as Error).name === "AbortError") return;
        setPickup({ status: "error" });
      });
    return () => controller.abort();
  }, [address.pincode, mode, sku, sellerId]);

  return (
    <div className="fulfilment-card">
      <div className="fulfilment-tabs" role="tablist" aria-label="Fulfilment method">
        <button
          type="button"
          role="tab"
          aria-selected={mode === "delivery"}
          className={mode === "delivery" ? "fulfilment-tab active" : "fulfilment-tab"}
          onClick={() => setMode("delivery")}
        >
          Delivery
        </button>
        <button
          type="button"
          role="tab"
          aria-selected={mode === "pickup"}
          className={mode === "pickup" ? "fulfilment-tab active" : "fulfilment-tab"}
          onClick={() => setMode("pickup")}
        >
          Pickup
        </button>
      </div>

      {mode === "delivery" ? (
        <div className="fulfilment-body">
          <div>
            <span className="eyebrow">Deliver to</span>
            <strong>
              {address.city}
              {address.pincode ? ` ${address.pincode}` : ""}
            </strong>
            <p className="fulfilment-note">
              {promise.status === "loading"
                ? "Checking delivery…"
                : promise.status === "error"
                  ? "Delivery check unavailable. Confirm at checkout."
                  : promise.serviceable
                    ? `Estimated in ${promise.etaDays} days · simulated staging promise`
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
              <p className="fulfilment-note">Checking pickup for {address.pincode}…</p>
            ) : pickup.status === "ready" && pickup.available && pickup.point ? (
              <>
                <strong>{pickup.point.name || address.city}</strong>
                <p className="fulfilment-note">
                  {pickup.point.city}, {pickup.point.state} {pickup.point.pincode} ·{" "}
                  {pickup.point.hours}. The seller shares the exact street address after
                  order confirmation.
                </p>
              </>
            ) : (
              <p className="fulfilment-note">
                Pickup is not available for {address.pincode || "this pincode"}. Choose delivery
                or change your pincode.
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
