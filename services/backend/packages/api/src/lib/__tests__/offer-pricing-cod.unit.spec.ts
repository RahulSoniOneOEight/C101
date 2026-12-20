jest.mock("@mercurjs/core/workflows", () => {
  const run = jest.fn().mockResolvedValue({});
  return { updateOffersWorkflow: jest.fn(() => ({ run })) };
});

import { ContainerRegistrationKeys } from "@medusajs/framework/utils";
import { updateOffersWorkflow } from "@mercurjs/core/workflows";
import { updateOfferCodAllowed } from "../offer-pricing";

function scopeWithOffer(metadata: Record<string, unknown>) {
  const graph = jest.fn().mockResolvedValue({
    data: [
      {
        id: "offer_1",
        seller_id: "sel_1",
        product_id: "prod_1",
        variant_id: "variant_1",
        sku: "SKU-1",
        metadata,
        // Deliberately no prices: COD-only updates must not resubmit/require prices.
        prices: [],
      },
    ],
  });
  return {
    scope: {
      resolve: (key: string) => {
        if (key !== ContainerRegistrationKeys.QUERY) {
          throw new Error(`Unexpected resolve: ${key}`);
        }
        return { graph };
      },
    } as never,
  };
}

describe("updateOfferCodAllowed", () => {
  it("updates offer metadata only, even when the offer has no prices", async () => {
    const { scope } = scopeWithOffer({ list_price_minor: 5000, cod_allowed: true });
    await updateOfferCodAllowed(scope, "offer_1", false);
    const workflowMock = updateOffersWorkflow as unknown as jest.Mock;
    expect(workflowMock).toHaveBeenCalledWith(scope);
    const run = workflowMock.mock.results[0].value.run as jest.Mock;
    expect(run).toHaveBeenCalledTimes(1);
    const input = run.mock.calls[0][0] as {
      input: { offers: Array<Record<string, unknown>> };
    };
    expect(input.input.offers).toEqual([
      {
        id: "offer_1",
        metadata: { list_price_minor: 5000, cod_allowed: false },
      },
    ]);
    expect(input.input.offers[0]).not.toHaveProperty("prices");
  });
});
