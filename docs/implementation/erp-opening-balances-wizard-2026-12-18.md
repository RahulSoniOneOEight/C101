# Opening balances wizard — opening stock (Phase 0.2) and opening trial balance (Phase 0.5) — 18 Dec 2026

Status: the P0 "Opening balances / opening stock wizard" screen is built, deployed and its
preview/validation paths are live-QC'd. Phases 0.2 and 0.5 still need the business data itself
(per-SKU physical counts and the accountant's opening trial balance / bank opening entries);
with those CSVs the wizard submits directly into the existing approval workflows.

## Production pins after this slice

| Surface | Image | Notes |
|---|---|---|
| Experience API + workers | `bazarbee-prod-experience-api:a7b982f3-openbal` | healthy |
| Medusa API + worker | `bazarbee-prod-medusa:a7b982f3-openbal` | healthy; admin bundle `mercur-admin-Dvw38fvB.js`; pin guard clean at HEAD |
| Env backups | `.env.bak-openbal-*`, `.env.bak-medusa25-*` | |
| Commits | `d3b749ff` (backend previews + pure module), `a7b982f3` (proxies + wizard screen) | pushed to `origin` and `bazarbee` |

## What was built

### Pure module `src/finance/opening-balances.ts` (+ 9 tests)
- `parseOpeningStockCsv(content, { defaultCompanyName })`:
  - Columns: `sku`, `counted_qty`/`qty` (non-negative integer), optional `company_name`/`company`
    (defaults to `BazarBee Trading` or the supplied default), optional `location_id`/`location`
    (positive integer), optional `seller_id`/`seller`; auto-detects comma/semicolon/tab delimiter
    and quoted CSV fields.
  - Validates SKU pattern, integer quantity, location id, rejects duplicate
    SKU+company+location rows, caps at 1000 rows; returns valid rows with row numbers, errors and
    totals (`rowCount`, `totalQuantity`, `byCompany`).
- `parseOpeningTrialBalanceCsv(content)`:
  - Columns: `account`/`code`, optional `description`, optional `party`, `debit`, `credit`
    (rupees, tolerating commas, `₹`, `INR`, spaces; max 2 decimals; blank = 0).
  - Each row needs exactly one non-zero side; rejects invalid account codes, duplicate
    account+party rows, negative/invalid amounts; caps at 500 lines; returns lines and totals
    (`debitMinor`, `creditMinor`, `differenceMinor`, `balanced`).
- `buildOpeningJournalPayload({company, journal, date, description, lines})`:
  - Validates company, journal, calendar date, at least two lines, one side per line, balanced
    totals (> 0), description length; builds the exact `POST /finance/vouchers` journal request
    payload (`kind: "journal"`, `lines` with `account`, optional `party`, `debit_minor`/
    `credit_minor`, optional `description`) with default description `Opening balances as of <date>`.

### Experience API preview endpoints (no writes)
- `POST /v1/admin/inventory/opening-stock/preview` (`erp_operator` / `finance_operator` /
  `super_admin`): body `{content, default_company_name?}` → `{preview: {rows, errors, totals}}`;
  422 empty content, 413 over 2 MB.
- `POST /v1/admin/finance/opening-balances/preview` (`finance_operator` / `super_admin`): body
  `{content, company?, journal?, date?, description?}` → `{preview, journal, journal_errors,
  company, journal_code, date}`; `journal` is the ready voucher request payload when parsing and
  balance checks pass, otherwise null with `journal_errors`.

### Admin proxies
- `POST /admin/buildkart/inventory/opening-stock/preview` (`inventory-adjustment.submit`).
- `POST /admin/buildkart/finance/opening-balances/preview` (`finance.configure`).

### Admin screen `/opening-balances` (Finance nav, rank 26)
Two tabs, both permission-aware (`useErpPermissions` + `PermissionNotice`) with confirm modals:
- **Opening stock (0.2)**: CSV upload or paste, "Fill template" / "Download template" (header
  with blank-qty example row), default company + reason fields, Preview & validate → KPI cards
  (valid rows, total quantity, quantity by company, validation error count), error list, rows
  table (SKU, counted qty, company, location, seller). Submit creates one pending stock count
  request per row via the existing `POST /admin/buildkart/inventory/counts` endpoint
  (`reason`, `company_name`, optional `location_id`/`seller_id`), shows per-row results (on-hand
  before, delta, status, request id/error) and links to Inventory requests to approve & post.
  Nothing posts from the wizard; stock and valuation change only after a different ERP operator
  approves and posts each request.
- **Opening trial balance (0.5)**: CSV upload or paste, template fill/download, company, journal
  code, opening date, optional description, Preview & validate → KPI cards (lines, debit, credit,
  difference, balanced, voucher payload built), error/unbalanced notices, lines table. Submit
  posts the built journal payload to `POST /admin/buildkart/finance/vouchers` as a pending
  maker-checker voucher request, shows voucher number/status/posting reference and links to
  Journal vouchers for a different finance operator to approve and post.

## Live QC evidence (Experience API `a7b982f3-openbal`)

```
1a. POST /v1/admin/inventory/opening-stock/preview (2 rows; EPCOS 6 @ BazarBee Trading loc 1,
    ANKUR 10 with blank company -> default BazarBee India loc 3 seller sel_demo) -> 200
    rows 2, errors [], totals {rowCount 2, totalQuantity 16,
    byCompany {BazarBee Trading 6, BazarBee India 10}},
    first {rowNumber 2, sku EPCOS-2-5-MFD, countedQty 6, companyName BazarBee Trading,
    locationId 1, sellerId null}
1b. invalid CSV (bad SKU, decimal qty, duplicate good-sku) -> 200, valid rows 1,
    errors: Row 3 sku "!" invalid; Row 4 counted_qty must be a non-negative integer;
    Row 5 duplicate opening stock row (first at row 2)
2a. POST /v1/admin/finance/opening-balances/preview (4 rows with quoted "1,25,000.00" debit and
    SUP-001 payable + capital credit) -> 200, lines 4,
    totals {lineCount 4, debitMinor 16500000, creditMinor 16500000, differenceMinor 0,
    balanced true}, journal kind journal, journal lines 4, journal_errors [],
    payload_line0 {account 1000, debit_minor 12500000, description Opening cash}
2b. unbalanced CSV (debit 100.00 / credit 90.00) -> 200, totals differenceMinor 1000,
    balanced false, journal null, journal_errors ["Opening trial balance is not balanced:
    debit 10000 != credit 9000 (minor units)."]
2c. row errors (both debit and credit; invalid account) -> 200, preview errors reported,
    journal null
2d. empty content -> 422 "CSV content is required."

Admin bundle mercur-admin-Dvw38fvB.js markers:
  path:"/opening-balances" present; Opening balances present; Opening trial balance (0.5)
  present; opening-stock/preview present; opening-balances/preview present;
  Submit stock count requests present.
Admin proxies signed-out:
  POST /admin/buildkart/inventory/opening-stock/preview -> 401
  POST /admin/buildkart/finance/opening-balances/preview -> 401
  GET  /admin/buildkart/me/permissions -> 401
Public: api /health 200, gobazarbee.com 200, ops.gobazarbee.com 302 (Cloudflare Access).
Tests: 224 pass / 0 fail, 1468 expect() calls, 35 files; tsc --noEmit exit 0; admin build clean.
```

## Limits / inputs still needed

- **Phase 0.2 data**: the wizard submits stock count requests only after the business provides
  per-SKU physical opening quantities (and company/location). The existing stock count endpoint
  accepts integer quantities only — fractional units would need an extension of that workflow.
  Until real counts are supplied, opening stock remains unposted.
- **Phase 0.5 data**: the accountant still needs to provide the opening trial balance (account,
  optional party/description, debit/credit) and bank opening entries; the wizard validates and
  queues the journal voucher for maker-checker approval.
- **Signed-in visual QC** on `ops.gobazarbee.com` is still pending for this screen (and the
  previous new panels) due to Cloudflare Access / SSO.
- Commit flows (creating pending stock count requests / opening voucher from the wizard) reuse
  the previously live-QC'd endpoints; they were not exercised against production with fake
  opening data to avoid polluting the ledger.
