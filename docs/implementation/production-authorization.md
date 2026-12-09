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
