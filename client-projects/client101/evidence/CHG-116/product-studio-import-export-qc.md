# CHG-116 - Product Studio / import / export QC and fixes

Date: 2026-12-16 - Lane: E (production-bound) - Status: implemented locally, awaiting deploy approval.

## QC sources

- Independent OpenAI GPT (`gpt-6.3-astra`) read-only review of Product Studio, CSV import/update
  and master export on HEAD `c469b694`. Verdict: FAIL with authorization, round-trip, structural
  lock, stock and apply-eligibility findings.
- Local verification: full API unit suite (14 suites / 118 tests), admin cleanup tests, admin and
  vendor builds, web typecheck, Playwright harnesses.

## Bugs fixed in this change

1. **Vendor seller ownership (Critical)**
   - `product-studio.ts` now binds every variant on a vendor save to the authenticated `sellerId`
     and rejects payload variant seller ids for another seller with 403.
   - `product-studio-guard.ts` adds `vendorSellerAssignmentConflict` with unit tests.

2. **Admin seller-assignment permission (High)**
   - Both admin `POST /admin/buildkart/product-studio` routes require `acting-for-seller` when
     either `seller_id` or any variant `seller_id` is present.

3. **Imported-product structural lock bypass (High)**
   - Replaced variant-id set comparison with `importedVariantStructureMismatch`, which rejects
     missing, extra, duplicate or id-less variants (e.g. existing ids + new id-less variant).
   - Unit tests cover new id-less variant, duplicate, missing id and swapped ids.

4. **Delivery note data loss (Medium)**
   - Create metadata stores `delivery_note`; update preserves existing note when
     `delivery_note` is omitted (seller portal / CSV), while explicit blank clears it.
   - Bulk update snapshot carries `deliveryNote` and planner preserves it; unit test added.

5. **CSV stock override silently skipped (High)**
   - CSV create path now calls strict `setSellerStock(req.scope, sellerId, sku, stock.value)`;
     missing location/item or inventory update failure throws, causing row rollback instead of
     reporting `created` with starter stock.

6. **Multi-seller master import rejected as duplicate (High)**
   - Existing-SKU rows are de-duplicated per `SKU + seller` (one row per seller offer), matching
     master export's offer rows and planner's seller-specific offer matching. Duplicate create
     rows and duplicate SKU+seller rows remain rejected; `createdSkus` catches same-batch
     duplicate creates.

7. **Channel round-trip collapsed custom/unassigned channels (High)**
   - Master export writes exact sales channel names joined by `;`; unassigned products export
     blank.
   - `resolveImportChannels` still accepts `b2c`/`b2b`/`both`, and now also resolves exact channel
     names or ids and `;`-separated multiple channels against enabled channels.
   - Tests cover configured fallback, exact names, multiple exact names, ids, disabled/unknown.

8. **B2B tier upper bounds/gaps lost (High)**
   - CSV grammar supports legacy `min:price` and extended `min:price:max`.
   - Export appends `:max` only when a tier has a finite non-contiguous/capped bound; contiguous
     schedules keep the legacy compact form.
   - Parser validates explicit max and preserves gaps; tests cover bounds, gaps and invalid max.

9. **Unpriced offer / offerless variant round-trip (Medium)**
   - Export blanks B2C price/GST and B2B columns when no base selling price exists.
   - Planner allows descriptive/media updates on variants with no seller offer, but rejects
     offer-bound cells (price/GST/B2B/stock/seller) with a clear error.
   - Export unit test covers exact channels, finite B2B max and unpriced/unassigned rows.

10. **Apply used all rows including failed validation (Medium)**
    - Import UI sends `approved_rows` (row numbers that passed Validate), skips local file
      resolution/upload for failed rows, and requires a current validate result.
    - API rejects rows not in `approved_rows` before any validation/write work.
    - UI harness asserts apply payload carries `approved_rows: [2]` for a validate where only row 2
      was ready.

11. **Export completeness/performance (Medium)**
    - Import preflight loads all categories/sellers/channels/products via pagination (removes
      500/200/50/2000 caps).
    - Readiness fetch validates every requested product id is present in the response, retries
      incomplete/failed batches, and bounds concurrency to 4.
    - `graphAll` handles exact pagination boundary without false incomplete-export failure.

12. **URL video deadline/cache (Medium)**
    - Overall deadline now covers DNS + all redirect hops; success cache is bounded to 200 entries
      with expired-entry eviction.

13. **Bulk media partial-failure cover sync (Medium)**
    - Cover sync runs for products whose variant updates committed even when another variant
      write fails; committed rows stay `updated`, uncommitted rows fail with `media_committed`.

14. **Studio UI guards (Medium)**
    - Admin Studio disables Save / Save variant while image upload, video probing or video
      upload is in flight; video probing now sets the upload lock before probing.
    - Deliberate channel deselection sends `sales_channel_ids: []` on create.
    - Variant option values must belong to the declared option axis.

15. **Studio create compensation / provisioning (High/Medium)**
    - Post-create failures in `saveStudioProduct` soft-delete the created product before
      rethrowing, so a failed create does not leave a published half-built product.
    - Missing shipping profile during offer provisioning now throws 422 instead of returning
      silently; seller ownership now trusts current `product_seller` links and only uses
      historical PRODUCT_ADD activity for unlinked legacy products.

16. **Seller-move Validate preflight (Medium)**
    - `preflightSellerTransfer` checks target stock location, inventory item and reserved stock
      (old/new location) during Validate (and again before Apply mutation), mirroring
      `transferOfferToSeller` so blocked moves fail before any write.

## Verification

- API TypeScript check: exit 0.
- Full API unit suite: **14 suites / 118 tests passed** (adds tests for guard helpers, delivery
  note, exact channel/multiple channel resolution, B2B bounds/gaps, export round-trip rows,
  offerless variant updates, stock overflow, URL validator deadline/cache).
- Admin cleanup tests: **8 pass**.
- Admin production build: pass. Vendor production build: pass. Web typecheck: pass.
- Playwright harnesses on rebuilt bundles:
  - Import UI: **8/8 pass** (includes `approved_rows: [2]` assertion).
  - Import upsert/master: **6/6 pass**.
  - Update product media: **4/4 pass**.
  - Admin Studio media: **3/3 pass**.
  - Vendor Studio: **3/3 pass**.
- Production export file previously captured (102 rows x 41 cols) has 102 unique SKUs, no
  missing titles/SKUs, all b2c_live=yes, 102 with images, 0 blockers.

## Residual (not fixed in this bundle)

- Existing-SKU update is still a sequence of Medusa workflows (seller transfer, product save,
  pricing, stock) without a durable compensating transaction; a failure after transfer can leave
  partial ownership changes reported as failed.
- Existing variant option-mapping changes without option-axis changes are still ignored by sync.
- MP4 validation checks container metadata/video handler/duration, not full decode/playable
  sample validation.
- Specifications/tags delimiters (`|`, `=`, `;`) are not escaped on round-trip.
- Failed variant-write rows conservatively retain uploads (minor unused-upload retention).
- Production is not deployed yet; requires explicit approval and medusa image rebuild (API +
  admin/vendor dashboards; web/experience/Flutter unchanged).
