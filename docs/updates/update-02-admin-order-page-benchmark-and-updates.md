# Update 2 - Admin order page: Shopify benchmark and update plan

- **Date:** 2026-12-01
- **Status:** In progress - P0 decisions pending
- **Branch:** `feat/product-media-upload`
- **Commits:** `3dd36a1` (order list + production badges + product create guard), `5b0f675` (order-group search)
- **Scope:** admin order list and order detail, merchandising banner studio, Product Studio create flow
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

## 2. Already shipped (2026-11-30 / 12-01)

| Area | Change | Evidence |
|---|---|---|
| Orders list | Customer column now falls back to **email** when first/last name is empty; single-store group rows show **payment + fulfillment status** without expanding | `#16 · jayeshdangra@gmail.com · Authorized · Not fulfilled` |
| Orders list | Search now covers order number, order email, customer email/phone and `#G14`; numeric ids match exactly | `16` -> `#G14/#16`; email -> `#G14`; `#G14` -> only `#G14` |
| Merchandising | Banner studio badge reads **Production** on `ops.gobazarbee.com`; editor opens normally | `Banner studio · Production`; Create banner opens |
| Product Studio | Badge reads **Production**; Create button is disabled until title, category and a saved variant (seller, SKU, details) exist, with an explicit hint | `Before creating: add title, category, seller, SKU and details on every variant.` |
| Product create | End-to-end API create tested (`201`, product + variant + offer), then the test product and offer were removed | `prod_01M8PYDBV63RS0S11VF0RQ5SRH` created and deleted |
| Durability | Admin order-list patch is version-pinned in `scripts/patch-mercur-admin.mjs`; order search route in `scripts/patch-mercur-order-search.mjs`; both wired into the backend Dockerfile | `3dd36a1`, `5b0f675` |

Deployment note: the live admin bundle was rebuilt in the production image
container and swapped in as an escape-hatch release. The next full image build
must pass `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`, otherwise the old
`api.gobazarbee.com` login path returns.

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
| P0-1 | Fulfillment | Fulfill items, split by location, tracking, label, notify | Delivery card only; no action | Add **Fulfill / Create shipment**; unblock allocation | Order moves to Allocated -> Booked with a shipment and tracking |
| P0-2 | COD capture contradiction | COD is a payment method with its own rules | Banner says "Do not capture"; card says "ready to be captured" + disabled button | Hide capture for COD; show "Collect at delivery" + dues link | No capture action or copy on COD orders |
| P0-3 | Refund / return / cancel | Refund, create return, exchange, cancel with reason and restock | Only Cancel | Add contextual **Refund**, **Create return**, **Cancel** with confirmation and reason | Each action writes the correct order/return/refund record and timeline event |
| P0-4 | Allocation flag | Stock tracked per offer/location | 140 active offers have `manage_inventory=false`; staging's working offer is `true` | `UPDATE offer SET manage_inventory=true WHERE deleted_at IS NULL` | New order reserves stock and reaches "Allocated" |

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

- [ ] Saved views and status/date filters.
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

1. **Inventory flag:** approve `UPDATE offer SET manage_inventory=true` for 140
   active offers. Without it, new orders cannot allocate.
2. **Test orders:** leave the 16 pending orders, cancel them, or script a
   re-allocation pass after the flag change.
3. **Stock data:** replace the placeholder 100 with real counts before enabling
   tracking, or accept the risk for a controlled pilot.
4. **Deployment:** the current admin is a container-level escape-hatch release.
   The next image build must pass `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`.

---

## 10. Evidence

### Order page / benchmark

- Production order `#16` (`order_01M8CHPB51RB3QN7S7YEBGB8XE`) - customer
  Jayeshdangra, COD, Authorized, Not fulfilled, total INR 1,78,145.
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
- Product/variant link table is empty in staging too; the offer-level flag and
  link are the operative path.

### Code

- `3dd36a1` - order list customer/status, production badges, product create
  guard, `patch-mercur-admin.mjs`, Dockerfile step.
- `5b0f675` - order-group search route and `patch-mercur-order-search.mjs`,
  Dockerfile step.

---

## 11. Risks and rollback

| Risk | Mitigation |
|---|---|
| Enabling `manage_inventory` against placeholder stock | Load real counts first, or run a controlled pilot and watch for oversell |
| Container-level admin bundle lost on redeploy | Next image build includes both patch scripts; pass the production backend URL |
| Search bounded to 100 groups | Fine at 16 orders; SQL search is P1-4 before scale |
| Order actions write production data | Use confirmation + reason, audit timeline, and test on a controlled order |
| Accessibility regressions | axe check in the verification set; fix icon labels first |

Rollback for the live admin: the previous `apps/admin/dist` is kept as
`dist.bak-*` in the container. Rollback for the API route: the original
`order-groups/route.js.bak-*` is kept beside the patched route.
