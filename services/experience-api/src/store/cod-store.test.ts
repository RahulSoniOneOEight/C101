import { describe, expect, it } from "bun:test";
import { defaultCodPolicy } from "./cod-store.js";

describe("defaultCodPolicy", () => {
  it("enables COD by default for a seller without an explicit policy row", () => {
    const policy = defaultCodPolicy("sel_new");
    expect(policy.seller_id).toBe("sel_new");
    expect(policy.enabled).toBe(true);
    expect(policy.pincodes).toEqual([]);
    expect(policy.blocked_category_ids).toEqual([]);
    expect(policy.max_order_minor).toBeNull();
    expect(policy.buyer_daily_cap_minor).toBeNull();
    expect(policy.seller_daily_cap_minor).toBeNull();
    expect(policy.cod_fee_minor).toBe(0);
    expect(policy.commission_bps).toBe(300);
  });
});
