# BazarBee session handoff — 2026-12-13

Status: checkout pickup v1 is **live**; pickup coverage CSV (Phase A) is
**live since 2026-12-13** (release `4a660620`, see
`docs/implementation/pickup-phase-a-deploy-2026-12-13.md`); Phase B and the
pickup lifecycle are pending. This file is the starting point for the next
session.

## 1. Repo and branch

| Item | Value |
|---|---|
| Local worktree | `D:\C101-worktrees\bk-bazarbee-brand` |
| Branch | `feat/product-media-upload` |
| HEAD | `cb0cfddb` — `docs(pickup): document coverage CSV contract and Phase A` |
| Remotes | `bazarbee` → `github.com/RahulSoniOneOEight/bazarbee.git`; `origin` → `github.com/RahulSoniOneOEight/C101.git` |
| Deploy source | Host `/opt/buildkart` fetches `origin feat/product-media-upload` |

Recent commits, newest first:

| Commit | What |
|---|---|
| `cb0cfddb` | Pickup coverage CSV contract + Phase A docs |
| `757446fe` | Pickup coverage register, CSV import, superadmin preview/commit |
| `96d20604` | Pickup Flutter follow-up deployment docs |
| `b3a5e0e4` | Flutter shows the seller name on pickup checkout |
| `89d757e3` | Pickup deployment + rollback docs |
| `1e95150b` | Fix: resolve cart sellers from offers |
| `f80a8faf` | First seller-location pickup implementation |
| `2988aaff` | Related-deals Hindi deployment docs |
| `be807986` | Related-deals Hindi chrome |

Push both remotes after a change:

```powershell
git push bazarbee feat/product-media-upload
git push origin feat/product-media-upload
```

## 2. Production state

| Surface | Current production |
|---|---|
| Experience API | `bazarbee-prod-experience-api:4a660620-pickup` (Phase A, 2026-12-13) |
| Event workers | same image as Experience API |
| Web | `bazarbee-prod-web:1e95150b-pickup` |
| Flutter | `b3a5e0e4-pickup`, `/opt/bazarbee-production/artifacts/flutter-b3a5e0e4-20261212T045435Z` |
| Medusa | `bazarbee-prod-medusa:19fecfc9-admin-qc` (not changed by pickup work) |
| API health | `https://api.gobazarbee.com/health` → ok |
| Web | `https://gobazarbee.com` → 200 |
| Flutter | `https://app.gobazarbee.com/version.json` → `b3a5e0e4-pickup` |
| Ops | `https://ops.gobazarbee.com` |

Flutter current `main.dart.js` SHA-256:
`5bebb2382fca19b7b5f6ef61748db1334a9cc6a3382d68ffa260463f9caa9941`.

Containers are on the production host:

`bazarbee-production-experience-api-1`, `event-workers-1`, `web-1`, `flutter-1`,
`proxy-1`, `medusa-api-1`, `postgres-1`, `cloudflared-1`.

Phase A **is deployed** since 2026-12-13 (`bazarbee-prod-experience-api:4a660620-pickup`).
The five `pickup_*` tables exist in the `public` schema and
`/v1/ops/pickup-coverage` answers on `ops.gobazarbee.com` behind the ops gate.
Live checkout is still legacy pickup; the resolver is not wired in yet.

## 3. What shipped vs what is pending

### Live now
- Seller-location pickup at checkout, Banswara / Rajasthan / 327001 / 10:00–19:00.
- Single-seller carts only; mixed-seller carts stay delivery-only.
- Cash or UPI at pickup; no online prepayment for pickup.
- Web checkout pickup toggle, pickup card, pickup confirmation and order detail.
- Flutter pickup checkout, confirmation and order detail.
- Zero-fee Medusa `Pickup` option per seller service zone.
- Order metadata: `fulfilment_mode=pickup`, `payment_method=pay_at_pickup`,
  `pickup` object, `pickup_status=awaiting_pickup`.

### Deployed 2026-12-13 (Phase A)
- Tables `pickup_point`, `pickup_coverage`, `pickup_upload_batch`,
  `pickup_upload_error`, `pickup_coverage_history`.
- CSV parser/importer for `pickup-points.csv` and `pickup-coverage.csv`.
- Superadmin page `GET /v1/ops/pickup-coverage` with preview, commit, export,
  templates, batch history and rollback.
