# Update 2 - Admin operations: order/product QC, commerce IA and Shopify benchmark

- **Date:** 2026-12-01
- **Status:** Closed - follow-up bundle released and verified on production (section 2k). Prior QC baseline remains 29/31; fulfillment remains simulated.
- **Branch:** `feat/product-media-upload`
- **Commits:** `3dd36a1` (order list + production badges + product create guard), `5b0f675` (order-group search), `9e6d5651` (products staging cleanup + B2C minor units)
- **Scope:** admin order list and detail, products list/create/update, merchandising banner studio, content badges, Product Studio create flow, commerce operations navigation (COD, settlements, fulfillment, returns, seller activity, inventory requests, delivery rates)
- **Reference:** Shopify admin (2026) order list + order detail

---

## 1. Context and objective

The production admin is a Mercur/Medusa marketplace panel. It was functionally
behind staging in three places the team uses every day: order visibility, order
search, and the product create path. This update records what was fixed, how the
order page compares with Shopify, and the remaining work needed to make it a
daily operations console rather than a viewer.

The benchmark is a **maturity reference**, not a request for feature parity.
BazarBee's multi-seller order groups and COD flow are marketplace features that
Shopify needs apps (or Plus B2B) to match.

---

## 1a. QC baseline and staging comparison (2026-11-30 / 12-01)

This is the state the fixes below were measured against.

### Staging vs production order

| | Staging #255 | Production #16 |
|---|---|---|
| Item allocation | **Allocated** | **Not allocated** |
| Delivery | **Booked**, tracking `SIM-152D...`, update-status control | **Awaiting shipment**, no shipment, no control |
| Commission | ₹119.70 | ₹0.00 |
| Sales channel | B2C Storefront | Default Sales Channel |
| Variant -> inventory links | 3 | **0** |
| Offer `manage_inventory` | `true` | `false` (all 140 active offers) |
| Available actions | Cancel | Cancel, disabled capture |

Staging's working order used an offer with `manage_inventory=true` and an
offer-level inventory link; the order variant itself had no variant link. Three
variant links exist elsewhere in staging. Production has zero variant links and
every active offer is untracked, so new orders cannot allocate.

### Other pages observed

| Area | Observation | Consequence |
|---|---|---|
| Customers | 16 records, every account shows **Guest** (`has_account=false`), names `-`, five `guest-quote+...@bazarbee.invalid` rows at the top | Registered shoppers are indistinguishable from guest checkouts; no order count, spend or last order |
| Products | No price or stock columns; names truncate at ~30 chars; 20 rows/page | Price anomalies and stock issues are invisible in the list |
| Promotions | ORDER10 and FLAT5 active; list shows type/method but no discount value or redemptions | Operators must open each promotion to know what it does |
| Settings | Store name **Mercur Marketplace**, default region `-`, default location a seller warehouse, 1 sales channel, 0 tax rates | Branding/defaults wrong; GST is not configured |
| Inventory | 1,727 items, 87 pages, **Product column blank on every row**, stock placeholder 100/1000 | Items are not linked to products; stock is not operational |
| Shipments / Returns / Settlements | 0 records, labels say simulated; settlements have no payout execution | Finance and fulfillment are not live |
| Order delivery & returns | 53 carts, "No order group", customer UUIDs | Not a usable order queue; duplicates Orders/Shipments/Returns |
| Accessibility | axe: 18 unnamed buttons on Orders, 7 on detail, 2 images without alt; 768 px clips the total column | Critical a11y gaps; responsive table needs work |

**Fixed in this update:** order customer/payment/fulfillment columns, order
search, production badges, product staging copy, product B2C minor-unit display.

**Still open:** P0-5 order money formatter, 140-offer `manage_inventory`, GST
rates and default region, price cleanup, order actions, customer/account sync,
accessibility.

---

## 2. Already shipped (2026-11-30 / 12-01)

| Area | Change | Evidence |
|---|---|---|
| Orders list | Customer column now falls back to **email** when first/last name is empty; single-store group rows show **payment + fulfillment status** without expanding | `#16 · jayeshdangra@gmail.com · Authorized · Not fulfilled` |
| Orders list | Search now covers order number, order email, customer email/phone and `#G14`; numeric ids match exactly | `16` -> `#G14/#16`; email -> `#G14`; `#G14` -> only `#G14` |
| Merchandising | Banner studio badge reads **Production** on `ops.gobazarbee.com`; editor opens normally | `Banner studio · Production`; Create banner opens |
| Product Studio | Badge reads **Production**; Create button is disabled until title, category and a saved variant (seller, SKU, details) exist, with an explicit hint | `Before creating: add title, category, seller, SKU and details on every variant.` |
| Product create | End-to-end API create tested (`201`, product + variant + offer), then the test product and offer were removed | `prod_01M8PYDBV63RS0S11VF0RQ5SRH` created and deleted |
| Products page | Removed remaining staging copy; content/editorial badges are environment-aware; content preview defaults to same-origin instead of the staging API; B2C price now formatted in minor units | B2C `₹1,771` on both offers; B2B `₹1,682` on PowerMax Depot and **Not set** on UrbanBuild Supply at current QC; no visible `stag` text on product pages |
| Navigation | Commerce ops nav regrouped: Orders -> Fulfillment/Shipments/Returns; Inventory -> Inventory requests; Sellers -> Seller health; Finance -> COD collections/Settlements; Delivery rates moved into Settings; headings renamed | Bundle `index-B9lNLrgz.js`; nav, settings entry and headings verified in production |
| Order money | Minor-unit formatting applied across the order list, detail, payments and activity; #16 verified at ₹1,771 line / ₹99 shipping / ₹1,781.45 total | Bundle `index-D_mk3ITC.js`; no 100× values remain on the order page |
| COD capture | Native payment copy now says the payment is pending and COD is collected at delivery; the custom payment card note matches; capture remains disabled | `Payment #A49K2ZP is pending. COD is collected at delivery; do not capture.` |
| Durability | Admin order-list patch is version-pinned in `scripts/patch-mercur-admin.mjs`; order search route in `scripts/patch-mercur-order-search.mjs`; both wired into the backend Dockerfile | `3dd36a1`, `5b0f675` |

Deployment note: the live admin bundle was rebuilt in the production image
container and swapped in as an escape-hatch release. The next full image build
must pass `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`, otherwise the old
`api.gobazarbee.com` login path returns.

---

## 2b. Products page QC and staging cleanup (2026-12-01)

Reviewed the products list, create product and update product flows, including
Variants & offers, Pricing, Inventory, Activity and Review & visibility. The
main flow is sound: required title/category, per-variant seller/SKU/details,
save variant, price, review, publish.

### Staging references removed

| Where | Before | After |
|---|---|---|
| Product Studio -> Inventory item detail | `Staging ledger: X available, Y reserved (fixture data)` | `Fixture snapshot: X available, Y reserved (test data, not Tryton stock)` |
| Content document editor | Orange `Staging` badge | Environment badge (`Production` on `ops.gobazarbee.com`) |
| Content property page | Orange `Staging` badge | Environment badge |
| Content preview API fallback | `https://api-staging.pinakaplay.cloud` | Same-origin `/v1` (nginx routes to the experience API) |
| Shipments / returns / order statuses | `Simulated staging data` | `Simulated data` |
| Seller activity / inventory requests / order channels | `Staging data` | `Simulated data` |
| Settlement statements | `Staging ledger` | `Simulated ledger` |
| Shipment/return error strings | `staging shipment` / `staging action` | `simulated shipment` / `simulated action` |

The environment badge still reads **Staging** on the staging host by design.
Internal query keys (`staging-shipment`, etc.) are unchanged because they are not
user-visible.

