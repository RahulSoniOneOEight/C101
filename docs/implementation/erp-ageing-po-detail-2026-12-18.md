# ERP plan — AR/AP ageing + PO detail live; proxies deployed — 18 Dec 2026

Status: Phase 1.3 (AR/AP ageing API) and Phase 3.1 (purchase order detail API) implemented and
verified live; Medusa image rebuilt so every finance/procurement admin proxy route is reachable.

## Production pins after this slice

| Surface | Image |
|---|---|
| Experience API + event workers | `bazarbee-prod-experience-api:dc6f5852-fin5` (healthy / running) |
| Medusa API + worker | `bazarbee-prod-medusa:03c85405-fin3` (healthy / running) |
| Web | `bazarbee-prod-web:673da5f4-pickup-order` (unchanged) |
| Env backups | `.env.bak-fin3-*`, `.env.bak-fin4-*`, `.env.bak-fin5-*` |

## Phase 1.3 — AR/AP ageing (`src/finance/ageing.ts` + API)

- Pure builder: `daysOverdue` / `bucketForDaysOverdue` (current, 1-30, 31-60, 61-90, 90+),
  `parseTrytonMinor` (Tryton decimal → paise), `openAmountMinor`, `buildAgeingReport(lines, asOf, kind)`
  grouped by party code (`UNALLOCATED` fallback), sorted by total, filter `receivable|payable|both`.
- `GET /v1/admin/finance/reports/ageing?kind=both|receivable|payable&as_of=YYYY-MM-DD&company=<Tryton company>`
  (roles super_admin / finance_operator): resolves the Tryton company, reads posted unreconciled
  `account.move.line` rows, keeps receivable/payable accounts from `account.account.type`, returns
  `{ report, company, open_lines_scanned }`. Admin proxy route
  `api/admin/buildkart/finance/reports/ageing` (`reconciliation.read`).
- Tests: `ageing.test.ts` — bucket boundaries, calendar-day diff, Tryton decimal parsing, grouping,
  kind filters, closed/credit lines ignored, unallocated party (105 tests pass overall).

Live QC (in-container, API `dc6f5852-fin5`):

```
1. GET ageing?kind=both&as_of=2026-12-18 -> 200 asOf 2026-12-18 total 0 parties 0 scanned 2
2. GET ageing?kind=receivable             -> 200 buckets all 0
3. GET ageing?kind=payable&company=BazarBee Trading -> 200 total 0
4. GET ageing?company=NoSuchCompany       -> 404 Unknown Tryton company
```

(The 2 scanned lines are the two sides of the manual QC journal — accounts 5040/1110, not
receivable/payable, so they are correctly excluded; no AR/AP items exist yet.)

## Phase 3.1 — purchase order detail

- `GET /v1/admin/procurement/purchases/{id}` (roles marketplace_operator / erp_operator /
  super_admin) returns `tradingErp.getPurchase(id)`; Tryton missing-record errors map to 404.
  Admin proxy `api/admin/buildkart/procurement/purchases/[id]` (`inventory-adjustment.read`).
- Live QC: `GET /purchases/1` → 200 with `{id:1, number:"1", state:"processing", totalAmount:"100.00",
  lines:[{sku:"EPCOS-2-5-MFD", quantity:"1", unitPrice:"100.00", amount:"100.00"}],
  invoices:[{id:1, state:"draft", totalAmount:"100.00"}], moves:[{id:19, state:"draft", quantity:"1"}]}`
  · `GET /purchases/99999` → **404**.

## Medusa image `03c85405-fin3` — all new admin proxies registered

Unauthenticated probes inside the container return `401 Unauthorized` (route exists, auth enforced):

```
/admin/buildkart/finance/journal-entries   -> 401
/admin/buildkart/finance/reports/ageing    -> 401
/admin/buildkart/procurement/purchases/1   -> 401
/admin/buildkart/finance/outbox            -> 401
/admin/buildkart/finance/tax-config        -> 401
```

Public hosts: api health 200, web 200, seller 302 (Access), ops 302 (Access).
Commits: `03c85405` (ageing + PO detail), `27c043c2` (ageing query fix), `dc6f5852` (404 mapping).

## Remaining plan items (not started)

- **0.2 opening stock quantities** — needs a credible per-SKU count from the business (Medusa
  `inventory_level` sums ~1.38 bn are legacy noise).
- **0.5 opening trial balance / bank opening entries** — accountant opening balances.
- **1.1 GST returns pack, 1.2 e-invoice/e-way queue, 1.7 report drill-down**.
- **Phase 2** (transfers, batch/expiry, landed cost, reorder, cycle counts, barcode).
- **Phase 3.2–3.6** (GRN partial/QC, 3-way match, RFQ, payment scheduling, vendor scorecard).
- **Screen QC refactors + new admin screens** (vendor master, PO detail, journal voucher, ageing,
  outbox monitor, tax config, etc.).
