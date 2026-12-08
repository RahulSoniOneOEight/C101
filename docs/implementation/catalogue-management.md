# Catalogue management in the ops console

How categories, subcategories and product types are created and changed in production, and what each
one does to the storefront. Everything here is done in `https://ops.gobazarbee.com` unless a section
says otherwise.

Verified against the running console and database on 2026-12-08.

## Categories and subcategories — Catalog -> Categories

The console manages a Medusa category tree: a category with a parent is a subcategory.

### Create a subcategory

1. **Catalog -> Categories -> Create.**
2. **Details** step: `Title` (required), `Handle` (optional, derived from the title), `Description`,
   `Status` (Active / Inactive), `Visibility` (Public / Internal), `Media`, `Icon`. Then **Continue**.
3. **Organize Ranking** step: the drawer lists the whole tree with the new row at the top marked
   **New**. Drag that row by its grip and drop it **indented under the parent**, then position it
   among its siblings. Keyboard: focus the row, **space** to pick up, arrows to move, **space** to
   drop.
4. **Save.**

The Details step has **no parent field**. The parent exists only as that drag-and-drop indentation.

### Re-nest or reorder later

Categories list -> **Edit ranking** (the same organiser for every row), or a row's `...` -> Edit.

### Rules that matter

- **Two levels.** The storefront lists only roots as aisles and rolls products up from **direct
  children**. A grandchild exists in the console but never appears under its root's aisle or count.
- **The handle is the contract.** It is the URL slug and what job prompts, filters and saved links
  store (for example `seeds-&-fertilizers`). Renaming the title does not change the handle.
- **Empty aisles are hidden from shoppers.** A root whose rollup count is zero is dropped from the
  storefront payload; it stays visible in the console.
- **Delete is a soft delete.** Product links survive; the category leaves the tree.
- **Status and visibility.** `Inactive` hides it from public surfaces; `Internal` keeps it out of
  customer-facing lists.

### API equivalent

```
POST /admin/product-categories
  { "name", "handle", "parent_category_id", "is_active", "visibility" }
```

`parent_category_id` is what makes it a subcategory; rank/order is a separate update.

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
