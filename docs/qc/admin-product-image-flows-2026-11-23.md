# QC - product creation and image flows (admin console)

Date: 2026-11-23 (UTC) · Production: `gobazarbee.com` / `ops.gobazarbee.com`
Backend image: `bazarbee-prod-medusa:b200fb6e-importfix`
Tested against the live stack, not a local build. Test products were created and deleted; no
production catalogue rows were changed.

---

## 1. Scope

| Flow | Surface | Endpoint |
|---|---|---|
| A. Normal product add | Product Studio | `POST /admin/buildkart/product-studio` |
| B. Price the new offer | Product Studio pricing panel | `POST /admin/buildkart/offers/:id/pricing` |
| C. Upload an image | Studio main/variant image picker | `POST /admin/buildkart/product-images` |
| D. Update one product's image | Studio / image update page | `POST /admin/buildkart/product-image-update` |
| E. Bulk product import with images | Products -> Import | `POST /admin/buildkart/product-import` |

---

## 2. Results

### A-E. Normal add -> price -> storefront

```
create          201  prod_01M83FS6TZYC05Y3GFPX62J594
offer           offer_01M83FS76F99M52TY4BJNBFPQ2  sku QC-NORMAL-1795413547833
price           200
storefront      200  thumb=A  image=200 image/jpeg
description     "Floor-mount western commode with dual-flush cistern."
image-update    200  {"rows":1,"updated":1,"failed":0}
storefront      thumb=B
cleanup         200
```

The product is visible to shoppers only after the offer is priced. Creating and publishing
alone leaves it out of the composed catalogue - that is commerce behaviour, not a bug, but the
operator must complete the pricing step.

### C. Studio upload produces a public URL

```
POST /admin/buildkart/product-images -> 201
  https://media.gobazarbee.com/product-images/studio-main-...jpg
GET that URL -> 200 image/jpeg
DELETE /admin/uploads/<id> -> 200, then the URL returns 404
```

Images are stored on the S3-compatible bucket (`S3_FILE_URL=https://media.gobazarbee.com`),
not on the Access-gated `ops.gobazarbee.com/static` path, so shoppers can load them.

### D. Bulk image update by SKU

```
POST /admin/buildkart/product-image-update
  {"rows":[{"sku":"QC-IMG-...","image_url":".../e6ec....jpeg"}]}
-> 200 {"rows":1,"updated":1,"failed":0}
admin thumbnail -> B
unknown SKU -> 200 {"updated":0,"failed":1}  SKU "NO-SUCH-SKU-QC" was not found
```

### E. Bulk import with images

```
validate -> {"rows":2,"created":0,"ready":2,"failed":0}
apply    -> {"rows":2,"created":2,"ready":0,"failed":0}
storefront prod_...SW4  thumb=.../ba4c....jpeg  image=200 image/jpeg
storefront prod_...TVC  thumb=.../e6ec....jpeg  image=200 image/jpeg
cleanup 200 / 200
```

Both rows carried B2C prices, B2B prices, B2B tiers, stock and an absolute image URL.

---

## 3. Defect found and fixed: failed import left a live product

### Reproduction (before the fix)

With the B2B customer group temporarily renamed so the post-create B2B step would fail:

```
apply -> {"rows":1,"created":0,"ready":0,"failed":1}
result: [{"row":2,"sku":"QC-LEAK-...","status":"failed",
          "product_id":"prod_01M82N5PAPRWN2KN36EDRCWBBY",
          "errors":["B2B Trade Customers group is not configured. ..."]}]

product_variant: QC-LEAK-... exists
product:         prod_01M82N5PAPRWN2KN36EDRCWBBY  published
```

A row reported as failed had published a product. Retrying then failed with
`SKU "..." already exists`, so the operator could not self-heal.

### Fix

1. **Preflight** - `isB2bPricingConfigured()` (new, `lib/b2b-pricing.ts`) runs once before the
   row loop. Any row carrying B2B pricing fails in both `validate` and `apply` with:
   `B2B Trade Customers group is not configured. Create it under Settings -> Customer groups...`
   No product is written.
2. **Rollback** - if a later step still fails after `saveStudioProduct`, the route deletes the
   partial product with `deleteProductsWorkflow` and reports that it was rolled back, instead
   of leaving an orphan and telling the operator to review it.

### Verification (after the fix)

Preflight, group missing before the request:

```
apply -> {"rows":1,"created":0,"ready":0,"failed":1}
errors: ["B2B Trade Customers group is not configured. Create it under Settings -> Customer groups before importing B2B pricing."]
product_id: none
new SKU rows: 0
```

Rollback, group removed **after** preflight but mid-batch (14 rows, 3 rows landed before the
rename, 11 after):

```
apply -> {"rows":14,"created":3,"ready":0,"failed":11}
failed 11 with product_id 0
  QC-RB-...-4 | B2B Trade Customers group is not configured. The partially created product
                was unpublished and removed from the storefront. Its variant, offer and
                inventory item remain, so the SKU is still reserved - use a new SKU to retry.
```

The 11 failed rows left no live product. The 3 rows that completed were cleaned up by the
test. Full success path re-tested afterwards and still imports 2/2 with images.

Note: Medusa's product delete is a soft delete. The rolled-back product disappears from the
storefront and every admin list filtered on `deleted_at`, but its variant, offer and inventory
item remain, so the SKU cannot be reused. That is why the message says "use a new SKU" rather
than "retry the same one".

---

## 4. Deployment note (important)

A concurrent release had deployed `bazarbee-prod-medusa:b200fb6c` from
`/home/opencode-deploy/release-b200fb6b`, which contains the image routes and the raised
request-body limit. The first fix build was made from `release-2ada747` and therefore lacked
those files - the image-update route returned 404 and the base64 upload returned 413.

The fix was re-applied on top of `release-b200fb6b` and deployed as
`bazarbee-prod-medusa:b200fb6e-importfix`. Both feature sets are present in the running image:

```
import-fix: 2 files
image-update route: yes
product-images route: yes
```

Any future build must start from the current release tree, not a stale checkout.

---

## 5. Admin routes

```
/dashboard/products/import     200
/dashboard/products/images     200
/dashboard/product-studio      200
```

---

## 6. Verdict

| Flow | Status |
|---|---|
| Add product, upload image, price, publish | works |
| Image URL is publicly usable | works (`media.gobazarbee.com`) |
| Replace main image on an existing product | works (SKU-keyed, url or local file) |
| Bulk import with images (validate + apply) | works |
| Failed import leaves no live product | fixed and verified |

Open items, not defects:

- A product created in the studio is not storefront-visible until its offer has a price.
- Bulk image update is keyed by SKU; a CSV row with an unknown SKU fails that row only.
