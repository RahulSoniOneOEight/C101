# Product pricing update test — Minigold MG44 — 22 Dec 2026

Status: **applied and verified on the live web store.** Operator-approved test update (CHG-130).

## Update applied

Target: `Minigold_3.00-18_Rear_MG44` (offer `offer_01MACVP8C7NFPKT8247NETSPT0`, product
`prod_01MACVP82FZ6GMXG52XQ3MZCEK`).

| Field | Previous | New |
|---|---:|---:|
| B2C list | ₹1,600 (160000 minor) | **₹1,699** (169900 minor) |
| B2C selling | ₹1,400 (140000 minor) | **₹1,499** (149900 minor) |
| B2B list | ₹1,600 (160000 minor) | **₹1,699** (169900 minor) |
| B2B base (MOQ 5) | ₹1,280 (128000 minor) | **₹1,349** (134900 minor) |
| B2B tiers | 5–10: 1280 · 11–50: 1270 · 51–100: 1260 | **5–10: 1349 · 11–50: 1329 · 51–100: 1299** |

Other variants (MG49, MRF NGP, and the two new MRF variants added concurrently) were not changed.

## How it was applied

Through the deployed admin bulk-update route (`POST /admin/buildkart/product-import`, authenticated
as admin), exact same path as a bulk price update:

1. **Validate** (`mode: validate`, row with only SKU + price columns):
   `200`, `totals.ready 1 / failed 0`, row 2 `action: update`, errors `[]`.
2. **Apply** (`mode: apply`, `approved_rows: [2]`):
   `200`, `totals.updated 1 / failed 0`, row 2 `status: updated`, `product_id:
   prod_01MACVP82FZ6GMXG52XQ3MZCEK`, errors `[]`.
3. Updated at 2026-12-22 11:59:04 UTC. Backup before change:
   `artifacts/buildkart-before-mg44-price-test-20261222T115859Z.dump` (2,532,000 bytes).

## Verification

| Surface | Result |
|---|---|
| Offer metadata (`offer`) | `list_price_minor: 169900`, `updated_at 2026-12-22 11:59:04.242+00` |
| Base B2C price (`price`) | `149900 inr`; updated_at 2026-12-22 11:59:04Z |
| Product metadata `buildkart_b2b_pricing` | `amount 134900`, `list_price_minor 169900`, `moq 5`, tiers 5–10 134900, 11–50 132900, 51–100 129900, `configured: true`, price_list `plist_01MACVTPMKC9T64WQN6DRCKM52` |
| B2B price list rows | base 1349; 5–10 1349; 11–50 1329; 51–100 1299 (major units), list metadata updated |
| Public product API | `GET /v1/products/prod_01MACVP82FZ6GMXG52XQ3MZCEK` → MG44 `unit_amount_minor 149900`, `list_amount_minor 169900`, in stock 50 |
| **Live web store** | `https://gobazarbee.com/products/prod_01MACVP82FZ6GMXG52XQ3MZCEK` → 200; seller-offer list shows **Minigold MG44 ₹1,499** (updated; MG49 ₹1,400, MRF ₹1,900 unchanged) |
| B2B readiness (internal) | product `b2b.enabled=true`, `b2b.visible=true`, no blocker; B2C visible true |
| Logs / health | 0 error lines in medusa-api, medusa-worker, experience-api, event-workers; API health 200, web 200 |

B2B storefront UI pages require an authenticated business buyer (none provisioned yet); B2B
pricing was verified through the saved snapshot, price-list rows, readiness API and master export.

## Revert

Previous values are recorded above; reverting is the same bulk update row with
`b2c_list_price 1600`, `b2c_selling_price 1400`, `b2b_list_price 1600`, `b2b_selling_price 1280`,
`b2b_moq 5`, `b2b_tiers 5:1280|11:1270|51:1260:100`.
