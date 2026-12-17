# CHG-118 - PDP gallery + scroll P0 fixes QC

Date: 2026-12-17 - Lane A (UI only) - Status: implemented and preview-verified, awaiting deploy approval.
Production was not modified.

## Change (single file: `apps/web/app/globals.css`, appended `CHG-118` block)

1. **Mobile/tablet first screen product context (<=1024px)**
   - `.product-detail-grid` becomes a single flex column; `.product-gallery` and `.product-info` are
     flattened with `display: contents`, and `order:` puts eyebrow, H1, variants, price block and
     stock line before the media gallery. Buy box, save row, assurance list, description, meta,
     fulfilment, seller panel and offers follow the gallery.
   - Markup is unchanged; no duplicate content or new client JS.
2. **Compact PDP chrome (<=900px)**
   - Promo strip and top mobile search row are hidden on product pages where the fixed bottom
     tabbar (which carries Search) is shown; 901-1024 keeps the search row.
   - Breadcrumb becomes one line (Home / Category; current product and trailing separator hidden
     because the H1 sits directly below). Container top padding reduced to 12px on <=1024 PDP.
   - Mobile H1 1.6rem, price hero 30px; thumbs 64px with 8px gap so four thumbs stay one row at
     320px and clear the chat launcher.
3. **Desktop sticky/fold gallery fit**
   - `.product-gallery` is capped to `clamp(280px, calc(100vh - 376px), 100%)` and centered in the
     left grid column so stage + thumbs + assurance fit above the fold at 1280x720, 1366x768,
     1440x900 and 1920x1080 (stage stays 622px at 1920x1080).
   - Short-desktop `--header-h` set to 91px (real header height) so the sticky offset is
     `111px` instead of `118px`; short-desktop breadcrumb margin tightened.
   - `@media (min-width: 1025px) and (max-height: 820px)`: 3-line clamp on product lede and tighter
     meta/price/stock/buy-box spacing so Add to cart / Buy now are above the fold at 1280x720 and
     1366x768 (previously the chat launcher covered the quantity stepper and CTA was below fold).
4. **Floating chat launcher collisions**
   - Below 1600px the launcher collapses to a 47px icon bubble (unread badge kept, positioned on
     the bubble corner); at >=1600px the text pill remains and sits in the page gutter.
   - At <=900px it floats at `right: 14px; bottom: calc(84px + env(safe-area-inset-bottom))`,
     above the 69px mobile tabbar (also fixes 721-900 tablet where it previously overlapped the tabbar).
   - At 1025-1366px the PDP container reserves a 72px right gutter so the bubble never overlaps
     the buy-box column at 1280x720 / 1366x768.

## Verification (local production build, live API data)

- `npm run typecheck` (apps/web): pass.
- `npm run build` (apps/web, `EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com`): pass.
- Playwright QC against the local production build of
  `/products/prod_01M98KPG4KAKTZCC1V88HWHB6Y` (live media: 3 images + 4.0s MP4):
  0 page/console errors, no horizontal overflow at any tested width; thumb switch loads image 2
  (naturalWidth 1200) and the video tab mounts the 4.0s video with poster and controls at every
  viewport.

