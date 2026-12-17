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

## Deploy

Not deployed; requires explicit approval and a medusa image rebuild (admin/vendor dashboards
are bundled in the medusa image).
