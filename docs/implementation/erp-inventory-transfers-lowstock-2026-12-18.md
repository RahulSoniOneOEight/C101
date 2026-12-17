# ERP plan — stock transfers (in-transit) + reorder levels/low-stock (Phase 2.1, 2.4) — 18 Dec 2026

Status: Phase **2.1** (stock transfers between locations with an explicit in-transit state) and
**2.4** (reorder levels + low-stock dashboard with suggested purchase orders) implemented,
unit-tested and verified in production on `EPCOS-2-5-MFD` stock in Tryton locations Input Zone
(id 1), Storage Zone (id 3) and Transit (id 8).

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:7db6f732-inv4` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:4c725689-inv` | healthy; inventory proxies registered (`401`, not 404) |
| Env backups | `.env.bak-inv-*`, `.env.bak-inv2-*`, `.env.bak-inv3-*`, `.env.bak-inv4-*`, `.env.bak-medusa19-*` | |

## What was built

**Pure module `src/finance/inventory.ts`**
- Transfer validation (`sku`, positive quantity ≤3 decimals, distinct locations, notes) and state
  guards: `pending → in_transit → received`, `pending → cancelled`; dispatch checks stock on hand
  at the source location.
- Reorder-level validation (`reorder_point`, `reorder_qty`, optional `supplier_code`,
  `lead_time_days` 0–365, `active`).
- `buildLowStockReport`: active policies where `onHand + inTransit + onOrder ≤ reorderPoint`;
  shortfall, suggested order qty `max(reorder_qty, shortfall)`, severity `out`/`critical`/`low`,
  last purchase price, per-supplier draft PO suggestions with estimated values and totals.

**Store `src/store/inventory-store.ts`**
- `stock_transfer` (`TRF-000001`, sku, qty, from/to location ids+names, transit location id,
  status, Tryton out/in move ids, dispatched/received timestamps, notes/error) and
  `inventory_reorder_level` (sku PK, reorder point/qty, supplier, lead time, active).

**Tryton (`TrytonErp`)**
- `transitLocationId()` — resolves/creates the `Transit` storage location (existing id 8).
- `transferStock()` — validates source storage location and available on-hand, creates an
  idempotent done stock move (`bazarbee_reference` `TRF-…:OUT` / `TRF-…:IN`, assigned → do),
  omitting cost_price/currency/unit_price for internal storage-to-storage moves (Tryton domain
  requires these null unless pricing is required).
- `stockMovementSnapshot()` — one pass over stock moves: on-hand by SKU at storage locations
  (excluding Transit), in-transit qty sitting in Transit, and on-order qty from pending purchase
  moves (supplier → storage).

**API (erp_operator / super_admin)**
- `GET|POST /v1/admin/inventory/transfers`; `GET /transfers/{id}`;
  `POST /transfers/{id}/dispatch` (source → Transit, status `in_transit`);
  `POST /transfers/{id}/receive` (Transit → destination, status `received`);
  `POST /transfers/{id}/cancel` (pending only).
- `GET /v1/admin/inventory/reorder-levels`; `GET|PUT|POST /reorder-levels/{sku}`.
- `GET /v1/admin/inventory/low-stock?as_of=`; `POST /v1/admin/inventory/low-stock/draft-pos`
  `{supplier_code?, skus?, as_of?, dry_run?}` — creates purchase orders from suggestions using
  `TrytonErp.createPurchaseOrders` with reference `REORDER-<sku>-<as_of>` and last purchase price.
- Admin proxy routes under `api/admin/buildkart/inventory/{transfers,reorder-levels,low-stock}`.

## Live QC (API `7db6f732-inv4`; Tryton SQL verified)

