# Single product CSV for product updates and pickup routing

Date: 2026-12-27 · Change: CHG-132 · Lane: E ·
Status: **deployed and verified in production** as `bazarbee-prod-medusa:26c968d0-chg132r3`
(source commit `26c968d0`, server image ID `sha256:5b1f168f...`); independent review PASS;
post-deploy Validate-only checks passed. Production Apply was not run.

## 1. Decision

The **product master CSV is the only upload**. There is no companion pickup-routing CSV
upload on Admin → Import products. Pickup details and buyer-pincode routing live in the same
product CSV and can be updated in the same Validate → Apply run as prices, stock, titles, etc.

One SKU can have **multiple pickup points** for different buyer-pincode groups.

## 2. New columns

Added to the product import template and product master export:

| Column | Meaning |
|---|---|
| `pickup_service_pincodes` | Buyer pincodes served by the pickup address on this row. Comma/pipe-separated six-digit pincodes or ranges (`302001-302020`), max 500 expanded per row. `ALL` or `*` = SKU default fallback route. **Blank = keep current serviceability** (no routing change). |

CHG-133 removed `pickup_routing_active` from the template/master (template now 44 columns; master
52 columns). Product CSV routing rows are always active. Deactivate/remove a route in the routing
ops console; a legacy sheet cell `pickup_routing_active=no` is rejected with a clear message rather
than silently reactivating the route. Inactive SKU coverage is omitted from the product master
export so re-import cannot reactivate it.

`pickup_pincode` remains the **pickup location's own PIN**, not the buyer service pincodes.

## 3. Row rules

### Standard product row

- A row with `variant_sku` + `seller` creates (new SKU) or updates (existing SKU) the product.
- If **`pickup_service_pincodes` is blank**:
  - For a seller without routing: pickup address cells create/reuse a seller pickup point and pin
    it as before.
  - For a routing-governed seller/SKU: pickup cells must match an active covered point (or a
    point covered by planned routing rows in this file). Matching is informational; non-matching
    fails Validate. No coverage is added or removed.
- If **`pickup_service_pincodes` is filled**:
  - Pickup address cells are required and follow the existing pickup-address validation and
    seller-point reuse rules (same normalised address reuses the seller point; otherwise a new
    seller-scoped point is created).
  - The row upserts SKU-specific routing for those buyer pincodes (or the SKU default when
    `ALL`/`*`) to that pickup point. Blank product/commerce cells keep current values.
  - No single product pin is written for a routed SKU.
  - Existing seller-wide routes are **not removed**; SKU-specific routes take precedence for
    the listed pincodes. Other pincodes continue to use existing seller-wide/default routing.
  - `ALL` is an explicit fallback for every pincode not matched by a more specific route. Only use
    it when the operator intends an all-pincode default fallback.

### Multiple pickup points for one SKU

Repeat the same `variant_sku` + `seller` on additional rows:

1. **First row** for the SKU + seller is the product row. It may carry commerce fields and/or
   one pickup-routing group.
2. **Additional rows** for the same SKU + seller are allowed only as **pickup-routing-only rows**:
   - Leave all product/commerce/fulfilment columns blank (`product_title`, prices, stock, images,
     `fulfilment_mode`, etc.).
   - Keep `variant_sku` and `seller` filled.
   - Fill `pickup_*` address columns + `pickup_service_pincodes` for that pickup point.
   - These rows update routing only; they do not write the product.
3. A repeat row carrying product/commerce/`fulfilment_mode` fields, or missing pickup routing
   details, fails with the existing duplicate-SKU error. A repeat row whose primary product row
   failed also fails and is not applied.

Example (one SKU, two pickup points):

```csv
variant_sku,seller,product_title,b2c_selling_price,pickup_point_name,pickup_address_1,pickup_city,pickup_state,pickup_pincode,pickup_service_pincodes
TYRE-1,Arihant Trader,Tyre 1,1499,Main Store,12 Main Road,Banswara,Rajasthan,303302,"302001-302020"
TYRE-1,Arihant Trader,,,,Depot,55 Depot Road,Banswara,Rajasthan,303302,327001
```

