# CHG-107 — fulfillment admin UX and API projection QC

**State:** Implemented and locally QC'd; production release in progress.
**Commit:** `61e552f6` (implementation + unlinked-checkout correction).
**Environment:** local admin build, mocked production-shaped browser data, no production data change before release.

## Outcome

The fulfillment queue now leads with the operator's language instead of database keys:

- order number (`BK-…`), customer name and masked guest email
- formatted total, destination, item count and seller count
- aggregated fulfillment, delivery, return and payment states
- server-backed search, filters, sort, true total and pagination
- row actions scoped to the selected order group
- API-driven demo banner
- loading skeletons, error retry, empty state, CSV export and mobile cards
- legacy rows without an order group use the identity directory for customer name/email,
  a short checkout reference and a separate Unlinked view instead of raw cart UUIDs

Shipments and returns now accept `?orderGroup=…` and `?order=…` so the
fulfillment row actions stay scoped. Both use the shared date, money and status
formatters and expose the order number/customer name from the correlation
projection.

Order channels now uses the same formatters, an API-driven demo flag and a
table caption.

## What was verified

| Check | Result |
|---|---|
| Admin production build | pass |
| Experience API typecheck | pass |
| Pure projection/aggregation test | pass |
| Changed-file lint | pass with the pre-existing React Refresh route-export rule disabled |
| Browser page errors | 0 |
| Mocked API requests during QC | 9 |

The pure test covers:

- `latest_update` = maximum of shipment update, return update and order creation,
  including a later shipment overriding an older return update
- completed shipment and return aggregation precedence
- exception, returned, in-transit and unfulfilled states
- return requested/in-progress/closed/rejected states
- masked guest email, customer name, destination, item/seller counts, COD payment
  projection and view matching
- legacy unlinked rows: identity fallback, "Unlinked checkout" label and exclusion
  from the actionable Needs action count

The mocked browser QC covers:

1. Human order number, customer, total, destination and item count visible.
2. No `cart_…` or `cust_…` value is the primary row content.
3. Table caption `Fulfillment orders`.
4. Search reaches the API with `q=Asha` and returns six matching rows.
5. Fulfillment filter reaches the API with `fulfillment=unfulfilled`.
6. Pagination shows 25 rows, then 5 rows on page two.
7. Row menu exposes scoped shipments/returns and copy actions.
8. CSV export contains human order/customer fields and no raw IDs.
9. Shipments page `?orderGroup=og_mock_1` shows one scoped shipment.
10. Returns page `?orderGroup=og_mock_1` shows one scoped return.
11. Order channels retains human order/customer/amount formatting.
12. Mobile card layout appears below the desktop breakpoint.
13. Desktop and mobile screenshots reviewed.

Visual review found and fixed:

- order numbers wrapping inside the desktop table
- status badges wrapping onto two lines
- `Cod` displayed instead of `COD`

## Page audit

| Page | State after this bundle |
|---|---|
| Fulfillment / order statuses | P0 and P1 done; P2 partial (CSV, cards, batching, server pagination) |
| Shipments | Human order/customer, scoped filter, search, status filter, pagination, shared formatting, demo banner |
| Returns | Human order/customer, scoped filter, search, status filter, pagination, shared formatting, demo banner |
| Order channels | Already human-readable; shared formatting, API demo flag, table caption |
| Seller activity | Already human-readable; shared date formatter and API demo flag are follow-ups |
| Inventory requests | Raw seller/staff IDs, no search/filter/pagination; follow-up |
| COD | Raw order/actor IDs; domain review required before changing |
| Reconciliation | Raw seller ID; seller-name resolution is a follow-up |
| Settlement statements | Order/invoice reference audit is a follow-up |
| Procurement and finance lists | Broader list-standard audit is a follow-up |

## Not included

- Saved views and a sticky table header
- Column chooser
- Bulk fulfillment mutations (only CSV export is implemented)
- Server-side pagination for shipments and returns (they paginate the loaded
  API window client-side)
- Database-level filtering/pagination for the 1,000-row correlation scan
- Production deployment or release approval

## Safety

No production deployment, migration, container restart or production data
change was made. Browser QC used mocked production-shaped data; no production
cookies, customer data or credentials were recorded.
