# Pricing / B2B channel fixes — 4 production follow-ups — 22 Dec 2026

Status: **all four items resolved and verified live.** Read-only investigation found that items 2
and 3 were already correct/resolved in production while checking; items 1 and 4 required changes.
CHG-129.

Backups taken before changes (2026-12-22 08:43:43 UTC):
- `artifacts/buildkart-before-pricing-fixes-20261222T084343Z.dump` (2,530,608 bytes)
- `experience-api.env.bak-b2benable-20261222T084343Z` (2,971 bytes, mode 600; copy of
  `/etc/bazarbee-production/secrets/experience-api.env`)

## 1. B2B sales channel enabled

- **What was wrong:** `MEDUSA_B2B_SALES_CHANNEL_ID` was unset, so Experience API readiness returned
  `channel_not_enabled: "B2B sales channel is not enabled"` for every product (`b2b_live: no` on all
  rows) and B2B pricing could not be exposed/ordered through the B2B channel.
- **Attempted separate channel (reverted):** created `B2B Sales Channel`
  (`sc_01MAEETV8M9KD97VQC7E002M68`), linked the publishable key, 4 stock locations and 103 live
  products. Medusa's store API then returned 400 for `/store/offers` because the publishable key
  was linked to two channels: the Mercur offers inventory wrapper requires a single channel
  (`transformAndValidateSalesChannelIds` reads only the publishable-key channels or
  `sales_channel_id` query param, which the offers route rejects as an unrecognized field). This
  broke public B2C product reads (502), so the new channel was detached and deleted, restoring the
  single-channel publishable key.
- **Final fix:** set both channel IDs in `/etc/bazarbee-production/secrets/experience-api.env` to
  the existing single `Default Sales Channel` (`sc_01M81JA344646R781ATPE2EHCM`):
  - `MEDUSA_B2C_SALES_CHANNEL_ID=sc_01M81JA344646R781ATPE2EHCM`
  - `MEDUSA_B2B_SALES_CHANNEL_ID=sc_01M81JA344646R781ATPE2EHCM`
  - Recreated `experience-api` and `event-workers` (`--force-recreate --no-deps`); both healthy on
    `bazarbee-prod-experience-api:b05293a5-pickuprouting`. `PICKUP_COVERAGE_MODE=enforced` retained.
- **Result:** readiness reports `b2b.enabled=true`, `b2b.visible=true`, `blocker=null` for
  `Minigold` (selected offer `MG44` @ 128000, 3 tiers), `Wonder Plus` (43000, 3 tiers) and
  `EPCOS-8MFD` (14000, 3 tiers). Live master export: all **105 rows `b2c_live: yes` and
  `b2b_live: yes`** (before: `b2b_live: no` for all). Channel column remains
  `Default Sales Channel` for all rows.
- **Note:** B2B buyers are still not provisioned — 0 of 43 `customer_identity` rows have a B2B role
  and the `B2B Trade Customers` group has 0 members. The B2B channel is enabled server-side; B2B
  logins/memberships remain separate onboarding work. If a separate B2B catalogue channel is
  wanted later, Experience API needs a separate publishable key for it (or the Mercur offers route
  needs multi-channel inventory support) before linking it to the same key.

## 2. MRF tyre variant pricing — resolved by the pricing editor

- While checking, `MRF_3.00-18_NGP_Rear` (`offer_01MAEC6307GCPD9D2ZW0WMYNT9`) was priced at
  **2026-12-22 08:34 UTC** (by the seller/operator account):
  - B2C: list ₹2,100 (`list_price_minor: 210000`), selling ₹1,900 (Medusa price 190000), GST
    inclusive.
  - B2B: configured, list ₹2,100, base ₹1,700, MOQ 10, no quantity tiers, price list
    `plist_01MAEE68WS7NP1SFJ8WWZVPESC` (active, base price 1700 major, B2B Trade Customers rule).
  - Stock 50, in stock.
- Verified live public API: MRF variant shows `unit_amount_minor: 190000`,
  `list_amount_minor: 210000`, `in_stock: true`; master export shows both B2C and B2B values and
  `b2c_live/b2b_live: yes`. No action was needed from this change.

## 3. EPCOS 8 µF B2B price list tier mismatch — already correct (soft-deleted rows)

- Root cause of the earlier "8 rows vs 3 snapshot tiers" observation: the audit query counted
  **soft-deleted** historical price rows (`deleted_at` set 2026-12-14) on price list
  `plist_01M98KMY1GVTQPE3RBA8K8CG68` (`offer_01M98KMXTB5K5CRRJC7TPD9SMH`). Active rows were already
  the 4 snapshot rows.
