# ERP plan — RFQ → supplier quotation comparison → award-to-PO (Phase 3.4) — 18 Dec 2026

Status: Phase **3.4** implemented, unit-tested and verified in production: RFQs with multiple
SKU lines, supplier quotations (price per line, lead time, validity, notes), comparison
(total ranking, per-line best price, expiry handling, target savings) and award-to-PO which
creates one confirmed Tryton purchase order per line with idempotent references.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:ad4ff74c-rfq2` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:7ad325dd-rfq` | healthy; RFQ proxies registered (`401`, not 404) |
| Env backups | `.env.bak-rfq-*`, `.env.bak-rfq2-*`, `.env.bak-medusa15-*` | |

## What was built

**Pure module `src/finance/rfq.ts`**
- `validateRfqInput`: title/notes/required_by + lines (`sku`, positive integer `quantity`,
  optional `target_unit_price` with <=2 decimals); duplicate SKU and malformed input rejected.
- `validateQuoteInput`: supplier code, lead time 0–365, optional `valid_until`, lines must cover
  every RFQ SKU exactly once (unknown/duplicate/missing rejected); decimal prices parsed to paise
  (no float math) and line/total amounts computed (`quantity × unit_price`).
- `compareQuotes`: ranks quotes by total asc → lead time asc → supplier code; flags `expired`
  (`valid_until < as_of`), `isLowestTotal`, `isRecommended` (cheapest non-expired quote; falls
  back to cheapest overall when every quote is expired); per-line lowest price/winners;
  savings vs target (null if any RFQ line has no target); `varianceToBestMinor`.
- `awardQuote`: blocks awarded/cancelled RFQs, incomplete quotes and expired quotes (unless
  `allow_expired=true`); returns award lines and total.

**Store `src/store/rfq-store.ts`** (Postgres `buildkart_experience`)
- `rfq` (id, seq, `rfq_number` `RFQ-000001`, title, notes, required_by, status
  open/quoted/awarded/cancelled, lines jsonb, awarded_quote_id, award_result jsonb) and
  `rfq_quote` (unique `(rfq_id, supplier_code)`, supplier name, lead_time_days, valid_until,
  lines jsonb, total_minor, created_by). Adding a quote moves `open → quoted`; re-quoting the
  same supplier updates the existing row (same id).

**Tryton (`TrytonErp.createPurchaseOrders` + API)**
- Pre-validates the supplier and every SKU (existence **and** `account_category` availability)
  before creating any purchase order; creates one confirmed/processed PO per line with reference
  `RFQ-000002-L1`, `RFQ-000002-L2`, … — references make retries idempotent (existing reference
  returns the existing purchase).
- API (roles erp_operator/super_admin for writes, marketplace/erp/finance/super_admin for reads):
  - `POST /v1/admin/procurement/rfqs` → 201 `{rfq}`; `GET /v1/admin/procurement/rfqs?status=&limit=`
  - `GET /v1/admin/procurement/rfqs/{id}` (id or `RFQ-000001`) → `{rfq, quotes, comparison}`
  - `GET /v1/admin/procurement/rfqs/{id}/comparison?as_of=YYYY-MM-DD`
  - `POST /v1/admin/procurement/rfqs/{id}/quotes` → 201/200 `{quote, created, comparison}`
  - `POST /v1/admin/procurement/rfqs/{id}/award` `{quote_id, allow_expired?}` → `{rfq, award}` with
    `award.purchases`; 409 `rfq-already-awarded` (with existing `award_result`) / `rfq-closed` for
    quotes after award; 422 expired/incomplete/closed; 404 unknown RFQ/quote; 400 missing quote_id.
  - Admin proxy routes `api/admin/buildkart/procurement/rfqs...` (inventory-adjustment read/submit).

### Fixes found by live QC (`ad4ff74c`)
- `createPurchaseOrders` now checks every SKU's product account category before creating any PO;
  the first QC attempt picked a stale SKU (`6LV4M-PM`, one of the 8 pre-merge templates without
  a GOODS category) and created PO #3 for line 1 before failing on line 2. With the fix the same
  scenario returns `502 award-po-failed "SKU(s) without a product account category: 6LV4M-PM …"`
  and creates no PO.
- RFQ comparison/award default `as_of` uses `indiaDate()` (IST business date) so expiry checks
  don't flip a day early around UTC midnight.

