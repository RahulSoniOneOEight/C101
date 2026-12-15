# CHG-115 - QC remediation for CHG-114 / CHG-113

Date: 2026-12-15 - Lane: E (production-bound) - Status: approved for deploy (local QC pass).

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

### SSRF-safe URL video fetch/probe (High)
- User decision: option 1 - implement SSRF-safe server-side URL fetch/probe.
- New `services/backend/packages/api/src/lib/product-video-url.ts`:
  - http/https only, embedded credentials rejected, hostname DNS answers resolved and every
    answer checked; private, loopback, link-local (incl. 169.254.169.254), CGNAT,
    multicast, reserved and IPv4-mapped addresses rejected; only global IPv6 2000::/3 allowed.
  - Connection `lookup` pinned to a vetted resolved address (DNS rebinding guard).
  - Up to 3 redirects, each target re-validated (protocol, credentials, DNS/IP).
  - 10 s request timeout, 15 MB streaming cap (Content-Length pre-check + streaming abort),
    `Accept-Encoding: identity`; non-200 rejected.
  - Downloaded bytes validated with the same MP4 container, mandatory video-track, and
    `moov/mvhd` duration <= 5.2 s checks as uploads; server-verified duration returned.
  - Short 2-minute success cache avoids duplicate validate+apply fetch for the same URL.
- Wiring:
  - `product-studio.ts` `saveStudioProduct` validates new/changed URL videos before any
    write (create and update) and replaces client-supplied duration; cached by URL.
  - `product-import/route.ts` validates changed/new URL videos in update path before planning
    and in create path; sets authoritative duration; validate mode catches bad URLs.
  - `product-image-update/route.ts` validates URL videos before metadata update.
- Tests: `product-video-url.unit.spec.ts` covers blocked/allowed IP ranges, mixed
  public/private DNS rejection, non-http/credential/private-host rejection before fetch,
  MP4 track/container/duration/size validation.

## Local verification

- API TypeScript check: exit 0.
- API Jest unit suites: **78 passed / 8 suites** (`product-video-url`, `product-media`,
  `product-video-upload`, `product-image-upload`, `product-bulk-update`,
  `product-master-export`, `product-import-b2b`, `product-import-channels`).
- Admin cleanup tests: **8 pass** (`bun test tests/product-image-upload-cleanup.test.ts`).
- Admin production build: exit 0.
- Vendor production build: exit 0.
- Web `tsc --noEmit`: exit 0.
- JSON-LD malicious-input check: safe=true.
- Flutter `flutter analyze`: no issues; `flutter test --no-pub`: **331 passed**.
- Playwright harnesses against rebuilt bundles:
  - import UI 8/8; import upsert 6/6; update media page 4/4; admin Studio media 3/3; vendor
    Studio 3/3; zero page errors.

## Production deployment (2026-12-15)

Approved via chat (CHG-115 + SSRF-safe URL probe option). Release commit `4a60ade1`; worktree
`/opt/bazarbee-production/release-4a60ade1`.

| Item | Value |
|---|---|
| Medusa image | `bazarbee-prod-medusa:4a60ade1-media` (`sha256:f5649357e59e69c626018c4155915c767c1a2346a2ed15f04a7d109bfc5a7b87`) |
| Web image | `bazarbee-prod-web:4a60ade1-media` (`sha256:daea44c1b09d77875ce063572bd1f171ba108fece9c73bc2f9c1a6c736ef7fec`) |
| Experience API | unchanged `bazarbee-prod-experience-api:1f360a77-media` |
| Flutter web artifact | `/opt/bazarbee-production/artifacts/flutter-4a60ade1-20261215T170903Z` (`build_id=4a60ade1-media`, `main.dart.js` SHA-256 `71b078bed15e9b413ba24dcfc8ff745485567fdb3cbbc2d05d3f025fd480f4b0`, 4,043,192 bytes) |
| Env backup | `.env.bak-chg115-20261215T171618Z` |
| Services restarted | medusa-api, medusa-worker, web, flutter (proxy/experience untouched) |
| Pin guard | OK for medusa and web tags on `feat/product-media-upload (4a60ade13)` |
| Compose | `config --quiet` pass |

Live verification after rollout:

- `https://api.gobazarbee.com/health` 200; `https://gobazarbee.com/` 200;
  `https://app.gobazarbee.com/version.json` 200 (`build_id=4a60ade1-media`).
- Containers: medusa-api healthy, medusa-worker running, web healthy, flutter healthy,
  experience-api/event-workers unchanged healthy; restart count 0.
- Medusa container source includes `validateProductVideoUrl` wiring and video-track validation.
- Flutter container serves `main.dart.js` hash matching the built artifact and version
  `4a60ade1-media`.
- Live product PDP HTML contains `product-media-gallery` and its JSON-LD script parses.
- No production data writes were performed.

Rollback: restore `.env.bak-chg115-20261215T171618Z` and run `docker compose -f
docker-compose.production.yml --env-file .env up -d medusa-api medusa-worker web flutter`.