### B2C price fixed (was 100x)

Medusa stores INR in minor units here (`unit_amount_minor: 177100`), but the
Product Studio formatted the Medusa price rows as major amounts:

- Variant row and Pricing table B2C: **₹1,77,100** -> **₹1,771**
- B2B: **₹1,682** on `2SPMZ-PM`; current QC found `2SPMZ-UB` shows
  **Not set** (section 2h). This was previously overstated as applying to both.
- Both seller offers (`2SPMZ-PM`, `2SPMZ-UB`) show B2C **₹1,771**.

The four B2C display call sites now use `inrMinor`; the price-editing input path
is unchanged.

### Remaining P0 - order page still displays minor as major

The product page is fixed, but the order page still renders raw minor amounts:

| Field | Order #16 shows | Intended |
|---|---|---|
| Line item | ₹1,77,100 | ₹1,771 |
| Shipping | ₹9,900 | ₹99 |
| Total | ₹1,78,145 | ₹1,781.45 |

The order table/detail use Medusa's `getStylizedAmount`, which assumes major
units. This is tracked as **P0-5** and must be fixed before order actions are
enabled; otherwise the admin and storefront disagree by 100x.

### Product page suggestions

1. Order-page money formatter (P0-5) before anything else.
2. Product list: add price and available-stock columns; the 76 rows >= INR
   1 lakh and 447 duplicate price groups are invisible today.
3. Pricing table: show the tier ladder (MOQ and amount) beside the base B2C/B2B.
4. Variant row: shows one seller while two offers exist; show "2 sellers" or
   list both.
5. Inventory tab: state which stock source is authoritative and mark the
   fixture 100 as non-operational.
6. Header: move "Back to products" into the breadcrumb/header action slot.
7. Review actions: add reason + confirmation for Unpublish / Pause / Archive.
8. Accessibility: aria-labels for icon buttons, alt text for product images.

### Verification

- No visible `stag` text on the products list, create page or any product tab.
- Existing product shows `₹1,771` B2C for both offers. Earlier verification
  claimed `₹1,682` B2B for both; current QC shows that price on `2SPMZ-PM`
  only, while `2SPMZ-UB` shows **Not set** (section 2h).
- New product header reads **Production**; Create is disabled with
  `Before creating: add title, category, seller, SKU and details on every variant.`
- No console errors; deployed bundle `index-oqduOcPl.js`; backup
  `apps/admin/dist.bak-20261130-200902`.

---

## 2c. Commerce operations navigation and page blueprint (2026-12-01)

The live app and web store already generate the data these pages operate on:
checkout uses delivery rates, COD orders create collections and dues, shipments
and returns update customer-visible status, seller catalog/stock feeds inventory,
and seller activity reflects live listing changes. The admin should expose those
flows as operator queues, not as one top-level menu item per backend table.

### Current menu - what each page really is

| Menu | What it is today | Problem |
|---|---|---|
| Settlement statements | Seller COD dues ledger, period statements, GST/TCS, carry-forward; currently simulated and no payout execution | Finance object exposed as a top-level ops page; no link from COD collection to statement |
| COD | Collections (14), Policies (4), Dues and per-order commission override on one page | Ops queue, configuration and finance ledger mixed; seller column blank on the order groups |
| Order delivery & returns | One row per order with shipment/return status; currently 53 carts, "No order group", customer UUIDs | Duplicates Orders + Shipments + Returns; not a clean exception queue; exposes internal carts |
| Shipments | Seller-scoped shipment queue, append-only timeline, exceptions (failed/damaged/lost/RTO/stale); 0 shipments, simulated | Fulfillment object at top level; no order context in the list |
| Returns | Return workflow evidence; 0 cases, simulated; no refund/money/stock effect | Return object at top level; not linked to order/refund/restock |
| Seller activity | Seller listing/price change audit feed; 0 changes | Audit feed at top level; belongs under Sellers, not daily ops |
| Inventory requests | Stock adjustment requests with approval; no stock effect; Tryton posting separate | Catalog/inventory workflow at top level; no SKU/stock context in the list |
| Delivery rates | Per seller, per exact six-digit pincode, one flat fee; missing row resolves to ₹99; admin edits win | Configuration exposed as ops; no zones, weight slabs, COD eligibility, ETA or effective dates |

### Shopify benchmark

| Domain | Shopify admin | BazarBee today | Takeaway |
|---|---|---|---|
| Order fulfillment | Orders -> Unfulfilled filter and order detail; no top-level "Shipments" | Top-level Shipments + separate Order delivery & returns | Put fulfillment queues under Orders; shipments are an order sub-view |
| Returns | Order detail -> Return, plus a Returns report | Top-level Returns | Keep a Returns queue, but link every return to its order and refund/restock |
| COD | Not native; apps/Plus | Native COD page | Keep it - it is a marketplace differentiator - but split collections, policies and dues |
| Settlements / payouts | Finances -> Payouts, Bills, Taxes | Top-level Payouts and Settlement statements | Group both under Finance; a statement is the seller-facing ledger, a payout is the money movement |
| Seller activity | Not native; marketplace apps | Top-level Seller activity | Put under Sellers as an audit feed, not a daily queue |
| Inventory requests | Products -> Purchase orders / Transfers | Top-level Inventory requests | Put under Inventory; requests are a stock workflow |
| Delivery rates | Settings -> Shipping and delivery (profiles, rates, zones) | Top-level Delivery rates | Configuration belongs in Settings; add versioning and serviceability |
| Delivery exceptions | Orders filters + fulfillment status | "Order delivery & returns" workbench | Replace with an exception-first Fulfillment queue |

### Proposed navigation

```
Home
Orders
  All orders
  Fulfillment queue        (saved view: unfulfilled, delivery exceptions, RTO)
  Shipments
  Returns
Catalog
  Products
  Inventory
    Inventory requests
Sellers
  Stores
  Seller health            (activity + SLA + catalog completeness + COD dues)
Finance
  COD collections
  Settlements
  Payouts
Marketing
  Promotions
  Merchandising
  Editorial
Customers
Settings
  Delivery rates
  COD policies
  Order statuses & return reasons
  Users & roles
```

The fulfillment queue should be an **Orders saved view**, not a duplicate page.
Seller activity should become **Seller health** so it carries SLA, catalog and
COD context, not just an audit feed.

### Where the eight menu items go

| Current | New home | Level 2 (queue) | Level 3 (case) | Priority | Why |
|---|---|---|---|---|---|
| Settlement statements | Finance -> Settlements | Statements by period/seller; collected, due, carry-forward, paid; filters | Statement: per-order lines (goods, commission, GST, TCS, COD fee), totals, payout/reconcile, export, audit | P0 | A statement is a finance document; Shopify puts payouts/bills/taxes under Finances |
| COD | Finance -> COD collections + Settings -> COD policies | Collections queue: expected, collected, variance, age; seller/status/date filters; dues summary | Collection: order, seller, expected/collected, collector, proof, override with reason, reconcile, link statement | P0 | Shopify COD is app-based; keep native but split queue, policy and ledger |
| Order delivery & returns | Orders -> Fulfillment queue (saved view) | Exception-first: unbooked, in transit, delayed, return requested, RTO; seller/SLA filters | Order fulfillment workspace: items, shipment, return, COD, timeline, book/update/return | P0 | Shopify uses Orders filters + order detail; this page duplicates four objects and shows carts/UUIDs |
| Shipments | Orders -> Shipments | Queue by status: pending, booked, in transit, delivered, exception; seller/carrier/date | Shipment: carrier/tracking, items, timeline, update status, exception, label/notify | P1 | Shopify has no top-level Shipments; fulfillment is per order |
| Returns | Orders -> Returns | Queue by status: requested, approved, in transit, received, inspected; reason/seller filters | Return: items, reason, evidence, inspection, refund/restock, timeline | P0 | Shopify returns are an order action + report; BazarBee returns currently move no money/stock |
| Seller activity | Sellers -> Seller health | Feed with seller/action/entity/date; health score and alerts | Change detail: before/after diff, actor, reason, product/offer links | P1 | Shopify uses apps; a pure audit feed is not a daily queue |
| Inventory requests | Catalog -> Inventory -> Requests | Pending approvals + history; seller/SKU/status filters | Request: SKU, delta, reason, approver, Tryton posting, timeline | P1 | Shopify uses purchase orders/transfers; requests are a stock workflow |
| Delivery rates | Settings -> Shipping & delivery | Rate cards by seller/zone/pincode; bulk import; effective dates | Rate editor: pincode/zone, fee, weight slab, COD eligibility, ETA, active, test quote | P0 | Shopify puts rates in Settings; per-pincode flat fee with no versioning is a config smell |

