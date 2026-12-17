# CHG-117 - Product Studio Overview Edit actions QC

Date: 2026-12-17 - Lane A (UI only) - Status: implemented locally, awaiting deploy approval.

## Change

- Added an optional Edit action to the shared `Section` header in both Admin and Seller
  Product Studio forms.
- **Overview → Media → Edit**: finds the first variant with image/video media (or first
  variant), sets it open, switches the workspace to **Variants & offers** (`?view=variants`),
  and scrolls to the `#studio-variant-media` SKU media block.
- **Overview inline sections (Product details, Organisation, Specifications, Search
  listing) → Edit**: opens the accordion, scrolls to the section and focuses its first
  input/select/textarea.
- Added `data-testid="studio-media-edit"` / `studio-<section>-edit` and
  `data-testid="studio-variant-media"` hooks for automated verification.
- Existing section Save button behavior is unchanged.

## Verification

- Admin production-mode build: pass.
- Vendor production-mode build (`BUILDKART_ENVIRONMENT=production`,
  `PAYMENT_ADAPTER_MODE=cod`, `ALLOW_COD_ONLY_PRODUCTION=true`,
  `MERCUR_BACKEND_URL=https://ops.gobazarbee.com`): pass.
- Admin Studio media Playwright harness:
  - PASS 0a overview inline Edit opens Organisation fields.
  - PASS 0b overview Media Edit switches to `?view=variants`, opens variant and exposes
    SKU media block.
  - Existing 3 checks (load media, edit/add/make cover/remove/upload image, upload video,
    save payload, zero page/console errors) pass.
- Vendor Studio Playwright harness:
  - PASS overview Media Edit jumps to Variants & offers and opens vendor SKU media.
  - Existing 3 checks (create, edit, URL-only media save) pass with zero page errors.

## Production deployment and live listing QC (2026-12-17)

Approved in chat ("make live and qc by adding a few images and a short video" to listing
`prod_01M98KPG4KAKTZCC1V88HWHB6Y`).

| Item | Value |
|---|---|
| Release commit | `8ccddd7e` |
| Medusa image | `bazarbee-prod-medusa:8ccddd7e-media` (`sha256:eab6bb9a84591a0c632f4c4cbcaa66de2f73bda733cbe8a013cdf31a54ca2822`) |
| Bundled | CHG-116 API/import/export fixes on same branch |
| Env backup | `.env.bak-chg116-117-20261217T123728Z` |
| Services restarted | medusa-api, medusa-worker (proxy/experience/web/flutter untouched) |
| Pin guard / compose | PASS (`OK: bazarbee-prod-medusa:8ccddd7e-media is on feat/product-media-upload (8ccddd7e1...)`) |

Live listing media added via deployed Product Studio upload/save service path inside the
production container (Cloudflare Access/TOTP browser session remains gated and was not bypassed):

- Listing: **Wonder Plus Premium Cement, 50 kg Bag** (`prod_01M98KPG4KAKTZCC1V88HWHB6Y`, SKU
  `WONDER-CEMENT-PLUS`).
- Images (3): existing cover
  `https://fortunate-blessing-1546ad1ae4.media.strapiapp.com/Wonder_Plus_1_531aaa4832.png`, plus two
  Unsplash construction images uploaded to `media.gobazarbee.com`:
  - `.../product-images/wonder-extra-1-1797511168511-9caox1-01MA207GG88QNK1JXQH239EJV3.jpg`
  - `.../product-images/wonder-extra-2-1797511168512-tqzzaq-01MA207GGCS7ZACXHPBGYF6GXH.jpg`
- Video (4.0s MP4, 605,190 bytes): dummy clip generated with ffmpeg from the Unsplash image and
  uploaded through the Product Studio video upload path:
  - `.../product-images/wonder-qc-video-1797511169424-8mfv89-01MA207HCPK83SRGN3CD4J3T8M.mp4`
- Service-level upload validators passed: images sniffed JPEG, video duration parsed as 4s,
  playable track/sample checks passed, URL re-validation passed on save.
- Product Studio save result: `images=3`, `video_duration_seconds=4`, `thumbnail` = existing
  cover, quality warnings for images/video cleared (`filter group=quality => []`).

Live verification:

- `GET https://api.gobazarbee.com/v1/products/prod_01M98KPG4KAKTZCC1V88HWHB6Y?channel=b2c`:
  `images_count=3`, `video.url` matches uploaded mp4, `video.poster_url` = image 1,
  `video_duration_seconds=4`, variant `metadata` absent.
- `GET https://api.gobazarbee.com/v1/products?channel=b2c&limit=250`: listing carries 3 images and
  video duration 4.
- `https://gobazarbee.com/products/prod_01M98KPG4KAKTZCC1V88HWHB6Y`: HTML contains
  `product-media-gallery`, 4 media thumbnails, and references to both extra images and the video.
- Asset URLs: `200 image/jpeg` (305,007 and 283,984 bytes), `200 video/mp4` (605,190 bytes).
- Containers: medusa-api healthy, medusa-worker running, restarts 0; `api_health=200`; deployed
  admin/vendor bundles contain `studio-variant-media` (Edit media navigation target).
