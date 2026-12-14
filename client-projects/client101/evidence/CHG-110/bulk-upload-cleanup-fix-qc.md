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

## Production deployment (2026-12-14)

Approved by human-requester in chat. Release commit `cffbf866` (fix commit `6509ab46`).

| Item | Value |
|---|---|
| Image | `bazarbee-prod-medusa:cffbf866-cleanup-invite` |
| Image id | `sha256:a1303cf57af8034b6d7b9eb7070d2e09f3c4c19b4800d8b06ae3c2fe86bb5530` |
| Previous | `bazarbee-prod-medusa:19fecfc9-admin-qc` |
| Containers | medusa-api (healthy), medusa-worker; restarts 0 |
| Backup | `.env.bak-chg110-111-20261214T172808Z` |

Post-deploy checks:

- Pre-flight `bun test /app/apps/admin/tests/product-image-upload-cleanup.test.ts` in the image:
  7 pass, 0 fail (same in the running container).
- Production-built admin bundle extracted from the running container and driven by the harness:
  shared-file scenario `1 upload kept, discards=[]`; orphan scenario `discards=["up_2"]`;
  happy path 4/4; import CSV suite 8/8; page errors 0.
- Live product-import validate against the new medusa image: 200, 4 rows (1 ready, 3 failed as
  expected), 0 writes; DB probe rows 0.
- `/dashboard/` served by the new image returns the new admin index (`index-Cb-TdSTE.js`).

## Residual

- Live product creation (import apply) on production remains unexercised by QC; validate mode
  was verified live.
- Rollback: restore `.env.bak-chg110-111-20261214T172808Z`, `compose up -d medusa-api
  medusa-worker`, restart proxy.
- The medusa image also shipped CHG-109 vendor changes and the nginx template (see CHG-109).
