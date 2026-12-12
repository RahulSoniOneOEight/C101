# Pickup coverage CSV register — 12 Dec 2026

Status: **Phase A implemented, not deployed.** Checkout still uses the live
legacy pickup path until Phase B is wired behind `PICKUP_COVERAGE_MODE`.

Surface: Experience API + superadmin ops host.
Lane: **C** — new persistence, CSV import and superadmin endpoints. No schema
change is applied to production until the new API image is deployed.

## Model

The customer’s pincode is the eligibility key:

> For a buyer in `customer_pincode`, seller `S` can hand over SKU `K` at pickup
> point `P`.

The pickup point has its own address and pincode. `customer_pincode` and
`point_pincode` can differ.

### Tables

| Table | Purpose |
| --- | --- |
| `pickup_point` | Seller’s physical point: code, name, address, city, state, point pincode, phone, hours, active |
| `pickup_coverage` | `seller_id`, `sku` (nullable), `customer_pincode` (nullable), `pickup_point_id`, `active`, `batch_id` |
| `pickup_upload_batch` | File hash, mode, sellers, counts, uploader, status, timestamps |
| `pickup_upload_error` | Row/column errors for a batch |
| `pickup_coverage_history` | Snapshot before a replace/merge, used for rollback |

`sku = NULL` means the default for a seller+pincode. Both `sku` and
`customer_pincode` NULL means the seller global default. Partial unique indexes
enforce one row per exact key, one pincode default and one global default.

### Fallback order

1. exact `(seller, sku, customer_pincode)`
2. seller+pincode default `(seller, *, customer_pincode)`
3. seller global default `(seller, *, *)`
4. no pickup

An inactive exact row means explicitly no pickup and does **not** fall back. An
inactive seller+pincode default also blocks the global default. Only a missing
pincode default falls through.

### Mixed-point carts

A cart is pickup-eligible only when every line resolves to the **same pickup
point**. If two SKUs from the same seller and customer pincode map to different
points, pickup returns `mixed_points` and the cart stays delivery-only. The CSV
preview warns when this configuration exists.

## CSV files

Two files keep the point master separate from the frequently changing coverage.

**`pickup-points.csv`**

```csv
seller_code,point_code,point_name,address_1,address_2,city,state,point_pincode,phone,hours,active
buildmaster-supplies,banswara-main,BuildMaster Banswara,12 Industrial Area,,Banswara,Rajasthan,327001,9876543210,10:00-19:00,true
```

**`pickup-coverage.csv`**

```csv
seller_code,sku,customer_pincode,point_code,active
buildmaster-supplies,EPCOS-2-5-MFD,327001,banswara-main,true
buildmaster-supplies,*,327001,banswara-main,true
buildmaster-supplies,*,*,banswara-main,true
```

`sku=*` and `customer_pincode=*` are the defaults. Seller codes resolve by
`seller.handle` or `seller.id`. SKUs are resolved against the seller’s Medusa
offers; an unknown SKU in the upload is a hard error (a live SKU with no row
still uses defaults at checkout).

## Superadmin endpoints

All routes require the ops session and an active `super_admin`.

| Route | Purpose |
| --- | --- |
| `GET /v1/ops/pickup-coverage` | Upload/preview/commit page |
| `GET /v1/ops/pickup-coverage/template?type=points\|coverage` | CSV templates |
| `GET /v1/ops/pickup-coverage/export?type=points\|coverage` | Current master/coverage |
| `GET /v1/ops/pickup-coverage/batches` | Recent batches |
| `POST /v1/ops/pickup-coverage/preview` | Validate and diff without writing |
| `POST /v1/ops/pickup-coverage/commit` | Validate again, then write |
| `POST /v1/ops/pickup-coverage/batches/{id}/rollback` | Restore the batch snapshot |

JSON body: `{ pointsCsv, coverageCsv, mode: "replace"|"merge", filename? }`.
Combined upload limit is 5 MB. `replace` is seller-scoped: sellers present in
the coverage file are replaced; sellers absent are untouched. A points-only
upload never touches coverage.

Rollback refuses when a later committed batch touches the same sellers.

## Resolver

`PickupStore.resolveForCart({ sellerId, customerPincode, lines })` returns the
single common point and its source (`exact`, `pincode_default`,
`seller_default`) or a reason (`no_coverage`, `inactive`, `mixed_points`,
`pincode_missing`, `seller_missing`).

The resolver is ready for checkout/product wiring but is not called by the live
quote/COD paths yet.

## Verification

| Check | Result |
| --- | --- |
| `bun run typecheck` | pass |
| `bun test` | 71 pass, 258 assertions |
| CSV parser tests | 6 pass |
| Importer tests | 3 pass |
| Store SQL QC on temporary `pickup_qc` database | preview, commit, exact, pincode default, seller default, mixed points, inactive exact, second batch, rollback all correct |
| Production checkout | unchanged; legacy pickup still live |

The temporary `pickup_qc` database and test container were removed.

## Next: Phase B

1. Add a `PICKUP_COVERAGE_MODE` flag: `legacy` (current), `pilot`, `enforced`.
2. Pass the buyer’s pincode into `applyPickupForCart`; resolve the common point
   and store its full address in cart/order metadata.
3. Add `GET /v1/pickup/availability` for product pages.
4. Show the resolved point address on product and checkout.
5. Update web/Flutter pickup copy and point selection.
6. Seed the current Banswara point as a seller global default before switching
   the flag.
