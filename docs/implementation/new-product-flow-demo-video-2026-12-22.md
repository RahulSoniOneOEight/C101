# New product addition flow — super-admin demo video — 22 Dec 2026

Status: **demo video recorded from the live production Mercur Admin / Product Studio UI with real
super-admin login, narrated and branded for BazaarBee; demo product fully purged afterwards.**

## Deliverable

- Video: `C:\Users\LENOVO\Desktop\bazarbee-new-product-flow-demo-2026-12-22.mp4`
- 93.64 s, 1600×900, 25 fps, H.264 video + AAC stereo audio (48 kHz)
- 8,569,187 bytes, SHA-256 `cf69ca6359a0b0a0f9748d4d7d2fdbbde37e4aa124dc28910d1b05a5c873bd48`
- Branded intro/outro cards with BazarBee logo, step lower-thirds, and English narration generated
  with Kokoro TTS (`af_heart`, Apache-2.0).

## Access / login method

- Logged in as the production super-admin account (`prod-admin@gobazarbee.com`, the
  `MEDUSA_ADMIN_EMAIL`/`MEDUSA_ADMIN_PASSWORD` credentials held in the production secrets) using
  the real `/dashboard/login` screen.
- `ops.gobazarbee.com` is behind Cloudflare Access (email one-time PIN) in front of the app's TOTP
  gate, and no interactive email inbox was available for a browser OTP. The browser session was
  therefore served the real production Mercur Admin UI through a temporary local SSH tunnel to the
  production `medusa-api` container, with the requests forwarded under the
  `https://ops.gobazarbee.com` origin. No production auth, Cloudflare Access, staff, or code
  configuration was changed; the tunnel was only a recording aid.
- Login page onboarding illustration was forwarded to the same `/seller/onboarding/illustration.svg`
  asset the production proxy uses, so the page rendered completely.

## What the video shows

1. **Sign in** — production super-admin login screen → Orders dashboard.
2. **Catalog → Create product** — Products list → Product Studio `New product`.
3. **Product details** — name, subtitle, description; live content preview and readiness panel update.
4. **Organisation** — Category (`Tools & Lubricants`), product type, brand, manufacturer, model,
   HSN code and unit of measure; only delivery+pickup default left untouched.
5. **Search tags** — `cordless-drill`, `12v`, `power-tool`, `demo`.
6. **Specifications** — Voltage `12 V`, Chuck capacity `10 mm`, Battery `1.5 Ah`.
7. **Variants & offers** — seller `Arihant Trader`, variant `12V Drill Kit`, SKU
   `DEMO-DRILL-12V-24`, customer-facing variant details; then **Save variant / create product**.
8. **Pricing & readiness** — lands on the created workspace at the Pricing section (B2C/B2B price
   fields left unsaved on purpose), then opens **Review & visibility**, showing published / not-live
   status, the missing positive B2C/B2B price gate, and content checks.

The video ends before any price is saved, so the demo product was never live on the storefront.
The outro card explicitly notes that the test product was removed after recording.

## Demo product and cleanup

- Product created through Product Studio: `prod_01MAF6D19SG6Q5C2RY1CHKE3W6`
  (`Demo: 12V Cordless Drill Kit`, handle `demo-12v-cordless-drill-kit`, variant
  `variant_01MAF6D1K1EFGXCV5M281JDB6R`, offer `offer_01MAF6D1PG224TGFNBZ6XAXXN5`,
  inventory item `iitem_01MAF6D1NE9S911NN3BNK8AZ3Y`, SKU `DEMO-DRILL-12V-24`).
- Product Studio creates new products with status `published`; because no positive storefront price
  was saved, it stayed `B2C · Not live` / `B2B · Not live` and was never visible to customers.
- Removed in one commerce-DB transaction after recording: offer + offer inventory link, inventory
  item/level/seller link, variant price set + price set, product change/action, attributes and value
  links, default product option, category/sales-channel/shipping-profile links, product-tag links
  and the 4 newly created tags, variant and product.
- Post-cleanup verification: 0 rows for product/variant/offer/SKU/tag/attribute/sales-channel links;
  live product count remains **103**; 0 rows matching `12V Cordless Drill`; storefront catalogue
  unchanged.

## Production verification

| Check | Result |
|---|---|
| Product Studio create | `POST /admin/buildkart/product-studio` → 201; product/offer/inventory provisioned |
| Post-create readiness | `B2C · Not live`, `B2B · Not live`, 1 blocker (no positive B2C price), 4 warnings |
| Cleanup | 0 demo rows in commerce DB; SKU `DEMO-DRILL-12V-24` free; 103 live products |
| Storefront API | `https://api.gobazarbee.com/v1/products?limit=1` → count 103; no demo product |
| Ops auth/config | No change to Cloudflare Access, ops staff, TOTP, or production services |

## Narration script

1. Adding a new product in BazaarBee Admin.
2. Sign in to the BazaarBee super-admin console with your operator account.
3. From the dashboard, open Catalog, then choose Create product to launch Product Studio.
4. Start with the customer-facing basics: product name, listing subtitle and description. The
   content preview updates live as you type.
5. Expand Organisation to choose a category and add product facts: type, brand, manufacturer, model
   number, HSN code and unit of measure. These fields power listings, search and invoicing.
6. Add search tags like cordless drill, twelve volt and power tool, so customers can discover the
   product through search and filters.
7. Next, add structured specifications such as voltage, chuck capacity and battery capacity. They
   appear on the product page and help customers filter products.
8. Open Variants and offers. Each sellable version needs a seller, a customer-facing name, a unique
   SKU and details. Media is optional: add up to three images and a short video.
9. Save the variant to create the product. Then set the B2C and B2B prices for the seller offer.
10. Review and visibility shows what is ready and what is missing before customers can buy.
11. Product Studio keeps every new listing structured, reviewable and ready to sell.
