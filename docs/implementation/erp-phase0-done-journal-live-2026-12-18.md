# ERP plan — Phase 0.1/0.3 done, manual journal live — 18 Dec 2026

Status: Phase 0 catalogue + vendor foundations are **done in production**; Phase 1.4 manual
journal entry is live and posted the **first balanced Tryton journal move**; admin proxy routes
for outbox monitor and TCS config are live in the Medusa image.

## Production state after this slice

| Surface | Image / pin |
|---|---|
| Experience API + event workers | `bazarbee-prod-experience-api:8e4c84e2-fin2` (healthy) |
| Medusa API + worker | `bazarbee-prod-medusa:067d0de3-fin` (healthy) |
| Web | `bazarbee-prod-web:673da5f4-pickup-order` (unchanged) |
| Tryton data | backup `/opt/bazarbee-production/backups/buildkart_tryton-before-catalogue-sync-20261217T201009Z.dump` |

## Phase 0.1 + 0.3 — catalogue & procurement foundations (done)

Tool: `services/backend/scripts/tryton/provision-catalogue.py` run through
`trytond-console … -f` (same documented pattern as the other provisioning scripts), with
`/tmp/catalogue-skus.json` generated from the live storefront `/v1/products` (102 active SKUs).

| Check | Result |
|---|---|
| `product_category` | `1 / GOODS / Goods`, `accounting = true` |
| `product_category_account` | category 1, company 2 (Trading): expense 84 (5000 Purchases - Goods), revenue 76 (4000 Sales - B2C Goods) |
| Active SKU templates | **102 / 102** with `purchasable`, `salable`, `purchase_uom`, `sale_uom`, `account_category = GOODS` (110 templates total; 8 stale pre-merge codes stay unflagged) |
| Supplier | `SUP-001` "Default Supplier" (party 7) with one `party.address` (Banswara 327001, country India) and `account_payable = 2000` |
| Country | `country.country` India (IN / IND) created — Tryton had none |
| Live procurement | `POST /v1/admin/procurement/purchases {supplier_code: SUP-001, sku: EPCOS-2-5-MFD, quantity: 1, unit_price: "100.00"}` → **201** PO `id 1, number 1, state processing, total 100.00`; list returns 1 purchase. Not received/billed/paid, so no stock or GL effect |

## Phase 1.4 — manual journal entry (live, API `8e4c84e2-fin2`)

- `src/finance/journal-entry.ts` — `buildJournalPosting`: validates company / journal code / valid
  calendar date / description, ≥2 lines, exactly one of debit/credit per line, non-negative
  integer minor units, balanced non-zero total, optional party, stable auto reference
  `manual:<date>:<hash>` or explicit reference (`[A-Za-z0-9:._/-]{4,120}`).
- `POST /v1/admin/finance/journal-entries` — validates, enqueues into `tryton_posting_outbox`,
  drains pending, returns the entry (`201 posted`, `502` queued-but-failed with `lastError`,
  `200 duplicate:true` for a known reference). Admin proxy route added
  (`api/admin/buildkart/finance/journal-entries`, `finance.configure`).
- Journal is matched by **Tryton journal code** (`MISC`, `ADJ`, `CASH`, … — e.g. `MISC` =
  Miscellaneous); an unknown code fails with `Unknown journal: …` and stays retryable in the outbox.

Live QC (in-container):

```
1. outbox before           -> {"pending":0,"posting":0,"posted":0,"failed":0}
2. unbalanced (100 vs 90)  -> 422 "Unbalanced entry: debit 100 ≠ credit 90 (minor units)."
3. bad reference           -> 422 "reference may contain letters, digits and : . _ / - (4–120 chars)."
4. first post with journal name "Miscellaneous" -> 502 failed "Unknown journal: Miscellaneous"
   (journal must be the code `MISC`; failed row deleted from outbox in cleanup)
5. post {journal:"MISC", date:"2026-12-18", ref:"manual:2026-12-18:qc-posting-1",
         debit 5040 Rounding Differences 100, credit 1110 Cash - Office 100}
   -> 201 posted:true, entry id 2, moveId 1, moveNumber "BBI-000001"
6. repost same reference   -> 200 duplicate:true, moveNumber BBI-000001
7. GET outbox?status=posted -> {"posted":1,...}, top ref manual:2026-12-18:qc-posting-1
Tryton: account_move id 1 | BBI-000001 | posted | manual:2026-12-18:qc-posting-1 ; account_move_line = 2
```

That ₹1 rounding entry is the first real balanced GL move in production Tryton; it can be reversed
with a mirror manual entry if the accountant prefers a clean opening.

Tests: `bun test` **99 pass / 0 fail** (new `journal-entry.test.ts` — 3 tests / balanced build,
explicit reference + party, unbalanced/zero/one-sided/fractional/bad date/ref rejections).

## Admin proxy routes in the Medusa image (`067d0de3-fin`)

`/admin/buildkart/finance/outbox`, `/admin/buildkart/finance/tax-config`,
`/admin/buildkart/procurement/purchases` → `401 Unauthorized` unauthenticated (registered, not
404). The `journal-entries` proxy merged one commit later (`8e4c84e2`); it goes live with the next
Medusa rebuild. Public hosts after deploy: api 200, web 200, seller 302, ops 302.

## Still open

- **0.2 opening stock** — needs a credible per-SKU count (Medusa `inventory_level` sums ~1.38
  billion are legacy noise); then `stock_inventory` + count posting per seller location.
- **0.5 opening trial balance / bank opening entries** — accountant opening balances.
- **Phase 1.1/1.2 GST reports + e-invoice queue, 1.3 AR/AP ageing, 1.7 reports drill-down**;
  **Phase 2** inventory depth; **Phase 3** purchase depth; **screen QC refactors/new screens** —
  not started.