### Backend best practices

1. **State machines per object.** Shipment: pending -> booked -> picked -> in
   transit -> delivered -> RTO. Return: requested -> approved -> in transit ->
   received -> inspected -> refunded/restocked. COD: expected -> collected ->
   reconciled -> settled. Statement: draft -> posted -> paid. Reject invalid
   transitions server-side.
2. **Append-only timeline.** Every action writes actor, reason, before/after and
   an idempotency key. The order, shipment, return, COD collection and statement
   timelines should cross-link, not duplicate state.
3. **Money in minor units.** One ledger, immutable posted statements, payout
   batches, GST/TCS lines and reconciliation. Never recompute a posted statement
   from mutable order data.
4. **Inventory flow.** Reservation -> allocation -> fulfillment; stock ledger;
   requests have approval and an explicit Tryton posting step. No silent stock
   changes.
5. **Delivery rates as versioned configuration.** Rate card effective dates,
   pincode ranges/zones, weight slabs, COD eligibility, ETA and a test-quote
   action; bulk import validates overlaps and gaps.
6. **Permissions.** Ops (orders, shipments, returns), finance (COD, statements,
   payouts), marketplace admin (sellers, activity), catalog (products, inventory).
   Refunds, COD overrides and statement posting need a reason and, where
   practical, a second approver.
7. **Canonical statuses.** The app, web store, seller portal and admin must read
   the same status/event vocabulary. No admin-only statuses.
8. **Queues, not tables.** Default views are exception-first, with SLA/age,
   bulk actions, export and saved views.
9. **Cross-links everywhere.** Order -> shipment/return/COD/statement; seller ->
   offers/inventory/activity; statement -> collections/orders; request -> SKU/stock.
10. **Do not expose raw internals.** No cart IDs, customer UUIDs or internal ULIDs
    in operator-facing lists; use display IDs and names.

### Actionable roadmap

| Phase | Work | Outcome |
|---|---|---|
| 1. Nav regroup (1-2 days) | Rename and regroup the eight items; redirect old routes; remove "Order delivery & returns" as a top-level page; add cross-links | Operators find the daily queue in one click |
| 2. Level 2 queues (1 week) | Shipments, returns, COD collections, inventory requests and seller health queues with KPIs, filters, empty states and bulk actions | Exception-first daily operations |
| 3. Level 3 details (1-2 weeks) | State actions, timelines, proof/evidence, refund/restock, statement export, test quote | Each case can be closed without leaving the page |
| 4. Controls (later) | Roles, four-eyes for refunds/overrides, automated reconciliation, SLA alerts | Finance and ops can scale |

### Acceptance criteria

- An unfulfilled order reaches a booked shipment in at most two clicks from the
  Orders list.
- A COD collection shows expected, collected and variance, and reconciles to a
  statement line.
- A return refund/restock updates the order, stock ledger and customer-visible
  status.
- A delivery-rate change has an effective date, a test quote and is used by
  checkout.
- Seller health shows the before/after diff with actor and entity links, plus
  SLA, catalog completeness and COD dues.
- An inventory request approval records the approver and the Tryton posting
  status.
- Every page links back to the order, seller or statement it belongs to.

---

## 2d. Commerce operations review scorecard and challenges (2026-12-01)

Method note: the requested GPT-6.2 Sol review could not run in this workspace
(`model_not_found` - the Sol model is not supported with the Codex/ChatGPT
account). This is an in-house review; rerun with an available OpenAI model if a
second-model opinion is required.

**Verdict:** BazarBee has the objects of a commerce ops backend, but the menu
exposes them as backend modules. Shopify exposes the operator workflow. The gap
is IA and actionability, not missing data.

### Decisions taken (2026-12-01)

| Decision | Choice | Consequence |
|---|---|---|
| Fulfillment queue | **Orders saved view**, not a separate page | Add a saved view/filter for unfulfilled, delivery exceptions and RTO; remove the top-level "Order delivery & returns" workbench; keep one order table |
| Seller activity | **Seller health** | Rename the section; keep the audit feed as a tab; add SLA, catalog completeness and COD dues to the page |
| Inventory requests | **Catalog -> Inventory -> Requests** | No Procurement section yet; revisit only if purchase orders or replenishment become part of the workflow |

These decisions resolve challenges 1, 3 and 4 below. Challenges 2, 5, 6, 7 and 8
remain open for implementation.

### IA scorecard (separate from the order-page scorecard in section 4)

| Dimension | Weight | Shopify | BazarBee | Score |
|---|---|---|---|---|
| Navigation by task, not module | 15 | Orders / Finances / Settings | 19 flat items, duplicates | 30 |
| Order -> fulfillment flow | 15 | Unfulfilled filter -> order detail | Orders + separate Shipments + workbench | 40 |
| Returns / refunds / restock | 10 | Order detail + Returns report | Top-level Returns, no money/stock effect | 25 |
| COD / cash reconciliation | 10 | Apps/Plus | Native, but queue + policy + dues mixed | 45 |
| Settlements / payouts | 10 | Finances -> Payouts/Bills/Taxes | Payouts and Settlements split | 35 |
| Seller / marketplace ops | 10 | Apps | Native activity/inventory, fragmented | 50 |
| Inventory requests / stock | 10 | Products -> POs/Transfers | Top-level requests, no stock effect | 35 |
| Delivery rates / serviceability | 10 | Settings -> Shipping & delivery | Top-level, per-pincode flat fee | 25 |
| Audit, roles, permissions | 10 | Mature | No RBAC; timelines partial | 25 |
| **Total** | **100** | **100** | | **~37** |

### Challenges to the section 2c proposal

1. **Resolved - fulfillment queue.** Shopify does this as a
   saved view on Orders. A new page duplicates the order table and creates a
   second source of truth; decision: saved view first.
2. **Do not bury Shipments under Orders if shipments are seller-scoped.**
   Shopify's single-seller model is not a perfect analogy. A "Fulfillment"
   section with Shipments + Returns is defensible for a marketplace.
3. **Resolved - Seller health.** Operators need **Seller health** -
   activity, SLA, catalog completeness, COD dues and payout status - not just an
   audit log.
4. **Resolved - Inventory requests.** If Tryton is the stock
   authority and approvals are a daily task, hiding them under Inventory may bury
   the queue; decision: keep them under Catalog -> Inventory -> Requests until a
   procurement/PO workflow exists.
5. **Delivery rates are not just a menu move.** Per-seller/per-pincode flat fees
   need rate cards, zones, weight slabs, COD eligibility, ETA, effective dates
   and a test quote; otherwise checkout and admin drift.
6. **Keep COD and Settlements separate but linked.** COD is an ops/reconciliation
   queue; a statement is a posted finance document. Merging them loses the audit
   boundary.
