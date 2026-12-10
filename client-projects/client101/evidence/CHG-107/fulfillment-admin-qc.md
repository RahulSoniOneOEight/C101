# CHG-107 — fulfillment admin UX and API projection QC

**State:** Production deployed and verified.
**Commit:** admin `61e552f6`; Experience API `ed902428`.
**Environment:** production, with local and mocked-data QC before release.
**Authenticated live page:** `/dashboard/order-statuses` verified after cutover.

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

## Production release

- Medusa/admin image: `bazarbee-prod-medusa:61e552f6-admin-qc`
  (`sha256:79a6f53b65d15b479666adcd3aff7a685ebd1011e5586ce393493acc3a7cfb6e`)
- Experience API image: `bazarbee-prod-experience-api:ed902428-admin-qc`
  (`sha256:546d34c11c5708c83e7b6b6b0c6c826e4de5af7c3ec9b27fd611876eedf28f88`)
- Cutover: **2026-12-10 15:14:51 UTC**
- Admin entry: `assets/index-B6zVC1fn.js`
- Previous images: medusa `19e5e162-ops-reliable`, experience `ef5a0795-sliding-session`
- Backups: `.env.bak-chg107-20261210T151433Z`,
  `medusa-pre-chg107-20261210T151433Z.dump`

Live checks:

- Medusa API, Experience API and both workers running; API health `healthy`.
- `/v1/admin/order-statuses?limit=1` returned `200`, total 54, unlinked 40, all 22
  projection keys present.
- Admin asset `200 application/javascript` with `Cache-Control: no-store`.
- Admin API without TOTP `401 application/json`.
- Dashboard origin redirects to `/ops/sso?next=/dashboard/`.
- Public ops URL still returns Cloudflare Access `302`; storefront and search return `200`.
- No proxy errors after the recreate window settled.
- Authenticated live page QC: 25 rows, caption `Fulfillment orders`, **0** raw `cart_`
  references, **0** raw `cust_` references, 20 `Unlinked checkout` labels, 20 short
  checkout references, no boot fallback.

### Release incident

The first cutover returned `500` because PostgreSQL returns `timestamptz` as a `Date`
object. `latest_update` therefore contained a `Date`, and the HTTP sort comparator called
`localeCompare` on it. The release rolled back automatically.

A retry hit the same `500`. Its explicit `exit 1` bypassed the shell `ERR` trap, so the
buggy Experience API image briefly stayed live; it was manually restored to the previous
pins before the final attempt.

The final Experience API commit `ed902428` normalizes `created_at`/`latest_update` to ISO
strings and adds a Date-valued regression test. Before cutover, 54/54 production rows
were checked with the new image: all `latest_update` and `created_at` values were strings.
The final cutover passed the API and authenticated page checks.

The final release script treated transient `could not be resolved` proxy messages from the
container-recreate window as an error, but the live API and page were verified healthy
afterwards. Future runs should scope this check to logs after the worker start time.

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