## Live QC (API `ad4ff74c-rfq2`; Tryton SQL verification)

RFQ-000002 (`QC RFQ 2 - capacitors and roofing sheets`, 2 lines: EPCOS-2-5-MFD ×5 target ₹110,
ANKUR-GC-SHEET-10FT-0-40MM ×2 target ₹60; target total 67,000 paise):

```
1  create RFQ -> 201 RFQ-000002 status open, 2 lines
2  invalid RFQ (qty 0 + duplicate SKU) -> 422
3  quote A SUP-001 (100.00, 50.00) -> 201 total 60000 recommended SUP-001 60000
4  quote B SUP-002 (95.00, 65.00)  -> 201 total 60500 recommended SUP-001 60000
5  quote C SUP-003 (110.00, 60.00) -> 201 total 67000
6  quote D SUP-004 (90.00, 45.00, valid_until 2026-12-01) -> 201 total 54000
7  comparison as_of 2026-12-18 -> 200 targetTotal 67000, recommended SUP-001 60000,
   savings 7000, expired [quote D]
   rank 1 SUP-004 54000 expired true lowest true recommended false savings 13000
   rank 2 SUP-001 60000 expired false recommended true savings 7000 (lowest line 2)
   rank 3 SUP-002 60500 savings 6500 (lowest line 1: 95.00)
   rank 4 SUP-003 67000 savings 0
   lineBest: EPCOS-2-5-MFD 95.00 [SUP-002]; ANKUR-GC-SHEET-10FT-0-40MM 50.00 [SUP-001]
8  comparison as_of=2026-11-30 -> 200 expired [], recommended SUP-004 54000
9  quote missing line -> 422; unknown SKU -> 422; re-quote SUP-001 -> 200 created false same id
10 award expired quote D -> 422 "Quote from SUP-004 expired on 2026-12-01 (as of 2026-12-18)…"
11 award quote A -> 200 rfq status awarded, awardedQuote true, supplier SUP-001 total 60000:
   purchases PO #4 RFQ-000002-L1 processing ₹500.00 (5 × EPCOS 100.00)
             PO #5 RFQ-000002-L2 processing ₹100.00 (2 × ANKUR sheet 50.00)
12 award again -> 409 rfq-already-awarded (2 purchases in award_result)
13 quote after award -> 409 "RFQ RFQ-000002 is awarded; quotes can no longer be added."
14 list awarded -> count 1 ["RFQ-000002"]
15 award stale SKU guard (EPCOS + 6LV4M-PM) -> 502 "SKU(s) without a product account category:
   6LV4M-PM (configure them in Tryton before awarding)" (no PO created)
16 unknown RFQ detail/award -> 404; missing quote_id -> 400
```

Production records created by QC:
- `RFQ-000002` awarded → POs #4 (`RFQ-000002-L1`, EPCOS ×5 @100) and #5 (`RFQ-000002-L2`,
  ANKUR-GC-SHEET-10FT-0-40MM ×2 @50), both `processing` / `waiting` / invoice `pending`
  (no receipt, bill posting, stock or GL movement).
- `RFQ-000001` (first attempt, stale SKU) stays `quoted` with orphan draft-processing PO #3
  (`RFQ-000001-L1`, EPCOS ×5 @100) created before the pre-validation fix — no stock/GL effect.
- `RFQ-000003` (`QC RFQ stale SKU guard`) stays `quoted` (award rejected by pre-validation).

## Tests / commits

- Tests: **168 pass / 0 fail** across 27 files (9 new `src/finance/rfq.test.ts` tests);
  `bunx tsc --noEmit` clean.
- Commits pushed: `7ad325dd` (RFQ + comparison + award + proxies), `ad4ff74c` (SKU category
  pre-validation + IST as_of).

## Still open

- **Phase 3.5–3.6**: vendor payment scheduling (due dates, advances, partial payments, payment
  run), purchase register & vendor scorecard.
- **Phase 2** (transfers, batch/expiry, landed cost, reorder levels, cycle counts, barcode),
  journal voucher attachments/approval, admin UI screens for RFQ/GRN/3-way match and screen-QC
  refactors of existing screens.
- **Business inputs**: 0.2 opening stock quantities, 0.5 opening balances, real seller GSTIN
  profile, product `gst_rate` metadata + missing HSN; catalogue cleanup for the 8 stale Tryton
  templates (e.g. `6LV4M-PM` lacks a product account category).
