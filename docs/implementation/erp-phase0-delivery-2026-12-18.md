# ERP plan — Phase 0 delivery (catalogue, vendors, procurement live) — 18 Dec 2026

Status: **Phase 0.1 and 0.3 done and verified in production.** Blocker from the previous note was
solved with the repo's documented Tryton provisioning pattern (`trytond-console -f …` as admin),
no manual admin needed.

## What changed in production Tryton (`buildkart_tryton`)

| Item | Result |
|---|---|
| `product.category` | GOODS / "Goods" created (id 1), `accounting = true`; `product_category_account` row for BazarBee Trading (company 2): expense 84 = 5000 Purchases - Goods, revenue 76 = 4000 Sales - B2C Goods |
| `product.template` | **102 of 102 active SKUs** exist with `purchasable = true`, `salable = true`, `purchase_uom`/`sale_uom` = Unit, `account_category = GOODS` (110 templates total; 8 stale non-catalogue rows from older offers stay unflagged) |
| Supplier party | `SUP-001` "Default Supplier" (id 7) with one address (`party.address`: Banswara, 327001, country India id 1 created on demand — Tryton had 0 countries) and `account_payable` 2000 for Trading |
| `country.country` | India (IN / IND) created (id 1) |

Tool: `services/backend/scripts/tryton/provision-catalogue.py` (idempotent; run via
`trytond-console … -f` with `/tmp/catalogue-skus.json` generated from the live storefront
catalogue). Backup before the Tryton work:
`/opt/bazarbee-production/backups/buildkart_tryton-before-catalogue-sync-20261217T201009Z.dump`.

## Live QC (production API `ffeb808f-fin`, in-container)

```
1. GET /v1/admin/procurement/purchases        -> 200, count 0
2. POST /v1/admin/procurement/purchases       -> 201
   {supplier_code: SUP-001, sku: EPCOS-2-5-MFD, quantity: 1, unit_price: "100.00", reference: QC-PHASE0-…}
   PO: {"id":1,"number":"1","state":"processing","total":"100.00","lines":1}
3. GET /v1/admin/procurement/purchases        -> 200, count 1
SQL checks: templates_with_category=102, purchasable=102, supplier_addresses=1, category_accounts=1
```

PO #1 is a real draft-processing procurement order for a test SKU (₹100) — it has not been
received, billed or paid, so no stock or GL movement was created. Cancelling/ignoring it has no
accounting effect.

## Still open from Phase 0

- **0.2 Opening stock** — quantities to load need a business decision: sum of Medusa
  `inventory_level.stocked_quantity` across active items is ~1.385 billion (legacy test data),
  not a credible opening stock figure. Needs a clean count per SKU (or explicit approval to use
  a chosen value) before posting opening stock into Tryton.
- **0.4 Outbox drain on live orders** — outbox is empty (no posting failed or pending); the
  monitor API (`GET /v1/admin/finance/outbox`, retry) is live in the API; admin proxy routes are
  in the repo and go live with the next Medusa image rebuild.
- **0.5 Opening trial balance / bank entries** — needs accountant opening balances.
