"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { formatMoney } from "@/lib/money";
import { useCart } from "@/lib/cart";
import { deliveryChangeEventName, readDeliveryAddress } from "@/lib/delivery";
import { readPromoCode, writePromoCode } from "@/lib/promo-code";
import type { CartQuote } from "@/lib/experience-api";
import {
  fulfilmentStatusMessage,
  type FulfilmentMethod,
} from "@/lib/fulfilment";
import { ProductImage } from "../components/product-image";

type State =
  | { status: "idle" }
  | { status: "busy" }
  | { status: "error"; message: string; signedOut?: boolean }
  | {
      status: "done";
      orderGroupId: string;
      orderNumber: string | null;
      orderType: string;
      totalMinor: number | null;
      paymentKind: "prepaid" | "cod" | "pickup";
      pickupSeller: string | null;
      pickupPoint: {
        name: string | null;
        city: string;
        state: string;
        postalCode: string;
        hours: string;
      } | null;
    };

type QuoteState =
  | { status: "idle" }
  | { status: "loading" }
  | { status: "error"; message: string }
  | { status: "ready"; data: CartQuote };

function CheckoutSteps({ current }: { current: 1 | 2 | 3 }) {
  const steps = ["Cart", "Details & payment", "Confirmation"] as const;
  return (
    <div className="checkout-steps" aria-label="Checkout progress">
      {steps.map((label, index) => {
        const step = (index + 1) as 1 | 2 | 3;
        const className =
          step === current
            ? "checkout-step current"
            : step < current
              ? "checkout-step done"
              : "checkout-step";
        return (
          <span className={className} key={label} aria-current={step === current ? "step" : undefined}>
            {step} · {label}
          </span>
        );
      })}
    </div>
  );
}

declare global {
  interface Window {
    Razorpay?: new (options: Record<string, unknown>) => { open: () => void };
  }
}

function loadRazorpay(): Promise<void> {
  if (typeof window === "undefined") return Promise.reject(new Error("Browser required."));
  if (window.Razorpay) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const script = document.createElement("script");
    script.src = "https://checkout.razorpay.com/v1/checkout.js";
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => reject(new Error("Razorpay Checkout could not be loaded."));
    document.body.appendChild(script);
  });
}