```
1  transfers list -> 200 count 0
2  validations: same location -> 422; qty 99 -> 422 "Insufficient stock for EPCOS-2-5-MFD
   at Input Zone: available 7, requested 99"; unknown location -> 422; unknown SKU -> 422
3  PUT reorder-level EPCOS-2-5-MFD {reorder_point 20, reorder_qty 10, supplier SUP-001,
   lead_time_days 3} -> 200; invalid point 0/qty -1 -> 422
4  low-stock before transfer -> policies 1, low 1:
   {sku EPCOS-2-5-MFD, onHand 7, inTransit 0, onOrder 10, projected 17, point 20,
    shortfall 3, suggested 10, severity low, supplier SUP-001, lastPrice 100.00}
   suggestion SUP-001 qty 10 @100.00 = 100000 paise
5  create transfer 2 units Input Zone -> Storage Zone -> 201 TRF-000001 pending;
   second transfer TRF-000002 cancelled (200); dispatch cancelled -> 409; receive pending -> 409
6  dispatch TRF-000001 -> 200 in_transit, move 34 done (1 -> 8, TRF-000001:OUT);
   low-stock while in transit: onHand 5, inTransit 2, onOrder 10, projected 17 (unchanged);
   in_transit list count 1
7  receive TRF-000001 -> 200 received, move 35 done (8 -> 3, TRF-000001:IN);
   low-stock after receive: onHand 7, inTransit 0
8  dispatch received -> 409; receive cancelled -> 409
9  create transfer 1 unit Storage Zone -> Input Zone -> 201 TRF-000003;
   dispatch -> 200 in_transit move 36 (3 -> 8); receive -> 200 received move 37 (8 -> 1)
10 low-stock with reorder_point raised to 30 and PO #7 created from suggestions:
   onHand 7, inTransit 0, onOrder 20 (PO 3/4 pending 5+5 + PO #7 10), projected 27,
   point 30, shortfall 3, suggested 10, severity low
11 draft-pos dry_run {supplier SUP-001, skus [EPCOS-2-5-MFD]} -> 200 suggestion qty 10 @100.00
   (100000 paise)
   draft-pos actual -> 201 PO #7 REORDER-EPCOS-2-5-MFD-2026-12-18 processing total 1000.00
   (10 x 100.00)
12 low-stock after draft PO with point 20 -> low 0 (projected 27 > 20); bad as_of -> 400
SQL experience: TRF-000001 received (out 34, in 35), TRF-000002 cancelled, TRF-000003
received (out 36, in 37); reorder level EPCOS point 30 qty 10 SUP-001 lead 3 active.
SQL Tryton: moves 34/35/36/37 done with TRF references; PO #7 move 31 draft qty 10
(supplier 6 -> Input Zone 1).
```

Production records from QC: transfers TRF-000001 / TRF-000003 received (net stock unchanged at
7 units across Input/Storage zones), TRF-000002 cancelled, reorder level for `EPCOS-2-5-MFD`
set to 30 / 10 / SUP-001 / 3 days (active), PO #7 `REORDER-EPCOS-2-5-MFD-2026-12-18`
processing (10 × ₹100.00, no receipt/bill/GL yet).

## Fixes / commits

- `4c725689`: Phase 2.1 + 2.4 implementation + proxies; tests **190 pass / 0 fail** across 30
  files (6 new inventory tests); `tsc --noEmit` clean.
- `28617c7c`: omit `cost_price` on internal stock moves (Tryton domain rejects non-null when
  cost price is not required).
- `3be48286`: omit `currency`/`unit_price` on internal transfer moves (same domain constraint).
- `7db6f732`: persist `transit_location_id` on transfer dispatch.

## Still open from the ERP gap plan

- **Phase 2.2 / 2.3 / 2.5 / 2.6**: batch/expiry/serial tracking (`stock.lot`), landed cost
  allocation on receipts, stock count cycles + variance valuation report, barcode scan input.
- **Journal voucher attachments + maker-checker approval workflow**.
- **Admin UI screens** for inventory transfers/low-stock, RFQ, GRN/3-way match, vendor payments,
  purchase register/vendor scorecard; **screen-QC refactors** of existing Procurement, Inventory
  requests, Stock valuation, Finance reports, Bank statements/reconciliation, Reconciliation,
  Settlement statements, COD screens.
- **Business inputs still blocking 0.2 / 0.5**: credible opening stock quantities per SKU and
  accountant opening trial balance/bank entries; real seller GSTIN profile; product `gst_rate`
  metadata + missing HSN; cleanup of stale Tryton product templates.
