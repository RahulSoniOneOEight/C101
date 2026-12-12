import { NextResponse } from "next/server";
import { ExperienceApiError, checkPickupAvailability } from "@/lib/experience-api";

const PINCODE = /^\d{6}$/;

/**
 * Product-page pickup availability. Public, read-only and never fatal: an
 * unknown SKU/pincode simply reports `available: false`.
 */
export async function GET(request: Request) {
  const url = new URL(request.url);
  const pincode = (url.searchParams.get("pincode") ?? "").trim();
  const sku = (url.searchParams.get("sku") ?? "").trim() || null;
  const sellerId = (url.searchParams.get("seller") ?? "").trim() || null;
  if (!PINCODE.test(pincode)) {
    return NextResponse.json({ error: "Enter a six-digit pincode." }, { status: 400 });
  }
  if (!sku && !sellerId) {
    return NextResponse.json({ error: "A SKU is required." }, { status: 400 });
  }
  try {
    const result = await checkPickupAvailability({ sku, pincode, sellerId });
    if (!result) {
      return NextResponse.json(
        { available: false, reason: "unavailable" },
        { headers: { "cache-control": "no-store" } },
      );
    }
    return NextResponse.json(result, { headers: { "cache-control": "no-store" } });
  } catch (error) {
    if (error instanceof ExperienceApiError && error.status === 400) {
      return NextResponse.json({ error: error.message }, { status: 400 });
    }
    return NextResponse.json(
      { available: false, reason: "unavailable" },
      { headers: { "cache-control": "no-store" } },
    );
  }
}
