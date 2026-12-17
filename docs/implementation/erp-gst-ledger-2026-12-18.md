# ERP plan — GST returns pack + account ledger drill-down live — 18 Dec 2026

Status: Phase **1.1 (GST returns pack)** and **1.7 (account-ledger drill-down + voucher detail)**
implemented, unit-tested and verified in production. Found and fixed a real Tryton JSON-RPC
serialization issue that silently zeroed Decimal/date values in ageing and ledger.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:7e97be66-ledger2` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:b351e63e-ledger` | healthy; 2 commits behind branch HEAD (only experience-api fix after it), pin guard OK |
| Env backups | `.env.bak-gst-*`, `.env.bak-medusa8-*`, `.env.bak-ledger-*`, `.env.bak-ledger2-*` | |

## Phase 1.1 — GST returns pack (`src/finance/gst-returns.ts` + exports)

**Source:** completed order groups in the sales register (`correlation.medusa_order_group`), enriched
with product metadata (`hsn_code`, `gst_rate`, `unit_of_measure`, title) read from the commerce DB
`product` table (includes draft/archived order products; storefront API as fallback).

**Logic (pure, tested):**
- State/GSTIN helpers: 38 GST state codes + name aliases, 15-char GSTIN validation and state
  extraction, PIN-code prefix fallback when the shipping province is missing, place-of-supply
  priority GSTIN → buyer state → province → PIN.
- GST-inclusive split: `taxable = round(gross × 100 / (100 + rate))`, `tax = gross − taxable`;
  intra-state CGST (floor) + SGST (remainder), inter-state IGST. Freight charged on an order is a
  separate taxable line (SAC 996812, 18%).
- Order-level discount is allocated proportionally across goods lines with largest-remainder
  rounding so allocated paise equal the discount exactly and line gross sums equal the order total.
- Output: invoice-wise outward supplies register (B2B/B2C, POS, inter/intra, line tax split),
  HSN summary, GSTR-3B working (`3.1(a)` outward taxable supplies by rate), totals, deduplicated
  warnings (`pos_missing`, `gstin_invalid`, `hsn_missing`, `gst_rate_default`, `order_total_mismatch`,
  `empty_order`, `no_orders`).
- Exports: XLSX workbook (`Outward Supplies`, `HSN Summary`, `Tax Summary (3B)`) and CSV downloads
  (`csv`, `hsn-csv`, `tax-csv`).

**API (roles `super_admin` / `finance_operator`):**
- `GET /v1/admin/finance/gst/returns?period=YYYY-MM&seller_state=08|Rajasthan`
- `GET /v1/admin/finance/gst/returns/export?period=YYYY-MM&format=xlsx|csv|hsn-csv|tax-csv`
- Admin proxies (permission `finance.configure`): `api/admin/buildkart/finance/gst/returns` and
  `.../returns/export` (live probes return `401 Unauthorized`, registered not 404).

**Live QC (API `7e97be66-ledger2`, in-container):**

```
1. GET returns?period=2026-11 -> 200 | scanned 14 order groups, 8 product lookups
   totals: 14 docs, 31 lines, 0 B2B / 14 B2C, 6 intra / 8 inter
   taxable 9115403, cgst 270804, sgst 270807, igst 1099160, tax 1640771, gross 10756174
   (gross equals SQL sum of order amounts.total for Nov = 10756174)
   HSN summary: 9 rows (8532/PCS, 13948038, 34929781, 41577882, 46462582, 996812 freight, UNSPECIFIED …)
   warnings: gst_rate_default 8 SKUs, hsn_missing 8 (AquaTek product has no HSN in catalogue)
2. GET returns?period=2026-12 -> 200 | 1 order BK-261212-QD1VCM, POS 08 intra, HSN 8532/PCS
   taxable 8856, cgst 797, sgst 797, tax 1594, gross 10450
3. GET returns?period=2026-10 -> 200 empty, warning no_orders
4. period=2026-1 -> 400 "period must be YYYY-MM."
5. seller_state=Atlantis -> 400 "seller_state must be a GST state code or name."
6. seller_state=Karnataka -> 200 seller 29 Karnataka; Dececember order flips to IGST 1594
7. exports (2026-11): csv 5342 B (`gstr1-outward-supplies-2026-11.csv`), hsn-csv 704 B
   (`gstr1-hsn-summary-2026-11.csv`), tax-csv 302 B (`gstr3b-outward-tax-2026-11.csv`),
   xlsx 12260 B (`gst-returns-2026-11.xlsx`, PK zip magic) — all 200 with attachment headers
8. format=pdf -> 400 "format must be xlsx, csv, hsn-csv or tax-csv."
```