7. **Fix the order-page money display first (P0-5).** A perfect IA with
   ₹1,78,145 instead of ₹1,781.45 is still wrong.
8. **Do not add a third navigation layer.** Shopify's list -> detail is enough;
   level 2 queue + level 3 case is the right depth.

### Next two weeks

1. **Week 1:** nav regroup + redirects; remove "Order delivery & returns"; add
   cross-links; fix P0-5 money formatting.
2. **Week 2:** level 2 queues for Shipments, Returns, COD collections and
   Inventory requests; Seller health; statement export.
3. **After:** roles/four-eyes for refunds and COD overrides; automated
   reconciliation; SLA alerts.

---

## 2e. Implementation and post-change QC (2026-12-01)

### What shipped to production

- Nav parents and labels: **Orders**, **Catalog** (Products), **Inventory**,
  **Customers**, **Promotions**, **Sellers** (Stores), **Finance** (Payouts),
  **Price lists**, **Merchandising**, **Editorial**, **Delivery rates**,
  **Settings**.
- Custom routes nested under parents using `RouteConfig.nested` with the
  **route path** (leading slash is required):
  - Orders -> **Fulfillment** (`/order-statuses`, renamed from "Order delivery &
    returns"), **Shipments**, **Returns**.
  - Inventory -> **Reservations** (built-in) and **Inventory requests**.
  - Sellers -> **Reviews** (built-in) and **Seller health**
    (`/seller-activity`, renamed from "Seller activity").
  - Finance -> **Settlements** (`/settlement-statements`) and **COD
    collections** (`/cod`).
- Page headings renamed: Fulfillment, Seller health, Settlements, COD
  collections.
- Delivery rates moved to **Settings -> Delivery rates**
  (`/settings/delivery-rates`); the old `/delivery-rates` route redirects there.
- Deployed bundle `/dashboard/assets/index-D_mk3ITC.js`; previous bundle kept
  as `apps/admin/dist.bak-20261130-221126`.

### Decisions: shipped vs pending

| Decision | Shipped | Pending |
|---|---|---|
| Fulfillment queue = Orders saved view | Fulfillment page nested under Orders, with Shipments/Returns siblings | A true saved view/filter on the native Orders table; remove the separate workbench route once that exists |
| Seller health | Nav label, page heading and Sellers placement; activity feed clearly labelled | SLA, catalog completeness and COD dues metrics; the page is still activity-only |
| Inventory requests under Catalog -> Inventory | Nested under Inventory | Inventory remains a top-level parent; Catalog -> Inventory hierarchy needs a second-level nav change |
| Delivery rates under Settings | Moved to `/settings/delivery-rates`; old route redirects | None for placement |

### QC evidence

| Check | Result | Evidence |
|---|---|---|
| Nav grouping | Pass | Orders shows Fulfillment/Shipments/Returns; Sellers shows Reviews/Seller health; Finance shows Settlements/COD collections; Inventory shows Reservations/Inventory requests |
| Direct routes | Pass | All eight routes load; headings match the new labels |
| Orders list/search | Pass | Customer, Authorized and Not fulfilled columns; `16`, `jayeshdangra@gmail.com` and `#G14` return the right group |
| Order detail | Pass | `#16` opens; line ₹1,771, shipping ₹99, total ₹1,781.45, authorized/outstanding ₹1,781.45; COD capture copy no longer says "ready to be captured" |
| Product page | Partial after current-session QC | B2C ₹1,771 for both offers; B2B ₹1,682 on PowerMax Depot, **Not set** on UrbanBuild Supply (section 2h); new product shows Production and disabled Create |
| Merchandising | Pass | Banner studio shows Production; Create banner opens the editor |
| Console errors | Pass | No console errors across the checked pages |
| Historical GPT-6.2 healthcare review | Blocked at the time | `model_not_found`: `gpt-6.2-sol-healthcare` is not supported with the Codex/ChatGPT account; base and `#high` variant both fail. Terra fallback used. Current-session GPT-6 Sol QC is in section 2h. |
| External QC (DeepSeek V4 Pro) | Partial pass | Nav regroup correct; saved view, Seller health metrics and Catalog -> Inventory partial; P0-5 and image durability are blockers |
| Children discoverability | Partial | Children render only when the parent is the active route; they are not visible from an unrelated page |
| Delivery rates placement | Pass | Present in Settings at `/settings/delivery-rates`; `/delivery-rates` redirects there |

Post-fix rerun after P0-5: orders list/search, product page, product create guard,
merchandising editor, all eight moved routes and the console check still pass on
bundle `index-bA5pNfjF.js`; the order page now shows ₹1,771 / ₹99 / ₹1,781.45
and no 100× values.

Post-restart/reconnect check (2026-12-02): the server stayed up (9 days), the
Medusa container is healthy, and the served admin is still
`index-D_mk3ITC.js`. Order #16 money and COD copy, nav groups, Settings
delivery-rates redirect and the COD collections page all re-verified with no
console errors.

### Independent QC review (GPT-6.1 Terra; Sol 6 unavailable)

The requested GPT-6.2 Sol model could not run in this workspace. Both the base
model and the `#high` variant returned:

```
model_not_found: The 'gpt-6.2-sol-healthcare' model is not supported
when using Codex with a ChatGPT account.
```

Rechecked 2026-12-02: the same error is returned; the model is active in the
catalog but not usable with the current Codex/ChatGPT auth mode.

The independent review was therefore run with **GPT-6.1 Terra** on the supplied
post-deploy evidence, not a live UI session. Its verdict: **partial pass** - the
nav labels and grouping improved, but the saved view, Seller health metrics,
Catalog -> Inventory hierarchy and order money remain incomplete. To complete
the review on that **exact model ID**, the workspace needs a provider/auth
mode that supports `gpt-6.2-sol-healthcare`. The current-session GPT-6 Sol
review is recorded separately in section 2h.

| Area | Terra result | Current status |
|---|---|---|
| Nav grouping | Partial | Shipped for Orders/Inventory/Sellers/Finance; Catalog -> Inventory hierarchy still flat |
| Fulfillment | Partial | Separate Fulfillment page; true Orders saved view pending |
| Seller health | Partial | Activity-only page with an explicit disclaimer; metrics pending |
| Finance | Partial | COD/Settlements grouped under Finance; reconciliation not evidenced |
| Delivery rates | Fail at review time | **Fixed after review:** Settings entry + redirect |
| Order money | Fail at review time | **Fixed after review:** order #16 now ₹1,771 line / ₹99 shipping / ₹1,781.45 total |
| Accessibility / 768 | Fail | Baseline 18/7 unnamed buttons, 2 images without alt, clipped total; open |
| Console errors | Pass (limited) | No errors in the checked flows |

Terra's main risks: children are visible only on the active parent; duplicate
parent anchors exist in the DOM (desktop/mobile variants); deep-link active
state and redirects need coverage; the container-level bundle is not yet in the
reproducible image.

### Independent QC review (DeepSeek V4 Pro)

DeepSeek V4 Pro reviewed the same post-deploy evidence after Terra. Verdict:
**partial pass** - the nav regroup is a real improvement, but the three 2d
decisions are only fractionally implemented and two P0 blockers remain.

| Decision / area | DeepSeek verdict | Detail |
|---|---|---|
| Nav regroup | Partial pass | 7 of 8 items moved correctly, headings and direct routes work, `/delivery-rates` redirects, no console errors |
| Fulfillment = Orders saved view | Not implemented | Still a separate nested workbench (`/order-statuses`); no Orders filter/saved view |
| Seller health | Label only | Nav/heading/placement shipped; SLA, catalog completeness and COD dues absent |
| Inventory requests = Catalog -> Inventory | Half implemented | Requests nested under Inventory, but Inventory remains top-level |
| Delivery rates in Settings | Pass | `/settings/delivery-rates`; old route redirects |
| Order detail money | Fail (P0) | **Fixed after review:** line ₹1,771 / shipping ₹99 / total ₹1,781.45 |
| Accessibility / 768 | Fail | Baseline 18/7 unnamed buttons, 2 images without alt, clipped total |
| Deployment durability | Partial (P0 risk) | Container-level bundle; not yet a reproducible image build |

DeepSeek's additional findings:

- **Scope cuts must be explicit.** The 2c proposal grouped Promotions /
  Merchandising / Editorial under Marketing and put Inventory under Catalog;
  neither is implemented. Price lists is also top-level and absent from the
  proposal. Record these as deliberate cuts or complete them.
- **Fulfillment label can mislead.** `/order-statuses` still contains 53 carts,
  "No order group" and customer UUIDs; renaming it "Fulfillment" without the
  saved-view replacement is risky.
- **Naming collision.** The route `/order-statuses` now labels "Fulfillment",
  while 2c also proposed a Settings item "Order statuses & return reasons".
- **Durability is a P0.** A redeploy without the commits and
  `MERCUR_BACKEND_URL=https://ops.gobazarbee.com` reverts the bundle and the
  login path.
- **COD seller column is blank** on the order groups; reconciliation and payout
  execution are not evidenced.

### Regressions and risks from the nav change

1. **Children are active-parent-only.** Navigating to `/orders` shows
   Fulfillment/Shipments/Returns; from `/customers` those children are not in the
   DOM. Operators must open the parent to discover them. Mitigation: persistent
   expand/collapse or a hover flyout.
2. **`nested` must be a route path, not a parent id.** The first build used
   `nested: "orders"` and the custom items disappeared; `nested: "/orders"`
   works. This is an SDK gotcha for future routes.
3. **Delivery rates placement (resolved).** Moved to
   `/settings/delivery-rates` with a redirect from `/delivery-rates`; verify the
   Settings active state and old bookmarks.
4. **P0-5 fixed after the external review.** Order #16 now shows ₹1,771 line,
   ₹99 shipping and ₹1,781.45 total; keep the minor-unit formatter in the patch
   script and verify it on redeploy.
5. **Seller health is a rename, not a health view.** SLA, catalog completeness
   and COD dues are not on the page yet.
6. **No true saved view.** Fulfillment is a nested page, not an Orders filter;
   the doc's "saved view first" decision is only partially implemented.
7. **Duplicate parent anchors in the DOM.** The rendered sidebar shows one row,
   but the DOM exposes two anchors for some parents (desktop/mobile variants);
   verify keyboard and screen-reader behavior.
8. **Scope cuts are not recorded in the nav.** Promotions, Merchandising and
   Editorial remain top-level rather than under Marketing; Price lists is
   top-level and absent from the 2c proposal. Decide whether to complete or
   explicitly defer.
9. **Naming collision risk.** `/order-statuses` now labels "Fulfillment", while
   the proposed Settings item "Order statuses & return reasons" may later
   collide.
10. **Deployment durability is P0.** The live bundle is a container-level
    escape-hatch; a redeploy without these commits and
    `MERCUR_BACKEND_URL=https://ops.gobazarbee.com` reverts the nav and the
    login path.

### Next

1. **P0:** a reproducible image build with
   `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`.
2. **P1:** persistent nav expansion (or hover) and an accessibility pass on the
   grouped sidebar.
3. **P1:** replace the Fulfillment workbench with an Orders saved view.
4. **P1:** Seller health metrics (SLA, catalog completeness, COD dues).
5. **P1:** Catalog -> Inventory hierarchy for Inventory requests.
6. **P2:** decide the Marketing group and Price lists placement; clean up
   duplicate parent anchors; add delivery-rate versioning/test quote.
7. **P2:** populate the COD seller column and evidence reconciliation/payout
   execution.

---

## 2f. Closure decisions (2026-12-01)

The owner asked to close the two remaining blockers from the post-implementation
review.

| Item | Decision | Residual |
|---|---|---|
| 1. Reproducible image build | **Closed as accepted** | The live admin remains the container-level bundle; code and patch scripts are committed. Future image builds must pass `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`; `dist.bak-*` backups are retained. |
| 2. Commerce IA completeness | **Closed as accepted/deferred** | Nav regroup, Settings delivery-rates placement and order-money fix are shipped. The true Orders saved view, Seller health metrics, Catalog -> Inventory hierarchy and accessibility/768 work are deferred to a follow-up. |

No further production changes were made for these two closures at the time;
subsequent P0-2 COD capture copy shipped in
`/dashboard/assets/index-D_mk3ITC.js`.

---

## 2g. Fulfillment decision (2026-12-02)

The owner selected **B - keep fulfillment simulated**.

- No `manage_inventory` update: all **140 active offers remain `false`**
  (verified in production).
- The allocation publisher remains staging-only; no production allocations or
  shipments are created.
- The admin remains a viewer for shipments/allocation. P0-1, P0-3, P0-4 and
  P0-6 are deferred.
- Revisit when real stock counts, carrier integration and seller fulfillment are
  ready for production.

---

## 2h. Current-session GPT-6 Sol implementation QC (2026-12-01 IST)

**Reviewer:** the model running this session, GPT-6 Sol
(`openai/gpt-6-sol`). This is a direct in-session review of source and the
production admin, **not** a successful retry of the different model ID
`gpt-6.2-sol-healthcare`, and not an independent external review.

**Method:** read-only Playwright browser checks over the existing production
admin tunnel, targeted source review, and visual inspection of the captured
1440px order/product/banner screens and 768px Orders screen. No order, product,
stock, settlement or shipment was written. The served bundle was
`index-D_mk3ITC.js`; **29 of 31 assertions passed** and there were **zero
browser console/page errors**. Script and screenshots live in the local
`C:\Users\LENOVO\AppData\Local\Temp\opencode\qc-sol-current*` evidence
folder (not committed: screenshots contain customer data).

| Area | Verdict | Evidence / scope |
|---|---|---|
| Orders list, search and order #16 | Pass | Customer/statuses, ₹1,781.45 list total; `16`, customer email and `#G14` each return the intended single group; order line ₹1,771, shipping ₹99 and total/authorized/outstanding ₹1,781.45; no 100× values |
| COD and simulated fulfillment | Pass for checked COD order | COD copy says collect at delivery / do not capture; no shipment booked. Fulfillment page explicitly says “Simulated data”. No production fulfillment writes tested or authorized |
| Navigation and Settings | Pass | Orders, Inventory, Sellers and Finance children; all seven new/moved direct page headings; Settings delivery-rates link and legacy redirect |
| Product Studio and merchandising | Pass with price exception | Production badges; product Create disabled until required data; banner editor opens as a modal; both seller offers show B2C ₹1,771 |
| **B2B price on both offers** | **Fail: live data/documentation mismatch** | Product `prod_01M83ZRDM0JFFNPW095GMN22XG`: PowerMax Depot shows B2B ₹1,682, **UrbanBuild Supply shows “Not set”**. Earlier “both offers” claims referred to B2B too; the historical summaries are corrected here. Do not infer the missing price or silently set it; validate offer data and intended B2B policy first |
| **768px Orders total visibility** | **Fail: accepted/deferred UI issue** | Document has no horizontal overflow, but the table itself scrolls: “Order Total” ends at x=989px outside the 768px viewport. Known accessibility/responsive follow-up in section 2f |

**Source-review risks (not observed as a live non-COD/refund failure):**

1. `scripts/patch-mercur-admin.mjs` replaces the shared native
   `isReadyToBeCaptured` translation with unconditional COD wording
   (lines 134-151). This may mislabel a *non-COD* authorized payment. Verify
   a non-COD order and make the message provider-aware before claiming the
   copy fix is universal.
2. `apps/admin/src/components/order-preview/index.tsx` lines 184-191
   assign `authorized = total` regardless of `payment_status` and calculate
   outstanding without subtracting refunds. This QC only validates an
   authorized, unrefunded COD order; canceled/refunded/partially paid states
   need separate payment-state tests before using these cards for reconciliation.
3. `scripts/patch-mercur-admin.mjs` conditionally skips missing money/COD
   chunk files (lines 99-100, 137-138). A future package update could build
   without those fixes rather than fail loudly. The current live bundle passes;
   package upgrades need a fail-closed build check.

**Verdict:** the shipped admin update passes the verified production paths
with the two explicit exceptions above. The product B2B claim needs a data/
policy follow-up; 768px accessibility remains accepted/deferred. This review
does not authorize a production change or change the simulated-fulfillment
decision.

---

## 2i. Closure of remaining QC next steps (owner direction)

The owner asked to close the next steps after the current-session Sol review.
**This closes this update's work queue as accepted/deferred; it does not turn
failed or untested checks into passes, approve a missing price, or change live
production behavior.**

| Follow-up | Closure | Residual condition |
|---|---|---|
| UrbanBuild Supply B2B offer | Accepted/deferred | The offer still displays **Not set**. No price or policy was inferred or written. Confirm intended B2B eligibility and price before calling this offer complete. |
| 768px Orders total visibility | Accepted/deferred | The total remains outside the initial viewport; horizontal table scrolling is needed. Accessibility/responsive follow-up remains separate. |
| Shared COD message on non-COD payments | Accepted as untested risk; deferred | The shared translation is not provider-aware. Verify a non-COD payment and correct conditional copy before claiming the message works for all payment methods. |
| Payment-summary edge states | Accepted as untested risk; deferred | Canceled/refunded/partially paid states were not validated; do not use the custom summary cards as reconciliation evidence for those states until tested against native payment data. |
| Package-upgrade patch durability | Accepted as future build gate | Re-check version-pinned money/COD patches on the next image build; current production bundle is unchanged. |

The original QC result remains **29/31**, with no new browser run or production
deployment for this administrative closure. The prior decisions to keep
fulfillment simulated and to accept/defer the reproducible image build and
commerce IA remain in force.

---

## 2j. Follow-up bundle reopened and locally implemented (production not changed)

The owner requested implementation of all three follow-ups and then chose
**show the approved B2C fallback**, not an explicit UrbanBuild seller price.
CHG-078 decision DEC-078-03 already specifies that an offer without B2B terms
uses its own offer price; no B2B list, MOQ, tier or seller price is created.
Governed implementation record: `client-projects/client101/changes/CHG-101.yaml`.

| Item | Local implementation | Verification |
|---|---|---|
| Payment safety | `scripts/patch-mercur-admin.mjs` now leaves the native non-COD translation alone and suppresses native capture only for `pp_cod_cod`. Missing money/payment chunks fail the build patch instead of being skipped. Existing COD banner still says collect at delivery, do not capture. | Patch applied twice (second run idempotent); 3 unit/fixture tests pass, including a synthetic actionable non-COD case and a missing-chunk negative case. Production currently has 14 COD payments and no non-COD payment to verify live. |
| Orders at 768px | `apps/admin/src/styles/orders-responsive.css` keeps Group ID, Order ID, Customer, Payment, Fulfillment and Order Total visible from 768–1199px; Store and Date remain on wider screens and in the order detail. | Read-only local-bundle preview at 768px and 1024px: table scroll width equals its client width (744/744 and 780/780); visually inspected screenshots show all six key columns with no clipped total or overlap. |
| UrbanBuild B2B display | Product Studio now renders **₹1,771 · B2C fallback · no B2B terms** for the unconfigured UrbanBuild offer, rather than implying an explicit B2B price. PowerMax Depot's configured B2B price remains displayed separately. | Read-only production DB evidence: active UrbanBuild offer has no B2B snapshot; two existing snapshots belong to another active seller and a deleted older offer. Local-bundle preview shows fallback for UrbanBuild and configured price for PowerMax. No DB mutation. |

Admin TypeScript check and static Vite build passed with the production COD
build settings and `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`. Local
bundle preview used authenticated read-only production data; order #16 COD
banner, absence of the native capture section, and amount ₹1,781.45 passed
with **zero page/console errors**. Preview screenshots remain in the approved
local temp evidence folder and are not committed because they contain customer
information. Existing `studio-form.tsx` lint debt remains: 9 unrelated
pre-existing errors and one dependency warning; the touched lines introduce
no new lint failures.

**Release gate:** This is a code proposal, **not** a production deployment.
The production bundle is still `index-D_mk3ITC.js`. CHG-101 has no production
release authorization. Rehearse the complete bundle on staging, obtain
human production approval, publish one governed immutable image and repeat
the major-flow smoke check. No order, payment, fulfillment, stock or price
data may be changed as part of this follow-up.

### Staging rehearsal (2026-12-01)

The candidate admin bundle was built from commit `ffe3857a` with the staging
backend URL and deployed only to the staging admin
(`buildkart-hosted-pilot-medusa-api-1`), replacing staging's
`index-DTjUygmF.js` with **`index-BFXq73K3.js`**. Staging's previous bundle is
backed up in the container as `dist.bak-chg101-20261201-110031`.

| Check | Result |
|---|---|
| Staging admin loads candidate | Pass: `/dashboard` serves `index-BFXq73K3.js`; login and Orders load |
| 768px Orders | Pass: table client/scroll width 744/744; total header ends at 756px inside the 768px viewport; screenshot inspected |
| COD order #255 | Pass: COD banner present, native capture section absent, ₹38.90 authorized/outstanding intact |
| Product pricing fallback | Pass: staging product `prod_01M4EC9DSWE08EJD6RPAZSK56Z` shows **7/7 offers** with `B2C fallback · no B2B terms`; screenshot inspected |
| Moved routes | Pass: Fulfillment, Shipments, Returns, Inventory requests, Seller health, Settlements and COD collections headings load |
| Browser errors | Pass on changed pages: no console/page errors; one pre-existing staging 400 on `/admin/buildkart/settlement-statements?period=2026-12` |
| Non-COD live payment | Not available: staging has exactly one order and one payment session, both `pp_cod_cod`. The non-COD behavior remains covered by the synthetic unit test only |
| Staging order search | Not representative: the staging API image does not contain the production `matchesGroup` order-groups patch; search returns empty there. Production already has the patched route |

The candidate was built for production with
`MERCUR_BACKEND_URL=https://ops.gobazarbee.com` and the production COD settings
after explicit human release approval.

### Production release and verification (2026-12-01)

The owner approved the production release in chat. The production admin bundle
`index-D_mk3ITC.js` was replaced with **`index-CrKGrsK_.js`**; the previous
bundle is retained in the container as
`dist.bak-chg101-20261201-112233`.

| Check | Result |
|---|---|
| Served bundle | Pass: `/dashboard` serves `index-CrKGrsK_.js`; internal `/dashboard` returns 200 |
| COD order #16 | Pass: COD banner present, native capture section absent, line ₹1,771 / shipping ₹99 / total ₹1,781.45 |
| 768px Orders | Pass: table client/scroll width 744/744; total header ends at 756px inside the viewport; screenshot inspected |
| Orders list and search | Pass: #16 row shows customer, Authorized, Not fulfilled and ₹1,781.45; search `16` returns the right group |
| Product B2B display | Pass: PowerMax B2B ₹1,682 remains; UrbanBuild shows ₹1,771 **B2C fallback · no B2B terms** |
| Navigation | Pass: Orders subnav Fulfillment / Shipments / Returns intact |
| Console/page errors | Pass: zero on changed pages |

No order, payment, fulfillment, stock or seller-price data was changed by this
release. Non-COD live behavior remains unit-tested only: production currently
has 14 COD payment sessions and no non-COD sample. The synthetic test confirms
non-COD payments keep native capture eligibility and the original message.

Rollback: replace container `/app/apps/admin/dist` with
`dist.bak-chg101-20261201-112233` and verify `index-D_mk3ITC.js`.

Follow-up finance QC and the ERPNext accounting benchmark are recorded in
`docs/updates/update-03-finance-flow-visual-qc-erpnext-benchmark.md`.

---

## 3. Benchmark method

- 12 dimensions weighted to order operations (list clarity, search, filters,
  actions, fulfillment, returns, payments, customer context, notes/audit,
  print/export, accessibility/mobile/roles).
- Shopify is scored as the 100-point reference.
- BazarBee is scored from the live production UI, the API responses, and the
  data dry runs recorded in this document.

---

## 4. Scorecard

| # | Dimension | Weight | Shopify reference | BazarBee now | Score |
|---|---|---|---|---|---|
| 1 | List clarity and status visibility | 10 | Flat rows; customer, payment, fulfillment, delivery, items, tags | Customer, payment and fulfillment now visible; no delivery status, items count or tags | 7/10 |
| 2 | Search | 10 | Order no., customer, email, phone, SKU, product, tracking, tags, notes | Order no., email, `#G14`; bounded to 100 groups; no SKU/tracking | 6/10 |
| 3 | Filters and saved views | 10 | Status/payment/fulfillment/risk/date/channel/location/tag filters + saved views | Customer, Store, Sales Channel, Created, Updated; no saved views | 3/10 |
| 4 | Bulk actions | 8 | Fulfill, archive, cancel, print, export, tag, change location | None | 1/8 |
| 5 | Order actions | 12 | Fulfill, refund, return, cancel, edit, duplicate, print, archive, mark paid, hold | Capture (disabled for COD) and Cancel only | 2/12 |
| 6 | Fulfillment workflow | 12 | Multi-location, partial, carrier/tracking, labels, packing slips, notify | Read-only delivery card; no create-fulfillment; allocation blocked | 2/12 |
| 7 | Returns and exchanges | 6 | First-class return, exchange, refund reasons, restock | Read-only returns card; no create-return | 1/6 |
| 8 | Payments and COD | 8 | Capture, refund, mark paid, partial refunds, fraud analysis | Good COD banner and payment breakdown; "ready to be captured" contradicts COD | 4/8 |
| 9 | Customer context | 6 | LTV, order count, tags, notes, segmentation, addresses | Name/email/phone/address; no LTV, order count or tags | 4/6 |
| 10 | Notes, tags, timeline | 6 | Internal notes, tags, metafields, full timeline | Activity timeline only; raw metadata/JSON exposed | 2/6 |
| 11 | Print, export, notifications | 6 | Packing slips, invoices, CSV, customer notifications | Not implemented/verified | 1/6 |
| 12 | Accessibility, mobile, roles | 6 | Mature a11y, mobile app, staff permissions | axe critical unnamed buttons/images; 768 px total clipped; no RBAC | 2/6 |
| | **Total** | **100** | **100** | | **~35** |

---

## 5. Gap register

### P0 - order must be actionable

| ID | Gap | Shopify reference | BazarBee now | Update | Acceptance |
|---|---|---|---|---|---|
| P0-1 | Fulfillment (deferred: simulated) | Fulfill items, split by location, tracking, label, notify | Delivery card only; no action | Deferred by owner decision; keep read-only | None while fulfillment is simulated |
| P0-2 | COD capture contradiction (fixed) | COD is a payment method with its own rules | Banner and native payment copy now agree; capture remains disabled | Hide capture for COD; show "Collect at delivery" + dues link | No contradictory "ready to be captured" copy on COD orders |
| P0-3 | Refund / return / cancel (deferred: simulated) | Refund, create return, exchange, cancel with reason and restock | Only Cancel | Deferred by owner decision; keep as workflow evidence | None while fulfillment is simulated |
| P0-4 | Allocation flag (deferred: simulated) | Stock tracked per offer/location | 140 active offers remain `manage_inventory=false` | Not applied; fulfillment stays simulated | None while simulated |
| P0-5 | Money units on order pages (fixed) | Amounts render in the storefront's major units | Order #16 verified: line ₹1,771, shipping ₹99, total ₹1,781.45; no 100× values | Applied to order list, detail, payments and activity; keep in the patch script | Order and product totals agree with the storefront |
| P0-6 | Production allocation publisher (deferred: simulated) | Allocation events flow to the seller/shipment pipeline | Code is **staging-only**: `publish-marketplace-allocations.ts` lines 26-30 and `marketplace-allocation-event.ts` lines 196-200 reject any environment other than `staging` | Not enabled; keep simulated | None while simulated |

### P1 - daily queues

| ID | Gap | Shopify reference | BazarBee now | Update | Acceptance |
|---|---|---|---|---|---|
| P1-1 | Saved views | Unfulfilled, Unpaid, Open, custom | Only B2C/B2B channel | Add Unfulfilled / Unpaid / COD due / Today; save custom filters | One click to the daily queue |
| P1-2 | Status filters | Payment, fulfillment, risk, date, location | Customer, Store, Channel, Created, Updated | Add payment/fulfillment/order status and date presets | Filter combinations return correct counts |
| P1-3 | Bulk actions | Select many -> fulfill/cancel/print/export/tag | No row selection | Add checkboxes and bulk fulfill/cancel/print/export | Bulk action applies to all selected and logs per order |
| P1-4 | Search depth | SKU, product, tracking, phone, tags, notes | Number, email, `#G`; 100-group bound | Add SKU/tracking/phone; move to SQL-level search | Search returns correct results past 100 groups |
| P1-5 | Notes and tags | Internal notes, tags, metafields, apps | Raw metadata/JSON | Add operator notes and order tags; collapse metadata under Advanced | Notes/tags persist and appear in timeline |

### P2 - polish and scale

| ID | Gap | Update | Acceptance |
|---|---|---|---|
| P2-1 | Customer context | Add orders count, lifetime value, last order, customer link | Sidebar shows the three metrics and links to the customer |
| P2-2 | Print / export / notify | Packing slip print, CSV export, resend confirmation | Buttons produce the document/export and log the action |
| P2-3 | Accessibility | aria-labels for icon buttons, alt text for images, focus, responsive columns | axe critical violations cleared; 768 px usable |
| P2-4 | Roles | Staff roles for support/ops/finance | Least-privilege roles enforced server-side |
| P2-5 | Order list columns | Delivery status, items count, tags, channel | Columns available and configurable |

---

## 6. Where BazarBee is ahead or different

- **Multi-vendor order groups:** `#G14 -> #16`, one row per store group, seller
  column. Shopify needs apps/markets for this.
- **COD operations:** collect-at-delivery banner, seller dues, settlement
  statements. Shopify COD is app-based.
- **B2B/B2C split:** channel filter and canonical metadata. Shopify Plus B2B is
  a separate surface.
- **Seller allocation visibility:** the Store column and allocation state are
  first-class; Shopify's fulfillment orders are location-based, not seller-based.

The goal is to keep the marketplace model and borrow Shopify's action surface,
not to clone Shopify.

---

## 7. Work plan

### Phase 0 - data prerequisites (before order actions)

- [ ] Approve and apply the 140-offer `manage_inventory=true` update.
- [ ] Load real stock counts (placeholder is 100 per SKU today).
- [ ] Configure GST tax rates and set the store default region.
- [ ] Reconcile the 76 price rows >= INR 100,000 and 447 duplicate price groups.
- [ ] Decide what to do with the 16 pending test orders.

### Phase 1 - P0 order actions

- [ ] Create fulfillment / shipment from the order, with tracking and notify.
- [ ] Fix COD capture copy and button.
- [ ] Refund, create return, cancel with reason and confirmation.
- [ ] Acceptance: one controlled order goes placement -> allocation -> shipment
      -> delivery status, and one refund/return path is exercised.

### Phase 2 - P1 queues

- [ ] Orders saved view: Fulfillment (unfulfilled, delivery exceptions, RTO).
- [ ] Seller health (activity + SLA + catalog + COD dues).
- [ ] Inventory requests under Catalog -> Inventory -> Requests.
- [ ] Additional saved views and status/date filters.
- [ ] Bulk actions.
- [ ] Search by SKU/tracking/phone; SQL-level search.
- [ ] Notes and tags.

### Phase 3 - P2 polish

- [ ] Customer context metrics.
- [ ] Print/export/notify.
- [ ] Accessibility and responsive columns.
- [ ] Staff roles.
- [ ] Configurable order columns.

---

## 8. Verification plan

| Change | Verification |
|---|---|
| Order list columns/status | Playwright screenshot at 1440 and 768; customer, payment, fulfillment visible; no console errors |
| Search | `16`, `15`, customer email, `#G14` return the expected order/group; past-100 fixture for SQL search |
| Product create | Create title + category + variant (seller/SKU/details); 201; appears in list; delete cleanly |
| Merchandising | Banner studio loads; Create banner editor opens; badge reads Production |
| Fulfillment | Controlled order reaches Allocated -> Booked; shipment/tracking visible |
| COD | No capture action; collect-at-delivery copy only; dues link works |
| Refund/return | Refund and return records created; timeline events; totals update |
| Accessibility | axe critical violations = 0 on orders list/detail; keyboard focus visible |

---

## 9. Open decisions and approvals

1. **Inventory flag (deferred):** owner chose simulated fulfillment in
   section 2g. Do not apply `manage_inventory=true` to the 140 active offers.
2. **Test orders (deferred):** no cancellation or re-allocation pass as part
   of this QC. Revisit only if real fulfillment is approved.
3. **Stock data (deferred):** placeholder counts remain unsuitable for real
   stock tracking. Replace them before revisiting production allocation.
4. **Deployment (accepted):** the current admin is a container-level
   escape-hatch release. Future image builds must pass
   `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`.
5. **Order-page money (fixed):** the minor-unit pass is applied and verified
   (order #16: ₹1,771 line / ₹99 shipping / ₹1,781.45 total). No longer open.
6. **Production allocation (decided 2026-12-02):** keep fulfillment simulated.
   No `manage_inventory` change and no allocation-publisher change. Revisit when
   real stock, carrier integration and seller fulfillment are ready.
7. **QC exceptions (accepted/deferred):** the missing UrbanBuild Supply B2B
   price and 768px Orders total visibility remain factual failures, not fixed
   items. The non-COD/refund states and patch durability remain unverified
   risks; see section 2i before expanding payment workflows or rebuilding.

**Decided on 2026-12-01 (section 2d):** commerce IA choices are Orders saved
view, Seller health and Catalog -> Inventory -> Requests. The first nav pass,
Settings delivery-rates placement and order-money fix are shipped; the true
saved view, Seller health metrics and Catalog -> Inventory hierarchy are
accepted/deferred per section 2f.

---

## 10. Evidence

### Order page / benchmark

- Production order `#16` (`order_01M8CHPB51RB3QN7S7YEBGB8XE`) - customer
  Jayeshdangra, COD, Authorized, Not fulfilled, total ₹1,781.45.
- Order list after fix: customer email + payment + fulfillment visible on
  single-store groups.
- Shopify benchmark: 12 dimensions, weighted 100, BazarBee ~35.

### Search

| Query | Result |
|---|---|
| `16` | `#G14 / #16` |
| `jayeshdangra@gmail.com` | `#G14 / #16` |
| `#G14` | only `#G14` |
| `15` | `#G13 / #15` |

### Inventory dry run

- 140 active offers, 100 active variants, 30 multi-seller variants.
- 1,831 `offer_inventory_item` links (one per offer, including historical).
- 140/140 active offers have exactly one correct link to the SKU at the
  seller's own warehouse.
- 140/140 linked items have stock > 0 (placeholder 100).
- 140/140 active offers have `manage_inventory=false`; staging's working offer
  has `true`.
- The staging order variant also has no variant link; the offer-level flag and
  link are the operative path.

### Products page (2026-12-01)

- Product `prod_01M83ZRDM0JFFNPW095GMN22XG`: B2C `₹1,771` for both
  seller offers after the minor-unit display fix; B2B `₹1,682` for
  PowerMax Depot and **Not set** for UrbanBuild Supply at current-session QC.
- No visible `stag` text on the products list, create page or any product tab.
- Content preview no longer defaults to `api-staging.pinakaplay.cloud` in the
  built bundle.
- Deployed bundle `index-oqduOcPl.js`; backup `dist.bak-20261130-200902`.

### Commerce operations (2026-12-01)

- COD: 14 collections, 0 collected; expected amounts populated but the seller id
  column is blank on the order groups.
- Settlements: 0 collected orders, no dues posted for 2026-11; simulated ledger,
  no payout execution.
- Shipments: 0; returns: 0; seller activity: 0 changes.
- Delivery rates: 1 row (AquaFlow Supplies, pincode 400001, ₹49, updated by
  admin).
- Order delivery & returns: 53 cart rows, "No order group", customer UUIDs
  instead of order/customer references.

### Production allocation gate (2026-12-02)

- `services/backend/packages/api/src/subscribers/publish-marketplace-allocations.ts`
  lines 26-30: refuses to publish unless `BUILDKART_ENVIRONMENT` is exactly
  `staging`.
- `services/backend/packages/api/src/integrations/marketplace-allocation-event.ts`
  lines 196-200: throws `"Marketplace allocation publishing is authorized for
  staging only."`
- Production runs with `BUILDKART_ENVIRONMENT=production`; therefore the
  `manage_inventory=true` flag (P0-4) is necessary but not sufficient for
  production allocations or shipments.

### Code

- `3dd36a1` - order list customer/status, production badges, product create
  guard, `patch-mercur-admin.mjs`, Dockerfile step.
- `5b0f675` - order-group search route and `patch-mercur-order-search.mjs`,
  Dockerfile step.
- `9e6d5651` - products staging copy cleanup and B2C minor-unit formatting.

---

## 11. Risks and rollback

| Risk | Mitigation |
|---|---|
| Enabling `manage_inventory` against placeholder stock | Load real counts first, or run a controlled pilot and watch for oversell |
| Container-level admin bundle lost on redeploy | Next image build includes both patch scripts; pass the production backend URL |
| Search bounded to 100 groups | Fine at 16 orders; SQL search is P1-4 before scale |
| Order actions write production data | Use confirmation + reason, audit timeline, and test on a controlled order |
| Order and product money disagree by 100x | Apply P0-5 before enabling order actions; verify line, shipping and total against the storefront |
| Nav regroup breaks bookmarked routes | Add redirects from old URLs; keep entity IDs and deep links stable |
| Accessibility regressions | axe check in the verification set; fix icon labels first |

Rollback for the live admin: the previous `apps/admin/dist` is kept as
`dist.bak-*` in the container. Rollback for the API route: the original
`order-groups/route.js.bak-*` is kept beside the patched route.
