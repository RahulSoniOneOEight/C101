# ERP plan — purchase register and vendor scorecard (Phase 3.6) — 18 Dec 2026

Status: Phase **3.6** implemented, unit-tested and verified in production over the live purchase
orders, GRNs, posted supplier bills and vendor payments created by the previous slices.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:1be03d83-analytics` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:1be03d83-analytics` | healthy; purchase-register and vendor-scorecard proxies registered (`401`, not 404) |
| Env backups | `.env.bak-analytics-*`, `.env.bak-medusa18-*` | |

## What was built

**Pure module `src/finance/purchase-analytics.ts`**
- `buildPurchaseRegister`: bill-wise register from supplier bills (posted/paid by default, optional
  `include_draft`), filtered by invoice date range and supplier; each row carries invoice number,
  date, supplier, state, taxable/tax/total, paid/outstanding, due date, linked PO numbers, GRN
  numbers and received/accepted/rejected quantities; returns totals and `byMonth` summary.
- `buildVendorScorecard` / `buildVendorScorecards`:
  - orders: total, received, open, by-state counts, total value;
  - receipts: GRN count, received/accepted/rejected qty, rejection rate (bps), on-time/late
    delivery against PO `delivery_date` or `purchase_date + default_lead_days`, on-time rate,
    average receipt delay days and average lead-time days;
  - bills: count, total, paid, outstanding, open count;
  - payments: paid invoice payments (count/total), on-time vs late against payment due date,
    on-time rate, average delay days, paid advances count/total;
  - price trend per SKU (chronological PO line prices, weighted average, latest price, change bps
    vs previous purchase, direction up/down/flat);
  - flags: `high_rejection_rate` (≥5%), `late_deliveries`, `late_payments`, `price_increasing`
    (>5%), `open_bills`.

**Tryton / stores**
- `TrytonErp.listPurchaseOrdersForAnalytics`: all POs with lines (SKU, name, qty, unit price,
  purchase/delivery dates, state/shipment/invoice states, invoice ids).
- `TrytonErp.listSupplierBillsForAnalytics`: bills with `untaxed_amount`, `tax_amount`,
  `total_amount`, `amount_to_pay`, `purchases`; `SupplierBillSummary` extended with
  `untaxedMinor`/`taxMinor`.
- `GrnStore.listAll`; due dates resolved with saved bill schedule overrides; payments from
  `vendor_payment_store`.

**API (roles marketplace_operator / erp_operator / finance_operator / super_admin)**
- `GET /v1/admin/finance/reports/purchase-register?from=&to=&supplier_code=&include_draft=`
- `GET /v1/admin/finance/reports/vendor-scorecard?supplier_code=&as_of=&default_lead_days=`
  (404 for a supplier with no procurement data; 400 on bad dates/lead days).
- Admin proxy routes `api/admin/buildkart/finance/reports/purchase-register` and
  `.../vendor-scorecard` (`finance.configure`).

## Live QC (API `1be03d83-analytics`)

```
1  purchase-register 2026-12-01..2026-12-31 -> 200
   totals {billCount 2, taxableMinor 20000, taxMinor 0, totalMinor 20000,
           paidMinor 20000, outstandingMinor 0}
   byMonth [{month 2026-12, billCount 2, taxableMinor 20000, totalMinor 20000}]
   rows: invoice 6 BILL-IN-0002 2026-12-17 paid SUP-001 total 10000 paid 10000
         POs ["6"] GRNs ["GRN-000007"] recv/acc/rej 1/1/0 due 2026-12-17
         invoice 1 BILL-IN-0001 2026-12-17 paid SUP-001 total 10000 paid 10000
         POs ["1"] GRNs ["GRN-000004"] recv/acc/rej 1/1/0 due 2026-12-18
2  include_draft=1 -> 6 rows (draft invoices 2,3,4,5 for POs 2,3,4,5 with totals 50000/50000/
   50000/10000, paid 0)
3  supplier_code=SUP-002 -> 200 rows 0 totals 0
4  from 2026-12-18 -> 0 rows; reversed range -> 400; bad date -> 400
5  vendor-scorecard as_of 2026-12-18 -> 200 count 1 (SUP-001 Default Supplier)
   orders   {total 6, received 3, open 3, byState {done 2, processing 4}, totalValueMinor 180000}
   receipts {grnCount 4, receivedQty 8, acceptedQty 7, rejectedQty 1, rejectionRateBps 1250,
             onTimeCount 3, lateCount 1, onTimeRateBps 7500, averageReceiptDelayDays 0.25,
             averageLeadTimeDays 0.25}
   bills    {count 2, totalMinor 20000, paidMinor 20000, outstandingMinor 0, openCount 0}
   payments {paidCount 3, paidTotalMinor 16000, onTimeCount 2, lateCount 1, onTimeRateBps 6667,
             averageDelayDays 0.33, advanceCount 1, advanceTotalMinor 4000}
   priceTrend: ANKUR-GC-SHEET-10FT-0-40MM [5:2@50.00] latest 5000 avg 5000 change null flat
               EPCOS-2-5-MFD entries PO 1/3/4 @100.00 (12-17), PO 2/6 @100.00 (12-18);
               latest 10000 avg 10000 changeBps 0 flat
   flags ["high_rejection_rate","late_deliveries","late_payments"]
6  default_lead_days=2 -> receipts onTimeCount 4 lateCount 0 onTimeRateBps 10000
   averageReceiptDelayDays -1.75; flags ["high_rejection_rate","late_payments"]
7  unknown supplier -> 404; bad as_of -> 400; bad lead days -> 400
```

## Tests / commits

- Tests: **184 pass / 0 fail** across 29 files (6 new `purchase-analytics.test.ts` tests);
  `bunx tsc --noEmit` clean.
- Commit pushed: `1be03d83` (analytics module + Tryton readers + API + proxies).

## Remaining from the ERP gap plan

- **Phase 2 — inventory depth** (all unimplemented): stock transfers with in-transit state,
  batch/expiry/serial tracking, landed cost allocation, reorder levels + low-stock dashboard /
  suggested draft POs, stock count cycles + variance report, barcode scan input.
- **Journal voucher attachments + maker-checker approval workflow**.
- **Admin UI screens** for RFQ, GRN/3-way match, vendor payments, purchase register/vendor
  scorecard; **screen-QC refactors** of existing Procurement, Inventory requests, Stock valuation,
  Finance reports, Bank statements/reconciliation, Reconciliation, Settlement statements, COD screens.
- **Business inputs still blocking 0.2 / 0.5**: credible opening stock quantities per SKU and
  accountant opening trial balance/bank entries; real seller GSTIN profile; product `gst_rate`
  metadata + missing HSN; cleanup of stale Tryton product templates (e.g. `6LV4M-PM`).