## Phase 1.7 — account ledger drill-down (`src/finance/ledger.ts` + API)

- `buildAccountLedger`: filters posted lines to `[from, to]`, sorts by date/move/line, computes
  opening balance, per-line running balance (debit-positive), debit/credit totals and closing.
- `buildVoucherDetail`: full move view with account/party names, totals and `balanced` flag.
- `GET /v1/admin/finance/reports/ledger?account=5040&period=YYYY-MM` (or `from`/`to`, `company`);
  opening balance computed from posted lines before `from`.
- `GET /v1/admin/finance/moves/{id}?company=` returns the voucher; missing move mapped to 404.
- Admin proxies: `api/admin/buildkart/finance/reports/ledger`, `.../finance/moves/[id]`
  (live probes `401 Unauthorized`).

**Live QC:**
```
1. ledger 5040 @ 2026-12 -> 200 | opening 0, closing 100
   - 2026-12-18 BBI-000001 MISC manual:2026-12-18:qc-posting-1 dr 100 cr 0 running 100 moveId 1
2. ledger 1110 @ 2026-12 -> 200 | dr 0 cr 100 running -100, closing -100
3. ledger 5040 @ 2026-11 -> 200 empty
4. ledger 5040 from 2026-12-19 -> 200 opening 100, no lines, closing 100
5. move 1 -> 200 BBI-000001 posted 2026-12-18 MISC; lines: 5040 Rounding dr 100, 1110 Cash cr 100;
   totals debit 100 credit 100 balanced true; drill from ledger row moveId 1 → voucher 200
6. unknown account -> 404 "Unknown account code: 99999"; missing move -> 404
```

## Fix — Tryton JSON-RPC Decimal/date wrappers (`7e97be66`)

Tryton's JSON-RPC returns `Decimal` as `{__class__:"Decimal", decimal:"1.00"}` and dates as
`{__class__:"date", year, month, day}`. `parseTrytonMinor`/`parseTrytonDate` in
`src/finance/ageing.ts` now parse these wrappers plus plain strings/numbers (with tests), and the
ageing API maps receivable/payable control accounts via `account.account.type` flags
(Tryton 8 relation: company 1 = 2 receivable + 1 payable accounts; Trading = 2 + 5). This fixed
zeroed amounts/dates in the Phase 1.3 ageing API and ledger. Ageing live check after fix:
`kind=both -> 200 total 0 parties 0 scanned 0` (no AR/AP move lines yet; manual journal uses
5040/1110 which are correctly excluded), Trading payable -> 200.

## Commits / tests

- `40f57c76` GST returns pack API + workbook + proxies (note: also picked up three unrelated admin
  page edits present in the shared worktree).
- `ea00d705` commerce-DB catalogue metadata lookup for draft/archived order products.
- `b351e63e` ledger drill-down + voucher detail APIs and proxies.
- `7e97be66` Tryton Decimal/date parsing fix for ageing and ledger.
- Tests: **126 pass / 0 fail** across 22 files; `bunx tsc --noEmit` clean.

## Still open (unchanged from plan)

- **0.2 opening stock quantities** and **0.5 opening trial balance/bank entries** — business inputs.
- **1.2 e-invoice/e-way bill queue**, **1.3 party statement**, **1.4 credit/debit notes + attachment/approval**
  (manual journal API exists), **1.5 TCS config screen**, **1.6 outbox screen**.
- **Phase 2** (transfers, batch/expiry, landed cost, reorder, cycle counts, barcode) and
  **Phase 3.2–3.6** (GRN/QC/3-way match, RFQ, payment scheduling, purchase register/scorecard).
- **Admin screens + screen QC refactors** — none built yet; all new APIs are proxy-registered only.
- Product catalogue data: `gst_rate` metadata is not populated (18% fallback used with warnings) and
  one legacy product (`AquaTek Western Toilet Commode` / `OFFER-TGK7-...`) has no `hsn_code`.
