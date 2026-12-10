# CHG-108 — remaining admin list standards QC

**State:** Production deployed and verified.
**Commit:** `19fecfc9`.
**Environment:** local admin build, mocked browser data, then an admin-only production release.
**Experience API:** unchanged at `ed902428-admin-qc`.

## Outcome

### Inventory requests

- Seller names are resolved at read time through `loadSellerNames`; the page leads with
  the seller or company name instead of a raw seller UUID.
- Seller and requester IDs remain available as copyable secondary metadata.
- Search covers SKU, seller/company, reason and requester.
- Status filters, pagination, shared IST dates, status labels, caption and an API-driven
  demo banner are in place.
- Existing approve/reject/post-to-Tryton behaviour is unchanged.

### Seller activity

- Uses the shared IST date formatter.
- The demo banner is driven by the API `test_data` flag instead of a hardcoded badge.
- The table has an accessible caption.
- Seller, product, actor and source labels remain human-readable.

### Reconciliation

- The admin proxy resolves seller names for each reconciliation row.
- The table leads with the seller name; the seller UUID is copyable secondary metadata.
- Money uses the shared minor-unit formatter; status uses shared labels.
- A table caption and API-driven demo banner were added.
- Period/company filtering and refresh behaviour are unchanged.

## Verification

| Check | Result |
|---|---|
| Admin production build | pass |
| API proxy typecheck | pass |
| Changed-file lint | pass with the pre-existing React Refresh route-export rule disabled |
| Browser QC inventory search | pass |
| Browser QC inventory status filter | pass |
| Browser QC inventory caption | pass |
| Browser QC seller activity date/banner/caption | pass |
| Browser QC reconciliation seller/money/status | pass |
| Page errors during QC | 0 |
| Mocked API requests during QC | 11 |

Screenshots reviewed:

- `admin-ui-qc-inventory.png` — populated table with `BazarBee Retail`, copyable seller ID,
  shared IST date, status filters and pagination.
- `admin-ui-qc-seller-activity.png` — human seller/product/actor, IST timestamp, demo banner.
- `admin-ui-qc-reconciliation.png` — human seller names, copyable IDs, shared money and
  matched/exception status.

## Production release

- Admin/Medusa image: `bazarbee-prod-medusa:19fecfc9-admin-qc`
  (`sha256:d4bcf8f0c4e7c967f2e4547b48341f89a8739de7ec1eb0a944421bc8782c6b60`)
- Previous admin image: `bazarbee-prod-medusa:61e552f6-admin-qc`
- Experience API: untouched at `bazarbee-prod-experience-api:ed902428-admin-qc`
- Cutover: **2026-12-10 15:33:52 UTC**
- Admin entry: `assets/index-D3bEevMT.js`
- Backups: `.env.bak-chg108-20261210T153347Z`,
  `medusa-pre-chg108-20261210T153347Z.dump`

Live checks:

- Admin API and worker healthy on the new image.
- Experience API and event workers kept their original `StartedAt` and image.
- Experience API endpoint returned `200`, total 54, unlinked 40.
- Admin asset `200 application/javascript` with `Cache-Control: no-store`.
- Admin API without TOTP `401 application/json`.
- Dashboard origin `302` to `/ops/sso?next=/dashboard/`; public ops `302` Access;
  storefront and search `200`.
- No proxy errors after the settle window.

Authenticated live page pass:

- Inventory requests: heading and caption present, one row, seller first line is not an
  internal ID, copyable ID present, demo banner visible, no boot fallback.
- Seller activity: heading and demo banner present, no boot fallback; the live period had
  no activity rows, so the caption/table content was verified in mocked QC.
- Reconciliation: heading present, seller first line is not an ID, no boot fallback; the
  live period had no reconciliation rows, so the caption/table content was verified in
  mocked QC.

## Not included

- COD page: raw order/actor identifiers and approval actions need finance/domain review.
- Procurement list: not yet audited.
- Settlement statements: already resolve seller names and human totals; search/filter polish
  remains a follow-up.
- Reconciliation: no search/pagination yet.
- Seller activity: no event-type search yet.
- Inventory requests: pagination is client-side over the loaded 200-row window.

## Safety

No production deployment or data change was made by CHG-108. Browser QC used mocked
production-shaped data; no production cookies, customer data or credentials were recorded.
