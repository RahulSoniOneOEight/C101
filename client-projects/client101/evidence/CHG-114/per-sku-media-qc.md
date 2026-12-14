# CHG-114 - Per-SKU media (3 images + 1 short video) QC

Date: 2026-12-15 - Lane B (UI + API, no schema migration) - Status: implemented locally, not deployed.

## Locked decisions

- Media is optional: up to **3 ordered images** (image 1 = cover/primary) + **1 MP4 video**
  <= 5 s (5.2 s tolerance), <= 15 MB, server-side duration check; poster = image 1.
- Missing media produces readiness warnings and export status columns (`image_count`, `has_video`),
  never blocks live products.
- Seller portal accepts **URL inputs only**; admin console supports local upload or URL.
- Flutter ships image gallery + in-app video playback (`video_player`) in the same release.
- `product.thumbnail` is auto-synced to the first image of the first SKU with media.
- Bulk import/export canonical columns: `image_url_1..3`, `video_url`, `image_file_1..3`,
  `video_file`; legacy `image_url`, `variant_image_url`, `image_file`, `variant_image_file`
  still accepted.
- Existing-SKU update: any `image_url_1..3` non-blank replaces the image set; all blank keeps
  current images; `video_url` blank keeps, `REMOVE` clears.

## What changed

### Backend (Medusa API)

- `lib/product-media.ts` (new): metadata keys and shared helpers (`effectiveVariantImages`,
  `effectiveVariantVideo`, `withVariantMediaMetadata`, `firstVariantImage`, `uniqueMediaUrls`).
  - Storage without migration: `buildkart_variant_images` (`string[]`, max 3),
    `buildkart_variant_video_url`, `buildkart_variant_video_duration_seconds`; legacy
    `buildkart_variant_image_url` kept in sync with `images[0]`.
  - Legacy fallback when array absent: unique `[product.thumbnail, legacy variant image]`.
- `lib/product-studio.ts`: variants accept `images[]`, `video_url`, `video_duration_seconds`
  (max 3 images, http(s) validation, video <= 1); load returns media; cover auto-synced to
  first variant image; readiness warnings for <3 images / no video (quality warnings only).
- `lib/product-image-upload.ts`: MP4 `ftyp` sniff (rejects AVIF/HEIF), `moov -> mvhd` v0/v1
  duration parser, `validateProductVideo` (<= 15 MB, <= 5.2 s), `uploadProductVideos` public.
- `api/admin/buildkart/product-video/route.ts` (new): POST one MP4/request, returns id/url/
  mime_type/duration_seconds; uses `master-product.create` permission; bodyParser 25mb.
- `api/admin/buildkart/product-import/route.ts`: create path accepts canonical media columns
  and legacy; raw local filenames rejected with clear errors; video validation/REMOVE.
- `lib/product-bulk-update.ts`: planner handles image set replacement/keep, legacy mapping,
  video keep/REMOVE, snapshot carries variant media; cover recomputed from variants.
- `api/admin/buildkart/product-image-update/route.ts`: bulk update rewrites variant media
  metadata (max 3 images/1 video), validates rows before writes, syncs product cover to first
  SKU with stored media (variants ordered by creation).
- `lib/product-master-export.ts`: canonical media columns + `image_count` / `has_video`
  status columns using effective media.
- `api/middlewares.ts`: `/admin/buildkart/product-video` body limit 25mb.

### Admin + seller UI

- Admin Product Studio variant editor: up to 3 ordered image slots (URL or upload, make cover,
  remove), one video slot (URL or upload, duration preview, remove), shared cover preview;
  save payload sends `images`, `video_url`, `video_duration_seconds`, `thumbnail = cover`.
- Seller Product Studio: URL-only 3 image slots + 1 video URL per SKU, same save/load/cover sync.
- Admin import page: template/sample use canonical media columns, local image + video pickers
  (client checks size/type/duration), uploads once per unique file, strips file columns before
  API, cleans only uploads unused by created/updated rows.
- Admin "Update product media" page (replaces Update product images): 3 image slots via URLs or
  local files, video URL/local upload or `REMOVE`, legacy `image_url`/`image_file` as image 1.
