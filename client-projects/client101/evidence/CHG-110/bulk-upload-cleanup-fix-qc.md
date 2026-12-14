# CHG-110 — product bulk-upload cleanup fix QC

Date: 2026-12-14 · Lane A (UI only) · Status: implemented locally, not deployed.

## Defect

On `/dashboard/products/images` (Update product images) the cleanup loop decided what to
delete from the SKUs of failed rows:

```ts
const uploaded = uploadedByKey.get(imageFileKey(reference));
if (uploaded && !usedUrls.has(skuOf(row))) {
  await discardUploadedProductImage(uploaded.id);
}
```

When one selected local file was shared by an updated row and a failed row, the failed row
discarded the shared upload even though the updated product's thumbnail still pointed at
its URL. Reproduced in the local harness before the fix:

```
uploads=1 discards=["up_1"]   # SKU-OK-1 updated, SKU-FAIL-2 failed, both image_file=Shared.png
```

The CSV import page already handled shared uploads correctly; the defect was isolated to
the Update images cleanup.

## Fix

- New pure module `services/backend/apps/admin/src/lib/product-image-cleanup.ts` exporting
  `uploadsToDiscard({ uploadsByKey, keysByRow, results, successStatuses })`. It collects the
  file keys of rows whose status succeeded (by CSV row number) and returns ids of uploads
  no successful row references.
- Update images page builds `keysByRow` (row number → lowercase file key) during upload and
  calls `uploadsToDiscard` with `["updated"]`.
- Import page calls the same helper with `["created"]`; behaviour unchanged.

## Files

| File | Change |
|---|---|
| `services/backend/apps/admin/src/lib/product-image-cleanup.ts` | new pure helper |
| `services/backend/apps/admin/src/routes/products/images/page.tsx` | use helper; removes SKU-based loop |
| `services/backend/apps/admin/src/routes/products/import/page.tsx` | use helper; no behaviour change |
| `services/backend/apps/admin/tests/product-image-upload-cleanup.test.ts` | 7 regression tests |

## Verification

```
bun test tests/product-image-upload-cleanup.test.ts tests/category-create-model.test.ts
 11 pass, 0 fail, 17 expect() calls
bun run build   (tsc -b && vite build)  -> built in 30.75s, no type errors
bunx eslint <changed files>            -> clean
```

Rebuilt `apps/admin/dist` driven by the Playwright harness (API intercepted, backend URL
`http://localhost:9000`):

| Check | Result |
|---|---|
| Products list → Import CSV → `/products/import` | pass |
| Update images, shared file: row 2 `updated`, row 3 `failed` | pass — 1 upload, **0 discards** |
| Update images, orphan file on failed row | pass — 2 uploads, `discards=["up_2"]` |
| Update images happy path, 2 rows / 2 files updated | pass — 2 uploads, 0 discards, 2 Open product links |
| Import CSV 8-step suite (validate, apply, local images, guards) | pass 8/8 — shared upload `up_1` kept, unused `up_2`/`up_3` discarded |
| Page/console errors | 0 |

Screenshots:

- `bulk-01-products-list.png` — Products list with Import CSV entry point
- `bulk-02-images-shared-result.png` — Update images result after the shared-file scenario
- `bulk-03-images-ok.png` — Update images happy path

## Residual

- Not deployed. Production admin is built into `bazarbee-prod-medusa:19fecfc9-admin-qc` and
  still carries the old loop; release needs production approval.
- Bulk product import live validate passed against production earlier the same day
  (7-row and 4-row probes, 0 writes); live apply creation was not run to avoid junk products.
