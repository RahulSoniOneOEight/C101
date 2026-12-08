# Catalogue management in the ops console

How categories, subcategories and product types are created and changed in production, and what each
one does to the storefront. Everything here is done in `https://ops.gobazarbee.com` unless a section
says otherwise.

The category tree and counts were read from the live Experience API on 2026-12-08.
The simpler admin creation flow described below is implemented in source but requires an
authorized deployment before it is available in the production console.

## Categories and subcategories — Catalog -> Categories

The console manages a Medusa category tree: a category with a parent is a subcategory.

### Create a subcategory

1. **Catalog -> Categories -> [parent category] -> Add subcategory.**
2. Enter a name; the suggested URL handle can be edited. The parent is preselected. Optionally
   enter a description; expand Advanced settings for status or visibility.
3. **Create subcategory**, or **Create & add another** to keep the same parent and enter the next
   child. New categories append at the end; reorder separately if needed.

The main **Catalog -> Categories -> Create** action opens the same form, with a **Parent category**
selector. Choose None for a root; only roots can be parents. An existing name under the chosen
parent or an existing URL handle triggers a warning and a link to the existing category. Media and
icon editing remain on the category detail page after creation.

Until the source is deployed, production still has the older two-step **Details -> Organize Ranking**
drag-to-nest flow.

### Re-nest or reorder later

Categories list -> **Edit ranking** (organiser for every row), or a row's `...` -> Edit.

### Rules that matter

- **Two levels.** The storefront lists roots as aisles; aisle product queries and child navigation
  consider only direct children. The counts API does roll up deeper descendants, which means a
  grandchild could inflate the count without its products appearing in the aisle. The quick-create
  parent picker therefore permits roots only; do not create grandchildren via ranking.
- **The handle is the URL contract.** It is what job prompts, filters and saved links store (for
  example `seeds-&-fertilizers`). Renaming the title does not change the handle; changing the
  handle itself can break old links.
- **Empty aisles are hidden from shoppers.** A root whose rollup count is zero is dropped from the
  storefront payload; it stays visible in the console.
- **Delete is a soft delete.** Product links survive; the category leaves the tree.
- **Status and visibility.** `Inactive` hides it from public surfaces; `Internal` keeps it out of
  customer-facing lists.

### API equivalent

```
POST /admin/product-categories
  { "name", "handle", "parent_category_id", "rank", "is_active", "is_internal" }
```

`parent_category_id` is what makes it a subcategory; `rank` appends it after current siblings.

## Product types

- Set per product: **Catalog -> Products -> product -> Type**. Backed by Medusa's `product_type`
  table; typing a new value creates the type. There is **no dedicated "Product types" page**.
- Live today: 30 types across 102 products, all typed.
- **Second, parallel field:** Product Studio writes a free-text `metadata.product_type`. All 102
  products carry both and they agree today, but nothing enforces it — editing Type in the product
  form does not update the Studio field, and vice versa.
- The storefront does not read either field; type is internal merchandising data at present.

## Related surfaces

| Surface | Controls |
|---|---|
| Catalog -> Categories | the tree: what exists, parent/child, handle, status, visibility |
| Merchandising -> Category presentation | per-aisle label, supporting copy, description, icon, hero alt, banners |
| Merchandising -> Banners | banner records, including category banners |
| Merchandising -> Storefront layouts | product rails on the home page |
| Merchandising -> Job prompts | the "Start with the job" chips (validated against live aisles) |

## Quick-create verification and release gate (2026-12-08)

- Admin and API TypeScript checks, admin lint, five focused unit tests and the COD-only static admin
  build passed. The build was checked for the replacement create route and the parent-page widget.
- Local Vite/Playwright preview used mocked authenticated API responses (no production writes):
  root selection, parent-page button, duplicate warning, "Create & add another", parent id and
  append ranks passed. Desktop and 390px screenshots were reviewed; no console errors in the final
  preview.
- The API and UI are a single bundle: the new form needs the direct children and ranks added to
  `GET /admin/buildkart/categories`. Do not deploy the UI alone. A write cycle against an isolated
  preview database and authorized production deployment are still pending.
