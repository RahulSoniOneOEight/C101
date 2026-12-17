# ERP plan — implementation progress + blockers — 18 Dec 2026

Status: first slice of the plan shipped; Phase 0 catalogue bootstrap is blocked on a Tryton
administrator permission change.

## Shipped (API `ffeb808f-fin`, pin guard OK, healthy)

| Plan item | What shipped | Evidence |
|---|---|---|
| **1.5 TCS rate to data** | `finance_tax_config` table + `FinanceConfigStore` (`src/store/finance-config-store.ts`, `src/finance/tax-config.ts`); `postCodDues` and `enqueuePrepaidSales` read the effective TCS 194-O rate (default 50 bps fallback) and format notes dynamically. Endpoints `GET /v1/admin/finance/tax-config`, `POST /v1/admin/finance/tax-config/tcs` (dated rows, `(rate_bps, effective_from, reason)`), admin proxy routes under `api/admin/buildkart/finance/tax-config*`. | `bun test`: **96 pass / 0 fail** (new `tax-config.test.ts` — 10 tests: picker, validation incl. invalid calendar date, formatting). Live QC in production container: GET 200 (effective 50 bps, 0 history) · invalid rate 422 · invalid date 422 · future-dated 75 bps row 201 → history 1 row, effective today still 50 · test row deleted (table back to 0 rows). |
| **1.6 Outbox monitor API** | `TrytonPostingOutbox.list()` / `.counts()` with timestamps; `GET /v1/admin/finance/outbox?status=&limit=`, `POST /v1/admin/finance/outbox/retry {reference}` (only `failed` entries, 409 otherwise); admin proxy routes `api/admin/buildkart/finance/outbox` + `/retry`. | Live QC: GET outbox 200 counts all 0, items 0 · `?status=failed` 200 · retry unknown ref 404 · retry without reference 400 "A posting reference is required." |

Admin proxy routes live in the repo; the Medusa image (`bazarbee-prod-medusa:673da5f4-pickup5`) was
not rebuilt in this slice, so the admin console proxies are not yet reachable from the browser.

## Blocked — Phase 0.1 (catalogue → Tryton)

`services/experience-api/src/scripts/tryton-bootstrap-catalogue.ts` is written (syncs all active
SKUs into Tryton `product.template`, marks them `purchasable`/`salable` with Unit UoM and the
"Goods" `product.category` carrying the Trading company's 4000/5000 accounts).

Blocker found when running it against production Tryton:
- `BazarBee Trading Service` / India service users are **not allowed to create `product.category`**
  (Tryton `UserError: You are not allowed to access "Product Category"`).
- The primary `TRYTON_USERNAME` login can log in but sees **0 `product.category` rows and no
  company-2 accounts** (its user is scoped to company 1 only), even with
  `context = {company: 2, companies: [1, 2]}`.

What is needed from a Tryton administrator (one-time, ~2 minutes in Tryton/Sao):
1. Create a `product.category` with code **GOODS**, name "Goods".
2. On the `BazarBee Trading` company, set its **expense account 5000 (Purchases - Goods)** and
   **revenue account 4000 (Sales - B2C Goods)** (table `product_category_account`).
3. Grant the `BazarBee Trading Service` user write access to `product.category` and
   `product.template` (or give the integration user full product-category access).
4. Add supplier parties with a `code` + address + `account_payable = 2000` (Phase 0.3) — e.g.
   through the same Tryton admin session or a supplier seed script once (3) is granted.

Then re-run (idempotent): `docker exec bazarbee-production-experience-api-1 bun run src/scripts/tryton-bootstrap-catalogue.ts`
(script copied into the container; backup of Tryton before any change:
`/opt/bazarbee-production/backups/buildkart_tryton-before-catalogue-sync-20261217T201009Z.dump`).

## Not started yet from the plan

- Phase 0.2 opening stock, 0.5 opening TB — need Phase 0.1 + stock quantity decision (Medusa
  `inventory_level` sums are the likely source).
- Phase 1.1–1.4, 1.7 (GST pack, e-invoice queue, AR/AP ageing, journal voucher, drill-down).
- Phase 2 (transfers, batch/expiry, landed cost, reorder, cycle counts, barcode).
- Phase 3 (PO detail, GRN/QC/3-way match, RFQ, payment scheduling, vendor scorecard).
- Screen QC refactors and new screens from the plan.
