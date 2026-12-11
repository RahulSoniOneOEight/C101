# Related deals cart merchandising — 11 Dec 2026

Status: **implemented on `feat/product-media-upload`; not deployed**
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
- Collapsed motion: one shimmer sweep and sparkle pulse per session. Expand:
  card stagger, thumbnails fade, optional peek nudge. Collapse: 150 ms fade,
  then 200 ms height. Reduced motion drops the shimmer, pulse, stagger, peek and
  badge bump, keeping a short fade/height change.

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
| Flutter `flutter analyze` | no issues |
| Flutter `flutter test` | 320 pass |
| Flutter widget with fake API | auto-expands for one line; add marks `✓ Added` |
| Flutter golden (review render) | card lane fits; no overflow; 118 px cards |

The server-contract web QC used a fixture API behind the real Next proxy, not
live Medusa; the production endpoint still needs a live smoke test. Temporary
browser seeds, mock servers and review goldens were removed; no test data was
left in the repo.

## Deviations and follow-ups

1. **Endpoint not deployed.** The experience API, web and Flutter images must be
   rebuilt/deployed together; the clients now hide the block when the endpoint
   is missing. A live smoke test against Medusa is the remaining deployment
   check.
2. **Flutter shimmer visibility** uses the enclosing cart scroll position and a
   half-block threshold. When there is no scrollable ancestor (isolated widget
   tests) it schedules after the delay. It uses the scroll viewport rect where
   available.
3. **Product links** use the existing `/products/{id}` route rather than the
   spec's `/p/{sku}` example.
4. **No production deploy.** This change is committed to the feature branch
   only.

## Rollback

Revert the commit. There is no schema, data migration or cart-service change.