- Admin upload helper (`lib/product-images.ts`): `checkLocalVideo`, `probeLocalVideoDuration`,
  `uploadProductVideo`.

### Experience API, web and Flutter

- `services/experience-api/src/commerce/variant-media.ts` + wiring in `index.ts` (list, detail,
  bought-together): each variant exposes `images: string[]` and
  `video: { url, poster_url, duration_seconds } | null`; internal `metadata` removed from the
  public variant payload. Legacy fallback mirrors the API helper.
- Web `ProductMediaGallery` shared by B2C PDP and trade PDP: main stage + thumbnails, video tile
  with play badge + duration, video element with controls and poster = image 1; JSON-LD image
  array uses the variant images.
- Flutter: `video_player 2.14.1`; `ProductVariant` carries images/video (composed JSON + cache);
  product detail shows up to 3 images + video tile with in-app playback (poster while loading,
  tap play/pause, error fallback).
- Nginx template: `location = /admin/buildkart/product-video` with `client_max_body_size 25m`,
  ops auth gate repeated, long timeouts.

## Verification (local)

- API Jest unit specs: **71 passed / 7 suites**
  - `product-media.unit.spec.ts` (new), `product-video-upload.unit.spec.ts` (5 pass),
    `product-image-upload.unit.spec.ts`, `product-bulk-update.unit.spec.ts`,
    `product-master-export.unit.spec.ts`, `product-import-b2b.unit.spec.ts`,
    `product-import-channels.unit.spec.ts`.
- API TypeScript check: exit 0.
- Admin production build (`bun run build` = `tsc -b && vite build`): exit 0.
- Vendor production build with production env (`BUILDKART_ENVIRONMENT=production`,
  `PAYMENT_ADAPTER_MODE=cod`, `ALLOW_COD_ONLY_PRODUCTION=true`,
  `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`): exit 0 (base `/seller`, backend URL baked).
- Web `tsc --noEmit`: exit 0.
- Experience API `bun run typecheck`: exit 0; `bun run test:variant-media`: ALL CHECKS PASSED
  (legacy fallback, stored array authoritative, dedupe/cap 3, video poster/duration, metadata
  stripped).
- Flutter: `flutter analyze` no issues; `flutter test` **331 passed** (includes product detail).
- Playwright harnesses against built bundles:
  - `product-import-ui-qc.mjs`: **8/8 pass** (33-column template/sample, canonical columns,
    local images + MP4 video upload once per unique file, conflict/missing guards, zero page
    errors, screenshots reviewed).
  - `product-import-upsert-qc.mjs`: **6/6 pass** (Download master new columns/status, mixed
    validate/apply, updated + created badges/links).
  - `product-bulk-entry-and-images-qc.mjs`: **4/4 pass** (products entry; Update product media
    shared legacy file cleanup; 3 image slots via 2 URLs + 1 local upload; video upload with
    duration; REMOVE video; Open product links).
  - `admin-studio-media-qc.mjs`: **3/3 pass** (load 2 images + video + duration; add/make
    cover/remove/upload image; upload video; save payload images + video + duration + cover
    sync `thumbnail = images[0]`; zero page errors; screenshot reviewed).
  - `seller-product-studio-qc.mjs`: **3/3 pass** (create/edit + URL-only 2 image URLs + video
    URL saved, cover synced; zero page errors).

## Residual / before release

- No production deployment yet; needs explicit approval.
- Deploy requires rebuilding medusa (admin+vendor dashboards bundled), experience-api, web, and
  proxy restart for the nginx 25 MB video upload location; Flutter needs a new signed release
  for the `video_player` plugin.
- Video duration is read from MP4 `moov/mvhd` (no ffmpeg dependency); non-standard MP4s without
  mvhd are rejected. Browser `probeLocalVideoDuration` is best-effort UX only; server check is
  authoritative.
- Live authenticated console click-through remains gated by expired Cloudflare Access session
  (no bypass); production-built bundle Playwright harnesses are the fallback.
- CHG-113 export performance fix remains separately awaiting deploy approval; may ship in the
  same release if approved.
