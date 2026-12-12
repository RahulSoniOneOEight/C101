# Pickup pilot data — hypothetical coverage sample

Two CSVs for the Phase A superadmin console
(`https://ops.gobazarbee.com/v1/ops/pickup-coverage`), matching the contract in
`docs/implementation/pickup-coverage-csv-2026-12-12.md`.

| File | Rows |
|---|---|
| `pickup-points-sample.csv` | 3 pickup points, 2 sellers |
| `pickup-coverage-sample.csv` | 8 coverage rows |

Both files parse with zero errors through `parsePickupPointsCsv` and
`parsePickupCoverageCsv` (verified locally with the repo's parser).

## What is real and what is hypothetical

- **Real:** `seller_code` values (`buildmaster-supplies`, `aquaflow-supplies`)
  and every `sku` (`2MY47-HR`, `2QZCF`, `2SPMZ-BM`, `2MY47-HR-AF`) exist in
  production Medusa with an offer for that seller, so the importer's seller and
  SKU resolution will pass.
- **Hypothetical:** street addresses, `point_pincode`, phone numbers, hours and
  every coverage row. Swapping the addresses for real seller locations does not
  change the shape of the file.

The importer resolves `seller_code` by `seller.handle` or `seller.id`, and
resolves each SKU against that seller's offers. A SKU that is live for a
*different* seller is a hard error, which is why the AquaFlow row uses
`2MY47-HR-AF` rather than `2MY47-HR`.

## What each coverage row proves

| Row | Resolution path exercised |
|---|---|
| `buildmaster-supplies,2MY47-HR,327001,banswara-main` | exact `(seller, sku, customer_pincode)` |
| `buildmaster-supplies,2QZCF,327001,banswara-main` | a second exact SKU on the same pincode resolves to the **same** point (no `mixed_points`) |
| `buildmaster-supplies,*,327001,banswara-main` | seller+pincode default for SKUs with no exact row |
| `buildmaster-supplies,2SPMZ-BM,313001,udaipur-hub` | exact row pointing at a **different** point, second customer pincode |
| `buildmaster-supplies,*,313001,udaipur-hub` | pincode default for the second pincode |
| `buildmaster-supplies,*,*,banswara-main` | seller global default (step 3 of the fallback order) |
| `aquaflow-supplies,2MY47-HR-AF,324001,kota-store` | a second seller, isolated from BuildMaster's defaults |
| `aquaflow-supplies,*,324001,kota-store` | second seller pincode default, and no global default — out-of-area pincodes stay delivery-only |

Expected results once Phase B is switched to `PICKUP_COVERAGE_MODE=pilot`:

| Buyer pincode | Cart | Expectation |
|---|---|---|
| 327001 | BuildMaster `2MY47-HR` | pickup at Banswara, source `exact` |
| 327001 | BuildMaster `2SPMZ` (no exact row) | pickup at Banswara, source `pincode_default` |
| 313001 | BuildMaster `2SPMZ-BM` | pickup at Udaipur, source `exact` |
| 313001 | BuildMaster `2MY47-HR` | pickup at Udaipur via `pincode_default` |
| 110001 | any BuildMaster SKU | pickup at Banswara via `seller_default` |
| 110001 | any AquaFlow SKU | **no pickup** — AquaFlow has no global default |
| 324001 | AquaFlow | pickup at Kota |
| 324001 | mixed BuildMaster + AquaFlow cart | pickup not offered (single-seller rule) |

## How to upload

1. Open `https://ops.gobazarbee.com/v1/ops/pickup-coverage` through Cloudflare
   Access with an active `super_admin` account.
2. Choose mode **merge** for a pilot (merge adds/updates the sellers in the file;
   replace overwrites coverage for every seller present in it).
3. Paste or upload both CSVs, run **Preview**, read the per-row diff and the
   warnings, then **Commit**.

The console shows the batch id. Rollback restores the snapshot taken before the
same batch and refuses when a later batch touched the same sellers.

## Testing the "inactive blocks fallback" rule

Upload a second coverage file with one extra row, preview, commit:

```csv
seller_code,sku,customer_pincode,point_code,active
buildmaster-supplies,2QZCF,327001,banswara-main,false
```

An inactive exact row must return `inactive` for that SKU at 327001 rather than
falling through to the pincode default. Roll the batch back afterwards to remove
the row.

## Caveats

- The sample deliberately has **no** inactive rows and **no** two points for one
  `(seller, pincode)` pair, so a pilot cart never hits `mixed_points`.
- `pickup-points-sample.csv` replaces the point master for both sellers when
  uploaded in `replace` mode; use `merge` while testing.
- Coverage only affects checkout once `PICKUP_COVERAGE_MODE` is `pilot` or
  `enforced` (Phase B). Uploading the file alone changes nothing for buyers.
