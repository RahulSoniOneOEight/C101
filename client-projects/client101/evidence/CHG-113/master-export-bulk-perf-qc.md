# CHG-113 — Download master export speed-up QC

Date: 2026-12-15 · Lane B · Status: implemented locally, not deployed.

## Why it was slow

`buildProductMasterCsv` called `loadStudioProduct(scope, "admin", null, id)` for every product
(102 calls, concurrency 6). Each call:

- runs ~8 sequential Medusa graph queries (product, attributes, variants, offers, sellers, channels, activity);
- calls `loadCommercialVisibility(productId)`, which makes **one HTTP request to the Experience API
  `/v1/internal/catalogue/readiness` per product** (102 HTTP calls total);
- then the exporter ran `loadOfferPricing` + `loadB2bPricing` per offer (2 more queries × 102).

Measured live endpoint time before: **9,251 ms** for 102 rows / 35 columns.

## What changed (`product-master-export.ts`)

- Bulk loader with 8 parallel set-based queries: products (with categories/tags/sales channels/
  attribute values), product attributes, variants, offers (with B2C prices), sellers, stock maps
  (inventory items + levels), B2B price lists (with prices).
- Batched readiness: up to 50 product ids per internal readiness request, 3 concurrent calls for
  102 products (endpoint slices at 50).
- Pure `buildMasterRows(data)` for the row/status logic (same columns, formats, row sort, blocker
  logic and status columns).
- No UI or import-route changes; the export endpoint and CSV shape are unchanged.

## Verification

- API TypeScript check: exit 0.
- Unit tests: `product-master-export.unit.spec.ts` 5 pass (added bulk-data builder test: prices,
  B2B tiers, stock, readiness blockers); `product-bulk-update.unit.spec.ts` 13 pass.
- Read-only production-data run inside the live medusa container via `medusa exec` (temp copy of
  the new module, removed afterwards; no deploy, no DB writes):
  ```
  {"firstMs":1665,"secondMs":1706,"bytes":105384,"identical":true}
  ```
- CSV comparison against the baseline captured from the live endpoint before the change:
  - 102 rows × 35 columns both.
  - 34 of 35 columns identical on every row (all text, prices, B2B, stock, seller, status).
  - `tags` column differs only in token order for 62 rows (same set of tags per row); import
    splits tags on `;` into a set, so round-trip behaviour is unchanged.

## Result

| | Before | After |
|---|---|---|
| Export wall time (102 SKUs) | 9,251 ms | ~1,665–1,706 ms (~5.4× faster) |
| DB queries | ~1,000+ | ~8 bulk queries |
| Readiness HTTP calls | 102 | 3 (batched 50) |

## Production deployment (2026-12-15)

Approved via chat and deployed together with CHG-114 in
`bazarbee-prod-medusa:1f360a77-media` (release commit `1f360a77`, image id
`sha256:2cf587d059c8c689370d3cb9d4d2dd2caa3eccd10983d90af3ee5338e3cb4380`). Env backup:
`.env.bak-chg113-114-20261215T083636Z`. Container source includes `buildMasterRows` and
`READINESS_BATCH_SIZE`; medusa-api is healthy with 0 restarts. Live authenticated export timing
was not measured because the operator session is Cloudflare Access/TOTP gated.

## Residual

- Deployed; live authenticated export timing not measured (operator session gated).
- Tag order in the tags cell is query-order dependent; tag set content is identical.
- Readiness batch API remains the largest remaining cost (~1.7 s); further gains would need a
  bulk readiness path server-side.
