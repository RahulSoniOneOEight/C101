# Related deals cart merchandising — 11 Dec 2026

Status: **deployed to production 2026-12-11** (release `be807986`)
Surfaces: web store cart (`/cart`) and Flutter store cart
Spec: `C:\Users\LENOVO\Downloads\Related deals cart merchandising spec (web and Flutter).md`

Lane: **B** — client UI plus a new read-only experience API endpoint; no schema,
cart-service or checkout change.

## What shipped

Every cart line now has a compact **Related deals** block:

- 52 px collapsed header: sparkle, title, green savings subtitle, up to three
  overlapping 26 px thumbnails and a chevron.
- Expanding reveals a horizontal lane of 4–6 cards (118 px; 132 px above
  600 px) in the spec's order: cheaper/similar alternatives, then upgrades, then
  add-ons.
- Card: 72 px image, discount tag, relation label, two-line title, price with
  struck MRP, saving, and a 28 px outline **+ Add** button.
- The block hides when fewer than two deals resolve.
- Auto-expands for a one-line cart or a cheaper deal at least ₹1,000 below the
  line. A manual close is remembered per line for the session and never
  re-opens itself.
- Adding shows **✓ Added** for the session, disables that card's add button,
  keeps the block expanded, and updates the cart count and summary through the
  existing cart store.
- Collapsed motion: one shimmer sweep and sparkle pulse per session, then a
  subtle idle rhythm while collapsed — sparkle pulse every 4 s and shimmer sweep
  every 7 s. Expand: card stagger, thumbnails fade, optional peek nudge.
  Collapse: 150 ms fade, then 200 ms height. Reduced motion drops the shimmer,
  pulse, stagger, peek, idle rhythm and badge bump, keeping a short fade/height
  change.
- Hindi: the server supplies Hindi relation labels; the block chrome is
  localized on web (storefront locale) and Flutter (app language setting).

## Data contract

The experience API now owns the ranking and savings:

```
GET /v1/cart/lines/{lineId}/related-deals
    ?product_id=...&offer_id=...&cart_size=1&exclude=id1,id2
    &locale=en-IN&channel=b2c&limit=6
```

- Returns `lineId`, `maxSaving`, `autoExpand` and `deals`; amounts are whole
  rupees, labelled with `relation` / `relationLabel` and `discountPct`.
- `buildRelatedDeals` is a pure module with unit tests; the route composes the
  commercially-ready catalogue (60 s per-channel cache), excludes cart products,
  and applies the spec's relation/ordering rules.
- The web browser calls `/api/cart/lines/{lineId}/related-deals`, a Next route
  that proxies to the experience API. Flutter calls the experience API directly.
- Both clients cache the response per line for the session and render the same
  numbers. `pincode` is accepted by the spec's example but is not used by the
  ranking model (out of scope); unknown query parameters are ignored.

## Files

| Area | File |
| --- | --- |
| Token source | `packages/design-tokens/related-deals.json` |
| Token generator | `scripts/generate-related-deals-tokens.mjs` |
| Web CSS variables (generated) | `apps/web/app/cart/related-deals.tokens.css` |
| Flutter constants (generated) | `apps/prototype_app/lib/theme/related_deals_tokens.dart` |
| Server ranking | `services/experience-api/src/catalogue/related-deals.ts` + test |
| Server endpoint | `services/experience-api/src/index.ts` |
| Web contract/fetch | `apps/web/app/cart/related-deals.ts` |
| Web API proxy | `apps/web/app/api/cart/lines/[lineId]/related-deals/route.ts` |
| Web component | `apps/web/app/cart/RelatedDeals.tsx` + `RelatedDeals.module.css` |
| Web cart integration | `apps/web/app/cart/cart-view.tsx`, `apps/web/app/cart/page.tsx` |
| Web cart badge bump | `apps/web/app/components/cart-link.tsx`, `globals.css` |
| Flutter contract | `apps/prototype_app/lib/domain/related_deals.dart` |
| Flutter Hindi chrome | `apps/prototype_app/lib/domain/related_deals_copy.dart` |
| Flutter API | `apps/prototype_app/lib/data/experience_api.dart` |
| Flutter session state/cache | `apps/prototype_app/lib/providers/related_deals_providers.dart` |
| Flutter component | `apps/prototype_app/lib/widgets/related_deals_block.dart` |
| Flutter cart integration | `apps/prototype_app/lib/screens/cart_screen.dart` |
| Flutter badge bump | `apps/prototype_app/lib/providers/cart_providers.dart`, `screens/d2c_shell.dart` |

## Verification