| Viewport | H1 (top-bottom) | Price | Add to cart / Buy now | Stage + thumbs + assurance (doc Y) | Result |
|---|---|---|---|---|---|
| 1920x1080 | 277-365 | 560-619 | 742-793 | 247-988 (stage 622) | all above fold; sticky 111-118 top, fully visible |
| 1600x900 | 254-342 | 537-596 | 719-770 | 224-868 (stage 524) | all above fold; text pill FAB in gutter (x1416-1576, no overlap) |
| 1440x900 | 254-338 | 533-592 | 715-766 | 224-868 (stage 524) | all above fold incl. assurance; sticky top 111 (y=260: top 111, bottom 754, header bottom 92) |
| 1366x768 | 253-333 | 466-524 | 626-677 | 224-762 (stage 392) | all above fold; FAB bubble x1303-1350, 0 interactive hits |
| 1280x720 | 253-328 | 461-519 | 621-672 | 224-714 (stage 344) | all above fold; lede clamped 3 lines; FAB bubble x1217-1264, 0 interactive hits (was covering quantity input at 1150-1198 x 659-697) |
| 960x900 | 284-316 | 326-385 | 1152-1203 | stage 560 @ 423-983 | search row kept; title + price above fold |
| 768x1024 | 150-182 | 192-251 | 1018-1070 | stage 560 @ 289-849, thumbs 861-933 | title + price + gallery + thumbs visible above tabbar (955) |
| 390x844 | 153-211 | 221-267 | 816-867 | stage 358 @ 303-661, thumbs 671-735 | title + price + gallery + all thumbs visible above tabbar (775); CTA 41px below fold (was 1326); FAB 329-376 x 713-760 clears thumbs (right 296) and has 0 interactive hits; buy box fully visible after 180px scroll (565-764) |
| 360x800 | 152-210 | 220-266 | 805-856 | stage 328 @ 322-650, thumbs 660-724 | thumbs fully above tabbar (731); FAB x299-346 clears thumbs (right 296), 0 interactive hits |
| 320x640 | 152-210 | 220-266 | 765-816 | stage 288 @ 322-610, thumbs 620-684 (1 row) | title + price above fold; thumbs no longer wrap to 2 rows (was 154px) |

Before -> after (key numbers, live production -> local preview):

- Mobile 390x844: H1 top 838 -> 153; price top 1171 -> 221; Add to cart top 1326 -> 816; assurance
  moved from under gallery (behind FAB/tabbar) to after save row (1011-1058).
- Desktop 1440x900: gallery bottom 972 -> 868 (all fits in 900); stage 622 -> 524; sticky top
  offset 118 -> 111.
- Desktop 1280x720: gallery bottom 972 -> 714; stage 622 -> 344; Add to cart / Buy now visible
  (was below fold at ~711-768) and no longer covered by the chat launcher.
- Chat launcher: 160x47 pill -> 47x47 bubble below 1600px; interactive overlaps at 1280x720 and
  1366x768 reduced from quantity stepper / Buy now to zero.

Additional checks:

- Sticky probes at 1440x900: y=0 top 224/bottom 868; y=100 top 124; y=200 top 111/bottom 754;
  y=300 top 111; y=500 top -51 (released after grid bottom, as standard sticky in a grid).
- Regression smoke (local preview): `/`, `/search`, `/trade`, `/trade/pdp/prod_01M98KPG4KAKTZCC1V88HWHB6Y`,
  `/cart` at 1280x720, 1440x900, 768x1024, 390x844 -> all HTTP 200, 0 console/page errors, no
  horizontal overflow.
- Screenshots reviewed: desktop 1440x900 (top + scrolled 260), 1280x720, 1440x900 scroll, tablet
  768x1024, mobile 390x844 (top + scrolled 180), 320x640, home 1280x720.

## Residual limitations / notes

- Mobile reading order is visual only (CSS `order` with `display: contents`); DOM order remains
  gallery then info, so keyboard/screen-reader order on <=1024px follows DOM (thumbs before the
  visually earlier variant links). A semantic DOM restructure is a follow-up.
- The mobile chat bubble still floats over content while scrolling (e.g. at scrollY~180 on 390x844
  it overlaps the right edge of Buy now); at rest it has no interactive overlap. Auto-hide or
  tabbar docking is a follow-up UX decision. At 320x640 it overlays the stage bottom-right corner.
- `:has()` is used for page-scoped chrome/container rules (Chrome 105+, Safari 15.4+, Firefox 121+).
- P1 (responsive derivatives/preload) and P2 (ARIA tab keys, swipe/zoom/lightbox, thumb strip) from
  the benchmark are not part of this bundle.
- Production release requires rebuilding/deploying `bazarbee-prod-web` and explicit human approval.
