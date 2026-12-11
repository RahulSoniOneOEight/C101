import { NextResponse } from "next/server";
import { experienceApiBase } from "@/lib/experience-api";

export const dynamic = "force-dynamic";

/**
 * Browser proxy for the server-ranked cart related-deals contract.
 *
 * The web cart is browser-local; this route forwards the line context
 * (`product_id`, `offer_id`, `cart_size`, `exclude`) to the experience API,
 * which owns the catalogue and the savings calculation.
 */
export async function GET(
  request: Request,
  context: { params: Promise<{ lineId: string }> },
) {
  const { lineId } = await context.params;
  const incoming = new URL(request.url);
  const target = new URL(
    `${experienceApiBase()}/v1/cart/lines/${encodeURIComponent(lineId)}/related-deals`,
  );
  incoming.searchParams.forEach((value, key) => {
    target.searchParams.set(key, value);
  });
  try {
    const response = await fetch(target, {
      cache: "no-store",
      headers: { accept: "application/json" },
    });
    const body = await response.text();
    return new NextResponse(body, {
      status: response.status,
      headers: {
        "content-type":
          response.headers.get("content-type") ?? "application/json",
      },
    });
  } catch {
    return NextResponse.json(
      { title: "Catalogue unavailable" },
      { status: 502 },
    );
  }
}