- Resolver: exact `(seller, sku, customer_pincode)` → seller+pincode default
  (`sku=*`) → seller global default (`sku=*`, `customer_pincode=*`) → no pickup.
- Inactive exact blocks fallback; inactive pincode default blocks global fallback.
- Mixed pickup points make the cart ineligible.
- Phase A QC passed on a temporary `pickup_qc` database; no production data written.

### Pending
1. **~~Deploy Phase A~~ — done 2026-12-13** (`4a660620`). The tables and the ops
   console are live. Next is the pilot upload, not another deploy.
2. **Upload pilot CSV**: at least one seller, one pickup point, a few SKUs, two
   customer pincodes, and a default row. Confirm exact address visibility.
3. **Phase B** — wire the coverage resolver into live checkout:
   - `PICKUP_COVERAGE_MODE=legacy|pilot|enforced`
   - pass buyer pincode into `applyPickupForCart`
   - store the resolved point address, customer pincode, source and batch id
   - `GET /v1/pickup/availability` for product pages
   - web/Flutter product + checkout show the real point, not hardcoded Banswara
   - seed Banswara as a seller global default before enabling enforcement

   **Status 2026-12-13: implemented on the branch, not deployed.** Default mode is
   `legacy`, so production is unchanged. Contract, mode semantics, rollout and
   rollback: `docs/implementation/pickup-coverage-phase-b-2026-12-13.md`. Pilot
   CSVs: `docs/implementation/samples/pickup/`.
4. **Product page pickup availability** (web + Flutter) — part of Phase B above;
   both call `GET /v1/pickup/availability`.
5. **Phase 3 pickup lifecycle**: ready for pickup, OTP/collection, seller queue,
   buyer notifications, status transitions.
6. **GST place of supply** for pickup: confirm with accountant (Rajasthan pickup
   vs buyer billing state).
7. **Seller street addresses**: none stored. Current copy says the exact address
   is shared after order; ops needs a manual/WhatsApp process or address records.
8. **Public launch gate**: do not enable `enforced` pickup until at least the
   ready/collected lifecycle and notification path exist.

## 4. Key files

### Experience API
| File | Why |
|---|---|
| `services/experience-api/src/index.ts` | Cart view, `applyPickupForCart`, quote/COD, order metadata, ops routes/page |
| `services/experience-api/src/guest/guest-checkout.ts` | Guest quote/checkout parsers (`fulfilment=pickup`, postal code) |
| `services/experience-api/src/medusa/store-client.ts` | Cart, shipping options, sellers, offers-by-SKU |
| `services/experience-api/src/store/cod-store.ts` | Existing COD policies/collections |
| `services/experience-api/src/store/pickup-store.ts` | Phase A tables, CSV preview/commit, resolver, rollback |
| `services/experience-api/src/pickup/csv.ts` | CSV parser/templates |
| `services/experience-api/src/pickup/importer.ts` | Seller/SKU resolution and import plan |
| `services/experience-api/src/pickup/csv.test.ts` | Parser tests |
| `services/experience-api/src/pickup/importer.test.ts` | Importer tests |
| `services/experience-api/src/config.ts` | Env config (`EXPERIENCE_DATABASE_URL`, Medusa, Razorpay, ops) |

### Web
| File | Why |
|---|---|
| `apps/web/app/checkout/checkout-form.tsx` | Pickup toggle, pickup card, COD placement |
| `apps/web/app/api/cart/quote/route.ts` | Quote proxy; sends `fulfilment` |
| `apps/web/app/api/checkout/cod/route.ts` | COD/pay-at-pickup proxy |
| `apps/web/lib/experience-api.ts` | Quote/COD types and clients |
| `apps/web/app/orders/[id]/page.tsx` | Pickup order detail |

### Flutter
| File | Why |
|---|---|
| `apps/prototype_app/lib/screens/checkout_screen.dart` | Pickup selector, validation, placement |
| `apps/prototype_app/lib/domain/models.dart` | `Cart`, `pickupSellerName` |
| `apps/prototype_app/lib/domain/storefront_ux.dart` | `FulfilmentMode`, `sellerPickupPoint` fixture |
| `apps/prototype_app/lib/domain/order_models.dart` | `PickupDetails`, order parsing |
| `apps/prototype_app/lib/data/experience_api.dart` | `applyPickup`, COD, quote |
| `apps/prototype_app/lib/screens/b2c_flow_screens.dart` | Pickup confirmation and order detail |
| `apps/prototype_app/lib/widgets/fulfilment_promise_card.dart` | Pickup promise card |

