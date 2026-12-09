# Production authorization — 2026-12-09

## Authorization

The business owner instructed: **"can skip staging and work on production"** on
2026-12-09. This is treated as authorization to deploy the verified accounting and
inventory slice directly to production, bypassing staging.

## Scope

- Tryton release image with `account_payment`, `account_statement`,
  `account_stock_continental`, `purchase`, `purchase_request`, `product_cost_fifo`
  and `bazarbee`.
- Dedicated `bazarbee.india` / `bazarbee.trading` service users and company isolation.
- Experience API image with the finance/stock/outbox code.
- Medusa image with the admin finance/procurement proxies and bundled admin panel.
- Production database provisioning: roles, service users, costing and idempotency
  indexes.
- Storefront, workspace and CMS images are unchanged.

## Release

- Commit: `a011ca45` (accounting/inventory release candidate).
- Tryton image: `bazarbee-prod-tryton:4de8d378-tryton`
  (`sha256:1d200a25352eb388e14c30cd735a4b47bf112fac00de832002605f4ebc5a6da2`).
- Experience API image: `bazarbee-prod-experience-api:a011ca45-finance`.
- Medusa image: `bazarbee-prod-medusa:a011ca45-finance`.

## Backup before changes

- Directory: `/opt/bazarbee-production/backups/prod-20261209T173932Z`
- `buildkart_tryton.dump` — 1.2 MB, 2,127 restore entries,
  SHA-256 `5705038459960905ff05d9bb23d79a8c99739b5f3801afcdde871ae72a3539d7`.
- Compose file, `.env`, `trytond.conf` and `/etc/bazarbee-production` archived.

## Rollback

- Restore `PROD_TRYTON_IMAGE=bazarbee-prod-tryton:2ada747`,
  `PROD_EXPERIENCE_IMAGE=bazarbee-prod-experience-api:dcffadab-category-handle`,
  `PROD_MEDUSA_IMAGE=bazarbee-prod-medusa:dcffadab-import-preflight`.
- Recreate the affected services.
- If the schema migration fails, restore the database dump before restarting
  Tryton. Do not delete the backup or posted documents.
- Disable `TRYTON_POSTING_ENABLED` to stop new posting while triaging.

## Production baseline at authorization

- Tryton: `2ada747`, 0 accounting moves, 17 stock moves.
- Companies: BazarBee India (1), BazarBee Trading (2).
- Only the `admin` user exists; no BazaarBee service users.
- Active modules omit `account_payment`, `account_statement`,
  `account_stock_continental`, `product_cost_fifo` and `bazarbee`.

## Deployment record (2026-12-09)

Deployed between 17:44 and 17:49 UTC on the production host.

### Images pinned and running

| Service | Image |
|---|---|
| `tryton` | `bazarbee-prod-tryton:4de8d378-tryton` |
| `experience-api`, `event-workers` | `bazarbee-prod-experience-api:a011ca45-finance` |
| `medusa-api`, `medusa-worker` | `bazarbee-prod-medusa:a011ca45-finance` |

`production-pin-guard.sh` passed for all three images. `web`, `workspace` and
`cms` were not changed. `.env` was backed up before each pin change
(`.env.bak-tryton-*`, `.env.bak-medusa-*`).

### Provisioning

- Modules activated by the restart: `account`, `account_invoice`,
  `account_invoice_stock`, `account_payment`, `account_product`,
  `account_statement`, `account_stock_continental`, `bank`, `bazarbee`,
  `product_cost_fifo`, `purchase`, `purchase_request`, `sale`, `stock`,
  `stock_supply`.
- `provision-roles.py`: 5 BazaarBee groups, 63 access records, 12 record rules;
  default-deny baseline for `account.move.line` and `bazarbee.rule_cache`.
- `provision-service-users.py`: `bazarbee.india` (company 1) and
  `bazarbee.trading` (company 2), each with its company marker group and no
  cross-company access.
- `configure-costing.py`: created the empty `product.configuration` singleton,
  set the default cost method from `fixed` to `average`, and confirmed all 8
  Trading templates use `average`. The script now creates the singleton when it
  is missing; without that fix the singleton write raised
  `_TransactionLockError` on a fresh database.
- Idempotency indexes present: `account_move_bazarbee_reference_uniq`,
  `stock_move_bazarbee_reference_uniq`.
- Posting outbox table present in `buildkart_experience` with 0 rows.

### Read-only production QC

| Check | Result |
|---|---|
| Company isolation, 3 interleaved rounds | India 0 account / 17 stock moves; Trading 0 / 0; zero cross-company rows or violations |
| Financial reports (India, 2026-12) | TB 0/0, difference 0, balanced; P&L 0; Balance Sheet balanced; cash flow reconciled — expected for an empty ledger |
| Trading stock valuation, 2026-12-31 | `weighted_average_gl_backed`, no products, total 0 |
| XLSX/PDF exports | HTTP 200, correct MIME types, `%PDF` magic, expected sheets |
| Bank-vs-GL monitor (Trading) | `reconciled=true`, `explained=true`, no accounts/statements |
| Experience API reads | Inventory summary 200 (`2MY47-HR-AF`: on hand 0, reserved 1, ATP -1, pre-existing reservation); reports 200; bank monitor 200 |
| Outbox | 0 pending/posted/failed rows |

The inventory summary reports `test_data=true` because the queried product is a
seeded catalogue row; the financial report responses return `test_data=false`.
No synthetic accounting postings were created in production.

### Remaining gates

- Authenticated browser QC of the admin finance/procurement screens needs a
  production admin/SSO account.
- First real order/settlement will be the first live posting; monitor the
  outbox and Tryton moves when it occurs.
- Period-close and GST/TCS filing checks remain scheduled operational tasks,
  not deployment blockers.
