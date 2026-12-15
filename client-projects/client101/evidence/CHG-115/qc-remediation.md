# CHG-115 - QC remediation for CHG-114 / CHG-113

Date: 2026-12-15 - Lane: E (production-bound) - Status: implemented locally, awaiting deploy approval.

Source: independent OpenAI GPT (`gpt-6.3-astra`) QC audit of release `1f360a77` (verdict FAIL).
The hotfix is committed locally; production still runs `1f360a77-media`.

## Fixes implemented

### Security (Critical)
- `apps/web/lib/json-ld.ts` adds `serializeJsonLd`, escaping `<`, `>`, `&`, U+2028 and U+2029.
  Used by the B2C product PDP and root layout for `application/ld+json` blocks. A malicious
  image URL containing `</script><script>...` now serializes as `\u003c/script\u003e...`.
- Check: Node strip-types run on `serializeJsonLd` with a script-breakout payload produced
  `safe=true`.

### Media metadata persistence (High)
- Confirmed from installed Medusa `merge-metadata.js` and `product-module-service.js` that
  variant metadata updates merge omitted keys and delete keys only when incoming value is `""`.
- `withVariantMediaMetadata` now emits `""` deletion markers for previously present keys that
  are cleared (details, legacy image key, video URL, video duration), and omits absent keys on
  create.
- Unit tests updated: clearing now expects deletion markers; a mergeMetadata-mirror test
  proves persisted metadata drops all cleared keys while keeping unrelated keys.

### Video validation (Medium)
- `product-image-upload.ts` adds `hasPlayableVideoTrack` (moov -> trak -> mdia -> hdlr handler
  `vide`) and `validateProductVideo` rejects MP4s without a video track.
- Unit tests cover valid video track, missing track and audio-only (`soun`) rejection.

### Bulk media update safety (High)
- `product-image-update/route.ts`:
  - Rejects all duplicate SKU rows before any writes (no silent row overwrite).
  - Tracks committed variant updates; on partial write failure only uncommitted rows are
    marked failed (`media_committed: true`) while committed rows stay `updated`.
  - Returns a top-level `warning` instead of discarding committed results when cover sync
    fails.
  - Cover recomputation uses the shared Studio variant ordering (`sortStudioVariants`) and
    legacy thumbnail fallback; `resolveProductCover` queries product options with studio order.
- `product-studio.ts` exports `sortStudioVariants` and uses it in `loadStudioProduct` so Studio
  and bulk media cover ordering are identical.
- Admin images/import pages:
  - Only discard uploads when failure occurs before the API request starts; after request start
    no automatic deletion (network/HTTP errors cannot orphan referenced files).
  - `uploadsToDiscard` treats results with `media_committed: true` as keeping their uploads.
  - Product import route marks apply-phase failures `media_committed: true`.
  - Cleanup unit tests added for media_committed failed rows (8 pass).

### CHG-113 export robustness (Medium)
- `graphAll` paginates to exhaustion with a high safety cap (1000 pages x 500) and throws an
  explicit error instead of silently truncating at 10k/1k entity caps; removed small caps for
  sellers, inventory items and levels.
- Readiness batch fetch retries once; if still failing it throws a clear error so the export
  endpoint returns 500 instead of writing false `b2c_live=no` / `b2b_live=no` statuses.

### Storefront / admin / app polish
- `ProductImage` resets failed state when `src` changes.
- Admin Studio disables variant Add/Duplicate/Remove and upload buttons while any media upload
  is in flight (prevents index-based misattachment).
- Bulk media update page maps legacy `variant_image_url` / `variant_image_file` to slot 2.
- Flutter `_SkuVideoPlayer` listens to controller updates and restores the play overlay on
  natural completion or error; full test suite re-run.

## Local verification

- API TypeScript check: exit 0.
- API Jest unit suites: **74 passed / 7 suites** (`product-media`, `product-video-upload`,
  `product-image-upload`, `product-bulk-update`, `product-master-export`, `product-import-b2b`,
  `product-import-channels`).
- Admin cleanup tests: **8 pass** (`bun test tests/product-image-upload-cleanup.test.ts`).
- Admin production build: exit 0.
- Vendor production build: exit 0.
- Web `tsc --noEmit`: exit 0.
- JSON-LD malicious-input check: safe=true.
- Flutter `flutter analyze`: no issues; `flutter test --no-pub`: **331 passed**.
- Playwright harnesses against rebuilt bundles:
  - import UI 8/8; import upsert 6/6; update media page 4/4; admin Studio media 3/3; vendor
    Studio 3/3; zero page errors.

## Open item requiring a product decision

- URL video inputs are still accepted as `http(s)` URLs without server-side download/probe;
  uploaded videos are fully validated. Closing this requires choosing between:
  1. SSRF-safe server-side URL fetch/probe (DNS/IP allowlist checks, redirect limits, 15 MB
     timeout/stream cap, MP4/track/duration parser), or
  2. restricting URL videos to a managed media host, or
  3. requiring uploads for video in admin and leaving seller URL-only videos as-is with a
     documented risk acceptance.

## Deploy requirement

Deploy needs a new medusa image (admin + vendor dashboards bundled), new web image, and
rebuilt Flutter web artifact. No production changes made in this hotfix; awaiting explicit
approval.