export function CheckoutForm({
  defaultEmail,
  signedIn,
  paymentMode,
}: {
  defaultEmail: string;
  signedIn: boolean;
  paymentMode: "simulated" | "provider" | "cod";
}) {
  const { items, ready, subtotalMinor, currency, clear } = useCart();
  const idempotencyKeyRef = useRef("");
  const razorpayPollRef = useRef<number | null>(null);
  const codSubmittingRef = useRef(false);
  const codIdempotencyKeyRef = useRef("");
  const cartChannels = new Set(items.map((item) => item.channel ?? "b2c"));
  const cartChannel =
    cartChannels.size === 1 ? (Array.from(cartChannels)[0] as "b2c" | "b2b") : null;
  const [state, setState] = useState<State>({ status: "idle" });
  const [paymentMethod, setPaymentMethod] = useState<"razorpay" | "cod">(
    paymentMode === "cod" ? "cod" : "razorpay",
  );
  const [fulfilment, setFulfilment] = useState<"delivery" | "pickup">("delivery");
  const [unavailableModes, setUnavailableModes] = useState<{
    delivery?: string;
    pickup?: string;
  }>({});
  const unavailableModesRef = useRef<{ delivery?: string; pickup?: string }>({});
  const [modeNotice, setModeNotice] = useState<string | null>(null);
  const [postalCode, setPostalCode] = useState("302001");
  const [city, setCity] = useState("Jaipur");
  const [quote, setQuote] = useState<QuoteState>({ status: "idle" });
  const quoteReady = quote.status === "ready";
  // Fail closed: COD/pay-at-pickup stays unavailable until a fresh quote explicitly allows it.
  const codAllowed = quoteReady && quote.data.cod_allowed === true;
  const quoteCodBlocked = quoteReady && quote.data.cod_allowed !== true;
  const [promoDraft, setPromoDraft] = useState("");
  const [appliedPromo, setAppliedPromo] = useState("");
  const [promoError, setPromoError] = useState("");
  const linesKey = items.map((item) => `${item.offerId}:${item.quantity}`).join("|");
  const sellerNames = [
    ...new Set(items.map((item) => item.seller.trim()).filter(Boolean)),
  ];
  const pickupSeller = sellerNames[0] ?? items[0]?.seller ?? "the seller";

  useEffect(() => {
    return () => {
      if (razorpayPollRef.current !== null) {
        window.clearInterval(razorpayPollRef.current);
      }
    };
  }, []);

  // The home delivery selector is the source of truth for this browser. It pre-fills the quote
  // postcode and the city field, while the customer still enters the street address.
  useEffect(() => {
    const sync = () => {
      const saved = readDeliveryAddress();
      setPostalCode(saved.pincode);
      setCity(saved.city);
    };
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
    const saved = readPromoCode();
    if (saved) setAppliedPromo(saved);
  }, []);

  // A new basket starts with a clean fulfilment-availability slate, and the old
  // quote is discarded immediately so COD/pickup cannot stay enabled from a stale
  // quote during the debounce window before the next quote arrives.
  useEffect(() => {
    unavailableModesRef.current = {};
    setUnavailableModes({});
    setModeNotice(null);
    setQuote({ status: "idle" });
  }, [linesKey]);

  // Load an authoritative quote (subtotal, automatic discount, delivery, total) from the API.
  useEffect(() => {
    if (!ready || items.length === 0 || !cartChannel) return;
    // Keep the last valid quote while a six-digit postal code is being typed.
    if (!/^\d{6}$/.test(postalCode)) return;
    const controller = new AbortController();
    const timer = window.setTimeout(async () => {
      setQuote({ status: "loading" });
      try {
        const response = await fetch("/api/cart/quote", {
          method: "POST",
          headers: { "content-type": "application/json" },
          signal: controller.signal,
          body: JSON.stringify({
            lines: items.map((item) => ({
              offerId: item.offerId,
              quantity: item.quantity,
              channel: item.channel ?? "b2c",
            })),
            postalCode,
            promoCode: appliedPromo || undefined,
            channel: cartChannel,
            fulfilment,
          }),
        });
        const data = (await response.json()) as CartQuote & {
          error?: string;
          code?: string | null;
        };
        if (!response.ok) {
          const failure = new Error(data.error ?? "Could not calculate the order total.") as Error & {
            status?: number;
            code?: string | null;
          };
          failure.status = response.status;
          failure.code = data.code ?? null;
          throw failure;
        }
        setQuote({ status: "ready", data });
      } catch (error) {
        if ((error as Error).name === "AbortError") return;
        const message = (error as Error).message;
        const status = (error as Error & { status?: number }).status;
        const code = (error as Error & { code?: string | null }).code ?? null;
        const currentMode: FulfilmentMethod = fulfilment;
        const otherMode: FulfilmentMethod =
          currentMode === "delivery" ? "pickup" : "delivery";
        const blockedMode: FulfilmentMethod | null =
          code === "delivery-not-eligible"
            ? "delivery"
            : code === "pickup-not-eligible"
              ? "pickup"
              : status === 400 && /pickup-only/i.test(message)
                ? "delivery"
                : status === 400 && /delivery-only/i.test(message)
                  ? "pickup"
                  : null;
        if (
          appliedPromo &&
          status === 400 &&
          blockedMode === null
        ) {
          // The server rejected the code and kept the existing offer. Surface the reason and
          // re-quote without the rejected code. A transport/service failure must not be blamed
          // on the code, so only a 400 rejection clears it.
          setPromoError(message);
          writePromoCode("");
          setAppliedPromo("");
          setQuote({ status: "loading" });
          return;
        }
        if (blockedMode) {
          const nextUnavailable = {
            ...unavailableModesRef.current,
            [blockedMode]: message,
          };
          unavailableModesRef.current = nextUnavailable;
          setUnavailableModes(nextUnavailable);
          // One mode per cart: show the sole permitted mode automatically when
          // the other mode is rejected for the basket's products.
          if (blockedMode === currentMode && !nextUnavailable[otherMode]) {
            setFulfilment(otherMode);
            setModeNotice(
              `${blockedMode === "delivery" ? "Delivery" : "Pickup"} is not available for this cart. Showing ${otherMode} instead.`,
            );
            return;
          }
        }
        setQuote({ status: "error", message });
      }
    }, 450);
    return () => {
      window.clearTimeout(timer);
      controller.abort();
    };
  }, [items, linesKey, postalCode, ready, appliedPromo, cartChannel, fulfilment]);

  useEffect(() => {
    if (!cartChannel) setQuote({ status: "idle" });
  }, [cartChannel]);

  // If a ready quote reports that a cart line disallows COD, keep the buyer on
  // prepaid instead of COD. Loading/error states do not reset the choice; the
  // COD option and submit stay gated fail-closed until a quote allows it again.
  useEffect(() => {
    if (quoteCodBlocked && paymentMethod === "cod") setPaymentMethod("razorpay");
  }, [quoteCodBlocked, paymentMethod]);

  const quoted = quote.status === "ready" ? quote.data : null;
  const singleSeller =
    typeof quoted?.sellerCount === "number"
      ? quoted.sellerCount <= 1
      : sellerNames.length <= 1;
  const deliveryStatus = quoted?.fulfilment?.delivery ?? null;
  const pickupStatus = quoted?.fulfilment?.pickup ?? null;
  const deliveryBlockedMessage =
    (deliveryStatus && !deliveryStatus.eligible
      ? fulfilmentStatusMessage("delivery", deliveryStatus)
      : null) ??
    unavailableModes.delivery ??
    null;
  const pickupBlockedServerMessage =
    pickupStatus && pickupStatus.status === "ineligible"
      ? fulfilmentStatusMessage("pickup", pickupStatus)
      : null;
  const pickupBlockedMessage =
    pickupBlockedServerMessage ??
    unavailableModes.pickup ??
    (quoteCodBlocked
      ? "Cash or UPI at pickup is not available for a product in this cart."
      : null);
  const quotedDeliveryEligible = quoted
    ? deliveryStatus
      ? deliveryStatus.eligible
      : quoted.deliveryEligible !== false
    : null;
  const quotedPickupEligible = quoted
    ? pickupStatus
      ? pickupStatus.eligible || pickupStatus.status === "requires_pincode"
      : Boolean(quoted.pickupEligible)
    : null;
  const deliveryAvailable =
    quotedDeliveryEligible !== false && !unavailableModes.delivery;
  const pickupPaymentAvailable = paymentMode !== "simulated";
  const pickupAvailable =
    pickupPaymentAvailable &&
    codAllowed &&
    !unavailableModes.pickup &&
    (quoted ? quotedPickupEligible === true : singleSeller);
  const summarySubtotal = quoted?.subtotal ?? subtotalMinor;
  const summaryCurrency = quoted?.currency ?? currency;
  const autoPromotion =
    quoted?.autoOffer ??
    quoted?.promotions?.find((promotion) => promotion.isAutomatic) ??
    null;
  const selectedPromotion =
    quoted?.promotions?.find((promotion) => !promotion.isAutomatic) ?? null;
  const applyingPromo = quote.status === "loading" && Boolean(appliedPromo);

  function applyPromo(event?: React.FormEvent<HTMLFormElement>) {
    event?.preventDefault();
    const code = promoDraft.trim().toUpperCase();
    if (!code) return;
    setPromoError("");
    setAppliedPromo(code);
    writePromoCode(code);
    setPromoDraft("");
  }

  function clearPromo() {
    setPromoError("");
    setAppliedPromo("");
    writePromoCode("");
    setPromoDraft("");
  }

  function finishOrder(
    data: {
      error?: string;
      type?: string;
      order_group?: { id: string };
      order_number?: string | null;
      total_minor?: number | null;
      payment?: { payment_mode?: string; payment_method?: string; test_data?: boolean };
    },
    mode: "delivery" | "pickup" = "delivery",
  ) {
    const provider = data.payment?.payment_mode === "provider";
    const cod = data.payment?.payment_mode === "cod";
    const simulated = data.payment?.payment_mode === "simulated";
    const pickup = cod && mode === "pickup";
    if (
      data.type !== "order_group" ||
      !data.order_group?.id ||
      (!provider && !cod && !simulated) ||
      (simulated && data.payment?.test_data !== true)
    ) {
      setState({
        status: "error",
        message: "Server did not return a canonical order.",
      });
      return;
    }
    clear();
    setState({
      status: "done",
      orderGroupId: data.order_group.id,
      orderNumber: data.order_number ?? null,
      orderType: data.type,
      totalMinor: data.total_minor ?? quoted?.total ?? null,
      paymentKind: pickup ? "pickup" : cod ? "cod" : "prepaid",
      pickupSeller: pickup ? pickupSeller : null,
      pickupPoint:
        pickup && quoted?.pickup
          ? {
              name: quoted.pickup.pointName,
              city: quoted.pickup.city,
              state: quoted.pickup.state,
              postalCode: quoted.pickup.postalCode,
              hours: quoted.pickup.hours,
            }
          : null,
    });
  }

  async function startRazorpayPayment(form: FormData) {
    setState({ status: "busy" });
    try {
      const lines = items.map((item) => ({
        offerId: item.offerId,
        quantity: item.quantity,
        channel: item.channel ?? "b2c",
      }));
      const startResponse = await fetch("/api/checkout/razorpay", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({
          action: "start",
          lines,
          email: form.get("email"),
          mobile: form.get("mobile"),
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          address1: form.get("address1"),
          city: form.get("city"),
          postalCode: form.get("postalCode"),
          promoCode: appliedPromo || undefined,
          channel: cartChannel,
        }),
      });
      const start = (await startResponse.json()) as {
        error?: string;
        cart_id?: string;
        payment_collection_id?: string;
        payment_session_id?: string;
        razorpay_order_id?: string;
        razorpay_key_id?: string;
        amount_minor?: number;
        currency?: string;
        checkout_token?: string | null;
      };
      if (
        !startResponse.ok ||
        !start.cart_id ||
        !start.payment_collection_id ||
        !start.payment_session_id ||
        !start.razorpay_order_id ||
        !start.razorpay_key_id
      ) {
        throw new Error(start.error ?? "Razorpay checkout could not be started.");
      }
      await loadRazorpay();
      if (!window.Razorpay) throw new Error("Razorpay Checkout is unavailable.");
      const first = String(form.get("firstName") ?? "");
      const last = String(form.get("lastName") ?? "");
      const mobile = String(form.get("mobile") ?? "");
      const checkStatus = async (): Promise<boolean> => {
        const statusResponse = await fetch("/api/checkout/razorpay", {
          method: "POST",
          headers: { "content-type": "application/json" },
          body: JSON.stringify({
            action: "status",
            cartId: start.cart_id,
            paymentCollectionId: start.payment_collection_id,
            paymentSessionId: start.payment_session_id,
            checkoutToken: start.checkout_token,
          }),
        });
        if (!statusResponse.ok) return false;
        const status = (await statusResponse.json()) as {
          type?: string;
          order_group?: { id: string };
          order_number?: string | null;
          total_minor?: number | null;
          payment?: { payment_mode?: string; test_data?: boolean };
        };
        if (status.type !== "order_group") return false;
        if (razorpayPollRef.current !== null) {
          window.clearInterval(razorpayPollRef.current);
          razorpayPollRef.current = null;
        }
        finishOrder(status);
        return true;
      };
      const checkout = new window.Razorpay({
        key: start.razorpay_key_id,
        amount: start.amount_minor,
        currency: start.currency ?? "INR",
        name: "BazarBee",
        description: "BazarBee order payment",
        order_id: start.razorpay_order_id,
        prefill: {
          name: `${first} ${last}`.trim(),
          email: String(form.get("email") ?? ""),
          contact: mobile,
        },
        theme: { color: "#5b6ee1" },
        handler: async (response: {
          razorpay_payment_id?: string;
          razorpay_order_id?: string;
          razorpay_signature?: string;
        }) => {
          try {
            if (
              !response.razorpay_payment_id ||
              !response.razorpay_order_id ||
              !response.razorpay_signature
            ) {
              throw new Error("Razorpay did not return a complete payment result.");
            }
            const confirmResponse = await fetch("/api/checkout/razorpay", {
              method: "POST",
              headers: { "content-type": "application/json" },
              body: JSON.stringify({
                action: "confirm",
                cartId: start.cart_id,
                paymentCollectionId: start.payment_collection_id,
                paymentSessionId: start.payment_session_id,
                razorpayPaymentId: response.razorpay_payment_id,
                razorpayOrderId: response.razorpay_order_id,
                razorpaySignature: response.razorpay_signature,
                checkoutToken: start.checkout_token,
              }),
            });
            const confirmed = (await confirmResponse.json()) as {
              error?: string;
              type?: string;
              order_group?: { id: string };
              order_number?: string | null;
              total_minor?: number | null;
              payment?: { payment_mode?: string; test_data?: boolean };
            };
            if (!confirmResponse.ok) {
              throw new Error(confirmed.error ?? "Payment could not be confirmed.");
            }
            if (razorpayPollRef.current !== null) {
              window.clearInterval(razorpayPollRef.current);
              razorpayPollRef.current = null;
            }
            finishOrder(confirmed);
          } catch (error) {
            setState({ status: "error", message: (error as Error).message });
          }
        },
        modal: {
          ondismiss: async () => {
            if (razorpayPollRef.current !== null) {
              window.clearInterval(razorpayPollRef.current);
              razorpayPollRef.current = null;
            }
            try {
              if (await checkStatus()) return;
            } catch {
              // Fall through to the cancellation message.
            }
            setState({ status: "error", message: "Payment was cancelled." });
          },
        },
      });
      checkout.open();
      const startedAt = Date.now();
      razorpayPollRef.current = window.setInterval(() => {
        if (Date.now() - startedAt > 5 * 60 * 1000) {
          if (razorpayPollRef.current !== null) {
            window.clearInterval(razorpayPollRef.current);
            razorpayPollRef.current = null;
          }
          return;
        }
        void checkStatus().catch(() => undefined);
      }, 2500);
    } catch (error) {
      setState({ status: "error", message: (error as Error).message });
    }
  }

  async function placeCodOrder(form: FormData) {
    if (codSubmittingRef.current) return;
    codSubmittingRef.current = true;
    if (!codIdempotencyKeyRef.current) codIdempotencyKeyRef.current = crypto.randomUUID();
    setState({ status: "busy" });
    try {
      const res = await fetch("/api/checkout/cod", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          "idempotency-key": codIdempotencyKeyRef.current,
        },
        body: JSON.stringify({
          lines: items.map((item) => ({
            offerId: item.offerId,
            quantity: item.quantity,
            channel: item.channel ?? "b2c",
          })),
          email: form.get("email"),
          mobile: form.get("mobile"),
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          address1: form.get("address1"),
          city: form.get("city"),
          postalCode: form.get("postalCode"),
          promoCode: appliedPromo || undefined,
          channel: cartChannel,
          fulfilment,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        type?: string;
        order_group?: { id: string };
        order_number?: string | null;
        total_minor?: number | null;
        payment?: { payment_mode?: string; payment_method?: string; test_data?: boolean };
      };
      if (!res.ok) {
        setState({
          status: "error",
          message: data.error ?? `request failed (${res.status})`,
          signedOut: res.status === 401,
        });
        return;
      }
      finishOrder(data, fulfilment);
    } catch (error) {
      setState({ status: "error", message: (error as Error).message });
    } finally {
      codSubmittingRef.current = false;
    }
  }

  async function onSubmit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (items.length === 0) return;
    if (!cartChannel) {
      setState({
        status: "error",
        message:
          "Your cart mixes Shop and Trade items. Remove one channel before placing the order.",
      });
      return;
    }
    // Independent fail-closed guard: never submit a COD or pay-at-pickup order
    // unless the current ready quote explicitly allows COD for every cart line.
    const wantsCod =
      fulfilment === "pickup" ||
      paymentMode === "cod" ||
      (paymentMode === "provider" && paymentMethod === "cod");
    if (wantsCod && !codAllowed) {
      setState({
        status: "error",
        message: quoteReady
          ? "Cash on delivery is not available for a product in this cart. Choose Razorpay prepaid to continue."
          : "Cash on delivery availability could not be confirmed yet. Wait for the updated quote and try again.",
      });
      return;
    }
    const form = new FormData(event.currentTarget);
    if (!signedIn && !idempotencyKeyRef.current) {
      idempotencyKeyRef.current = crypto.randomUUID();
    }
    if (fulfilment === "pickup") {
      await placeCodOrder(form);
      return;
    }
    if (paymentMode === "cod") {
      await placeCodOrder(form);
      return;
    }
    if (paymentMode === "provider") {
      if (paymentMethod === "cod") {
        await placeCodOrder(form);
        return;
      }
      await startRazorpayPayment(form);
      return;
    }
    setState({ status: "busy" });
    try {
      const res = await fetch("/api/checkout", {
        method: "POST",
        headers: {
          "content-type": "application/json",
          ...(!signedIn ? { "idempotency-key": idempotencyKeyRef.current } : {}),
        },
        body: JSON.stringify({
          lines: items.map((item) => ({
            offerId: item.offerId,
            quantity: item.quantity,
            channel: item.channel ?? "b2c",
          })),
          email: form.get("email"),
          mobile: signedIn ? undefined : form.get("mobile"),
          firstName: form.get("firstName"),
          lastName: form.get("lastName"),
          address1: form.get("address1"),
          city: form.get("city"),
          postalCode: form.get("postalCode"),
          promoCode: appliedPromo || undefined,
          channel: cartChannel,
        }),
      });
      const data = (await res.json()) as {
        error?: string;
        type?: string;
        order_group?: { id: string };
        order_number?: string | null;
        total_minor?: number | null;
        payment?: { payment_mode?: string; test_data?: boolean };
      };
      if (!res.ok) {
        setState({
          status: "error",
          message: data.error ?? `request failed (${res.status})`,
          signedOut: res.status === 401,
        });
        return;
      }
      // Success is the server's canonical simulated order group — never assumed client-side.
      // Success is the server's canonical paid order — never assumed client-side.
      finishOrder(data);
    } catch (error) {
      setState({ status: "error", message: (error as Error).message });
    }
  }

  if (state.status === "done") {
    const pickupOrder = state.paymentKind === "pickup";
    const codOrder = state.paymentKind === "cod";
    const pickupPoint = state.pickupPoint;
    const pickupAddress = pickupPoint
      ? `${pickupPoint.city}, ${pickupPoint.state} ${pickupPoint.postalCode}`
      : "the seller's pickup point";
    const pickupPlace = pickupPoint?.name
      ? `${pickupPoint.name} · ${pickupAddress}`
      : pickupAddress;
    const pickupHours = pickupPoint?.hours ?? "10:00-19:00";
    return (
      <>
        <CheckoutSteps current={3} />
        <div className="checkout-success">
          <span className="success-mark" aria-hidden="true">✓</span>
        <span className="eyebrow">Order confirmed</span>
        <h1>
          {pickupOrder
            ? "Order confirmed — pay at pickup."
            : codOrder
              ? "Order confirmed — pay on delivery."
              : "Thanks — your order is in."}
        </h1>
        <p className="muted">
          {pickupOrder
            ? `Your order is confirmed for pickup from ${state.pickupSeller ?? "the seller"} at ${pickupPlace}. The exact pickup address will be shared after order confirmation. Collect between ${pickupHours} and pay by cash or UPI at pickup — no online payment was taken.`
            : codOrder
              ? `Your order is confirmed with cash on delivery. No online payment was taken; pay the seller when the order arrives.`
              : signedIn
                ? `The Experience API returned a canonical ${state.orderType.replaceAll(
                    "_",
                    " ",
                  )} with a ${paymentMode === "provider" ? "Razorpay" : paymentMode === "cod" ? "cash on delivery" : "simulated"} payment. Your owner-scoped tracking is available in Orders.`
                : `Your guest order is confirmed with a ${paymentMode === "provider" ? "Razorpay" : paymentMode === "cod" ? "cash on delivery" : "simulated"} payment. No sign-in account or password was created. Keep this reference for support; the mobile you entered is recorded for delivery.`}
        </p>
        <div className="order-reference">
          <span>Order reference</span>
          <code>{state.orderNumber ?? state.orderGroupId}</code>
        </div>
        <dl className="checkout-receipt">
          {state.totalMinor !== null ? (
            <div>
              <dt>Order total</dt>
              <dd>{formatMoney(state.totalMinor, summaryCurrency)}</dd>
            </div>
          ) : null}
          <div>
            <dt>Payment</dt>
            <dd>
              {pickupOrder
                ? "Cash or UPI at pickup"
                : codOrder
                  ? "Cash on delivery · pay the seller"
                  : paymentMode === "provider"
                    ? "Razorpay"
                    : "Simulated payment · test data"}
            </dd>
          </div>
          <div>
            <dt>{pickupOrder ? "Pickup" : "Delivery"}</dt>
            <dd>
              {pickupOrder
                ? `Pickup from ${state.pickupSeller ?? "the seller"} · ${pickupPlace} · ${pickupHours}`
                : "Standard · 3–5 business days"}
            </dd>
          </div>
          <div>
            <dt>Invoice</dt>
            <dd>
              {signedIn
                ? "GST invoice available in your account"
                : "GST invoice will be issued for this order"}
            </dd>
          </div>
        </dl>
        <div className="buy-actions">
          {signedIn ? (
            <Link className="button button-lg" href="/orders">
              View my orders
            </Link>
          ) : (
            <Link
              className="button button-lg"
              href={`/sign-in?next=${encodeURIComponent("/orders")}`}
            >
              Sign in to track orders
            </Link>
          )}
          <Link className="button button-ghost button-lg" href="/search">
            Continue shopping
          </Link>
        </div>
        </div>
      </>
    );
  }

  if (!ready) {
    return <p className="muted">Loading your cart…</p>;
  }

  if (items.length === 0) {
    return (
      <div className="empty-panel">
        <h1>Your cart is empty</h1>
        <p className="muted">Add a product before starting checkout.</p>
        <Link className="button" href="/search">
          Browse the catalogue
        </Link>
      </div>
    );
  }

  if (!signedIn && cartChannel === "b2b") {
    return (
      <div className="empty-panel">
        <h1>Trade checkout needs a sign-in</h1>
        <p className="muted">
          Guest checkout is available for Shop orders. Sign in with a trade-enabled account to
          place this quotation order.
        </p>
        <Link
          className="button"
          href={`/sign-in?next=${encodeURIComponent("/checkout")}`}
        >
          Sign in to continue
        </Link>
      </div>
    );
  }

  return (
    <>
      <CheckoutSteps current={2} />
      {!cartChannel ? (
        <div className="notice err" role="alert">
          Your cart mixes Shop and Trade items. Remove one channel before checkout.{" "}
          <Link href="/cart">Review cart</Link>
        </div>
      ) : null}
      <div className="checkout-layout">
      <form className="checkout-form" onSubmit={onSubmit}>
        <div className="checkout-block">
          <span className="eyebrow">Fulfilment</span>
          <h2>How would you like to get this order?</h2>
          <div className="payment-options" role="radiogroup" aria-label="Fulfilment method">
            <button
              type="button"
              role="radio"
              aria-checked={fulfilment === "delivery"}
              className={`payment-choice option${fulfilment === "delivery" ? " selected" : ""}`}
              onClick={() => {
                if (!deliveryAvailable) return;
                setFulfilment("delivery");
                setModeNotice(null);
              }}
              disabled={!deliveryAvailable}
            >
              <span className="payment-radio" aria-hidden="true">
                {fulfilment === "delivery" ? "●" : "○"}
              </span>
              <div>
                <strong>Delivery</strong>
                <p>
                  {deliveryAvailable
                    ? "Delivered to your address in 3–5 business days."
                    : (deliveryBlockedMessage ?? "Not available for items in this cart.")}
                </p>
              </div>
              {fulfilment === "delivery" ? <span className="status-pill">Selected</span> : null}
            </button>
            <button
              type="button"
              role="radio"
              aria-checked={fulfilment === "pickup"}
              className={`payment-choice option${fulfilment === "pickup" ? " selected" : ""}`}
              onClick={() => {
                if (!pickupAvailable) return;
                setFulfilment("pickup");
                setModeNotice(null);
              }}
              disabled={!pickupAvailable}
            >
              <span className="payment-radio" aria-hidden="true">
                {fulfilment === "pickup" ? "●" : "○"}
              </span>
              <div>
                <strong>Pickup from the seller</strong>
                <p>
                  {pickupAvailable
                    ? `Collect from ${pickupSeller}. Pay by cash or UPI at pickup.`
                    : (pickupBlockedMessage ??
                      (!pickupPaymentAvailable
                        ? "Pickup needs pay-at-pickup, which is enabled on the live store."
                        : !singleSeller
                          ? "Available when every item is from one seller."
                          : "Pickup is not available for this cart."))}
                </p>
              </div>
              {fulfilment === "pickup" ? <span className="status-pill">Selected</span> : null}
            </button>
          </div>
          {modeNotice ? (
            <p className="field-hint" role="status" data-testid="fulfilment-mode-notice">
              {modeNotice}
            </p>
          ) : null}
          {!deliveryAvailable && deliveryBlockedMessage ? (
            <p className="field-hint" data-testid="delivery-unavailable-reason">
              Delivery unavailable: {deliveryBlockedMessage}
            </p>
          ) : null}
          {!pickupAvailable && pickupBlockedMessage ? (
            <p className="field-hint" data-testid="pickup-unavailable-reason">
              Pickup unavailable: {pickupBlockedMessage}
            </p>
          ) : null}
          {!singleSeller && pickupAvailable ? (
            <p className="field-hint">
              Pickup is available only when every item in your cart is from one seller. Remove
              items from other sellers to use pickup.
            </p>
          ) : null}
          {singleSeller && paymentMode === "simulated" && !pickupBlockedMessage ? (
            <p className="field-hint">
              Pickup needs pay-at-pickup, which is enabled on the live store.
            </p>
          ) : null}
          {fulfilment === "pickup" ? (
            <div className="notice">
              <strong>
                {quoted?.pickup?.pointName
                  ? `Pickup from ${quoted.pickup.pointName}`
                  : `Pickup from ${pickupSeller}`}
              </strong>
              <p>
                {quoted?.pickup
                  ? `${quoted.pickup.pointName ? `${quoted.pickup.pointName} · ` : ""}${quoted.pickup.city}, ${quoted.pickup.state} ${quoted.pickup.postalCode} · ${quoted.pickup.hours}. ${quoted.pickup.addressNote}`
                  : quote.status === "loading"
                    ? `Checking pickup availability for ${postalCode}…`
                    : quote.status === "error"
                      ? `Pickup could not be confirmed for ${postalCode}: ${quote.message}`
                      : "The seller will share the exact pickup address after order confirmation."}{" "}
                Pay by cash or UPI when you collect.
              </p>
            </div>
          ) : null}
        </div>

        <div className="checkout-block">
          <span className="eyebrow">Contact</span>
          <h2>Where should we send the receipt?</h2>
          {!signedIn ? (
            <p className="muted">
              Guest checkout — no account needed. We will use this mobile for
              {fulfilment === "pickup" ? " pickup" : " delivery"} updates.
            </p>
          ) : null}
          <label>
            Email
            <input
              name="email"
              type="email"
              required
              defaultValue={defaultEmail}
              placeholder="you@example.com"
              autoComplete="email"
            />
          </label>
          {!signedIn ? (
            <label>
              Mobile number
              <input
                name="mobile"
                type="tel"
                required
                inputMode="tel"
                autoComplete="tel"
                placeholder="+91 98765 43210"
                maxLength={16}
              />
            </label>
          ) : null}
        </div>

        {fulfilment === "pickup" ? (
          <div className="checkout-block">
            <span className="eyebrow">Pickup contact</span>
            <h2>Who is collecting?</h2>
            <div className="form-grid">
              <label>
                First name
                <input name="firstName" required autoComplete="given-name" placeholder="Pilot" />
              </label>
              <label>
                Last name
                <input name="lastName" required autoComplete="family-name" placeholder="Buyer" />
              </label>
              <label className="form-span">
                Pickup pincode
                <input
                  name="postalCode"
                  required
                  inputMode="numeric"
                  pattern="\d{6}"
                  autoComplete="postal-code"
                  placeholder="327001"
                  value={postalCode}
                  onChange={(event) =>
                    setPostalCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                />
                <span className="field-hint">
                  Used to find the pickup point serving you. Change it to check another pincode.
                </span>
              </label>
            </div>
          </div>
        ) : (
          <div className="checkout-block">
            <span className="eyebrow">Delivery address</span>
            <h2>Where is this going?</h2>
            <div className="form-grid">
              <label>
                First name
                <input name="firstName" required autoComplete="given-name" placeholder="Pilot" />
              </label>
              <label>
                Last name
                <input name="lastName" required autoComplete="family-name" placeholder="Buyer" />
              </label>
              <label className="form-span">
                Address
                <input
                  name="address1"
                  required
                  autoComplete="address-line1"
                  placeholder="101 Test Yard"
                />
              </label>
              <label>
                City
                <input
                  name="city"
                  required
                  autoComplete="address-level2"
                  placeholder="Jaipur"
                  value={city}
                  onChange={(event) => setCity(event.target.value)}
                />
              </label>
              <label>
                Postal code
                <input
                  name="postalCode"
                  required
                  inputMode="numeric"
                  pattern="\d{6}"
                  autoComplete="postal-code"
                  placeholder="302001"
                  value={postalCode}
                  onChange={(event) =>
                    setPostalCode(event.target.value.replace(/\D/g, "").slice(0, 6))
                  }
                />
              </label>
            </div>
          </div>
        )}

        <div className="checkout-block">
          <span className="eyebrow">Offers &amp; promo codes</span>
          <h2>Save on this order</h2>
          <div className="promo-status">
            {selectedPromotion ? (
              <span className="promo-chip">
                <span>Applied code</span>
                <strong>{selectedPromotion.label}</strong>
                <small>{selectedPromotion.code}</small>
              </span>
            ) : autoPromotion ? (
              <span className="promo-chip auto">
                <span>Auto applied</span>
                <strong>{autoPromotion.label}</strong>
                <small>{autoPromotion.code}</small>
              </span>
            ) : (
              <span className="muted">No offer applied yet.</span>
            )}
          </div>
          <div className="promo-form">
            <label className="sr-only" htmlFor="promo-code">
              Promo code
            </label>
            <input
              id="promo-code"
              value={promoDraft}
              onChange={(event) => setPromoDraft(event.target.value.toUpperCase())}
              onKeyDown={(event) => {
                if (event.key === "Enter") {
                  event.preventDefault();
                  applyPromo();
                }
              }}
              placeholder="Enter promo code"
              autoComplete="off"
              maxLength={40}
            />
            <button
              className="button"
              type="button"
              disabled={applyingPromo || !promoDraft.trim()}
              onClick={() => applyPromo()}
            >
              {applyingPromo ? "Checking…" : "Apply"}
            </button>
          </div>
          {appliedPromo ? (
            <p className="promo-applied">
              {applyingPromo ? `Checking ${appliedPromo}…` : `Code ${appliedPromo} applied.`}{" "}
              <button type="button" className="text-button" onClick={clearPromo}>
                Use automatic offer
              </button>
            </p>
          ) : null}
          {promoError ? (
            <p className="promo-error" role="alert">
              {promoError}
            </p>
          ) : null}
          <p className="field-hint">
            The store applies the best automatic offer by default. Applying a code replaces it;
            only one offer applies at a time.
          </p>
        </div>

        <div className="checkout-block">
          <span className="eyebrow">Payment</span>
          <h2>
            {fulfilment === "pickup"
              ? "Pay at pickup"
              : paymentMode === "provider"
                ? "How would you like to pay?"
                : paymentMode === "cod"
                  ? "Cash on delivery"
                  : "Simulated prepaid payment"}
          </h2>
          <p className="muted">
            {fulfilment === "pickup"
              ? "Pay the seller by cash or UPI when you collect the order. No online payment is taken."
              : paymentMode === "provider"
                ? "Pay online now with Razorpay, or choose cash on delivery and pay the seller when the order arrives."
                : paymentMode === "cod"
                  ? "Pay the seller in cash when the order arrives. No online payment is taken."
                  : "This staging pilot records a simulated payment only. No card is charged and no money moves."}
          </p>
          {fulfilment === "pickup" ? (
            <div className="payment-choice">
              <span className="payment-radio" aria-hidden="true">●</span>
              <div>
                <strong>Cash or UPI at pickup</strong>
                <p>Pay the seller when you collect. No online payment is taken.</p>
              </div>
              <span className="status-pill">Selected</span>
            </div>
          ) : paymentMode === "provider" ? (
            <div className="payment-options" role="radiogroup" aria-label="Payment method">
              <button
                type="button"
                role="radio"
                aria-checked={paymentMethod === "razorpay"}
                className={`payment-choice option${paymentMethod === "razorpay" ? " selected" : ""}`}
                onClick={() => setPaymentMethod("razorpay")}
              >
                <span className="payment-radio" aria-hidden="true">
                  {paymentMethod === "razorpay" ? "●" : "○"}
                </span>
                <div>
                  <strong>Razorpay prepaid</strong>
                  <p>UPI, cards, net banking and wallets</p>
                </div>
                {paymentMethod === "razorpay" ? (
                  <span className="status-pill">Selected</span>
                ) : null}
              </button>
              {codAllowed ? (
                <button
                  type="button"
                  role="radio"
                  aria-checked={paymentMethod === "cod"}
                  className={`payment-choice option${paymentMethod === "cod" ? " selected" : ""}`}
                  onClick={() => setPaymentMethod("cod")}
                >
                  <span className="payment-radio" aria-hidden="true">
                    {paymentMethod === "cod" ? "●" : "○"}
                  </span>
                  <div>
                    <strong>Cash on delivery</strong>
                    <p>Pay the seller in cash when the order arrives. No online payment is taken.</p>
                  </div>
                  {paymentMethod === "cod" ? <span className="status-pill">Selected</span> : null}
                </button>
              ) : null}
            </div>
          ) : paymentMode === "cod" ? (
            codAllowed ? (
              <div className="payment-choice">
                <span className="payment-radio" aria-hidden="true">●</span>
                <div>
                  <strong>Cash on delivery</strong>
                  <p>Pay the seller in cash when the order arrives. No online payment is taken.</p>
                </div>
                <span className="status-pill">Selected</span>
              </div>
            ) : quote.status === "loading" || quote.status === "idle" ? (
              <p className="field-hint">Checking cash-on-delivery availability…</p>
            ) : (
              <p className="field-hint" role="alert" data-testid="cod-unavailable-reason">
                Cash on delivery is not available for a product in this cart.
              </p>
            )
          ) : (
            <div className="payment-choice">
              <span className="payment-radio" aria-hidden="true">●</span>
              <div>
                <strong>Simulated prepaid</strong>
                <p>Server-verified test payment · no production effect</p>
              </div>
              <span className="status-pill">Selected</span>
            </div>
          )}
        </div>

        {fulfilment === "delivery" &&
        paymentMode === "provider" &&
        quoteReady &&
        !codAllowed ? (
          <p className="field-hint" data-testid="cod-unavailable-reason">
            Cash on delivery is not available for a product in this cart. Pay online with
            Razorpay instead.
          </p>
        ) : null}
        {fulfilment === "delivery" &&
        paymentMode === "provider" &&
        quote.status === "error" ? (
          <p className="field-hint" data-testid="cod-unavailable-reason">
            Cash on delivery availability could not be confirmed. Pay online with Razorpay
            instead.
          </p>
        ) : null}
        {state.status === "error" ? (
          <div className="notice err" role="alert">
            Checkout failed: {state.message}{" "}
            {state.signedOut ? <Link href="/sign-in?next=%2Fcheckout">Sign in again</Link> : null}
          </div>
        ) : null}

        <button
          className="button button-lg button-block"
          type="submit"
          disabled={
            state.status === "busy" ||
            !cartChannel ||
            (fulfilment === "pickup" && !pickupAvailable) ||
            (fulfilment === "delivery" && !deliveryAvailable) ||
            (fulfilment === "delivery" && !codAllowed && (paymentMode === "cod" || paymentMethod === "cod")) ||
            (!pickupAvailable && !deliveryAvailable)
          }
        >
          {state.status === "busy"
            ? fulfilment === "pickup"
              ? "Placing your pickup order…"
              : paymentMode === "provider" && paymentMethod === "razorpay"
                ? "Opening Razorpay…"
                : "Placing your order…"
            : quoted
              ? fulfilment === "pickup"
                ? `Place pickup order — ${formatMoney(quoted.total, summaryCurrency)}`
                : paymentMode === "provider" && paymentMethod === "razorpay"
                  ? `Pay ${formatMoney(quoted.total, summaryCurrency)} with Razorpay`
                  : (paymentMode === "provider" && paymentMethod === "cod") || paymentMode === "cod"
                    ? `Place COD order — ${formatMoney(quoted.total, summaryCurrency)}`
                    : `Place order — ${formatMoney(quoted.total, summaryCurrency)}`
              : "Place order"}
        </button>
        <p className="field-hint checkout-terms">
          {fulfilment === "pickup"
            ? "By placing the order you confirm the pickup contact details. Pay cash or UPI at collection; prices are re-checked server-side."
            : paymentMode === "simulated"
              ? "By placing the order you confirm this is a staging test. Prices are composed by the shared Experience API and re-checked server-side."
              : "By placing the order you confirm your delivery details. Prices are re-checked server-side before the order is created."}
        </p>
      </form>

      <aside className="checkout-summary">
        <h2>Order summary</h2>
        <div className="checkout-lines">
          {items.map((item) => (
            <div className="checkout-line" key={item.offerId}>
              <div className="checkout-line-media">
                <ProductImage src={item.image} alt={item.title} />
                <span className="checkout-qty">{item.quantity}</span>
              </div>
              <div>
                <strong>{item.title}</strong>
                <p className="muted">
                  {item.seller}
                  {item.sku ? ` · ${item.sku}` : ""}
                </p>
              </div>
              <span className="checkout-line-total">
                {formatMoney(item.priceMinor * item.quantity, item.currency)}
              </span>
            </div>
          ))}
        </div>
        <dl className="cart-summary-list">
          <div>
            <dt>Subtotal</dt>
            <dd>{formatMoney(summarySubtotal, summaryCurrency)}</dd>
          </div>
          {quoted && (quoted.itemDiscount ?? quoted.discount) > 0 ? (
            <div className="discount-row">
              <dt>{selectedPromotion ? `Promo ${selectedPromotion.code}` : "Automatic offer"}</dt>
              <dd>
                − {formatMoney(quoted.itemDiscount ?? quoted.discount, summaryCurrency)}
              </dd>
            </div>
          ) : null}
          <div>
            <dt>{fulfilment === "pickup" ? "Pickup" : "Standard delivery"}</dt>
            <dd>
              {fulfilment === "pickup"
                ? "Free"
                : quoted
                  ? quoted.shipping === 0
                    ? "Free"
                    : formatMoney(quoted.shipping, summaryCurrency)
                  : quote.status === "error"
                    ? "At confirmation"
                    : "Calculating…"}
            </dd>
          </div>
          <div className="total-row">
            <dt>Total</dt>
            <dd>
              {quoted
                ? formatMoney(quoted.total, summaryCurrency)
                : formatMoney(summarySubtotal, summaryCurrency)}
            </dd>
          </div>
        </dl>
        {quote.status === "loading" ? (
          <p className="field-hint">
            {fulfilment === "pickup"
              ? "Calculating the pickup total…"
              : `Recalculating delivery for ${postalCode || "your address"}…`}
          </p>
        ) : null}
        {quote.status === "error" ? (
          <p className="field-hint">
            {fulfilment === "pickup"
              ? "Pickup and discounts will be confirmed when you place the order."
              : "Delivery and discounts will be confirmed when you place the order."}
          </p>
        ) : null}
        <Link className="text-button" href="/cart">
          ← Edit cart
        </Link>
      </aside>
      </div>
    </>
  );
}