### Medusa/backend
| File | Why |
|---|---|
| `services/backend/packages/api/src/api/store/shipping-options/route.ts` | Existing store shipping-options contract; pickup options are data |
| `services/backend/packages/api/src/api/admin/buildkart/delivery-rates/bulk/route.ts` | Existing CSV bulk pattern for reference |

### Docs
| File | Why |
|---|---|
| `docs/implementation/checkout-pickup-2026-12-12.md` | Live pickup deployment, QC, rollback |
| `docs/implementation/pickup-coverage-csv-2026-12-12.md` | Phase A contract, tables, CSV, verification |
| `docs/implementation/cart-related-deals-2026-12-11.md` | Prior related-deals deployment/rollback pattern |

## 5. Production configuration and data

### Pickup shipping options
Shared provider `manual_manual`, shipping profile
`sp_01M81RWGKGH3FG5312DKRVYKE6`, region
`reg_01M81RWGAMM172J9N6FG6XJYWQ`.

| Seller | Service zone | Pickup option |
|---|---|---|
| BuildMaster Supplies `sel_01M81RWGR3YWGXS6M1YPMC75N1` | `serzo_01M81RWGXMB2J287XJGQQ2FWVS` | `so_01M9M78RXDN22PGBC1HYNVJ4GA` |
| PowerMax Depot `sel_01M81RWH7P9AEFKB1R74JGS2G1` | `serzo_01M81RWHAYQD6E3JM76BSHCQV9` | `so_01M9M791EP0PTQ3780EPHQ503N` |
| AquaFlow Supplies `sel_01M81RWHQ3THA8FH1PQZ0RTGK7` | `serzo_01M81RWHSWT4PSVF4KGGA3050S` | `so_01M9M791HPCH4GYGYA8M4VDMN0` |
| UrbanBuild Supply `sel_01M81RWJ6SGEFKHYFHCS0BQS7Q` | `serzo_01M81RWJ9ES7Y9H6M7DADCX7DZ` | `so_01M9M791M6R3BAMZEGCNKP6GVY` |

Seller links are in `fulfillment_shipping_option_seller_seller` with ids
prefixed `link_pickup_`. Service zones cover all of India, so one zero-fee pickup
option per seller is enough for any pickup pincode.

### Current pickup runtime
- `PICKUP_LOCATION` in `services/experience-api/src/index.ts` is hardcoded
  Banswara / Rajasthan / 327001 / 10:00–19:00.
- `applyPickupForCart` is seller-level and uses the generic pickup option.
- Web and Flutter have Banswara fallbacks; the API `pickup` object is used when
  present.
- `pickup_eligible` / `seller_count` in the cart view are still derived from
  applied delivery metadata, not from coverage. Phase B changes this.

### QC order / cleanup
- Test order: `og_01M9M8SFX4MJG83JYATNMD40JY`, `BK-261212-QD1VCM`.
- Canceled in Medusa; Tryton move 18 released; test COD collection deleted.
- Correlation record remains in `buildkart_experience.correlation` as audit
  history. The test email was `pickup-qc-20261212T043940Z@bazarbee.invalid`.

## 6. Host access, secrets, keys and SSL

### Host
```powershell
ssh -i C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519 root@89.116.20.164
```
Private key path: `C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519`.
Do not copy, print or commit key material.

### Production paths
| Path | What |
|---|---|
| `/opt/bazarbee-production` | Compose, `.env`, deploy scripts, artifacts |
| `/opt/bazarbee-production/docker-compose.production.yml` | Production stack |
| `/opt/bazarbee-production/.env` | `PROD_*` image/tag pins; backup before edits |
| `/etc/bazarbee-production/secrets/` | Runtime secret env files (not in repo) |
| `/opt/buildkart` | Host git mirror; `origin` = C101 |
| `/opt/bazarbee-production/release-*` | Immutable release worktrees |

### Secret files (names only; never print contents)
`cloudflared.env`, `cms.env`, `edge.env`, `experience-api.env`, `medusa.env`,
`nats.env`, `postgres.env`, `redis.env`, `tryton.env`, `web.env`,
`workspace.env`.

