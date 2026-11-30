# Update 3 - Products page QC: staging copy and minor-unit price fix

- **Date:** 2026-12-01
- **Status:** Shipped; order-page price formatter remains
- **Branch:** `feat/product-media-upload`
- **Commit:** `9e6d5651` (staging copy cleanup + product B2C minor-unit display)
- **Related:** `3dd36a1` (order list/status + production badges), `5b0f675` (order search)

---

## 1. Scope

Reviewed in production through the admin UI:

- Products list
- Create product: Overview, Variants & offers, Inventory, Activity, Review & visibility
- Update product: same tabs, including variant editing, pricing, inventory, review actions
- Import CSV and Update images entry pages
- Content/editorial badges and content preview API default

The main flow is sound: required title/category, per-variant seller/SKU/details, save
variant, price, review, publish. The fixes below remove staging copy and correct the
product price display.

---

## 2. Staging references found and fixed

| Where | Before | After |
|---|---|---|
| Product Studio -> Inventory item detail | `Staging ledger: X available, Y reserved (fixture data)` | `Fixture snapshot: X available, Y reserved (test data, not Tryton stock)` |
| Content document editor | Orange `Staging` badge | `EnvironmentBadge` (reads **Production** on `ops.gobazarbee.com`) |
| Content property page | Orange `Staging` badge | `EnvironmentBadge` |
| Content preview API fallback | `https://api-staging.pinakaplay.cloud` | Same-origin `/v1` (nginx routes to the experience API) |
| Shipments / returns / order statuses | `Simulated staging data` | `Simulated data` |
| Seller activity / inventory requests / order channels | `Staging data` | `Simulated data` |
| Settlement statements | `Staging ledger` | `Simulated ledger` |
| Shipment/return error strings | `staging shipment` / `staging action` | `simulated shipment` / `simulated action` |

The environment badge still reads **Staging** on the staging host; that is correct and
intentional. Internal query keys such as `staging-shipment` were left unchanged because
they are not user-visible.

---

## 3. Product price fix (B2C was 100x)

The Product Studio treated Medusa's `prices[].amount` as a major amount:

- Variant row B2C: **₹1,77,100** (wrong)
- Pricing table B2C: **₹1,77,100** (wrong)
- B2B: **₹1,682** (correct, already used `inrMinor`)

Medusa stores INR in minor units here (`unit_amount_minor: 177100`), and the storefront
shows ₹1,771. The Product Studio now formats the four B2C display call sites with
`inrMinor`, so the page shows:

- B2C: **₹1,771**
- B2B: **₹1,682**

This aligns the product page with the API and the storefront.

---

## 4. Remaining P0 - order page still displays minor as major

The order page still renders raw minor amounts:

| Field | Order #16 now | Intended |
|---|---|---|
| Line item | ₹1,77,100 | ₹1,771 |
| Shipping | ₹9,900 | ₹99 |
| Total | ₹1,78,145 | ₹1,781.45 |

The product page and order page disagree by 100x. The order table/detail use Medusa's
`getStylizedAmount`/admin formatters, which assume major units. This needs a dedicated
money-format pass across the order list, order detail, payment summary and activity
timeline. Do not treat the product-page fix as covering orders.

---

## 5. Suggestions

1. **Order-page money formatter (P0).** Divide minor amounts consistently; verify line,
   shipping, discount, tax, total, paid and outstanding.
2. **Product list columns.** Add price and available stock so the 76 rows >= INR 1 lakh
   and the 447 duplicate price groups are visible without opening each product.
3. **Pricing table.** Show the tier ladder (MOQ and amount) next to the base B2C/B2B,
   not only inside "Set pricing".
4. **Variant row seller.** The row shows PowerMax Depot although the variant has two
   seller offers (`2SPMZ-PM`, `2SPMZ-UB`); show "2 sellers" or list the offers.
5. **Inventory tab.** "Read-only Tryton stock" plus the fixture snapshot is honest but
   ambiguous; state which source is authoritative and mark the fixture 100 as
   non-operational.
6. **Header layout.** "Back to products" sits inside the title card and overlaps the
   header rhythm; move it to the breadcrumb or the page header action slot.
7. **Review actions.** Confirm `Unpublish`, `Pause` and `Archive` with a reason and
   audit event (match the order action pattern).
8. **Accessibility.** Add aria-labels to icon-only buttons and alt text to product
   images; the order-page axe findings apply to product cards too.

---

## 6. Verification

- Product list, new product and existing product tabs contain no visible `stag` text.
- Existing product Variants & offers shows **₹1,771 B2C / ₹1,682 B2B** for both offers.
- New product header reads **Production**, Create is disabled with
  `Before creating: add title, category, seller, SKU and details on every variant.`
- No console errors on the product pages.
- Content preview default no longer references `api-staging.pinakaplay.cloud` in the
  built bundle.

---

## 7. Evidence

- Product Studio source: `apps/admin/src/routes/product-studio/studio-form.tsx`
- Environment badge: `apps/admin/src/components/environment-badge.tsx`
- Content API fallback: `apps/admin/src/routes/content/[kind]/[documentId]/page.tsx`
- Deployed admin bundle: `/dashboard/assets/index-oqduOcPl.js`
- Container backup: `apps/admin/dist.bak-20261130-200902`