The same file can also update prices on row 1 and routing on both rows in one Apply.

## 4. Validate / Apply invariants

- Routing rows derived from the product CSV use the existing routing validator/batch:
  pincode/range syntax, duplicate SKU/seller/pincode conflicts, ambiguous defaults, seller/SKU
  existence and pickup-address validation are checked in **Validate** and repeated in **Apply**.
- Any invalid routing row fails its product CSV row at Validate; Apply is blocked before any
  routing batch or product write (HTTP 422). The admin page also disables Apply while routing
  totals show invalid rows.
- Product CSV routing is SKU-specific only: a blank `variant_sku` product row never becomes a
  seller-wide route. Legacy API `routing_mode=replace` is rejected when product rows supply
  routing; single-CSV routing always uses merge semantics so existing seller-wide routes stay
  intact and SKU-specific routes override only their listed pincodes.
- Apply requires `approved_rows` for product-sourced routing (the admin UI sends the ready rows
  from Validate). Unapproved/failed rows never contribute routing entries. If an approved product
  row still fails during Apply, its routing entries are removed by rolling back the batch and
  re-applying only the remaining entries; route-only repeats of a failed primary row fail too.
- Coverage/point register lookup failure returns 502 before any write (CHG-131 fail-closed rule).
- Active product pin carry-forward remains when routing first begins governing an existing SKU
  without an explicit default (preserves existing serviceability; fail-closed on point lookup).
- `delivery_only` + `pickup_service_pincodes` is rejected as contradictory using the explicit
  cell or the existing product's effective mode; route-only repeats check the existing product's
  effective mode as well.
- Every product CSV routing row is active. A provider/seller/SKU currently without active
  coverage can be routed by filling pickup details + `pickup_service_pincodes`; merge upserts
  only the listed pincode keys for that seller/SKU and leaves all other existing routes
  (including other pincode groups/pickup points for the same SKU/seller) unchanged.
  Deactivate/remove routes in the routing ops console.
- Product master export includes explicit active SKU-specific routes (including SKU defaults as
  `ALL`) and repeats extra points as routing-only rows with blank commerce cells. Inactive SKU
  coverage and coverage on inactive points are omitted; manage them in the routing console so
  re-import cannot reactivate them. Inherited seller-wide routes are not duplicated onto every SKU
  row; leaving them blank keeps the current seller-wide routing untouched on re-import. For
  products whose effective mode is `delivery_only`, stale explicit SKU coverage rows are not
  exported as routing cells (delivery ignores pickup).
- Validate pickup-only readiness only counts routing rows whose product CSV rows ended ready in
  that same Validate (mirroring Apply's approved-row subset); a failed duplicate/invalid row
  cannot satisfy another row's pickup-only readiness in Validate.
- A route-only repeat row evaluates the primary row's explicit `fulfilment_mode` before reading
  live product metadata, so a same-file switch to `delivery_only` rejects the repeat consistently
  in Validate and Apply (including new-product creation rows).
- Seller names/handles/ids resolve to the same seller for route-only row grouping; routing
  rollback/re-apply warnings returned by Apply are rendered in the admin Results section.

## 5. Operator flow

1. Admin → Import products → **Download master** (freshest file; 52 columns including new pickup
   routing columns).
2. Edit commerce cells and/or pickup details in the same CSV:
   - Commerce only: leave pickup cells and `pickup_service_pincodes` blank.
   - One pickup point: fill pickup address cells + `pickup_service_pincodes`.
   - Multiple points for one SKU: add repeat rows per point with blank product/commerce cells.
3. Select **one file** and click **Validate**. Fix any failed rows.
4. Review and **Import / update**. Routing-only repeat rows show as routing updates, not new
   products.
5. Re-download master and diff for price/stock/pickup QC.

## 6. Out of scope

- Deleting or deactivating an existing route is not done from the product CSV (blank keeps
  current, and `pickup_routing_active` is no longer in the template); use the routing ops console
  for deactivate/cleanup. Inactive routes are not included in the product master export.
- Editing inherited seller-wide route rows from the product CSV; the product CSV manages
  SKU-specific routes/defaults and leaves existing seller-wide routes intact.