Key groups:
- `experience-api.env`: `EXPERIENCE_DATABASE_URL`, `MEDUSA_BASE_URL`,
  `MEDUSA_PUBLISHABLE_KEY`, `MEDUSA_ADMIN_EMAIL`, `MEDUSA_ADMIN_PASSWORD`,
  `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`, `REDIS_URL`, `NATS_URL`,
  `TRYTON_*`, `OPS_*`, `PUBLIC_*`.
- `medusa.env`: Medusa DB/JWT/cookie secrets and publishable key.
- `web.env`: web session/API secrets.
- `edge.env`: Cloudflare Access/edge settings.
- `cloudflared.env`: Cloudflare Tunnel token (no mounted cert files).
- `postgres.env`, `redis.env`, `nats.env`, `tryton.env`, `cms.env`,
  `workspace.env`.

### SSL / TLS
- Public TLS terminates at **Cloudflare** (Cloudflare Tunnel / edge).
- Origin nginx is HTTP: proxy listens on `8080`, Flutter nginx on `80`.
- No origin SSL certificate files are mounted for these services.
- Domains: `gobazarbee.com`, `api.gobazarbee.com`, `app.gobazarbee.com`,
  `ops.gobazarbee.com`.
- Do not rotate `cloudflared.env` or `edge.env` casually; a tunnel/access change
  can take all four hosts down.
- `PROD_OPS_TOTP_GATE` in `.env` controls ops TOTP; confirm it is `enforce`
  before public launch.

### Environment backups (current work)
- `.env.bak-pickup-20261212T044256Z`
- `.env.bak-pickup-flutter-20261212T045441Z`
- Older: `.env.bak-hi-20261211T175920Z`, `.env.bak-idle-*`,
  `.env.bak-related-deals-*`

## 7. Deployment / rollback pattern

Current production deploy pattern:

1. Create a host worktree at the new commit:
   `git -C /opt/buildkart worktree add /opt/bazarbee-production/release-<sha> <sha>`
2. Build:
   - `docker build -t bazarbee-prod-experience-api:<sha>-pickup release-<sha>/services/experience-api`
   - `docker build -t bazarbee-prod-web:<sha>-pickup --build-arg EXPERIENCE_API_BASE_URL=https://api.gobazarbee.com release-<sha>/apps/web`
3. Copy `.env` to `.env.bak-<label>-<stamp>`.
4. Set `PROD_EXPERIENCE_IMAGE`, `PROD_WEB_IMAGE`, `PROD_FLUTTER_WEB_DIR`.
5. Run pin guard:
   `BUILDKART_REPO=/opt/buildkart bash production-pin-guard.sh <image:tag> feat/product-media-upload`
6. `docker compose -f docker-compose.production.yml --env-file .env up -d experience-api event-workers web flutter`
7. Health-check API, web, Flutter and event workers.

Current rollback:
- Restore `.env.bak-pickup-20261212T044256Z` for API/web and
  `.env.bak-pickup-flutter-20261212T045441Z` for Flutter, then recreate the
  affected services.
- Old API/web: `1e95150b` is current; previous was `faf9a63f-related-deals`.
- Old Flutter: `be807986-20261211T180050Z`.
- Pickup shipping options can remain; old code never selects them.
- Phase A tables can remain; they are additive and unused by the old API.

## 8. Quick checks

```powershell
git -C D:\C101-worktrees\bk-bazarbee-brand status --short
git -C D:\C101-worktrees\bk-bazarbee-brand log -5 --oneline

ssh -i C:\Users\LENOVO\.ssh\hostinger_srv2040286_ed25519 root@89.116.20.164 `
  'docker ps --format "{{.Names}}|{{.Image}}|{{.Status}}"'

curl https://api.gobazarbee.com/health
curl https://app.gobazarbee.com/version.json
```

## 9. First steps in the next session

1. Read this file,
   `docs/implementation/pickup-coverage-csv-2026-12-12.md` and
   `docs/implementation/pickup-phase-a-deploy-2026-12-13.md`.
2. ~~Confirm whether Phase A should be deployed now.~~ Deployed 2026-12-13.
3. Get the pilot pickup points + coverage CSV from the user.
4. Open `/v1/ops/pickup-coverage` (via `ops.gobazarbee.com`), preview the CSV,
   commit a pilot seller.
5. Implement Phase B behind `PICKUP_COVERAGE_MODE=pilot`; do not switch to
   `enforced` until the lifecycle/notification work is ready.
