# CHG-108 — remaining admin list standards QC

**State:** Implemented and locally QC'd; not deployed.
**Commit:** `19fecfc9`.
**Environment:** local admin build and mocked production-shaped browser data.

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
