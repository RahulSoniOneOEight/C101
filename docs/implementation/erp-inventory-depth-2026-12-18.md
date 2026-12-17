# ERP plan — inventory depth: batches/expiry, landed cost, count cycles, barcode (Phase 2.2, 2.3, 2.5, 2.6) — 18 Dec 2026

Status: remaining Phase 2 items implemented, unit-tested and verified in production. Note: the
Tryton database has only the `stock`, `stock_supply`, `purchase`, `sale`, `account` modules (no
`stock_lot` module/tables), so batch/expiry/serial tracking is implemented as an operational
registry in the experience database (with barcode lookup and expiry status) alongside Tryton's
quantity-based stock moves.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:b74d8730-depth` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:b74d8730-depth` | healthy; batches/barcode/landed-cost/count-cycle proxies registered (`401`, not 404) |
| Env backups | `.env.bak-depth-*`, `.env.bak-medusa20-*` | |

## What was built

**Pure module `src/finance/inventory-depth.ts`**
- Batch/serial validation (`kind` batch|serial, quantity ≤3 decimals, serial qty must be 1,
  mfg/expiry date order, supplier code, GRN number) and `batchExpiryStatus` (expired /
  expiring_soon within N days / ok / no_expiry).
- Landed cost validation and `allocateLandedCost`: charges by `value`, `quantity` or `weight`
  (weights per SKU), largest-remainder allocation so allocated paise sum exactly to each charge;
  landed value and landed unit cost per line; totals and per-charge allocations.
- Count-cycle input validation and `buildCycleVariance`: variance qty = counted − system,
  variance value = variance × unit cost, totals (counted/uncounted, increases/decreases,
  net and absolute variance value).
- Barcode payload parsing: plain SKU or `SKU|quantity` / `SKU*quantity`.

**Store `src/store/inventory-depth-store.ts`**
- `inventory_batch` (`LOT-000001` sequence; unique batch_code/barcode, sku, kind, mfg/expiry,
  quantity, supplier, GRN, notes), `landed_cost` (`LC-000001`; purchase_id, date, charges/lines/
  totals jsonb), `stock_count_cycle` (`CNT-000001`; name, location, scheduled date, status,
  lines jsonb with systemQty/countedQty/unitCost/countedAt/countedBy, closed_at/by).

**API (erp_operator / super_admin) + proxies**
- Batches: `POST /v1/admin/inventory/batches`; `GET /inventory/batches?sku=&status=&as_of=&expiring_within_days=`;
  `GET /inventory/batches/{id}` (id/batch_code/barcode).
- Barcode: `POST /v1/admin/inventory/barcode/lookup` `{barcode, as_of?}` — first resolves batch
  barcode/batch code (returns batch + expiry status), otherwise parses SKU / `SKU|qty` and returns
  Tryton on-hand per storage location.
- Landed cost: `POST|GET /v1/admin/inventory/landed-costs` (lines from the PO's accepted GRN
  quantities and PO unit prices), `GET /landed-costs/{id}`.
- Count cycles: `POST|GET /inventory/count-cycles` (snapshots system qty per SKU at the location
  and last purchase unit cost), `GET /count-cycles/{id}`, `POST /count-cycles/{id}/counts`,
  `POST /count-cycles/{id}/close` (requires all lines counted; closed cycles are read-only).
- Admin proxies under `api/admin/buildkart/inventory/{batches,barcode,landed-costs,count-cycles}`.

## Live QC (API `b74d8730-depth`)

```
Batches
1a create LOT-QC-2026-12 (EPCOS, mfg 2026-12-01, expiry 2027-12-01, qty 6, SUP-001, GRN-000007)
   -> 201, barcode = batch_code, expiry {status ok, daysToExpiry 348}
1b default code LOT-000002 expiry 2026-12-25 qty 2 -> 201 {expiring_soon, days 7}
1c expiry 2026-12-10 qty 1 -> 201 LOT-000003 {expired, days -8}
1d serial qty 2 -> 422; duplicate batch code -> 409
1f GET batches?status=expiring_soon&as_of=2026-12-18 -> count 1 LOT-000002
1g GET batches?status=ok -> count 1 LOT-QC-2026-12; 1h detail -> ok 348 days
Barcode
2a scan LOT-QC-2026-12 -> 200 kind batch sku EPCOS batch LOT-QC-2026-12 expiry ok
2b scan "EPCOS-2-5-MFD|2" -> 200 kind sku quantity 2 format sku_qty on_hand 7
   locations Input Zone 6, Storage Zone 1
2c unknown SKU -> 404; 2d invalid barcode -> 422
Landed cost
3a PO 2 (accepted 5 x 100.00): Freight 5000 by value + Insurance 1000 by quantity
   -> 201 LC-000001: line EPCOS qty 5 base 50000 allocated 6000 landed 56000 unit 11200;
   totals {base 50000, charges 6000, allocated 6000, landed 56000}
3b list PO 2 -> count 1 LC-000001; 3c detail shows per-charge allocations
3d invalid charge -> 422; 3e unknown PO -> 404; 3f PO 3 without GRN -> 422
   "receive goods via GRN before allocating landed cost"
Count cycle
4a create CNT-000001 Input Zone 2026-12-18 skus EPCOS + ANKUR-GC-SHEET-10FT-0-40MM
   -> 201 open; system EPCOS 6 @10000, ANKUR 0 @5000 (last PO price); 2 uncounted
4b record EPCOS=5 -> variance -1, value -10000; totals uncounted 1
4c close with uncounted line -> 422 "1 line(s) have not been counted yet"
4d record ANKUR=2 -> variance +2, value +10000; totals varianceQty 1, varianceValue 0,
   absoluteVarianceValue 20000, increases 1, decreases 1
4e close -> 200 closed, closedAt set, totals preserved
4f counts after close -> 409; 4g close again -> 409; 4h list closed -> CNT-000001
4i unknown SKU cycle -> 422
SQL experience: inventory_batch 3 rows (LOT-QC-2026-12, LOT-000002, LOT-000003),
landed_cost LC-000001 (PO 2, 2026-12-18, totals 50000/6000/56000), stock_count_cycle
CNT-000001 closed Input Zone 2026-12-18.
```

## Tests / commits

- Tests: **197 pass / 0 fail** across 31 files (7 new `inventory-depth.test.ts` tests);
  `bunx tsc --noEmit` clean.
- Commit: `b74d8730` (inventory-depth module + store + API + proxies).

## Remaining from the ERP gap plan

- **Journal voucher attachments + maker-checker approval workflow**.
- **Admin UI screens** for inventory transfers/low-stock/batches/landed costs/count cycles,
  RFQ, GRN/3-way match, vendor payments, purchase register/vendor scorecard; **screen-QC
  refactors** of existing Procurement, Inventory requests, Stock valuation, Finance reports,
  Bank statements/reconciliation, Reconciliation, Settlement statements, COD screens.
- **Business inputs still blocking 0.2/0.5**: credible opening stock quantities per SKU and
  accountant opening trial balance/bank entries; real seller GSTIN profile; product `gst_rate`
  metadata + missing HSN; cleanup of stale Tryton product templates (e.g. `6LV4M-PM`); optional
  decision on installing/provisioning Tryton's `stock_lot` module if lot-level Tryton moves are
  required beyond this registry.