- Ran a read-reconcile script through `batchPriceListPricesWorkflow` scoped to that price list:
  `BEFORE`/`AFTER` both `[[null,null,140],[10,19,140],[20,49,135],[50,null,130]]` (major units);
  update=4, create=0, delete=0 — no value changed (the 4 active rows' `updated_at` refreshed).
  The 5 stale rows remain soft-deleted and invisible.
- Export confirms `EPCOS-8MFD`: B2C list 180 / selling 150; B2B list 165 / selling 140 / MOQ 10 /
  tiers `10:140|20:135|50:130`.

## 4. Production QC test product removed

- Product `prod_01MACW2RWAJTY00QRSMXC6ZWSZ` — `QC Test - Bulk Import Sheet 6mm 20261221`
  (SKU `QC-BULK-IMG-20261221A`, 4 routing coverage rows, batch
  `pcb_77daf6bf4e304fe983bda8e151412f66`):
  - Soft-deleted with `deleteProductsWorkflow` (removed from storefront).
  - Purged remaining rows in one DB transaction: product, variant, custom offer, price set/price,
    price link, inventory item/level + seller link, offer inventory link, product attribute/link,
    category link, option link, seller link, shipping profile link, tags (2), product_change/
    product_change_action, sales-channel link. Verified 0 rows remain and the SKU is free.
  - Rolled back routing batch `pcb_77daf6bf4e304fe983bda8e151412f66` via the internal operator
    rollback endpoint (restores the 3,336-row coverage snapshot, removing the 4 test SKU coverage
    rows). Batch history shows both this and the earlier `pcb_c2904e1c…` QC batches as
    `rolled_back`.
- Register after cleanup: `pickup_coverage` **3,336** (seller-wide pincode rows only, 0 defaults,
  0 QC rows); two committed routing batches plus two rolled-back QC batches; 2 pickup points.
- Live master export: **105 rows** (102 original + MG44 + MG49 + MRF; QC test product gone).

## Verification (live, read-only)

| Check | Result |
|---|---|
| Containers | `experience-api` healthy, `event-workers` running (recreated); `medusa-api` healthy, `medusa-worker`, `web` healthy |
| Health | `https://api.gobazarbee.com/health` 200; `https://gobazarbee.com/` 200 |
| B2C product API | `GET /v1/products/prod_01MACVP82FZ6GMXG52XQ3MZCEK` 200, channel `b2c`, 3 offers (MG44 ₹1,400, MG49 ₹1,400, MRF ₹1,900), all stock 50; `/v1/products?limit=2` count 103 |
| B2B readiness (internal) | All sampled products `b2b_enabled=true`, `b2b_visible=true`, `blocker=none`; Minigold selected offer MG44 @128000 with 3 tiers |
| Master export | 105 rows, 51 columns; `b2c_live` yes ×105, `b2b_live` yes ×105, channel `Default Sales Channel` ×105; QC SKU absent; MRF and EPCOS rows as above |
| Sales channels | 1 (`Default Sales Channel`); publishable-key links 1; stock-location links 4; product links 108 rows (103 live products + 5 pre-existing soft-deleted links) |
| Pickup routing | 3,336 coverage rows (seller-wide pincodes only, `enforced`); availability: 302001 on `ANKUR-CEMENT-SHEET-3-0MTR` and `EPCOS-2-5-MFD` → `available:true`, `pincode_default`, Basanwada; 110001 → `available:false`, `no_coverage` |
| QC product cleanup | 0 product/variant/offer/inventory/price rows for the QC SKU; 0 QC coverage rows; SKU free |
| Logs | 0 error lines in medusa-api, medusa-worker, experience-api, event-workers after changes |
| B2B onboarding state | 0 customers in `B2B Trade Customers`; 0 of 43 `customer_identity` rows with B2B roles (channel enabled; no B2B buyers provisioned yet) |

## Rollback notes

- B2B channel: remove the two `MEDUSA_B2C_SALES_CHANNEL_ID` / `MEDUSA_B2B_SALES_CHANNEL_ID` lines
  from the experience env (or restore `experience-api.env.bak-b2benable-20261222T084343Z`) and
  recreate `experience-api` + `event-workers` — `b2b_live` returns to `no`; B2C unaffected.
- QC product cleanup: restore from `artifacts/buildkart-before-pricing-fixes-20261222T084343Z.dump`
  only if the deleted test product data is needed (no buyer references existed: 0 cart/order lines,
  0 reservations).
- EPCOS price list: no value change; no rollback needed.
