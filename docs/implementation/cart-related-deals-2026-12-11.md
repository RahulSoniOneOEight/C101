# Related deals cart merchandising — 11 Dec 2026

Status: **implemented on `feat/product-media-upload`; not deployed**
Surfaces: web store cart (`/cart`) and Flutter store cart
Spec: `C:\Users\LENOVO\Downloads\Related deals cart merchandising spec (web and Flutter).md`

Lane: **A/B** — client UI plus the existing composed catalogue; no schema, cart
service or checkout change.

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
- Adding shows **✓ Added** for the session, keeps the block expanded, and
  updates the cart count and summary through the existing cart store.
- Collapsed motion: one shimmer sweep and sparkle pulse per session. Expand:
  card stagger, thumbnails fade, optional peek nudge. Reduced motion drops the
  shimmer, pulse, stagger, peek and badge bump, keeping a short fade/height
  change.

## Files

| Area | File |
| --- | --- |
| Token source | `packages/design-tokens/related-deals.json` |
| Token generator | `scripts/generate-related-deals-tokens.mjs` |
| Web CSS variables (generated) | `apps/web/app/cart/related-deals.tokens.css` |
| Flutter constants (generated) | `apps/prototype_app/lib/theme/related_deals_tokens.dart` |
| Web selection/contract | `apps/web/app/cart/related-deals.ts` |
| Web component | `apps/web/app/cart/RelatedDeals.tsx` + `RelatedDeals.module.css` |
| Web cart integration | `apps/web/app/cart/cart-view.tsx`, `apps/web/app/cart/page.tsx` |
| Web cart badge bump | `apps/web/app/components/cart-link.tsx`, `globals.css` |
| Flutter selection/contract | `apps/prototype_app/lib/domain/related_deals.dart` |
| Flutter session state | `apps/prototype_app/lib/providers/related_deals_providers.dart` |
| Flutter component | `apps/prototype_app/lib/widgets/related_deals_block.dart` |
| Flutter cart integration | `apps/prototype_app/lib/screens/cart_screen.dart` |

## Verification

| Check | Result |
| --- | --- |
| Web `npm run typecheck` | pass |
| Web `npm run build` | pass |
| Web 390 px, one-line cart | block auto-expanded; six cards; 2.5 cards visible; no horizontal page overflow |
| Web collapsed state | 52 px header; `6 deals · save up to ₹195`; three thumbnails; chevron down |
| Web add | button `✓ Added`, disabled, green fill; cart count 1 → 2; subtotal ₹110 → ₹225; block stayed expanded |
| Flutter `flutter analyze` | no issues |
| Flutter `flutter test` | 323 pass (includes new selection/session/widget tests) |
| Flutter widget | auto-expands for one line; tapping add marks the card `✓ Added` |
| Flutter golden (review render) | card lane fits; no overflow; 118 px cards |

Temporary browser seeds and review goldens were removed; no test data was left in
the repo.

## Deviations and follow-ups

1. **No server endpoint yet.** The spec's
   `GET /api/cart/lines/{lineId}/related-deals` cannot resolve a browser-local
   cart line: both carts are client-owned today. The clients therefore project
   the same contract from the server-composed catalogue
   (`related-deals.ts` / `related_deals.dart`); the response shape is the
   contract. Moving it behind the experience API is the next data-layer step,
   and it is required before the two clients can be guaranteed to agree if their
   catalogues age differently.
2. **Flutter shimmer visibility.** The blocker waits until at least half of the
   block is inside the screen using the enclosing cart scroll position, then
   schedules the 600 ms shimmer. When there is no scrollable ancestor (for
   example an isolated widget test) it schedules immediately. The threshold uses
   the screen height rather than the scroll viewport rect.
3. **Collapse timing.** The height change is 200 ms on Flutter and 250 ms on web
   (the CSS grid transition); the card fade is immediate. The spec's two-phase
   150 ms fade + 200 ms height is approximated.
4. **Flutter cart badge.** The web header badge bumps on add (400 ms). The
   Flutter cart screen has no cart badge; the Browse header badge updates on the
   next visit, without the bump.
5. **Product links** use the existing `/products/{id}` route rather than the
   spec's `/p/{sku}` example.
6. **Amounts** remain minor units internally and are formatted with `en-IN`
   grouping; the spec's JSON example shows rupee integers.
7. **No production deploy.** This change is committed to the feature branch
   only.

## Rollback

Revert the commit. There is no schema, data migration or cart-service change.