| Check | Result |
| --- | --- |
| Experience API `bun run typecheck` | pass |
| Experience API `bun test src/catalogue/related-deals.test.ts` | 5 pass, 9 assertions |
| Web `npm run typecheck` | pass |
| Web `npm run build` | pass |
| Web server-contract QC (Next proxy → fixture API) | 4-card fixture rendered; 2.5 cards visible at 390 px; no horizontal overflow |
| Web add via server contract | `✓ Added`, disabled, green; cart count 1 → 2; subtotal ₹110 → ₹225; block stayed expanded |
| Production API endpoint | 200; 6 deals; `maxSaving` 195; rupee amounts |
| Production Next proxy | 200; 6 deals |
| Production browser at 390 px | block expanded; 6 cards; no horizontal overflow; add flow verified |
| Production collapsed idle motion | sparkle has `rd-pulse, rd-idle-spark` (1.2 s / 4 s); header has `rd-shine, rd-idle-shine` (1.1 s / 7 s); `data-open=false` |
| Production Hindi chrome | `संबंधित ऑफ़र`, `6 ऑफ़र · ₹195 तक बचत`, `+ जोड़ें`, `18% छूट`, `₹25 बचत`; server relation `समान विकल्प`; add → `✓ जोड़ा गया` |
| Flutter Hindi widget test | settings `AppLanguage.hindi` renders `संबंधित ऑफ़र`, `+ जोड़ें`, `तक बचत`, `छूट` |
| Production Flutter app | `app.gobazarbee.com/version.json` build `be807986-hi`; welcome screen renders |
| Flutter `flutter analyze` | no issues |
| Flutter `flutter test` | 320 pass |
| Flutter widget with fake API | auto-expands for one line; add marks `✓ Added` |
| Flutter golden (review render) | card lane fits; no overflow; 118 px cards |

The server-contract web QC used the real Next proxy and the live production
endpoint; the production browser ran a seeded cart at 390 px and completed the
add flow. The Flutter app build was verified live; the Flutter cart's related
block is covered by widget tests because the authenticated cart needs a signed-in
session. Temporary browser seeds, mock servers and review goldens were removed;
no test data was left in the repo.

## Production deployment (2026-12-11)

- Pre-deploy config backup:
  `/opt/bazarbee-production/backups/related-deals-20261211T165102Z`.
- Idle-animation config backup:
  `/opt/bazarbee-production/backups/related-deals-idle-20261211T173458Z`.
- Hindi-release config backup:
  `/opt/bazarbee-production/backups/related-deals-hi-20261211T175920Z`.
- Experience API and event workers:
  `bazarbee-prod-experience-api:faf9a63f-related-deals`
  (`sha256:465349dbcd2f69350869f4aadf9a3e813fba9339e84a76f72862c26a651225bf`).
- Web: `bazarbee-prod-web:be807986-hi`
  (`sha256:e2c9030fb5430675cad04d5feafacb34127b9f196240a146c08712f4baf84088`).
- Flutter artifact:
  `/opt/bazarbee-production/artifacts/flutter-be807986-20261211T180050Z`,
  bundle `main.dart.js` SHA-256
  `8ee0d82b4e9020a53dd8bc02487137a97ccf0ab0baad449e3124c2d1b4f826b8`.
- `production-pin-guard.sh` accepted both image tags on
  `feat/product-media-upload`.
- `experience-api`, `event-workers`, `web` and `flutter` are running; API and
  web are healthy, event workers report ready.
- Live smoke: API endpoint and Next proxy returned six deals; production browser
  at 390 px rendered the expanded block and completed the add flow.

Rollback: restore `.env.bak-hi-*` (web
`bazarbee-prod-web:1493bad0-idle`, Flutter
`/opt/bazarbee-production/artifacts/flutter-1493bad0-20261211T173635Z`),
`.env.bak-idle-*` (web `bazarbee-prod-web:faf9a63f-related-deals`, Flutter
`/opt/bazarbee-production/artifacts/flutter-faf9a63f-20261211T165359Z`), or
`.env.bak-related-deals-*` for the pre-related-deals web `5e38fc3e-pdp404` and
live `/opt/bazarbee-production/artifacts/flutter`; recreate `web` and `flutter`
(and the API if rolling back the API release). No schema or data migration is
involved.

## Deviations and follow-ups

1. **Hindi scope.** The related-deals block, its add/error states and server
   relation labels are localized. The surrounding cart page and the rest of the
   app still use English copy; a full app localization pass is a separate
   change. The Flutter selector now drives the block's Hindi copy but does not
   switch the whole app locale.
2. **Flutter authenticated cart QC.** The Flutter app build is live and the
   widget tests cover the block, but the signed-in Flutter cart was not
   browser-automated; a signed-in device check remains.
3. **Flutter shimmer visibility** uses the enclosing cart scroll position and a
   half-block threshold. When there is no scrollable ancestor (isolated widget
   tests) it schedules after the delay. It uses the scroll viewport rect where
   available.
4. **Product links** use the existing `/products/{id}` route rather than the
   spec's `/p/{sku}` example.
5. The production Medusa image changed independently to
   `19fecfc9-admin-qc`; this deployment did not touch it.

## Rollback

Revert the commit. There is no schema, data migration or cart-service change.
