# CHG-129 — Pricing / B2B channel fixes (issues 1–4) — 22 Dec 2026

Status: **all four items resolved and verified live.** Backups taken before changes:
`artifacts/buildkart-before-pricing-fixes-20261222T084343Z.dump` (2,530,608 bytes) and
`experience-api.env.bak-b2benable-20261222T084343Z` (2,971 bytes, mode 600).

## 1. B2B sales channel enabled

- Created a separate `B2B Sales Channel` (`sc_01MAEETV8M9KD97VQC7E002M68`), linked the publishable
  key, 4 stock locations and 103 live products — then discovered Mercur's `/store/offers`
  inventory wrapper rejects a two-channel publishable key (HTTP 400 "Inventory availability cannot
  be calculated in the given context..."), which broke public product reads (502). Reverted and
  deleted the new channel + all its links.
- Final fix: set `MEDUSA_B2C_SALES_CHANNEL_ID` and `MEDUSA_B2B_SALES_CHANNEL_ID` to the existing
  `Default Sales Channel` (`sc_01M81JA344646R781ATPE2EHCM`) in
  `/etc/bazarbee-production/secrets/experience-api.env`; force-recreated `experience-api` +
  `event-workers` (healthy, image `bazarbee-prod-experience-api:b05293a5-pickuprouting`).
- Verified: readiness `b2b.enabled=true`, `b2b.visible=true`, `blocker=null` for Minigold
  (MG44 @128000, 3 tiers), Wonder Plus (43000, 3 tiers), EPCOS-8MFD (14000, 3 tiers); master export
  **b2c_live yes ×105 and b2b_live yes ×105**; B2C public API/storefront 200. No B2B buyers exist
  yet (0/43 customer identities with B2B role; 0 members in B2B Trade Customers).

## 2. MRF tyre pricing (resolved during check by the pricing editor)

`MRF_3.00-18_NGP_Rear` (`offer_01MAEC6307GCPD9D2ZW0WMYNT9`) priced 2026-12-22 08:34 UTC:
B2C list ₹2,100 / selling ₹1,900; B2B list ₹2,100 / base ₹1,700 / MOQ 10 / no tiers; price list
`plist_01MAEE68WS7NP1SFJ8WWZVPESC` active with B2B Trade Customers rule; stock 50. Live API returns
190000/210000, in stock; export shows B2C + B2B values and live flags yes.

## 3. EPCOS 8 µF B2B price list (already correct)

Active rows on `plist_01M98KMY1GVTQPE3RBA8K8CG68` were already `[[base 140],[10-19 140],[20-49 135],[50+ 130]]`
(major units) matching the snapshot; the earlier 8-row count included 5 soft-deleted rows from
2026-12-14. A reconciliation run via `batchPriceListPricesWorkflow` reported update=4, create=0,
delete=0 and left values unchanged (updated_at refreshed). Export: `EPCOS-8MFD` B2B MOQ 10, selling
140, tiers `10:140|20:135|50:130`.

## 4. QC test product removed

- `prod_01MACW2RWAJTY00QRSMXC6ZWSZ` / `QC-BULK-IMG-20261221A`: soft-deleted via
  `deleteProductsWorkflow`, then all remaining rows purged in one transaction (product, variant,
  offer, price set/price/link, inventory item/level/seller link, offer inventory link, attributes
  and value links, category/product option/seller/shipping links, tags, product_change + actions,
  sales-channel link). Verified 0 rows remain, SKU free.
- Routing batch `pcb_77daf6bf4e304fe983bda8e151412f66` rolled back via internal rollback endpoint:
  4 test coverage rows removed; coverage restored to 3,336 seller-wide pincode rows (0 defaults,
  0 QC rows); batch recorded `rolled_back`.
- Master export: 105 rows (QC test gone; includes MG44, MG49, MRF).

## Final live checks

- Containers: experience-api healthy, event-workers running, medusa-api healthy, medusa-worker and
  web healthy. Health 200 / storefront 200.
- Pickup availability (enforced): 302001 → `available:true`, `pincode_default`, Basanwada;
  110001 → `available:false`, `no_coverage`.
- Sales channels: 1; publishable-key links 1; stock-location links 4; product_sales_channel 108
  rows (103 live products + 5 pre-existing soft-deleted links).
- Logs: 0 error lines across medusa-api, medusa-worker, experience-api, event-workers.

Full notes: `docs/implementation/pricing-b2b-fixes-2026-12-22.md`.
